import { describe, beforeEach, it, expect, vi } from 'vitest';
import { TestBed, fakeAsync, tick }  from '@angular/core/testing';
import { provideHttpClient }         from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { of }                        from 'rxjs';

import { ParkMapComponent }   from './park-map.component';
import { ParkFilterService }  from './park-filter.service';
import { NpsService }         from '../services/nps.service';

// ─── MapLibre mock ────────────────────────────────────────────────────────────

const mockMap = {
  addControl:            vi.fn(),
  on:                    vi.fn(),
  addSource:             vi.fn(),
  addLayer:              vi.fn(),
  setFilter:             vi.fn(),
  getCanvas:             vi.fn(() => ({ style: {} as CSSStyleDeclaration })),
  queryRenderedFeatures: vi.fn(() => []),
  remove:                vi.fn(),
};

vi.mock('maplibre-gl', async () => {
  const MapConstructor = vi.fn(() => mockMap);
  return {
    default:           { Map: MapConstructor, NavigationControl: vi.fn(), Popup: vi.fn() },
    Map:               MapConstructor,
    NavigationControl: vi.fn(),
    Popup:             vi.fn(() => ({
      setLngLat: vi.fn().mockReturnThis(),
      setHTML:   vi.fn().mockReturnThis(),
      addTo:     vi.fn().mockReturnThis(),
      remove:    vi.fn(),
    })),
  };
});

vi.mock('delaunator', () => ({
  default: { from: vi.fn(() => ({ triangles: new Uint32Array([]) })) },
}));

// ─── NpsService stub data ─────────────────────────────────────────────────────

const STUB_BOUNDARIES = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { UNIT_CODE: 'YELL', UNIT_NAME: 'Yellowstone National Park', PARKNAME: 'Yellowstone', STATE: 'WY' }, geometry: { type: 'Point', coordinates: [0, 0] } },
    { type: 'Feature', properties: { UNIT_CODE: 'GRCA', UNIT_NAME: 'Grand Canyon National Park', PARKNAME: 'Grand Canyon', STATE: 'AZ' }, geometry: { type: 'Point', coordinates: [0, 0] } },
  ],
};

const STUB_CENTERS = [
  { id: '1', name: 'Old Faithful VC', parkCode: 'yell', description: 'desc', latitude: '44.46', longitude: '-110.83', addresses: [{ city: 'Yellowstone', stateCode: 'WY', type: 'Physical' }], operatingHours: [] },
];

const STUB_AIRPORTS: import('../services/nps.service').Airport[] = [];
const STUB_DISTANCES: Record<string, unknown[]> = { yell: [] };
const STUB_ROUTES    = { type: 'FeatureCollection', features: [] };
const STUB_AP_DIST   = { yell: { large: null, medium: null } };
const STUB_AP_ROUTES = { type: 'FeatureCollection', features: [] };

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('ParkMapComponent', () => {
  let npsServiceMock: NpsService;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();

    npsServiceMock = {
      getVisitorCenters:   vi.fn(() => of(STUB_CENTERS)),
      getParkBoundaries:   vi.fn(() => of(STUB_BOUNDARIES)),
      getAirports:         vi.fn(() => of(STUB_AIRPORTS)),
      getDistances:        vi.fn(() => of(STUB_DISTANCES)),
      getParkRoutes:       vi.fn(() => of(STUB_ROUTES)),
      getAirportDistances: vi.fn(() => of(STUB_AP_DIST)),
      getAirportRoutes:    vi.fn(() => of(STUB_AP_ROUTES)),
    } as unknown as NpsService;

    TestBed.configureTestingModule({
      imports:   [ParkMapComponent],
      providers: [
        { provide: NpsService, useValue: npsServiceMock },
      ],
    });
  });

  it('creates the component', () => {
    const fixture = TestBed.createComponent(ParkMapComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('hides the park panel before data has loaded', () => {
    const fixture = TestBed.createComponent(ParkMapComponent);
    fixture.detectChanges();
    const panel = fixture.nativeElement.querySelector('.park-panel');
    expect(panel).toBeNull();
  });

  it('injects ParkFilterService', () => {
    const fixture = TestBed.createComponent(ParkMapComponent);
    const filter  = TestBed.inject(ParkFilterService);
    expect((fixture.componentInstance as ParkMapComponent & { filter: ParkFilterService }).filter).toBe(filter);
  });

  it('does not show the panel tab before data loads', () => {
    const fixture = TestBed.createComponent(ParkMapComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.panel-tab')).toBeNull();
  });

  describe('ParkFilterService integration', () => {
    it('starts with all parks enabled after init', () => {
      const service = TestBed.inject(ParkFilterService);
      service.init([
        { code: 'yell', name: 'Yellowstone National Park' },
        { code: 'grca', name: 'Grand Canyon National Park' },
      ]);
      expect(service.enabledParks().size).toBe(2);
    });

    it('togglePark removes and restores a park', () => {
      const service = TestBed.inject(ParkFilterService);
      service.init([{ code: 'yell', name: 'Yellowstone National Park' }]);

      service.togglePark('yell');
      expect(service.enabledParks().has('yell')).toBe(false);

      service.togglePark('yell');
      expect(service.enabledParks().has('yell')).toBe(true);
    });

    it('disableAll then enableAll restores full set', () => {
      const service = TestBed.inject(ParkFilterService);
      service.init([
        { code: 'yell', name: 'Yellowstone National Park' },
        { code: 'grca', name: 'Grand Canyon National Park' },
      ]);
      service.disableAll();
      expect(service.enabledParks().size).toBe(0);
      service.enableAll();
      expect(service.enabledParks().size).toBe(2);
    });

    it('persists disabled parks across re-init', () => {
      const service = TestBed.inject(ParkFilterService);
      const parks   = [
        { code: 'yell', name: 'Yellowstone National Park' },
        { code: 'grca', name: 'Grand Canyon National Park' },
      ];
      service.init(parks);
      service.togglePark('grca');

      // Re-initialise (simulates page reload reading from localStorage)
      service.init(parks);
      expect(service.enabledParks().has('grca')).toBe(false);
      expect(service.enabledParks().has('yell')).toBe(true);
    });
  });
});
