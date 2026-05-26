import { afterNextRender, Component, ElementRef, inject, OnDestroy, viewChild } from '@angular/core';
import { forkJoin } from 'rxjs';
import maplibregl, { Map, NavigationControl, Popup } from 'maplibre-gl';
import { NpsService, Airport, ParkBoundaries, VisitorCenter } from '../services/nps.service';

// 20 visually distinct colours for park grouping
const PALETTE = [
  '#e63946', '#2a9d8f', '#e9c46a', '#264653', '#f4a261',
  '#a8dadc', '#457b9d', '#606c38', '#dda15e', '#bc6c25',
  '#8ecae6', '#219ebc', '#ffb703', '#fb8500', '#3a86ff',
  '#8338ec', '#ff006e', '#06d6a0', '#ef476f', '#118ab2',
];

function parkColor(parkCode: string): string {
  let h = 0;
  for (const c of parkCode) h = Math.imul(31, h) + c.charCodeAt(0);
  return PALETTE[Math.abs(h) % PALETTE.length];
}

@Component({
  selector: 'app-park-map',
  template: `<div #mapContainer class="map-container"></div>`,
  styles: [`
    :host { display: block; height: 100dvh; }
    .map-container { width: 100%; height: 100%; }
  `],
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
      this.map.on('load', () => this.loadData());
    });
  }

  private loadData() {
    forkJoin({
      centers: this.npsService.getVisitorCenters(),
      boundaries: this.npsService.getParkBoundaries(),
      airports: this.npsService.getAirports(),
    }).subscribe(({ centers, boundaries, airports }) => {
      this.addBoundaries(boundaries);
      this.addAirports(airports);
      this.addVisitorCenters(centers);
    });
  }

  private addBoundaries(boundaries: ParkBoundaries) {
    if (!this.map) return;

    const colored = {
      ...boundaries,
      features: boundaries.features.map(f => ({
        ...f,
        properties: {
          ...f.properties,
          color: parkColor(f.properties.UNIT_CODE ?? ''),
        },
      })),
    };

    this.map.addSource('park-boundaries', { type: 'geojson', data: colored });

    this.map.addLayer({
      id: 'park-boundaries-fill',
      type: 'fill',
      source: 'park-boundaries',
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': 0.15,
      },
    });

    this.map.addLayer({
      id: 'park-boundaries-line',
      type: 'line',
      source: 'park-boundaries',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 1.5,
        'line-opacity': 0.7,
      },
    });
  }

  private addAirports(airports: Airport[]) {
    if (!this.map) return;

    const features = airports.map(a => ({
      type: 'Feature' as const,
      properties: {
        name: a.name,
        iataCode: a.iataCode,
        ident: a.ident,
        type: a.type,
        municipality: a.municipality,
        state: a.state,
        elevationFt: a.elevationFt,
        scheduledService: a.scheduledService,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [a.longitude, a.latitude] as [number, number],
      },
    }));

    this.map.addSource('airports', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features },
    });

    const notSmall: maplibregl.FilterSpecification = ['!=', ['get', 'type'], 'small_airport'];

    // Outer ring
    this.map.addLayer({
      id: 'airports-bg',
      type: 'circle',
      source: 'airports',
      filter: notSmall,
      paint: {
        'circle-radius': 6,
        'circle-color': '#1a1a2e',
        'circle-opacity': 0.75,
      },
    });

    // ✈ symbol
    this.map.addLayer({
      id: 'airports-label',
      type: 'symbol',
      source: 'airports',
      filter: notSmall,
      layout: {
        'text-field': '✈',
        'text-size': 10,
        'text-allow-overlap': true,
      },
      paint: {
        'text-color': '#ffffff',
      },
    });

    this.map.on('click', 'airports-bg', e => {
      if (!e.features?.length || !this.map) return;
      const feature = e.features[0];
      const coords = (feature.geometry as GeoJSON.Point).coordinates as [number, number];
      const p = feature.properties as {
        name: string; iataCode: string; ident: string; type: string;
        municipality: string; state: string; elevationFt: number | null;
      };

      const typeLabel: Record<string, string> = {
        large_airport: 'Large airport',
        medium_airport: 'Medium airport',
        small_airport: 'Small airport',
      };
      const code = p.iataCode || p.ident;

      new Popup({ maxWidth: '280px' })
        .setLngLat(coords)
        .setHTML(
          `<strong style="font-size:1rem">✈ ${p.name}</strong>` +
          `<div style="color:#666;margin:.25rem 0">${p.municipality}, ${p.state}</div>` +
          `<div style="font-size:.85rem">` +
            (code ? `<span style="background:#1a1a2e;color:#fff;padding:1px 5px;border-radius:3px;margin-right:4px">${code}</span>` : '') +
            `${typeLabel[p.type] ?? p.type}` +
            (p.elevationFt != null ? ` · ${p.elevationFt.toLocaleString()} ft` : '') +
          `</div>`,
        )
        .addTo(this.map);
    });

    this.map.on('mouseenter', 'airports-bg', () => {
      if (this.map) this.map.getCanvas().style.cursor = 'pointer';
    });
    this.map.on('mouseleave', 'airports-bg', () => {
      if (this.map) this.map.getCanvas().style.cursor = '';
    });
  }

  private addVisitorCenters(centers: VisitorCenter[]) {
    if (!this.map) return;

    const features = centers.map(vc => ({
      type: 'Feature' as const,
      properties: {
        name: vc.name,
        parkCode: vc.parkCode,
        description: vc.description,
        city: vc.addresses[0]?.city ?? '',
        state: vc.addresses[0]?.stateCode ?? '',
        color: parkColor(vc.parkCode),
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
        'circle-color': ['get', 'color'],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
        'circle-opacity': 0.9,
      },
    });

    this.map.on('click', 'visitor-centers', e => {
      if (!e.features?.length || !this.map) return;
      const feature = e.features[0];
      const coords = (feature.geometry as GeoJSON.Point).coordinates as [number, number];
      const p = feature.properties as {
        name: string; description: string; city: string; state: string; color: string;
      };
      const location = [p.city, p.state].filter(Boolean).join(', ');

      new Popup({ maxWidth: '320px' })
        .setLngLat(coords)
        .setHTML(
          `<strong style="font-size:1rem;color:${p.color}">${p.name}</strong>` +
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
