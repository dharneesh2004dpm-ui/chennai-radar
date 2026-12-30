import {
  ArrowLeft,
  Clock,
  Crosshair,
  Gauge,
  MapPin,
  Navigation,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useLanguage } from '../contexts/language';
import {
  computeConfidence,
  formatDelayLabel,
  formatEtaLabel,
  getIstDateParts,
  getIstMidnightEpoch,
} from '../lib/eta';
import {
  classifyFreshness,
  formatAge,
  formatIstClock,
  getFreshnessAgeSeconds,
  getFreshnessStyle,
} from '../lib/freshness';
import { getRouteColor } from '../lib/routeColors';
import { lookupTripInChunk, type StopsIndexLoaded } from '../services/staticData';
import type { LiveVehicle, RouteChunkV3, RouteIndexEntry, StopEtaItem } from '../types/transit';

interface BusDetailsPanelV3Props {
  vehicle: LiveVehicle;
  routeEntry: RouteIndexEntry | null;
  routeChunk: RouteChunkV3 | null;
  stopsLoaded: StopsIndexLoaded | null;
  nowSec: number;
  canGoBack?: boolean;
  onBack?: () => void;
  onClose: () => void;
  onFocusBus: (vehicle: LiveVehicle) => void;
  onRideBus: (vehicle: LiveVehicle) => void;
}

const CONFIDENCE_STYLES = {
  HIGH: 'bg-emerald-500/15 text-emerald-800 ring-emerald-500/35 dark:text-emerald-300',
  MEDIUM: 'bg-amber-500/15 text-amber-800 ring-amber-500/35 dark:text-amber-300',
  LOW: 'bg-slate-200 text-slate-700 ring-slate-300 dark:bg-slate-500/15 dark:text-slate-200 dark:ring-slate-500/35',
} as const;

