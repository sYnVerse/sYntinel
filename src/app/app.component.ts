import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostBinding,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { GlobeViewComponent } from './globe-view/globe-view.component';
import {
  countActiveNetworkLayers,
  loadGlobeNetworkLayers,
  saveGlobeNetworkLayers,
  type GlobeNetworkLayers,
} from './globe-view/network-layers';
import type {
  RegionalProbeMetricDto,
  ServiceHistoryResponseDto,
  ServiceStatus,
  StatusTransitionDto,
  UptimeBucketStatus,
} from './history.models';
import {
  HistoryService,
  formatBucketTooltip,
  formatUtcShortTime,
  formatUtcTime,
} from './history.service';
import type { GlobeOutagePoint } from './outage.models';
import {
  applyShareableUrlState,
  parseShareableUrlState,
  type ShareableStatusFilter,
} from './url-state';
import {
  filterOutages,
  hasActiveOutageFilters,
  loadMyStackIds,
  saveMyStackIds,
  type OutageCategory,
  type OutageStatusFilter,
} from './outage-filters';
import { OutageSidebarComponent } from './outage-sidebar/outage-sidebar.component';

/**
 * When Focus mode is on but no outage is selected, the first key in this list that
 * exists in the active catalog is auto-selected.
 */
const FOCUS_FALLBACK_OUTAGE_KEYS: readonly string[] = ['simulated-github'];

/** Covers layout + WebGL churn while entering/leaving Focus mode */
const FOCUS_MODE_TRANSITION_MS = 1100;
const FOCUS_MODE_TRANSITION_MS_REDUCED = 280;
const FOCUS_AUTO_REFRESH_MS = 60_000;

export type FocusTimeframeHours = 1 | 6 | 24 | 168;
export type FocusScope = 'service' | 'fleet';
export type FocusLogSeverityFilter = 'all' | 'down' | 'degraded';

const FOCUS_STATUS_SORT_ORDER: Record<ServiceStatus, number> = {
  down: 0,
  degraded: 1,
  up: 2,
};

const PORTABLE_UI_MEDIA_QUERY =
  '(max-width: 640px), (orientation: landscape) and (max-height: 520px)';

