import { afterNextRender, Component, ElementRef, inject, OnDestroy, viewChild } from '@angular/core';
import { Map, NavigationControl, Popup } from 'maplibre-gl';
import { NpsService, VisitorCenter } from '../services/nps.service';

@Component({
  selector: 'app-park-map',
  template: `<div #mapContainer class="map-container"></div>`,
  styles: [
    `
      :host {
        display: block;
        height: 100dvh;
      }
      .map-container {
        width: 100%;
        height: 100%;
      }
    `,
  ],
})
export class ParkMapComponent implements OnDestroy {
  private readonly mapContainer = viewChild.required<ElementRef<HTMLDivElement>>('mapContainer');
  private readonly npsService = inject(NpsService);
  private map?: Map;

  constructor() {
    afterNextRender(() => {
      this.map = new Map({
        container: this.mapContainer().nativeElement,
        style: 'https://tiles.openfreemap.org/styles/liberty',
        center: [-98, 39],
        zoom: 3.5,
      });

      this.map.addControl(new NavigationControl(), 'top-right');
      this.map.on('load', () => this.loadVisitorCenters());
    });
  }

  private loadVisitorCenters() {
    this.npsService.getVisitorCenters().subscribe(centers => {
      this.addMarkersToMap(centers);
    });
  }

  private addMarkersToMap(centers: VisitorCenter[]) {
    if (!this.map) return;

    const features = centers
      .filter(vc => vc.latitude && vc.longitude)
      .map(vc => ({
        type: 'Feature' as const,
        properties: {
          name: vc.name,
          parkCode: vc.parkCode,
          description: vc.description,
          city: vc.addresses[0]?.city ?? '',
          state: vc.addresses[0]?.stateCode ?? '',
        },
        geometry: {
          type: 'Point' as const,
          coordinates: [+vc.longitude, +vc.latitude] as [number, number],
        },
      }));

    this.map.addSource('visitor-centers', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features },
    });

    this.map.addLayer({
      id: 'visitor-centers',
      type: 'circle',
      source: 'visitor-centers',
      paint: {
        'circle-radius': 7,
        'circle-color': '#2d6a4f',
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
        'circle-opacity': 0.85,
      },
    });

    this.map.on('click', 'visitor-centers', e => {
      if (!e.features?.length || !this.map) return;
      const feature = e.features[0];
      const coords = (feature.geometry as GeoJSON.Point).coordinates as [number, number];
      const p = feature.properties as {
        name: string;
        description: string;
        city: string;
        state: string;
      };

      const location = [p.city, p.state].filter(Boolean).join(', ');
      new Popup({ maxWidth: '320px' })
        .setLngLat(coords)
        .setHTML(
          `<strong style="font-size:1rem">${p.name}</strong>` +
            (location ? `<div style="color:#666;margin:.25rem 0">${location}</div>` : '') +
            `<p style="margin:.5rem 0 0">${p.description.slice(0, 200)}${p.description.length > 200 ? '…' : ''}</p>`,
        )
        .addTo(this.map);
    });

    this.map.on('mouseenter', 'visitor-centers', () => {
      if (this.map) this.map.getCanvas().style.cursor = 'pointer';
    });
    this.map.on('mouseleave', 'visitor-centers', () => {
      if (this.map) this.map.getCanvas().style.cursor = '';
    });
  }

  ngOnDestroy() {
    this.map?.remove();
  }
}
