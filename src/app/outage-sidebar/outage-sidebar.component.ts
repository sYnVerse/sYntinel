import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges,
  ViewChild,
  inject,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import type { GlobeOutagePoint, IncidentTimelineUpdateDto } from '../outage.models';
import {
  formatElapsedDuration,
  formatIncidentTimestampUtc,
  type ShareableStatusFilter,
} from '../url-state';
import {
  ALL_OUTAGE_CATEGORIES,
  OUTAGE_STATUS_FILTERS,
  computeMyStackSummary,
  filterOutages,
  hasActiveOutageFilters,
  type MyStackSummary,
  type OutageCategory,
  type OutageStatusFilter,
} from '../outage-filters';
import type {
  RegionalProbeMetricDto,
  ServiceHistoryResponseDto,
  StatusTransitionDto,
  UptimeBucketStatus,
} from '../history.models';
import { HistoryService, formatBucketTooltip, formatUtcTime } from '../history.service';

@Component({
  selector: 'app-outage-sidebar',
  standalone: true,
  imports: [DecimalPipe],
  templateUrl: './outage-sidebar.component.html',
  styleUrl: './outage-sidebar.component.css',
})
export class OutageSidebarComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy {
  private static readonly slideMs = 380;
  private static readonly mobileSidebarMaxCssPx = 768;
  private static readonly simulatedCellCount = 30;

  private readonly ngZone = inject(NgZone);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly historyService = inject(HistoryService);

  serviceHistory: ServiceHistoryResponseDto | null = null;
  private historyAbortController: AbortController | null = null;
  private historyRequestSeq = 0;

  @Input() outage: GlobeOutagePoint | null = null;
  @Input() allOutages: GlobeOutagePoint[] = [];
  @Input() currentSimulation = 'none';
  @Input() dataLoaded = false;
  @Input() apiMode: 'live' | 'simulated' | 'loading' | 'unavailable' = 'loading';
  @Input() apiProvider = 'loading';
  @Input() activeStatusFilter: ShareableStatusFilter | null = null;
  @Input() searchQuery = '';
  @Input() statusFilters: ReadonlySet<OutageStatusFilter> = new Set();
  @Input() categoryFilters: ReadonlySet<OutageCategory> = new Set();
  @Input() myStackOnly = false;
  @Input() pinnedIds: ReadonlySet<string> = new Set();

  shareLinkCopied = false;
  private shareLinkResetId: ReturnType<typeof setTimeout> | null = null;

  readonly drawerStatusFilterOptions: ReadonlyArray<{
    value: ShareableStatusFilter | null;
    label: string;
  }> = [
    { value: null, label: 'All' },
    { value: 'down', label: 'Down' },
    { value: 'degraded', label: 'Degraded' },
    { value: 'up', label: 'Up' },
  ];
  readonly statusFilterOptions = OUTAGE_STATUS_FILTERS;
  readonly categoryFilterOptions = ALL_OUTAGE_CATEGORIES;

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

  get modeExplanation(): string {
    if (this.appMode === 'loading') return 'Loading status data…';
    if (this.appMode === 'unavailable') {
      return 'Outage API unreachable — start the Cloudflare Worker (npx wrangler dev) or redeploy with API secrets configured';
    }
    if (this.appMode === 'simulated') {
      if (this.currentSimulation !== 'none') {
        return 'Disaster preset override active';
      }
      return 'Running in simulated sandbox mode';
    }
    return `Connected to ${this.modeLabel} feed`;
  }

  @Output() closing = new EventEmitter<void>();
  @Output() closed = new EventEmitter<void>();
  @Output() outagePick = new EventEmitter<GlobeOutagePoint>();
  @Output() simulationChange = new EventEmitter<string>();
  @Output() resizeActiveChange = new EventEmitter<boolean>();
  @Output() layoutWidthPxChange = new EventEmitter<number>();
  @Output() statusFilterChange = new EventEmitter<ShareableStatusFilter | null>();
  @Output() searchQueryChange = new EventEmitter<string>();
  @Output() statusFilterToggle = new EventEmitter<OutageStatusFilter>();
  @Output() categoryFilterToggle = new EventEmitter<OutageCategory>();
  @Output() myStackOnlyChange = new EventEmitter<boolean>();
  @Output() pinToggle = new EventEmitter<string>();
  @Output() clearFilters = new EventEmitter<void>();

