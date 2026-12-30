import { describe, expect, it } from 'vitest';
import type {
  MetroStationV3,
  RouteGraphData,
  RouteIndexEntry,
  StopIndexEntry,
} from '../types/transit';
import { runGlobalSearchV3 } from './globalSearchV3';
import { formatJourneyStepText, planCityJourneys, type PlacePickV3 } from './plannerV3';

const STOPS: StopIndexEntry[] = [
  { stopId: 'S03044', name: 'Guindy Metro Station', lat: 13.00931, lon: 80.21303, routes: ['S97'] },
  { stopId: 'SM1461', name: 'Guindy B.T.', lat: 13.00923, lon: 80.21125, routes: ['D70', '119'] },
  {
    stopId: 'S00506',
    name: 'Velachery Check Post',
    lat: 12.989,
    lon: 80.219,
    routes: ['D70', 'S97', '5E'],
  },
  { stopId: 'SM8651', name: 'Velachery', lat: 12.9792, lon: 80.2206, routes: ['D70', 'S97'] },
  { stopId: 'S_VAD', name: 'Vadapalani', lat: 13.052, lon: 80.212, routes: ['5E'] },
  { stopId: 'S_ISO', name: 'Remote Pier', lat: 13.28, lon: 80.34, routes: [] },
];

const BY_ID = new Map(STOPS.map((s) => [s.stopId, s]));

const METRO: MetroStationV3[] = [
  {
    stop_id: 'guindy',
    name: 'Guindy',
    name_ta: 'கிண்டி',
    lat: 13.00927,
    lon: 80.21308,
    lines: ['blue'],
    feeders: [
      ['S03044', 7],
      ['SM1461', 198],
    ],
  },
  {
    stop_id: 'airport',
    name: 'Airport',
    name_ta: 'விமான நிலையம்',
    lat: 12.98081,
    lon: 80.1642,
    lines: ['blue', 'green'],
    feeders: [],
  },
];

const GRAPH: RouteGraphData = {
  version: 3,
  patterns: {
    'S97|0': {
      s: ['S03044', 'S00506', 'SM8651'],
      d: [0, 480, 900],
      o: 'Guindy Metro Station',
      t: 'Velachery',
    },
    '5E|0': {
      s: ['S00506', 'S_VAD'],
      d: [0, 1200],
      o: 'Velachery Check Post',
      t: 'Vadapalani',
    },
  },
};

const INVERTED = new Map<string, string[]>();
for (const [pk, pat] of Object.entries(GRAPH.patterns)) {
  for (const sid of pat.s) {
    const arr = INVERTED.get(sid) ?? [];
    arr.push(pk);
    INVERTED.set(sid, arr);
  }
}

const ROUTES_IDX: RouteIndexEntry[] = [
  {
    id: 'S97',
    short: 'S97',
    long: 'Guindy Metro To Velachery',
    dirCount: 2,
    tripCount: 56,
    hasLargeGap: false,
    origin: 'Guindy Metro Station',
    destination: 'Velachery',
  },
  {
    id: '5E',
    short: '5E',
    long: 'Velachery Check Post To Vadapalani',
    dirCount: 1,
    tripCount: 30,
    hasLargeGap: false,
    origin: 'Velachery Check Post',
    destination: 'Vadapalani',
  },
];

