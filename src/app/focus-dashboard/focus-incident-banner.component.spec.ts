import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { FocusIncidentBannerComponent } from './focus-incident-banner.component';

describe('FocusIncidentBannerComponent', () => {
  it('renders incident status, label, description, and optional safe link', async () => {
    await TestBed.configureTestingModule({
      imports: [FocusIncidentBannerComponent],
    }).compileComponents();

    const fixture: ComponentFixture<FocusIncidentBannerComponent> = TestBed.createComponent(
      FocusIncidentBannerComponent,
    );
    const component = fixture.componentInstance;

    component.incident = {
      status: 'degraded',
      isActive: true,
      label: 'Active Incident',
      description: 'Elevated API latency in eu-central-1.',
      link: 'https://status.example.com/incidents/1',
    };
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const banner = el.querySelector('[data-testid="focus-incident-banner"]') as HTMLElement;
    expect(banner.getAttribute('data-status')).toBe('degraded');
    expect(banner.getAttribute('aria-label')).toBe('Active Incident');
    expect(banner.querySelector('.focus-incident-banner__desc')?.textContent?.trim()).toBe(
      'Elevated API latency in eu-central-1.',
    );

    const link = banner.querySelector('.focus-incident-banner__link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://status.example.com/incidents/1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');

    component.incident = {
      status: 'down',
      isActive: true,
      label: 'Active Incident',
      description: 'No incident summary provided by upstream feed.',
      link: null,
    };
    fixture.detectChanges();
    expect(el.querySelector('.focus-incident-banner__link')).toBeNull();
  });
});