  @ViewChild('panelRef', { read: ElementRef })
  panelRef?: ElementRef<HTMLElement>;

  panelWidthPx: number | null = 640;
  isMobileSidebarLayout = false;
  panelWidthDragActive = false;
  panelOpen = false;

  private resizeStartX = 0;
  private resizeStartWidth = 0;
  private layoutEmitRaf = 0;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  outageSearchSectionExpanded = true;
  simulatorSectionExpanded = false;

  get outageSearchDockSummary(): string {
    const active = this.allOutages.filter((o) => o.status !== 'up').length;
    if (!this.dataLoaded) return 'Loading…';
    return active === 0
      ? 'All systems operational'
      : active === 1
        ? '1 active incident'
        : `${active} active incidents`;
  }

  get incidentRegionLabel(): string {
    if (!this.outage) return 'Unknown';
    if (this.outage.region?.trim()) return this.outage.region.trim();
    return `${this.outage.latitude.toFixed(2)}, ${this.outage.longitude.toFixed(2)}`;
  }

  get incidentStartedAtLabel(): string {
    if (!this.outage) return 'Unknown';
    return formatIncidentTimestampUtc(this.outage.startedAt ?? this.outage.timestamp);
  }

  get incidentElapsedLabel(): string {
    if (!this.outage) return 'Unknown';
    if (this.outage.status === 'up' && !this.outage.startedAt) {
      return 'Operational';
    }
    return formatElapsedDuration(this.outage.startedAt ?? this.outage.timestamp);
  }

  get incidentAffectedComponents(): string[] {
    return Array.isArray(this.outage?.affectedComponents) ? this.outage!.affectedComponents! : [];
  }

  get incidentTimelineUpdates(): IncidentTimelineUpdateDto[] {
    return Array.isArray(this.outage?.incidentUpdates) ? this.outage!.incidentUpdates! : [];
  }

  selectStatusFilter(filter: ShareableStatusFilter | null): void {
    this.statusFilterChange.emit(filter);
  }

  async copyShareLink(): Promise<void> {
    if (typeof window === 'undefined') return;
    const url = window.location.href;
    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (copied) {
      this.shareLinkCopied = true;
      if (this.shareLinkResetId !== null) clearTimeout(this.shareLinkResetId);
      this.shareLinkResetId = setTimeout(() => {
        this.shareLinkCopied = false;
        this.shareLinkResetId = null;
        this.cdr.markForCheck();
      }, 2000);
      this.cdr.markForCheck();
    }
  }

  get myServicesCount(): number {
    return this.allOutages.filter((o) => this.isMyService(o)).length;
  }

  isMyService(outage: GlobeOutagePoint): boolean {
    return outage.platform === 'custom' || outage.category === 'My Services';
  }

  platformTagLabel(outage: GlobeOutagePoint): string {
    if (this.isMyService(outage)) return 'My Services';
    if (outage.platform === 'simulated') return 'Simulated';
    return outage.platform.toUpperCase();
  }

  get filtersActive(): boolean {
    return hasActiveOutageFilters({
      search: this.searchQuery,
      statuses: this.statusFilters,
      categories: this.categoryFilters,
      myStackOnly: this.myStackOnly,
    });
  }

  get myStackSummary(): MyStackSummary {
    return computeMyStackSummary(this.allOutages, this.pinnedIds);
  }

