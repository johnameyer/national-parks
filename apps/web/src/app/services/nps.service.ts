import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface VisitorCenter {
  id: string;
  name: string;
  parkCode: string;
  description: string;
  latitude: string;
  longitude: string;
  addresses: { city: string; stateCode: string; type: string }[];
  operatingHours: { name: string; description: string }[];
}

export interface Airport {
  id: string;
  ident: string;
  type: string;
  name: string;
  latitude: number;
  longitude: number;
  elevationFt: number | null;
  municipality: string;
  state: string;
  iataCode: string;
  scheduledService: boolean;
}

export interface ParkBoundaries {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: { UNIT_CODE: string; UNIT_NAME: string; PARKNAME: string; STATE: string };
    geometry: GeoJSON.Geometry;
  }[];
}

export interface ParkDistance {
  parkCode: string;
  distanceMi: number;
  durationMin: number;
}
export type ParkDistances = Record<string, ParkDistance[]>;

export interface AirportResult {
  airportName: string;
  iataCode: string;
  distanceMi: number;
  durationMin: number;
}

export interface ParkAirportDistance {
  large: AirportResult | null;
  medium: AirportResult | null;
}
export type ParkAirportDistances = Record<string, ParkAirportDistance>;

@Injectable({ providedIn: 'root' })
export class NpsService {
  private readonly http = inject(HttpClient);

  getVisitorCenters(): Observable<VisitorCenter[]> {
    return this.http.get<VisitorCenter[]>('/data/visitor-centers.json');
  }

  getParkBoundaries(): Observable<ParkBoundaries> {
    return this.http.get<ParkBoundaries>('/data/park-boundaries.geojson');
  }

  getAirports(): Observable<Airport[]> {
    return this.http.get<Airport[]>('/data/airports.json');
  }

  getDistances(): Observable<ParkDistances> {
    return this.http.get<ParkDistances>('/data/park-distances.json');
  }

  getParkRoutes(): Observable<GeoJSON.FeatureCollection> {
    return this.http.get<GeoJSON.FeatureCollection>('/data/park-routes.geojson');
  }

  getAirportDistances(): Observable<ParkAirportDistances> {
    return this.http.get<ParkAirportDistances>('/data/park-airport-distances.json');
  }

  getAirportRoutes(): Observable<GeoJSON.FeatureCollection> {
    return this.http.get<GeoJSON.FeatureCollection>('/data/park-airport-routes.geojson');
  }
}
