import { Component, EventEmitter, Input, Output } from '@angular/core';

@Component({
  selector: 'app-header',
  templateUrl: './app-header.component.html',
  styleUrl: './app-header.component.css',
})
export class AppHeaderComponent {
  @Input() appMode: 'live' | 'simulated' | 'loading' | 'unavailable' = 'loading';
  @Input() modeLabel = 'Loading';
  @Input() modeTooltip = '';
  @Input() searchLaunchShowsClose = false;

  @Output() searchToggle = new EventEmitter<void>();

  onSearchToggleClick(): void {
    this.searchToggle.emit();
  }
}
