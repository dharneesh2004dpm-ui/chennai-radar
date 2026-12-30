import { useCallback, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Bus,
  ChevronUp,
  Footprints,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  Route,
  TrainFront,
} from 'lucide-react';
import { useLanguage } from '../contexts/language';
import { GEO_ERROR_MESSAGE_KEY, requestUserLocation } from '../lib/geolocation';
import { expandChennaiQuery } from '../lib/globalSearchV3';
import {
  formatJourneyStepText,
  planCityJourneys,
  type JourneyOptionV3,
  type PlacePickV3,
} from '../lib/plannerV3';
import { getRouteColor } from '../lib/routeColors';
import type { RouteGraphLoaded, StopsIndexLoaded } from '../services/staticData';
import type { MetroStationV3 } from '../types/transit';

export interface GoSomewhereState {
  fromQuery: string;
  toQuery: string;
  fromPick: PlacePickV3 | null;
  toPick: PlacePickV3 | null;
}

interface GoSomewherePanelProps {
  state: GoSomewhereState;
  onChangeState: (next: GoSomewhereState) => void;
  stopsLoaded: StopsIndexLoaded | null;
  graphLoaded: RouteGraphLoaded | null;
  loadingData: boolean;
  metroStations: MetroStationV3[];
  onMinimize: () => void;
  onClearSearch: () => void;
  onUserLocationFix: (lat: number, lon: number, accuracyM: number | null) => void;
  onViewRouteOnMap: (routeId: string, lon: number, lat: number) => void;
}

function searchPlaces(
  query: string,
  metroStations: MetroStationV3[],
  stopsLoaded: StopsIndexLoaded | null,
): PlacePickV3[] {
  const terms = expandChennaiQuery(query);
  const picks: PlacePickV3[] = [];

  for (const st of metroStations) {
    const hay = `${st.name} ${st.name_ta ?? ''} ${st.stop_id} metro`.toLowerCase();
    if (terms.length === 0 || terms.some((term) => hay.includes(term))) {
      picks.push({
        id: `metro:${st.stop_id}`,
        label: st.name_ta ? `${st.name} (${st.name_ta}) Metro` : `${st.name} Metro`,
        sublabel: `CMRL ${st.lines.map((l) => l.toUpperCase()).join(' / ')}`,
        kind: 'metro',
        lat: st.lat,
        lon: st.lon,
        metroStationId: st.stop_id,
        lines: st.lines,
      });
    }
  }

  if (stopsLoaded && terms.length > 0) {
    const stopHits: Array<{ pick: PlacePickV3; routeCnt: number }> = [];
    for (const s of stopsLoaded.list) {
      const hay = `${s.name} ${s.stopId}`.toLowerCase();
      if (terms.some((term) => hay.includes(term))) {
        stopHits.push({
          routeCnt: s.routes.length,
          pick: {
            id: `stop:${s.stopId}`,
            label: s.name,
            sublabel: `${s.stopId} · ${s.routes.length} routes`,
            kind: 'stop',
            lat: s.lat,
            lon: s.lon,
            stopId: s.stopId,
          },
        });
      }
      if (stopHits.length >= 30) break;
    }
    stopHits.sort((a, b) => b.routeCnt - a.routeCnt);
    picks.push(...stopHits.slice(0, 10).map((x) => x.pick));
  }

  return picks.slice(0, 14);
}

const PRESETS = [
  { label: 'Guindy → Velachery', fromId: 'metro:guindy', toId: 'stop:SM8651' },
  { label: 'Airport → Velachery', fromId: 'metro:airport', toId: 'stop:SM8651' },
  { label: 'Guindy → T. Nagar', fromId: 'metro:guindy', toId: 'stop:S01030' },
  { label: 'Central → Thiruvanmiyur', fromId: 'metro:central', toId: 'stop:S02587' },
];

