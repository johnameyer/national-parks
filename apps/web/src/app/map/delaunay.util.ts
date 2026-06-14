import Delaunator from 'delaunator';
import type { ParkDistances, VisitorCenter } from '../services/nps.service';
import { PALETTE } from './park-color.util';

export interface RepPoint { parkCode: string; lat: number; lon: number; }

// VCs excluded from representative-point selection — mirrors SKIP_VC_NAMES in packages/distances.
// These are deep-interior or inaccessible VCs that would produce misleading map dots / routing.
const SKIP_VC_NAMES = new Set([
  'Mesa Verde Museum', // 15+ mi of slow switchbacks inside park; VRC at entrance is more representative
]);

export function buildRepresentativePoints(centers: VisitorCenter[]): RepPoint[] {
  const byPark = new Map<string, { lat: number; lon: number }[]>();
  for (const vc of centers) {
    if (SKIP_VC_NAMES.has(vc.name)) continue;
    const lat = +vc.latitude, lon = +vc.longitude;
    if (!isFinite(lat) || !isFinite(lon) || lat === 0 || lon === 0) continue;
    if (!byPark.has(vc.parkCode)) byPark.set(vc.parkCode, []);
    byPark.get(vc.parkCode)!.push({ lat, lon });
  }

  const pts: RepPoint[] = [];
  for (const [parkCode, coords] of byPark) {
    const centLat = coords.reduce((s, c) => s + c.lat, 0) / coords.length;
    const centLon = coords.reduce((s, c) => s + c.lon, 0) / coords.length;
    let best = coords[0];
    let bestDist = Infinity;
    for (const c of coords) {
      const d = (c.lat - centLat) ** 2 + (c.lon - centLon) ** 2;
      if (d < bestDist) { bestDist = d; best = c; }
    }
    pts.push({ parkCode, lat: best.lat, lon: best.lon });
  }
  return pts;
}

/**
 * Builds the park network overlay using a greedy t-spanner on drive times.
 *
 * Edges are considered in ascending drive-time order. An edge (A, B) is added
 * only if the shortest path already in the graph exceeds t × direct_drive_time,
 * i.e. the existing graph cannot route between A and B within the stretch budget.
 *
 * t = 1.35 means every pair of parks has a graph path ≤ 135 % of their direct
 * drive time. This produces a sparse, non-redundant network based on real routing
 * data rather than geographic proximity — avoiding the Delaunay problem of
 * connecting parks that have no practical direct route.
 *
 * See packages/distances/README.md for notes on the edge data this consumes.
 */
export function buildSpannerEdges(
  pts: RepPoint[],
  distances: ParkDistances,
  t = 1.35,
): GeoJSON.Feature[] {
  const driveTime = new Map<string, number>();
  for (const [code, neighbors] of Object.entries(distances)) {
    for (const n of neighbors) {
      const key = [code, n.parkCode].sort().join('|');
      if (!driveTime.has(key)) driveTime.set(key, n.durationMin);
    }
  }

  const coordMap = new Map(pts.map(p => [p.parkCode, p]));
  const allCodes = [...new Set([...driveTime.keys()].flatMap(k => k.split('|')))];

  const edges = [...driveTime.entries()]
    .map(([key, w]) => { const [a, b] = key.split('|'); return { a, b, key, w }; })
    .sort((x, y) => x.w - y.w);

  const adj = new Map<string, Map<string, number>>(allCodes.map(c => [c, new Map()]));
  const keptKeys = new Set<string>();

  for (const { a, b, key, w } of edges) {
    // Dijkstra from a over the current (partial) spanner graph.
    const dist = new Map<string, number>(allCodes.map(c => [c, Infinity]));
    const visited = new Set<string>();
    dist.set(a, 0);
    for (let i = 0; i < allCodes.length; i++) {
      let u = '', best = Infinity;
      for (const c of allCodes) {
        const d = dist.get(c)!;
        if (!visited.has(c) && d < best) { best = d; u = c; }
      }
      if (!u || best === Infinity) break;
      visited.add(u);
      for (const [v, vw] of adj.get(u)!) {
        const nd = best + vw;
        if (nd < dist.get(v)!) dist.set(v, nd);
      }
    }

    if (dist.get(b)! > t * w) {
      keptKeys.add(key);
      adj.get(a)!.set(b, w);
      adj.get(b)!.set(a, w);
    }
  }

  const features: GeoJSON.Feature[] = [];
  for (const key of keptKeys) {
    const [codeA, codeB] = key.split('|');
    const pa = coordMap.get(codeA);
    const pb = coordMap.get(codeB);
    if (!pa || !pb) continue;
    features.push({
      type: 'Feature',
      properties: { srcCode: codeA, tgtCode: codeB, durationMin: driveTime.get(key)! },
      geometry: { type: 'LineString', coordinates: [[pa.lon, pa.lat], [pb.lon, pb.lat]] },
    });
  }
  return features;
}

