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

@Injectable({ providedIn: 'root' })
export class NpsService {
  private readonly http = inject(HttpClient);

  getVisitorCenters(): Observable<VisitorCenter[]> {
    return this.http.get<VisitorCenter[]>('/data/visitor-centers.json');
  }
}
