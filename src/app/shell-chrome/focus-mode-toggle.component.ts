import { Component, EventEmitter, Input, Output } from '@angular/core';

@Component({
  selector: 'app-focus-mode-toggle',
  templateUrl: './focus-mode-toggle.component.html',
  styleUrl: './focus-mode-toggle.component.css',
})
export class FocusModeToggleComponent {
  @Input() mode: 'enter' | 'exit' = 'enter';
  @Output() toggleClick = new EventEmitter<void>();

  get isExit(): boolean {
    return this.mode === 'exit';
  }
}
