import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LayersControlComponent } from './layers-control.component';

describe('LayersControlComponent', () => {
  let fixture: ComponentFixture<LayersControlComponent>;
  let component: LayersControlComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LayersControlComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(LayersControlComponent);
    component = fixture.componentInstance;
    component.networkLayers = {
      blastRadiusArcs: false,
      cloudRegionsIxps: false,
      submarineCables: false,
    };
  });

  it('opens popover, emits layerToggle, shows active badge count, and dismisses on Escape', () => {
    const spy = vi.spyOn(component.layerToggle, 'emit');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const trigger = el.querySelector('.layers-toggle-btn') as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    expect(el.querySelector('#globe-layers-popover')).toBeNull();

    trigger.click();
    fixture.detectChanges();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe('globe-layers-popover');

    const cablesSwitch = el.querySelector('[data-layer="submarineCables"]') as HTMLButtonElement;
    expect(cablesSwitch.getAttribute('aria-checked')).toBe('false');
    cablesSwitch.click();
    expect(spy).toHaveBeenCalledWith('submarineCables');

    component.networkLayers = {
      ...component.networkLayers,
      submarineCables: true,
    };
    fixture.detectChanges();
    expect(component.activeLayersCount).toBe(1);
    expect(cablesSwitch.getAttribute('aria-checked')).toBe('true');
    expect(el.querySelector('.layers-toggle-btn__badge')?.textContent?.trim()).toBe('1');

    // Escape closes popover
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(component.layersMenuOpen).toBe(false);
    expect(el.querySelector('#globe-layers-popover')).toBeNull();
  });

  it('closes popover on outside click and keeps it open on inside click', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const trigger = el.querySelector('.layers-toggle-btn') as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();
    expect(component.layersMenuOpen).toBe(true);

    const popover = el.querySelector('#globe-layers-popover') as HTMLElement;
    popover.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(component.layersMenuOpen).toBe(true);

    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(component.layersMenuOpen).toBe(false);
    expect(el.querySelector('#globe-layers-popover')).toBeNull();
  });

  it('applies inset-snap class when insetSnap input is true', () => {
    component.insetSnap = true;
    fixture.detectChanges();
    expect(
      fixture.nativeElement
        .querySelector('.layers-control')
        ?.classList.contains('layers-control--inset-snap'),
    ).toBe(true);
  });
});
