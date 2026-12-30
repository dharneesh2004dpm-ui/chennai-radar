import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bug,
  ChevronDown,
  Home,
  Languages,
  Loader2,
  Map as MapIcon,
  MapPin,
  Moon,
  RotateCcw,
  Route,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { BusDetailsPanelV3 } from './components/BusDetailsPanelV3';
import { BusesAroundMePanel } from './components/BusesAroundMePanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeedHealthPill } from './components/FeedHealthPill';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { GoSomewherePanel, type GoSomewhereState } from './components/GoSomewherePanel';
import { HomeScreen } from './components/HomeScreen';
import { MapDock } from './components/MapDock';
import { MapViewV3, type MapFocusTarget } from './components/MapViewV3';
import { MetroFeederPanelV3 } from './components/MetroFeederPanelV3';
import { RideModeHud } from './components/RideModeHud';
import { StopOrRouteCard } from './components/StopOrRouteCard';
import { LanguageProvider } from './contexts/LanguageContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { useLanguage } from './contexts/language';
import { useTheme } from './contexts/theme';
import { summarizeVehicleFreshness } from './lib/freshness';
import {
  findNearestStopAndNextBus,
  GEO_ERROR_MESSAGE_KEY,
  requestUserLocation,
  type NearestStopSnapshot,
} from './lib/geolocation';
import type { LonLat } from './lib/geo';
import type { GlobalSearchItemV3 } from './lib/globalSearchV3';
import { fetchLiveFeed, POLL_INTERVAL_MS } from './services/liveFeed';
import {
  loadBootData,
  loadRouteChunk,
  loadRouteGraph,
  loadStopsIndex,
  type RouteGraphLoaded,
  type StopsIndexLoaded,
} from './services/staticData';
import type { BootDataV3, LiveFeedPayload, LiveVehicle, RouteChunkV3 } from './types/transit';

type ScreenMode = 'home' | 'map';
type DrawerMode = 'none' | 'go' | 'around' | 'metro' | 'bus' | 'stop' | 'route';

const DEFAULT_GO_STATE: GoSomewhereState = {
  fromQuery: 'Guindy',
  toQuery: 'Velachery',
  fromPick: null,
  toPick: null,
};

