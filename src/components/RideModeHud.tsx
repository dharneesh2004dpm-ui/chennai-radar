import { Gauge, LogOut, Navigation } from 'lucide-react';
import { useLanguage } from '../contexts/language';
import { getNextThreeStops } from '../lib/eta';
import {
  classifyFreshness,
  formatAge,
  getFreshnessAgeSeconds,
  getFreshnessStyle,
} from '../lib/freshness';
import { getRouteColor } from '../lib/routeColors';
import type { LiveVehicle, ScheduleIndex } from '../types/transit';

interface RideModeHudProps {
  vehicle: LiveVehicle;
  scheduleIndex: ScheduleIndex | null;
  stopNames?: Map<string, string>;
  nowSec: number;
  onExit: () => void;
}

export function RideModeHud({
  vehicle,
  scheduleIndex,
  stopNames,
  nowSec,
  onExit,
}: RideModeHudProps) {
  const { t } = useLanguage();
  const freshness = classifyFreshness(vehicle.timestamp, nowSec);
  const fStyle = getFreshnessStyle(freshness);
  const ageSec = getFreshnessAgeSeconds(vehicle.timestamp, nowSec);
  const nextStops = getNextThreeStops(vehicle, scheduleIndex, nowSec);
  const nextStop = nextStops[0] ?? null;
  const nextStopLabel = nextStop
    ? (stopNames?.get(nextStop.stopId) ?? nextStop.stopName)
    : t('dataUnavailable');
  const routeColor = getRouteColor(vehicle.routeId);

  const statusText =
    freshness === 'LIVE'
      ? t('statusLive')
      : freshness === 'AGING'
        ? t('statusAging')
        : freshness === 'STALE'
          ? t('statusStale')
          : t('statusUnknown');

  return (
    <section
      aria-label="3D Ride This Bus navigation HUD"
      className="safe-bottom pointer-events-auto fixed inset-x-3 bottom-3 z-40 mx-auto max-w-lg rounded-2xl border border-cyan-500/40 bg-white/95 p-3.5 text-slate-900 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-4 sm:left-1/2 sm:w-[460px] sm:-translate-x-1/2 dark:border-cyan-400/40 dark:bg-slate-950/94 dark:text-slate-100"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-cyan-800 dark:bg-cyan-500/20 dark:text-cyan-300">
              <Navigation className="h-3 w-3" />
              {t('rideFollowBadge')}
            </span>
            <span
              className="rounded-md px-1.5 py-0.5 text-[11px] font-bold text-slate-950"
              style={{ backgroundColor: routeColor }}
            >
              {vehicle.routeId}
            </span>
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-bold"
              style={{
                color: fStyle.color,
                backgroundColor: `${fStyle.color}20`,
                border: `1px ${fStyle.borderStyle} ${fStyle.color}`,
              }}
            >
              {statusText}
            </span>
            <span className="text-[10px] text-slate-600 dark:text-slate-300">
              {formatAge(ageSec)}
            </span>
          </div>

          <div className="mt-2 flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-300">
                {t('nextStopLabel')}
              </div>
              <div className="truncate text-sm font-bold text-slate-900 dark:text-slate-50">
                {nextStopLabel}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-300">
                {t('etaLabel')}
              </div>
              <div
                className={`text-sm font-bold ${
                  nextStop?.isArriving
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-cyan-700 dark:text-cyan-300'
                }`}
              >
                {nextStop
                  ? nextStop.isArriving
                    ? t('arrivingAtStop')
                    : nextStop.etaLabel
                  : t('speedUnavailable')}
              </div>
            </div>
          </div>

          <div className="mt-1.5 flex items-center gap-3 text-[10.5px] text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1">
              <Gauge className="h-3 w-3 text-slate-400" />
              {t('speedLabel')}:{' '}
              <strong className="font-medium text-amber-700 dark:text-amber-300">
                {vehicle.speedMps !== null
                  ? `${(vehicle.speedMps * 3.6).toFixed(0)} km/h`
                  : t('speedUnavailable')}
              </strong>
            </span>
            <span className="truncate">{vehicle.vehicleLabel}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onExit}
          className="inline-flex min-h-[56px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-rose-500/50 bg-rose-500/15 px-4 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-500/25 dark:border-rose-400/60 dark:bg-rose-500/20 dark:text-rose-100 dark:hover:bg-rose-500/35 dark:hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          <span>{t('exitRideMode')}</span>
        </button>
      </div>
    </section>
  );
}
