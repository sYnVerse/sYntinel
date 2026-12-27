import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { FocusTransitionOverlayComponent } from './focus-transition-overlay.component';

describe('FocusTransitionOverlayComponent', () => {
  it('renders accessible loading overlay', async () => {
    await TestBed.configureTestingModule({
      imports: [FocusTransitionOverlayComponent],
    }).compileComponents();

    const fixture: ComponentFixture<FocusTransitionOverlayComponent> = TestBed.createComponent(
      FocusTransitionOverlayComponent,
    );
    fixture.detectChanges();

    const overlay = fixture.nativeElement.querySelector(
      '.focus-mode-transition-overlay',
    ) as HTMLElement;
    expect(overlay).not.toBeNull();
    expect(overlay.getAttribute('role')).toBe('status');
    expect(overlay.getAttribute('aria-busy')).toBe('true');
    expect(overlay.textContent?.trim()).toBe('Loading…');
  });
});