/** Adjacency from routed Delaunay edge features (used for rendered overlay). */
export function buildAdjacency(features: GeoJSON.Feature[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const f of features) {
    const { srcCode, tgtCode } = f.properties as { srcCode: string; tgtCode: string };
    if (!adj.has(srcCode)) adj.set(srcCode, new Set());
    if (!adj.has(tgtCode)) adj.set(tgtCode, new Set());
    adj.get(srcCode)!.add(tgtCode);
    adj.get(tgtCode)!.add(srcCode);
  }
  return adj;
}

/** Adjacency from straight-line Delaunay — every triangulation edge regardless of routing. */
export function buildGeographicAdjacency(pts: RepPoint[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  if (pts.length < 3) return adj;

  const d = Delaunator.from<RepPoint>(pts, (p: RepPoint) => p.lon, (p: RepPoint) => p.lat);
  const seen = new Set<string>();

  for (let i = 0; i < d.triangles.length; i += 3) {
    const tri = [d.triangles[i], d.triangles[i + 1], d.triangles[i + 2]];
    for (const [ai, bi] of [[0, 1], [1, 2], [2, 0]] as [number, number][]) {
      const a = tri[ai], b = tri[bi];
      const key = [Math.min(a, b), Math.max(a, b)].join('-');
      if (seen.has(key)) continue;
      seen.add(key);
      const pa = pts[a].parkCode, pb = pts[b].parkCode;
      if (!adj.has(pa)) adj.set(pa, new Set());
      if (!adj.has(pb)) adj.set(pb, new Set());
      adj.get(pa)!.add(pb);
      adj.get(pb)!.add(pa);
    }
  }
  return adj;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function rgbDist(a: string, b: string): number {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return Math.sqrt((ar - br) ** 2 + (ag - bg) ** 2 + (ab - bb) ** 2);
}

/**
 * Greedy graph colouring using the PALETTE.
 * Nodes are ordered by descending degree so the most-connected parks get
 * first pick.  For each node, the chosen colour maximises the minimum
 * RGB distance to already-assigned neighbour colours, ensuring visually
 * distinct colours for adjacent parks.
 */
export function graphColorParks(
  parks: string[],
  adjacency: Map<string, Set<string>>,
): Map<string, string> {
  const sorted = [...parks].sort(
    (a, b) => (adjacency.get(b)?.size ?? 0) - (adjacency.get(a)?.size ?? 0),
  );

  const assigned = new Map<string, string>();

  for (const park of sorted) {
    const neighbourColors = [...(adjacency.get(park) ?? [])]
      .map(n => assigned.get(n))
      .filter((c): c is string => c !== undefined);

    let bestColor = PALETTE[0];
    let bestMinDist = -1;

    for (const color of PALETTE) {
      if (neighbourColors.includes(color)) continue;
      const minDist = neighbourColors.length === 0
        ? Infinity
        : Math.min(...neighbourColors.map(nc => rgbDist(color, nc)));
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestColor   = color;
      }
    }

    assigned.set(park, bestColor);
  }

  return assigned;
}
