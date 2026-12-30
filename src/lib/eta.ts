import { classifyFreshness, formatIstClock, getFreshnessAgeSeconds } from './freshness';
import type {
  ConfidenceLevel,
  FreshnessStatus,
  LiveVehicle,
  ScheduleIndex,
  StopEtaItem,
} from '../types/transit';

export const WALK_SPEED_M_PER_MIN = 75; // ~4.5 km/h
export const DEFAULT_CATCH_BUFFER_MIN = 2;
export const MAX_PAST_STOP_KEEP_S = 120; // Keep stops up to 2 min past as "Arriving / At stop"

export type EtaSource = 'LIVE_TRIP_UPDATE' | 'SCHEDULE' | 'UNAVAILABLE';
export type CatchStatus = 'CAN_CATCH' | 'WILL_MISS' | 'NO_DATA';

export interface CatchEvaluation {
  status: CatchStatus;
  marginMin: number | null;
  requiredMin: number;
}

export interface ConfidenceResult {
  level: ConfidenceLevel;
  reason: string;
}

export interface ResolvedEta {
  etaSec: number | null;
  etaMin: number | null;
  arrivalEpoch: number | null;
  source: EtaSource;
  label: string;
  isArriving: boolean;
}

/** Approximate walking time in whole minutes at ~4.5 km/h (75 m/min), rounded up. */
export function estimateWalkMinutes(distanceMeters: number): number {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) {
    return 0;
  }
  return Math.ceil(distanceMeters / WALK_SPEED_M_PER_MIN);
}

/**
 * Determine whether a passenger can catch an approaching bus.
 * CAN_CATCH: Bus ETA >= Walking time + buffer (default 2 min)
 * WILL_MISS: Bus ETA < Walking time + buffer
 */
export function evaluateCatchStatus(
  busEtaMin: number | null,
  walkMinutes: number,
  bufferMin = DEFAULT_CATCH_BUFFER_MIN,
): CatchEvaluation {
  const requiredMin = walkMinutes + bufferMin;
  if (busEtaMin === null || !Number.isFinite(busEtaMin)) {
    return { status: 'NO_DATA', marginMin: null, requiredMin };
  }
  const marginMin = busEtaMin - requiredMin;
  return {
    status: busEtaMin >= requiredMin ? 'CAN_CATCH' : 'WILL_MISS',
    marginMin,
    requiredMin,
  };
}

/** Format ETA seconds into a human-friendly label, clamping negative/past times. */
export function formatEtaLabel(etaSec: number | null): {
  etaMin: number | null;
  label: string;
  isArriving: boolean;
} {
  if (etaSec === null || !Number.isFinite(etaSec)) {
    return { etaMin: null, label: 'Data unavailable', isArriving: false };
  }
  if (etaSec <= 0) {
    return { etaMin: 0, label: 'Arriving / At stop', isArriving: true };
  }
  const etaMin = Math.ceil(etaSec / 60);
  return {
    etaMin,
    label: `${etaMin} min`,
    isArriving: false,
  };
}

