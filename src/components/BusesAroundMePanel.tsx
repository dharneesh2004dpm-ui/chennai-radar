import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowLeft, LocateFixed, Loader2, MapPin, Navigation, X } from 'lucide-react';
import { useLanguage } from '../contexts/language';
import { formatEtaLabel } from '../lib/eta';
import {
  classifyFreshness,
  formatAge,
  getFreshnessAgeSeconds,
  getFreshnessStyle,
} from '../lib/freshness';
import { GEO_ERROR_MESSAGE_KEY, requestUserLocation, type UserGpsFix } from '../lib/geolocation';
import { haversineMeters, type LonLat } from '../lib/geo';
import { getRouteColor } from '../lib/routeColors';
import { fetchLiveFeed } from '../services/liveFeed';
import type { StopsIndexLoaded } from '../services/staticData';
import type { LiveVehicle, RouteIndexEntry } from '../types/transit';

interface BusesAroundMePanelProps {
  stopsLoaded: StopsIndexLoaded | null;
  routesById: Map<string, RouteIndexEntry>;
  userLocation: LonLat | null;
  nowSec: number;
  canGoBack?: boolean;
  onBack?: () => void;
  onLocationChange: (fix: UserGpsFix | null) => void;
  onSelectStop: (stopId: string, lon: number, lat: number) => void;
  onSelectBus: (vehicle: LiveVehicle) => void;
  onRideBus: (vehicle: LiveVehicle) => void;
  onClose: () => void;
}

type GeoState = 'idle' | 'loading' | 'granted' | 'denied' | 'error';

