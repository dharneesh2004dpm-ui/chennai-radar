import type { LiveFeedPayload, LiveVehicle } from '../types/transit';

const CLIENT_TIMEOUT_MS = 8000;
export const POLL_INTERVAL_MS = 20_000;

export interface LiveQueryParams {
  routes?: string[];
  bbox?: [number, number, number, number];
  near?: { lat: number; lon: number; radiusKm?: number };
  summary?: boolean;
}

function isValidVehicle(raw: unknown): raw is LiveVehicle {
  if (!raw || typeof raw !== 'object') return false;
  const v = raw as Record<string, unknown>;
  return (
    typeof v.vehicleId === 'string' &&
    typeof v.routeId === 'string' &&
    typeof v.lat === 'number' &&
    Number.isFinite(v.lat) &&
    typeof v.lon === 'number' &&
    Number.isFinite(v.lon) &&
    typeof v.timestamp === 'number'
  );
}

function buildLiveUrl(query?: LiveQueryParams): string {
  if (!query) return '/api/live';
  const params = new URLSearchParams();
  if (query.summary) {
    params.set('summary', '1');
  } else if (query.routes && query.routes.length > 0) {
    params.set('route', query.routes.slice(0, 15).join(','));
  } else if (query.bbox) {
    params.set('bbox', query.bbox.map((n) => n.toFixed(4)).join(','));
  } else if (query.near) {
    const r = query.near.radiusKm ?? 2;
    params.set('near', `${query.near.lat.toFixed(5)},${query.near.lon.toFixed(5)},${r.toFixed(1)}`);
  }
  const qs = params.toString();
  return qs ? `/api/live?${qs}` : '/api/live';
}

/** Query our Vercel serverless proxy (/api/live) with AbortController timeout & validation. */
export async function fetchLiveFeed(
  query?: LiveQueryParams,
  externalSignal?: AbortSignal,
): Promise<LiveFeedPayload> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);

  const onExternalAbort = (): void => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const url = buildLiveUrl(query);
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    const data = (await response.json()) as Partial<LiveFeedPayload>;
    if (!response.ok && !data.ok) {
      throw new Error(data.error || `Live proxy returned HTTP ${response.status}`);
    }

    const vehicles = Array.isArray(data.vehicles) ? data.vehicles.filter(isValidVehicle) : [];
    return {
      ok: Boolean(data.ok),
      degraded: Boolean(data.degraded),
      error: typeof data.error === 'string' ? data.error : null,
      fetchedAt: typeof data.fetchedAt === 'number' ? data.fetchedAt : Date.now(),
      headerEpoch: typeof data.headerEpoch === 'number' ? data.headerEpoch : 0,
      headerIst: typeof data.headerIst === 'string' ? data.headerIst : null,
      source:
        data.source === 'live_proxy' || data.source === 'stale_cache' ? data.source : 'unavailable',
      truncated: Boolean(data.truncated),
      appliedFilter: data.appliedFilter ?? { mode: 'default' },
      summary: {
        totalInCity: data.summary?.totalInCity ?? 0,
        totalFiltered: vehicles.length,
        liveCount: data.summary?.liveCount ?? 0,
        agingCount: data.summary?.agingCount ?? 0,
        staleCount: data.summary?.staleCount ?? 0,
        unmatchedInCity: data.summary?.unmatchedInCity ?? 0,
        tripUpdatesFiltered: data.summary?.tripUpdatesFiltered ?? 0,
        missingSpeedCount: data.summary?.missingSpeedCount ?? 0,
        missingDirectionCount: data.summary?.missingDirectionCount ?? 0,
      },
      vehicles,
    };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
