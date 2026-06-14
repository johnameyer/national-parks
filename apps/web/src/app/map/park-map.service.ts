import { DestroyRef, effect, inject, Injectable } from '@angular/core';
import { forkJoin } from 'rxjs';
import maplibregl, { Map as MLMap, NavigationControl, Popup } from 'maplibre-gl';

import { Airport, NpsService, ParkAirportDistances, ParkBoundaries, ParkDistances, VisitorCenter } from '../services/nps.service';
import { ParkFilterService } from './park-filter.service';
import {
  buildAirportFeatures, buildColoredAirportRoutes, buildColoredBoundaries,
  buildColoredRoutes, buildNpCodes, buildParkNames, buildParticipatingAirportCodes,
  buildVcFeatures, filterNationalParks,
} from './park-features.util';
import { buildSpannerEdges, buildGeographicAdjacency, buildRepresentativePoints, graphColorParks, RepPoint } from './delaunay.util';
import { airportPopupHtml, boundaryPopupHtml, routePopupHtml, vcPopupHtml } from './popup-html.util';
import type { ColorMap } from './park-features.util';

// ─── Airport toggle control ───────────────────────────────────────────────────

class AirportToggleControl implements maplibregl.IControl {
  private container!: HTMLDivElement;
  private btn!: HTMLButtonElement;
  private showAll = false;

  constructor(private readonly onToggle: (showAll: boolean) => void) {}

  onAdd(): HTMLElement {
    this.container = document.createElement('div');
    this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group';

    this.btn = document.createElement('button');
    this.btn.type = 'button';
    this.btn.title = 'Toggle all airports';
    this.btn.style.cssText = 'padding:5px 10px;font-size:.75rem;cursor:pointer;white-space:nowrap;width:100%';
    this.btn.textContent = '✈ All airports: off';
    this.btn.addEventListener('click', () => {
      this.showAll = !this.showAll;
      this.btn.textContent = `✈ All airports: ${this.showAll ? 'on' : 'off'}`;
      this.btn.style.fontWeight = this.showAll ? '600' : 'normal';
      this.onToggle(this.showAll);
    });

    this.container.appendChild(this.btn);
    return this.container;
  }

  onRemove(): void { this.container.remove(); }
}

// ─── Facade service ───────────────────────────────────────────────────────────

@Injectable()
export class ParkMapService {
  private readonly nps    = inject(NpsService);
  private readonly filter = inject(ParkFilterService);

  private map?: MLMap;
  private allCenters:          VisitorCenter[]           = [];
  private allDistances:        ParkDistances             = {};
  private parkColors:          ColorMap                  = new Map();
  private rawBoundaries:       ParkBoundaries            = { type: 'FeatureCollection', features: [] };
  private rawParkNames:        Record<string, string>    = {};
  private rawRoutes:           GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
  private rawAirportRoutes:    GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
  private rawAirportDistances: ParkAirportDistances      = {};

  private routeCycleKeys:    string[]             = [];
  private routeCycleIndex    = 0;
  private routeTabHandler?: (e: KeyboardEvent) => void;
  private activeRoutePopup?: Popup;
  private selectedParkCode:  string | null        = null;
  private delaunayRouteKeys: string[]             = [];

  constructor() {
    effect(() => {
      this.filter.enabledParks();
      this.filter.maxDriveHours();
      this.applyMapFilters();
    });

    // Recompute triangulation + graph colouring whenever the set of enabled
    // parks changes (deliberately does NOT track maxDriveHours — colours
    // should not shift when the user moves the drive-time slider).
    effect(() => {
      this.filter.enabledParks();
      this.refreshDelaunay();
    });

    inject(DestroyRef).onDestroy(() => {
      if (this.routeTabHandler) document.removeEventListener('keydown', this.routeTabHandler);
      this.map?.remove();
    });
  }

  init(container: HTMLElement): void {
    this.map = new MLMap({
      container,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: [-98, 39],
      zoom: 3.5,
    });
    this.map.addControl(new NavigationControl(), 'top-right');
    this.map.on('load', () => this.loadData());
  }

  // ─── Data loading ─────────────────────────────────────────────────────────