export function BusesAroundMePanel({
  stopsLoaded,
  routesById,
  userLocation,
  nowSec,
  canGoBack,
  onBack,
  onLocationChange,
  onSelectStop,
  onSelectBus,
  onRideBus,
  onClose,
}: BusesAroundMePanelProps) {
  const { t } = useLanguage();
  const [geoState, setGeoState] = useState<GeoState>(userLocation ? 'granted' : 'idle');
  const [geoErrorKey, setGeoErrorKey] = useState<
    'geoUnsupported' | 'geoDenied' | 'geoTimeout' | 'geoError' | null
  >(null);
  const [nearbyVehicles, setNearbyVehicles] = useState<LiveVehicle[]>([]);
  const [loadingBuses, setLoadingBuses] = useState(false);

  const loadNearby = useCallback(async (loc: LonLat): Promise<void> => {
    setLoadingBuses(true);
    try {
      const payload = await fetchLiveFeed({ near: { lat: loc.lat, lon: loc.lon, radiusKm: 2.0 } });
      setNearbyVehicles(payload.vehicles);
    } catch {
      setNearbyVehicles([]);
    } finally {
      setLoadingBuses(false);
    }
  }, []);

  useEffect(() => {
    if (userLocation) {
      void loadNearby(userLocation);
    }
  }, [userLocation, loadNearby]);

  const requestLocation = useCallback(async (): Promise<void> => {
    setGeoState('loading');
    setGeoErrorKey(null);
    const res = await requestUserLocation();
    if (!res.ok) {
      setGeoState(res.error === 'denied' ? 'denied' : 'error');
      setGeoErrorKey(GEO_ERROR_MESSAGE_KEY[res.error]);
      return;
    }
    onLocationChange(res.fix);
    setGeoState('granted');
  }, [onLocationChange]);

  const nearestStops = useMemo(() => {
    if (!userLocation || !stopsLoaded) return [];
    return stopsLoaded.list
      .map((stop) => ({
        stop,
        distM: haversineMeters(userLocation, { lat: stop.lat, lon: stop.lon }),
      }))
      .sort((a, b) => a.distM - b.distM)
      .slice(0, 6);
  }, [userLocation, stopsLoaded]);

  return (
    <section
      aria-label={t('homeAroundTitle')}
      className="safe-bottom pointer-events-auto fixed inset-x-0 bottom-0 z-[35] flex max-h-[80vh] flex-col overflow-hidden rounded-t-3xl border-t border-slate-200 bg-white/97 text-slate-900 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:top-20 sm:max-h-none sm:w-[400px] sm:rounded-2xl sm:border dark:border-slate-700/70 dark:bg-slate-950/97 dark:text-slate-100"
    >
      <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-slate-300 sm:hidden dark:bg-slate-700" />

      <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-3.5 py-3 dark:border-slate-800/80">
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
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
              <MapPin className="h-4 w-4 shrink-0" />
              <h2 className="truncate text-sm font-bold text-slate-900 dark:text-slate-50">
                {t('homeAroundTitle')}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              {t('nearestSubtitle')}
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

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {!userLocation ? (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center dark:border-slate-800 dark:bg-slate-900/65">
            <LocateFixed className="mx-auto mb-2.5 h-7 w-7 text-emerald-600 dark:text-emerald-400" />
            <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
              {t('nearestEmptyTitle')}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
              {t('nearestPrivacyNote')}
            </p>
            {(geoState === 'denied' || geoState === 'error') && geoErrorKey && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-left text-[11px] text-amber-800 dark:text-amber-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t(geoErrorKey)}</span>
              </div>
            )}
            <button
              type="button"
              onClick={requestLocation}
              disabled={geoState === 'loading'}
              className="mt-3.5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:opacity-60 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400"
            >
              {geoState === 'loading' ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t('findingLocation')}
                </>
              ) : (
                <>
                  <LocateFixed className="h-4 w-4" />
                  {t('findNearestBtn')}
                </>
              )}
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between px-1 text-[11px] text-slate-600 dark:text-slate-300">
              <span>
                {nearbyVehicles.length} live buses (≤2 km)
                {loadingBuses ? ` · ${t('feedLoading')}` : ''}
              </span>
              <button
                type="button"
                onClick={requestLocation}
                className="font-semibold text-cyan-700 hover:underline dark:text-cyan-400"
              >
                {t('updateGps')}
              </button>
            </div>

            {nearbyVehicles.length > 0 && (
              <div className="space-y-2">
                {nearbyVehicles.slice(0, 12).map((v) => {
                  const rMeta = routesById.get(v.routeId);
                  const freshness = classifyFreshness(v.timestamp, nowSec);
                  const fStyle = getFreshnessStyle(freshness);
                  const firstStop = v.nextStops[0];
                  const etaInfo = firstStop?.arrivalEpoch
                    ? formatEtaLabel(firstStop.arrivalEpoch - nowSec)
                    : null;
                  const dirText =
                    rMeta?.dirCount === 1
                      ? t('directionSingle')
                      : `${t('directionUnavailable').split(' (')[0]}`;

                  return (
                    <div
                      key={v.vehicleId}
                      className="rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="rounded px-1.5 py-0.5 text-[10.5px] font-bold text-slate-950"
                              style={{ backgroundColor: getRouteColor(v.routeId) }}
                            >
                              {v.routeId}
                            </span>
                            <span
                              className={`rounded px-1 py-0.5 text-[9.5px] font-bold ${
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
                              {freshness}
                            </span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-300">
                              {formatAge(getFreshnessAgeSeconds(v.timestamp, nowSec))}
                            </span>
                          </div>
                          <div className="mt-1 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {rMeta
                              ? `${rMeta.origin} → ${rMeta.destination}`
                              : t('destinationUnavailable')}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {v.vehicleLabel} · {dirText}
                          </div>
                        </div>
                        {etaInfo && (
                          <span
                            className={`shrink-0 text-xs font-bold ${
                              etaInfo.isArriving
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-cyan-700 dark:text-cyan-300'
                            }`}
                          >
                            {etaInfo.isArriving ? t('arrivingAtStop') : etaInfo.label}
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectBus(v)}
                          className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-800 hover:border-cyan-500 dark:border-slate-700/80 dark:bg-slate-950/60 dark:text-slate-200 dark:hover:border-cyan-400/50"
                        >
                          {t('detailsBtn')}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRideBus(v)}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-xl bg-cyan-600 px-2.5 text-[11px] font-bold text-white hover:bg-cyan-500 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
                        >
                          <Navigation className="h-3.5 w-3.5" />
                          {t('rideThisBus')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-1.5 pt-1">
              <div className="px-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t('nearestTitle')}
              </div>
              {nearestStops.map(({ stop, distM }) => (
                <button
                  key={stop.stopId}
                  type="button"
                  onClick={() => onSelectStop(stop.stopId, stop.lon, stop.lat)}
                  className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-left hover:border-cyan-500 dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-cyan-500/40"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {stop.name}
                    </div>
                    <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                      {stop.stopId} · {stop.routes.slice(0, 6).join(', ')}
                      {stop.routes.length > 6 ? ` +${stop.routes.length - 6}` : ''}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-lg bg-cyan-500/15 px-2 py-0.5 text-[10.5px] font-bold text-cyan-700 dark:text-cyan-300">
                    {Math.round(distM)} m
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
