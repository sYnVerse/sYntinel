import { provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppComponent } from './app.component';
import { HistoryService } from './history.service';
import { GLOBE_NETWORK_LAYERS_STORAGE_KEY } from './globe-view/network-layers';
import type { GlobeOutagePoint } from './outage.models';

function makeOutage(overrides: Partial<GlobeOutagePoint> = {}): GlobeOutagePoint {
  const id = overrides.id ?? 'simulated-github';
  return {
    id,
    markerId: overrides.markerId ?? id,
    kind: 'outage',
    title: 'GitHub',
    description: 'System operational. All health checks passing.',
    link: 'https://www.githubstatus.com',
    thumbnail: 'https://cdn.simpleicons.org/github/10B981',
    latencyMs: 65,
    latitude: 37.7749,
    longitude: -122.4194,
    uncertaintyKm: 80,
    platform: 'simulated',
    status: 'up',
    service: 'github',
    timestamp: 1700000000000,
    ...overrides,
  };
}

describe('AppComponent', () => {
  let fixture: ComponentFixture<AppComponent>;
  let component: AppComponent;
  const originalUrl = window.location.href;

  beforeEach(async () => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [provideHttpClient()],
    }).compileComponents();

    fixture = TestBed.createComponent(AppComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    fixture.destroy();
    localStorage.clear();
    window.history.replaceState(null, '', originalUrl);
  });

  it('should create the app with expected initial defaults', () => {
    expect(component).toBeTruthy();
    expect(component.apiMode).toBe('loading');
    expect(component.focusMode).toBe(false);
    expect(component.sidebarOpen).toBe(false);
    expect(component.currentSimulation).toBe('none');
    expect(component.sidebarInsetPx).toBe(0);
  });

  it('renders brand header, GitHub link, footer, and hides mode badge while loading', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('.site-title')?.textContent?.trim()).toBe('sYntinel');
    expect(el.querySelector('.site-credits-link')?.getAttribute('href')).toBe(
      'https://github.com/sYnVerse/sYntinel',
    );
    expect(el.querySelector('.app-mode-badge')).toBeNull();
    expect(el.querySelector('.app-footer-overlay')).not.toBeNull();
  });

  it('computes modeLabel and modeTooltip accurately across all modes', () => {
    expect(component.modeLabel).toBe('Loading');
    expect(component.modeTooltip).toContain('Fetching');

    component.apiMode = 'unavailable';
    expect(component.modeLabel).toBe('API Unavailable');
    expect(component.modeTooltip).toContain('wrangler dev');

    component.apiMode = 'simulated';
    component.currentSimulation = 'none';
    expect(component.modeLabel).toBe('Simulation Mode');
    expect(component.modeTooltip).toContain('Simulated Sandbox');

    component.currentSimulation = 'solar-flare';
    expect(component.modeTooltip).toContain('Override active');

    component.apiMode = 'live';
    component.apiProvider = 'pingdom';
    expect(component.modeLabel).toBe('Live: PINGDOM');
    expect(component.modeTooltip).toContain('live Live: PINGDOM API');
  });

  it('renders mode badge with data-mode attribute once loaded', () => {
    component.onOutagesCatalog({
      outages: [makeOutage()],
      mode: 'simulated',
      provider: 'simulated',
    });
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.app-mode-badge') as HTMLElement;
    expect(badge).not.toBeNull();
    expect(badge.getAttribute('data-mode')).toBe('simulated');
    expect(badge.textContent?.trim()).toBe('Simulation Mode');
  });

  it('opens and closes outage search sidebar via search toggle button', () => {
    fixture.detectChanges();
    expect(component.sidebarOpen).toBe(false);
    expect(component.searchLaunchShowsClose).toBe(false);

    component.onSearchToggleClick();
    fixture.detectChanges();
    expect(component.sidebarOpen).toBe(true);
    expect(component.sidebarInsetPx).toBe(640);
    expect(component.searchLaunchShowsClose).toBe(true);

    component.onSidebarClosing();
    expect(component.sidebarInsetPx).toBe(0);
    expect(component.searchLaunchShowsClose).toBe(false);

    component.onSidebarClosed();
    expect(component.sidebarOpen).toBe(false);
    expect(component.selectedOutage).toBeNull();
  });

  it('syncs ?outage= query param when selecting and clearing an outage', () => {
    const github = makeOutage({ id: 'simulated-github', title: 'GitHub' });
    component.onOutageSelected(github);

    expect(component.selectedOutage).toBe(github);
    expect(component.sidebarInsetPx).toBe(640);
    expect(new URL(window.location.href).searchParams.get('outage')).toBe('simulated-github');

    component.onSidebarClosed();
    expect(new URL(window.location.href).searchParams.get('outage')).toBeNull();
  });

  it('keeps selectedOutage reference updated on catalog refresh and clamps sidebar width', () => {
    const initial = makeOutage({ id: 'simulated-github', status: 'up', latencyMs: 50 });
    const updated = makeOutage({ id: 'simulated-github', status: 'down', latencyMs: 4900 });
    component.onOutageSelected(initial);

    component.onOutagesCatalog({
      outages: [updated],
      mode: 'simulated',
      provider: 'simulated',
    });

    expect(component.selectedOutage).toBe(updated);
    expect(component.dataLoaded).toBe(true);

    component.onSidebarLayoutWidth(520.6);
    expect(component.sidebarInsetPx).toBe(521);
    component.onSidebarLayoutWidth(-40);
    expect(component.sidebarInsetPx).toBe(0);
  });

  it('auto-selects fallback outage (simulated-github) when focusMode is active and catalog loads', () => {
    const fallback = makeOutage({ id: 'simulated-github', title: 'GitHub' });
    const other = makeOutage({ id: 'simulated-slack', title: 'Slack' });
    component.focusMode = true;

    component.onOutagesCatalog({
      outages: [other, fallback],
      mode: 'simulated',
      provider: 'simulated',
    });

    expect(component.selectedOutage).toBe(fallback);
    expect(component.sidebarInsetPx).toBe(0);
    expect(new URL(window.location.href).searchParams.get('outage')).toBe('simulated-github');
  });

  it('updates currentSimulation via onSimulationChange', () => {
    component.onSimulationChange('aws-collapse');
    expect(component.currentSimulation).toBe('aws-collapse');
  });

  it('parses ?outage= and ?focus= query parameters on ngOnInit', () => {
    const truthyValues = ['1', 'true', 'yes', 'on', ''];
    for (const v of truthyValues) {
      window.history.replaceState(null, '', `/?focus=${v}&outage=%20simulated-slack%20`);
      component.ngOnInit();
      expect(component.focusMode, `focus=${v}`).toBe(true);
      expect(component.initialOutageQuery).toBe('simulated-slack');
    }

    const falsyValues = ['0', 'false', 'no', 'off'];
    for (const v of falsyValues) {
      window.history.replaceState(null, '', `/?focus=${v}`);
      component.ngOnInit();
      expect(component.focusMode, `focus=${v}`).toBe(false);
      expect(component.initialOutageQuery).toBeNull();
    }
  });

  it('hides focusModeLaunchVisible when sidebar is open on portable UI', () => {
    component.focusMode = false;
    component.portableUiActive = true;
    expect(component.focusModeLaunchVisible).toBe(true);

    component.openOutageSearchSidebar();
    expect(component.focusModeLaunchVisible).toBe(false);

    component.portableUiActive = false;
    expect(component.focusModeLaunchVisible).toBe(true);
  });

  it('toggles Focus mode, updates host class and URL, shows dashboard, and clears overlay', async () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(performance.now());
      return 1;
    });

    fixture.detectChanges();
    component.toggleFocusMode();
    // Guard against re-entrant clicks during transition
    expect(component.focusModeTransitionOverlay).toBe(true);
    component.toggleFocusMode();

    await Promise.resolve();
    expect(component.focusMode).toBe(true);
    expect(component.focusModeHostClass).toBe(true);
    expect(new URL(window.location.href).searchParams.get('focus')).toBe('1');
    expect(fixture.nativeElement.querySelector('.focus-stream-layer')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.site-brand')).toBeNull();
    expect(fixture.nativeElement.querySelector('.app-footer-overlay')).toBeNull();

    vi.advanceTimersByTime(1200);
    expect(component.focusModeTransitionOverlay).toBe(false);

    component.toggleFocusMode();
    await Promise.resolve();
    expect(component.focusMode).toBe(false);
    expect(new URL(window.location.href).searchParams.get('focus')).toBeNull();
    vi.advanceTimersByTime(1200);
    expect(component.focusModeTransitionOverlay).toBe(false);
  });

  it('renders Focus mode dashboard metrics with and without a selected outage', () => {
    fixture.detectChanges(); // run ngOnInit before setting runtime state
    component.focusMode = true;
    component.apiMode = 'simulated';
    component.selectedOutage = null;
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-dashboard-title')?.textContent?.trim()).toBe('Global Network Systems');
    expect(el.querySelector('.focus-dashboard-status-tag')?.textContent?.trim()).toBe('ALL OPERATIONAL');
    expect(el.querySelector('.metric-value')?.textContent?.trim()).toBe('48 ms');
    expect(el.querySelectorAll('.node-dot').length).toBe(12);

    component.selectedOutage = makeOutage({
      title: 'Cloudflare (FRA)',
      status: 'down',
      latencyMs: 6230,
      platform: 'simulated',
      description: 'Carrier signal lost.',
    });
    fixture.detectChanges();

    expect(el.querySelector('.focus-dashboard-title')?.textContent?.trim()).toBe('Cloudflare (FRA)');
    expect(el.querySelector('.focus-dashboard-status-tag')?.textContent?.trim()).toBe('DOWN');
    expect(el.querySelector('.metric-value')?.textContent?.trim()).toBe('6,230 ms');
    expect(el.querySelector('.log-msg')?.textContent?.trim()).toBe('Carrier signal lost.');
    expect(el.querySelector('.focus-history-mode-badge')?.textContent?.trim()).toBe(
      'SIMULATED HISTORY',
    );
  });

  it('renders live persisted latencySeries and transitions in Focus mode when available', async () => {
    const historyService = TestBed.inject(HistoryService);
    historyService.clearCache();
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);
    const fetchSpy = vi.spyOn(historyService, 'fetchHistory').mockResolvedValue({
      mode: 'live',
      provider: 'public-feeds',
      serviceId: null,
      hours: 24,
      generatedAt: baseMs,
      uptimePercent: 97.5,
      totalSamples: 40,
      buckets: [],
      latencySeries: [
        { timestamp: baseMs - 600_000, latencyMs: 60, status: 'up' },
        { timestamp: baseMs - 300_000, latencyMs: 1200, status: 'degraded' },
        { timestamp: baseMs, latencyMs: 3600, status: 'down' },
      ],
      transitions: [
        {
          id: 7,
          serviceId: 'statuspage-github',
          serviceName: 'GitHub',
          provider: 'public-feeds',
          previousStatus: 'up',
          nextStatus: 'down',
          latencyMs: 3600,
          summary: 'Git Operations outage.',
          transitionedAt: baseMs,
        },
      ],
    });

    fixture.detectChanges();
    component.focusMode = true;
    component.apiMode = 'live';
    component.apiProvider = 'public-feeds';
    component.currentSimulation = 'none';
    component.selectedOutage = null;
    component.onOutagesCatalog({
      outages: [],
      mode: 'live',
      provider: 'public-feeds',
    });
    fixture.detectChanges();

    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ serviceId: null, hours: 24 }),
    );
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-history-mode-badge')?.textContent?.trim()).toBe(
      'LIVE 24H HISTORY',
    );
    expect(el.querySelectorAll('.bar-sim').length).toBe(3);
    expect(el.querySelector('.bar-sim')?.getAttribute('data-bar-status')).toBe('up');
    expect(el.querySelectorAll('.bar-sim')[2]?.getAttribute('data-bar-status')).toBe('down');
    expect(el.querySelector('.log-msg')?.textContent).toContain('Git Operations outage.');
  });

  it('clears stale Focus Mode history on service switch and fetches fallback outage history only once', async () => {
    const historyService = TestBed.inject(HistoryService);
    historyService.clearCache();
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);

    let resolveSecond!: (value: Awaited<ReturnType<HistoryService['fetchHistory']>>) => void;
    const secondPromise = new Promise<Awaited<ReturnType<HistoryService['fetchHistory']>>>(
      (resolve) => {
        resolveSecond = resolve;
      },
    );

    const fallbackOutage = makeOutage({
      id: 'simulated-github',
      title: 'GitHub',
      status: 'up',
      description: 'Operational.',
    });
    const otherOutage = makeOutage({
      id: 'statuspage-slack',
      title: 'Slack',
      status: 'down',
      description: 'Slack outage.',
    });

    const fetchSpy = vi
      .spyOn(historyService, 'fetchHistory')
      .mockResolvedValueOnce({
        mode: 'live',
        provider: 'public-feeds',
        serviceId: 'simulated-github',
        hours: 24,
        generatedAt: baseMs,
        uptimePercent: 98.0,
        totalSamples: 20,
        buckets: [],
        latencySeries: [
          { timestamp: baseMs - 600_000, latencyMs: 70, status: 'up' },
          { timestamp: baseMs, latencyMs: 90, status: 'up' },
        ],
        transitions: [
          {
            id: 1,
            serviceId: 'simulated-github',
            serviceName: 'GitHub',
            provider: 'public-feeds',
            previousStatus: 'degraded',
            nextStatus: 'up',
            latencyMs: 90,
            summary: 'GitHub recovered.',
            transitionedAt: baseMs,
          },
        ],
      })
      .mockImplementationOnce(() => secondPromise);

    fixture.detectChanges();
    component.focusMode = true;
    component.currentSimulation = 'none';
    component.selectedOutage = null;

    // Applying fallback outage in onOutagesCatalog should fetch history exactly once (not twice)
    component.onOutagesCatalog({
      outages: [otherOutage, fallbackOutage],
      mode: 'live',
      provider: 'public-feeds',
    });
    fixture.detectChanges();

    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(component.selectedOutage).toBe(fallbackOutage);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ serviceId: 'simulated-github', hours: 24 }),
    );

    const el = fixture.nativeElement as HTMLElement;
    expect(component.hasFocusLiveHistory).toBe(true);
    expect(el.querySelectorAll('.bar-sim').length).toBe(2);
    expect(el.querySelector('.log-msg')?.textContent).toContain('GitHub recovered.');

    // Switching to another service while its fetch is pending clears the previous service's history
    component.onOutageSelected(otherOutage);
    fixture.detectChanges();

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ serviceId: 'statuspage-slack', hours: 24 }),
    );
    expect(component.hasFocusLiveHistory).toBe(false);
    expect(component.focusHistory).toBeNull();
    expect(el.querySelector('.focus-history-mode-badge')?.textContent?.trim()).toBe(
      'SIMULATED HISTORY',
    );
    expect(el.querySelectorAll('.bar-sim').length).toBe(15);
    expect(el.textContent).not.toContain('GitHub recovered.');

    resolveSecond({
      mode: 'live',
      provider: 'public-feeds',
      serviceId: 'statuspage-slack',
      hours: 24,
      generatedAt: baseMs,
      uptimePercent: 80.0,
      totalSamples: 10,
      buckets: [],
      latencySeries: [
        { timestamp: baseMs - 600_000, latencyMs: 1000, status: 'degraded' },
        { timestamp: baseMs - 300_000, latencyMs: 2500, status: 'down' },
        { timestamp: baseMs, latencyMs: 4000, status: 'down' },
      ],
      transitions: [
        {
          id: 2,
          serviceId: 'statuspage-slack',
          serviceName: 'Slack',
          provider: 'public-feeds',
          previousStatus: 'degraded',
          nextStatus: 'down',
          latencyMs: 4000,
          summary: 'Slack outage confirmed.',
          transitionedAt: baseMs,
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(component.hasFocusLiveHistory).toBe(true);
    expect(el.querySelectorAll('.bar-sim').length).toBe(3);
    expect(el.querySelector('.log-msg')?.textContent).toContain('Slack outage confirmed.');
  });

  it('opens Layers popover, toggles switches, persists to localStorage, and dismisses on Escape', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const trigger = el.querySelector('.layers-toggle-btn') as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('#globe-layers-popover')).toBeNull();

    trigger.click();
    fixture.detectChanges();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const cablesSwitch = el.querySelector('[data-layer="submarineCables"]') as HTMLButtonElement;
    expect(cablesSwitch.getAttribute('aria-checked')).toBe('false');
    cablesSwitch.click();
    fixture.detectChanges();

    expect(component.networkLayers.submarineCables).toBe(true);
    expect(component.activeLayersCount).toBe(1);
    expect(el.querySelector('.layers-toggle-btn__badge')?.textContent?.trim()).toBe('1');
    expect(JSON.parse(localStorage.getItem(GLOBE_NETWORK_LAYERS_STORAGE_KEY) || '{}')).toEqual({
      blastRadiusArcs: false,
      cloudRegionsIxps: false,
      submarineCables: true,
    });

    // Escape closes popover
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(component.layersMenuOpen).toBe(false);
    expect(el.querySelector('#globe-layers-popover')).toBeNull();
  });

  it('hides Layers control when focusMode is true', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.layers-control')).not.toBeNull();

    component.focusMode = true;
    fixture.detectChanges();
    expect(el.querySelector('.layers-control')).toBeNull();
  });

  it('closes Layers popover on outside click and keeps it open on inside click', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const trigger = el.querySelector('.layers-toggle-btn') as HTMLButtonElement;
    expect(trigger.getAttribute('aria-controls')).toBeNull();

    trigger.click();
    fixture.detectChanges();
    expect(component.layersMenuOpen).toBe(true);
    expect(trigger.getAttribute('aria-controls')).toBe('globe-layers-popover');

    const popover = el.querySelector('#globe-layers-popover') as HTMLElement;
    popover.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(component.layersMenuOpen).toBe(true);

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(component.layersMenuOpen).toBe(false);
    expect(el.querySelector('#globe-layers-popover')).toBeNull();
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });
});
