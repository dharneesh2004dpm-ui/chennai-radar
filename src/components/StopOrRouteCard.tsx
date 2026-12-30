import { useMemo } from 'react';
import { ArrowLeft, Bus, Clock, MapPin, Navigation, X } from 'lucide-react';
import { useLanguage } from '../contexts/language';
import { formatEtaLabel } from '../lib/eta';
import {
  classifyFreshness,
  formatAge,
  formatIstClock,
  getFreshnessAgeSeconds,
} from '../lib/freshness';
import { findApproachingBusesForStop } from '../lib/geolocation';
import { haversineMeters, type LonLat } from '../lib/geo';
import { getRouteColor } from '../lib/routeColors';
import type { LiveVehicle, RouteIndexEntry, StopIndexEntry } from '../types/transit';

interface StopOrRouteCardProps {
  mode: 'stop' | 'route';
  stop: StopIndexEntry | null;
  routeEntry: RouteIndexEntry | null;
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
}

/**
 * Clean commuter-first "Next buses here" card for either a tapped MTC bus stop
 * or a selected bus route (e.g. MTC 515P), always offering Back + clear countdowns.
 */
export function StopOrRouteCard({
  mode,
  stop,
  routeEntry,
  vehicles,
  userLocation,
  nowSec,
  canGoBack,
  onBack,
  onClose,
  onSelectRoute,
  onClearRoute,
  onSelectBus,
  onRideBus,
}: StopOrRouteCardProps) {
  const { t } = useLanguage();

  const stopArrivals = useMemo(() => {
    if (mode !== 'stop' || !stop) return [];
    return findApproachingBusesForStop(stop.stopId, vehicles, nowSec, 8);
  }, [mode, stop, vehicles, nowSec]);

  const routeVehicles = useMemo(() => {
    if (mode !== 'route' || !routeEntry) return [];
    return vehicles
      .filter((v) => v.routeId === routeEntry.id)
      .map((v) => {
        const freshness = classifyFreshness(v.timestamp, nowSec);
        const firstStop = v.nextStops.find(
          (s) => s.arrivalEpoch !== null && s.arrivalEpoch >= nowSec - 90,
        );
        const eta =
          firstStop?.arrivalEpoch != null ? formatEtaLabel(firstStop.arrivalEpoch - nowSec) : null;
        return {
          vehicle: v,
          freshness,
          eta,
          source: freshness === 'LIVE' || freshness === 'AGING' ? 'LIVE' : 'SCHED',
          ageSec: getFreshnessAgeSeconds(v.timestamp, nowSec),
        };
      })
      .sort((a, b) => (a.eta?.etaMin ?? 999) - (b.eta?.etaMin ?? 999));
  }, [mode, routeEntry, vehicles, nowSec]);

  const distM =
    mode === 'stop' && stop && userLocation
      ? Math.round(haversineMeters(userLocation, { lat: stop.lat, lon: stop.lon }))
      : null;

  const liveCount = routeVehicles.filter(
    (x) => x.freshness === 'LIVE' || x.freshness === 'AGING',
  ).length;
  const routeColor = routeEntry ? getRouteColor(routeEntry.id) : '#22d3ee';

  return (
    <section
      aria-label={mode === 'stop' ? (stop?.name ?? t('nextBusesHere')) : `Route ${routeEntry?.id}`}
      className="safe-bottom pointer-events-auto fixed inset-x-0 bottom-0 z-[35] flex max-h-[72vh] flex-col overflow-hidden rounded-t-3xl border-t border-slate-700/75 bg-slate-950/97 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-20 sm:max-h-[calc(100vh-7rem)] sm:w-[372px] sm:rounded-2xl sm:border"
    >
      <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-slate-700 sm:hidden" />

      <div className="flex items-start justify-between gap-2 border-b border-slate-800/80 px-3.5 py-3">
        <div className="flex min-w-0 items-start gap-2">
          {canGoBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label={t('backBtn')}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900 text-slate-100 hover:border-cyan-400/60"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0">
            {mode === 'stop' && stop ? (
              <>
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-300">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('nextBusesHere')}</span>
                  {distM !== null && (
                    <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-200">
                      {distM} m
                    </span>
                  )}
                </div>
                <h2 className="mt-0.5 truncate text-sm font-bold text-slate-50">{stop.name}</h2>
                <p className="font-mono text-[10px] text-slate-400">{stop.stopId}</p>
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
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">
                    {routeEntry.dirCount === 1 ? t('directionSingle') : t('twoWayLabel')}
                  </span>
                </div>
                <h2 className="mt-1 truncate text-xs font-semibold text-slate-100">
                  {routeEntry.origin} ↔ {routeEntry.destination}
                </h2>
                <p className="text-[10.5px] text-slate-300">
                  {routeVehicles.length} active · {liveCount} {t('liveShort')}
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
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-700/70 text-slate-200 hover:border-slate-500 hover:text-white"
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
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1 text-[10.5px] font-bold text-slate-100 transition hover:border-cyan-400/60 hover:text-cyan-300"
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: getRouteColor(rid) }}
                    />
                    {rid}
                  </button>
                ))}
                {stop.routes.length > 14 && (
                  <span className="inline-flex items-center px-1.5 text-[10px] text-slate-400">
                    +{stop.routes.length - 14}
                  </span>
                )}
              </div>
            )}

            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              {t('nextBusesHere')}
            </div>

            {stopArrivals.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900/55 p-3.5 text-center text-xs text-slate-300">
                {t('noLiveEtaHere')}
              </div>
            ) : (
              <ul className="space-y-2">
                {stopArrivals.map((item) => (
                  <li key={`${stop.stopId}-${item.vehicle.vehicleId}`}>
                    <button
                      type="button"
                      onClick={() => onSelectBus(item.vehicle)}
                      className="flex min-h-[50px] w-full items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/75 px-3 py-2 text-left transition hover:border-cyan-400/50"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-slate-950"
                          style={{ backgroundColor: getRouteColor(item.routeId) }}
                        >
                          {item.routeId}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-100">
                            {item.vehicle.vehicleLabel}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {formatIstClock(item.arrivalEpoch)} IST
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div
                          className={`text-xs font-bold ${
                            item.isArriving ? 'text-emerald-400' : 'text-cyan-300'
                          }`}
                        >
                          {item.isArriving ? t('arrivingAtStop') : item.etaLabel}
                        </div>
                        <span
                          className={`inline-block rounded px-1 text-[9px] font-bold ${
                            item.source === 'LIVE'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {item.source === 'LIVE' ? t('statusLive') : t('statusSchedule')}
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
            {routeVehicles.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900/55 p-3.5 text-center text-xs text-slate-300">
                {t('noActiveBuses')}
              </div>
            ) : (
              <ul className="space-y-2">
                {routeVehicles.slice(0, 10).map(({ vehicle, eta, source, ageSec }) => (
                  <li
                    key={vehicle.vehicleId}
                    className="rounded-xl border border-slate-800 bg-slate-900/75 p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Bus className="h-4 w-4 shrink-0" style={{ color: routeColor }} />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-100">
                            {vehicle.vehicleLabel}
                          </div>
                          <div className="flex items-center gap-1 text-[10px] text-slate-400">
                            <Clock className="h-3 w-3" />
                            <span>{formatAge(ageSec)}</span>
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-xs font-bold text-cyan-300">
                          {eta ? (eta.isArriving ? t('arrivingAtStop') : eta.label) : t('noData')}
                        </div>
                        <span
                          className={`inline-block rounded px-1 text-[9px] font-bold ${
                            source === 'LIVE'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {source === 'LIVE' ? t('statusLive') : t('statusSchedule')}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectBus(vehicle)}
                        className="min-h-[44px] flex-1 rounded-xl border border-slate-700/80 bg-slate-950/70 px-2.5 text-[11px] font-semibold text-slate-200 hover:border-cyan-400/50"
                      >
                        {t('detailsBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRideBus(vehicle)}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-cyan-500 px-2.5 text-[11px] font-bold text-slate-950 hover:bg-cyan-400"
                      >
                        <Navigation className="h-3.5 w-3.5" />
                        {t('rideThisBus')}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <button
              type="button"
              onClick={onClearRoute}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900 px-3 text-xs font-semibold text-slate-200 hover:border-rose-400/60 hover:text-rose-200"
            >
              <X className="h-3.5 w-3.5" />
              {t('clearRouteBtn')} (MTC {routeEntry.id})
            </button>
          </>
        )}
      </div>
    </section>
  );
}
