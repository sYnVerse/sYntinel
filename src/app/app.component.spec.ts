import { provideHttpClient } from '@angular/common/http';
import { ComponentFixture, DeferBlockBehavior, TestBed } from '@angular/core/testing';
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
      deferBlockBehavior: DeferBlockBehavior.Playthrough,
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

  it('closes outage search sidebar when entering Focus mode on desktop without a selected outage', async () => {
    vi.useFakeTimers();

    fixture.detectChanges();
    component.portableUiActive = false;
    component.selectedOutage = null;

    component.openOutageSearchSidebar();
    fixture.detectChanges();
    expect(component.sidebarOpen).toBe(true);
    expect(component.sidebarInsetPx).toBe(640);
    expect(fixture.nativeElement.querySelector('app-outage-sidebar')).not.toBeNull();

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(performance.now());
      return 1;
    });

    component.toggleFocusMode();
    await Promise.resolve();
    vi.advanceTimersByTime(1200);
    expect(component.focusMode).toBe(true);
    expect(component.sidebarOpen).toBe(false);
    expect(component.sidebarInsetPx).toBe(0);
    expect(fixture.nativeElement.querySelector('app-outage-sidebar')).toBeNull();

    component.toggleFocusMode();
    await Promise.resolve();
    vi.advanceTimersByTime(1200);
    expect(component.focusMode).toBe(false);
    expect(component.sidebarOpen).toBe(false);
    expect(fixture.nativeElement.querySelector('app-outage-sidebar')).toBeNull();
  });

  it('renders Focus mode dashboard metrics with and without a selected outage (and no fake probe dots)', () => {
    fixture.detectChanges(); // run ngOnInit before setting runtime state
    component.focusMode = true;
    component.apiMode = 'simulated';
    component.selectedOutage = null;
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-stream-layer__cover')?.getAttribute('aria-hidden')).toBeNull();
    expect(el.querySelector('.focus-dashboard')?.getAttribute('role')).toBe('region');
    expect(el.querySelector('.focus-dashboard')?.getAttribute('aria-label')).toBe(
      'Focus mode NOC dashboard',
    );
    expect(el.querySelector('.focus-dashboard-title')?.textContent?.trim()).toBe('Global Network Systems');
    expect(el.querySelector('.focus-dashboard-status-tag')?.textContent?.trim()).toBe('ALL OPERATIONAL');
    expect(el.querySelector('.metric-value')?.textContent?.trim()).toBe('48 ms');
    expect(el.querySelectorAll('.node-dot').length).toBe(0);
    expect(el.textContent).not.toContain('Active Probe Nodes');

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

  it('switches timeframe pills, toggles scope, renders SLA & Fleet telemetry, filters transitions, and shows D1 heartbeats when empty', async () => {
    const historyService = TestBed.inject(HistoryService);
    historyService.clearCache();
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);

    const outages = [
      makeOutage({ id: 'svc-up', title: 'GitHub', status: 'up', latencyMs: 60 }),
      makeOutage({ id: 'svc-deg', title: 'Slack', status: 'degraded', latencyMs: 900 }),
      makeOutage({ id: 'svc-down', title: 'AWS us-east-1', status: 'down', latencyMs: 4200 }),
    ];

    const fetchSpy = vi
      .spyOn(historyService, 'fetchHistory')
      .mockImplementation(async (opts) => ({
        mode: 'live',
        provider: 'public-feeds',
        serviceId: opts?.serviceId ?? null,
        hours: opts?.hours ?? 24,
        generatedAt: baseMs,
        uptimePercent: 92.5,
        totalSamples: 40,
        buckets: [
          {
            startMs: baseMs - 3600_000,
            endMs: baseMs - 1800_000,
            status: 'up',
            avgLatencyMs: 60,
            maxLatencyMs: 80,
            sampleCount: 10,
            upCount: 10,
          },
          {
            startMs: baseMs - 1800_000,
            endMs: baseMs,
            status: 'down',
            avgLatencyMs: 1200,
            maxLatencyMs: 4200,
            sampleCount: 10,
            upCount: 7,
          },
        ],
        latencySeries: [
          { timestamp: baseMs - 600_000, latencyMs: 100, status: 'up' },
          { timestamp: baseMs - 300_000, latencyMs: 900, status: 'degraded' },
          { timestamp: baseMs, latencyMs: 4200, status: 'down' },
        ],
        transitions:
          opts?.hours === 168
            ? []
            : [
                {
                  id: 1,
                  serviceId: 'svc-down',
                  serviceName: 'AWS us-east-1',
                  provider: 'public-feeds',
                  previousStatus: 'up',
                  nextStatus: 'down',
                  latencyMs: 4200,
                  summary: 'AWS regional outage.',
                  transitionedAt: baseMs,
                },
                {
                  id: 2,
                  serviceId: 'svc-deg',
                  serviceName: 'Slack',
                  provider: 'public-feeds',
                  previousStatus: 'up',
                  nextStatus: 'degraded',
                  latencyMs: 900,
                  summary: 'Slack elevated latency.',
                  transitionedAt: baseMs - 120_000,
                },
              ],
      }));

    fixture.detectChanges();
    component.focusMode = true;
    component.selectedOutage = outages[2];
    component.onOutagesCatalog({
      outages,
      mode: 'live',
      provider: 'public-feeds',
    });
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    // Initial fetch for selected service at 24h
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ serviceId: 'svc-down', hours: 24 }),
    );
    expect(el.querySelector('[data-testid="focus-sla-uptime"]')?.textContent?.trim()).toBe('92.5%');
    expect(el.querySelector('[data-testid="focus-sla-samples"]')?.textContent?.trim()).toBe('40');
    expect(el.querySelector('[data-testid="focus-sla-avg"]')?.textContent?.trim()).toBe('1,733 ms');
    expect(el.querySelector('[data-testid="focus-sla-peak"]')?.textContent?.trim()).toBe('4,200 ms');
    expect(el.querySelector('[data-testid="focus-fleet-counts"]')?.textContent).toContain('Up 1');
    expect(el.querySelector('[data-testid="focus-fleet-counts"]')?.textContent).toContain('Degraded 1');
    expect(el.querySelector('[data-testid="focus-fleet-counts"]')?.textContent).toContain('Down 1');
    expect(el.querySelectorAll('.focus-uptime-cell').length).toBe(2);

    // Service switcher sorts down -> degraded -> up
    const pills = Array.from(el.querySelectorAll('.focus-service-pill')) as HTMLButtonElement[];
    expect(pills.map((p) => p.getAttribute('data-service-id'))).toEqual([
      'svc-down',
      'svc-deg',
      'svc-up',
    ]);

    // Filter transitions by severity
    expect(el.querySelectorAll('.focus-transition-row').length).toBe(2);
    (el.querySelector('[data-severity-filter="down"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.focus-transition-row').length).toBe(1);
    expect(el.querySelector('.focus-transition-row')?.textContent).toContain('AWS regional outage.');

    (el.querySelector('[data-severity-filter="degraded"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.focus-transition-row').length).toBe(1);
    expect(el.querySelector('.focus-transition-row')?.textContent).toContain('Slack elevated latency.');

    (el.querySelector('[data-severity-filter="all"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    // Toggle Global Fleet scope
    (el.querySelector('[data-scope="fleet"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(fetchSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ serviceId: null, hours: 24 }),
    );
    expect(el.querySelector('.focus-dashboard-title')?.textContent?.trim()).toBe(
      'Global Network Systems',
    );

    // Clicking a transition row in Global Fleet mode jumps to that service
    const clickableRows = el.querySelectorAll('.focus-transition-row--clickable');
    expect(clickableRows.length).toBe(2);

    // Switch timeframes: 1h, 6h, 7d (7d returns empty transitions -> shows heartbeats, no fake cities)
    for (const [label, expectedHours] of [
      ['1h', 1],
      ['6h', 6],
      ['7d', 168],
    ] as const) {
      (el.querySelector(`[data-timeframe="${label}"]`) as HTMLButtonElement).click();
      fixture.detectChanges();
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();
      expect(fetchSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ serviceId: null, hours: expectedHours }),
      );
    }

    expect(el.querySelector('.focus-history-mode-badge')?.textContent?.trim()).toBe(
      'LIVE 7D HISTORY',
    );
    expect(el.querySelector('.focus-no-incidents-badge')?.textContent?.trim()).toBe(
      'No outages recorded in this window',
    );
    expect(el.querySelectorAll('.focus-heartbeat-line').length).toBe(3);
    expect(el.textContent).not.toContain('London');
    expect(el.textContent).not.toContain('Tokyo');
    expect(el.textContent).not.toContain('Silicon Valley');
  });

  it('auto-refreshes Focus mode history every 60s with bypassCache and cleans up interval on exit/destroy', async () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(performance.now());
      return 1;
    });
    const historyService = TestBed.inject(HistoryService);
    const fetchSpy = vi.spyOn(historyService, 'fetchHistory').mockResolvedValue(null);

    fixture.detectChanges();
    component.apiMode = 'live';
    component.apiProvider = 'public-feeds';
    component.currentSimulation = 'none';

    // Enter Focus Mode
    component.toggleFocusMode();
    await Promise.resolve();
    expect(component.focusMode).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Advance 60s -> should trigger refresh with bypassCache: true
    vi.advanceTimersByTime(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ bypassCache: true, hours: 24 }),
    );

    // Exit Focus Mode -> clears interval
    vi.advanceTimersByTime(1200);
    component.toggleFocusMode();
    await Promise.resolve();
    expect(component.focusMode).toBe(false);
    const callsAfterExit = fetchSpy.mock.calls.length;

    vi.advanceTimersByTime(180_000);
    expect(fetchSpy).toHaveBeenCalledTimes(callsAfterExit);

    // Re-enter Focus Mode and destroy component -> clears interval
    component.toggleFocusMode();
    await Promise.resolve();
    const callsBeforeDestroy = fetchSpy.mock.calls.length;
    fixture.destroy();
    vi.advanceTimersByTime(180_000);
    expect(fetchSpy).toHaveBeenCalledTimes(callsBeforeDestroy);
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

  it('shows filtered empty-state badge text when severity filter matches no live transitions', async () => {
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);
    const outage = makeOutage({
      id: 'statuspage-github',
      title: 'GitHub',
      status: 'degraded',
      description: 'Degraded performance.',
    });

    const historyService = TestBed.inject(HistoryService);
    vi.spyOn(historyService, 'fetchHistory').mockResolvedValueOnce({
      mode: 'live',
      provider: 'public-feeds',
      serviceId: 'statuspage-github',
      hours: 24,
      generatedAt: baseMs,
      uptimePercent: 99.1,
      totalSamples: 12,
      buckets: [],
      latencySeries: [
        { timestamp: baseMs - 600_000, latencyMs: 120, status: 'up' },
        { timestamp: baseMs, latencyMs: 480, status: 'degraded' },
      ],
      transitions: [
        {
          id: 10,
          serviceId: 'statuspage-github',
          serviceName: 'GitHub',
          provider: 'public-feeds',
          previousStatus: 'up',
          nextStatus: 'degraded',
          latencyMs: 480,
          summary: 'GitHub latency elevated.',
          transitionedAt: baseMs,
        },
      ],
    });

    fixture.detectChanges();
    component.focusMode = true;
    component.currentSimulation = 'none';
    component.selectedOutage = outage;
    component.onOutagesCatalog({
      outages: [outage],
      mode: 'live',
      provider: 'public-feeds',
    });
    fixture.detectChanges();

    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(component.hasFocusLiveHistory).toBe(true);
    expect(el.querySelector('.focus-no-incidents-badge')).toBeNull();

    const downPill = el.querySelector('[data-severity-filter="down"]') as HTMLButtonElement;
    expect(downPill).not.toBeNull();
    downPill.click();
    fixture.detectChanges();

    const badge = el.querySelector('.focus-no-incidents-badge') as HTMLElement;
    expect(badge).not.toBeNull();
    expect(badge.textContent?.trim()).toBe('No matching down transitions in this window');
  });

  it('copies service and global badge markdown from Focus Mode and resets copied state', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const outage = makeOutage({ id: 'statuspage-cloudflare', title: 'Cloudflare' });
    fixture.detectChanges();
    component.focusMode = true;
    component.selectedOutage = outage;
    component.focusScope = 'service';
    component.onOutagesCatalog({
      outages: [outage],
      mode: 'live',
      provider: 'public-feeds',
    });
    fixture.detectChanges();

    const copyBtn = fixture.nativeElement.querySelector(
      '[data-testid="copy-badge-markdown"]',
    ) as HTMLButtonElement;
    expect(copyBtn).not.toBeNull();
    expect(copyBtn.textContent?.trim()).toBe('Copy Badge Markdown');

    copyBtn.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const origin = window.location.origin;
    expect(writeText).toHaveBeenCalledWith(
      `[![sYntinel Cloudflare status](${origin}/api/badge/statuspage-cloudflare.svg)](${origin}/?outage=statuspage-cloudflare&focus=1)`,
    );
    expect(component.badgeCopied).toBe(true);
    expect(copyBtn.textContent?.trim()).toBe('Copied!');

    vi.advanceTimersByTime(2000);
    fixture.detectChanges();
    expect(component.badgeCopied).toBe(false);
    expect(copyBtn.textContent?.trim()).toBe('Copy Badge Markdown');

    component.setFocusScope('fleet');
    fixture.detectChanges();
    copyBtn.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(writeText).toHaveBeenLastCalledWith(
      `[![sYntinel global status](${origin}/api/badge/global.svg)](${origin}/?focus=1)`,
    );
  });

  it('renders Active Incident banner above log feed with description and safe https link when degraded or down', () => {
    fixture.detectChanges();
    component.focusMode = true;
    component.focusScope = 'service';
    component.selectedOutage = makeOutage({
      id: 'statuspage-cloudflare',
      title: 'Cloudflare',
      status: 'degraded',
      description: 'WARP geolocation routing degraded in western Europe.',
      link: 'https://www.cloudflarestatus.com/incidents/abc123',
    });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const banner = el.querySelector('[data-testid="focus-incident-banner"]') as HTMLElement;
    const logsCard = el.querySelector('.focus-dashboard-logs-card') as HTMLElement;
    expect(banner).not.toBeNull();
    expect(banner.getAttribute('data-status')).toBe('degraded');
    expect(banner.querySelector('.focus-incident-banner__label')?.textContent?.trim()).toBe(
      'Active Incident',
    );
    expect(banner.querySelector('.focus-incident-banner__desc')?.textContent?.trim()).toBe(
      'WARP geolocation routing degraded in western Europe.',
    );

    // Appears directly above the Incident Log Feed in DOM order
    expect(banner.compareDocumentPosition(logsCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const link = banner.querySelector('.focus-incident-banner__link') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('https://www.cloudflarestatus.com/incidents/abc123');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.textContent?.trim()).toBe('View official incident ↗');

    // Down service with unsafe/non-https links still shows banner + description but omits link
    for (const badLink of ['http://insecure.example.com', 'javascript:alert(1)', 'not a url', '']) {
      component.selectedOutage = makeOutage({
        id: 'statuspage-aws',
        title: 'AWS',
        status: 'down',
        description: 'Regional outage impacting API requests.',
        link: badLink,
      });
      fixture.detectChanges();

      const downBanner = el.querySelector('[data-testid="focus-incident-banner"]') as HTMLElement;
      expect(downBanner).not.toBeNull();
      expect(downBanner.getAttribute('data-status')).toBe('down');
      expect(downBanner.querySelector('.focus-incident-banner__desc')?.textContent?.trim()).toBe(
        'Regional outage impacting API requests.',
      );
      expect(downBanner.querySelector('.focus-incident-banner__link')).toBeNull();
    }

    // Degraded/down with empty description still renders fallback text
    component.selectedOutage = makeOutage({
      id: 'statuspage-gcp',
      title: 'GCP',
      status: 'down',
      description: '   ',
      link: 'https://status.cloud.google.com/',
    });
    fixture.detectChanges();
    expect(
      el.querySelector('.focus-incident-banner__desc')?.textContent?.trim(),
    ).toBe('No incident summary provided by upstream feed.');
    expect(el.querySelector('.focus-incident-banner__link')).not.toBeNull();

    // Global Fleet scope hides the selected-service incident banner
    component.focusScope = 'fleet';
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="focus-incident-banner"]')).toBeNull();
  });

  it('hides incident banner when operational with empty description and shows Current Status when operational with text', () => {
    fixture.detectChanges();
    component.focusMode = true;
    component.focusScope = 'service';
    component.selectedOutage = makeOutage({
      id: 'statuspage-github',
      title: 'GitHub',
      status: 'up',
      description: '   ',
      link: 'https://www.githubstatus.com/',
    });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="focus-incident-banner"]')).toBeNull();

    component.selectedOutage = makeOutage({
      id: 'statuspage-github',
      title: 'GitHub',
      status: 'up',
      description: 'All Systems Operational.',
      link: 'https://www.githubstatus.com/',
    });
    fixture.detectChanges();

    const banner = el.querySelector('[data-testid="focus-incident-banner"]') as HTMLElement;
    expect(banner).not.toBeNull();
    expect(banner.getAttribute('data-status')).toBe('up');
    expect(banner.querySelector('.focus-incident-banner__label')?.textContent?.trim()).toBe(
      'Current Status',
    );
    expect(banner.querySelector('.focus-incident-banner__desc')?.textContent?.trim()).toBe(
      'All Systems Operational.',
    );
    expect(
      (banner.querySelector('.focus-incident-banner__link') as HTMLAnchorElement)?.getAttribute(
        'href',
      ),
    ).toBe('https://www.githubstatus.com/');
  });
});
