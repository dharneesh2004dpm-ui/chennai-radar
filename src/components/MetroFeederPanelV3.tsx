import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Footprints,
  Loader2,
  Map as MapIcon,
  Search,
  TrainFront,
  X,
} from 'lucide-react';
import { useLanguage } from '../contexts/language';
import {
  DEFAULT_CATCH_BUFFER_MIN,
  estimateWalkMinutes,
  evaluateCatchStatus,
  formatEtaLabel,
} from '../lib/eta';
import { expandChennaiQuery } from '../lib/globalSearchV3';
import { getMetroLineColor, getRouteColor } from '../lib/routeColors';
import { fetchLiveFeed } from '../services/liveFeed';
import type { StopsIndexLoaded } from '../services/staticData';
import type { LiveVehicle, MetroStationV3 } from '../types/transit';

interface MetroFeederPanelV3Props {
  stations: MetroStationV3[];
  initialStationId: string;
  stopsLoaded: StopsIndexLoaded | null;
  nowSec: number;
  canGoBack?: boolean;
  onBack?: () => void;
  onClose: () => void;
  onSelectStationOnMap: (station: MetroStationV3) => void;
  onSelectBus: (vehicle: LiveVehicle) => void;
}

export function MetroFeederPanelV3({
  stations,
  initialStationId,
  stopsLoaded,
  nowSec,
  canGoBack,
  onBack,
  onClose,
  onSelectStationOnMap,
  onSelectBus,
}: MetroFeederPanelV3Props) {
  const { t } = useLanguage();
  const [selectedId, setSelectedId] = useState(initialStationId || 'guindy');
  const [stationQuery, setStationQuery] = useState('');
  const [nearbyVehicles, setNearbyVehicles] = useState<LiveVehicle[]>([]);
  const [loading, setLoading] = useState(false);

  const selectedStation = useMemo(
    () => stations.find((s) => s.stop_id === selectedId) ?? stations[0] ?? null,
    [stations, selectedId],
  );

  const filteredStations = useMemo(() => {
    const terms = expandChennaiQuery(stationQuery);
    if (terms.length === 0) return stations;
    return stations.filter((st) => {
      const hay =
        `${st.name} ${st.name_ta ?? ''} ${st.stop_id} ${st.lines.join(' ')}`.toLowerCase();
      return terms.some((term) => hay.includes(term));
    });
  }, [stations, stationQuery]);

  const loadStationBuses = useCallback(async (st: MetroStationV3): Promise<void> => {
    setLoading(true);
    try {
      const payload = await fetchLiveFeed({ near: { lat: st.lat, lon: st.lon, radiusKm: 2.5 } });
      setNearbyVehicles(payload.vehicles);
    } catch {
      setNearbyVehicles([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedStation) {
      void loadStationBuses(selectedStation);
    }
  }, [selectedStation, loadStationBuses]);

  return (
    <section
      aria-label={t('homeMetroTitle')}
      className="safe-bottom pointer-events-auto fixed inset-x-0 bottom-0 z-[35] flex max-h-[82vh] flex-col overflow-hidden rounded-t-3xl border-t border-slate-200 bg-white/97 text-slate-900 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:top-20 sm:max-h-none sm:w-[405px] sm:rounded-2xl sm:border dark:border-slate-700/70 dark:bg-slate-950/97 dark:text-slate-100"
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
            <div className="flex items-center gap-2 text-violet-700 dark:text-violet-300">
              <TrainFront className="h-4 w-4 shrink-0" />
              <h2 className="truncate text-sm font-bold text-slate-900 dark:text-slate-50">
                {t('homeMetroTitle')}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              {stations.length} {t('stationsWord')} · 500 m feeder check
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

      {/* Station picker */}
      <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800/70">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={stationQuery}
            onChange={(e) => setStationQuery(e.target.value)}
            placeholder={t('pickStationPlaceholder')}
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-cyan-400"
          />
        </div>

        <select
          aria-label="Select CMRL Metro station"
          value={selectedStation?.stop_id ?? ''}
          onChange={(e) => setSelectedId(e.target.value)}
          className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-cyan-400"
        >
          {filteredStations.map((st) => (
            <option key={st.stop_id} value={st.stop_id}>
              {st.name} {st.name_ta ? `(${st.name_ta})` : ''} · {st.feeders.length} stops
            </option>
          ))}
        </select>

        {selectedStation && (
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {selectedStation.lines.map((line) => (
                <span
                  key={line}
                  className="rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-slate-950"
                  style={{ backgroundColor: getMetroLineColor(line) }}
                >
                  {line}
                </span>
              ))}
              {loading && (
                <Loader2 className="ml-1 h-3.5 w-3.5 animate-spin text-cyan-600 dark:text-cyan-400" />
              )}
            </div>
            <button
              type="button"
              onClick={() => onSelectStationOnMap(selectedStation)}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-cyan-600/35 bg-cyan-500/10 px-2.5 text-[10.5px] font-semibold text-cyan-800 hover:bg-cyan-500/20 dark:border-cyan-500/40 dark:text-cyan-300"
            >
              <MapIcon className="h-3 w-3" />
              {t('viewOnMap')}
            </button>
          </div>
        )}
      </div>

      <div className="border-b border-amber-500/25 bg-amber-500/10 px-4 py-1.5 text-[10px] text-amber-800 dark:border-slate-800/70 dark:bg-amber-500/5 dark:text-amber-200">
        {t('walkDisclaimer')}
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {!selectedStation || selectedStation.feeders.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300">
            {t('noFeedersFound')}
          </div>
        ) : (
          selectedStation.feeders.map(([stopId, distM]) => {
            const stopEntry = stopsLoaded?.byId.get(stopId);
            const walkMin = estimateWalkMinutes(distM);

            const approaching = nearbyVehicles
              .map((v) => {
                const stu = v.nextStops.find(
                  (s) =>
                    s.stopId === stopId &&
                    s.arrivalEpoch !== null &&
                    s.arrivalEpoch >= nowSec - 120,
                );
                if (!stu || stu.arrivalEpoch === null) return null;
                const eta = formatEtaLabel(stu.arrivalEpoch - nowSec);
                return { v, eta };
              })
              .filter((x): x is { v: LiveVehicle; eta: ReturnType<typeof formatEtaLabel> } =>
                Boolean(x),
              )
              .sort((a, b) => (a.eta.etaMin ?? 999) - (b.eta.etaMin ?? 999))
              .slice(0, 3);

            return (
              <div
                key={stopId}
                className="rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/65"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                      {stopEntry?.name ?? stopId}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-300">
                      <span className="font-mono">{stopId}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-0.5 text-cyan-700 dark:text-cyan-300">
                        <Footprints className="h-3 w-3" />
                        {Math.round(distM)} m approx. (~{walkMin}m)
                      </span>
                    </div>
                  </div>
                </div>

                {approaching.length === 0 ? (
                  <p className="mt-2 rounded-lg bg-white px-2.5 py-1.5 text-[10px] text-slate-600 dark:bg-slate-950/60 dark:text-slate-300">
                    {stopEntry && stopEntry.routes.length > 0
                      ? `${t('noApproachingEta')} ${stopEntry.routes.slice(0, 5).join(', ')}`
                      : t('noData')}
                  </p>
                ) : (
                  <div className="mt-2 space-y-1.5">
                    {approaching.map(({ v, eta }) => {
                      const catchEval = evaluateCatchStatus(
                        eta.etaMin,
                        walkMin,
                        DEFAULT_CATCH_BUFFER_MIN,
                      );
                      const isCatch = catchEval.status === 'CAN_CATCH';
                      return (
                        <button
                          key={`${stopId}-${v.vehicleId}`}
                          type="button"
                          onClick={() => onSelectBus(v)}
                          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-left hover:border-cyan-500 dark:border-slate-800/80 dark:bg-slate-950/75 dark:hover:border-cyan-500/40"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-bold text-slate-950"
                              style={{ backgroundColor: getRouteColor(v.routeId) }}
                            >
                              {v.routeId}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                              {eta.isArriving ? t('arrivingAtStop') : eta.label}
                            </span>
                            <span className="text-[9.5px] text-emerald-700 dark:text-emerald-300">
                              {t('liveEtaTag')}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-bold ring-1 ${
                              isCatch
                                ? 'bg-emerald-500/15 text-emerald-800 ring-emerald-500/40 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-800 ring-rose-500/40 dark:text-rose-300'
                            }`}
                          >
                            {isCatch ? t('canCatch') : t('willMiss')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
