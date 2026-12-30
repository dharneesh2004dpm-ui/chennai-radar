import { describe, expect, it } from 'vitest';
import type { LiveVehicle, ScheduleIndex } from '../types/transit';
import {
  computeConfidence,
  estimateWalkMinutes,
  evaluateCatchStatus,
  formatEtaLabel,
  getIstMidnightEpoch,
  getNextThreeStops,
  resolveEtaPriority,
} from './eta';

describe('Metro feeder Can Catch / Will Miss logic', () => {
  it('returns CAN_CATCH when Bus ETA=10, Walk=6, Buffer=2', () => {
    const res = evaluateCatchStatus(10, 6, 2);
    expect(res.status).toBe('CAN_CATCH');
    expect(res.requiredMin).toBe(8);
    expect(res.marginMin).toBe(2);
  });

  it('returns CAN_CATCH at exact boundary (8 vs 6+2)', () => {
    const res = evaluateCatchStatus(8, 6, 2);
    expect(res.status).toBe('CAN_CATCH');
    expect(res.marginMin).toBe(0);
  });

  it('returns WILL_MISS when Bus ETA=7, Walk=6, Buffer=2', () => {
    const res = evaluateCatchStatus(7, 6, 2);
    expect(res.status).toBe('WILL_MISS');
    expect(res.requiredMin).toBe(8);
    expect(res.marginMin).toBe(-1);
  });

  it('returns NO_DATA when ETA is unavailable', () => {
    const res = evaluateCatchStatus(null, 6, 2);
    expect(res.status).toBe('NO_DATA');
    expect(res.marginMin).toBeNull();
  });

  it('approximates walking time conservatively at ~75 m/min', () => {
    expect(estimateWalkMinutes(0)).toBe(0);
    expect(estimateWalkMinutes(7)).toBe(1);
    expect(estimateWalkMinutes(198.3)).toBe(3);
    expect(estimateWalkMinutes(417.7)).toBe(6);
  });
});

describe('ETA priority, clamping, and after-midnight IST handling', () => {
  // 2026-12-30 19:00:00 IST
  const nowSec = getIstMidnightEpoch('20261230') + 19 * 3600;

  it('clamps negative / past ETAs (-1.0 min) to Arriving / At stop', () => {
    const res = formatEtaLabel(-60);
    expect(res.isArriving).toBe(true);
    expect(res.etaMin).toBe(0);
    expect(res.label).toBe('Arriving / At stop');
  });

  it('prioritizes live trip_updates over schedule fallback', () => {
    const liveEpoch = nowSec + 300; // 5 min
    const schedSecs = 19 * 3600 + 600; // 10 min
    const res = resolveEtaPriority(liveEpoch, schedSecs, '20261230', nowSec);
    expect(res.source).toBe('LIVE_TRIP_UPDATE');
    expect(res.etaMin).toBe(5);
  });

  it('falls back to static schedule when live arrival is missing', () => {
    const schedSecs = 19 * 3600 + 540; // 9 min
    const res = resolveEtaPriority(null, schedSecs, '20261230', nowSec);
    expect(res.source).toBe('SCHEDULE');
    expect(res.etaMin).toBe(9);
  });

  it('returns UNAVAILABLE when neither live nor schedule exists', () => {
    const res = resolveEtaPriority(null, null, '20261230', nowSec);
    expect(res.source).toBe('UNAVAILABLE');
    expect(res.etaMin).toBeNull();
    expect(res.label).toBe('Data unavailable');
  });

  it('handles after-midnight GTFS seconds (>= 86400) in Asia/Kolkata', () => {
    const afterMidNow = getIstMidnightEpoch('20261230') + 23 * 3600 + 55 * 60; // 23:55 IST
    const res = resolveEtaPriority(null, 86400 + 20 * 60, '20261230', afterMidNow); // 24:20:00
    expect(res.source).toBe('SCHEDULE');
    expect(res.etaMin).toBe(25);
  });

  it('builds next 3 upcoming stops keeping -1m clamped and backfilling from schedule', () => {
    const veh: LiveVehicle = {
      vehicleId: 'J1',
      vehicleLabel: 'J1',
      routeId: 'D70',
      tripId: 'T1',
      isStaticTrip: true,
      lat: 13.009,
      lon: 80.213,
      bearing: 0,
      speedMps: null,
      timestamp: nowSec - 30,
      stopId: 'S1',
      currentStopSequence: 0,
      nextStops: [
        { stopId: 'S0', stopSequence: 0, arrivalEpoch: nowSec - 180, delaySeconds: 0 }, // too old
        { stopId: 'S1', stopSequence: 1, arrivalEpoch: nowSec - 60, delaySeconds: -60 }, // clamp!
        { stopId: 'S2', stopSequence: 2, arrivalEpoch: nowSec + 240, delaySeconds: 120 },
      ],
    };

    const schedIdx: ScheduleIndex = {
      tripToMeta: new Map([
        [
          'T1',
          {
            routeId: 'D70',
            directionId: 0,
            shapeId: 'shp_658',
            serviceId: 'Regular',
            origin: 'Ambattur',
            destination: 'Velachery',
            afterMid: false,
            stops: [
              ['S1', 19 * 3600],
              ['S2', 19 * 3600 + 240],
              ['S3', 19 * 3600 + 600],
            ],
          },
        ],
      ]),
      stopNames: new Map([
        ['S1', 'Guindy B.T.'],
        ['S2', 'Velachery Check Post'],
        ['S3', 'Velachery'],
      ]),
      calendar: new Map(),
      departuresByStop: new Map(),
    };

    const next3 = getNextThreeStops(veh, schedIdx, nowSec);
    expect(next3).toHaveLength(3);
    expect(next3[0]?.stopId).toBe('S1');
    expect(next3[0]?.etaLabel).toBe('Arriving / At stop');
    expect(next3[0]?.source).toBe('LIVE_TRIP_UPDATE');
    expect(next3[1]?.stopId).toBe('S2');
    expect(next3[1]?.etaLabel).toBe('4 min');
    expect(next3[2]?.stopId).toBe('S3');
    expect(next3[2]?.source).toBe('SCHEDULE');
  });
});

describe('confidence scoring', () => {
  it('assigns HIGH only for recent live GPS + trip update + static trip', () => {
    expect(
      computeConfidence({ freshness: 'LIVE', hasTripUpdate: true, isStaticTrip: true }).level,
    ).toBe('HIGH');
  });

  it('assigns MEDIUM for live GPS without trip update or aging GPS with trip update', () => {
    expect(
      computeConfidence({ freshness: 'LIVE', hasTripUpdate: false, isStaticTrip: true }).level,
    ).toBe('MEDIUM');
    expect(
      computeConfidence({ freshness: 'AGING', hasTripUpdate: true, isStaticTrip: true }).level,
    ).toBe('MEDIUM');
  });

  it('assigns LOW for schedule-only or stale data', () => {
    expect(
      computeConfidence({
        freshness: 'UNKNOWN',
        hasTripUpdate: false,
        isStaticTrip: true,
        scheduleOnly: true,
      }).level,
    ).toBe('LOW');
    expect(
      computeConfidence({ freshness: 'STALE', hasTripUpdate: true, isStaticTrip: true }).level,
    ).toBe('LOW');
  });
});
