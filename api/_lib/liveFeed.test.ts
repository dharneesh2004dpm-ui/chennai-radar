import { describe, expect, it } from 'vitest';
import { filterCitySnapshot, parseLiveQuery, type LiveVehicle } from './liveFeed.js';

describe('/api/live query validation (@BackendSecurity)', () => {
  it('parses valid ?route=, ?bbox=, ?near=, and ?summary=1 queries', () => {
    const r = parseLiveQuery(new URLSearchParams('route=d70,5e,D70'));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.query).toEqual({ mode: 'route', routes: ['D70', '5E'] });

    const b = parseLiveQuery(new URLSearchParams('bbox=80.18,12.96,80.25,13.06'));
    expect(b.ok).toBe(true);
    if (b.ok) expect(b.query.mode).toBe('bbox');

    const n = parseLiveQuery(new URLSearchParams('near=13.009,80.213,1.5'));
    expect(n.ok).toBe(true);
    if (n.ok) {
      expect(n.query).toEqual({ mode: 'near', near: { lat: 13.009, lon: 80.213, radiusKm: 1.5 } });
    }

    const s = parseLiveQuery(new URLSearchParams('summary=1'));
    expect(s.ok).toBe(true);
    if (s.ok) expect(s.query.mode).toBe('summary');
  });

  it('rejects malicious or out-of-bounds query params with clear errors', () => {
    expect(parseLiveQuery(new URLSearchParams('route=../etc/passwd')).ok).toBe(false);
    expect(
      parseLiveQuery(new URLSearchParams('route=1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16')).ok,
    ).toBe(false);
    expect(parseLiveQuery(new URLSearchParams('bbox=80.25,13.0,80.18,13.05')).ok).toBe(false);
    expect(parseLiveQuery(new URLSearchParams('bbox=0,0,10,10')).ok).toBe(false);
    expect(parseLiveQuery(new URLSearchParams('near=13.009,80.213,99')).ok).toBe(false);
    expect(parseLiveQuery(new URLSearchParams('near=51.5,-0.1,2')).ok).toBe(false);
  });
});

describe('filterCitySnapshot filtering & caps', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const sampleVehicles: LiveVehicle[] = [
    {
      vehicleId: 'A',
      vehicleLabel: 'A',
      routeId: 'D70',
      tripId: 'T1',
      isStaticTrip: true,
      lat: 13.009,
      lon: 80.213,
      bearing: 90,
      speedMps: null,
      timestamp: nowSec - 30,
      stopId: 'SM1461',
      currentStopSequence: 1,
      nextStops: [],
    },
    {
      vehicleId: 'B',
      vehicleLabel: 'B',
      routeId: '5E',
      tripId: 'T2',
      isStaticTrip: true,
      lat: 13.05,
      lon: 80.25,
      bearing: 180,
      speedMps: null,
      timestamp: nowSec - 200,
      stopId: null,
      currentStopSequence: null,
      nextStops: [],
    },
  ];
  const snap = {
    ok: true as const,
    degraded: false,
    error: null,
    fetchedAt: Date.now(),
    headerEpoch: nowSec,
    headerIst: null,
    totalInCity: 2600,
    unmatchedInCity: 500,
    totalTripUpdates: 2000,
    vehicles: sampleVehicles,
  };

  it('filters by route, bbox, and near distance accurately', () => {
    const byRoute = filterCitySnapshot(snap, { mode: 'route', routes: ['D70'] }, 'live_proxy');
    expect(byRoute.vehicles.map((v) => v.vehicleId)).toEqual(['A']);

    const byNear = filterCitySnapshot(
      snap,
      { mode: 'near', near: { lat: 13.009, lon: 80.213, radiusKm: 1.5 } },
      'live_proxy',
    );
    expect(byNear.vehicles.map((v) => v.vehicleId)).toEqual(['A']);

    const byBbox = filterCitySnapshot(
      snap,
      { mode: 'bbox', bbox: [80.24, 13.04, 80.26, 13.06] },
      'live_proxy',
    );
    expect(byBbox.vehicles.map((v) => v.vehicleId)).toEqual(['B']);

    const summary = filterCitySnapshot(snap, { mode: 'summary' }, 'live_proxy');
    expect(summary.vehicles).toEqual([]);
    expect(summary.summary.totalInCity).toBe(2600);
    expect(summary.summary.liveCount).toBe(1);
    expect(summary.summary.agingCount).toBe(1);
  });
});