  get filteredBrowseOutages(): GlobeOutagePoint[] {
    return filterOutages(this.sortedBrowseOutages, {
      search: this.searchQuery,
      statuses: this.statusFilters,
      categories: this.categoryFilters,
      myStackOnly: this.myStackOnly,
      pinnedIds: this.pinnedIds,
    });
  }

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchQueryChange.emit(value);
  }

  onClearSearch(): void {
    this.searchQueryChange.emit('');
  }

  toggleStatusFilter(status: OutageStatusFilter): void {
    this.statusFilterToggle.emit(status);
  }

  toggleCategoryFilter(category: OutageCategory): void {
    this.categoryFilterToggle.emit(category);
  }

  toggleMyStackOnly(): void {
    this.myStackOnlyChange.emit(!this.myStackOnly);
  }

  onPinClick(event: MouseEvent, serviceId: string): void {
    event.stopPropagation();
    this.pinToggle.emit(serviceId);
  }

  isPinned(serviceId: string): boolean {
    return this.pinnedIds.has(serviceId);
  }

  onClearAllFilters(): void {
    this.clearFilters.emit();
  }

  get sortedBrowseOutages(): GlobeOutagePoint[] {
    const source = this.activeStatusFilter
      ? this.allOutages.filter((o) => o.status === this.activeStatusFilter)
      : this.allOutages;
    return source.slice().sort((a, b) => {
      const statusWeight = { down: 3, degraded: 2, up: 1 };
      const weightA = statusWeight[a.status] || 0;
      const weightB = statusWeight[b.status] || 0;
      if (weightA !== weightB) {
        return weightB - weightA;
      }
      return b.latencyMs - a.latencyMs;
    });
  }

  pickOutageFromBrowse(s: GlobeOutagePoint): void {
    this.outagePick.emit(s);
  }

  isActiveBrowseCard(s: GlobeOutagePoint): boolean {
    return this.outage?.markerId === s.markerId;
  }

  triggerSimulation(disasterType: string): void {
    this.simulationChange.emit(disasterType);
  }

  private mobileLayoutMql: MediaQueryList | null = null;

  private readonly onMobileLayoutMqlChange = (): void => {
    this.applyMobileSidebarLayoutFromMql();
  };

  private readonly onWindowResizeForMobileWidth = (): void => {
    if (!this.isMobileSidebarLayout) return;
    this.ngZone.run(() => {
      this.panelWidthPx = window.innerWidth;
      this.scheduleLayoutWidthEmit();
    });
  };

  ngOnInit(): void {
    this.setupMobileSidebarLayoutListener();
  }

  ngAfterViewInit(): void {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.panelOpen = true;
      });
    });
    queueMicrotask(() => this.emitLayoutWidth());
  }

  get hasLiveHistory(): boolean {
    return (
      this.currentSimulation === 'none' &&
      this.apiMode === 'live' &&
      this.serviceHistory?.mode === 'live' &&
      this.serviceHistory.totalSamples > 0 &&
      this.serviceHistory.serviceId === (this.outage?.id ?? null)
    );
  }

  get timelineHeaderLabel(): string {
    return this.hasLiveHistory ? 'Live 24h Uptime Log' : 'Simulated 24h Uptime Log';
  }

  get timelineSummaryLabel(): string {
    if (this.hasLiveHistory) {
      return this.formatLiveSummaryLabel();
    }
    return this.formatSimulatedSummaryLabel();
  }

  private formatLiveSummaryLabel(): string {
    const pct = this.serviceHistory?.uptimePercent;
    if (pct === null || pct === undefined) {
      return 'Persisted History';
    }
    const formatted = Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
    return `${formatted}% Uptime`;
  }

  private formatSimulatedSummaryLabel(): string {
    const status = this.outage?.status;
    if (status === 'down') return 'Critical Failure';
    return status === 'degraded' ? 'Degraded Performance' : '100% Operational';
  }

  get timelineSummaryColor(): string {
    if (this.hasLiveHistory) {
      return this.getLiveSummaryColor();
    }
    return this.getSimulatedSummaryColor();
  }

  private getLiveSummaryColor(): string {
    const pct = this.serviceHistory?.uptimePercent;
    if (pct === null || pct === undefined) {
      return '#10B981';
    }
    if (pct < 95) return '#EF4444';
    return pct < 99.5 ? '#F59E0B' : '#10B981';
  }

  private getSimulatedSummaryColor(): string {
    const status = this.outage?.status;
    if (status === 'down') return '#EF4444';
    return status === 'degraded' ? '#F59E0B' : '#10B981';
  }

  private get hasLiveBuckets(): boolean {
    return Boolean(this.hasLiveHistory && this.serviceHistory?.buckets.length);
  }

  private simulatedCellStatus(status: UptimeBucketStatus, index: number): UptimeBucketStatus {
    if (status === 'down') {
      return index > 25 ? 'down' : 'up';
    }
    if (status === 'degraded') {
      return index > 22 ? 'degraded' : 'up';
    }
    return 'up';
  }

  get timelineCells(): Array<{ status: UptimeBucketStatus; title: string }> {
    if (this.hasLiveBuckets && this.serviceHistory) {
      return this.serviceHistory.buckets.map((bucket) => ({
        status: bucket.status,
        title: formatBucketTooltip(bucket),
      }));
    }

    const status = this.outage?.status ?? 'up';
    return Array.from({ length: OutageSidebarComponent.simulatedCellCount }, (_, index) => {
      const cellStatus = this.simulatedCellStatus(status, index);
      return {
        status: cellStatus,
        title: `Simulated 24h window · ${cellStatus.toUpperCase()}`,
      };
    });
  }

  get liveTransitions(): StatusTransitionDto[] {
    return this.hasLiveHistory && this.serviceHistory ? this.serviceHistory.transitions : [];
  }

  get regionalLatencyMetrics(): RegionalProbeMetricDto[] {
    const metrics = this.hasLiveHistory ? this.serviceHistory?.regionalLatency : undefined;
    return Array.isArray(metrics) ? metrics : [];
  }

  formatTransitionTime(epochMs: number): string {
    return formatUtcTime(epochMs);
  }

  private shouldRefreshHistory(changes: SimpleChanges): boolean {
    return Boolean(changes['outage'] || changes['currentSimulation'] || changes['apiMode']);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['outage']) {
      queueMicrotask(() => this.emitLayoutWidth());
    }
    if (this.shouldRefreshHistory(changes)) {
      this.refreshServiceHistory();
    }
  }

  private get canFetchLiveHistory(): boolean {
    return Boolean(this.outage?.id) && this.currentSimulation === 'none' && this.apiMode === 'live';
  }

  private isLiveHistoryResponse(
    history: ServiceHistoryResponseDto | null,
  ): history is ServiceHistoryResponseDto {
    return Boolean(history && history.mode === 'live' && history.totalSamples > 0);
  }

  private resetHistoryIfServiceChanged(targetServiceId: string): void {
    if (this.serviceHistory && this.serviceHistory.serviceId !== targetServiceId) {
      this.serviceHistory = null;
    }
  }

  private refreshServiceHistory(): void {
    const seq = ++this.historyRequestSeq;
    this.historyAbortController?.abort();
    this.historyAbortController = null;

    if (!this.canFetchLiveHistory || !this.outage?.id) {
      this.serviceHistory = null;
      return;
    }

    const controller = new AbortController();
    this.historyAbortController = controller;
    const targetServiceId = this.outage.id;
    this.resetHistoryIfServiceChanged(targetServiceId);

    void this.historyService
      .fetchHistory({ serviceId: targetServiceId, hours: 24, signal: controller.signal })
      .then((history) => {
        if (seq !== this.historyRequestSeq || controller.signal.aborted) {
          return;
        }
        this.serviceHistory = this.isLiveHistoryResponse(history) ? history : null;
        this.cdr.markForCheck();
      });
  }

  toggleOutageSearchSection(): void {
    this.outageSearchSectionExpanded = !this.outageSearchSectionExpanded;
  }

  toggleSimulatorSection(): void {
    this.simulatorSectionExpanded = !this.simulatorSectionExpanded;
  }

  onCloseClick(): void {
    if (this.closeTimer !== null) return;
    this.closing.emit();
    this.panelOpen = false;
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      this.closed.emit();
    }, OutageSidebarComponent.slideMs);
  }

  onResizeMouseDown(ev: MouseEvent): void {
    if (this.isMobileSidebarLayout) return;
    ev.preventDefault();
    this.panelWidthDragActive = true;
    this.resizeActiveChange.emit(true);
    this.resizeStartX = ev.clientX;
    this.resizeStartWidth =
      this.panelWidthPx ??
      (ev.currentTarget as HTMLElement).closest('.panel')?.getBoundingClientRect().width ??
      640;

    window.addEventListener('mousemove', this.onResizeMouseMove);
    window.addEventListener('mouseup', this.onResizeMouseUp);
  }

  ngOnDestroy(): void {
    this.historyAbortController?.abort();
    this.historyAbortController = null;
    this.teardownMobileSidebarLayoutListener();
    window.removeEventListener('mousemove', this.onResizeMouseMove);
    window.removeEventListener('mouseup', this.onResizeMouseUp);
    if (this.layoutEmitRaf) cancelAnimationFrame(this.layoutEmitRaf);
    if (this.closeTimer !== null) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    if (this.shareLinkResetId !== null) {
      clearTimeout(this.shareLinkResetId);
      this.shareLinkResetId = null;
    }
    if (this.panelWidthDragActive) this.resizeActiveChange.emit(false);
  }

  private readonly onResizeMouseMove = (ev: MouseEvent): void => {
    if (!this.panelWidthDragActive) return;

    const delta = this.resizeStartX - ev.clientX;
    const next = this.resizeStartWidth + delta;
    const gutter = 12;
    const max = Math.max(gutter + 160, window.innerWidth - gutter);
    const minCandidate = Math.min(520, window.innerWidth);
    const min = Math.min(minCandidate, max);
    this.panelWidthPx = Math.max(min, Math.min(max, next));
    this.scheduleLayoutWidthEmit();
  };

  private readonly onResizeMouseUp = (): void => {
    if (!this.panelWidthDragActive) return;
    this.panelWidthDragActive = false;
    this.resizeActiveChange.emit(false);
    window.removeEventListener('mousemove', this.onResizeMouseMove);
    window.removeEventListener('mouseup', this.onResizeMouseUp);
    if (this.layoutEmitRaf) {
      cancelAnimationFrame(this.layoutEmitRaf);
      this.layoutEmitRaf = 0;
    }
    this.emitLayoutWidth();
  };

  private scheduleLayoutWidthEmit(): void {
    if (this.layoutEmitRaf) return;
    this.layoutEmitRaf = requestAnimationFrame(() => {
      this.layoutEmitRaf = 0;
      this.emitLayoutWidth();
    });
  }

  private emitLayoutWidth(): void {
    const el = this.panelRef?.nativeElement;
    if (!el) return;
    const w = Math.round(el.getBoundingClientRect().width);
    if (w > 0) this.layoutWidthPxChange.emit(w);
  }

  private setupMobileSidebarLayoutListener(): void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const q = `(max-width: ${OutageSidebarComponent.mobileSidebarMaxCssPx}px)`;
    this.mobileLayoutMql = window.matchMedia(q);
    this.applyMobileSidebarLayoutFromMql();
    this.mobileLayoutMql.addEventListener('change', this.onMobileLayoutMqlChange);
    window.addEventListener('resize', this.onWindowResizeForMobileWidth);
  }

  private teardownMobileSidebarLayoutListener(): void {
    this.mobileLayoutMql?.removeEventListener('change', this.onMobileLayoutMqlChange);
    this.mobileLayoutMql = null;
    window.removeEventListener('resize', this.onWindowResizeForMobileWidth);
  }

  private applyMobileSidebarLayoutFromMql(): void {
    const next = this.mobileLayoutMql?.matches ?? false;
    this.ngZone.run(() => {
      this.isMobileSidebarLayout = next;
      if (next) {
        this.panelWidthPx = window.innerWidth;
      } else if (this.panelWidthPx === null || this.panelWidthPx >= window.innerWidth) {
        this.panelWidthPx = 640;
      }
      this.scheduleLayoutWidthEmit();
    });
  }
}
