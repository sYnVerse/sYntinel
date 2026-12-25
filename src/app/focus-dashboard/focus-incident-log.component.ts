import { DecimalPipe } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import type { StatusTransitionDto } from '../history.models';
import { formatUtcTime } from '../history.service';
import type { GlobeOutagePoint } from '../outage.models';
import type {
  FocusHeartbeatEntry,
  FocusLogSeverityFilter,
  FocusScope,
  FocusSimulatedLogEntry,
} from './focus-dashboard.models';

@Component({
  selector: 'app-focus-incident-log',
  imports: [DecimalPipe],
  templateUrl: './focus-incident-log.component.html',
  styleUrl: './focus-incident-log.component.css',
})
export class FocusIncidentLogComponent {
  @Input() hasLiveHistory = false;
  @Input() effectiveScope: FocusScope = 'fleet';
  @Input() logSeverity: FocusLogSeverityFilter = 'all';
  @Input() allOutages: GlobeOutagePoint[] = [];
  @Input() transitions: StatusTransitionDto[] = [];
  @Input() recentHeartbeats: FocusHeartbeatEntry[] = [];
  @Input() simulatedEntries: FocusSimulatedLogEntry[] = [];

  @Output() severityChange = new EventEmitter<FocusLogSeverityFilter>();
  @Output() transitionClick = new EventEmitter<StatusTransitionDto>();

  readonly severityOptions: ReadonlyArray<{ value: FocusLogSeverityFilter; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'down', label: 'Down' },
    { value: 'degraded', label: 'Degraded' },
  ];

  formatTransitionUtc(epochMs: number): string {
    return formatUtcTime(epochMs);
  }

  hasMatchingOutage(serviceId: string): boolean {
    return this.allOutages.some((o) => o.id === serviceId || o.markerId === serviceId);
  }
}
