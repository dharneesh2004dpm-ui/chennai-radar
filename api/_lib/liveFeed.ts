import GtfsRealtimeBindings from 'gtfs-realtime-bindings';

/**
 * Resolve `transit_realtime.FeedMessage` safely across both native Node ESM
 * (`module.exports` default) and double-wrapped CJS/ESM bundler interop.
 */
function getFeedMessageDecoder(): typeof GtfsRealtimeBindings.transit_realtime.FeedMessage {
  const mod = GtfsRealtimeBindings as unknown as {
    transit_realtime?: typeof GtfsRealtimeBindings.transit_realtime;
    default?: { transit_realtime?: typeof GtfsRealtimeBindings.transit_realtime };
  };
  const tr = mod?.transit_realtime ?? mod?.default?.transit_realtime;
  if (!tr?.FeedMessage || typeof tr.FeedMessage.decode !== 'function') {
    throw new Error('GTFS-RT protobuf decoder unavailable in runtime');
  }
  return tr.FeedMessage;
}

const VEHICLE_POSITIONS_URL = 'https://maps.reclaim.city/mapsv2/rt/vehicle_positions.pb';
const TRIP_UPDATES_URL = 'https://maps.reclaim.city/mapsv2/rt/trip_updates.pb';

const UPSTREAM_TIMEOUT_MS = 5000;
const FRESH_CACHE_TTL_MS = 20_000;

export const MAX_ROUTE_FILTER_IDS = 15;
export const MAX_BBOX_RESULTS = 200;
export const MAX_NEAR_RESULTS = 100;
export const MAX_DEFAULT_RESULTS = 150;
export const DEFAULT_NEAR_RADIUS_KM = 2.0;

const ROUTE_ID_RE = /^[A-Za-z0-9_-]{1,12}$/;
const CHENNAI_BOUNDS = {
  minLat: 12.4,
  maxLat: 13.7,
  minLon: 79.6,
  maxLon: 80.5,
} as const;

export interface NextStopUpdate {
  stopId: string;
  stopSequence: number | null;
  arrivalEpoch: number | null;
  delaySeconds: number | null;
}

export interface LiveVehicle {
  vehicleId: string;
  vehicleLabel: string;
  routeId: string;
  tripId: string;
  isStaticTrip: boolean;
  lat: number;
  lon: number;
  bearing: number | null;
  speedMps: number | null;
  timestamp: number;
  stopId: string | null;
  currentStopSequence: number | null;
  nextStops: NextStopUpdate[];
}

export interface LiveFeedSummary {
  totalInCity: number;
  totalFiltered: number;
  liveCount: number;
  agingCount: number;
  staleCount: number;
  unmatchedInCity: number;
  tripUpdatesFiltered: number;
  missingSpeedCount: number;
  missingDirectionCount: number;
}

export interface LiveFeedPayload {
  ok: boolean;
  degraded: boolean;
  error: string | null;
  fetchedAt: number;
  headerEpoch: number;
  headerIst: string | null;
  source: 'live_proxy' | 'stale_cache' | 'unavailable';
  truncated: boolean;
  appliedFilter: {
    mode: 'default' | 'route' | 'bbox' | 'near' | 'summary';
    routes?: string[];
    bbox?: [number, number, number, number];
    near?: { lat: number; lon: number; radiusKm: number };
  };
  summary: LiveFeedSummary;
  vehicles: LiveVehicle[];
}

export interface ParsedLiveQuery {
  mode: 'default' | 'route' | 'bbox' | 'near' | 'summary';
  routes?: string[];
  bbox?: [number, number, number, number];
  near?: { lat: number; lon: number; radiusKm: number };
}

interface CitySnapshot {
  ok: true;
  degraded: boolean;
  error: string | null;
  fetchedAt: number;
  headerEpoch: number;
  headerIst: string | null;
  totalInCity: number;
  unmatchedInCity: number;
  totalTripUpdates: number;
  vehicles: LiveVehicle[];
}

let cachedSnapshot: CitySnapshot | null = null;
let inFlightPromise: Promise<CitySnapshot> | null = null;

