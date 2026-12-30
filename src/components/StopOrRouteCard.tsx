import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, Compass, Loader2, MapPin, Sparkles, X } from 'lucide-react';
import { useLanguage } from '../contexts/language';
import { formatEtaLabel } from '../lib/eta';
import {
  classifyFreshness,
  formatAge,
  formatIstClock,
  getFreshnessAgeSeconds,
  getFreshnessStyle,
  summarizeVehicleFreshness,
} from '../lib/freshness';
import { findApproachingBusesForStop } from '../lib/geolocation';
import { haversineMeters, type LonLat } from '../lib/geo';
import {
  findCorridorAlternativeRoutes,
  findNextScheduledDeparture,
  type CorridorAlternative,
} from '../lib/plannerV3';
import { getRouteColor } from '../lib/routeColors';
import { fetchLiveFeed } from '../services/liveFeed';
import {
  lookupTripInChunk,
  type RouteGraphLoaded,
  type StopsIndexLoaded,
} from '../services/staticData';
import type {
  CalendarRule,
  FreshnessStatus,
  LiveVehicle,
  RouteChunkV3,
  RouteIndexEntry,
  StopIndexEntry,
} from '../types/transit';

interface StopOrRouteCardProps {
  mode: 'stop' | 'route';
  stop: StopIndexEntry | null;
  routeEntry: RouteIndexEntry | null;
  routeChunk: RouteChunkV3 | null;
  stopsLoaded: StopsIndexLoaded | null;
  graphLoaded: RouteGraphLoaded | null;
  routesById: Map<string, RouteIndexEntry>;
  calendar: CalendarRule[];
  serviceIds: string[];
  directionFilterLabel?: string | null;
  vehicles: LiveVehicle[];
  userLocation: LonLat | null;
  nowSec: number;
  canGoBack: boolean;
  onBack: () => void;
  onClose: () => void;
  onSelectRoute: (routeId: string) => void;
  onClearRoute: () => void;
  onSelectBus: (vehicle: LiveVehicle) => void;
  onRideBus: (vehicle: LiveVehicle) => void;
  onEnsureGraph: () => void;
}

function getFreshnessLabel(
  status: FreshnessStatus,
  t: (k: 'statusLive' | 'statusAging' | 'statusStale' | 'statusUnknown') => string,
): string {
  if (status === 'LIVE') return t('statusLive');
  if (status === 'AGING') return t('statusAging');
  if (status === 'STALE') return t('statusStale');
  return t('statusUnknown');
}

function FreshnessBadge({
  status,
  t,
}: {
  status: FreshnessStatus;
  t: (k: 'statusLive' | 'statusAging' | 'statusStale' | 'statusUnknown') => string;
}) {
  const fStyle = getFreshnessStyle(status);
  const lightText =
    status === 'LIVE'
      ? 'text-emerald-700 dark:text-emerald-400'
      : status === 'AGING'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-slate-600 dark:text-slate-300';
  return (
    <span
      className={`inline-block rounded px-1.5 py-0.5 text-[9px] font-bold ${lightText}`}
      style={{
        backgroundColor: `${fStyle.color}1f`,
        border: `1px ${fStyle.borderStyle} ${fStyle.color}`,
      }}
    >
      {getFreshnessLabel(status, t)}
    </span>
  );
}

/**
 * Clean commuter-first "Next buses here" card for either a tapped MTC bus stop
 * or a selected bus route (e.g. MTC 515P, D70X, S97), using a single source of
 * truth for LIVE / AGING / STALE freshness, direction filtering, and smart empty states.
 */
