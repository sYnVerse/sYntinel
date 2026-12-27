import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AppFooterComponent } from './app-footer.component';

describe('AppFooterComponent', () => {
  it('renders copyright and external policy links', async () => {
    await TestBed.configureTestingModule({
      imports: [AppFooterComponent],
    }).compileComponents();

    const fixture: ComponentFixture<AppFooterComponent> =
      TestBed.createComponent(AppFooterComponent);
    fixture.detectChanges();

    const footer = fixture.nativeElement.querySelector('.app-footer-overlay') as HTMLElement;
    expect(footer).not.toBeNull();
    const links = Array.from(footer.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      'https://christran.io',
      'https://christran.io/privacy',
      'https://christran.io/terms',
    ]);
  });
});