export function GoSomewherePanel({
  state,
  onChangeState,
  stopsLoaded,
  graphLoaded,
  loadingData,
  metroStations,
  onMinimize,
  onClearSearch,
  onUserLocationFix,
  onViewRouteOnMap,
}: GoSomewherePanelProps) {
  const { lang, t } = useLanguage();
  const { fromQuery, toQuery, fromPick, toPick } = state;
  const [activeField, setActiveField] = useState<'from' | 'to' | null>(null);
  const [locatingFrom, setLocatingFrom] = useState(false);
  const [gpsErrorKey, setGpsErrorKey] = useState<
    'geoUnsupported' | 'geoDenied' | 'geoTimeout' | 'geoError' | null
  >(null);

  // Auto-resolve default Guindy / Velachery picks once indexes load (if user hasn't picked)
  const effectiveFromPick = useMemo<PlacePickV3 | null>(() => {
    if (fromPick) return fromPick;
    if (fromQuery.toLowerCase() !== 'guindy') return null;
    const g = metroStations.find((s) => s.stop_id === 'guindy');
    return g
      ? {
          id: `metro:${g.stop_id}`,
          label: g.name_ta ? `${g.name} (${g.name_ta}) Metro` : `${g.name} Metro`,
          sublabel: `CMRL ${g.lines.map((l) => l.toUpperCase()).join(' / ')}`,
          kind: 'metro',
          lat: g.lat,
          lon: g.lon,
          metroStationId: g.stop_id,
          lines: g.lines,
        }
      : null;
  }, [fromPick, fromQuery, metroStations]);

  const effectiveToPick = useMemo<PlacePickV3 | null>(() => {
    if (toPick) return toPick;
    if (!stopsLoaded || toQuery.toLowerCase() !== 'velachery') return null;
    const vel = stopsLoaded.byId.get('SM8651');
    return vel
      ? {
          id: `stop:${vel.stopId}`,
          label: vel.name,
          sublabel: `${vel.stopId} · ${vel.routes.length} routes`,
          kind: 'stop',
          lat: vel.lat,
          lon: vel.lon,
          stopId: vel.stopId,
        }
      : null;
  }, [toPick, stopsLoaded, toQuery]);

  const fromSuggestions = useMemo(
    () => (activeField === 'from' ? searchPlaces(fromQuery, metroStations, stopsLoaded) : []),
    [activeField, fromQuery, metroStations, stopsLoaded],
  );
  const toSuggestions = useMemo(
    () => (activeField === 'to' ? searchPlaces(toQuery, metroStations, stopsLoaded) : []),
    [activeField, toQuery, metroStations, stopsLoaded],
  );

  const options = useMemo<JourneyOptionV3[]>(() => {
    if (!effectiveFromPick || !effectiveToPick || !stopsLoaded || !graphLoaded) return [];
    return planCityJourneys(
      effectiveFromPick,
      effectiveToPick,
      stopsLoaded.list,
      stopsLoaded.byId,
      metroStations,
      graphLoaded.data,
      graphLoaded.invertedStopToPatterns,
    );
  }, [effectiveFromPick, effectiveToPick, stopsLoaded, graphLoaded, metroStations]);

  const handleUseCurrentLocation = useCallback(async (): Promise<void> => {
    setLocatingFrom(true);
    setGpsErrorKey(null);
    const res = await requestUserLocation();
    setLocatingFrom(false);
    if (!res.ok) {
      setGpsErrorKey(GEO_ERROR_MESSAGE_KEY[res.error]);
      return;
    }
    const { lat, lon, accuracyM } = res.fix;
    onUserLocationFix(lat, lon, accuracyM);
    const gpsLabel = t('currentLocationLabel');
    const gpsPick: PlacePickV3 = {
      id: 'gps:current',
      label: gpsLabel,
      sublabel: accuracyM ? `GPS ±${accuracyM} m` : 'Live GPS',
      kind: 'gps',
      lat,
      lon,
    };
    onChangeState({ ...state, fromQuery: gpsLabel, fromPick: gpsPick });
    setActiveField(null);
  }, [onChangeState, onUserLocationFix, state, t]);

  const applyPreset = (fromId: string, toId: string): void => {
    const resolve = (id: string): PlacePickV3 | null => {
      if (id.startsWith('metro:')) {
        const sid = id.slice(6);
        const st = metroStations.find((s) => s.stop_id === sid);
        if (!st) return null;
        return {
          id,
          label: st.name_ta ? `${st.name} (${st.name_ta}) Metro` : `${st.name} Metro`,
          sublabel: `CMRL ${st.lines.map((l) => l.toUpperCase()).join(' / ')}`,
          kind: 'metro',
          lat: st.lat,
          lon: st.lon,
          metroStationId: st.stop_id,
          lines: st.lines,
        };
      }
      if (stopsLoaded) {
        const sid = id.slice(5);
        const st = stopsLoaded.byId.get(sid);
        if (!st) return null;
        return {
          id,
          label: st.name,
          sublabel: `${st.stopId} · ${st.routes.length} routes`,
          kind: 'stop',
          lat: st.lat,
          lon: st.lon,
          stopId: st.stopId,
        };
      }
      return null;
    };
    const f = resolve(fromId);
    const tPlace = resolve(toId);
    onChangeState({
      fromQuery: f?.label ?? fromQuery,
      fromPick: f ?? fromPick,
      toQuery: tPlace?.label ?? toQuery,
      toPick: tPlace ?? toPick,
    });
    setGpsErrorKey(null);
    setActiveField(null);
  };

  const getBadge = (kind: JourneyOptionV3['kind']) => {
    if (kind === 'DIRECT_BUS') {
      return {
        label: t('kindDirect'),
        className: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/35',
      };
    }
    if (kind === 'METRO_PLUS_BUS') {
      return {
        label: t('kindMetroBus'),
        className: 'bg-cyan-500/15 text-cyan-300 ring-cyan-500/35',
      };
    }
    return {
      label: t('kindTransfer'),
      className: 'bg-amber-500/15 text-amber-300 ring-amber-500/35',
    };
  };

  return (
    <section
      aria-label={t('homeGoTitle')}
      className="safe-bottom pointer-events-auto fixed inset-x-0 bottom-0 z-[35] flex max-h-[82vh] flex-col overflow-hidden rounded-t-3xl border-t border-slate-700/70 bg-slate-950/97 shadow-2xl backdrop-blur-xl sm:inset-x-auto sm:bottom-4 sm:right-4 sm:top-20 sm:max-h-none sm:w-[412px] sm:rounded-2xl sm:border"
    >
      <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-slate-700 sm:hidden" />

      <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-cyan-300">
            <Route className="h-4 w-4 shrink-0" />
            <h2 className="truncate text-sm font-bold text-slate-50">{t('homeGoTitle')}</h2>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-300">{t('plannerSubtitle')}</p>
        </div>
        <button
          type="button"
          onClick={onMinimize}
          aria-expanded="true"
          aria-label={`Collapse ${t('homeGoTitle')}`}
          title="Collapse (keeps your search)"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-700/70 text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-300"
        >
          <ChevronUp className="h-5 w-5" />
        </button>
      </div>

      {/* Autocomplete From / To */}
      <div className="space-y-2 border-b border-slate-800/70 p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="relative">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                  {t('fromLabel')}
                </label>
                <button
                  type="button"
                  onClick={() => void handleUseCurrentLocation()}
                  disabled={locatingFrom}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-1.5 text-[10.5px] font-semibold text-sky-300 transition hover:bg-sky-500/10 hover:text-sky-200 disabled:opacity-60"
                >
                  {locatingFrom ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <LocateFixed className="h-3 w-3" />
                  )}
                  <span className="truncate">{t('useCurrentLocation')}</span>
                </button>
              </div>
              <input
                type="text"
                value={fromQuery}
                onFocus={() => setActiveField('from')}
                onChange={(e) => {
                  onChangeState({ ...state, fromQuery: e.target.value, fromPick: null });
                  setGpsErrorKey(null);
                  setActiveField('from');
                }}
                placeholder={t('pickFromPlaceholder')}
                className="mt-0.5 min-h-[44px] w-full rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none"
              />
              {activeField === 'from' && (
                <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-52 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950 p-1 shadow-2xl">
                  <li>
                    <button
                      type="button"
                      onClick={() => void handleUseCurrentLocation()}
                      disabled={locatingFrom}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-lg bg-sky-500/10 px-2.5 py-2 text-left text-xs font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-60"
                    >
                      {locatingFrom ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-300" />
                      ) : (
                        <LocateFixed className="h-4 w-4 shrink-0 text-sky-400" />
                      )}
                      <span className="truncate">{t('useCurrentLocation')}</span>
                    </button>
                  </li>
                  {fromSuggestions.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeState({ ...state, fromPick: p, fromQuery: p.label });
                          setGpsErrorKey(null);
                          setActiveField(null);
                        }}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-100 hover:bg-slate-800"
                      >
                        <span className="truncate font-medium">{p.label}</span>
                        <span className="shrink-0 text-[10px] text-slate-400">{p.sublabel}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {gpsErrorKey && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{t(gpsErrorKey)}</span>
              </div>
            )}

            <div className="relative">
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                {t('toLabel')}
              </label>
              <input
                type="text"
                value={toQuery}
                onFocus={() => setActiveField('to')}
                onChange={(e) => {
                  onChangeState({ ...state, toQuery: e.target.value, toPick: null });
                  setActiveField('to');
                }}
                placeholder={t('pickToPlaceholder')}
                className="mt-0.5 min-h-[44px] w-full rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none"
              />
              {activeField === 'to' && toSuggestions.length > 0 && (
                <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950 p-1 shadow-2xl">
                  {toSuggestions.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeState({ ...state, toPick: p, toQuery: p.label });
                          setActiveField(null);
                        }}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-100 hover:bg-slate-800"
                      >
                        <span className="truncate font-medium">{p.label}</span>
                        <span className="shrink-0 text-[10px] text-slate-400">{p.sublabel}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              onChangeState({
                fromPick: effectiveToPick,
                fromQuery: toQuery,
                toPick: effectiveFromPick,
                toQuery: fromQuery,
              });
              setActiveField(null);
            }}
            aria-label={t('swapLabel')}
            className="mt-7 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900 text-slate-200 hover:border-cyan-400/50 hover:text-cyan-300"
          >
            <ArrowLeftRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset.fromId, preset.toId)}
                className="min-h-[34px] rounded-lg bg-slate-900 px-2 py-1 text-[10px] font-medium text-slate-200 ring-1 ring-slate-700/70 transition hover:text-cyan-300"
              >
                {preset.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              onClearSearch();
              setGpsErrorKey(null);
              setActiveField(null);
            }}
            className="min-h-[34px] px-2 text-[10.5px] font-semibold text-slate-400 underline-offset-2 transition hover:text-rose-300 hover:underline"
          >
            {t('clearSearchLabel')}
          </button>
        </div>
      </div>

      <div className="border-b border-slate-800/70 bg-amber-500/5 px-4 py-1.5 text-[10px] text-amber-200">
        {t('plannerDisclaimer')}
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {loadingData || !stopsLoaded || !graphLoaded ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-300">
            <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
            <span>{t('loadingSchedules')}</span>
          </div>
        ) : options.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-center text-xs text-slate-300">
            {t('plannerEmpty')}
          </div>
        ) : (
          options.map((opt) => {
            const badge = getBadge(opt.kind);
            const firstBus = opt.legs.find((l) => l.mode === 'bus' && l.routeId);
            return (
              <div key={opt.id} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1 ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-xs font-bold text-slate-100">{opt.summaryTitle}</span>
                    </div>
                    <div className="mt-1 text-[10.5px] text-slate-300">
                      {opt.transfers === 0
                        ? t('noTransfer')
                        : `${opt.transfers} transfer${opt.transfers > 1 ? 's' : ''}`}{' '}
                      · {opt.totalWalkM} m approx.
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-bold text-cyan-300">~{opt.totalDurationMin}m</div>
                    <div className="text-[9.5px] text-slate-300">{t('estTotal')}</div>
                  </div>
                </div>

                <div className="mt-2.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {t('stepInstructionsTitle')}
                </div>
                <ol className="mt-1 space-y-1.5 border-t border-slate-800/70 pt-2">
                  {opt.legs.map((leg, idx) => (
                    <li
                      key={`${opt.id}-leg-${idx}`}
                      className="flex items-start gap-2 text-[11px] leading-snug text-slate-100"
                    >
                      {leg.mode === 'walk' ? (
                        <Footprints className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300" />
                      ) : leg.mode === 'metro' ? (
                        <TrainFront className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
                      ) : (
                        <Bus
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          style={{ color: getRouteColor(leg.routeLabel) }}
                        />
                      )}
                      <span className="break-words">{formatJourneyStepText(leg, lang)}</span>
                    </li>
                  ))}
                </ol>

                {firstBus?.routeId && (
                  <button
                    type="button"
                    onClick={() => onViewRouteOnMap(firstBus.routeId!, firstBus.lon, firstBus.lat)}
                    className="mt-2.5 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-[11px] font-semibold text-cyan-300 transition hover:bg-cyan-500/20"
                  >
                    <MapIcon className="h-3.5 w-3.5" />
                    <span>{t('viewOnMap')}</span>
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
