import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutageSidebarComponent } from './outage-sidebar.component';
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
      expect(el.querySelector('.stream-browse-empty')?.textContent).toContain('Checking system status');

      component.dataLoaded = true;
      component.apiMode = 'unavailable';
      fixture.detectChanges();
      expect(el.querySelector('.stream-browse-empty')?.textContent).toContain('Outage API unreachable');

      component.apiMode = 'simulated';
      component.allOutages = [];
      fixture.detectChanges();
      expect(el.querySelector('.stream-browse-empty')?.textContent).toContain('All systems operational');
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

      const cards = fixture.nativeElement.querySelectorAll('.stream-browse-card') as NodeListOf<HTMLButtonElement>;
      expect(cards.length).toBe(2);
      expect(cards[0].classList.contains('stream-browse-card--active')).toBe(false);
      expect(cards[1].classList.contains('stream-browse-card--active')).toBe(true);

      cards[0].click();
      expect(pickSpy).toHaveBeenCalledTimes(1);
      expect(pickSpy).toHaveBeenCalledWith(a);
    });
  });

  describe('section toggles and simulator controls', () => {
    it('toggles System Outages and Disaster Simulator sections', () => {
      component.dataLoaded = true;
      component.apiMode = 'simulated';
      fixture.detectChanges();

      const searchToggle = fixture.nativeElement.querySelector('#outage-search-toggle') as HTMLButtonElement;
      expect(searchToggle.getAttribute('aria-expanded')).toBe('true');
      searchToggle.click();
      fixture.detectChanges();
      expect(searchToggle.getAttribute('aria-expanded')).toBe('false');
      expect(fixture.nativeElement.querySelector('#outage-search-expanded')).toBeNull();

      const simToggle = fixture.nativeElement.querySelector('#simulator-toggle') as HTMLButtonElement;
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

      const btns = fixture.nativeElement.querySelectorAll('.simulator-btn') as NodeListOf<HTMLButtonElement>;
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
      edge.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, bubbles: true, cancelable: true }));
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
});
