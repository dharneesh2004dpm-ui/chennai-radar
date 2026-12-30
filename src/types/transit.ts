export type SelectedRouteId = string;

export type FreshnessStatus = 'LIVE' | 'AGING' | 'STALE' | 'UNKNOWN';
export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface CalendarRule {
  service_id: string;
  monday: string;
  tuesday: string;
  wednesday: string;
  thursday: string;
  friday: string;
  saturday: string;
  sunday: string;
  start_date: string;
  end_date: string;
}

// =========================================================================
// V3 Full-Chennai Compact Chunk Schemas
// =========================================================================

export interface RouteIndexEntry {
  id: string;
  short: string;
  long: string;
  dirCount: number;
  tripCount: number;
  hasLargeGap: boolean;
  origin: string;
  destination: string;
}

export interface StopIndexEntry {
  stopId: string;
  name: string;
  lat: number;
  lon: number;
  routes: string[];
}

export interface MetroStationV3 {
  stop_id: string;
  name: string;
  name_ta: string | null;
  lat: number;
  lon: number;
  lines: string[];
  /** Sorted [mtc_stop_id, straight_line_m] pairs within 500 m */
  feeders: Array<[string, number]>;
}

export interface MetroFrequencyRule {
  route_id: string;
  service_id: string;
  direction_id: string;
  headsign: string;
  start_time: string;
  end_time: string;
  headway_secs: number;
  exact_times: number;
}

export interface MetroAllData {
  version: number;
  note: string;
  calendar: CalendarRule[];
  frequencies: MetroFrequencyRule[];
  total_feeder_links_500m: number;
  stations: MetroStationV3[];
}

export interface ManifestV3 {
  version: number;
  generated_at_ist: string;
  timezone: string;
  calendar: CalendarRule[];
  service_ids: string[];
  counts: {
    mtc_routes: number;
    mtc_stops: number;
    mtc_trips: number;
    mtc_shapes: number;
    flagged_shapes_gt_1000m: number;
    route_graph_patterns: number;
    cmrl_stations: number;
    cmrl_feeder_links_500m: number;
  };
  after_midnight: {
    rows_ge_24h: number;
    trips_ge_24h: number;
  };
  attribution: string[];
}

export interface RouteGapSegment {
  seg: number;
  m: number;
  from: [number, number];
  to: [number, number];
}

export interface RouteTripTemplate {
  shape_id: string;
  stops: string[];
  offsets: number[];
}

export interface RouteDirectionV3 {
  canonical_shape_id: string;
  origin: string;
  destination: string;
  /** [stop_id, stop_name, shape_dist_m, snap_offset_m, ambiguous_01] */
  stops: Array<[string, string, number, number, number]>;
  trip_count: number;
  templates: RouteTripTemplate[];
  /** [trip_id, svc_idx, tpl_idx, start_s, after_mid_01] */
  trips: Array<[string, number, number, number, number]>;
}

export interface RouteChunkV3 {
  id: string;
  short: string;
  long: string;
  has_large_gap: boolean;
  shapes: Record<string, Array<[number, number]>>;
  gaps: Record<string, RouteGapSegment[]>;
  directions: Record<string, RouteDirectionV3>;
}

export interface RouteGraphPattern {
  /** Canonical stop_id sequence */
  s: string[];
  /** Cumulative scheduled seconds offset from stop 0 */
  d: number[];
  /** Origin stop name */
  o: string;
  /** Destination stop name */
  t: string;
}

export interface RouteGraphData {
  version: number;
  patterns: Record<string, RouteGraphPattern>;
}

export interface BootDataV3 {
  manifest: ManifestV3;
  routesIndex: RouteIndexEntry[];
  routesById: Map<string, RouteIndexEntry>;
  metroAll: MetroAllData;
}

// =========================================================================
// Live GTFS-RT Types (shared with api/_lib/liveFeed.ts)
// =========================================================================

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

// =========================================================================
// Shared UI & Legacy-Compatible Types (keeps V2 ETA unit tests working)
// =========================================================================

export interface StopEtaItem {
  stopId: string;
  stopName: string;
  stopSequence: number | null;
  etaMin: number | null;
  etaLabel: string;
  isArriving: boolean;
  arrivalTimeIst: string | null;
  source: 'LIVE_TRIP_UPDATE' | 'SCHEDULE' | 'UNAVAILABLE';
  delayLabel: string | null;
}

export interface StopScheduleDeparture {
  routeId: string;
  tripId: string;
  serviceId: string;
  destination: string;
  arrSecs: number;
  afterMid: boolean;
}

export interface TripScheduleMeta {
  routeId: string;
  directionId: number;
  shapeId: string;
  serviceId: string;
  destination: string;
  origin: string;
  afterMid: boolean;
  stops: Array<[string, number]>;
}

export interface ScheduleIndex {
  tripToMeta: Map<string, TripScheduleMeta>;
  stopNames: Map<string, string>;
  calendar: Map<string, CalendarRule>;
  departuresByStop: Map<string, StopScheduleDeparture[]>;
}

export interface StopFeature {
  type: 'Feature';
  properties: {
    stop_id: string;
    stop_name: string;
    routes: string[];
    served_by_selected_routes: boolean;
    is_guindy_feeder_500m: boolean;
    dist_to_guindy_metro_m: number;
    distance_type: string;
  };
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
}

export interface CmrlStation {
  stop_id: string;
  name: string;
  name_ta: string | null;
  lat: number;
  lon: number;
  lines: string[];
}