@Component({
  selector: 'app-root',
  imports: [DecimalPipe, GlobeViewComponent, OutageSidebarComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit, OnDestroy {
  @ViewChild(OutageSidebarComponent) private outageSidebar?: OutageSidebarComponent;
  @ViewChild('layersControl') private layersControlRef?: ElementRef<HTMLElement>;

  private static readonly simulatedFocusBars: readonly number[] = [
    35, 42, 68, 50, 41, 55, 70, 60, 48, 52, 67, 85, 90, 72, 80,
  ];

  private readonly historyService = inject(HistoryService);
  private focusTransitionClearId: ReturnType<typeof setTimeout> | null = null;
  private focusRefreshIntervalId: ReturnType<typeof setInterval> | null = null;
  private badgeCopyResetId: ReturnType<typeof setTimeout> | null = null;
  private portableUiMql: MediaQueryList | null = null;
  private focusHistoryAbortController: AbortController | null = null;
  private focusHistoryRequestSeq = 0;

  focusHistory: ServiceHistoryResponseDto | null = null;
  focusHours: FocusTimeframeHours = 24;
  focusScope: FocusScope = 'service';
  focusLogSeverity: FocusLogSeverityFilter = 'all';
  badgeCopied = false;

  readonly focusTimeframeOptions: ReadonlyArray<{ hours: FocusTimeframeHours; label: string }> = [
    { hours: 1, label: '1h' },
    { hours: 6, label: '6h' },
    { hours: 24, label: '24h' },
    { hours: 168, label: '7d' },
  ];

  readonly focusSeverityOptions: ReadonlyArray<{ value: FocusLogSeverityFilter; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'down', label: 'Down' },
    { value: 'degraded', label: 'Degraded' },
  ];

  networkLayers: GlobeNetworkLayers = loadGlobeNetworkLayers();
  layersMenuOpen = false;

  get activeLayersCount(): number {
    return countActiveNetworkLayers(this.networkLayers);
  }

  readonly layerOptions: ReadonlyArray<{
    key: keyof GlobeNetworkLayers;
    label: string;
    detail: string;
    accent: string;
  }> = [
    {
      key: 'blastRadiusArcs',
      label: 'Blast-Radius Arcs',
      detail: 'Dependency paths from degraded providers',
      accent: '#f87171',
    },
    {
      key: 'cloudRegionsIxps',
      label: 'Cloud Regions & IXPs',
      detail: 'AWS, GCP, Azure hubs & major exchanges',
      accent: '#a78bfa',
    },
    {
      key: 'submarineCables',
      label: 'Submarine Cables',
      detail: 'Major undersea fiber backbone routes',
      accent: '#22d3ee',
    },
  ];

  private readonly onPortableUiChange = (): void => {
    if (!this.portableUiMql) {
      return;
    }
    this.portableUiActive = this.portableUiMql.matches;
    this.cdr.markForCheck();
  };

  portableUiActive =
    typeof globalThis !== 'undefined' &&
    typeof matchMedia !== 'undefined' &&
    matchMedia(PORTABLE_UI_MEDIA_QUERY).matches;

  constructor(
    private readonly cdr: ChangeDetectorRef,
  ) {}

  /** Active simulation event: 'none' | 'solar-flare' | 'global-dns' | 'aws-collapse' */
  currentSimulation = 'none';

  dataLoaded = false;
  apiMode: 'live' | 'simulated' | 'loading' | 'unavailable' = 'loading';
  apiProvider = 'loading';

  get appMode(): 'live' | 'simulated' | 'loading' | 'unavailable' {
    return this.apiMode;
  }

  get modeLabel(): string {
    if (this.appMode === 'loading') return 'Loading';
    if (this.appMode === 'unavailable') return 'API Unavailable';
    if (this.appMode === 'simulated') return 'Simulation Mode';
    if (this.apiProvider === 'public-feeds') return 'Live: Global Feeds';
    return `Live: ${this.apiProvider.toUpperCase()}`;
  }

  get modeTooltip(): string {
    if (this.appMode === 'loading') return 'Fetching system outage data…';
    if (this.appMode === 'unavailable') {
      return 'Could not reach /api/outages. In local dev, run `npx wrangler dev` (port 8787) alongside `npm start`, or use `npm run preview`.';
    }
    if (this.appMode === 'simulated') {
      if (this.currentSimulation !== 'none') {
        return 'Override active: Showing simulated disaster scenario (click Normal Simulation below to reset).';
      }
      return 'Connected to Simulated Sandbox (no StatusGator/Pingdom API keys configured in the backend environment).';
    }
    return `Connected to live ${this.modeLabel} API. Displaying real-time outages.`;
  }

  get effectiveFocusScope(): FocusScope {
    return this.focusScope === 'service' && this.selectedOutage ? 'service' : 'fleet';
  }

  get focusTargetServiceId(): string | null {
    return this.effectiveFocusScope === 'service' ? (this.selectedOutage?.id ?? null) : null;
  }

  get focusTimeframeBadgeLabel(): string {
    switch (this.focusHours) {
      case 1:
        return '1H';
      case 6:
        return '6H';
      case 168:
        return '7D';
      default:
        return '24H';
    }
  }

  get focusDashboardTitle(): string {
    if (this.effectiveFocusScope === 'service' && this.selectedOutage) {
      return this.selectedOutage.title;
    }
    return 'Global Network Systems';
  }

  get focusDashboardStatus(): ServiceStatus {
    if (this.effectiveFocusScope === 'service' && this.selectedOutage) {
      return this.selectedOutage.status;
    }
    const counts = this.focusFleetCounts;
    if (counts.down > 0) return 'down';
    if (counts.degraded > 0) return 'degraded';
    return 'up';
  }

  get focusDashboardStatusLabel(): string {
    if (this.effectiveFocusScope === 'service' && this.selectedOutage) {
      return this.selectedOutage.status.toUpperCase();
    }
    const counts = this.focusFleetCounts;
    if (counts.down > 0) return `${counts.down} DOWN`;
    if (counts.degraded > 0) return `${counts.degraded} DEGRADED`;
    return 'ALL OPERATIONAL';
  }

  get focusIncidentContext(): {
    status: ServiceStatus;
    isActive: boolean;
    label: string;
    description: string;
    link: string | null;
  } | null {
    if (this.effectiveFocusScope !== 'service' || !this.selectedOutage) {
      return null;
    }
    const { status } = this.selectedOutage;
    const description = (this.selectedOutage.description ?? '').trim();
    const isActive = status === 'down' || status === 'degraded';
    if (!isActive && description.length === 0) {
      return null;
    }
    return {
      status,
      isActive,
      label: isActive ? 'Active Incident' : 'Current Status',
      description: description || 'No incident summary provided by upstream feed.',
      link: toSafeHttpsUrl(this.selectedOutage.link),
    };
  }

  get hasFocusLiveHistory(): boolean {
    return (
      this.focusMode &&
      this.currentSimulation === 'none' &&
      this.apiMode === 'live' &&
      this.focusHistory?.mode === 'live' &&
      this.focusHistory.totalSamples > 0 &&
      this.focusHistory.hours === this.focusHours &&
      this.focusHistory.serviceId === this.focusTargetServiceId
    );
  }

  get focusLastSnapshotLabel(): string | null {
    if (!this.hasFocusLiveHistory || !this.focusHistory) {
      return null;
    }
    const series = this.focusHistory.latencySeries;
    const newest =
      series.length > 0
        ? Math.max(...series.map((p) => p.timestamp))
        : this.focusHistory.generatedAt;
    return `${formatUtcTime(newest)} UTC`;
  }

  get focusPrimaryLatencyMs(): number {
    if (this.effectiveFocusScope === 'service' && this.selectedOutage) {
      return this.selectedOutage.latencyMs;
    }
    if (this.focusLatencyTelemetry.avgMs !== null) {
      return this.focusLatencyTelemetry.avgMs;
    }
    if (this.allOutages.length > 0) {
      const sum = this.allOutages.reduce((acc, o) => acc + o.latencyMs, 0);
      return Math.round(sum / this.allOutages.length);
    }
    return 48;
  }

  get focusLatencyBars(): Array<{ heightPercent: number; status: ServiceStatus; title: string }> {
    if (this.hasFocusLiveHistory && this.focusHistory && this.focusHistory.latencySeries.length > 0) {
      const series = this.focusHistory.latencySeries;
      const maxLatency = Math.max(1, ...series.map((p) => p.latencyMs));
      return series.map((point) => ({
        heightPercent: Math.max(8, Math.round((point.latencyMs / maxLatency) * 100)),
        status: point.status,
        title: `${this.formatWindowTimestamp(point.timestamp)} UTC · ${point.latencyMs.toLocaleString()} ms · ${point.status.toUpperCase()}`,
      }));
    }

    const status: ServiceStatus =
      this.effectiveFocusScope === 'service' && this.selectedOutage
        ? this.selectedOutage.status
        : 'up';
    const scale =
      this.effectiveFocusScope === 'service' && this.selectedOutage
        ? status === 'down'
          ? 1
          : status === 'degraded'
            ? 0.5
            : 0.15
        : 0.1;
    return AppComponent.simulatedFocusBars.map((height) => ({
      heightPercent: height * scale,
      status,
      title: 'Simulated latency profile',
    }));
  }

  get focusLatencyAxisLabels(): {
    minLabel: string;
    maxLabel: string;
    startLabel: string;
    endLabel: string;
  } {
    if (this.hasFocusLiveHistory && this.focusHistory && this.focusHistory.latencySeries.length > 0) {
      const series = this.focusHistory.latencySeries;
      const latencies = series.map((p) => p.latencyMs);
      const timestamps = series.map((p) => p.timestamp);
      const minMs = Math.min(...latencies);
      const maxMs = Math.max(...latencies);
      const startMs = Math.min(...timestamps);
      const endMs = Math.max(...timestamps);
      return {
        minLabel: `${minMs.toLocaleString()} ms`,
        maxLabel: `${maxMs.toLocaleString()} ms`,
        startLabel: `${this.formatWindowTimestamp(startMs)} UTC`,
        endLabel: `${this.formatWindowTimestamp(endMs)} UTC`,
      };
    }

    return {
      minLabel: '0 ms',
      maxLabel: 'Simulated',
      startLabel: `-${this.focusTimeframeBadgeLabel.toLowerCase()}`,
      endLabel: 'Now',
    };
  }

  get focusUptimeBuckets(): Array<{ status: UptimeBucketStatus; title: string }> {
    if (this.hasFocusLiveHistory && this.focusHistory && this.focusHistory.buckets.length > 0) {
      return this.focusHistory.buckets.map((bucket) => ({
        status: bucket.status,
        title: formatBucketTooltip(bucket),
      }));
    }
    return [];
  }

  get focusLatencyTelemetry(): { avgMs: number | null; peakMs: number | null } {
    if (!this.hasFocusLiveHistory || !this.focusHistory || this.focusHistory.latencySeries.length === 0) {
      return { avgMs: null, peakMs: null };
    }
    const series = this.focusHistory.latencySeries;
    let sum = 0;
    let peak = 0;
    for (const point of series) {
      sum += point.latencyMs;
      if (point.latencyMs > peak) {
        peak = point.latencyMs;
      }
    }
    return {
      avgMs: Math.round(sum / series.length),
      peakMs: peak,
    };
  }

  get focusRegionalLatency(): RegionalProbeMetricDto[] {
    if (!this.hasFocusLiveHistory || !this.focusHistory?.regionalLatency) {
      return [];
    }
    return this.focusHistory.regionalLatency.slice(0, 6);
  }

  get focusFleetCounts(): {
    up: number;
    degraded: number;
    down: number;
    total: number;
    upPercent: number;
    degradedPercent: number;
    downPercent: number;
  } {
    let up = 0;
    let degraded = 0;
    let down = 0;
    for (const outage of this.allOutages) {
      if (outage.status === 'down') down += 1;
      else if (outage.status === 'degraded') degraded += 1;
      else up += 1;
    }
    const total = up + degraded + down;
    if (total === 0) {
      return {
        up: 0,
        degraded: 0,
        down: 0,
        total: 0,
        upPercent: 0,
        degradedPercent: 0,
        downPercent: 0,
      };
    }
    return {
      up,
      degraded,
      down,
      total,
      upPercent: (up / total) * 100,
      degradedPercent: (degraded / total) * 100,
      downPercent: (down / total) * 100,
    };
  }

  get focusSortedServices(): GlobeOutagePoint[] {
    return [...this.allOutages].sort((a, b) => {
      const statusDiff = FOCUS_STATUS_SORT_ORDER[a.status] - FOCUS_STATUS_SORT_ORDER[b.status];
      if (statusDiff !== 0) return statusDiff;
      return a.title.localeCompare(b.title);
    });
  }

  get focusFilteredTransitions(): StatusTransitionDto[] {
    if (!this.hasFocusLiveHistory || !this.focusHistory) {
      return [];
    }
    const list =
      this.focusLogSeverity === 'all'
        ? this.focusHistory.transitions
        : this.focusHistory.transitions.filter((t) => t.nextStatus === this.focusLogSeverity);
    return list.slice(0, 15);
  }

  get focusRecentHeartbeats(): Array<{
    time: string;
    latencyMs: number;
    status: ServiceStatus;
  }> {
    if (!this.hasFocusLiveHistory || !this.focusHistory) {
      return [];
    }
    return [...this.focusHistory.latencySeries]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 10)
      .map((p) => ({
        time: formatUtcTime(p.timestamp),
        latencyMs: p.latencyMs,
        status: p.status,
      }));
  }

  get focusSimulatedLogEntries(): Array<{ time: string; message: string; color: string }> {
    if (this.effectiveFocusScope === 'service' && this.selectedOutage) {
      return [
        {
          time: '18:54:12',
          message: this.selectedOutage.description,
          color:
            this.selectedOutage.status === 'down'
              ? '#EF4444'
              : this.selectedOutage.status === 'degraded'
                ? '#F59E0B'
                : '#10B981',
        },
        {
          time: '18:52:45',
          message: 'Simulated probe response check recorded',
          color: this.selectedOutage.status === 'down' ? '#EF4444' : '#10B981',
        },
        {
          time: '18:50:02',
          message: 'Simulated monitoring view initialized',
          color: '#F59E0B',
        },
      ];
    }

    return [
      {
        time: '18:54:12',
        message: 'Simulated fleet telemetry standby (no D1 samples available)',
        color: '#10B981',
      },
      {
        time: '18:52:45',
        message: 'Simulated monitoring cycle completed',
        color: '#F59E0B',
      },
      {
        time: '18:50:02',
        message: 'Simulated NOC war room initialized',
        color: '#94A3B8',
      },
    ];
  }

  formatTransitionUtc(epochMs: number): string {
    return formatUtcTime(epochMs);
  }

  private formatWindowTimestamp(epochMs: number): string {
    if (this.focusHours > 24) {
      const date = new Date(epochMs);
      if (Number.isNaN(date.getTime())) {
        return '--/-- --:--';
      }
      const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(date.getUTCDate()).padStart(2, '0');
      return `${mm}/${dd} ${formatUtcShortTime(epochMs)}`;
    }
    return formatUtcShortTime(epochMs);
  }

  findOutageById(serviceId: string): GlobeOutagePoint | undefined {
    return this.allOutages.find((o) => o.id === serviceId || o.markerId === serviceId);
  }

  setFocusTimeframe(hours: FocusTimeframeHours): void {
    if (this.focusHours === hours) {
      return;
    }
    this.focusHours = hours;
    this.refreshFocusHistory();
  }

  setFocusScope(scope: FocusScope): void {
    if (scope === 'service' && !this.selectedOutage) {
      return;
    }
    if (this.focusScope === scope) {
      return;
    }
    this.focusScope = scope;
    this.refreshFocusHistory();
  }

  setFocusLogSeverity(severity: FocusLogSeverityFilter): void {
    this.focusLogSeverity = severity;
  }

  selectFocusService(outage: GlobeOutagePoint): void {
    this.focusScope = 'service';
    this.onOutageSelected(outage);
  }

  onFocusTransitionClick(transition: StatusTransitionDto): void {
    if (this.effectiveFocusScope !== 'fleet') {
      return;
    }
    const target = this.findOutageById(transition.serviceId);
    if (target) {
      this.selectFocusService(target);
    }
  }

  private startFocusAutoRefresh(): void {
    this.stopFocusAutoRefresh();
    this.focusRefreshIntervalId = setInterval(() => {
      if (this.focusMode) {
        this.refreshFocusHistory({ bypassCache: true });
      }
    }, FOCUS_AUTO_REFRESH_MS);
  }

  private stopFocusAutoRefresh(): void {
    if (this.focusRefreshIntervalId !== null) {
      clearInterval(this.focusRefreshIntervalId);
      this.focusRefreshIntervalId = null;
    }
  }

  refreshFocusHistory(options?: { bypassCache?: boolean }): void {
    const seq = ++this.focusHistoryRequestSeq;
    this.focusHistoryAbortController?.abort();
    this.focusHistoryAbortController = null;

    if (!this.focusMode || this.currentSimulation !== 'none' || this.apiMode !== 'live') {
      this.focusHistory = null;
      return;
    }

    const controller = new AbortController();
    this.focusHistoryAbortController = controller;
    const serviceId = this.focusTargetServiceId;
    const hours = this.focusHours;
    if (
      this.focusHistory &&
      (this.focusHistory.serviceId !== serviceId || this.focusHistory.hours !== hours)
    ) {
      this.focusHistory = null;
    }

    void this.historyService
      .fetchHistory({
        serviceId,
        hours,
        signal: controller.signal,
        bypassCache: options?.bypassCache,
      })
      .then((history) => {
        if (seq !== this.focusHistoryRequestSeq || controller.signal.aborted) {
          return;
        }
        if (history && history.mode === 'live' && history.totalSamples > 0) {
          this.focusHistory = history;
        } else {
          this.focusHistory = null;
        }
        this.cdr.markForCheck();
      });
  }

  get focusBadgeServiceSlug(): string {
    return this.effectiveFocusScope === 'service' && this.selectedOutage
      ? this.selectedOutage.id
      : 'global';
  }

  get focusBadgeMarkdown(): string {
    const slug = this.focusBadgeServiceSlug;
    const isGlobal = slug === 'global';
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://syntinel.christran.io';
    const badgeUrl = `${origin}/api/badge/${encodeURIComponent(slug)}.svg`;
    const alt = isGlobal
      ? 'sYntinel global status'
      : `sYntinel ${this.selectedOutage?.title ?? slug} status`;
    const targetUrl = isGlobal
      ? `${origin}/?focus=1`
      : `${origin}/?outage=${encodeURIComponent(slug)}&focus=1`;
    return `[![${alt}](${badgeUrl})](${targetUrl})`;
  }

  async copyBadgeMarkdown(): Promise<void> {
    const markdown = this.focusBadgeMarkdown;
    let copied = false;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(markdown);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = markdown;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      this.badgeCopied = true;
      if (this.badgeCopyResetId !== null) {
        clearTimeout(this.badgeCopyResetId);
      }
      this.badgeCopyResetId = setTimeout(() => {
        this.badgeCopied = false;
        this.badgeCopyResetId = null;
        this.cdr.markForCheck();
      }, 2000);
      this.cdr.markForCheck();
    }
  }

  ngOnDestroy(): void {
    this.stopFocusAutoRefresh();
    this.focusHistoryAbortController?.abort();
    this.focusHistoryAbortController = null;
    if (this.focusTransitionClearId !== null) {
      clearTimeout(this.focusTransitionClearId);
      this.focusTransitionClearId = null;
    }
    if (this.badgeCopyResetId !== null) {
      clearTimeout(this.badgeCopyResetId);
      this.badgeCopyResetId = null;
    }
    this.portableUiMql?.removeEventListener('change', this.onPortableUiChange);
    this.portableUiMql = null;
  }

  focusModeTransitionOverlay = false;
  focusMode = false;

  selectedOutage: GlobeOutagePoint | null = null;
  allOutages: GlobeOutagePoint[] = [];
  activeStatusFilter: ShareableStatusFilter | null = null;
  searchQuery = '';
  statusFilters = new Set<OutageStatusFilter>();
  categoryFilters = new Set<OutageCategory>();
  myStackOnly = false;
  pinnedServiceIds = loadMyStackIds();
  visibleGlobeMarkerIds: ReadonlySet<string> | null = null;

  get filteredOutages(): GlobeOutagePoint[] {
    const base = this.activeStatusFilter
      ? this.allOutages.filter((o) => o.status === this.activeStatusFilter)
      : this.allOutages;
    return filterOutages(base, {
      search: this.searchQuery,
      statuses: this.statusFilters,
      categories: this.categoryFilters,
      myStackOnly: this.myStackOnly,
      pinnedIds: this.pinnedServiceIds,
    });
  }

  private recomputeVisibleGlobeMarkerIds(): void {
    if (
      !this.activeStatusFilter &&
      !hasActiveOutageFilters({
        search: this.searchQuery,
        statuses: this.statusFilters,
        categories: this.categoryFilters,
        myStackOnly: this.myStackOnly,
      })
    ) {
      this.visibleGlobeMarkerIds = null;
      return;
    }
    this.visibleGlobeMarkerIds = new Set(this.filteredOutages.map((o) => o.markerId));
  }

  onStatusFilterChange(status: ShareableStatusFilter | null): void {
    this.activeStatusFilter = status;
    this.recomputeVisibleGlobeMarkerIds();
    this.syncUrlQueryParams();
  }

  onSearchQueryChange(query: string): void {
    this.searchQuery = query;
    this.recomputeVisibleGlobeMarkerIds();
  }

  onToggleStatusFilter(status: OutageStatusFilter): void {
    const next = new Set(this.statusFilters);
    if (next.has(status)) next.delete(status);
    else next.add(status);
    this.statusFilters = next;
    this.recomputeVisibleGlobeMarkerIds();
  }

  onToggleCategoryFilter(category: OutageCategory): void {
    const next = new Set(this.categoryFilters);
    if (next.has(category)) next.delete(category);
    else next.add(category);
    this.categoryFilters = next;
    this.recomputeVisibleGlobeMarkerIds();
  }

  onMyStackOnlyChange(enabled: boolean): void {
    this.myStackOnly = enabled;
    this.recomputeVisibleGlobeMarkerIds();
    this.cdr.markForCheck();
  }

  onPinServiceToggle(serviceId: string): void {
    const next = new Set(this.pinnedServiceIds);
    if (next.has(serviceId)) next.delete(serviceId);
    else next.add(serviceId);
    this.pinnedServiceIds = next;
    saveMyStackIds(next);
    this.recomputeVisibleGlobeMarkerIds();
  }

  onClearOutageFilters(): void {
    this.activeStatusFilter = null;
    this.searchQuery = '';
    this.statusFilters = new Set();
    this.categoryFilters = new Set();
    this.myStackOnly = false;
    this.recomputeVisibleGlobeMarkerIds();
    this.syncUrlQueryParams();
  }
  
  private sidebarExplicitOpen = false;
  private panelCloseAnimationStarted = false;
  sidebarPanelResizing = false;

  @HostBinding('style.--sidebar-inset.px')
  sidebarInsetPx = 0;

  @HostBinding('class.app-root--focus-mode')
  get focusModeHostClass(): boolean {
    return this.focusMode;
  }

  initialOutageQuery: string | null = null;

  get sidebarOpen(): boolean {
    return (
      this.selectedOutage !== null || this.sidebarExplicitOpen
    );
  }

  get focusModeLaunchVisible(): boolean {
    return !this.focusMode && (!this.sidebarOpen || !this.portableUiActive);
  }

  get searchLaunchShowsClose(): boolean {
    return this.sidebarOpen && !this.panelCloseAnimationStarted;
  }

  openOutageSearchSidebar(): void {
    this.sidebarExplicitOpen = true;
    this.panelCloseAnimationStarted = false;
    this.sidebarInsetPx = 640;
  }

  toggleFocusMode(): void {
    if (this.focusModeTransitionOverlay) {
      return;
    }

    this.focusModeTransitionOverlay = true;
    this.cdr.detectChanges();

    const runToggle = (): void => {
      this.focusMode = !this.focusMode;
      if (this.focusMode) {
        this.layersMenuOpen = false;
        this.sidebarExplicitOpen = false;
        this.panelCloseAnimationStarted = false;
        this.sidebarInsetPx = 0;
        this.startFocusAutoRefresh();
        this.refreshFocusHistory();
      } else {
        this.stopFocusAutoRefresh();
        this.refreshFocusHistory();
        if (this.sidebarOpen) {
          this.sidebarInsetPx = 640;
        }
      }
      this.syncUrlQueryParams();
      this.cdr.detectChanges();

      const ms = this.focusTransitionDurationMs();
      if (this.focusTransitionClearId !== null) {
        clearTimeout(this.focusTransitionClearId);
      }
      this.focusTransitionClearId = setTimeout(() => {
        this.focusModeTransitionOverlay = false;
        this.focusTransitionClearId = null;
        this.cdr.detectChanges();
      }, ms);
    };

    queueMicrotask(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          runToggle();
        });
      });
    });
  }

  private focusTransitionDurationMs(): number {
    if (typeof matchMedia === 'undefined') {
      return FOCUS_MODE_TRANSITION_MS;
    }
    return matchMedia('(prefers-reduced-motion: reduce)').matches
      ? FOCUS_MODE_TRANSITION_MS_REDUCED
      : FOCUS_MODE_TRANSITION_MS;
  }

  onSearchToggleClick(): void {
    if (this.sidebarOpen) {
      this.panelCloseAnimationStarted = true;
      this.cdr.detectChanges();
      this.outageSidebar?.onCloseClick();
    } else {
      this.openOutageSearchSidebar();
    }
  }

  toggleLayersMenu(): void {
    this.layersMenuOpen = !this.layersMenuOpen;
  }

  toggleNetworkLayer(key: keyof GlobeNetworkLayers): void {
    this.networkLayers = {
      ...this.networkLayers,
      [key]: !this.networkLayers[key],
    };
    saveGlobeNetworkLayers(this.networkLayers);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.layersMenuOpen) {
      this.layersMenuOpen = false;
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.layersMenuOpen) return;
    const target = event.target as Node | null;
    if (!target) return;
    const host = this.layersControlRef?.nativeElement;
    if (host && !host.contains(target)) {
      this.layersMenuOpen = false;
    }
  }

  onOutagesCatalog(event: { outages: GlobeOutagePoint[]; mode: 'live' | 'simulated' | 'unavailable'; provider: string }): void {
    this.allOutages = event.outages;
    this.apiMode = event.mode;
    this.apiProvider = event.provider;
    this.dataLoaded = true;
    this.recomputeVisibleGlobeMarkerIds();
    
    // Maintain selection reference if outages list refreshes
    let fallbackSelected = false;
    if (this.selectedOutage) {
      const match = event.outages.find(o => o.markerId === this.selectedOutage?.markerId);
      if (match) {
        this.selectedOutage = match;
      }
    } else if (this.focusMode) {
      fallbackSelected = this.applyFocusFallbackOutageIfNeeded();
    }

    if (this.focusMode && !fallbackSelected) {
      this.refreshFocusHistory();
    }
  }

  ngOnInit(): void {
    if (typeof window === 'undefined') return;
    if (typeof matchMedia !== 'undefined') {
      this.portableUiMql = matchMedia(PORTABLE_UI_MEDIA_QUERY);
      this.portableUiActive = this.portableUiMql.matches;
      this.portableUiMql.addEventListener('change', this.onPortableUiChange);
    }
    const parsed = parseShareableUrlState(window.location.search);
    this.initialOutageQuery = parsed.serviceId;
    this.activeStatusFilter = parsed.statusFilter;
    this.focusMode = parsed.focusMode;
    this.recomputeVisibleGlobeMarkerIds();
    if (this.focusMode) {
      this.layersMenuOpen = false;
      this.panelCloseAnimationStarted = false;
      if (this.selectedOutage) {
        this.sidebarInsetPx = 0;
      }
      this.startFocusAutoRefresh();
      this.refreshFocusHistory();
    }
  }



  onOutageSelected(outage: GlobeOutagePoint): void {
    this.selectedOutage = outage;
    this.panelCloseAnimationStarted = false;
    this.sidebarInsetPx =
      this.focusMode && this.selectedOutage ? 0 : 640;
    if (this.focusMode) {
      this.focusScope = 'service';
    }
    this.syncUrlQueryParams();
    if (this.focusMode) {
      this.refreshFocusHistory();
    }
  }

  onSimulationChange(disasterType: string): void {
    this.currentSimulation = disasterType;
    if (this.focusMode) {
      this.refreshFocusHistory();
    }
  }

  onSidebarClosing(): void {
    this.panelCloseAnimationStarted = true;
    this.sidebarInsetPx = 0;
  }

  onSidebarClosed(): void {
    this.selectedOutage = null;
    this.sidebarExplicitOpen = false;
    this.panelCloseAnimationStarted = false;
    this.syncUrlQueryParams();
    if (this.focusMode) {
      this.refreshFocusHistory();
    }
  }

  onSidebarLayoutWidth(px: number): void {
    this.sidebarInsetPx = Math.max(0, Math.round(px));
  }



  private applyFocusFallbackOutageIfNeeded(): boolean {
    if (this.selectedOutage || this.allOutages.length === 0) {
      return false;
    }
    for (const key of FOCUS_FALLBACK_OUTAGE_KEYS) {
      const want = key.toLowerCase();
      const hit = this.allOutages.find(
        (o) => o.markerId.toLowerCase() === want,
      );
      if (hit) {
        this.onOutageSelected(hit);
        return true;
      }
    }
    return false;
  }

  private syncUrlQueryParams(): void {
    if (typeof window === 'undefined') return;
    const nextUrl = applyShareableUrlState(window.location.href, {
      serviceId: this.selectedOutage?.markerId ?? null,
      statusFilter: this.activeStatusFilter,
      focusMode: this.focusMode,
    });
    window.history.replaceState(window.history.state, '', nextUrl);
  }
}
function toSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
