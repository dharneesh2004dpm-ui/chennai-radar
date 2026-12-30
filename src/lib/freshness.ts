import type { FreshnessStatus } from '../types/transit';

export const LIVE_MAX_AGE_S = 120;
export const AGING_MAX_AGE_S = 300;

/**
 * Classify GPS report freshness honestly using age in seconds.
 * LIVE: < 120s | AGING: 120-300s | STALE: > 300s | UNKNOWN: missing/invalid timestamp.
 */
export function classifyFreshness(
  timestampSec: number | null | undefined,
  nowSec: number,
): FreshnessStatus {
  if (!timestampSec || !Number.isFinite(timestampSec) || timestampSec <= 0) {
    return 'UNKNOWN';
  }
  const ageSec = nowSec - timestampSec;
  if (ageSec < -30) {
    // Clock skew far into the future should not be blindly trusted as LIVE.
    return 'UNKNOWN';
  }
  const clampedAge = Math.max(0, ageSec);
  if (clampedAge < LIVE_MAX_AGE_S) {
    return 'LIVE';
  }
  if (clampedAge <= AGING_MAX_AGE_S) {
    return 'AGING';
  }
  return 'STALE';
}

export function getFreshnessAgeSeconds(
  timestampSec: number | null | undefined,
  nowSec: number,
): number | null {
  if (!timestampSec || !Number.isFinite(timestampSec) || timestampSec <= 0) {
    return null;
  }
  return Math.max(0, Math.round(nowSec - timestampSec));
}

export function formatAge(ageSec: number | null): string {
  if (ageSec === null || !Number.isFinite(ageSec)) {
    return 'Unknown';
  }
  if (ageSec < 60) {
    return `${Math.round(ageSec)}s ago`;
  }
  const mins = Math.floor(ageSec / 60);
  const secs = Math.round(ageSec % 60);
  if (mins < 60) {
    return secs > 0 ? `${mins}m ${secs}s ago` : `${mins}m ago`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours}h ${remMins}m ago`;
}

export function formatIstClock(epochSec: number | null | undefined): string {
  if (!epochSec || !Number.isFinite(epochSec) || epochSec <= 0) {
    return 'Data unavailable';
  }
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(epochSec * 1000));
  } catch {
    return 'Data unavailable';
  }
}

export interface FreshnessCounts {
  total: number;
  live: number;
  aging: number;
  stale: number;
  unknown: number;
}

/**
 * Single source of truth for vehicle GPS freshness counts across Header,
 * FeedHealthPill, StopOrRouteCard, and GoSomewhere.
 * Never lumps AGING (120-300s) into LIVE (<120s).
 */
export function summarizeVehicleFreshness(
  vehicles: ReadonlyArray<{ timestamp: number | null | undefined }>,
  nowSec: number,
): FreshnessCounts {
  const counts: FreshnessCounts = {
    total: vehicles.length,
    live: 0,
    aging: 0,
    stale: 0,
    unknown: 0,
  };
  for (const v of vehicles) {
    const status = classifyFreshness(v.timestamp, nowSec);
    if (status === 'LIVE') counts.live += 1;
    else if (status === 'AGING') counts.aging += 1;
    else if (status === 'STALE') counts.stale += 1;
    else counts.unknown += 1;
  }
  return counts;
}

export function getFreshnessStyle(status: FreshnessStatus): {
  color: string;
  opacity: number;
  label: string;
  borderStyle: 'solid' | 'dashed';
} {
  switch (status) {
    case 'LIVE':
      return { color: '#22c55e', opacity: 1, label: 'LIVE', borderStyle: 'solid' };
    case 'AGING':
      return { color: '#f59e0b', opacity: 0.75, label: 'AGING', borderStyle: 'solid' };
    case 'STALE':
      return { color: '#94a3b8', opacity: 0.45, label: 'STALE', borderStyle: 'dashed' };
    case 'UNKNOWN':
    default:
      return { color: '#64748b', opacity: 0.4, label: 'UNKNOWN', borderStyle: 'dashed' };
  }
}
