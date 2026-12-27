import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FocusSlaCardComponent } from './focus-sla-card.component';

describe('FocusSlaCardComponent', () => {
  let fixture: ComponentFixture<FocusSlaCardComponent>;
  let component: FocusSlaCardComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FocusSlaCardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(FocusSlaCardComponent);
    component = fixture.componentInstance;
  });

  it('renders placeholders and fallback text when no D1 samples or regional probes exist', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('.focus-card-mode-tag')?.textContent?.trim()).toBe('No D1 Samples');
    expect(el.querySelector('[data-testid="focus-sla-uptime"]')?.textContent?.trim()).toBe('—');
    expect(el.querySelector('[data-testid="focus-sla-samples"]')?.textContent?.trim()).toBe('0');
    expect(el.querySelector('[data-testid="focus-sla-avg"]')?.textContent?.trim()).toBe('—');
    expect(el.querySelector('[data-testid="focus-sla-peak"]')?.textContent?.trim()).toBe('—');
    expect(el.querySelector('[data-testid="focus-regional-fallback"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="focus-regional-latency"]')).toBeNull();
  });

  it('renders live SLA metrics, fleet breakdown bar, and regional latency pills', () => {
    component.hasLiveHistory = true;
    component.uptimePercent = 98.4;
    component.totalSamples = 1200;
    component.avgLatencyMs = 240;
    component.peakLatencyMs = 1950;
    component.fleetCounts = {
      up: 2,
      degraded: 1,
      down: 1,
      total: 4,
      upPercent: 50,
      degradedPercent: 25,
      downPercent: 25,
    };
    component.regionalLatency = [
      {
        serviceId: 'svc-1',
        region: 'US-EAST',
        rttMs: 42,
        dnsMs: 8,
        tlsMs: 14,
        httpStatus: 200,
        status: 'ok',
        measuredAt: 1700000000000,
      },
      {
        serviceId: 'svc-1',
        region: 'EU-WEST',
        rttMs: null,
        dnsMs: null,
        tlsMs: null,
        httpStatus: null,
        status: 'failed',
        measuredAt: 1700000000000,
      },
    ];
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-card-mode-tag')?.textContent?.trim()).toBe('D1 Live');
    expect(el.querySelector('[data-testid="focus-sla-uptime"]')?.textContent?.trim()).toBe('98.4%');
    expect(el.querySelector('[data-testid="focus-sla-samples"]')?.textContent?.trim()).toBe(
      '1,200',
    );
    expect(el.querySelector('[data-testid="focus-sla-avg"]')?.textContent?.trim()).toBe('240 ms');
    expect(el.querySelector('[data-testid="focus-sla-peak"]')?.textContent?.trim()).toBe(
      '1,950 ms',
    );
    expect(el.querySelector('[data-testid="focus-fleet-counts"]')?.textContent).toContain('Up 2');
    expect(el.querySelector('[data-testid="focus-fleet-counts"]')?.textContent).toContain(
      'Degraded 1',
    );
    expect(el.querySelector('[data-testid="focus-fleet-counts"]')?.textContent).toContain('Down 1');
    expect(el.querySelectorAll('.focus-health-bar__seg').length).toBe(3);

    const pills = el.querySelectorAll('.focus-regional-pill');
    expect(pills.length).toBe(2);
    expect(pills[0].textContent).toContain('42 ms');
    expect(pills[1].textContent).toContain('N/A');
    expect(el.querySelector('[data-testid="focus-regional-fallback"]')).toBeNull();
  });
});
