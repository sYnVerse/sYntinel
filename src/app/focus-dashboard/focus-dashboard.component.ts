import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  inject,
} from '@angular/core';
import type {
  RegionalProbeMetricDto,
  ServiceHistoryResponseDto,
  ServiceStatus,
  StatusTransitionDto,
} from '../history.models';
import {
  HistoryService,
  formatBucketTooltip,
  formatUtcShortTime,
  formatUtcTime,
} from '../history.service';
import type { GlobeOutagePoint } from '../outage.models';
import { FocusModeToggleComponent } from '../shell-chrome/focus-mode-toggle.component';
import {
  FOCUS_STATUS_SORT_ORDER,
  toSafeHttpsUrl,
  type FocusFleetCounts,
  type FocusHeartbeatEntry,
  type FocusIncidentContext,
  type FocusLatencyAxisLabels,
  type FocusLatencyBar,
  type FocusLogSeverityFilter,
  type FocusScope,
  type FocusSimulatedLogEntry,
  type FocusTimeframeHours,
  type FocusUptimeBucketView,
} from './focus-dashboard.models';
import { FocusIncidentBannerComponent } from './focus-incident-banner.component';
import { FocusIncidentLogComponent } from './focus-incident-log.component';
import { FocusLatencyCardComponent } from './focus-latency-card.component';
import { FocusSlaCardComponent } from './focus-sla-card.component';

const FOCUS_AUTO_REFRESH_MS = 60_000;
const HISTORY_REFRESH_KEYS = [
  'selectedOutage',
  'apiMode',
  'currentSimulation',
  'allOutages',
] as const;

function hasChangedAfterInit(changes: SimpleChanges, key: string): boolean {
  return Boolean(changes[key] && !changes[key].firstChange);
}

function hasAnyChangedAfterInit(changes: SimpleChanges, keys: readonly string[]): boolean {
  return keys.some((key) => hasChangedAfterInit(changes, key));
}