  private loadData(): void {
    forkJoin({
      centers:          this.nps.getVisitorCenters(),
      boundaries:       this.nps.getParkBoundaries(),
      airports:         this.nps.getAirports(),
      distances:        this.nps.getDistances(),
      routes:           this.nps.getParkRoutes(),
      airportDistances: this.nps.getAirportDistances(),
      airportRoutes:    this.nps.getAirportRoutes(),
    }).subscribe(data => {
      const nationalParks      = filterNationalParks(data.boundaries);
      const npCodes            = buildNpCodes(nationalParks);
      const parkNames          = buildParkNames(nationalParks);
      const participatingCodes = buildParticipatingAirportCodes(data.airportDistances);
      const npCenters          = data.centers.filter(vc => npCodes.has(vc.parkCode.toLowerCase()));

      this.allCenters          = npCenters;
      this.allDistances        = data.distances;
      this.rawBoundaries       = nationalParks;
      this.rawParkNames        = parkNames;
      this.rawRoutes           = data.routes;
      this.rawAirportRoutes    = data.airportRoutes;
      this.rawAirportDistances = data.airportDistances;

      // Compute initial graph colouring from straight-line Delaunay of all parks.
      const initPts   = buildRepresentativePoints(npCenters);
      this.parkColors = this.computeColors(initPts, [...npCodes]);

      this.filter.init(
        Object.entries(parkNames)
          .map(([code, name]) => ({ code, name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      );

      this.addBoundaries(nationalParks);
      this.addAirports(data.airports, participatingCodes);
      this.addRoutes(data.routes, parkNames);
      this.addDelaunayOverlay(npCenters, data.distances);
      this.addAirportRoutes(data.airportRoutes);
      this.addVisitorCenters(npCenters, data.distances, data.airportDistances);
    });
  }

  // ─── Layer setup ─────────────────────────────────────────────────────────

  private addBoundaries(boundaries: ParkBoundaries): void {
    if (!this.map) return;
    this.map.addSource('park-boundaries', { type: 'geojson', data: buildColoredBoundaries(boundaries, this.parkColors) });
    this.map.addLayer({
      id: 'park-boundaries-fill', type: 'fill', source: 'park-boundaries',
      paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 },
    });
    this.map.addLayer({
      id: 'park-boundaries-line', type: 'line', source: 'park-boundaries',
      paint: { 'line-color': ['get', 'color'], 'line-width': 1.5, 'line-opacity': 0.7 },
    });
    this.map.on('click', 'park-boundaries-fill', e => {
      if (!e.features?.length || !this.map) return;
      const p = e.features[0].properties as { UNIT_NAME: string; STATE: string; color: string };
      new Popup({ maxWidth: '220px' })
        .setLngLat(e.lngLat)
        .setHTML(boundaryPopupHtml(p.UNIT_NAME, p.STATE, p.color))
        .addTo(this.map);
    });
    this.setCursorOnHover('park-boundaries-fill');
  }

  private addDelaunayOverlay(centers: VisitorCenter[], distances: ParkDistances): void {
    if (!this.map) return;
    const pts      = buildRepresentativePoints(centers);
    const features = buildSpannerEdges(pts, distances);
    this.map.addSource('park-delaunay', { type: 'geojson', data: { type: 'FeatureCollection', features } });
    this.map.addLayer({
      id: 'park-delaunay', type: 'line', source: 'park-delaunay',
      paint: { 'line-color': '#444', 'line-width': 1.5, 'line-opacity': 0.6, 'line-dasharray': [2, 5] },
    }, 'park-routes');
  }

  private computeColors(pts: RepPoint[], parkCodes: string[]): ColorMap {
    const adjacency = buildGeographicAdjacency(pts);
    const colors    = graphColorParks(parkCodes, adjacency);
    // sequ / kica share the same VC code (seki) — give them seki's colour for consistency.
    const sekiColor = colors.get('seki');
    if (sekiColor) { colors.set('sequ', sekiColor); colors.set('kica', sekiColor); }
    return colors;
  }

  private refreshDelaunay(): void {
    const delaunaySource = this.map?.getSource('park-delaunay') as maplibregl.GeoJSONSource | undefined;
    if (!delaunaySource) return;

    const enabledVc  = new Set(this.filter.enabledVcList());
    const centers    = this.allCenters.filter(vc => enabledVc.has(vc.parkCode.toLowerCase()));
    const pts        = buildRepresentativePoints(centers);
    const edges      = buildSpannerEdges(pts, this.allDistances);

    // Track which route keys are Delaunay-adjacent (used to filter the park-routes layer).
    this.delaunayRouteKeys = edges.map(e => {
      const p = e.properties as { srcCode: string; tgtCode: string };
      return [p.srcCode, p.tgtCode].sort().join('|');
    });

    // Recompute graph colouring from straight-line Delaunay of currently enabled parks.
    const enabledCodes = [...new Set([...this.filter.enabledList(), ...enabledVc])];
    this.parkColors    = this.computeColors(pts, enabledCodes);

    delaunaySource.setData({ type: 'FeatureCollection', features: edges });
    this.updateLayerColors();
  }

  private updateLayerColors(): void {
    if (!this.map) return;
    (this.map.getSource('park-boundaries') as maplibregl.GeoJSONSource | undefined)
      ?.setData(buildColoredBoundaries(this.rawBoundaries, this.parkColors));
    (this.map.getSource('park-routes') as maplibregl.GeoJSONSource | undefined)
      ?.setData(buildColoredRoutes(this.rawRoutes, this.rawParkNames, this.parkColors));
    (this.map.getSource('airport-routes') as maplibregl.GeoJSONSource | undefined)
      ?.setData(buildColoredAirportRoutes(this.rawAirportRoutes, this.parkColors));
    (this.map.getSource('visitor-centers') as maplibregl.GeoJSONSource | undefined)
      ?.setData({ type: 'FeatureCollection', features: buildVcFeatures(this.allCenters, this.rawAirportDistances, this.parkColors) });
  }

  private addRoutes(routes: GeoJSON.FeatureCollection, parkNames: Record<string, string>): void {
    if (!this.map) return;
    this.map.addSource('park-routes', { type: 'geojson', data: buildColoredRoutes(routes, parkNames, this.parkColors) });
    this.map.addLayer({
      id: 'park-routes', type: 'line', source: 'park-routes',
      paint: { 'line-color': ['get', 'color'], 'line-width': 1.5, 'line-opacity': 0.55, 'line-offset': ['get', 'lineOffset'] },
    });
    this.map.addLayer({
      id: 'park-routes-highlight', type: 'line', source: 'park-routes',
      filter: ['==', ['get', 'routeKey'], ''],
      paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-opacity': 1, 'line-offset': ['get', 'lineOffset'] },
    });
    this.map.addLayer({
      id: 'park-routes-hit', type: 'line', source: 'park-routes',
      paint: { 'line-color': 'transparent', 'line-width': 12, 'line-offset': ['get', 'lineOffset'] },
    });
    this.wireRouteClickHandlers();
  }

  private addAirports(airports: Airport[], participatingCodes: Set<string>): void {
    if (!this.map) return;
    const features = buildAirportFeatures(airports, participatingCodes);
    this.map.addSource('airports', { type: 'geojson', data: { type: 'FeatureCollection', features } });

    const participatingOnly: maplibregl.FilterSpecification = ['==', ['get', 'participating'], true];
    this.map.addLayer({
      id: 'airports-bg', type: 'circle', source: 'airports', filter: participatingOnly,
      paint: { 'circle-radius': 6, 'circle-color': '#1a1a2e', 'circle-opacity': 0.75 },
    });
    this.map.addLayer({
      id: 'airports-label', type: 'symbol', source: 'airports', filter: participatingOnly,
      layout: { 'text-field': '✈', 'text-size': 10, 'text-allow-overlap': true },
      paint: { 'text-color': '#ffffff' },
    });
    this.map.on('click', 'airports-bg', e => {
      if (!e.features?.length || !this.map) return;
      const coords = (e.features[0].geometry as GeoJSON.Point).coordinates as [number, number];
      const p = e.features[0].properties as { name: string; iataCode: string; ident: string; type: string; municipality: string; state: string };
      new Popup({ maxWidth: '280px' }).setLngLat(coords).setHTML(airportPopupHtml(p)).addTo(this.map);
    });
    this.setCursorOnHover('airports-bg');

    this.map.addControl(
      new AirportToggleControl(showAll => {
        if (!this.map) return;
        const filter: maplibregl.FilterSpecification = showAll
          ? ['!=', ['get', 'type'], 'small_airport']
          : participatingOnly;
        this.map.setFilter('airports-bg', filter);
        this.map.setFilter('airports-label', filter);
      }),
      'bottom-left',
    );
  }

  private addAirportRoutes(routes: GeoJSON.FeatureCollection): void {
    if (!this.map) return;
    this.map.addSource('airport-routes', { type: 'geojson', data: buildColoredAirportRoutes(routes, this.parkColors) });
    this.map.addLayer({
      id: 'airport-route-selected', type: 'line', source: 'airport-routes',
      filter: ['all', ['==', ['get', 'parkCode'], ''], ['==', ['get', 'routeType'], 'large']],
      paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-opacity': 0.85, 'line-dasharray': [4, 3], 'line-offset': ['get', 'lineOffset'] },
    });
  }

  private addVisitorCenters(centers: VisitorCenter[], distances: ParkDistances, airportDistances: ParkAirportDistances): void {
    if (!this.map) return;
    this.map.addSource('visitor-centers', { type: 'geojson', data: { type: 'FeatureCollection', features: buildVcFeatures(centers, airportDistances, this.parkColors) } });
    this.map.addLayer({
      id: 'visitor-centers', type: 'circle', source: 'visitor-centers',
      paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-opacity': 0.9 },
    });
    this.map.on('click', 'visitor-centers', e => {
      if (!e.features?.length || !this.map) return;
      const coords = (e.features[0].geometry as GeoJSON.Point).coordinates as [number, number];
      const p = e.features[0].properties as {
        name: string; parkCode: string; description: string; city: string; state: string; color: string;
        largeAirportName: string; largeAirportCode: string; largeAirportMi: number | null; largeAirportMin: number | null;
        mediumAirportName: string; mediumAirportCode: string; mediumAirportMi: number | null; mediumAirportMin: number | null;
      };
      this.selectedParkCode = p.parkCode;
      this.map!.setFilter('airport-route-selected',
        ['all', ['==', ['get', 'parkCode'], p.parkCode], ['==', ['get', 'routeType'], 'large']]);
      new Popup({ maxWidth: '320px' })
        .setLngLat(coords)
        .setHTML(vcPopupHtml(p, distances[p.parkCode] ?? []))
        .addTo(this.map!);
    });
    this.setCursorOnHover('visitor-centers');
  }

  // ─── Route interaction ────────────────────────────────────────────────────

  private showRoute(lngLat: maplibregl.LngLat, unique: maplibregl.MapGeoJSONFeature[]): void {
    if (!this.map) return;
    const p = unique[this.routeCycleIndex].properties as {
      srcName: string; tgtName: string; distanceMi: number; durationMin: number; color: string; routeKey: string;
    };
    const cycleHint = unique.length > 1
      ? `<div style="color:#aaa;font-size:.72rem;margin-top:.35rem">Tab to cycle · ${this.routeCycleIndex + 1} of ${unique.length}</div>`
      : '';
    this.map.setFilter('park-routes-highlight', ['==', ['get', 'routeKey'], p.routeKey]);
    this.activeRoutePopup?.remove();
    this.activeRoutePopup = new Popup({ maxWidth: '280px' })
      .setLngLat(lngLat)
      .setHTML(routePopupHtml(p, cycleHint))
      .addTo(this.map);
  }

  private wireRouteClickHandlers(): void {
    if (!this.map) return;

    this.map.on('click', 'park-routes-hit', e => {
      if (!this.map) return;
      const seen   = new Set<string>();
      const unique = this.map.queryRenderedFeatures(e.point, { layers: ['park-routes-hit'] })
        .filter(f => { const k = (f.properties as { routeKey: string }).routeKey; return seen.has(k) ? false : (seen.add(k), true); });

      this.routeCycleKeys  = unique.map(f => (f.properties as { routeKey: string }).routeKey);
      this.routeCycleIndex = 0;
      this.showRoute(e.lngLat, unique);

      if (this.routeTabHandler) document.removeEventListener('keydown', this.routeTabHandler);
      this.routeTabHandler = (ke: KeyboardEvent) => {
        if (ke.key !== 'Tab' || !unique.length) return;
        ke.preventDefault();
        this.routeCycleIndex = (this.routeCycleIndex + 1) % unique.length;
        this.showRoute(e.lngLat, unique);
      };
      document.addEventListener('keydown', this.routeTabHandler);
    });

    this.map.on('click', e => {
      if (!this.map) return;
      if (this.map.queryRenderedFeatures(e.point, { layers: ['park-routes-hit'] }).length) return;
      this.map.setFilter('park-routes-highlight', ['==', ['get', 'routeKey'], '']);
      this.routeCycleKeys  = [];
      this.routeCycleIndex = 0;
      this.activeRoutePopup?.remove();
      this.activeRoutePopup = undefined;
      if (this.routeTabHandler) {
        document.removeEventListener('keydown', this.routeTabHandler);
        this.routeTabHandler = undefined;
      }
    });

    this.setCursorOnHover('park-routes-hit');
  }

  // ─── Filter application ───────────────────────────────────────────────────

  private applyMapFilters(): void {
    if (!this.map) return;
    const enabled = this.filter.enabledList();
    const maxMin  = this.filter.maxDriveHours() * 60;

    if (enabled.length === 0) {
      for (const id of ['park-boundaries-fill', 'park-boundaries-line', 'visitor-centers',
                        'park-routes', 'park-routes-hit', 'park-routes-highlight', 'park-delaunay'] as const) {
        this.map.setFilter(id, ['literal', false]);
      }
      this.map.setFilter('airport-route-selected', ['literal', false]);
      return;
    }

    this.map.setFilter('park-boundaries-fill', ['match', ['downcase', ['get', 'UNIT_CODE']], enabled, true, false]);
    this.map.setFilter('park-boundaries-line', ['match', ['downcase', ['get', 'UNIT_CODE']], enabled, true, false]);
    this.map.setFilter('visitor-centers',      ['match', ['get', 'parkCode'], this.filter.enabledVcList(), true, false]);

    // Refresh Delaunay first so delaunayRouteKeys is current before building the route filter.
    this.refreshDelaunay();

    // Only show road routes that are also Delaunay-adjacent for the current enabled parks.
    const delaunayFilter: maplibregl.FilterSpecification = this.delaunayRouteKeys.length > 0
      ? ['match', ['get', 'routeKey'], this.delaunayRouteKeys, true, false]
      : ['literal', false];
    const edgeFilter: maplibregl.FilterSpecification = ['all',
      ['match', ['get', 'srcCode'], enabled, true, false],
      ['match', ['get', 'tgtCode'], enabled, true, false],
      ['<=', ['get', 'durationMin'], maxMin],
      delaunayFilter,
    ];
    this.map.setFilter('park-routes',           edgeFilter);
    this.map.setFilter('park-routes-hit',       edgeFilter);
    this.map.setFilter('park-routes-highlight', ['==', ['get', 'routeKey'], '']);

    this.map.setFilter('park-delaunay', ['<=', ['get', 'durationMin'], maxMin]);

    if (this.selectedParkCode && !this.filter.isEffectivelyEnabled(this.selectedParkCode)) {
      this.selectedParkCode = null;
      this.map.setFilter('airport-route-selected',
        ['all', ['==', ['get', 'parkCode'], ''], ['==', ['get', 'routeType'], 'large']]);
    }
  }

  // ─── Utilities ────────────────────────────────────────────────────────────

  private setCursorOnHover(layerId: string): void {
    this.map?.on('mouseenter', layerId, () => { if (this.map) this.map.getCanvas().style.cursor = 'pointer'; });
    this.map?.on('mouseleave', layerId, () => { if (this.map) this.map.getCanvas().style.cursor = ''; });
  }
}
