import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppHeaderComponent } from './app-header.component';

describe('AppHeaderComponent', () => {
  let fixture: ComponentFixture<AppHeaderComponent>;
  let component: AppHeaderComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppHeaderComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(AppHeaderComponent);
    component = fixture.componentInstance;
  });

  it('renders brand title and GitHub link, hiding mode badge while loading', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const icon = el.querySelector('.site-brand-icon') as HTMLImageElement | null;
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('src')).toBe('/favicon.svg?v=2');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('.site-title')?.textContent?.trim()).toBe('sYntinel');
    expect(el.querySelector('.site-credits-link')?.getAttribute('href')).toBe(
      'https://github.com/sYnVerse/sYntinel',
    );
    expect(el.querySelector('.app-mode-badge')).toBeNull();
  });

  it('renders mode badge with data-mode, label, and tooltip when loaded', () => {
    component.appMode = 'simulated';
    component.modeLabel = 'Simulation Mode';
    component.modeTooltip = 'Connected to Simulated Sandbox';
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.app-mode-badge') as HTMLElement;
    expect(badge).not.toBeNull();
    expect(badge.getAttribute('data-mode')).toBe('simulated');
    expect(badge.getAttribute('title')).toBe('Connected to Simulated Sandbox');
    expect(badge.textContent?.trim()).toBe('Simulation Mode');
  });

  it('toggles close styling and aria-label and emits searchToggle on click', () => {
    const spy = vi.spyOn(component.searchToggle, 'emit');
    fixture.detectChanges();

    const btn = fixture.nativeElement.querySelector('.stream-search-launch') as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('Open outage search');
    expect(btn.classList.contains('stream-search-launch--panel-open')).toBe(false);

    btn.click();
    expect(spy).toHaveBeenCalledTimes(1);

    component.searchLaunchShowsClose = true;
    fixture.detectChanges();
    expect(btn.getAttribute('aria-label')).toBe('Close panel');
    expect(btn.classList.contains('stream-search-launch--panel-open')).toBe(true);
  });
});
