import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FocusLatencyCardComponent } from './focus-latency-card.component';

describe('FocusLatencyCardComponent', () => {
  let fixture: ComponentFixture<FocusLatencyCardComponent>;
  let component: FocusLatencyCardComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FocusLatencyCardComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(FocusLatencyCardComponent);
    component = fixture.componentInstance;
  });

  it('renders simulated latency profile and hides uptime strip when empty', () => {
    component.hasLiveHistory = false;
    component.dashboardStatus = 'up';
    component.primaryLatencyMs = 48;
    component.latencyBars = [{ heightPercent: 30, status: 'up', title: 'Simulated' }];
    component.uptimeBuckets = [];
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-card-mode-tag')?.textContent?.trim()).toBe('Simulated');
    expect(el.querySelector('.metric-value')?.textContent?.trim()).toBe('48 ms');
    expect(el.querySelectorAll('.bar-sim').length).toBe(1);
    expect(el.querySelector('.focus-uptime-strip')).toBeNull();
  });

  it('renders live mode, down color, and uptime bucket strip', () => {
    component.hasLiveHistory = true;
    component.dashboardStatus = 'down';
    component.primaryLatencyMs = 4200;
    component.timeframeBadgeLabel = '7D';
    component.axisLabels = {
      minLabel: '100 ms',
      maxLabel: '4,200 ms',
      startLabel: '12/12 00:00 UTC',
      endLabel: '12/19 00:00 UTC',
    };
    component.latencyBars = [
      { heightPercent: 12, status: 'up', title: '100 ms' },
      { heightPercent: 100, status: 'down', title: '4200 ms' },
    ];
    component.uptimeBuckets = [
      { status: 'up', title: 'Bucket 1' },
      { status: 'down', title: 'Bucket 2' },
    ];
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-card-mode-tag')?.textContent?.trim()).toBe('Live');
    expect(el.querySelector('.metric-value')?.textContent?.trim()).toBe('4,200 ms');
    expect(el.querySelectorAll('.bar-sim')[1]?.getAttribute('data-bar-status')).toBe('down');
    expect(el.querySelectorAll('.focus-uptime-cell').length).toBe(2);
    expect(el.querySelector('.focus-uptime-strip-label')?.textContent).toContain(
      '7D Uptime Buckets',
    );
    expect(el.querySelector('.focus-latency-axis-top')?.textContent).toContain('Peak 4,200 ms');
  });
});
