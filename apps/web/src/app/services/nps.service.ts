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
}
