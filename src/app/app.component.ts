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
import type { ServiceHistoryResponseDto, ServiceStatus } from './history.models';
import {
  HistoryService,
  formatUtcShortTime,
  formatUtcTime,
} from './history.service';
import type { GlobeOutagePoint } from './outage.models';
import { OutageSidebarComponent } from './outage-sidebar/outage-sidebar.component';

/**
 * When Focus mode is on but no outage is selected, the first key in this list that
 * exists in the active catalog is auto-selected.
 */
const FOCUS_FALLBACK_OUTAGE_KEYS: readonly string[] = ['simulated-github'];

/** Covers layout + WebGL churn while entering/leaving Focus mode */
const FOCUS_MODE_TRANSITION_MS = 1100;
const FOCUS_MODE_TRANSITION_MS_REDUCED = 280;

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
  private portableUiMql: MediaQueryList | null = null;
  private focusHistoryAbortController: AbortController | null = null;
  private focusHistoryRequestSeq = 0;

  focusHistory: ServiceHistoryResponseDto | null = null;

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

  get hasFocusLiveHistory(): boolean {
    return (
      this.focusMode &&
      this.currentSimulation === 'none' &&
      this.apiMode === 'live' &&
      this.focusHistory?.mode === 'live' &&
      this.focusHistory.totalSamples > 0 &&
      this.focusHistory.serviceId === (this.selectedOutage?.id ?? null)
    );
  }

  get focusLatencyBars(): Array<{ heightPercent: number; status: ServiceStatus; title: string }> {
    if (this.hasFocusLiveHistory && this.focusHistory && this.focusHistory.latencySeries.length > 0) {
      const series = this.focusHistory.latencySeries;
      const maxLatency = Math.max(1, ...series.map((p) => p.latencyMs));
      return series.map((point) => ({
        heightPercent: Math.max(8, Math.round((point.latencyMs / maxLatency) * 100)),
        status: point.status,
        title: `${formatUtcShortTime(point.timestamp)} UTC · ${point.latencyMs.toLocaleString()} ms · ${point.status.toUpperCase()}`,
      }));
    }

    const status: ServiceStatus = this.selectedOutage?.status ?? 'up';
    const scale = this.selectedOutage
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

  get focusLogEntries(): Array<{ time: string; message: string; color: string }> {
    if (this.hasFocusLiveHistory && this.focusHistory) {
      const transitions = this.focusHistory.transitions.slice(0, 5);
      if (transitions.length === 0) {
        return [
          {
            time: formatUtcTime(this.focusHistory.generatedAt),
            message: 'No state changes recorded in the last 24 hours.',
            color: '#10B981',
          },
        ];
      }
      return transitions.map((t) => {
        const flow = `${t.previousStatus ? t.previousStatus.toUpperCase() : 'INIT'} → ${t.nextStatus.toUpperCase()}`;
        const prefix = this.selectedOutage ? `${flow}` : `${t.serviceName} (${flow})`;
        return {
          time: formatUtcTime(t.transitionedAt),
          message: `${prefix} · ${t.latencyMs.toLocaleString()} ms — ${t.summary}`,
          color:
            t.nextStatus === 'down'
              ? '#EF4444'
              : t.nextStatus === 'degraded'
                ? '#F59E0B'
                : '#10B981',
        };
      });
    }

    if (this.selectedOutage) {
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
        message: 'Simulated uptime check passed from London',
        color: '#10B981',
      },
      {
        time: '18:52:45',
        message: 'Simulated uptime check passed from Tokyo',
        color: '#10B981',
      },
      {
        time: '18:50:02',
        message: 'Simulated uptime check passed from Silicon Valley',
        color: '#10B981',
      },
    ];
  }

  private refreshFocusHistory(): void {
    const seq = ++this.focusHistoryRequestSeq;
    this.focusHistoryAbortController?.abort();
    this.focusHistoryAbortController = null;

    if (!this.focusMode || this.currentSimulation !== 'none' || this.apiMode !== 'live') {
      this.focusHistory = null;
      return;
    }

    const controller = new AbortController();
    this.focusHistoryAbortController = controller;
    const serviceId = this.selectedOutage?.id ?? null;
    if (this.focusHistory && this.focusHistory.serviceId !== serviceId) {
      this.focusHistory = null;
    }

    void this.historyService
      .fetchHistory({ serviceId, hours: 24, signal: controller.signal })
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

  ngOnDestroy(): void {
    this.focusHistoryAbortController?.abort();
    this.focusHistoryAbortController = null;
    if (this.focusTransitionClearId !== null) {
      clearTimeout(this.focusTransitionClearId);
      this.focusTransitionClearId = null;
    }
    this.portableUiMql?.removeEventListener('change', this.onPortableUiChange);
    this.portableUiMql = null;
  }

  focusModeTransitionOverlay = false;
  focusMode = false;

  selectedOutage: GlobeOutagePoint | null = null;
  allOutages: GlobeOutagePoint[] = [];
  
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
        this.panelCloseAnimationStarted = false;
        if (this.selectedOutage) {
          this.sidebarInsetPx = 0;
        }
        this.refreshFocusHistory();
      } else {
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
    const u = new URL(window.location.href);
    const rawOutage = u.searchParams.get('outage');
    this.initialOutageQuery = rawOutage?.trim() ? rawOutage.trim() : null;
    this.focusMode = parseFocusQueryParam(u.searchParams.get('focus'));
    if (this.focusMode) {
      this.layersMenuOpen = false;
      this.panelCloseAnimationStarted = false;
      if (this.selectedOutage) {
        this.sidebarInsetPx = 0;
      }
      this.refreshFocusHistory();
    }
  }



  onOutageSelected(outage: GlobeOutagePoint): void {
    this.selectedOutage = outage;
    this.panelCloseAnimationStarted = false;
    this.sidebarInsetPx =
      this.focusMode && this.selectedOutage ? 0 : 640;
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
    const u = new URL(window.location.href);
    if (this.selectedOutage?.markerId) {
      u.searchParams.set('outage', this.selectedOutage.markerId);
    } else {
      u.searchParams.delete('outage');
    }
    if (this.focusMode) {
      u.searchParams.set('focus', '1');
    } else {
      u.searchParams.delete('focus');
    }
    window.history.replaceState(window.history.state, '', u.toString());
  }
}

function parseFocusQueryParam(raw: string | null): boolean {
  if (raw === null) return false;
  const v = raw.trim().toLowerCase();
  if (v === '' || v === '1' || v === 'true' || v === 'yes' || v === 'on') {
    return true;
  }
  return false;
}
