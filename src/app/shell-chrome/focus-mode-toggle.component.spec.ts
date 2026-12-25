import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { FocusModeToggleComponent } from './focus-mode-toggle.component';

describe('FocusModeToggleComponent', () => {
  it('renders enter and exit modes and emits toggleClick', async () => {
    await TestBed.configureTestingModule({
      imports: [FocusModeToggleComponent],
    }).compileComponents();

    const fixture: ComponentFixture<FocusModeToggleComponent> =
      TestBed.createComponent(FocusModeToggleComponent);
    const component = fixture.componentInstance;
    const spy = vi.spyOn(component.toggleClick, 'emit');

    fixture.detectChanges();
    const btn = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('Enter Focus mode');
    expect(btn.classList.contains('focus-mode-launch--exit')).toBe(false);
    expect(btn.textContent?.trim()).toBe('Focus Mode');

    btn.click();
    expect(spy).toHaveBeenCalledTimes(1);

    component.mode = 'exit';
    fixture.detectChanges();
    expect(btn.getAttribute('aria-label')).toBe('Exit Focus mode');
    expect(btn.classList.contains('focus-mode-launch--exit')).toBe(true);
    expect(btn.classList.contains('focus-mode-launch--top-right')).toBe(true);
    expect(btn.textContent?.trim()).toBe('Exit focus');
  });
});
