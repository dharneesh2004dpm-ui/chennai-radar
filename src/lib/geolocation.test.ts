import { describe, expect, it } from 'vitest';
import {
  createAccuracyCircleGeoJson,
  findApproachingBusesForStop,
  findNearestStopAndNextBus,
  GEO_ERROR_MESSAGE_KEY,
} from './geolocation';
import type { LiveVehicle, StopIndexEntry } from '../types/transit';

const MOCK_STOPS: StopIndexEntry[] = [
  {
    stopId: 'S001',
    name: 'Velachery Vijayanagar',
    lat: 12.9788,
    lon: 80.2206,
    routes: ['D70', '515P'],
  },
  {
    stopId: 'S002',
    name: 'Guindy Railway Station',
    lat: 13.0092,
    lon: 80.2131,
    routes: ['S97', 'D70'],
  },
];

function makeVehicle(
  id: string,
  routeId: string,
  timestamp: number,
  stopId: string,
  arrivalEpoch: number,
): LiveVehicle {
  return {
    vehicleId: id,
    vehicleLabel: id,
    routeId,
    tripId: `T_${id}`,
    isStaticTrip: true,
    lat: 12.98,
    lon: 80.22,
    bearing: 90,
    speedMps: null,
    timestamp,
    stopId,
    currentStopSequence: 1,
    nextStops: [{ stopId, stopSequence: 2, arrivalEpoch, delaySeconds: 0 }],
  };
}

describe('geolocation helpers', () => {
  it('maps permission denied, timeout, and unsupported errors to friendly i18n keys', () => {
    expect(GEO_ERROR_MESSAGE_KEY.denied).toBe('geoDenied');
    expect(GEO_ERROR_MESSAGE_KEY.timeout).toBe('geoTimeout');
    expect(GEO_ERROR_MESSAGE_KEY.unsupported).toBe('geoUnsupported');
    expect(GEO_ERROR_MESSAGE_KEY.unavailable).toBe('geoError');
  });

  it('builds a valid closed GeoJSON accuracy halo clamped to [10m, 2500m]', () => {
    expect(createAccuracyCircleGeoJson(80.22, 12.98, null).features).toHaveLength(0);

    const huge = createAccuracyCircleGeoJson(80.22, 12.98, 25_000, 32);
    expect(huge.features).toHaveLength(1);
    const feat = huge.features[0]!;
    expect(feat.properties?.radiusM).toBe(2500);
    expect(feat.geometry.type).toBe('Polygon');
    if (feat.geometry.type === 'Polygon') {
      const ring = feat.geometry.coordinates[0]!;
      expect(ring.length).toBe(33);
      expect(ring[0]).toEqual(ring[ring.length - 1]);
    }
  });

  it('sorts approaching buses chronologically and keeps GPS freshness separate from etaSource', () => {
    const now = 1_700_000_000;
    const vehicles = [
      makeVehicle('V_LATE', '515P', now - 400, 'S001', now + 1320),
      makeVehicle('V_AGING', 'S97', now - 222, 'S001', now + 600), // 3m 42s ago -> AGING, never LIVE!
      makeVehicle('V_SOON', 'D70', now - 30, 'S001', now + 300),
    ];

    const list = findApproachingBusesForStop('S001', vehicles, now);
    expect(list).toHaveLength(3);
    expect(list[0]?.routeId).toBe('D70');
    expect(list[0]?.freshness).toBe('LIVE');
    expect(list[0]?.etaSource).toBe('LIVE_TU');
    expect(list[0]?.etaMin).toBe(5);

    expect(list[1]?.routeId).toBe('S97');
    expect(list[1]?.freshness).toBe('AGING');
    expect(list[1]?.etaSource).toBe('LIVE_TU');

    expect(list[2]?.routeId).toBe('515P');
    expect(list[2]?.freshness).toBe('STALE');
    expect(list[2]?.etaMin).toBe(22);
  });

  it('finds nearest stop and next bus honestly (returns null when no ETA exists)', () => {
    const now = 1_700_000_000;
    const nearVelachery = findNearestStopAndNextBus(
      { lat: 12.9789, lon: 80.2207 },
      MOCK_STOPS,
      [makeVehicle('V1', 'D70', now - 20, 'S001', now + 300)],
      now,
    );
    expect(nearVelachery?.stop.stopId).toBe('S001');
    expect(nearVelachery?.nextBus?.routeId).toBe('D70');

    const empty = findNearestStopAndNextBus({ lat: 13.009, lon: 80.213 }, MOCK_STOPS, [], now);
    expect(empty?.stop.stopId).toBe('S002');
    expect(empty?.nextBus).toBeNull();
  });
});
