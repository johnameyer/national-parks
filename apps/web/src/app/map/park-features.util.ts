import type { Airport, ParkAirportDistances, ParkBoundaries, VisitorCenter } from '../services/nps.service';
import { lineOffsetFor, parkColor } from './park-color.util';

export type ColorMap = Map<string, string>;

function resolveColor(code: string, colorMap?: ColorMap): string {
  return colorMap?.get(code) ?? parkColor(code);
}

export function filterNationalParks(boundaries: ParkBoundaries): ParkBoundaries {
  return {
    ...boundaries,
    features: boundaries.features.filter(f => {
      const name = f.properties.UNIT_NAME;
      return name.endsWith('National Park') ||
             name.includes('National Park & Preserve') ||
             name.includes('National Park and Preserve');
    }),
  };
}

export function buildNpCodes(nationalParks: ParkBoundaries): Set<string> {
  const codes = new Set(nationalParks.features.map(f => f.properties.UNIT_CODE.toLowerCase()));
  codes.add('seki'); // NPS API combines Sequoia + Kings Canyon under one visitor-center code
  return codes;
}

export function buildParkNames(nationalParks: ParkBoundaries): Record<string, string> {
  return Object.fromEntries(
    nationalParks.features.map(f => [f.properties.UNIT_CODE.toLowerCase(), f.properties.UNIT_NAME]),
  );
}

export function buildParticipatingAirportCodes(airportDistances: ParkAirportDistances): Set<string> {
  return new Set(
    Object.values(airportDistances)
      .flatMap(d => [d.large?.iataCode, d.medium?.iataCode])
      .filter(Boolean) as string[],
  );
}

export function buildColoredBoundaries(boundaries: ParkBoundaries, colorMap?: ColorMap): ParkBoundaries {
  return {
    ...boundaries,
    features: boundaries.features.map(f => {
      const code = (f.properties.UNIT_CODE ?? '').toLowerCase();
      return { ...f, properties: { ...f.properties, color: resolveColor(code, colorMap) } };
    }),
  };
}

export function buildColoredRoutes(
  routes: GeoJSON.FeatureCollection,
  parkNames: Record<string, string>,
  colorMap?: ColorMap,
): GeoJSON.FeatureCollection {
  return {
    ...routes,
    features: routes.features.map(f => {
      const src = (f.properties as { srcCode?: string }).srcCode ?? '';
      const tgt = (f.properties as { tgtCode?: string }).tgtCode ?? '';
      return {
        ...f,
        properties: {
          ...f.properties,
          color:      resolveColor(src, colorMap),
          lineOffset: lineOffsetFor(src),
          srcName:    parkNames[src] ?? src.toUpperCase(),
          tgtName:    parkNames[tgt] ?? tgt.toUpperCase(),
          routeKey:   [src, tgt].sort().join('|'),
        },
      };
    }),
  };
}

export function buildColoredAirportRoutes(routes: GeoJSON.FeatureCollection, colorMap?: ColorMap): GeoJSON.FeatureCollection {
  return {
    ...routes,
    features: routes.features.map(f => {
      const code = (f.properties as { parkCode?: string }).parkCode ?? '';
      return { ...f, properties: { ...f.properties, color: resolveColor(code, colorMap), lineOffset: lineOffsetFor(code) } };
    }),
  };
}

export function buildAirportFeatures(airports: Airport[], participatingCodes: Set<string>): GeoJSON.Feature[] {
  return airports.map(a => ({
    type: 'Feature' as const,
    properties: {
      name: a.name, iataCode: a.iataCode, ident: a.ident,
      type: a.type, municipality: a.municipality, state: a.state,
      participating: participatingCodes.has(a.iataCode) || participatingCodes.has(a.ident),
    },
    geometry: { type: 'Point' as const, coordinates: [a.longitude, a.latitude] as [number, number] },
  }));
}

export function buildVcFeatures(centers: VisitorCenter[], airportDistances: ParkAirportDistances, colorMap?: ColorMap): GeoJSON.Feature[] {
  return centers.map(vc => {
    const ap = airportDistances[vc.parkCode];
    return {
      type: 'Feature' as const,
      properties: {
        name: vc.name, parkCode: vc.parkCode, description: vc.description,
        city:  vc.addresses[0]?.city ?? '',
        state: vc.addresses[0]?.stateCode ?? '',
        color: resolveColor(vc.parkCode, colorMap),
        largeAirportName:  ap?.large?.airportName  ?? '', largeAirportCode:  ap?.large?.iataCode  ?? '',
        largeAirportMi:    ap?.large  ? Math.round(ap.large.distanceMi)   : null,
        largeAirportMin:   ap?.large?.durationMin  ?? null,
        mediumAirportName: ap?.medium?.airportName ?? '', mediumAirportCode: ap?.medium?.iataCode ?? '',
        mediumAirportMi:   ap?.medium ? Math.round(ap.medium.distanceMi)  : null,
        mediumAirportMin:  ap?.medium?.durationMin ?? null,
      },
      geometry: { type: 'Point' as const, coordinates: [+vc.longitude, +vc.latitude] as [number, number] },
    };
  });
}