function hasProtoField(obj: unknown, key: string): boolean {
  return obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

function toEpochSeconds(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  if (value && typeof value === 'object' && 'toNumber' in value) {
    const fn = (value as { toNumber?: unknown }).toNumber;
    if (typeof fn === 'function') {
      const n = fn.call(value);
      if (typeof n === 'number' && Number.isFinite(n)) return Math.trunc(n);
    }
  }
  return 0;
}

function formatIstIso(epochSec: number): string | null {
  if (epochSec <= 0) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(epochSec * 1000));
    const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '00';
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}+05:30`;
  } catch {
    return null;
  }
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rKm = 6371;
  const toRad = (d: number): number => (d * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lon2 - lon1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * rKm * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/** Validate and parse /api/live query parameters strictly. Returns 400-ready error on bad input. */
export function parseLiveQuery(
  params: URLSearchParams,
): { ok: true; query: ParsedLiveQuery } | { ok: false; error: string } {
  const summaryParam = params.get('summary');
  if (summaryParam === '1' || summaryParam === 'true') {
    return { ok: true, query: { mode: 'summary' } };
  }

  const routeParam = params.get('route');
  if (routeParam !== null && routeParam.trim() !== '') {
    const rawParts = routeParam
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (rawParts.length === 0) {
      return { ok: false, error: 'Empty route filter parameter.' };
    }
    const deduped = [...new Set(rawParts)];
    if (deduped.length > MAX_ROUTE_FILTER_IDS) {
      return { ok: false, error: `Maximum ${MAX_ROUTE_FILTER_IDS} route IDs per request.` };
    }
    for (const rid of deduped) {
      if (!ROUTE_ID_RE.test(rid)) {
        return { ok: false, error: `Invalid route ID format: ${rid}` };
      }
    }
    return { ok: true, query: { mode: 'route', routes: deduped } };
  }

  const bboxParam = params.get('bbox');
  if (bboxParam !== null && bboxParam.trim() !== '') {
    const nums = bboxParam.split(',').map((s) => Number(s.trim()));
    if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
      return { ok: false, error: 'bbox must be minLon,minLat,maxLon,maxLat (4 finite numbers).' };
    }
    const [minLon, minLat, maxLon, maxLat] = nums as [number, number, number, number];
    if (minLon >= maxLon || minLat >= maxLat) {
      return { ok: false, error: 'bbox must satisfy minLon < maxLon and minLat < maxLat.' };
    }
    if (
      minLat < CHENNAI_BOUNDS.minLat - 0.5 ||
      maxLat > CHENNAI_BOUNDS.maxLat + 0.5 ||
      minLon < CHENNAI_BOUNDS.minLon - 0.5 ||
      maxLon > CHENNAI_BOUNDS.maxLon + 0.5
    ) {
      return { ok: false, error: 'bbox coordinates are outside Greater Chennai bounds.' };
    }
    return { ok: true, query: { mode: 'bbox', bbox: [minLon, minLat, maxLon, maxLat] } };
  }

  const nearParam = params.get('near');
  if (nearParam !== null && nearParam.trim() !== '') {
    const parts = nearParam.split(',').map((s) => s.trim());
    if (parts.length < 2 || parts.length > 3) {
      return { ok: false, error: 'near must be lat,lon or lat,lon,radiusKm.' };
    }
    const lat = Number(parts[0]);
    const lon = Number(parts[1]);
    const radiusKm =
      parts[2] !== undefined && parts[2] !== '' ? Number(parts[2]) : DEFAULT_NEAR_RADIUS_KM;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radiusKm)) {
      return { ok: false, error: 'near parameters must be valid finite numbers.' };
    }
    if (
      lat < CHENNAI_BOUNDS.minLat ||
      lat > CHENNAI_BOUNDS.maxLat ||
      lon < CHENNAI_BOUNDS.minLon ||
      lon > CHENNAI_BOUNDS.maxLon
    ) {
      return { ok: false, error: 'near coordinates are outside Greater Chennai bounds.' };
    }
    if (radiusKm < 0.2 || radiusKm > 10) {
      return { ok: false, error: 'radiusKm must be between 0.2 and 10.' };
    }
    return { ok: true, query: { mode: 'near', near: { lat, lon, radiusKm } } };
  }

  return { ok: true, query: { mode: 'default' } };
}

function classifyAgeBucket(timestamp: number, refSec: number): 'live' | 'aging' | 'stale' {
  if (timestamp <= 0) return 'stale';
  const age = Math.max(0, refSec - timestamp);
  if (age < 120) return 'live';
  if (age <= 300) return 'aging';
  return 'stale';
}

/** Pure filter + cap logic over a decoded city snapshot (easy to unit-test). */
export function filterCitySnapshot(
  snapshot: CitySnapshot,
  query: ParsedLiveQuery,
  source: 'live_proxy' | 'stale_cache',
  overrideError: string | null = null,
  overrideDegraded = false,
): LiveFeedPayload {
  const refSec =
    snapshot.headerEpoch > 0
      ? Math.max(snapshot.headerEpoch, Math.floor(Date.now() / 1000))
      : Math.floor(Date.now() / 1000);

  // City-wide counts when mode=summary
  if (query.mode === 'summary') {
    let liveCount = 0;
    let agingCount = 0;
    let staleCount = 0;
    let missingSpeedCount = 0;
    let missingDirectionCount = 0;
    for (const v of snapshot.vehicles) {
      const b = classifyAgeBucket(v.timestamp, refSec);
      if (b === 'live') liveCount += 1;
      else if (b === 'aging') agingCount += 1;
      else staleCount += 1;
      if (v.speedMps === null) missingSpeedCount += 1;
      missingDirectionCount += 1;
    }
    return {
      ok: true,
      degraded: snapshot.degraded || overrideDegraded,
      error: overrideError ?? snapshot.error,
      fetchedAt: snapshot.fetchedAt,
      headerEpoch: snapshot.headerEpoch,
      headerIst: snapshot.headerIst,
      source,
      truncated: false,
      appliedFilter: { mode: 'summary' },
      summary: {
        totalInCity: snapshot.totalInCity,
        totalFiltered: 0,
        liveCount,
        agingCount,
        staleCount,
        unmatchedInCity: snapshot.unmatchedInCity,
        tripUpdatesFiltered: snapshot.totalTripUpdates,
        missingSpeedCount,
        missingDirectionCount,
      },
      vehicles: [],
    };
  }

  let matched: Array<{ v: LiveVehicle; distKm: number }> = [];
  let cap = MAX_DEFAULT_RESULTS;

  if (query.mode === 'route' && query.routes) {
    const routeSet = new Set(query.routes);
    cap = 500; // explicit route list can return all buses on those routes
    for (const v of snapshot.vehicles) {
      if (routeSet.has(v.routeId.toUpperCase())) {
        matched.push({ v, distKm: 0 });
      }
    }
  } else if (query.mode === 'bbox' && query.bbox) {
    const [minLon, minLat, maxLon, maxLat] = query.bbox;
    cap = MAX_BBOX_RESULTS;
    for (const v of snapshot.vehicles) {
      if (v.lon >= minLon && v.lon <= maxLon && v.lat >= minLat && v.lat <= maxLat) {
        matched.push({ v, distKm: 0 });
      }
    }
  } else if (query.mode === 'near' && query.near) {
    const { lat, lon, radiusKm } = query.near;
    cap = MAX_NEAR_RESULTS;
    for (const v of snapshot.vehicles) {
      const distKm = haversineKm(lat, lon, v.lat, v.lon);
      if (distKm <= radiusKm) {
        matched.push({ v, distKm });
      }
    }
  } else {
    matched = snapshot.vehicles.map((v) => ({ v, distKm: 0 }));
    cap = MAX_DEFAULT_RESULTS;
  }

  // Sort: freshest first (or closest first for ?near=)
  if (query.mode === 'near') {
    matched.sort((a, b) => a.distKm - b.distKm || b.v.timestamp - a.v.timestamp);
  } else {
    matched.sort((a, b) => b.v.timestamp - a.v.timestamp);
  }

  const truncated = matched.length > cap;
  const sliced = matched.slice(0, cap).map((item) => item.v);

  let liveCount = 0;
  let agingCount = 0;
  let staleCount = 0;
  let missingSpeedCount = 0;
  let tripUpdatesFiltered = 0;
  for (const v of sliced) {
    const b = classifyAgeBucket(v.timestamp, refSec);
    if (b === 'live') liveCount += 1;
    else if (b === 'aging') agingCount += 1;
    else staleCount += 1;
    if (v.speedMps === null) missingSpeedCount += 1;
    if (v.nextStops.length > 0) tripUpdatesFiltered += 1;
  }

  return {
    ok: true,
    degraded: snapshot.degraded || overrideDegraded,
    error: overrideError ?? snapshot.error,
    fetchedAt: snapshot.fetchedAt,
    headerEpoch: snapshot.headerEpoch,
    headerIst: snapshot.headerIst,
    source,
    truncated,
    appliedFilter: query,
    summary: {
      totalInCity: snapshot.totalInCity,
      totalFiltered: sliced.length,
      liveCount,
      agingCount,
      staleCount,
      unmatchedInCity: snapshot.unmatchedInCity,
      tripUpdatesFiltered,
      missingSpeedCount,
      missingDirectionCount: sliced.length, // GTFS-RT MTC feed omits directionId on 100%
    },
    vehicles: sliced,
  };
}

async function fetchProtobufBytes(url: string, timeoutMs: number): Promise<Uint8Array> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/x-protobuf, application/octet-stream' },
    });
    if (!response.ok) {
      throw new Error(`Upstream HTTP ${response.status}`);
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) {
      throw new Error('Upstream returned empty protobuf payload');
    }
    return new Uint8Array(buffer);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCitySnapshot(): Promise<CitySnapshot> {
  const [vpResult, tuResult] = await Promise.allSettled([
    fetchProtobufBytes(VEHICLE_POSITIONS_URL, UPSTREAM_TIMEOUT_MS),
    fetchProtobufBytes(TRIP_UPDATES_URL, UPSTREAM_TIMEOUT_MS),
  ]);

  if (vpResult.status === 'rejected') {
    const reason =
      vpResult.reason instanceof Error ? vpResult.reason.message : 'Vehicle positions unavailable';
    throw new Error(`Failed to fetch vehicle_positions.pb: ${reason}`);
  }

  const FeedMessage = getFeedMessageDecoder();
  const vpFeed = FeedMessage.decode(vpResult.value);
  const headerEpoch = toEpochSeconds(vpFeed.header?.timestamp);

  const tripUpdatesByKey = new Map<string, NextStopUpdate[]>();
  let totalTripUpdates = 0;
  let degraded = false;
  let partialError: string | null = null;

  if (tuResult.status === 'fulfilled') {
    try {
      const tuFeed = FeedMessage.decode(tuResult.value);
      for (const entity of tuFeed.entity) {
        const tu = entity.tripUpdate;
        if (!tu) continue;
        totalTripUpdates += 1;

        const key = tu.vehicle?.id || tu.trip?.tripId || entity.id;
        if (!key) continue;

        const stops: NextStopUpdate[] = [];
        for (const stu of tu.stopTimeUpdate ?? []) {
          if (!stu.stopId) continue;
          const hasArrTime = stu.arrival ? hasProtoField(stu.arrival, 'time') : false;
          const hasArrDelay = stu.arrival ? hasProtoField(stu.arrival, 'delay') : false;
          const arrEpoch = hasArrTime ? toEpochSeconds(stu.arrival?.time) : null;
          stops.push({
            stopId: stu.stopId,
            stopSequence:
              hasProtoField(stu, 'stopSequence') && typeof stu.stopSequence === 'number'
                ? stu.stopSequence
                : null,
            arrivalEpoch: arrEpoch && arrEpoch > 0 ? arrEpoch : null,
            delaySeconds:
              hasArrDelay && typeof stu.arrival?.delay === 'number' ? stu.arrival.delay : null,
          });
          if (stops.length >= 6) break;
        }
        tripUpdatesByKey.set(key, stops);
        if (tu.trip?.tripId) {
          tripUpdatesByKey.set(tu.trip.tripId, stops);
        }
      }
    } catch {
      degraded = true;
      partialError = 'trip_updates.pb decode failed; showing positions without live ETAs';
    }
  } else {
    degraded = true;
    partialError = 'trip_updates.pb timed out or failed; showing positions only';
  }

  let totalInCity = 0;
  let unmatchedInCity = 0;
  const vehicles: LiveVehicle[] = [];

  for (const entity of vpFeed.entity) {
    const veh = entity.vehicle;
    if (!veh?.position) continue;
    totalInCity += 1;

    const routeId = veh.trip?.routeId ?? '';
    if (!routeId) {
      unmatchedInCity += 1;
      continue;
    }

    const lat = veh.position.latitude;
    const lon = veh.position.longitude;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (
      lat < CHENNAI_BOUNDS.minLat ||
      lat > CHENNAI_BOUNDS.maxLat ||
      lon < CHENNAI_BOUNDS.minLon ||
      lon > CHENNAI_BOUNDS.maxLon
    ) {
      continue;
    }

    const timestamp = toEpochSeconds(veh.timestamp);
    const vehicleId = veh.vehicle?.id || entity.id;
    const tripId = veh.trip?.tripId ?? '';
    const isStaticTrip = tripId !== '' && !tripId.startsWith('new-');

    const hasSpeed = hasProtoField(veh.position, 'speed');
    const speedRaw = veh.position.speed;
    const speedMps =
      hasSpeed && typeof speedRaw === 'number' && Number.isFinite(speedRaw) && speedRaw >= 0
        ? speedRaw
        : null;

    const hasBearing = hasProtoField(veh.position, 'bearing');
    const bearingRaw = veh.position.bearing;
    const bearing =
      hasBearing && typeof bearingRaw === 'number' && Number.isFinite(bearingRaw)
        ? ((bearingRaw % 360) + 360) % 360
        : null;

    const nextStops =
      tripUpdatesByKey.get(vehicleId) ?? (tripId ? tripUpdatesByKey.get(tripId) : undefined) ?? [];

    vehicles.push({
      vehicleId,
      vehicleLabel: veh.vehicle?.label || vehicleId,
      routeId,
      tripId,
      isStaticTrip,
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      bearing: bearing !== null ? Number(bearing.toFixed(1)) : null,
      speedMps,
      timestamp,
      stopId: veh.stopId || null,
      currentStopSequence:
        hasProtoField(veh, 'currentStopSequence') && typeof veh.currentStopSequence === 'number'
          ? veh.currentStopSequence
          : null,
      nextStops,
    });
  }

  return {
    ok: true,
    degraded,
    error: partialError,
    fetchedAt: Date.now(),
    headerEpoch,
    headerIst: formatIstIso(headerEpoch),
    totalInCity,
    unmatchedInCity,
    totalTripUpdates,
    vehicles,
  };
}

function buildUnavailablePayload(query: ParsedLiveQuery, errorMessage: string): LiveFeedPayload {
  return {
    ok: false,
    degraded: true,
    error: errorMessage,
    fetchedAt: Date.now(),
    headerEpoch: 0,
    headerIst: null,
    source: 'unavailable',
    truncated: false,
    appliedFilter: query,
    summary: {
      totalInCity: 0,
      totalFiltered: 0,
      liveCount: 0,
      agingCount: 0,
      staleCount: 0,
      unmatchedInCity: 0,
      tripUpdatesFiltered: 0,
      missingSpeedCount: 0,
      missingDirectionCount: 0,
    },
    vehicles: [],
  };
}

/** Return cached & query-filtered citywide GTFS-RT data (5s AbortController timeout). */
export async function getFilteredLiveFeed(query: ParsedLiveQuery): Promise<LiveFeedPayload> {
  const now = Date.now();
  if (cachedSnapshot && now - cachedSnapshot.fetchedAt < FRESH_CACHE_TTL_MS) {
    return filterCitySnapshot(cachedSnapshot, query, 'live_proxy');
  }

  if (!inFlightPromise) {
    inFlightPromise = fetchCitySnapshot()
      .then((snap) => {
        cachedSnapshot = snap;
        return snap;
      })
      .finally(() => {
        inFlightPromise = null;
      });
  }

  try {
    const snapshot = await inFlightPromise;
    return filterCitySnapshot(snapshot, query, 'live_proxy');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Upstream live feed unavailable';
    if (cachedSnapshot) {
      return filterCitySnapshot(
        cachedSnapshot,
        query,
        'stale_cache',
        `Serving last cached snapshot (${msg})`,
        true,
      );
    }
    return buildUnavailablePayload(query, msg);
  }
}
