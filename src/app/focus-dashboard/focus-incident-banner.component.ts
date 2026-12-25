import { Component, Input } from '@angular/core';
import type { FocusIncidentContext } from './focus-dashboard.models';

@Component({
  selector: 'app-focus-incident-banner',
  templateUrl: './focus-incident-banner.component.html',
  styleUrl: './focus-incident-banner.component.css',
})
export class FocusIncidentBannerComponent {
  @Input({ required: true }) incident!: FocusIncidentContext;
}