function ChennaiRadarV3App() {
  const { lang, toggleLang, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [bootData, setBootData] = useState<BootDataV3 | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const [stopsLoaded, setStopsLoaded] = useState<StopsIndexLoaded | null>(null);
  const [graphLoaded, setGraphLoaded] = useState<RouteGraphLoaded | null>(null);
  const [loadingLazy, setLoadingLazy] = useState(false);

  const [screen, setScreen] = useState<ScreenMode>('home');
  const [drawer, setDrawer] = useState<DrawerMode>('none');
  const [drawerHistory, setDrawerHistory] = useState<DrawerMode[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [showQaOverlay, setShowQaOverlay] = useState(false);

  const [goState, setGoState] = useState<GoSomewhereState>(DEFAULT_GO_STATE);
  const [goMinimized, setGoMinimized] = useState(false);

  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [directionFilterLabel, setDirectionFilterLabel] = useState<string | null>(null);
  const [activeRouteChunk, setActiveRouteChunk] = useState<RouteChunkV3 | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);
  const [selectedMetroId, setSelectedMetroId] = useState<string>('guindy');
  const [selectedBus, setSelectedBus] = useState<LiveVehicle | null>(null);
  const [rideBusId, setRideBusId] = useState<string | null>(null);

  const [userLocation, setUserLocation] = useState<LonLat | null>(null);
  const [userAccuracyM, setUserAccuracyM] = useState<number | null>(null);
  const [locatingUser, setLocatingUser] = useState(false);
  const [geoToastKey, setGeoToastKey] = useState<
    'geoUnsupported' | 'geoDenied' | 'geoTimeout' | 'geoError' | null
  >(null);
  const [nearestBanner, setNearestBanner] = useState<NearestStopSnapshot | null>(null);

  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>(null);
  const [mapBbox, setMapBbox] = useState<[number, number, number, number] | null>(null);

  const [citySummary, setCitySummary] = useState<LiveFeedPayload | null>(null);
  const [liveFeed, setLiveFeed] = useState<LiveFeedPayload | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const focusSeqRef = useRef(0);
  const liveAbortRef = useRef<AbortController | null>(null);

  const panTo = useCallback((lon: number, lat: number, zoom?: number): void => {
    focusSeqRef.current += 1;
    setFocusTarget({ lon, lat, zoom, seq: focusSeqRef.current });
  }, []);

  const openDrawer = useCallback((next: DrawerMode, pushHistory = false): void => {
    setDrawer((prev) => {
      if (pushHistory && prev !== 'none' && prev !== next) {
        setDrawerHistory((h) => [...h.slice(-5), prev]);
      } else if (!pushHistory) {
        setDrawerHistory([]);
      }
      return next;
    });
  }, []);

  const goBackDrawer = useCallback((): void => {
    setDrawerHistory((prev) => {
      if (prev.length === 0) {
        setDrawer('none');
        return prev;
      }
      const next = prev[prev.length - 1]!;
      if (next === 'go') setGoMinimized(false);
      setDrawer(next);
      return prev.slice(0, -1);
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadBootData(controller.signal)
      .then((data) => {
        setBootData(data);
        setBootError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setBootError(err instanceof Error ? err.message : 'Failed to load ChennaiRadar indexes');
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    fetchLiveFeed({ summary: true })
      .then((p) => setCitySummary(p))
      .catch(() => {
        // Non-fatal on Home Screen
      });
  }, []);

  const ensureStopsLoaded = useCallback(async (): Promise<StopsIndexLoaded | null> => {
    if (stopsLoaded) return stopsLoaded;
    setLoadingLazy(true);
    try {
      const res = await loadStopsIndex();
      setStopsLoaded(res);
      return res;
    } catch {
      return null;
    } finally {
      setLoadingLazy(false);
    }
  }, [stopsLoaded]);

  const ensurePlannerData = useCallback(async (): Promise<void> => {
    setLoadingLazy(true);
    try {
      const [s, g] = await Promise.all([loadStopsIndex(), loadRouteGraph()]);
      setStopsLoaded(s);
      setGraphLoaded(g);
    } catch {
      // Handled gracefully in panel UI
    } finally {
      setLoadingLazy(false);
    }
  }, []);

  useEffect(() => {
    if (screen === 'map' && !stopsLoaded) {
      void ensureStopsLoaded();
    }
  }, [screen, stopsLoaded, ensureStopsLoaded]);

  useEffect(() => {
    if (!selectedRouteId) {
      setActiveRouteChunk(null);
      return;
    }
    const controller = new AbortController();
    void loadRouteChunk(selectedRouteId, controller.signal).then((chunk) => {
      if (!controller.signal.aborted) setActiveRouteChunk(chunk);
    });
    return () => controller.abort();
  }, [selectedRouteId]);

  const pollMapLive = useCallback(async (): Promise<void> => {
    if (screen !== 'map') return;
    liveAbortRef.current?.abort();
    const controller = new AbortController();
    liveAbortRef.current = controller;
    setLiveLoading(true);
    try {
      const query = selectedRouteId
        ? { routes: [selectedRouteId] }
        : mapBbox
          ? { bbox: mapBbox }
          : undefined;
      const payload = await fetchLiveFeed(query, controller.signal);
      if (controller.signal.aborted) return;
      setLiveFeed(payload);
      setLiveError(payload.ok ? null : (payload.error ?? 'Live feed unavailable'));
      // Guard against stale-cache polls regressing selectedBus backwards in time
      if (selectedBus) {
        const updated = payload.vehicles.find((v) => v.vehicleId === selectedBus.vehicleId);
        if (updated && updated.timestamp >= selectedBus.timestamp) {
          setSelectedBus(updated);
        }
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      setLiveError(err instanceof Error ? err.message : 'Live feed request failed');
    } finally {
      if (!controller.signal.aborted) setLiveLoading(false);
    }
  }, [screen, selectedRouteId, mapBbox, selectedBus]);

  useEffect(() => {
    if (screen !== 'map') return;
    void pollMapLive();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void pollMapLive();
    }, POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      liveAbortRef.current?.abort();
    };
  }, [screen, pollMapLive]);

  useEffect(() => {
    const clock = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => {
          if (!prev) void ensureStopsLoaded();
          return !prev;
        });
      } else if (e.key === 'Escape') {
        if (searchOpen) setSearchOpen(false);
        else if (rideBusId) {
          setRideBusId(null);
          setDrawer(selectedBus ? 'bus' : 'none');
        } else if (drawer === 'go') {
          setGoMinimized(true);
          setDrawer('none');
        } else if (drawer !== 'none') {
          setDrawer('none');
          setDrawerHistory([]);
          setSelectedBus(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen, rideBusId, drawer, selectedBus, ensureStopsLoaded]);

  const vehicles = useMemo(() => liveFeed?.vehicles ?? [], [liveFeed]);
  const liveCounts = useMemo(() => summarizeVehicleFreshness(vehicles, nowSec), [vehicles, nowSec]);

  const stopNamesMap = useMemo(() => {
    if (!stopsLoaded) return undefined;
    const m = new Map<string, string>();
    for (const s of stopsLoaded.list) m.set(s.stopId, s.name);
    return m;
  }, [stopsLoaded]);

  const rideVehicle = useMemo(
    () => (rideBusId ? (vehicles.find((v) => v.vehicleId === rideBusId) ?? selectedBus) : null),
    [rideBusId, vehicles, selectedBus],
  );

  const selectedStopEntry = useMemo(
    () => (selectedStopId && stopsLoaded ? (stopsLoaded.byId.get(selectedStopId) ?? null) : null),
    [selectedStopId, stopsLoaded],
  );

  const selectedRouteEntry = useMemo(
    () => (selectedRouteId && bootData ? (bootData.routesById.get(selectedRouteId) ?? null) : null),
    [selectedRouteId, bootData],
  );

  const handleOpenGo = useCallback((): void => {
    void ensurePlannerData();
    setScreen('map');
    setGoMinimized(false);
    openDrawer('go', false);
  }, [ensurePlannerData, openDrawer]);

  const handleMinimizeGo = useCallback((): void => {
    setGoMinimized(true);
    setDrawer('none');
  }, []);

  const handleOpenAround = useCallback((): void => {
    void ensureStopsLoaded();
    setScreen('map');
    openDrawer('around', false);
  }, [ensureStopsLoaded, openDrawer]);

  const handleOpenMetro = useCallback(
    (stationId = 'guindy'): void => {
      void ensureStopsLoaded();
      setSelectedMetroId(stationId);
      setScreen('map');
      openDrawer('metro', false);
      const st = bootData?.metroAll.stations.find((s) => s.stop_id === stationId);
      if (st) panTo(st.lon, st.lat, 15.0);
    },
    [ensureStopsLoaded, bootData, panTo, openDrawer],
  );

  const handleSelectBus = useCallback(
    (vehicle: LiveVehicle | null, pushHistory = false): void => {
      void ensureStopsLoaded();
      setSelectedBus(vehicle);
      if (vehicle) {
        setSelectedRouteId(vehicle.routeId);
        openDrawer('bus', pushHistory);
      } else {
        setDrawer('none');
        setDrawerHistory([]);
      }
    },
    [ensureStopsLoaded, openDrawer],
  );

  const handleSelectStop = useCallback(
    (stopId: string, pushHistory = true): void => {
      void ensureStopsLoaded();
      setSelectedStopId(stopId);
      const s = stopsLoaded?.byId.get(stopId);
      if (s) panTo(s.lon, s.lat, 15.4);
      openDrawer('stop', pushHistory);
    },
    [ensureStopsLoaded, stopsLoaded, panTo, openDrawer],
  );

  const handleSelectRoute = useCallback(
    (routeId: string, pushHistory = true, dirHint: string | null = null): void => {
      setSelectedRouteId(routeId);
      setDirectionFilterLabel(dirHint);
      setSelectedBus(null);
      setScreen('map');
      openDrawer('route', pushHistory);
    },
    [openDrawer],
  );

  const handleClearRoute = useCallback((): void => {
    setSelectedRouteId(null);
    setDirectionFilterLabel(null);
    setSelectedBus(null);
    if (drawer === 'route' || drawer === 'bus') {
      setDrawer('none');
      setDrawerHistory([]);
    }
  }, [drawer]);

  const handleRideBus = useCallback(
    (vehicle: LiveVehicle): void => {
      void ensureStopsLoaded();
      setSelectedBus(vehicle);
      setSelectedRouteId(vehicle.routeId);
      setRideBusId(vehicle.vehicleId);
      setScreen('map');
      openDrawer('bus', true);
    },
    [ensureStopsLoaded, openDrawer],
  );

  const handleLocateMe = useCallback(async (): Promise<void> => {
    setLocatingUser(true);
    setGeoToastKey(null);
    setNearestBanner(null);

    const [res, loadedStops] = await Promise.all([requestUserLocation(), ensureStopsLoaded()]);
    if (!res.ok) {
      setLocatingUser(false);
      setGeoToastKey(GEO_ERROR_MESSAGE_KEY[res.error]);
      return;
    }

    const { lat, lon, accuracyM } = res.fix;
    setUserLocation({ lat, lon });
    setUserAccuracyM(accuracyM);
    setScreen('map');
    panTo(lon, lat, 15.2);

    try {
      const payload = await fetchLiveFeed({ near: { lat, lon, radiusKm: 2.0 } });
      if (loadedStops) {
        const snap = findNearestStopAndNextBus(
          { lat, lon },
          loadedStops.list,
          payload.vehicles,
          Math.floor(Date.now() / 1000),
        );
        setNearestBanner(snap);
      }
    } catch {
      if (loadedStops) {
        setNearestBanner(
          findNearestStopAndNextBus(
            { lat, lon },
            loadedStops.list,
            [],
            Math.floor(Date.now() / 1000),
          ),
        );
      }
    } finally {
      setLocatingUser(false);
    }
  }, [ensureStopsLoaded, panTo]);

  const handleGlobalSelect = useCallback(
    (item: GlobalSearchItemV3): void => {
      setSearchOpen(false);
      setScreen('map');
      if (item.category === 'route' && item.routeId) {
        handleSelectRoute(item.routeId, false, null);
        return;
      }
      if (item.category === 'metro' && item.metroStation) {
        handleOpenMetro(item.metroStation.stop_id);
        return;
      }
      if (item.category === 'bus' && item.vehicleId) {
        const hit = vehicles.find((v) => v.vehicleId === item.vehicleId);
        if (hit) handleSelectBus(hit, false);
        return;
      }
      if (item.stopEntry) {
        handleSelectStop(item.stopEntry.stopId, false);
        return;
      }
      if (item.lon !== undefined && item.lat !== undefined) {
        panTo(item.lon, item.lat, 15.6);
        setDrawer('none');
      }
    },
    [handleSelectRoute, handleOpenMetro, handleSelectBus, handleSelectStop, vehicles, panTo],
  );

  if (bootError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-100 p-6 dark:bg-slate-950">
        <div className="max-w-md rounded-2xl border border-red-500/30 bg-white p-6 text-center shadow-2xl dark:bg-slate-900/90">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-red-500 dark:text-red-400" />
          <h1 className="mb-2 text-base font-semibold text-slate-900 dark:text-slate-50">
            {t('loadErrorTitle')}
          </h1>
          <p className="mb-4 text-xs text-slate-600 dark:text-slate-300">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white dark:bg-cyan-500 dark:text-slate-950"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t('retry')}
          </button>
        </div>
      </div>
    );
  }

  if (!bootData) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-100 text-slate-800 dark:bg-slate-950 dark:text-slate-200">
        <Loader2 className="h-7 w-7 animate-spin text-cyan-600 dark:text-cyan-400" />
        <p className="text-sm font-medium">{t('loadingData')}</p>
      </div>
    );
  }

  const isRiding = Boolean(rideBusId && rideVehicle);
  const shortFrom = goState.fromQuery.split('(')[0]?.trim() || 'From';
  const shortTo = goState.toQuery.split('(')[0]?.trim() || 'To';

  return (
    <main className="relative h-full w-full overflow-x-hidden overflow-y-hidden bg-slate-100 dark:bg-slate-950">
      {!isRiding && (
        <header className="safe-top pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-1.5 px-2.5 pb-1 sm:px-4">
          <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setScreen('home');
                setDrawer('none');
                setDrawerHistory([]);
              }}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-slate-300/90 bg-white/94 px-2.5 text-xs font-bold text-slate-900 shadow-lg backdrop-blur-md transition hover:border-cyan-500 sm:gap-2 sm:px-3 dark:border-slate-700/70 dark:bg-slate-950/90 dark:text-slate-50 dark:hover:border-cyan-400/50"
            >
              <Home className="h-4 w-4 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
              <span className={screen === 'map' && selectedRouteId ? 'hidden sm:inline' : ''}>
                {screen === 'home' ? t('appName') : t('backHome')}
              </span>
              <span className="hidden rounded bg-cyan-500/15 px-1 py-0.5 text-[9.5px] font-bold text-cyan-700 sm:inline dark:bg-cyan-500/20 dark:text-cyan-300">
                V3.3
              </span>
            </button>

            {screen === 'map' && selectedRouteId && (
              <button
                type="button"
                onClick={handleClearRoute}
                aria-label={`${t('clearRouteBtn')} ${selectedRouteId}`}
                title={t('clearRouteBtn')}
                className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-cyan-600/45 bg-white/95 px-2.5 text-xs font-extrabold text-cyan-800 shadow-lg backdrop-blur-md transition hover:border-rose-500 hover:text-rose-700 dark:border-cyan-400/50 dark:bg-slate-950/92 dark:text-cyan-200 dark:hover:border-rose-400/60 dark:hover:text-rose-200"
              >
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: '#06b6d4' }}
                />
                <span>
                  <span className="hidden sm:inline">MTC </span>
                  {selectedRouteId}
                </span>
                <X className="h-3.5 w-3.5 shrink-0 opacity-75" />
              </button>
            )}
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                void ensureStopsLoaded();
                setSearchOpen(true);
              }}
              aria-label={`${t('searchButton')} (Ctrl+K)`}
              className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-slate-300/90 bg-white/94 px-2.5 text-xs font-medium text-slate-800 shadow-lg backdrop-blur-md hover:border-cyan-500 sm:px-3 dark:border-slate-700/70 dark:bg-slate-950/90 dark:text-slate-200 dark:hover:border-cyan-400/50"
            >
              <Search className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <span className="hidden sm:inline">{t('searchButton')}</span>
              <kbd className="hidden rounded bg-slate-200 px-1 py-0.5 text-[9.5px] font-semibold text-slate-700 md:inline dark:bg-slate-800 dark:text-slate-300">
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? t('switchToLight') : t('switchToDark')}
              title={theme === 'dark' ? t('switchToLight') : t('switchToDark')}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300/90 bg-white/94 text-slate-800 shadow-lg backdrop-blur-md transition hover:border-cyan-500 dark:border-slate-700/70 dark:bg-slate-950/90 dark:text-amber-300 dark:hover:border-cyan-400/50"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4 text-slate-700" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleLang}
              aria-label={lang === 'en' ? 'Switch language to Tamil' : 'Switch language to English'}
              className="inline-flex h-11 items-center gap-1 rounded-xl border border-slate-300/90 bg-white/94 px-2.5 text-xs font-semibold text-slate-800 shadow-lg backdrop-blur-md hover:border-cyan-500 dark:border-slate-700/70 dark:bg-slate-950/90 dark:text-slate-200 dark:hover:border-cyan-400/50"
            >
              <Languages className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <span>{lang === 'en' ? 'தமிழ்' : 'EN'}</span>
            </button>

            {screen === 'map' && (
              <button
                type="button"
                onClick={() => setShowQaOverlay((p) => !p)}
                aria-pressed={showQaOverlay}
                aria-label={t('qaShapes')}
                className={`hidden h-11 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium shadow-lg backdrop-blur-md sm:inline-flex ${
                  showQaOverlay
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-700 dark:border-rose-400/60 dark:bg-rose-500/20 dark:text-rose-200'
                    : 'border-slate-300/90 bg-white/94 text-slate-700 hover:text-slate-950 dark:border-slate-700/70 dark:bg-slate-950/90 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <Bug className="h-4 w-4" />
                <span className="hidden md:inline">{t('qaShapes')}</span>
              </button>
            )}

            {screen === 'home' && (
              <button
                type="button"
                onClick={() => setScreen('map')}
                className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-cyan-600 px-3 text-xs font-bold text-white shadow-lg hover:bg-cyan-500 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
              >
                <MapIcon className="h-4 w-4" />
                <span className="hidden sm:inline">{t('navRadar')}</span>
              </button>
            )}
          </div>
        </header>
      )}

      {screen === 'home' && (
        <HomeScreen
          bootData={bootData}
          citySummary={citySummary}
          onOpenGo={handleOpenGo}
          onOpenAround={handleOpenAround}
          onOpenMetro={() => handleOpenMetro('guindy')}
          onOpenMap={() => setScreen('map')}
        />
      )}

      {screen === 'map' && (
        <>
          <MapViewV3
            theme={theme}
            metroStations={bootData.metroAll.stations}
            stopsLoaded={stopsLoaded}
            vehicles={vehicles}
            activeRouteChunk={activeRouteChunk}
            directionFilterLabel={directionFilterLabel}
            selectedBusId={selectedBus?.vehicleId ?? null}
            rideBusId={rideBusId}
            showQaOverlay={showQaOverlay}
            focusTarget={focusTarget}
            userLocation={userLocation}
            userAccuracyM={userAccuracyM}
            locatingUser={locatingUser}
            geoErrorActive={Boolean(geoToastKey)}
            nowSec={nowSec}
            onLocateMe={() => void handleLocateMe()}
            onSelectBus={(v) => handleSelectBus(v, drawer !== 'none')}
            onSelectStop={(stopId) => handleSelectStop(stopId, drawer !== 'none')}
            onSelectMetroStation={handleOpenMetro}
            onBoundsChange={setMapBbox}
          />

          {!isRiding && drawer === 'none' && (
            <div
              className={`pointer-events-none fixed inset-x-2.5 z-[25] flex flex-col items-center gap-3 ${
                activeRouteChunk ? 'top-[104px]' : 'top-[68px]'
              }`}
            >
              {goMinimized && (
                <button
                  type="button"
                  onClick={handleOpenGo}
                  aria-expanded="false"
                  aria-label={`${t('searchSummaryPrefix')} ${shortFrom} → ${shortTo} — ${t('tapToReopen')}`}
                  className="pointer-events-auto inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-full border border-cyan-600/45 bg-white/95 px-3.5 text-xs font-semibold text-cyan-900 shadow-2xl backdrop-blur-md transition hover:border-cyan-500 hover:bg-cyan-50 dark:border-cyan-400/50 dark:bg-slate-950/94 dark:text-cyan-100 dark:hover:border-cyan-300 dark:hover:bg-cyan-500/10"
                >
                  <Route className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                  <span className="truncate">
                    {t('searchSummaryPrefix')} {shortFrom} → {shortTo} — {t('tapToReopen')}
                  </span>
                  <ChevronDown
                    className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-300"
                    aria-hidden="true"
                  />
                </button>
              )}

              {nearestBanner && (
                <div className="pointer-events-auto flex max-w-full items-center overflow-hidden rounded-2xl border border-sky-500/45 bg-white/95 shadow-2xl backdrop-blur-md dark:border-sky-400/45 dark:bg-slate-950/94">
                  <button
                    type="button"
                    onClick={() => handleSelectStop(nearestBanner.stop.stopId, false)}
                    className="inline-flex min-h-[44px] min-w-0 items-center gap-2 px-3.5 py-1.5 text-left text-xs text-slate-900 hover:bg-sky-500/10 dark:text-slate-100"
                  >
                    <MapPin className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                    <span className="truncate">
                      <strong>{t('nearestStopPrefix')}</strong> {nearestBanner.stop.name}
                      {nearestBanner.nextBus
                        ? ` · Bus ${nearestBanner.nextBus.routeId} ${
                            nearestBanner.nextBus.isArriving
                              ? t('arrivingAtStop')
                              : nearestBanner.nextBus.etaLabel
                          } (${nearestBanner.nextBus.freshness})`
                        : ` · ${nearestBanner.distM} m`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNearestBanner(null)}
                    aria-label={t('close')}
                    className="flex h-11 w-10 shrink-0 items-center justify-center border-l border-slate-200 text-slate-500 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400 dark:hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {geoToastKey && (
                <div className="pointer-events-auto flex max-w-md items-center gap-2 rounded-2xl border border-amber-500/45 bg-white/96 px-3 py-2 text-xs text-amber-800 shadow-2xl backdrop-blur-md dark:bg-slate-950/95 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
                  <span className="flex-1">{t(geoToastKey)}</span>
                  <button
                    type="button"
                    onClick={() => setGeoToastKey(null)}
                    aria-label={t('close')}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {liveFeed?.truncated && (
                <div
                  className={`rounded-full border border-amber-500/45 bg-white/94 px-3 py-1 text-[10.5px] font-medium text-amber-800 shadow-lg backdrop-blur-md dark:border-amber-500/40 dark:bg-slate-950/90 dark:text-amber-200 ${
                    goMinimized ? 'mt-1.5' : ''
                  }`}
                >
                  {t('truncatedNotice')}
                </div>
              )}
            </div>
          )}

          {!isRiding && drawer === 'none' && (
            <>
              <FeedHealthPill
                feed={liveFeed}
                loading={liveLoading}
                error={liveError}
                nowSec={nowSec}
                liveCounts={liveCounts}
                onRetry={() => void pollMapLive()}
              />
              <MapDock
                locating={locatingUser}
                hasUserLocation={Boolean(userLocation)}
                hasCollapsedGo={goMinimized}
                onOpenGo={handleOpenGo}
                onOpenAround={handleOpenAround}
                onOpenMetro={() => handleOpenMetro(selectedMetroId)}
                onLocateMe={() => void handleLocateMe()}
              />
            </>
          )}

          {isRiding && rideVehicle && (
            <RideModeHud
              vehicle={rideVehicle}
              scheduleIndex={null}
              stopNames={stopNamesMap}
              nowSec={nowSec}
              onExit={() => {
                setRideBusId(null);
                setDrawer(selectedBus ? 'bus' : 'none');
              }}
            />
          )}

          {!isRiding && drawer === 'go' && (
            <GoSomewherePanel
              state={goState}
              onChangeState={setGoState}
              stopsLoaded={stopsLoaded}
              graphLoaded={graphLoaded}
              loadingData={loadingLazy}
              metroStations={bootData.metroAll.stations}
              nowSec={nowSec}
              onMinimize={handleMinimizeGo}
              onClearSearch={() => {
                setGoState({ fromQuery: '', toQuery: '', fromPick: null, toPick: null });
                setGoMinimized(false);
              }}
              onUserLocationFix={(lat, lon, acc) => {
                setUserLocation({ lat, lon });
                setUserAccuracyM(acc);
                panTo(lon, lat, 15.0);
              }}
              onViewRouteOnMap={(routeId, lon, lat, dirHint) => {
                setGoMinimized(true);
                setSelectedRouteId(routeId);
                setDirectionFilterLabel(dirHint ?? null);
                openDrawer('route', true);
                panTo(lon, lat, 13.8);
              }}
            />
          )}

          {!isRiding && drawer === 'around' && (
            <BusesAroundMePanel
              stopsLoaded={stopsLoaded}
              routesById={bootData.routesById}
              userLocation={userLocation}
              nowSec={nowSec}
              canGoBack={drawerHistory.length > 0}
              onBack={goBackDrawer}
              onLocationChange={(fix) => {
                setUserLocation(fix ? { lat: fix.lat, lon: fix.lon } : null);
                setUserAccuracyM(fix?.accuracyM ?? null);
                if (fix) panTo(fix.lon, fix.lat, 14.8);
              }}
              onSelectStop={(stopId) => handleSelectStop(stopId, true)}
              onSelectBus={(v) => handleSelectBus(v, true)}
              onRideBus={handleRideBus}
              onClose={() => {
                setDrawer('none');
                setDrawerHistory([]);
              }}
            />
          )}

          {!isRiding && drawer === 'metro' && (
            <MetroFeederPanelV3
              stations={bootData.metroAll.stations}
              initialStationId={selectedMetroId}
              stopsLoaded={stopsLoaded}
              nowSec={nowSec}
              canGoBack={drawerHistory.length > 0}
              onBack={goBackDrawer}
              onClose={() => {
                setDrawer('none');
                setDrawerHistory([]);
              }}
              onSelectStationOnMap={(st) => {
                setDrawer('none');
                setDrawerHistory([]);
                panTo(st.lon, st.lat, 15.4);
              }}
              onSelectBus={(v) => handleSelectBus(v, true)}
            />
          )}

          {!isRiding && drawer === 'stop' && selectedStopEntry && (
            <StopOrRouteCard
              mode="stop"
              stop={selectedStopEntry}
              routeEntry={null}
              routeChunk={null}
              stopsLoaded={stopsLoaded}
              graphLoaded={graphLoaded}
              routesById={bootData.routesById}
              calendar={bootData.manifest.calendar}
              serviceIds={bootData.manifest.service_ids}
              vehicles={vehicles}
              userLocation={userLocation}
              nowSec={nowSec}
              canGoBack={drawerHistory.length > 0}
              onBack={goBackDrawer}
              onClose={() => {
                setDrawer('none');
                setDrawerHistory([]);
              }}
              onSelectRoute={(rid) => handleSelectRoute(rid, true, null)}
              onClearRoute={handleClearRoute}
              onSelectBus={(v) => handleSelectBus(v, true)}
              onRideBus={handleRideBus}
              onEnsureGraph={() => void ensurePlannerData()}
            />
          )}

          {!isRiding && drawer === 'route' && selectedRouteEntry && (
            <StopOrRouteCard
              mode="route"
              stop={null}
              routeEntry={selectedRouteEntry}
              routeChunk={activeRouteChunk?.id === selectedRouteEntry.id ? activeRouteChunk : null}
              stopsLoaded={stopsLoaded}
              graphLoaded={graphLoaded}
              routesById={bootData.routesById}
              calendar={bootData.manifest.calendar}
              serviceIds={bootData.manifest.service_ids}
              directionFilterLabel={directionFilterLabel}
              vehicles={vehicles}
              userLocation={userLocation}
              nowSec={nowSec}
              canGoBack={drawerHistory.length > 0}
              onBack={goBackDrawer}
              onClose={() => {
                setDrawer('none');
                setDrawerHistory([]);
              }}
              onSelectRoute={(rid) => handleSelectRoute(rid, true, null)}
              onClearRoute={handleClearRoute}
              onSelectBus={(v) => handleSelectBus(v, true)}
              onRideBus={handleRideBus}
              onEnsureGraph={() => void ensurePlannerData()}
            />
          )}

          {!isRiding && drawer === 'bus' && selectedBus && (
            <BusDetailsPanelV3
              vehicle={selectedBus}
              routeEntry={bootData.routesById.get(selectedBus.routeId) ?? null}
              routeChunk={activeRouteChunk?.id === selectedBus.routeId ? activeRouteChunk : null}
              stopsLoaded={stopsLoaded}
              nowSec={nowSec}
              canGoBack={drawerHistory.length > 0}
              onBack={goBackDrawer}
              onClose={() => {
                setSelectedBus(null);
                setDrawer('none');
                setDrawerHistory([]);
              }}
              onFocusBus={(v) => panTo(v.lon, v.lat, 15.0)}
              onRideBus={handleRideBus}
            />
          )}
        </>
      )}

      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        routes={bootData.routesIndex}
        metroStations={bootData.metroAll.stations}
        stops={stopsLoaded?.list ?? []}
        vehicles={vehicles}
        onSelect={handleGlobalSelect}
      />
    </main>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <LanguageProvider>
          <ChennaiRadarV3App />
        </LanguageProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