/** Return current calendar date in Asia/Kolkata as YYYYMMDD. */
export function getIstDateParts(epochSec: number): {
  ymd: string;
  year: number;
  month: number;
  day: number;
  weekday: number; // 0 = Sun .. 6 = Sat
  secondsSinceMidnight: number;
} {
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
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour') % 24; // guard against "24" at midnight in some locales
  const minute = get('minute');
  const second = get('second');
  const ymd = `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  // Asia/Kolkata is fixed UTC+05:30 (no daylight saving)
  const utcDayRef = new Date(Date.UTC(year, month - 1, day));
  return {
    ymd,
    year,
    month,
    day,
    weekday: utcDayRef.getUTCDay(),
    secondsSinceMidnight: hour * 3600 + minute * 60 + second,
  };
}

/** Compute Unix epoch seconds for 00:00:00 IST on a given YYYYMMDD service date. */
export function getIstMidnightEpoch(ymd: string): number {
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(4, 6));
  const day = Number(ymd.slice(6, 8));
  // 00:00:00 IST = previous day 18:30:00 UTC (UTC+05:30, no DST)
  return Math.floor(Date.UTC(year, month - 1, day, 0, 0, 0) / 1000) - 5.5 * 3600;
}

/**
 * Resolve ETA with strict priority:
 * 1) Live GTFS-RT trip_updates arrival.time
 * 2) Static GTFS schedule arrival seconds (supporting >= 24:00:00 after-midnight)
 * 3) Unavailable
 */
export function resolveEtaPriority(
  liveArrivalEpoch: number | null,
  scheduleArrSecs: number | null,
  serviceDateYmd: string,
  nowSec: number,
): ResolvedEta {
  if (liveArrivalEpoch !== null && Number.isFinite(liveArrivalEpoch) && liveArrivalEpoch > 0) {
    const etaSec = liveArrivalEpoch - nowSec;
    const formatted = formatEtaLabel(etaSec);
    return {
      etaSec,
      etaMin: formatted.etaMin,
      arrivalEpoch: liveArrivalEpoch,
      source: 'LIVE_TRIP_UPDATE',
      label: formatted.label,
      isArriving: formatted.isArriving,
    };
  }

  if (scheduleArrSecs !== null && Number.isFinite(scheduleArrSecs) && scheduleArrSecs >= 0) {
    const midnightEpoch = getIstMidnightEpoch(serviceDateYmd);
    const schedEpoch = midnightEpoch + scheduleArrSecs;
    const etaSec = schedEpoch - nowSec;
    const formatted = formatEtaLabel(etaSec);
    return {
      etaSec,
      etaMin: formatted.etaMin,
      arrivalEpoch: schedEpoch,
      source: 'SCHEDULE',
      label: formatted.label,
      isArriving: formatted.isArriving,
    };
  }

  return {
    etaSec: null,
    etaMin: null,
    arrivalEpoch: null,
    source: 'UNAVAILABLE',
    label: 'Data unavailable',
    isArriving: false,
  };
}

/**
 * Honest data-quality confidence indicator (not statistical probability):
 * - HIGH: Recent live GPS (<2m) + matching static trip + live trip update
 * - MEDIUM: Recent live GPS with limited info, OR aging GPS (2-5m) with trip update
 * - LOW: Schedule-only, stale/unknown GPS, or missing prediction data
 */
export function computeConfidence(params: {
  freshness: FreshnessStatus;
  hasTripUpdate: boolean;
  isStaticTrip: boolean;
  scheduleOnly?: boolean;
}): ConfidenceResult {
  const { freshness, hasTripUpdate, isStaticTrip, scheduleOnly = false } = params;

  if (scheduleOnly) {
    return { level: 'LOW', reason: 'Schedule-only estimate (no live GPS match).' };
  }
  if (freshness === 'LIVE' && hasTripUpdate && isStaticTrip) {
    return {
      level: 'HIGH',
      reason: 'Recent live GPS (<2m) with matching trip update.',
    };
  }
  if (freshness === 'LIVE') {
    return {
      level: 'MEDIUM',
      reason: 'Recent live GPS (<2m), but limited prediction or trip-match data.',
    };
  }
  if (freshness === 'AGING' && hasTripUpdate) {
    return {
      level: 'MEDIUM',
      reason: 'GPS report is 2–5 min old with trip update available.',
    };
  }
  if (freshness === 'STALE') {
    return { level: 'LOW', reason: 'Last GPS report is older than 5 minutes.' };
  }
  return { level: 'LOW', reason: 'Incomplete live report or schedule-only fallback.' };
}

/** Format GTFS-RT arrival.delay seconds cleanly. */
export function formatDelayLabel(delaySeconds: number | null): string | null {
  if (delaySeconds === null || !Number.isFinite(delaySeconds)) return null;
  const roundedMin = Math.round(delaySeconds / 60);
  if (roundedMin === 0) return 'On schedule';
  if (roundedMin > 0) return `${roundedMin}m late`;
  return `${Math.abs(roundedMin)}m early`;
}

/** Build the next up to 3 upcoming stops for a selected live bus. */
export function getNextThreeStops(
  vehicle: LiveVehicle,
  scheduleIndex: ScheduleIndex | null,
  nowSec: number,
): StopEtaItem[] {
  const istParts = getIstDateParts(nowSec);
  const stopNames = scheduleIndex?.stopNames;
  const tripMeta = scheduleIndex?.tripToMeta.get(vehicle.tripId);

  const items: StopEtaItem[] = [];
  const seenStopIds = new Set<string>();
  let maxSeqShown = vehicle.currentStopSequence ?? -1;

  // Priority 1: Live trip_updates stopTimeUpdates
  for (const stu of vehicle.nextStops) {
    if (items.length >= 3) break;
    if (stu.arrivalEpoch !== null && stu.arrivalEpoch < nowSec - MAX_PAST_STOP_KEEP_S) {
      continue;
    }
    const resolved = resolveEtaPriority(stu.arrivalEpoch, null, istParts.ymd, nowSec);
    if (resolved.source === 'UNAVAILABLE') continue;
    items.push({
      stopId: stu.stopId,
      stopName: stopNames?.get(stu.stopId) ?? stu.stopId,
      stopSequence: stu.stopSequence,
      etaMin: resolved.etaMin,
      etaLabel: resolved.label,
      isArriving: resolved.isArriving,
      arrivalTimeIst: resolved.arrivalEpoch ? formatIstClock(resolved.arrivalEpoch) : null,
      source: 'LIVE_TRIP_UPDATE',
      delayLabel: formatDelayLabel(stu.delaySeconds),
    });
    seenStopIds.add(stu.stopId);
    if (stu.stopSequence !== null && stu.stopSequence > maxSeqShown) {
      maxSeqShown = stu.stopSequence;
    }
  }

  // Priority 2: Fill remaining slots from matched static schedule if needed
  if (items.length < 3 && tripMeta) {
    // Handle after-midnight trips cleanly by checking today vs previous service day
    const todayMidnight = getIstMidnightEpoch(istParts.ymd);
    const prevMidnight = todayMidnight - 86400;
    const isPrevDayTrip = tripMeta.afterMid && istParts.secondsSinceMidnight < 3 * 3600;
    const baseMidnight = isPrevDayTrip ? prevMidnight : todayMidnight;
    const serviceYmd = isPrevDayTrip ? getIstDateParts(prevMidnight + 3600).ymd : istParts.ymd;

    for (let idx = 0; idx < tripMeta.stops.length; idx += 1) {
      if (items.length >= 3) break;
      const stopTuple = tripMeta.stops[idx];
      if (!stopTuple) continue;
      const [sid, arrSecs] = stopTuple;
      if (seenStopIds.has(sid)) continue;
      if (idx < maxSeqShown) continue;
      const stopEpoch = baseMidnight + arrSecs;
      if (stopEpoch < nowSec - MAX_PAST_STOP_KEEP_S) continue;

      const resolved = resolveEtaPriority(null, arrSecs, serviceYmd, nowSec);
      items.push({
        stopId: sid,
        stopName: stopNames?.get(sid) ?? sid,
        stopSequence: idx,
        etaMin: resolved.etaMin,
        etaLabel: resolved.label,
        isArriving: resolved.isArriving,
        arrivalTimeIst: resolved.arrivalEpoch ? formatIstClock(resolved.arrivalEpoch) : null,
        source: 'SCHEDULE',
        delayLabel: null,
      });
      seenStopIds.add(sid);
    }
  }

  return items;
}

export interface ApproachingBus {
  stopId: string;
  routeId: LiveVehicle['routeId'];
  vehicleId: string | null;
  vehicleLabel: string | null;
  destination: string;
  freshness: FreshnessStatus;
  reportAgeSec: number | null;
  etaMin: number | null;
  etaLabel: string;
  isArriving: boolean;
  arrivalTimeIst: string | null;
  source: EtaSource;
  confidence: ConfidenceResult;
}

/** Check if a GTFS calendar service_id runs on a given IST weekday (0=Sun..6=Sat). */
function isServiceActive(
  serviceId: string,
  scheduleIndex: ScheduleIndex,
  weekday: number,
): boolean {
  const rule = scheduleIndex.calendar.get(serviceId);
  if (!rule) return true;
  const dayKeys = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
  ] as const;
  const key = dayKeys[weekday];
  return key ? rule[key] === '1' : true;
}

/**
 * Find approaching buses for a specific MTC stop.
 * Strict priority: live trip_updates arrival.time -> next valid scheduled trip -> empty list.
 */
export function findApproachingBusesForStop(
  stopId: string,
  vehicles: LiveVehicle[],
  scheduleIndex: ScheduleIndex | null,
  nowSec: number,
  maxResults = 4,
): ApproachingBus[] {
  const istParts = getIstDateParts(nowSec);
  const candidates: ApproachingBus[] = [];
  const liveRoutesWithEta = new Set<string>();

  // 1) Live GTFS-RT vehicles whose nextStops include this stopId
  for (const veh of vehicles) {
    const matchingStu = veh.nextStops.find(
      (s) =>
        s.stopId === stopId &&
        s.arrivalEpoch !== null &&
        s.arrivalEpoch >= nowSec - MAX_PAST_STOP_KEEP_S,
    );
    if (!matchingStu || matchingStu.arrivalEpoch === null) continue;

    const freshness = classifyFreshness(veh.timestamp, nowSec);
    const resolved = resolveEtaPriority(matchingStu.arrivalEpoch, null, istParts.ymd, nowSec);
    const meta = scheduleIndex?.tripToMeta.get(veh.tripId);
    candidates.push({
      stopId,
      routeId: veh.routeId,
      vehicleId: veh.vehicleId,
      vehicleLabel: veh.vehicleLabel,
      destination: meta?.destination ?? 'Data unavailable',
      freshness,
      reportAgeSec: getFreshnessAgeSeconds(veh.timestamp, nowSec),
      etaMin: resolved.etaMin,
      etaLabel: resolved.label,
      isArriving: resolved.isArriving,
      arrivalTimeIst: resolved.arrivalEpoch ? formatIstClock(resolved.arrivalEpoch) : null,
      source: 'LIVE_TRIP_UPDATE',
      confidence: computeConfidence({
        freshness,
        hasTripUpdate: true,
        isStaticTrip: veh.isStaticTrip,
      }),
    });
    liveRoutesWithEta.add(veh.routeId);
  }

  // 2) Schedule fallback for routes serving this stop that lack a live ETA right now
  if (scheduleIndex) {
    const stopScheds = scheduleIndex.departuresByStop.get(stopId) ?? [];
    const seenSchedRoutes = new Set<string>();
    const minSec = istParts.secondsSinceMidnight - MAX_PAST_STOP_KEEP_S;
    const maxSec = istParts.secondsSinceMidnight + 45 * 60; // next 45 min

    for (const entry of stopScheds) {
      if (seenSchedRoutes.has(entry.routeId)) continue;
      if (liveRoutesWithEta.has(entry.routeId)) continue;
      if (!isServiceActive(entry.serviceId, scheduleIndex, istParts.weekday)) continue;
      if (entry.arrSecs < minSec || entry.arrSecs > maxSec) continue;

      const resolved = resolveEtaPriority(null, entry.arrSecs, istParts.ymd, nowSec);
      candidates.push({
        stopId,
        routeId: entry.routeId,
        vehicleId: null,
        vehicleLabel: null,
        destination: entry.destination,
        freshness: 'UNKNOWN',
        reportAgeSec: null,
        etaMin: resolved.etaMin,
        etaLabel: resolved.label,
        isArriving: resolved.isArriving,
        arrivalTimeIst: resolved.arrivalEpoch ? formatIstClock(resolved.arrivalEpoch) : null,
        source: 'SCHEDULE',
        confidence: computeConfidence({
          freshness: 'UNKNOWN',
          hasTripUpdate: false,
          isStaticTrip: true,
          scheduleOnly: true,
        }),
      });
      seenSchedRoutes.add(entry.routeId);
    }
  }

  candidates.sort((a, b) => (a.etaMin ?? 9999) - (b.etaMin ?? 9999));
  return candidates.slice(0, maxResults);
}
