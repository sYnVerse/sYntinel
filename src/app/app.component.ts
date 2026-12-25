import {
  ChangeDetectorRef,
  Component,
  HostBinding,
  OnDestroy,
  OnInit,
  ViewChild,
} from '@angular/core';
import { FocusDashboardComponent } from './focus-dashboard/focus-dashboard.component';
import { GlobeViewComponent } from './globe-view/globe-view.component';
import {
  loadGlobeNetworkLayers,
  saveGlobeNetworkLayers,
  type GlobeNetworkLayers,
} from './globe-view/network-layers';
import { LayersControlComponent } from './layers-control/layers-control.component';
import {
  filterOutages,
  hasActiveOutageFilters,
  loadMyStackIds,
  saveMyStackIds,
  type OutageCategory,
  type OutageStatusFilter,
} from './outage-filters';
import type { GlobeOutagePoint } from './outage.models';
import { OutageSidebarComponent } from './outage-sidebar/outage-sidebar.component';
import { AppFooterComponent } from './shell-chrome/app-footer.component';
import { AppHeaderComponent } from './shell-chrome/app-header.component';
import { FocusModeToggleComponent } from './shell-chrome/focus-mode-toggle.component';
import { FocusTransitionOverlayComponent } from './shell-chrome/focus-transition-overlay.component';
import {
  applyShareableUrlState,
  parseShareableUrlState,
  type ShareableStatusFilter,
} from './url-state';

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
  imports: [
    AppHeaderComponent,
    AppFooterComponent,
    FocusModeToggleComponent,
    FocusTransitionOverlayComponent,
    LayersControlComponent,
    FocusDashboardComponent,
    GlobeViewComponent,
    OutageSidebarComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit, OnDestroy {
  @ViewChild(OutageSidebarComponent) private outageSidebar?: OutageSidebarComponent;

  private focusTransitionClearId: ReturnType<typeof setTimeout> | null = null;
  private portableUiMql: MediaQueryList | null = null;

  networkLayers: GlobeNetworkLayers = loadGlobeNetworkLayers();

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

  constructor(private readonly cdr: ChangeDetectorRef) {}

  /** Active simulation event: 'none' | 'solar-flare' | 'global-dns' | 'aws-collapse' */
  currentSimulation = 'none';

  dataLoaded = false;
  apiMode: 'live' | 'simulated' | 'loading' | 'unavailable' = 'loading';
  apiProvider = 'loading';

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

  private sidebarExplicitOpen = false;
  private panelCloseAnimationStarted = false;
  private initialOutageCatalogHandled = false;
  sidebarPanelResizing = false;

  @HostBinding('style.--sidebar-inset.px')
  sidebarInsetPx = 0;

  @HostBinding('class.app-root--focus-mode')
  get focusModeHostClass(): boolean {
    return this.focusMode;
  }

  initialOutageQuery: string | null = null;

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

  get sidebarOpen(): boolean {
    return this.selectedOutage !== null || this.sidebarExplicitOpen;
  }

  get focusModeLaunchVisible(): boolean {
    return !this.focusMode && (!this.sidebarOpen || !this.portableUiActive);
  }

  get searchLaunchShowsClose(): boolean {
    return this.sidebarOpen && !this.panelCloseAnimationStarted;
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
      this.panelCloseAnimationStarted = false;
      if (this.selectedOutage) {
        this.sidebarInsetPx = 0;
      }
    }
  }

  ngOnDestroy(): void {
    if (this.focusTransitionClearId !== null) {
      clearTimeout(this.focusTransitionClearId);
      this.focusTransitionClearId = null;
    }
    this.portableUiMql?.removeEventListener('change', this.onPortableUiChange);
    this.portableUiMql = null;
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
        this.sidebarExplicitOpen = false;
        this.panelCloseAnimationStarted = false;
        this.sidebarInsetPx = 0;
      } else if (this.sidebarOpen) {
        this.sidebarInsetPx = 640;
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

  onSearchToggleClick(): void {
    if (this.sidebarOpen) {
      this.panelCloseAnimationStarted = true;
      this.cdr.detectChanges();
      this.outageSidebar?.onCloseClick();
    } else {
      this.openOutageSearchSidebar();
    }
  }

  toggleNetworkLayer(key: keyof GlobeNetworkLayers): void {
    this.networkLayers = {
      ...this.networkLayers,
      [key]: !this.networkLayers[key],
    };
    saveGlobeNetworkLayers(this.networkLayers);
  }

  onOutagesCatalog(event: {
    outages: GlobeOutagePoint[];
    mode: 'live' | 'simulated' | 'unavailable';
    provider: string;
  }): void {
    this.allOutages = event.outages;
    this.apiMode = event.mode;
    this.apiProvider = event.provider;
    this.dataLoaded = true;
    this.recomputeVisibleGlobeMarkerIds();

    // Maintain selection reference if outages list refreshes
    if (this.selectedOutage) {
      const match = event.outages.find((o) => o.markerId === this.selectedOutage?.markerId);
      if (match) {
        this.selectedOutage = match;
      }
    } else if (!this.initialOutageCatalogHandled && this.initialOutageQuery?.trim()) {
      const want = this.initialOutageQuery.trim().toLowerCase();
      const match = event.outages.find((o) => o.markerId.toLowerCase() === want);
      if (match) {
        this.initialOutageCatalogHandled = true;
        this.selectedOutage = match;
        this.sidebarInsetPx = this.focusMode ? 0 : 640;
      } else if (this.focusMode) {
        this.applyFocusFallbackOutageIfNeeded();
      }
    } else if (this.focusMode) {
      this.applyFocusFallbackOutageIfNeeded();
    }
  }

  onOutageSelected(outage: GlobeOutagePoint): void {
    this.selectedOutage = outage;
    this.panelCloseAnimationStarted = false;
    this.sidebarInsetPx = this.focusMode && this.selectedOutage ? 0 : 640;
    this.syncUrlQueryParams();
  }

  onSimulationChange(disasterType: string): void {
    this.currentSimulation = disasterType;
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
  }

  onSidebarLayoutWidth(px: number): void {
    this.sidebarInsetPx = Math.max(0, Math.round(px));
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

  private focusTransitionDurationMs(): number {
    if (typeof matchMedia === 'undefined') {
      return FOCUS_MODE_TRANSITION_MS;
    }
    return matchMedia('(prefers-reduced-motion: reduce)').matches
      ? FOCUS_MODE_TRANSITION_MS_REDUCED
      : FOCUS_MODE_TRANSITION_MS;
  }

  private applyFocusFallbackOutageIfNeeded(): boolean {
    if (this.selectedOutage || this.allOutages.length === 0) {
      return false;
    }
    for (const key of FOCUS_FALLBACK_OUTAGE_KEYS) {
      const want = key.toLowerCase();
      const hit = this.allOutages.find((o) => o.markerId.toLowerCase() === want);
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
