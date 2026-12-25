import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GlobeOutagePoint } from '../outage.models';
import { FocusIncidentLogComponent } from './focus-incident-log.component';

const OUTAGE: GlobeOutagePoint = {
  id: 'svc-down',
  markerId: 'svc-down',
  kind: 'outage',
  title: 'AWS us-east-1',
  description: 'Outage',
  link: 'https://status.aws.amazon.com/',
  thumbnail: '',
  latencyMs: 4200,
  latitude: 38.9,
  longitude: -77.0,
  uncertaintyKm: 50,
  platform: 'public-feeds',
  status: 'down',
  service: 'aws',
  timestamp: 1700000000000,
};

describe('FocusIncidentLogComponent', () => {
  let fixture: ComponentFixture<FocusIncidentLogComponent>;
  let component: FocusIncidentLogComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FocusIncidentLogComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(FocusIncidentLogComponent);
    component = fixture.componentInstance;
  });

  it('renders simulated log entries when hasLiveHistory is false', () => {
    component.hasLiveHistory = false;
    component.simulatedEntries = [
      { time: '18:54:12', message: 'Simulated standby', color: '#10B981' },
    ];
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-card-mode-tag')?.textContent?.trim()).toBe('Simulated');
    expect(el.querySelector('.log-msg')?.textContent?.trim()).toBe('Simulated standby');
  });

  it('emits severityChange and transitionClick for fleet rows matching catalog', () => {
    const severitySpy = vi.spyOn(component.severityChange, 'emit');
    const transitionSpy = vi.spyOn(component.transitionClick, 'emit');
    const transition = {
      id: 1,
      serviceId: 'svc-down',
      serviceName: 'AWS us-east-1',
      provider: 'public-feeds',
      previousStatus: 'up' as const,
      nextStatus: 'down' as const,
      latencyMs: 4200,
      summary: 'AWS regional outage.',
      transitionedAt: Date.UTC(2026, 11, 19, 12, 0, 0),
    };

    component.hasLiveHistory = true;
    component.effectiveScope = 'fleet';
    component.allOutages = [OUTAGE];
    component.transitions = [transition];
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('[data-severity-filter="down"]') as HTMLButtonElement).click();
    expect(severitySpy).toHaveBeenCalledWith('down');

    const row = el.querySelector('.focus-transition-row--clickable') as HTMLButtonElement;
    expect(row).not.toBeNull();
    row.click();
    expect(transitionSpy).toHaveBeenCalledWith(transition);
  });

  it('renders empty-state badge and heartbeats when transitions list is empty', () => {
    component.hasLiveHistory = true;
    component.logSeverity = 'down';
    component.transitions = [];
    component.recentHeartbeats = [
      { time: '12:00:00', latencyMs: 75, status: 'up' },
    ];
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.focus-no-incidents-badge')?.textContent?.trim()).toBe(
      'No matching down transitions in this window',
    );
    expect(el.querySelectorAll('.focus-heartbeat-line').length).toBe(1);
  });
});
