import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutageSidebarComponent } from './outage-sidebar.component';
import { HistoryService } from '../history.service';
import type { ServiceHistoryResponseDto } from '../history.models';
import type { GlobeOutagePoint } from '../outage.models';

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

describe('OutageSidebarComponent', () => {
  let component: OutageSidebarComponent;
  let fixture: ComponentFixture<OutageSidebarComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OutageSidebarComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(OutageSidebarComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    vi.useRealTimers();
    fixture.destroy();
  });

  describe('mode labels and explanations', () => {
    it('returns correct modeLabel and modeExplanation for each apiMode', () => {
      component.apiMode = 'loading';
      expect(component.modeLabel).toBe('Loading');
      expect(component.modeExplanation).toBe('Loading status data…');

      component.apiMode = 'unavailable';
      expect(component.modeLabel).toBe('API Unavailable');
      expect(component.modeExplanation).toContain('Outage API unreachable');

      component.apiMode = 'simulated';
      component.currentSimulation = 'none';
      expect(component.modeLabel).toBe('Simulation Mode');
      expect(component.modeExplanation).toBe('Running in simulated sandbox mode');

      component.currentSimulation = 'solar-flare';
      expect(component.modeExplanation).toBe('Disaster preset override active');

      component.apiMode = 'live';
      component.apiProvider = 'statusgator';
      expect(component.modeLabel).toBe('Live: STATUSGATOR');
      expect(component.modeExplanation).toBe('Connected to Live: STATUSGATOR feed');

      component.apiProvider = 'public-feeds';
      expect(component.modeLabel).toBe('Live: Global Feeds');
      expect(component.modeExplanation).toBe('Connected to Live: Global Feeds feed');
    });
  });

  describe('outage sorting and summary', () => {
    it('computes accurate outageSearchDockSummary', () => {
      component.dataLoaded = false;
      expect(component.outageSearchDockSummary).toBe('Loading…');

      component.dataLoaded = true;
      component.allOutages = [makeOutage({ status: 'up' })];
      expect(component.outageSearchDockSummary).toBe('All systems operational');

      component.allOutages = [
        makeOutage({ id: 'a', status: 'up' }),
        makeOutage({ id: 'b', status: 'down' }),
      ];
      expect(component.outageSearchDockSummary).toBe('1 active incident');

      component.allOutages = [
        makeOutage({ id: 'a', status: 'degraded' }),
        makeOutage({ id: 'b', status: 'down' }),
      ];
      expect(component.outageSearchDockSummary).toBe('2 active incidents');
    });

    it('sorts browse outages by severity (down > degraded > up) then latency descending without mutating input', () => {
      const upFast = makeOutage({ id: 'up-fast', status: 'up', latencyMs: 50 });
      const upSlow = makeOutage({ id: 'up-slow', status: 'up', latencyMs: 120 });
      const degSlow = makeOutage({ id: 'deg-slow', status: 'degraded', latencyMs: 1500 });
      const degFast = makeOutage({ id: 'deg-fast', status: 'degraded', latencyMs: 900 });
      const downLow = makeOutage({ id: 'down-low', status: 'down', latencyMs: 3200 });
      const downHigh = makeOutage({ id: 'down-high', status: 'down', latencyMs: 6500 });

      const input = [upFast, degFast, downLow, upSlow, degSlow, downHigh];
      component.allOutages = input;

      const sortedIds = component.sortedBrowseOutages.map((o) => o.id);
      expect(sortedIds).toEqual([
        'down-high',
        'down-low',
        'deg-slow',
        'deg-fast',
        'up-slow',
        'up-fast',
      ]);
      expect(component.allOutages[0].id).toBe('up-fast');
    });

    it('identifies active browse card by markerId', () => {
      const a = makeOutage({ id: 'a' });
      const b = makeOutage({ id: 'b' });
      component.outage = a;
      expect(component.isActiveBrowseCard(a)).toBe(true);
      expect(component.isActiveBrowseCard(b)).toBe(false);
    });
  });

  describe('template rendering', () => {
    it('shows empty state when no outage is selected', () => {
      component.outage = null;
      component.dataLoaded = true;
      component.apiMode = 'simulated';
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.stream-detail-empty__title')?.textContent?.trim()).toBe(
        'No Outage Selected',
      );
      expect(el.querySelector('.outage-detail-block')).toBeNull();
    });

    it('renders outage details including status radar, 30 timeline cells, metrics, and external link', () => {
      component.outage = makeOutage({
        id: 'pingdom-9',
        title: 'AWS us-east-1',
        status: 'down',
        latencyMs: 4820,
        latitude: 38.0336,
        longitude: -78.508,
        platform: 'pingdom',
        link: 'https://health.aws.amazon.com',
        description: 'EC2 API unreachable.',
      });
      component.dataLoaded = true;
      component.apiMode = 'live';
      component.apiProvider = 'pingdom';
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.title')?.textContent?.trim()).toBe('AWS us-east-1');
      expect(el.querySelector('.monitor-radar-section')?.getAttribute('data-status')).toBe('down');
      expect(el.querySelector('.status-value')?.textContent?.trim()).toBe('DOWN');
      expect(el.querySelector('.timeline-header')?.textContent).toContain('Critical Failure');

      const cells = el.querySelectorAll('.timeline-cell');
      expect(cells.length).toBe(30);
      expect(cells[0].getAttribute('data-cell-status')).toBe('up');
      expect(cells[29].getAttribute('data-cell-status')).toBe('down');

      const link = el.querySelector('a.external--outage-open') as HTMLAnchorElement;
      expect(link.getAttribute('href')).toBe('https://health.aws.amazon.com');
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      expect(el.querySelector('.desc')?.textContent?.trim()).toBe('EC2 API unreachable.');
      expect(el.textContent).toContain('4,820 ms');
      expect(el.textContent).toContain('38.03, -78.51');
      expect(el.textContent).toContain('PINGDOM API');
    });

    it('renders appropriate browse empty messages for loading, unavailable, and zero outages', () => {
      const el = fixture.nativeElement as HTMLElement;

      component.dataLoaded = false;
      fixture.detectChanges();
      expect(el.querySelector('.stream-browse-empty')?.textContent).toContain(
        'Checking system status',
      );

      component.dataLoaded = true;
      component.apiMode = 'unavailable';
      fixture.detectChanges();
      expect(el.querySelector('.stream-browse-empty')?.textContent).toContain(
        'Outage API unreachable',
      );

      component.apiMode = 'simulated';
      component.allOutages = [];
      fixture.detectChanges();
      expect(el.querySelector('.stream-browse-empty')?.textContent).toContain(
        'All systems operational',
      );
    });

    it('emits outagePick when clicking a browse card and highlights the active card', () => {
      const pickSpy = vi.spyOn(component.outagePick, 'emit');
      const a = makeOutage({ id: 'a', title: 'Service A', status: 'down', latencyMs: 5000 });
      const b = makeOutage({ id: 'b', title: 'Service B', status: 'up', latencyMs: 50 });
      component.dataLoaded = true;
      component.apiMode = 'simulated';
      component.allOutages = [a, b];
      component.outage = b;
      fixture.detectChanges();

      const cards = fixture.nativeElement.querySelectorAll(
        '.stream-browse-card',
      ) as NodeListOf<HTMLButtonElement>;
      expect(cards.length).toBe(2);
      expect(cards[0].classList.contains('stream-browse-card--active')).toBe(false);
      expect(cards[1].classList.contains('stream-browse-card--active')).toBe(true);

      cards[0].click();
      expect(pickSpy).toHaveBeenCalledTimes(1);
      expect(pickSpy).toHaveBeenCalledWith(a);
    });
  });

  describe('persisted 24h uptime history', () => {
    function bucketStatusForIndex(index: number): 'up' | 'degraded' | 'down' | 'unknown' {
      if (index < 5) return 'unknown';
      if (index === 28) return 'down';
      return index === 27 ? 'degraded' : 'up';
    }

    function makeBucket(index: number, baseMs: number) {
      const status = bucketStatusForIndex(index);
      const hasSamples = status !== 'unknown';
      const avgLatencyMs = !hasSamples ? null : status === 'down' ? 3100 : 85;
      const maxLatencyMs = !hasSamples ? null : status === 'down' ? 4200 : 110;
      return {
        startMs: baseMs - (30 - index) * 48 * 60_000,
        endMs: baseMs - (29 - index) * 48 * 60_000,
        status,
        avgLatencyMs,
        maxLatencyMs,
        sampleCount: hasSamples ? 4 : 0,
        upCount: status === 'up' ? 4 : 0,
      };
    }

    function makeLiveHistory(
      overrides: Partial<ServiceHistoryResponseDto> = {},
    ): ServiceHistoryResponseDto {
      const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);
      const buckets = Array.from({ length: 30 }, (_, i) => makeBucket(i, baseMs));

      return {
        mode: 'live',
        provider: 'public-feeds',
        serviceId: 'pingdom-9',
        hours: 24,
        generatedAt: baseMs,
        uptimePercent: 92.4,
        totalSamples: 100,
        buckets,
        latencySeries: [{ timestamp: baseMs - 60_000, latencyMs: 85, status: 'up' }],
        transitions: [
          {
            id: 1,
            serviceId: 'pingdom-9',
            serviceName: 'AWS us-east-1',
            provider: 'public-feeds',
            previousStatus: 'degraded',
            nextStatus: 'down',
            latencyMs: 3100,
            summary: 'Regional outage detected.',
            transitionedAt: baseMs - 10 * 60_000,
          },
        ],
        ...overrides,
      };
    }

    async function flushHistoryFetch(): Promise<void> {
      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();
    }

    it('renders live persisted timeline cells, unknown buckets, uptime %, and transitions', async () => {
      const historyService = TestBed.inject(HistoryService);
      historyService.clearCache();
      const fetchSpy = vi
        .spyOn(historyService, 'fetchHistory')
        .mockResolvedValue(makeLiveHistory());

      const target = makeOutage({ id: 'pingdom-9', title: 'AWS us-east-1', status: 'down' });
      fixture.componentRef.setInput('apiMode', 'live');
      fixture.componentRef.setInput('currentSimulation', 'none');
      fixture.componentRef.setInput('outage', target);
      fixture.detectChanges();
      await flushHistoryFetch();

      expect(fetchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ serviceId: 'pingdom-9', hours: 24 }),
      );

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.timeline-header')?.textContent).toContain('Live 24h Uptime Log');
      expect(el.querySelector('.history-mode-badge')?.textContent?.trim()).toBe('Live');
      expect(el.querySelector('.timeline-header-summary')?.textContent?.trim()).toBe(
        '92.4% Uptime',
      );

      const cells = el.querySelectorAll('.timeline-cell');
      expect(cells.length).toBe(30);
      expect(cells[0].getAttribute('data-cell-status')).toBe('unknown');
      expect(cells[27].getAttribute('data-cell-status')).toBe('degraded');
      expect(cells[28].getAttribute('data-cell-status')).toBe('down');
      expect(cells[29].getAttribute('data-cell-status')).toBe('up');
      expect(cells[28].getAttribute('title')).toContain('DOWN');
      expect(cells[0].getAttribute('title')).toContain('No samples');

      const transitionText = el.querySelector('.history-transition-item')?.textContent ?? '';
      expect(el.querySelector('.history-transitions-section')).not.toBeNull();
      expect(el.querySelector('.history-transition-summary')?.textContent?.trim()).toBe(
        'Regional outage detected.',
      );
      expect(transitionText).toContain('DEGRADED');
      expect(transitionText).toContain('DOWN');
      expect(transitionText).toContain('3,100 ms');
    });

    it('shows empty-state message when live history has zero transitions in the last 24h', async () => {
      const historyService = TestBed.inject(HistoryService);
      historyService.clearCache();
      vi.spyOn(historyService, 'fetchHistory').mockResolvedValue(
        makeLiveHistory({ uptimePercent: 100, transitions: [] }),
      );

      fixture.componentRef.setInput('apiMode', 'live');
      fixture.componentRef.setInput('currentSimulation', 'none');
      fixture.componentRef.setInput('outage', makeOutage({ id: 'pingdom-9' }));
      fixture.detectChanges();

      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.history-transitions-empty')?.textContent?.trim()).toBe(
        'No state changes recorded in the last 24 hours.',
      );
      expect(el.querySelector('.timeline-header-summary')?.textContent?.trim()).toBe('100% Uptime');
    });

    it('falls back to simulated 30-cell timeline when /api/history returns simulated mode or simulation preset is active', async () => {
      const historyService = TestBed.inject(HistoryService);
      historyService.clearCache();
      const fetchSpy = vi.spyOn(historyService, 'fetchHistory').mockResolvedValue({
        mode: 'simulated',
        provider: 'simulated',
        serviceId: 'pingdom-9',
        hours: 24,
        generatedAt: Date.now(),
        uptimePercent: null,
        totalSamples: 0,
        buckets: [],
        latencySeries: [],
        transitions: [],
      });

      fixture.componentRef.setInput('apiMode', 'live');
      fixture.componentRef.setInput('currentSimulation', 'none');
      fixture.componentRef.setInput('outage', makeOutage({ id: 'pingdom-9', status: 'degraded' }));
      fixture.detectChanges();

      await Promise.resolve();
      await Promise.resolve();
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.timeline-header')?.textContent).toContain(
        'Simulated 24h Uptime Log',
      );
      expect(el.querySelector('.history-mode-badge')?.textContent?.trim()).toBe('Simulated');
      expect(el.querySelector('.history-transitions-section')).toBeNull();

      // When simulation preset is active, history fetch should not even be invoked
      fetchSpy.mockClear();
      fixture.componentRef.setInput('currentSimulation', 'solar-flare');
      fixture.detectChanges();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(el.querySelector('.timeline-header')?.textContent).toContain(
        'Simulated 24h Uptime Log',
      );
    });

    it('clears stale Service A live history immediately when switching to Service B while fetch is pending', async () => {
      const historyService = TestBed.inject(HistoryService);
      historyService.clearCache();

      let resolveServiceB!: (value: ServiceHistoryResponseDto | null) => void;
      const serviceBPromise = new Promise<ServiceHistoryResponseDto | null>((resolve) => {
        resolveServiceB = resolve;
      });

      const fetchSpy = vi
        .spyOn(historyService, 'fetchHistory')
        .mockResolvedValueOnce(
          makeLiveHistory({
            serviceId: 'svc-a',
            uptimePercent: 91.5,
            transitions: [
              {
                id: 1,
                serviceId: 'svc-a',
                serviceName: 'Service A',
                provider: 'public-feeds',
                previousStatus: 'up',
                nextStatus: 'down',
                latencyMs: 2500,
                summary: 'Service A incident.',
                transitionedAt: Date.UTC(2026, 11, 19, 11, 50, 0),
              },
            ],
          }),
        )
        .mockImplementationOnce(() => serviceBPromise);

      fixture.componentRef.setInput('apiMode', 'live');
      fixture.componentRef.setInput('currentSimulation', 'none');
      fixture.componentRef.setInput(
        'outage',
        makeOutage({ id: 'svc-a', title: 'Service A', status: 'down' }),
      );
      fixture.detectChanges();
      await flushHistoryFetch();

      const el = fixture.nativeElement as HTMLElement;
      expect(component.hasLiveHistory).toBe(true);
      expect(el.querySelector('.timeline-header-summary')?.textContent?.trim()).toBe(
        '91.5% Uptime',
      );
      expect(el.querySelector('.history-transition-summary')?.textContent?.trim()).toBe(
        'Service A incident.',
      );

      fixture.componentRef.setInput(
        'outage',
        makeOutage({ id: 'svc-b', title: 'Service B', status: 'up' }),
      );
      fixture.detectChanges();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(component.hasLiveHistory).toBe(false);
      expect(component.serviceHistory).toBeNull();
      expect(el.querySelector('.timeline-header')?.textContent).toContain(
        'Simulated 24h Uptime Log',
      );
      expect(el.querySelector('.history-transitions-section')).toBeNull();
      expect(el.textContent).not.toContain('91.5% Uptime');
      expect(el.textContent).not.toContain('Service A incident.');

      resolveServiceB(
        makeLiveHistory({
          serviceId: 'svc-b',
          uptimePercent: 99.8,
          transitions: [
            {
              id: 2,
              serviceId: 'svc-b',
              serviceName: 'Service B',
              provider: 'public-feeds',
              previousStatus: 'degraded',
              nextStatus: 'up',
              latencyMs: 95,
              summary: 'Service B recovered.',
              transitionedAt: Date.UTC(2026, 11, 19, 11, 55, 0),
            },
          ],
        }),
      );
      await flushHistoryFetch();

      expect(component.hasLiveHistory).toBe(true);
      expect(el.querySelector('.timeline-header-summary')?.textContent?.trim()).toBe(
        '99.8% Uptime',
      );
      expect(el.querySelector('.history-transition-summary')?.textContent?.trim()).toBe(
        'Service B recovered.',
      );
    });
  });

  describe('section toggles and simulator controls', () => {
    it('toggles System Outages and Disaster Simulator sections', () => {
      component.dataLoaded = true;
      component.apiMode = 'simulated';
      fixture.detectChanges();

      const searchToggle = fixture.nativeElement.querySelector(
        '#outage-search-toggle',
      ) as HTMLButtonElement;
      expect(searchToggle.getAttribute('aria-expanded')).toBe('true');
      searchToggle.click();
      fixture.detectChanges();
      expect(searchToggle.getAttribute('aria-expanded')).toBe('false');
      expect(fixture.nativeElement.querySelector('#outage-search-expanded')).toBeNull();

      const simToggle = fixture.nativeElement.querySelector(
        '#simulator-toggle',
      ) as HTMLButtonElement;
      expect(simToggle.getAttribute('aria-expanded')).toBe('false');
      expect(fixture.nativeElement.querySelector('#simulator-expanded')).toBeNull();
      simToggle.click();
      fixture.detectChanges();
      expect(simToggle.getAttribute('aria-expanded')).toBe('true');
      expect(fixture.nativeElement.querySelector('#simulator-expanded')).not.toBeNull();
    });

    it('emits simulationChange for each disaster preset and marks active button', () => {
      const simSpy = vi.spyOn(component.simulationChange, 'emit');
      component.simulatorSectionExpanded = true;
      component.currentSimulation = 'global-dns';
      fixture.detectChanges();

      const btns = fixture.nativeElement.querySelectorAll(
        '.simulator-btn',
      ) as NodeListOf<HTMLButtonElement>;
      expect(btns.length).toBe(4);
      expect(btns[2].classList.contains('simulator-btn--active')).toBe(true);
      expect(btns[0].classList.contains('simulator-btn--active')).toBe(false);

      btns[0].click();
      btns[1].click();
      btns[2].click();
      btns[3].click();

      expect(simSpy.mock.calls).toEqual([
        ['none'],
        ['solar-flare'],
        ['global-dns'],
        ['aws-collapse'],
      ]);
    });
  });

  describe('close animation and panel resize', () => {
    it('emits closing immediately, closed after 380ms, and ignores duplicate close clicks', () => {
      vi.useFakeTimers();
      const closingSpy = vi.spyOn(component.closing, 'emit');
      const closedSpy = vi.spyOn(component.closed, 'emit');
      component.panelOpen = true;

      component.onCloseClick();
      component.onCloseClick();

      expect(closingSpy).toHaveBeenCalledTimes(1);
      expect(component.panelOpen).toBe(false);
      expect(closedSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(379);
      expect(closedSpy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(closedSpy).toHaveBeenCalledTimes(1);
    });

    it('resizes panel width on mouse drag and clamps bounds', () => {
      fixture.detectChanges();
      const resizeSpy = vi.spyOn(component.resizeActiveChange, 'emit');
      component.isMobileSidebarLayout = false;
      component.panelWidthPx = 640;
      fixture.detectChanges();

      const edge = fixture.nativeElement.querySelector('.resize-edge') as HTMLElement;
      edge.dispatchEvent(
        new MouseEvent('mousedown', { clientX: 500, bubbles: true, cancelable: true }),
      );
      expect(component.panelWidthDragActive).toBe(true);
      expect(resizeSpy).toHaveBeenCalledWith(true);

      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 400 }));
      expect(component.panelWidthPx).toBeGreaterThanOrEqual(520);

      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 9999 }));
      expect(component.panelWidthPx).toBe(Math.min(520, window.innerWidth));

      window.dispatchEvent(new MouseEvent('mouseup'));
      expect(component.panelWidthDragActive).toBe(false);
      expect(resizeSpy).toHaveBeenCalledWith(false);
    });

    it('ignores resize mousedown when in mobile sidebar layout', () => {
      component.isMobileSidebarLayout = true;
      component.onResizeMouseDown(new MouseEvent('mousedown', { clientX: 500 }));
      expect(component.panelWidthDragActive).toBe(false);
    });
  });

  it('renders distinct My Services indicator and badge for custom HTTP probe entries', () => {
    const customProbe = makeOutage({
      id: 'custom-synx',
      markerId: 'custom-synx',
      title: 'synx.christran.io',
      platform: 'custom',
      service: 'custom',
      category: 'My Services',
      status: 'up',
      latencyMs: 42,
      description: 'HTTP 200 OK (42ms). Self-hosted probe healthy.',
      link: 'https://synx.christran.io',
    });

    component.allOutages = [customProbe];
    component.outage = customProbe;
    component.dataLoaded = true;
    component.apiMode = 'live';
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(component.isMyService(customProbe)).toBe(true);
    expect(component.myServicesCount).toBe(1);
    expect(component.platformTagLabel(customProbe)).toBe('My Services');
    expect(el.querySelector('.outage-category-badge')?.textContent?.trim()).toBe('My Services');
    expect(el.querySelector('.stream-browse-card--custom')).not.toBeNull();
    expect(
      el.querySelector('.outage-card-platform-tag[data-platform="custom"]')?.textContent?.trim(),
    ).toBe('My Services');
  });

  it('renders Globalping regional latency breakdown when present and falls back cleanly when absent', () => {
    const outage = makeOutage({
      id: 'statuspage-cloudflare',
      markerId: 'statuspage-cloudflare',
      title: 'Cloudflare',
      platform: 'public-feeds',
      latencyMs: 64,
    });
    component.outage = outage;
    component.allOutages = [outage];
    component.dataLoaded = true;
    component.apiMode = 'live';
    component.currentSimulation = 'none';
    component.serviceHistory = {
      mode: 'live',
      provider: 'public-feeds',
      serviceId: 'statuspage-cloudflare',
      hours: 24,
      generatedAt: 1700000000000,
      uptimePercent: 100,
      totalSamples: 10,
      buckets: [],
      latencySeries: [],
      transitions: [],
      regionalLatency: [
        {
          serviceId: 'statuspage-cloudflare',
          region: 'NA',
          target: '1.1.1.1',
          protocol: 'ping',
          rttMs: 12,
          packetLoss: 0,
          status: 'ok',
          measuredAt: 1700000000000,
        },
        {
          serviceId: 'statuspage-cloudflare',
          region: 'EU',
          target: '1.1.1.1',
          protocol: 'ping',
          rttMs: 88,
          packetLoss: 25,
          status: 'degraded',
          measuredAt: 1700000000000,
        },
      ],
    };
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const panel = el.querySelector('[data-testid="sidebar-regional-latency"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('NA');
    expect(panel?.textContent).toContain('12 ms');
    expect(panel?.textContent).toContain('25% loss');

    component.serviceHistory = {
      ...component.serviceHistory,
      regionalLatency: undefined,
    };
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="sidebar-regional-latency"]')).toBeNull();
  });
});
