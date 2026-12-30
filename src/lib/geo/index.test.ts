import { describe, expect, it } from 'vitest';
import { classifyFreshness, formatAge } from '../freshness';
import {
  bearingDegrees,
  buildPolylineIndex,
  haversineMeters,
  interpolateAlongRoute,
  interpolateAngle,
  projectPointOntoPolyline,
  shortestAngleDelta,
} from './index';

describe('geo helpers', () => {
  it('computes realistic Guindy Metro -> Guindy Railway Station distance (~146 m)', () => {
    const metro = { lat: 13.00927, lon: 80.21308 };
    const busStop = { lat: 13.00796, lon: 80.21309 };
    const dist = haversineMeters(metro, busStop);
    expect(dist).toBeGreaterThan(140);
    expect(dist).toBeLessThan(152);
  });

  it('computes cardinal bearings accurately', () => {
    expect(bearingDegrees({ lat: 13.0, lon: 80.2 }, { lat: 13.01, lon: 80.2 })).toBeCloseTo(0, 1);
    expect(bearingDegrees({ lat: 13.0, lon: 80.2 }, { lat: 13.0, lon: 80.21 })).toBeCloseTo(90, 0);
    expect(bearingDegrees({ lat: 13.01, lon: 80.2 }, { lat: 13.0, lon: 80.2 })).toBeCloseTo(180, 1);
    expect(bearingDegrees({ lat: 13.0, lon: 80.21 }, { lat: 13.0, lon: 80.2 })).toBeCloseTo(270, 0);
  });

  it('rotates heading along shortest arc across 359 -> 1 degrees', () => {
    expect(shortestAngleDelta(350, 10)).toBeCloseTo(20, 5);
    expect(shortestAngleDelta(10, 350)).toBeCloseTo(-20, 5);
    expect(interpolateAngle(350, 10, 0.5)).toBeCloseTo(0, 5);
  });

  it('projects points onto a polyline and interpolates along route geometry', () => {
    const line: Array<[number, number]> = [
      [80.21, 13.0],
      [80.21, 13.01],
      [80.22, 13.01],
    ];
    const index = buildPolylineIndex(line);
    const proj = projectPointOntoPolyline({ lon: 80.2101, lat: 13.005 }, index);
    expect(proj.offsetM).toBeLessThan(15);
    expect(proj.distanceAlongM).toBeGreaterThan(500);

    const mid = interpolateAlongRoute(
      { lon: 80.21, lat: 13.002 },
      { lon: 80.218, lat: 13.01 },
      0.5,
      index,
    );
    expect(mid.usedPolyline).toBe(true);
    expect(mid.coord[1]).toBeGreaterThan(13.008);
  });

  it('falls back to straight GPS lerp when bus is off-route', () => {
    const line: Array<[number, number]> = [
      [80.21, 13.0],
      [80.21, 13.01],
    ];
    const index = buildPolylineIndex(line);
    const res = interpolateAlongRoute(
      { lon: 80.23, lat: 13.0 },
      { lon: 80.23, lat: 13.005 },
      0.5,
      index,
    );
    expect(res.usedPolyline).toBe(false);
    expect(res.coord[0]).toBeCloseTo(80.23, 5);
    expect(res.coord[1]).toBeCloseTo(13.0025, 5);
  });
});

describe('freshness classification', () => {
  it('distinguishes LIVE (<120s), AGING (120-300s), STALE (>300s), UNKNOWN', () => {
    const now = 1_798_637_300;
    expect(classifyFreshness(now - 30, now)).toBe('LIVE');
    expect(classifyFreshness(now - 119, now)).toBe('LIVE');
    expect(classifyFreshness(now - 120, now)).toBe('AGING');
    expect(classifyFreshness(now - 300, now)).toBe('AGING');
    expect(classifyFreshness(now - 301, now)).toBe('STALE');
    expect(classifyFreshness(0, now)).toBe('UNKNOWN');
    expect(classifyFreshness(null, now)).toBe('UNKNOWN');
  });

  it('formats elapsed report ages clearly', () => {
    expect(formatAge(42)).toBe('42s ago');
    expect(formatAge(125)).toBe('2m 5s ago');
    expect(formatAge(null)).toBe('Unknown');
  });
});
