import { describe, expect, it } from 'vitest';
import type { MetroStationV3, RouteIndexEntry, StopIndexEntry } from '../types/transit';
import { runGlobalSearchV3 } from './globalSearchV3';
import { translate } from './i18n';

const STOPS: StopIndexEntry[] = [
  { stopId: 'S03044', name: 'Guindy Metro Station', lat: 13.00931, lon: 80.21303, routes: ['S97'] },
  { stopId: 'SM8651', name: 'Velachery', lat: 12.9792, lon: 80.2206, routes: ['D70', 'S97'] },
  { stopId: 'S01030', name: 'Thyagaraya Nagar', lat: 13.0418, lon: 80.2337, routes: ['3', '51A'] },
];

const ROUTES: RouteIndexEntry[] = [
  {
    id: 'D70',
    short: 'D70',
    long: 'Ambattur Industrial Estate To Velachery',
    dirCount: 2,
    tripCount: 340,
    hasLargeGap: true,
    origin: 'Ambattur Industrial Estate',
    destination: 'Velachery',
  },
];

const METRO: MetroStationV3[] = [
  {
    stop_id: 'guindy',
    name: 'Guindy',
    name_ta: 'கிண்டி',
    lat: 13.00927,
    lon: 80.21308,
    lines: ['blue'],
    feeders: [['S03044', 7]],
  },
  {
    stop_id: 'alandur',
    name: 'Alandur',
    name_ta: 'ஆலந்தூர்',
    lat: 13.00426,
    lon: 80.20145,
    lines: ['blue', 'green'],
    feeders: [],
  },
];

describe('i18n English / Tamil V3 dictionary', () => {
  it('returns proper Unicode Tamil strings for Home, navigation, and status badges', () => {
    expect(translate('ta', 'navRadar')).toBe('ரேடார்');
    expect(translate('ta', 'canCatch')).toBe('பிடிக்கலாம்');
    expect(translate('ta', 'willMiss')).toBe('தவறவிடும்');
    expect(translate('ta', 'statusLive')).toBe('நேரலை');
    expect(translate('ta', 'homeGoTitle')).toBe('எங்கே செல்ல வேண்டும்?');
    expect(translate('ta', 'directionSingle')).toBe('ஒருவழி');
  });

  it('keeps brand & English fallback intact', () => {
    expect(translate('en', 'navRadar')).toBe('Radar');
    expect(translate('ta', 'appName')).toBe('ChennaiRadar');
  });
});

describe('Global Search V3 (English + Tamil + transliteration)', () => {
  it('matches routes, English stops, Tamil names, and transliterations', () => {
    const byRoute = runGlobalSearchV3('D70', {
      routes: ROUTES,
      stops: STOPS,
      metroStations: METRO,
      vehicles: [],
    });
    expect(byRoute.some((i) => i.category === 'route' && i.routeId === 'D70')).toBe(true);

    const byTamil = runGlobalSearchV3('கிண்டி', {
      routes: ROUTES,
      stops: STOPS,
      metroStations: METRO,
      vehicles: [],
    });
    expect(
      byTamil.some((i) => i.category === 'metro' && i.metroStation?.stop_id === 'guindy'),
    ).toBe(true);

    const byTranslit = runGlobalSearchV3('kindi', {
      routes: ROUTES,
      stops: STOPS,
      metroStations: METRO,
      vehicles: [],
    });
    expect(
      byTranslit.some((i) => i.category === 'metro' && i.metroStation?.stop_id === 'guindy'),
    ).toBe(true);

    const byVelacheri = runGlobalSearchV3('velacheri', {
      routes: ROUTES,
      stops: STOPS,
      metroStations: METRO,
      vehicles: [],
    });
    expect(byVelacheri.some((i) => i.title.startsWith('Velachery'))).toBe(true);

    const byTNagar = runGlobalSearchV3('t nagar', {
      routes: ROUTES,
      stops: STOPS,
      metroStations: METRO,
      vehicles: [],
    });
    expect(byTNagar.some((i) => i.title.startsWith('Thyagaraya Nagar'))).toBe(true);
  });

  it('returns empty array for unmatched queries', () => {
    expect(
      runGlobalSearchV3('zzznomatch999', {
        routes: ROUTES,
        stops: STOPS,
        metroStations: METRO,
        vehicles: [],
      }),
    ).toEqual([]);
  });
});
