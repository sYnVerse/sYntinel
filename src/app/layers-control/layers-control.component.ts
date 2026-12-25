import {
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  Output,
  ViewChild,
} from '@angular/core';
import {
  countActiveNetworkLayers,
  type GlobeNetworkLayers,
} from '../globe-view/network-layers';

export interface NetworkLayerOption {
  key: keyof GlobeNetworkLayers;
  label: string;
  detail: string;
  accent: string;
}

@Component({
  selector: 'app-layers-control',
  templateUrl: './layers-control.component.html',
  styleUrl: './layers-control.component.css',
})
export class LayersControlComponent {
  @ViewChild('layersControl') private layersControlRef?: ElementRef<HTMLElement>;

  @Input({ required: true }) networkLayers!: GlobeNetworkLayers;
  @Input() insetSnap = false;

  @Output() layerToggle = new EventEmitter<keyof GlobeNetworkLayers>();

  layersMenuOpen = false;

  readonly layerOptions: ReadonlyArray<NetworkLayerOption> = [
    {
      key: 'blastRadiusArcs',
      label: 'Blast-Radius Arcs',
      detail: 'Dependency paths from degraded providers',
      accent: '#f87171',
    },
    {
      key: 'cloudRegionsIxps',
      label: 'Cloud Regions & IXPs',
      detail: 'AWS, GCP, Azure hubs & major exchanges',
      accent: '#a78bfa',
    },
    {
      key: 'submarineCables',
      label: 'Submarine Cables',
      detail: 'Major undersea fiber backbone routes',
      accent: '#22d3ee',
    },
  ];

  get activeLayersCount(): number {
    return countActiveNetworkLayers(this.networkLayers);
  }

  toggleLayersMenu(): void {
    this.layersMenuOpen = !this.layersMenuOpen;
  }

  onToggleLayer(key: keyof GlobeNetworkLayers): void {
    this.layerToggle.emit(key);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.layersMenuOpen) {
      this.layersMenuOpen = false;
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.layersMenuOpen) return;
    const target = event.target as Node | null;
    if (!target) return;
    const host = this.layersControlRef?.nativeElement;
    if (host && !host.contains(target)) {
      this.layersMenuOpen = false;
    }
  }
}