export function BusDetailsPanelV3({
  vehicle,
  routeEntry,
  routeChunk,
  stopsLoaded,
  nowSec,
  canGoBack,
  onBack,
  onClose,
  onFocusBus,
  onRideBus,
}: BusDetailsPanelV3Props) {
  const { t } = useLanguage();
  const freshness = classifyFreshness(vehicle.timestamp, nowSec);
  const fStyle = getFreshnessStyle(freshness);
  const ageSec = getFreshnessAgeSeconds(vehicle.timestamp, nowSec);
  const tripMeta = lookupTripInChunk(routeChunk, vehicle.tripId);

  const hasLiveTu = vehicle.nextStops.some((s) => s.arrivalEpoch !== null && s.arrivalEpoch > 0);
  const confidence = computeConfidence({
    freshness,
    hasTripUpdate: hasLiveTu,
    isStaticTrip: vehicle.isStaticTrip,
  });

  // Build next 3 upcoming stops (strict live trip_updates first -> route template fallback)
  const nextStops: StopEtaItem[] = [];
  const seen = new Set<string>();
  for (const stu of vehicle.nextStops) {
    if (nextStops.length >= 3) break;
    if (stu.arrivalEpoch === null || stu.arrivalEpoch < nowSec - 120) continue;
    const eta = formatEtaLabel(stu.arrivalEpoch - nowSec);
    nextStops.push({
      stopId: stu.stopId,
      stopName: stopsLoaded?.byId.get(stu.stopId)?.name ?? stu.stopId,
      stopSequence: stu.stopSequence,
      etaMin: eta.etaMin,
      etaLabel: eta.label,
      isArriving: eta.isArriving,
      arrivalTimeIst: formatIstClock(stu.arrivalEpoch),
      source: 'LIVE_TRIP_UPDATE',
      delayLabel: formatDelayLabel(stu.delaySeconds),
    });
    seen.add(stu.stopId);
  }

  // Priority 2: Fill remaining slots from matched route chunk template (strictly labelled SCHED)
  if (nextStops.length < 3 && tripMeta) {
    const ist = getIstDateParts(nowSec);
    const todayMidnight = getIstMidnightEpoch(ist.ymd);
    const isPrevDay = tripMeta.afterMid && ist.secondsSinceMidnight < 3 * 3600;
    const baseMidnight = isPrevDay ? todayMidnight - 86400 : todayMidnight;
    const startSeq = vehicle.currentStopSequence ?? 0;

    for (let i = startSeq; i < tripMeta.stops.length && nextStops.length < 3; i += 1) {
      const sid = tripMeta.stops[i];
      const offset = tripMeta.offsets[i];
      if (!sid || offset === undefined || seen.has(sid)) continue;
      const arrEpoch = baseMidnight + tripMeta.startSecs + offset;
      if (arrEpoch < nowSec - 120) continue;
      const eta = formatEtaLabel(arrEpoch - nowSec);
      nextStops.push({
        stopId: sid,
        stopName: stopsLoaded?.byId.get(sid)?.name ?? sid,
        stopSequence: i,
        etaMin: eta.etaMin,
        etaLabel: eta.label,
        isArriving: eta.isArriving,
        arrivalTimeIst: formatIstClock(arrEpoch),
        source: 'SCHEDULE',
        delayLabel: null,
      });
      seen.add(sid);
    }
  }

  const routeColor = getRouteColor(vehicle.routeId);
  const currentStopName = vehicle.stopId
    ? (stopsLoaded?.byId.get(vehicle.stopId)?.name ?? vehicle.stopId)
    : t('dataUnavailable');

  const dirBadge = tripMeta
    ? tripMeta.isSingleDirection
      ? t('directionSingle')
      : tripMeta.directionId === 0
        ? t('directionOutbound')
        : t('directionReturn')
    : routeEntry?.dirCount === 1
      ? t('directionSingle')
      : null;

  const destLabel = tripMeta
    ? `${t('toPrefix')} ${tripMeta.destination}`
    : routeEntry?.destination
      ? `${routeEntry.origin} ↔ ${routeEntry.destination}`
      : t('destinationUnavailable');

  const statusText =
    freshness === 'LIVE'
      ? t('statusLive')
      : freshness === 'AGING'
        ? t('statusAging')
        : freshness === 'STALE'
          ? t('statusStale')
          : t('statusUnknown');

  const confText =
    confidence.level === 'HIGH'
      ? t('confHigh')
      : confidence.level === 'MEDIUM'
        ? t('confMedium')
        : t('confLow');

  const confReason =
    confidence.level === 'HIGH'
      ? t('confReasonHigh')
      : freshness === 'LIVE'
        ? t('confReasonLiveLimited')
        : freshness === 'AGING' && hasLiveTu
          ? t('confReasonAgingTu')
          : freshness === 'STALE'
            ? t('confReasonStale')
            : t('confReasonIncomplete');

  return (
    <section
      aria-label={`Bus ${vehicle.routeId} details`}
      className="safe-bottom pointer-events-auto fixed inset-x-0 bottom-0 z-[35] max-h-[72vh] overflow-y-auto rounded-t-3xl border-t border-slate-200 bg-white/97 p-4 text-slate-900 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-20 sm:max-h-[calc(100vh-7rem)] sm:w-[366px] sm:rounded-2xl sm:border dark:border-slate-700/70 dark:bg-slate-950/97 dark:text-slate-100"
    >
      <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />

      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          {canGoBack && onBack && (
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
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="rounded-lg px-2 py-0.5 text-sm font-bold text-slate-950"
                style={{ backgroundColor: routeColor }}
              >
                {vehicle.routeId}
              </span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                  freshness === 'LIVE'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : freshness === 'AGING'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-600 dark:text-slate-300'
                }`}
                style={{
                  backgroundColor: `${fStyle.color}20`,
                  border: `1px ${fStyle.borderStyle} ${fStyle.color}`,
                }}
              >
                {statusText}
              </span>
              {dirBadge && (
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                  {dirBadge}
                </span>
              )}
            </div>

            <h2 className="mt-1.5 truncate text-base font-semibold text-slate-900 dark:text-slate-50">
              {destLabel}
            </h2>
            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              {tripMeta
                ? `${tripMeta.origin} → ${tripMeta.destination}`
                : t('directionUnavailable')}
              {routeChunk?.has_large_gap ? ' · Shape gap >1km flagged' : ''}
            </p>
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

      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-300">
            <Clock className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
            {t('lastReport')}
          </div>
          <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
            {formatAge(ageSec)}
          </div>
          <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
            {formatIstClock(vehicle.timestamp)} IST
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-300">
            <Gauge className="h-3 w-3 text-cyan-600 dark:text-cyan-400" />
            {t('speedLabel')}
          </div>
          <div className="mt-0.5 font-semibold text-amber-700 dark:text-amber-300">
            {vehicle.speedMps !== null
              ? `${(vehicle.speedMps * 3.6).toFixed(0)} km/h`
              : t('speedUnavailable')}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400">
            {vehicle.speedMps !== null ? t('fromLiveGps') : t('notInLiveFeed')}
          </div>
        </div>
      </div>

      <div
        className={`mt-2.5 flex items-start gap-2 rounded-xl px-3 py-2 text-[11px] ring-1 ${CONFIDENCE_STYLES[confidence.level]}`}
      >
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <div>
          <span className="font-bold">
            {t('confidenceLabel')}: {confText}
          </span>
          <span className="ml-1.5 opacity-95">{confReason}</span>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] dark:border-slate-800/80 dark:bg-slate-900/50">
        <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <MapPin className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
          {t('currentLocation')}
        </span>
        <span className="truncate font-medium text-slate-900 dark:text-slate-100">
          {currentStopName}
        </span>
      </div>

      <div className="mt-3.5">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
            {t('nextThreeStops')}
          </h3>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">
            {vehicle.vehicleLabel}
          </span>
        </div>

        {nextStops.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
            {t('dataUnavailable')}
          </div>
        ) : (
          <ol className="space-y-2">
            {nextStops.map((stop, idx) => (
              <li
                key={`${stop.stopId}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900/70"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 text-[10px] font-bold text-cyan-700 ring-1 ring-cyan-500/30 dark:text-cyan-300 dark:ring-cyan-400/30">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {stop.stopName}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-300">
                      <span>{stop.arrivalTimeIst} IST</span>
                      <span
                        className={`rounded px-1 text-[9px] font-bold ${
                          stop.source === 'LIVE_TRIP_UPDATE'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {stop.source === 'LIVE_TRIP_UPDATE' ? t('liveEtaTag') : t('schedEtaTag')}
                      </span>
                      {stop.delayLabel && (
                        <span className="text-slate-500 dark:text-slate-400">
                          {stop.delayLabel}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <span
                  className={`shrink-0 text-right text-xs font-bold ${
                    stop.isArriving
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-cyan-700 dark:text-cyan-300'
                  }`}
                >
                  {stop.isArriving ? t('arrivingAtStop') : stop.etaLabel}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="mt-3.5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onRideBus(vehicle)}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
        >
          <Navigation className="h-3.5 w-3.5" />
          {t('rideThisBus')}
        </button>
        <button
          type="button"
          onClick={() => onFocusBus(vehicle)}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-800 hover:border-cyan-500 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-cyan-400/50"
        >
          <Crosshair className="h-3.5 w-3.5" />
          {t('centerOnMap')}
        </button>
      </div>
    </section>
  );
}
