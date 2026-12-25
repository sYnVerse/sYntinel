import { provideHttpClient } from '@angular/common/http';
import { SimpleChange } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HistoryService } from '../history.service';
import type { GlobeOutagePoint } from '../outage.models';
import { FocusDashboardComponent } from './focus-dashboard.component';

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

describe('FocusDashboardComponent', () => {
  let fixture: ComponentFixture<FocusDashboardComponent>;
  let component: FocusDashboardComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FocusDashboardComponent],
      providers: [provideHttpClient()],
    }).compileComponents();

    fixture = TestBed.createComponent(FocusDashboardComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    fixture.destroy();
  });

  it('renders Focus mode dashboard metrics with and without a selected outage (and no fake probe dots)', () => {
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

    component.selectedOutage = outages[2];
    component.allOutages = outages;
    component.apiMode = 'live';
    component.currentSimulation = 'none';
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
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
    const serviceSelectedSpy = vi.spyOn(component.serviceSelected, 'emit');
    const clickableRows = el.querySelectorAll('.focus-transition-row--clickable');
    expect(clickableRows.length).toBe(2);
    (clickableRows[0] as HTMLButtonElement).click();
    expect(serviceSelectedSpy).toHaveBeenCalledWith(outages[2]);

    // Switch back to fleet and test timeframes
    component.setFocusScope('fleet');
    fixture.detectChanges();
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
  });

  it('auto-refreshes Focus mode history every 60s with bypassCache and cleans up interval on destroy', async () => {
    vi.useFakeTimers();
    const historyService = TestBed.inject(HistoryService);
    const fetchSpy = vi.spyOn(historyService, 'fetchHistory').mockResolvedValue(null);

    component.apiMode = 'live';
    component.currentSimulation = 'none';
    fixture.detectChanges();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ bypassCache: true, hours: 24 }),
    );

    const callsBeforeDestroy = fetchSpy.mock.calls.length;
    fixture.destroy();
    vi.advanceTimersByTime(180_000);
    expect(fetchSpy).toHaveBeenCalledTimes(callsBeforeDestroy);
  });

  it('clears stale Focus Mode history on service switch while fetch is pending', async () => {
    const historyService = TestBed.inject(HistoryService);
    historyService.clearCache();
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);

    let resolveSecond!: (value: Awaited<ReturnType<HistoryService['fetchHistory']>>) => void;
    const secondPromise = new Promise<Awaited<ReturnType<HistoryService['fetchHistory']>>>(
      (resolve) => {
        resolveSecond = resolve;
      },
    );

    const github = makeOutage({ id: 'simulated-github', title: 'GitHub', status: 'up' });
    const slack = makeOutage({ id: 'statuspage-slack', title: 'Slack', status: 'down' });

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

    component.apiMode = 'live';
    component.currentSimulation = 'none';
    component.selectedOutage = github;
    component.allOutages = [slack, github];
    fixture.detectChanges();

    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(component.hasFocusLiveHistory).toBe(true);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.bar-sim').length).toBe(2);
    expect(el.querySelector('.log-msg')?.textContent).toContain('GitHub recovered.');

    // Switch service via input change
    component.selectedOutage = slack;
    component.ngOnChanges({
      selectedOutage: new SimpleChange(github, slack, false),
    });
    fixture.detectChanges();

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(component.hasFocusLiveHistory).toBe(false);
    expect(component.focusHistory).toBeNull();
    expect(el.querySelector('.focus-history-mode-badge')?.textContent?.trim()).toBe(
      'SIMULATED HISTORY',
    );
    expect(el.querySelectorAll('.bar-sim').length).toBe(15);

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

    component.apiMode = 'live';
    component.currentSimulation = 'none';
    component.selectedOutage = outage;
    component.allOutages = [outage];
    fixture.detectChanges();

    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-no-incidents-badge')).toBeNull();
    (el.querySelector('[data-severity-filter="down"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const badge = el.querySelector('.focus-no-incidents-badge') as HTMLElement;
    expect(badge.textContent?.trim()).toBe('No matching down transitions in this window');
  });

  it('copies service and global badge markdown and resets copied state', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const outage = makeOutage({ id: 'statuspage-cloudflare', title: 'Cloudflare' });
    component.selectedOutage = outage;
    component.allOutages = [outage];
    component.focusScope = 'service';
    fixture.detectChanges();

    const copyBtn = fixture.nativeElement.querySelector(
      '[data-testid="copy-badge-markdown"]',
    ) as HTMLButtonElement;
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

  it('does not mutate state or schedule a reset timer if destroyed while clipboard.writeText is pending', async () => {
    vi.useFakeTimers();
    let resolveClipboard!: () => void;
    const writeText = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveClipboard = resolve;
        }),
    );
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    component.selectedOutage = makeOutage({ id: 'statuspage-cloudflare', title: 'Cloudflare' });
    fixture.detectChanges();

    const promise = component.copyBadgeMarkdown();
    expect(writeText).toHaveBeenCalledTimes(1);

    fixture.destroy();
    resolveClipboard();
    await promise;

    expect(component.badgeCopied).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(component.badgeCopied).toBe(false);
  });

  it('ignores stale out-of-order refreshFocusHistory responses', async () => {
    const historyService = TestBed.inject(HistoryService);
    historyService.clearCache();
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);

    type HistoryResult = Awaited<ReturnType<HistoryService['fetchHistory']>>;
    let resolveFirst!: (value: HistoryResult) => void;
    let resolveSecond!: (value: HistoryResult) => void;

    vi.spyOn(historyService, 'fetchHistory')
      .mockImplementationOnce(
        () =>
          new Promise<HistoryResult>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<HistoryResult>((resolve) => {
            resolveSecond = resolve;
          }),
      );

    component.apiMode = 'live';
    component.currentSimulation = 'none';
    fixture.detectChanges(); // triggers request #1 (24h)

    component.setFocusTimeframe(168); // triggers request #2 (168h)

    const secondResponse: HistoryResult = {
      mode: 'live',
      provider: 'public-feeds',
      serviceId: null,
      hours: 168,
      generatedAt: baseMs,
      uptimePercent: 99.9,
      totalSamples: 50,
      buckets: [],
      latencySeries: [{ timestamp: baseMs, latencyMs: 55, status: 'up' }],
      transitions: [],
    };
    const firstResponse: HistoryResult = {
      mode: 'live',
      provider: 'public-feeds',
      serviceId: null,
      hours: 24,
      generatedAt: baseMs,
      uptimePercent: 50.0,
      totalSamples: 10,
      buckets: [],
      latencySeries: [{ timestamp: baseMs, latencyMs: 999, status: 'down' }],
      transitions: [],
    };

    resolveSecond(secondResponse);
    await Promise.resolve();
    await Promise.resolve();
    expect(component.focusHistory).toBe(secondResponse);

    resolveFirst(firstResponse);
    await Promise.resolve();
    await Promise.resolve();
    expect(component.focusHistory).toBe(secondResponse);
    expect(component.focusHistory?.hours).toBe(168);
  });

  it('ignores refreshFocusHistory resolutions after fixture.destroy()', async () => {
    const historyService = TestBed.inject(HistoryService);
    historyService.clearCache();
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);

    type HistoryResult = Awaited<ReturnType<HistoryService['fetchHistory']>>;
    let resolvePending!: (value: HistoryResult) => void;
    vi.spyOn(historyService, 'fetchHistory').mockImplementationOnce(
      () =>
        new Promise<HistoryResult>((resolve) => {
          resolvePending = resolve;
        }),
    );

    component.apiMode = 'live';
    component.currentSimulation = 'none';
    fixture.detectChanges();

    fixture.destroy();
    resolvePending({
      mode: 'live',
      provider: 'public-feeds',
      serviceId: null,
      hours: 24,
      generatedAt: baseMs,
      uptimePercent: 99.0,
      totalSamples: 12,
      buckets: [],
      latencySeries: [{ timestamp: baseMs, latencyMs: 40, status: 'up' }],
      transitions: [],
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(component.focusHistory).toBeNull();
  });

  it('clears focusHistory and skips fetch when currentSimulation is not none', async () => {
    const historyService = TestBed.inject(HistoryService);
    historyService.clearCache();
    const baseMs = Date.UTC(2026, 11, 19, 12, 0, 0);

    const fetchSpy = vi.spyOn(historyService, 'fetchHistory').mockResolvedValueOnce({
      mode: 'live',
      provider: 'public-feeds',
      serviceId: null,
      hours: 24,
      generatedAt: baseMs,
      uptimePercent: 99.5,
      totalSamples: 24,
      buckets: [],
      latencySeries: [{ timestamp: baseMs, latencyMs: 60, status: 'up' }],
      transitions: [],
    });

    component.apiMode = 'live';
    component.currentSimulation = 'none';
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(component.focusHistory).not.toBeNull();
    expect(component.hasFocusLiveHistory).toBe(true);

    component.currentSimulation = 'aws-collapse';
    component.ngOnChanges({
      currentSimulation: new SimpleChange('none', 'aws-collapse', false),
    });

    expect(component.focusHistory).toBeNull();
    expect(component.hasFocusLiveHistory).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('switches focusScope back to service when selectedOutage changes via ngOnChanges', async () => {
    const historyService = TestBed.inject(HistoryService);
    historyService.clearCache();
    const fetchSpy = vi.spyOn(historyService, 'fetchHistory').mockResolvedValue(null);

    const github = makeOutage({ id: 'statuspage-github', title: 'GitHub' });
    const aws = makeOutage({ id: 'statuspage-aws', title: 'AWS us-east-1', status: 'down' });

    component.apiMode = 'live';
    component.currentSimulation = 'none';
    component.selectedOutage = github;
    component.allOutages = [github, aws];
    fixture.detectChanges();

    component.setFocusScope('fleet');
    expect(component.focusScope).toBe('fleet');
    expect(component.effectiveFocusScope).toBe('fleet');

    component.selectedOutage = aws;
    component.ngOnChanges({
      selectedOutage: new SimpleChange(github, aws, false),
    });

    expect(component.focusScope).toBe('service');
    expect(component.effectiveFocusScope).toBe('service');
    expect(fetchSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ serviceId: 'statuspage-aws', hours: 24 }),
    );
  });

  it('renders Active Incident banner above log feed with description and safe https link when degraded or down', () => {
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
    expect(banner.compareDocumentPosition(logsCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const link = banner.querySelector('.focus-incident-banner__link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://www.cloudflarestatus.com/incidents/abc123');

    for (const badLink of ['http://insecure.example.com', 'javascript:alert(1)', 'not a url', '']) {
      component.selectedOutage = makeOutage({
        id: 'statuspage-aws',
        title: 'AWS',
        status: 'down',
        description: 'Regional outage impacting API requests.',
        link: badLink,
      });
      fixture.detectChanges();
      expect(el.querySelector('.focus-incident-banner__link')).toBeNull();
    }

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

    component.focusScope = 'fleet';
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="focus-incident-banner"]')).toBeNull();
  });

  it('hides incident banner when operational with empty description and shows Current Status when operational with text', () => {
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
    expect(banner.getAttribute('data-status')).toBe('up');
    expect(banner.querySelector('.focus-incident-banner__label')?.textContent?.trim()).toBe(
      'Current Status',
    );
  });

  it('emits exitFocus when exit button is clicked', () => {
    const spy = vi.spyOn(component.exitFocus, 'emit');
    fixture.detectChanges();

    const exitBtn = fixture.nativeElement.querySelector(
      '[aria-label="Exit Focus mode"]',
    ) as HTMLButtonElement;
    expect(exitBtn).not.toBeNull();
    exitBtn.click();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
