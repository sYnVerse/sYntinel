import { DecimalPipe } from '@angular/common';
import { Component, Input } from '@angular/core';
import type { ServiceStatus } from '../history.models';
import type {
  FocusLatencyAxisLabels,
  FocusLatencyBar,
  FocusUptimeBucketView,
} from './focus-dashboard.models';

@Component({
  selector: 'app-focus-latency-card',
  imports: [DecimalPipe],
  templateUrl: './focus-latency-card.component.html',
  styleUrl: './focus-latency-card.component.css',
})
export class FocusLatencyCardComponent {
  @Input() hasLiveHistory = false;
  @Input() dashboardStatus: ServiceStatus = 'up';
  @Input() primaryLatencyMs = 48;
  @Input() timeframeBadgeLabel = '24H';
  @Input() axisLabels: FocusLatencyAxisLabels = {
    minLabel: '0 ms',
    maxLabel: 'Simulated',
    startLabel: '-24h',
    endLabel: 'Now',
  };
  @Input() latencyBars: FocusLatencyBar[] = [];
  @Input() uptimeBuckets: FocusUptimeBucketView[] = [];
}