export function StopOrRouteCard({
  mode,
  stop,
  routeEntry,
  routeChunk,
  stopsLoaded,
  graphLoaded,
  routesById,
  calendar,
  serviceIds,
  directionFilterLabel = null,
  vehicles,
  userLocation,
  nowSec,
  canGoBack,
  onBack,
  onClose,
  onSelectRoute,
  onClearRoute,
  onSelectBus,
  onEnsureGraph,
}: StopOrRouteCardProps) {
  const { t } = useLanguage();
  const [dirMode, setDirMode] = useState<'hint' | 'all'>(directionFilterLabel ? 'hint' : 'all');
  const [altRequested, setAltRequested] = useState(false);
  const [altLoading, setAltLoading] = useState(false);
  const [altLiveCounts, setAltLiveCounts] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    setDirMode(directionFilterLabel ? 'hint' : 'all');
  }, [directionFilterLabel, routeEntry?.id]);

  useEffect(() => {
    setAltRequested(false);
    setAltLiveCounts(new Map());
  }, [routeEntry?.id]);

  const stopArrivals = useMemo(() => {
    if (mode !== 'stop' || !stop) return [];
    return findApproachingBusesForStop(stop.stopId, vehicles, nowSec, 8);
  }, [mode, stop, vehicles, nowSec]);

  const routeVehiclesRaw = useMemo(() => {
    if (mode !== 'route' || !routeEntry) return [];
    return vehicles
      .filter((v) => v.routeId === routeEntry.id)
      .map((v) => {
        const freshness = classifyFreshness(v.timestamp, nowSec);
        const tripMeta = lookupTripInChunk(routeChunk, v.tripId);
        const firstStop = v.nextStops.find(
          (s) => s.arrivalEpoch !== null && s.arrivalEpoch >= nowSec - 90,
        );
        const eta =
          firstStop?.arrivalEpoch != null ? formatEtaLabel(firstStop.arrivalEpoch - nowSec) : null;
        const nextStopId = firstStop?.stopId ?? v.stopId;
        const nextStopName = nextStopId
          ? (stopsLoaded?.byId.get(nextStopId)?.name ?? nextStopId)
          : null;
        return {
          vehicle: v,
          freshness,
          eta,
          etaSource: firstStop?.arrivalEpoch != null ? ('LIVE_TU' as const) : ('NONE' as const),
          destination: tripMeta?.destination ?? null,
          nextStopName,
          ageSec: getFreshnessAgeSeconds(v.timestamp, nowSec),
        };
      })
      .sort((a, b) => (a.eta?.etaMin ?? 999) - (b.eta?.etaMin ?? 999));
  }, [mode, routeEntry, routeChunk, stopsLoaded, vehicles, nowSec]);

  // Single source of truth counts — never lump AGING into LIVE!
  const freshnessCounts = useMemo(
    () =>
      summarizeVehicleFreshness(
        routeVehiclesRaw.map((x) => x.vehicle),
        nowSec,
      ),
    [routeVehiclesRaw, nowSec],
  );

  const hintNeedle = directionFilterLabel?.trim().toLowerCase() ?? '';
  const directionMatchedVehicles = useMemo(() => {
    if (!hintNeedle) return routeVehiclesRaw;
    return routeVehiclesRaw.filter(
      (item) => item.destination && item.destination.toLowerCase().includes(hintNeedle),
    );
  }, [routeVehiclesRaw, hintNeedle]);

  const showingOppositeFallback =
    Boolean(hintNeedle) &&
    dirMode === 'hint' &&
    directionMatchedVehicles.length === 0 &&
    routeVehiclesRaw.length > 0;

  const displayedRouteVehicles =
    hintNeedle && dirMode === 'hint' && directionMatchedVehicles.length > 0
      ? directionMatchedVehicles
      : routeVehiclesRaw;

  const nextScheduled = useMemo(() => {
    if (mode !== 'route' || !routeChunk || routeVehiclesRaw.length > 0) return null;
    return findNextScheduledDeparture(routeChunk, nowSec, calendar, serviceIds);
  }, [mode, routeChunk, routeVehiclesRaw.length, nowSec, calendar, serviceIds]);

  const corridorAlternatives = useMemo<CorridorAlternative[]>(() => {
    if (!altRequested || !routeEntry || !graphLoaded) return [];
    return findCorridorAlternativeRoutes(routeEntry.id, graphLoaded.data, routesById, 6);
  }, [altRequested, routeEntry, graphLoaded, routesById]);

  useEffect(() => {
    if (!altRequested || corridorAlternatives.length === 0) return;
    let cancelled = false;
    setAltLoading(true);
    const ids = corridorAlternatives.map((a) => a.routeId);
    fetchLiveFeed({ routes: ids })
      .then((payload) => {
        if (cancelled) return;
        const map = new Map<string, number>();
        for (const v of payload.vehicles) {
          const st = classifyFreshness(v.timestamp, Math.floor(Date.now() / 1000));
          if (st === 'LIVE' || st === 'AGING') {
            map.set(v.routeId, (map.get(v.routeId) ?? 0) + 1);
          }
        }
        setAltLiveCounts(map);
      })
      .catch(() => {
        if (!cancelled) setAltLiveCounts(new Map());
      })
      .finally(() => {
        if (!cancelled) setAltLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [altRequested, corridorAlternatives]);

  const distM =
    mode === 'stop' && stop && userLocation
      ? Math.round(haversineMeters(userLocation, { lat: stop.lat, lon: stop.lon }))
      : null;

  const routeColor = routeEntry ? getRouteColor(routeEntry.id) : '#0891b2';

  const countParts: string[] = [`${freshnessCounts.total} active`];
  countParts.push(`${freshnessCounts.live} ${t('liveShort')}`);
  if (freshnessCounts.aging > 0) countParts.push(`${freshnessCounts.aging} ${t('agingShort')}`);
  if (freshnessCounts.stale > 0) countParts.push(`${freshnessCounts.stale} ${t('staleShort')}`);

  return (
    <section
      aria-label={mode === 'stop' ? (stop?.name ?? t('nextBusesHere')) : `Route ${routeEntry?.id}`}
      className="safe-bottom pointer-events-auto fixed inset-x-0 bottom-0 z-[35] flex max-h-[56vh] flex-col overflow-hidden rounded-t-3xl border-t border-slate-200 bg-white/97 text-slate-900 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-20 sm:max-h-[calc(100vh-7rem)] sm:w-[372px] sm:rounded-2xl sm:border dark:border-slate-700/75 dark:bg-slate-950/97 dark:text-slate-100"
    >
      <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />

      <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-3.5 py-3 dark:border-slate-800/80">
        <div className="flex min-w-0 items-start gap-2">
          {canGoBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label={t('backBtn')}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-slate-100 text-slate-800 hover:border-cyan-500 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-cyan-400/60"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0">
            {mode === 'stop' && stop ? (
              <>
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-700 dark:text-cyan-300">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('nextBusesHere')}</span>
                  {distM !== null && (
                    <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-800 dark:text-cyan-200">
                      {distM} m
                    </span>
                  )}
                </div>
                <h2 className="mt-0.5 truncate text-sm font-bold text-slate-900 dark:text-slate-50">
                  {stop.name}
                </h2>
                <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  {stop.stopId}
                </p>
              </>
            ) : routeEntry ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="rounded-lg px-2 py-0.5 text-sm font-bold text-slate-950"
                    style={{ backgroundColor: routeColor }}
                  >
                    MTC {routeEntry.id}
                  </span>
                  <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                    {routeEntry.dirCount === 1 ? t('directionSingle') : t('twoWayLabel')}
                  </span>
                </div>
                <h2 className="mt-1 truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {routeEntry.origin} ↔ {routeEntry.destination}
                </h2>
                <p className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                  {countParts.join(' · ')}
                  {routeEntry.hasLargeGap ? ' · Shape gap >1km' : ''}
                </p>
              </>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-700 hover:border-slate-500 hover:text-slate-950 dark:border-slate-700/70 dark:text-slate-200 dark:hover:border-slate-500 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {mode === 'stop' && stop && (
          <>
            {stop.routes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {stop.routes.slice(0, 14).map((rid) => (
                  <button
                    key={rid}
                    type="button"
                    onClick={() => onSelectRoute(rid)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 px-2 py-1 text-[10.5px] font-bold text-slate-800 transition hover:border-cyan-500 hover:text-cyan-700 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-cyan-400/60 dark:hover:text-cyan-300"
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: getRouteColor(rid) }}
                    />
                    {rid}
                  </button>
                ))}
                {stop.routes.length > 14 && (
                  <span className="inline-flex items-center px-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                    +{stop.routes.length - 14}
                  </span>
                )}
              </div>
            )}

            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {t('nextBusesHere')}
            </div>

            {stopArrivals.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/55 dark:text-slate-300">
                {t('noLiveEtaHere')}
              </div>
            ) : (
              <ul className="space-y-2">
                {stopArrivals.map((item) => (
                  <li key={`${stop.stopId}-${item.vehicle.vehicleId}`}>
                    <button
                      type="button"
                      onClick={() => onSelectBus(item.vehicle)}
                      className="flex min-h-[54px] w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left transition hover:border-cyan-500 dark:border-slate-800 dark:bg-slate-900/75 dark:hover:border-cyan-400/50"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-slate-950"
                          style={{ backgroundColor: getRouteColor(item.routeId) }}
                        >
                          {item.routeId}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {item.vehicle.vehicleLabel}
                            </span>
                            <FreshnessBadge status={item.freshness} t={t} />
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {formatIstClock(item.arrivalEpoch)} IST ·{' '}
                            {formatAge(getFreshnessAgeSeconds(item.vehicle.timestamp, nowSec))}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div
                          className={`text-xs font-bold ${
                            item.isArriving
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-cyan-700 dark:text-cyan-300'
                          }`}
                        >
                          {item.isArriving ? t('arrivingAtStop') : item.etaLabel}
                        </div>
                        <span className="inline-block rounded bg-slate-200/80 px-1 text-[9px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {item.etaSource === 'LIVE_TU' ? t('liveEtaTag') : t('schedEtaTag')}
                        </span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {mode === 'route' && routeEntry && (
          <>
            {hintNeedle && routeVehiclesRaw.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDirMode('hint')}
                    className={`inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-xl border px-2 text-[10.5px] font-semibold ${
                      dirMode === 'hint'
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200'
                        : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    <Compass className="h-3.5 w-3.5" />
                    <span className="truncate">
                      {t('towardPrefix')} {directionFilterLabel} ({directionMatchedVehicles.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirMode('all')}
                    className={`inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-xl border px-2.5 text-[10.5px] font-semibold ${
                      dirMode === 'all'
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200'
                        : 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {t('allDirectionsLabel')} ({routeVehiclesRaw.length})
                  </button>
                </div>
                {showingOppositeFallback && (
                  <p className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] font-medium text-amber-800 dark:text-amber-200">
                    {t('zeroHeadingThisWay')}
                  </p>
                )}
              </div>
            )}

            {displayedRouteVehicles.length === 0 ? (
              <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-center dark:border-slate-800 dark:bg-slate-900/55">
                <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  {t('noLiveRouteNow')} MTC {routeEntry.id}
                </p>

                <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300">
                  {nextScheduled ? (
                    <>
                      <span className="font-semibold text-cyan-700 dark:text-cyan-300">
                        {t('nextScheduledLabel')}:
                      </span>{' '}
                      <strong>{nextScheduled.istClock} IST</strong> ({nextScheduled.minutesAway}{' '}
                      min) · {t('toPrefix')} {nextScheduled.destination}
                    </>
                  ) : routeChunk ? (
                    <span>{t('noMoreScheduledToday')}</span>
                  ) : (
                    <span>{t('loadingSchedules')}</span>
                  )}
                </div>

                {!altRequested ? (
                  <button
                    type="button"
                    onClick={() => {
                      onEnsureGraph();
                      setAltRequested(true);
                    }}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-cyan-600 px-3 text-xs font-bold text-white hover:bg-cyan-500 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {t('showCorridorAlternatives')}
                  </button>
                ) : (
                  <div className="space-y-1.5 pt-1 text-left">
                    <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      <span>{t('showCorridorAlternatives')}</span>
                      {altLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />}
                    </div>
                    {!graphLoaded ? (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {t('loadingSchedules')}
                      </p>
                    ) : corridorAlternatives.length === 0 ? (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {t('noActiveBuses')}
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {corridorAlternatives
                          .slice()
                          .sort(
                            (a, b) =>
                              (altLiveCounts.get(b.routeId) ?? 0) -
                                (altLiveCounts.get(a.routeId) ?? 0) ||
                              b.sharedStops - a.sharedStops,
                          )
                          .map((alt) => {
                            const cnt = altLiveCounts.get(alt.routeId) ?? 0;
                            return (
                              <button
                                key={alt.routeId}
                                type="button"
                                onClick={() => onSelectRoute(alt.routeId)}
                                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:border-cyan-500 dark:border-slate-800 dark:bg-slate-950/75 dark:hover:border-cyan-400/60"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className="rounded px-1.5 py-0.5 text-[10px] font-bold text-slate-950"
                                      style={{ backgroundColor: getRouteColor(alt.routeId) }}
                                    >
                                      {alt.routeId}
                                    </span>
                                    <span className="truncate text-[10.5px] font-medium text-slate-700 dark:text-slate-200">
                                      {alt.sharedStops} shared stops
                                    </span>
                                  </div>
                                  <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                                    {alt.origin} ↔ {alt.destination}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    cnt > 0
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                  }`}
                                >
                                  {cnt > 0
                                    ? `${cnt} ${cnt === 1 ? t('liveBusSingular') : t('liveBusPlural')}`
                                    : '0 live'}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <ul className="space-y-1.5">
                {displayedRouteVehicles.slice(0, 12).map((item) => {
                  const dotStyle = getFreshnessStyle(item.freshness);
                  const shortAge =
                    item.ageSec === null
                      ? '—'
                      : item.ageSec < 60
                        ? `${item.ageSec}s`
                        : `${Math.floor(item.ageSec / 60)}m`;
                  const contextLine = item.nextStopName
                    ? `→ ${item.eta?.isArriving ? `${t('nearStopPrefix')} ` : ''}${item.nextStopName}`
                    : item.destination
                      ? `→ ${item.destination}`
                      : t('dataUnavailable');
                  return (
                    <li key={item.vehicle.vehicleId}>
                      <button
                        type="button"
                        onClick={() => onSelectBus(item.vehicle)}
                        className="flex min-h-[58px] w-full items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left transition hover:border-cyan-500 active:scale-[0.99] dark:border-slate-800 dark:bg-slate-900/75 dark:hover:border-cyan-400/50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="inline-block h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: dotStyle.color }}
                              aria-hidden="true"
                            />
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-50">
                              {item.vehicle.vehicleLabel}
                            </span>
                            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                              {getFreshnessLabel(item.freshness, t)} · {shortAge}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            {contextLine}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <div className="text-right">
                            <div
                              className={`text-sm font-extrabold leading-tight ${
                                item.eta?.isArriving
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-cyan-700 dark:text-cyan-300'
                              }`}
                            >
                              {item.eta
                                ? item.eta.isArriving
                                  ? t('etaNow')
                                  : item.eta.label
                                : '—'}
                            </div>
                            {item.eta && (
                              <span className="text-[9px] font-bold uppercase text-slate-500 dark:text-slate-400">
                                {item.etaSource === 'LIVE_TU' ? t('liveEtaTag') : t('schedEtaTag')}
                              </span>
                            )}
                          </div>
                          <ChevronRight
                            className="h-4 w-4 text-slate-400 dark:text-slate-500"
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <button
              type="button"
              onClick={onClearRoute}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-100 px-3 text-xs font-semibold text-slate-700 hover:border-rose-400 hover:text-rose-700 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-rose-400/60 dark:hover:text-rose-200"
            >
              <X className="h-3.5 w-3.5" />
              {t('clearRouteBtn')} ({routeEntry.id})
            </button>
          </>
        )}
      </div>
    </section>
  );
}
