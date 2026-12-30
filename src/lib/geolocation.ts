import { formatEtaLabel } from './eta';
import { classifyFreshness } from './freshness';
import { haversineMeters, type LonLat } from './geo';
import type { FreshnessStatus, LiveVehicle, StopIndexEntry } from '../types/transit';

export type GeoErrorKind = 'unsupported' | 'denied' | 'timeout' | 'unavailable';

export interface UserGpsFix extends LonLat {
  accuracyM: number | null;
}

export type GeoResult = { ok: true; fix: UserGpsFix } | { ok: false; error: GeoErrorKind };

export const GEO_ERROR_MESSAGE_KEY: Record<
  GeoErrorKind,
  'geoUnsupported' | 'geoDenied' | 'geoTimeout' | 'geoError'
> = {
  unsupported: 'geoUnsupported',
  denied: 'geoDenied',
  timeout: 'geoTimeout',
  unavailable: 'geoError',
};

/**
 * Shared high-accuracy browser geolocation request.
 * Only called on explicit user gesture — never runs on app startup.
 */
export function requestUserLocation(timeoutMs = 10_000): Promise<GeoResult> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      resolve({ ok: false, error: 'unsupported' });
      return;
    }

    let settled = false;
    const finish = (res: GeoResult): void => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const rawAcc = pos.coords.accuracy;
        finish({
          ok: true,
          fix: {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracyM: Number.isFinite(rawAcc) && rawAcc > 0 ? Math.round(rawAcc) : null,
          },
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          finish({ ok: false, error: 'denied' });
        } else if (err.code === err.TIMEOUT) {
          finish({ ok: false, error: 'timeout' });
        } else {
          finish({ ok: false, error: 'unavailable' });
        }
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 15_000 },
    );
  });
}

/**
 * Build a true-scale GeoJSON polygon representing GPS accuracy radius in metres.
 * Clamped to [10 m, 2500 m] so coarse cell-tower fixes don't obscure the entire city.
 */
export function createAccuracyCircleGeoJson(
  lon: number,
  lat: number,
  accuracyM: number | null,
  steps = 64,
): GeoJSON.FeatureCollection {
  if (accuracyM === null || !Number.isFinite(accuracyM) || accuracyM <= 0) {
    return { type: 'FeatureCollection', features: [] };
  }
  const radiusM = Math.min(2500, Math.max(10, accuracyM));
  const latRad = (lat * Math.PI) / 180;
  const metersPerDegLat = 111_320;
  const metersPerDegLon = Math.max(1, 111_320 * Math.cos(latRad));

  const ring: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    const dLon = (Math.cos(theta) * radiusM) / metersPerDegLon;
    const dLat = (Math.sin(theta) * radiusM) / metersPerDegLat;
    ring.push([lon + dLon, lat + dLat]);
  }

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { radiusM },
        geometry: { type: 'Polygon', coordinates: [ring] },
      },
    ],
  };
}

export interface ApproachingBusSummary {
  vehicle: LiveVehicle;
  routeId: string;
  etaMin: number | null;
  etaLabel: string;
  isArriving: boolean;
  /** Vehicle GPS freshness based strictly on timestamp (<120s LIVE, 120-300s AGING, >300s STALE). */
  freshness: FreshnessStatus;
  /** Whether the countdown comes from a live GTFS-RT trip_update arrival epoch vs schedule. */
  etaSource: 'LIVE_TU' | 'SCHED';
  arrivalEpoch: number;
}

export interface NearestStopSnapshot {
  stop: StopIndexEntry;
  distM: number;
  nextBus: ApproachingBusSummary | null;
}

/** Find the soonest live GTFS-RT bus arriving at a given MTC stop_id. */
export function findApproachingBusesForStop(
  stopId: string,
  vehicles: LiveVehicle[],
  nowSec: number,
  limit = 6,
): ApproachingBusSummary[] {
  const hits: ApproachingBusSummary[] = [];

  for (const v of vehicles) {
    const stu = v.nextStops.find(
      (s) => s.stopId === stopId && s.arrivalEpoch !== null && s.arrivalEpoch >= nowSec - 90,
    );
    if (!stu || stu.arrivalEpoch === null) continue;
    const freshness = classifyFreshness(v.timestamp, nowSec);
    const eta = formatEtaLabel(stu.arrivalEpoch - nowSec);
    hits.push({
      vehicle: v,
      routeId: v.routeId,
      etaMin: eta.etaMin,
      etaLabel: eta.label,
      isArriving: eta.isArriving,
      freshness,
      etaSource: 'LIVE_TU',
      arrivalEpoch: stu.arrivalEpoch,
    });
  }

  return hits.sort((a, b) => a.arrivalEpoch - b.arrivalEpoch).slice(0, limit);
}

/** Locate the nearest MTC stop and its soonest live approaching bus (honest null when absent). */
export function findNearestStopAndNextBus(
  userLoc: LonLat,
  stops: StopIndexEntry[],
  vehicles: LiveVehicle[],
  nowSec: number,
): NearestStopSnapshot | null {
  if (stops.length === 0) return null;

  let closest: StopIndexEntry | null = null;
  let closestDist = Number.POSITIVE_INFINITY;
  for (const s of stops) {
    const d = haversineMeters(userLoc, { lat: s.lat, lon: s.lon });
    if (d < closestDist) {
      closestDist = d;
      closest = s;
    }
  }
  if (!closest) return null;

  const approaching = findApproachingBusesForStop(closest.stopId, vehicles, nowSec, 1);
  return {
    stop: closest,
    distM: Math.round(closestDist),
    nextBus: approaching[0] ?? null,
  };
}
