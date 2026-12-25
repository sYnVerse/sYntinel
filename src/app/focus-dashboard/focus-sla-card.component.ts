import { DecimalPipe } from '@angular/common';
import { Component, Input } from '@angular/core';
import type { RegionalProbeMetricDto } from '../history.models';
import type { FocusFleetCounts } from './focus-dashboard.models';

@Component({
  selector: 'app-focus-sla-card',
  imports: [DecimalPipe],
  templateUrl: './focus-sla-card.component.html',
  styleUrl: './focus-sla-card.component.css',
})
export class FocusSlaCardComponent {
  @Input() hasLiveHistory = false;
  @Input() uptimePercent: number | null = null;
  @Input() totalSamples = 0;
  @Input() avgLatencyMs: number | null = null;
  @Input() peakLatencyMs: number | null = null;
  @Input() fleetCounts: FocusFleetCounts = {
    up: 0,
    degraded: 0,
    down: 0,
    total: 0,
    upPercent: 0,
    degradedPercent: 0,
    downPercent: 0,
  };
  @Input() regionalLatency: RegionalProbeMetricDto[] = [];
}
