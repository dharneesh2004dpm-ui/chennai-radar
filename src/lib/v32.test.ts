import { describe, expect, it } from 'vitest';
import { getNextTheme, resolveInitialTheme } from '../contexts/theme';
import { getIstMidnightEpoch } from './eta';
import { classifyFreshness, formatAge, summarizeVehicleFreshness } from './freshness';
import {
  findCorridorAlternativeRoutes,
  findNextScheduledDeparture,
  rankJourneysWithLiveCounts,
  type JourneyOptionV3,
  type RouteLiveCounts,
} from './plannerV3';
import type { RouteChunkV3, RouteGraphData, RouteIndexEntry } from '../types/transit';

describe('V3.2 freshness single source of truth (@RealtimeQA)', () => {
  it('classifies 3m 42s (222s) strictly as AGING, never LIVE', () => {
    const now = 1_700_000_000;
    const age222 = now - 222;
    expect(formatAge(222)).toBe('3m 42s ago');
    expect(classifyFreshness(age222, now)).toBe('AGING');
    expect(classifyFreshness(now - 119, now)).toBe('LIVE');
    expect(classifyFreshness(now - 120, now)).toBe('AGING');
    expect(classifyFreshness(now - 300, now)).toBe('AGING');
    expect(classifyFreshness(now - 301, now)).toBe('STALE');

    const summary = summarizeVehicleFreshness([{ timestamp: age222 }], now);
    expect(summary).toEqual({ total: 1, live: 0, aging: 1, stale: 0, unknown: 0 });
  });
});

describe('V3.2 live-aware journey ranking & smart empty states (@RoutingEngineer)', () => {
  it('ranks D70 with live buses above D70X with 0 live buses inside the same tier', () => {
    const makeOpt = (routeId: string, durationMin: number): JourneyOptionV3 => ({
      id: routeId,
      kind: 'DIRECT_BUS',
      transfers: 0,
      totalWalkM: 120,
      totalDurationMin: durationMin,
      summaryTitle: `Bus ${routeId}`,
      legs: [],
      routeIdsToHighlight: [routeId],
    });

    const liveCounts = new Map<string, RouteLiveCounts>([
      ['D70', { live: 3, aging: 1, stale: 0, active: 4 }],
      ['D70X', { live: 0, aging: 0, stale: 1, active: 0 }],
    ]);

    const ranked = rankJourneysWithLiveCounts(
      [makeOpt('D70X', 32), makeOpt('D70', 38)],
      liveCounts,
    );
    expect(ranked.map((o) => o.routeIdsToHighlight[0])).toEqual(['D70', 'D70X']);
  });

  it('finds next scheduled departure in Asia/Kolkata and handles empty day', () => {
    const midnight = getIstMidnightEpoch('20261230');
    const chunk: RouteChunkV3 = {
      id: 'D70X',
      short: 'D70X',
      long: 'Vadapalani - Velachery',
      has_large_gap: false,
      shapes: {},
      gaps: {},
      directions: {
        '0': {
          canonical_shape_id: 's1',
          origin: 'Vadapalani',
          destination: 'Velachery',
          stops: [],
          trip_count: 2,
          templates: [],
          trips: [
            ['t1', 0, 0, 10 * 3600, 0], // 10:00 IST
            ['t2', 0, 0, 21 * 3600 + 30 * 60, 0], // 21:30 IST
          ],
        },
      },
    };
    const at2100 = midnight + 21 * 3600;
    const next = findNextScheduledDeparture(chunk, at2100);
    expect(next?.istClock).toBe('21:30');
    expect(next?.minutesAway).toBe(30);
    expect(next?.destination).toBe('Velachery');

    expect(findNextScheduledDeparture(chunk, midnight + 22 * 3600)).toBeNull();
  });

  it('finds real corridor alternatives sharing >= 2 GTFS stops', () => {
    const graph: RouteGraphData = {
      version: 3,
      patterns: {
        'D70X|0': { s: ['A', 'B', 'C', 'D'], d: [0, 60, 120, 180], o: 'Vada', t: 'Vel' },
        'D70|0': { s: ['A', 'B', 'C', 'E'], d: [0, 60, 120, 200], o: 'Vada', t: 'Vel' },
        '99|0': { s: ['X', 'Y', 'A'], d: [0, 60, 120], o: 'X', t: 'A' },
      },
    };
    const routesById = new Map<string, RouteIndexEntry>([
      [
        'D70',
        {
          id: 'D70',
          short: 'D70',
          long: '',
          dirCount: 2,
          tripCount: 10,
          hasLargeGap: false,
          origin: 'Vada',
          destination: 'Vel',
        },
      ],
      [
        '99',
        {
          id: '99',
          short: '99',
          long: '',
          dirCount: 2,
          tripCount: 5,
          hasLargeGap: false,
          origin: 'X',
          destination: 'A',
        },
      ],
    ]);
    const alts = findCorridorAlternativeRoutes('D70X', graph, routesById);
    expect(alts.map((a) => a.routeId)).toEqual(['D70']);
    expect(alts[0]?.sharedStops).toBe(3);
  });
});

describe('V3.2 Day/Night theme helpers (@DesignSystems)', () => {
  it('respects saved theme, falls back to prefers-color-scheme, and toggles cleanly', () => {
    expect(resolveInitialTheme('light', false)).toBe('light');
    expect(resolveInitialTheme('dark', true)).toBe('dark');
    expect(resolveInitialTheme(null, true)).toBe('light');
    expect(resolveInitialTheme(null, false)).toBe('dark');
    expect(getNextTheme('dark')).toBe('light');
    expect(getNextTheme('light')).toBe('dark');
  });
});