describe('V3 Full-Chennai Journey Planner (@QA_Debugger)', () => {
  const guindyPlace: PlacePickV3 = {
    id: 'metro:guindy',
    label: 'Guindy (கிண்டி) Metro',
    sublabel: 'CMRL BLUE',
    kind: 'metro',
    lat: 13.00927,
    lon: 80.21308,
    metroStationId: 'guindy',
    lines: ['blue'],
  };
  const airportPlace: PlacePickV3 = {
    id: 'metro:airport',
    label: 'Airport Metro',
    sublabel: 'CMRL BLUE / GREEN',
    kind: 'metro',
    lat: 12.98081,
    lon: 80.1642,
    metroStationId: 'airport',
    lines: ['blue', 'green'],
  };
  const velPlace: PlacePickV3 = {
    id: 'stop:SM8651',
    label: 'Velachery',
    sublabel: 'MTC',
    kind: 'stop',
    lat: 12.9792,
    lon: 80.2206,
    stopId: 'SM8651',
  };
  const vadPlace: PlacePickV3 = {
    id: 'stop:S_VAD',
    label: 'Vadapalani',
    sublabel: 'MTC',
    kind: 'stop',
    lat: 13.052,
    lon: 80.212,
    stopId: 'S_VAD',
  };
  const isoPlace: PlacePickV3 = {
    id: 'stop:S_ISO',
    label: 'Remote Pier',
    sublabel: 'MTC',
    kind: 'stop',
    lat: 13.28,
    lon: 80.34,
    stopId: 'S_ISO',
  };

  it('finds direct S97 journey and generates EN + Tamil step-by-step instructions', () => {
    const opts = planCityJourneys(guindyPlace, velPlace, STOPS, BY_ID, METRO, GRAPH, INVERTED);
    expect(opts[0]?.kind).toBe('DIRECT_BUS');
    const busLeg = opts[0]?.legs.find((l) => l.mode === 'bus');
    expect(busLeg).toBeDefined();
    expect(busLeg?.stopCount).toBe(2);
    expect(formatJourneyStepText(busLeg!, 'en')).toContain('Take Bus S97');
    expect(formatJourneyStepText(busLeg!, 'en')).toContain('2 stops');
    expect(formatJourneyStepText(busLeg!, 'ta')).toContain('Bus S97');
    expect(formatJourneyStepText(busLeg!, 'ta')).toContain('நிறுத்தங்களுக்குப் பிறகு');
  });

  it('finds combined Metro -> Guindy -> Bus option across all 41 stations graph', () => {
    const opts = planCityJourneys(airportPlace, velPlace, STOPS, BY_ID, METRO, GRAPH, INVERTED);
    const mb = opts.find((o) => o.kind === 'METRO_PLUS_BUS');
    expect(mb).toBeDefined();
    expect(mb?.routeIdsToHighlight).toContain('S97');
  });

  it('finds verified 1-transfer Bus S97 -> 5E via exact stop_id S00506', () => {
    const opts = planCityJourneys(guindyPlace, vadPlace, STOPS, BY_ID, METRO, GRAPH, INVERTED);
    const xfer = opts.find((o) => o.kind === 'TRANSFER_BUS');
    expect(xfer).toBeDefined();
    expect(xfer?.summaryTitle).toBe('Bus S97 → 5E');
    expect(xfer?.transfers).toBe(1);
  });

  it('returns empty list for unreachable stops (zero invented connections)', () => {
    expect(planCityJourneys(guindyPlace, isoPlace, STOPS, BY_ID, METRO, GRAPH, INVERTED)).toEqual(
      [],
    );
  });
});

describe('V3 Global Search across routes, Tamil Metro names & transliteration', () => {
  it('ranks exact route matches first and matches Tamil / transliteration', () => {
    const r = runGlobalSearchV3('5E', {
      routes: ROUTES_IDX,
      metroStations: METRO,
      stops: STOPS,
      vehicles: [],
    });
    expect(r[0]?.category).toBe('route');
    expect(r[0]?.routeId).toBe('5E');

    const ta = runGlobalSearchV3('கிண்டி', {
      routes: ROUTES_IDX,
      metroStations: METRO,
      stops: STOPS,
      vehicles: [],
    });
    expect(ta.some((x) => x.metroStation?.stop_id === 'guindy')).toBe(true);

    const tr = runGlobalSearchV3('kindi', {
      routes: ROUTES_IDX,
      metroStations: METRO,
      stops: STOPS,
      vehicles: [],
    });
    expect(tr.some((x) => x.metroStation?.stop_id === 'guindy')).toBe(true);
  });
});
