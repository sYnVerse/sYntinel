import { Component } from '@angular/core';

@Component({
  selector: 'app-focus-transition-overlay',
  template: `
    <div
      class="focus-mode-transition-overlay"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div class="focus-mode-transition-overlay__inner">
        <span class="focus-mode-transition-overlay__spinner" aria-hidden="true"></span>
        <span class="focus-mode-transition-overlay__label">Loading…</span>
      </div>
    </div>
  `,
  styleUrl: './focus-transition-overlay.component.css',
})
export class FocusTransitionOverlayComponent {}
