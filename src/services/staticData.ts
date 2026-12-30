import type {
  BootDataV3,
  ManifestV3,
  MetroAllData,
  RouteChunkV3,
  RouteGraphData,
  RouteIndexEntry,
  StopIndexEntry,
} from '../types/transit';

interface RoutesIndexRaw {
  version: number;
  rows: Array<[string, string, string, number, number, number, string, string]>;
}

interface StopsIndexRaw {
  version: number;
  rows: Array<[string, string, number, number, string[]]>;
}

export interface StopsIndexLoaded {
  list: StopIndexEntry[];
  byId: Map<string, StopIndexEntry>;
}

export interface RouteGraphLoaded {
  data: RouteGraphData;
  invertedStopToPatterns: Map<string, string[]>;
}

const MAX_ROUTE_LRU = 20;
const routeLruCache = new Map<string, RouteChunkV3>();
let stopsIndexPromise: Promise<StopsIndexLoaded> | null = null;
let routeGraphPromise: Promise<RouteGraphLoaded> | null = null;

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Failed to load ${url} (HTTP ${response.status})`);
  }
  return (await response.json()) as T;
}

/** Boot-time loader: only ~26 KB gzipped (routes_index + metro_all + manifest). */
export async function loadBootData(signal?: AbortSignal): Promise<BootDataV3> {
  const [manifest, rawRoutes, metroAll] = await Promise.all([
    fetchJson<ManifestV3>('/data/manifest.json', signal),
    fetchJson<RoutesIndexRaw>('/data/routes_index.json', signal),
    fetchJson<MetroAllData>('/data/metro_all.json', signal),
  ]);

  const routesIndex: RouteIndexEntry[] = rawRoutes.rows.map(
    ([id, short, long, dirCount, tripCount, hasLargeGap, origin, destination]) => ({
      id,
      short,
      long,
      dirCount,
      tripCount,
      hasLargeGap: hasLargeGap === 1,
      origin,
      destination,
    }),
  );

  const routesById = new Map<string, RouteIndexEntry>();
  for (const r of routesIndex) {
    routesById.set(r.id, r);
  }

  return { manifest, routesIndex, routesById, metroAll };
}

/** Lazy cached loader for ALL 5,438 MTC stops (~181 KB gz). */
export function loadStopsIndex(): Promise<StopsIndexLoaded> {
  if (stopsIndexPromise) return stopsIndexPromise;
  stopsIndexPromise = fetchJson<StopsIndexRaw>('/data/stops_index.json')
    .then((raw) => {
      const list: StopIndexEntry[] = [];
      const byId = new Map<string, StopIndexEntry>();
      for (const [stopId, name, lat, lon, routes] of raw.rows) {
        const entry: StopIndexEntry = { stopId, name, lat, lon, routes };
        list.push(entry);
        byId.set(stopId, entry);
      }
      return { list, byId };
    })
    .catch((err) => {
      stopsIndexPromise = null;
      throw err;
    });
  return stopsIndexPromise;
}

/** Lazy cached loader for ALL 2,118 canonical route+direction patterns (~154 KB gz). */
export function loadRouteGraph(): Promise<RouteGraphLoaded> {
  if (routeGraphPromise) return routeGraphPromise;
  routeGraphPromise = fetchJson<RouteGraphData>('/data/route_graph.json')
    .then((data) => {
      const inverted = new Map<string, string[]>();
      for (const [patKey, pattern] of Object.entries(data.patterns)) {
        for (const sid of pattern.s) {
          let list = inverted.get(sid);
          if (!list) {
            list = [];
            inverted.set(sid, list);
          }
          list.push(patKey);
        }
      }
      return { data, invertedStopToPatterns: inverted };
    })
    .catch((err) => {
      routeGraphPromise = null;
      throw err;
    });
  return routeGraphPromise;
}

const SAFE_ROUTE_FILE_RE = /^[A-Za-z0-9_-]{1,12}$/;

/** On-demand LRU-cached loader for one route chunk (~4 KB gz average). */
export async function loadRouteChunk(
  routeId: string,
  signal?: AbortSignal,
): Promise<RouteChunkV3 | null> {
  if (!SAFE_ROUTE_FILE_RE.test(routeId)) return null;
  const cached = routeLruCache.get(routeId);
  if (cached) {
    // Refresh LRU recency
    routeLruCache.delete(routeId);
    routeLruCache.set(routeId, cached);
    return cached;
  }

  try {
    const chunk = await fetchJson<RouteChunkV3>(
      `/data/routes/${encodeURIComponent(routeId)}.json`,
      signal,
    );
    routeLruCache.set(routeId, chunk);
    if (routeLruCache.size > MAX_ROUTE_LRU) {
      const oldestKey = routeLruCache.keys().next().value;
      if (oldestKey !== undefined) {
        routeLruCache.delete(oldestKey);
      }
    }
    return chunk;
  } catch {
    return null;
  }
}

/** Find a live vehicle's matched trip meta directly inside a loaded RouteChunkV3. */
export function lookupTripInChunk(
  chunk: RouteChunkV3 | null,
  tripId: string,
): {
  directionId: number;
  origin: string;
  destination: string;
  shapeId: string;
  serviceIdIndex: number;
  startSecs: number;
  afterMid: boolean;
  stops: string[];
  offsets: number[];
  isSingleDirection: boolean;
} | null {
  if (!chunk || !tripId) return null;
  const isSingleDirection = Object.keys(chunk.directions).length === 1;
  for (const [dStr, dir] of Object.entries(chunk.directions)) {
    for (const [tid, svcIdx, tplIdx, startS, afterMid] of dir.trips) {
      if (tid === tripId) {
        const tpl = dir.templates[tplIdx];
        if (!tpl) return null;
        return {
          directionId: Number(dStr),
          origin: dir.origin,
          destination: dir.destination,
          shapeId: tpl.shape_id || dir.canonical_shape_id,
          serviceIdIndex: svcIdx,
          startSecs: startS,
          afterMid: afterMid === 1,
          stops: tpl.stops,
          offsets: tpl.offsets,
          isSingleDirection,
        };
      }
    }
  }
  return null;
}