async function copyTextWithClipboardApi(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function copyTextWithExecCommand(text: string): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

function isLiveHistoryPayload(
  history: ServiceHistoryResponseDto | null,
): history is ServiceHistoryResponseDto {
  return Boolean(history && history.mode === 'live' && history.totalSamples > 0);
}

@Component({
  selector: 'app-focus-dashboard',
  imports: [
    DecimalPipe,
    FocusLatencyCardComponent,
    FocusSlaCardComponent,
    FocusIncidentBannerComponent,
    FocusIncidentLogComponent,
    FocusModeToggleComponent,
  ],
  templateUrl: './focus-dashboard.component.html',
  styleUrl: './focus-dashboard.component.css',
})
export class FocusDashboardComponent implements OnInit, OnChanges, OnDestroy {
  private static readonly simulatedFocusBars: readonly number[] = [
    35, 42, 68, 50, 41, 55, 70, 60, 48, 52, 67, 85, 90, 72, 80,
  ];

  private readonly historyService = inject(HistoryService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly ngZone = inject(NgZone);

  @Input() selectedOutage: GlobeOutagePoint | null = null;
  @Input() allOutages: GlobeOutagePoint[] = [];
  @Input() apiMode: 'live' | 'simulated' | 'loading' | 'unavailable' = 'loading';
  @Input() currentSimulation = 'none';

  @Output() serviceSelected = new EventEmitter<GlobeOutagePoint>();
  @Output() exitFocus = new EventEmitter<void>();

  private focusRefreshIntervalId: ReturnType<typeof setInterval> | null = null;
  private badgeCopyResetId: ReturnType<typeof setTimeout> | null = null;
  private focusHistoryAbortController: AbortController | null = null;
  private focusHistoryRequestSeq = 0;
  private destroyed = false;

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

  ngOnInit(): void {
    this.startFocusAutoRefresh();
    this.refreshFocusHistory();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (this.didSelectedOutageMarkerChange(changes)) {
      this.focusScope = 'service';
    }
    if (hasAnyChangedAfterInit(changes, HISTORY_REFRESH_KEYS)) {
      this.refreshFocusHistory();
    }
  }

  private didSelectedOutageMarkerChange(changes: SimpleChanges): boolean {
    if (!hasChangedAfterInit(changes, 'selectedOutage')) {
      return false;
    }
    const next = changes['selectedOutage'].currentValue as GlobeOutagePoint | null;
    const prev = changes['selectedOutage'].previousValue as GlobeOutagePoint | null;
    return Boolean(next && next.markerId !== prev?.markerId);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopFocusAutoRefresh();
    this.focusHistoryAbortController?.abort();
    this.focusHistoryAbortController = null;
    if (this.badgeCopyResetId !== null) {
      clearTimeout(this.badgeCopyResetId);
      this.badgeCopyResetId = null;
    }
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

  get focusIncidentContext(): FocusIncidentContext | null {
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

  private get hasLiveLatencySeries(): boolean {
    return Boolean(this.hasFocusLiveHistory && this.focusHistory?.latencySeries.length);
  }

  private getSimulatedBarScale(status: ServiceStatus): number {
    if (this.effectiveFocusScope !== 'service' || !this.selectedOutage) {
      return 0.1;
    }
    if (status === 'down') return 1;
    return status === 'degraded' ? 0.5 : 0.15;
  }

  get focusLatencyBars(): FocusLatencyBar[] {
    if (this.hasLiveLatencySeries && this.focusHistory) {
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
    const scale = this.getSimulatedBarScale(status);
    return FocusDashboardComponent.simulatedFocusBars.map((height) => ({
      heightPercent: height * scale,
      status,
      title: 'Simulated latency profile',
    }));
  }

  get focusLatencyAxisLabels(): FocusLatencyAxisLabels {
    if (this.hasLiveLatencySeries && this.focusHistory) {
      const series = this.focusHistory.latencySeries;
      const latencies = series.map((p) => p.latencyMs);
      const timestamps = series.map((p) => p.timestamp);
      return {
        minLabel: `${Math.min(...latencies).toLocaleString()} ms`,
        maxLabel: `${Math.max(...latencies).toLocaleString()} ms`,
        startLabel: `${this.formatWindowTimestamp(Math.min(...timestamps))} UTC`,
        endLabel: `${this.formatWindowTimestamp(Math.max(...timestamps))} UTC`,
      };
    }

    return {
      minLabel: '0 ms',
      maxLabel: 'Simulated',
      startLabel: `-${this.focusTimeframeBadgeLabel.toLowerCase()}`,
      endLabel: 'Now',
    };
  }

  get focusUptimeBuckets(): FocusUptimeBucketView[] {
    const buckets = this.hasFocusLiveHistory ? this.focusHistory?.buckets : null;
    if (!buckets || buckets.length === 0) {
      return [];
    }
    return buckets.map((bucket) => ({
      status: bucket.status,
      title: formatBucketTooltip(bucket),
    }));
  }

  get focusLatencyTelemetry(): { avgMs: number | null; peakMs: number | null } {
    if (!this.hasLiveLatencySeries || !this.focusHistory) {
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

  get focusFleetCounts(): FocusFleetCounts {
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

  get focusRecentHeartbeats(): FocusHeartbeatEntry[] {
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

  get focusSimulatedLogEntries(): FocusSimulatedLogEntry[] {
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
    this.serviceSelected.emit(outage);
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

  async copyBadgeMarkdown(): Promise<void> {
    const markdown = this.focusBadgeMarkdown;
    let copied = await copyTextWithClipboardApi(markdown);
    if (this.destroyed) {
      return;
    }
    if (!copied) {
      copied = copyTextWithExecCommand(markdown);
    }
    if (copied && !this.destroyed) {
      this.markBadgeCopied();
    }
  }

  private markBadgeCopied(): void {
    this.ngZone.run(() => {
      this.badgeCopied = true;
      if (this.badgeCopyResetId !== null) {
        clearTimeout(this.badgeCopyResetId);
      }
      this.badgeCopyResetId = setTimeout(() => {
        if (this.destroyed) {
          return;
        }
        this.badgeCopied = false;
        this.badgeCopyResetId = null;
        this.cdr.detectChanges();
      }, 2000);
      this.cdr.detectChanges();
    });
  }

  private isFocusHistoryStale(serviceId: string | null, hours: FocusTimeframeHours): boolean {
    if (!this.focusHistory) {
      return false;
    }
    return this.focusHistory.serviceId !== serviceId || this.focusHistory.hours !== hours;
  }

  private shouldAbortHistoryUpdate(seq: number, signal: AbortSignal): boolean {
    return this.destroyed || seq !== this.focusHistoryRequestSeq || signal.aborted;
  }

  refreshFocusHistory(options?: { bypassCache?: boolean }): void {
    const seq = ++this.focusHistoryRequestSeq;
    this.focusHistoryAbortController?.abort();
    this.focusHistoryAbortController = null;

    if (this.currentSimulation !== 'none' || this.apiMode !== 'live') {
      this.focusHistory = null;
      return;
    }

    const controller = new AbortController();
    this.focusHistoryAbortController = controller;
    const serviceId = this.focusTargetServiceId;
    const hours = this.focusHours;
    if (this.isFocusHistoryStale(serviceId, hours)) {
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
        if (this.shouldAbortHistoryUpdate(seq, controller.signal)) {
          return;
        }
        this.ngZone.run(() => {
          this.focusHistory = isLiveHistoryPayload(history) ? history : null;
          this.cdr.detectChanges();
        });
      });
  }

  private startFocusAutoRefresh(): void {
    this.stopFocusAutoRefresh();
    this.focusRefreshIntervalId = setInterval(() => {
      this.refreshFocusHistory({ bypassCache: true });
    }, FOCUS_AUTO_REFRESH_MS);
  }

  private stopFocusAutoRefresh(): void {
    if (this.focusRefreshIntervalId !== null) {
      clearInterval(this.focusRefreshIntervalId);
      this.focusRefreshIntervalId = null;
    }
  }
}
