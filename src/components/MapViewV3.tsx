import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type Map as MapLibreMap, type Popup } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { AlertTriangle, Loader2, LocateFixed } from 'lucide-react';
import { useLanguage } from '../contexts/language';
import type { ThemeMode } from '../contexts/theme';
import { classifyFreshness } from '../lib/freshness';
import { createAccuracyCircleGeoJson } from '../lib/geolocation';
import {
  buildPolylineIndex,
  interpolateAlongRoute,
  interpolateAngle,
  type LonLat,
  type PolylineIndex,
} from '../lib/geo';
import { getMetroLineColor, getRouteColor } from '../lib/routeColors';
import { lookupTripInChunk, type StopsIndexLoaded } from '../services/staticData';
import type { LiveVehicle, MetroStationV3, RouteChunkV3 } from '../types/transit';
import { createBusMarkerElement, updateBusMarkerVisuals, type BusMarkerHandle } from './BusMarker';

const CARTO_DARK_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const CARTO_LIGHT_STYLE = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const GUINDY_CENTER: [number, number] = [80.21308, 13.00927];
const ANIMATION_DURATION_MS = 18_000;
const BADGE_MIN_ZOOM = 13;

export interface MapFocusTarget {
  lon: number;
  lat: number;
  zoom?: number;
  seq: number;
}

interface MapViewV3Props {
  theme: ThemeMode;
  metroStations: MetroStationV3[];
  stopsLoaded: StopsIndexLoaded | null;
  vehicles: LiveVehicle[];
  activeRouteChunk: RouteChunkV3 | null;
  selectedBusId: string | null;
  rideBusId: string | null;
  showQaOverlay: boolean;
  focusTarget: MapFocusTarget | null;
  userLocation: LonLat | null;
  userAccuracyM: number | null;
  locatingUser: boolean;
  geoErrorActive: boolean;
  nowSec: number;
  onLocateMe: () => void;
  onSelectBus: (vehicle: LiveVehicle | null) => void;
  onSelectStop: (stopId: string) => void;
  onSelectMetroStation: (stationId: string) => void;
  onBoundsChange: (bbox: [number, number, number, number]) => void;
}

interface AnimatedBusEntry {
  marker: maplibregl.Marker;
  handle: BusMarkerHandle;
  vehicle: LiveVehicle;
  from: LonLat;
  to: LonLat;
  current: LonLat;
  fromHeading: number;
  toHeading: number;
  currentHeading: number;
  startMs: number;
  durationMs: number;
  polylineIndex: PolylineIndex | null;
}

export function MapViewV3({
  theme,
  metroStations,
  stopsLoaded,
  vehicles,
  activeRouteChunk,
  selectedBusId,
  rideBusId,
  showQaOverlay,
  focusTarget,
  userLocation,
  userAccuracyM,
  locatingUser,
  geoErrorActive,
  nowSec,
  onLocateMe,
  onSelectBus,
  onSelectStop,
  onSelectMetroStation,
  onBoundsChange,
}: MapViewV3Props) {
  const { t } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const busesRef = useRef<Map<string, AnimatedBusEntry>>(new Map());
  const selectedBusIdRef = useRef<string | null>(selectedBusId);
  const rideBusIdRef = useRef<string | null>(rideBusId);
  const themeRef = useRef<ThemeMode>(theme);
  const loadedStyleThemeRef = useRef<ThemeMode>(theme);
  const preRideCameraRef = useRef<{
    center: [number, number];
    zoom: number;
    pitch: number;
    bearing: number;
  } | null>(null);
  const rideCameraRef = useRef<{ lon: number; lat: number; bearing: number } | null>(null);
  const onSelectBusRef = useRef(onSelectBus);
  const onSelectStopRef = useRef(onSelectStop);
  const onSelectMetroRef = useRef(onSelectMetroStation);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const nowSecRef = useRef(nowSec);
  const showQaRef = useRef(showQaOverlay);
  const rafRef = useRef<number | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [styleError, setStyleError] = useState(false);
  const [styleEpoch, setStyleEpoch] = useState(0);

  selectedBusIdRef.current = selectedBusId;
  rideBusIdRef.current = rideBusId;
  themeRef.current = theme;
  showQaRef.current = showQaOverlay;
  onSelectBusRef.current = onSelectBus;
  onSelectStopRef.current = onSelectStop;
  onSelectMetroRef.current = onSelectMetroStation;
  onBoundsChangeRef.current = onBoundsChange;
  nowSecRef.current = nowSec;

  const polylineByShapeId = useMemo(() => {
    const lookup = new Map<string, PolylineIndex>();
    if (!activeRouteChunk) return lookup;
    for (const [sid, coords] of Object.entries(activeRouteChunk.shapes)) {
      lookup.set(sid, buildPolylineIndex(coords));
    }
    return lookup;
  }, [activeRouteChunk]);

  const activeRouteGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!activeRouteChunk) return { type: 'FeatureCollection', features: [] };
    const features: GeoJSON.Feature[] = [];
    const canonicalSet = new Set(
      Object.values(activeRouteChunk.directions).map((d) => d.canonical_shape_id),
    );
    const color = getRouteColor(activeRouteChunk.id);
    for (const [sid, coords] of Object.entries(activeRouteChunk.shapes)) {
      features.push({
        type: 'Feature',
        properties: { shape_id: sid, is_canonical: canonicalSet.has(sid), color },
        geometry: { type: 'LineString', coordinates: coords },
      });
    }
    return { type: 'FeatureCollection', features };
  }, [activeRouteChunk]);

  const activeGapsGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!activeRouteChunk) return { type: 'FeatureCollection', features: [] };
    const features: GeoJSON.Feature[] = [];
    for (const [sid, gaps] of Object.entries(activeRouteChunk.gaps)) {
      for (const gap of gaps) {
        features.push({
          type: 'Feature',
          properties: { label: `${activeRouteChunk.id} (${sid}): ${Math.round(gap.m)} m gap` },
          geometry: { type: 'LineString', coordinates: [gap.from, gap.to] },
        });
      }
    }
    return { type: 'FeatureCollection', features };
  }, [activeRouteChunk]);

  const activeRouteStopsGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!activeRouteChunk || !stopsLoaded) return { type: 'FeatureCollection', features: [] };
    const seen = new Set<string>();
    const features: GeoJSON.Feature[] = [];
    const color = getRouteColor(activeRouteChunk.id);
    for (const dir of Object.values(activeRouteChunk.directions)) {
      for (const [sid] of dir.stops) {
        if (seen.has(sid)) continue;
        seen.add(sid);
        const s = stopsLoaded.byId.get(sid);
        if (!s) continue;
        features.push({
          type: 'Feature',
          properties: { stop_id: sid, name: s.name, color },
          geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        });
      }
    }
    return { type: 'FeatureCollection', features };
  }, [activeRouteChunk, stopsLoaded]);

  const allStopsGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!stopsLoaded) return { type: 'FeatureCollection', features: [] };
    return {
      type: 'FeatureCollection',
      features: stopsLoaded.list.map((s) => ({
        type: 'Feature',
        properties: { stop_id: s.stopId, name: s.name },
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      })),
    };
  }, [stopsLoaded]);

  const metroGeoJson = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: 'FeatureCollection',
      features: metroStations.map((st) => ({
        type: 'Feature',
        properties: {
          stop_id: st.stop_id,
          label: st.name_ta ? `${st.name} (${st.name_ta})` : st.name,
          color: getMetroLineColor(st.lines[0] ?? 'blue'),
        },
        geometry: { type: 'Point', coordinates: [st.lon, st.lat] },
      })),
    };
  }, [metroStations]);

  const activeRouteDataRef = useRef(activeRouteGeoJson);
  const activeStopsDataRef = useRef(activeRouteStopsGeoJson);
  const activeGapsDataRef = useRef(activeGapsGeoJson);
  const allStopsDataRef = useRef(allStopsGeoJson);
  const metroDataRef = useRef(metroGeoJson);
  activeRouteDataRef.current = activeRouteGeoJson;
  activeStopsDataRef.current = activeRouteStopsGeoJson;
  activeGapsDataRef.current = activeGapsGeoJson;
  allStopsDataRef.current = allStopsGeoJson;
  metroDataRef.current = metroGeoJson;

  // Initialize MapLibre once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initialStyle = themeRef.current === 'light' ? CARTO_LIGHT_STYLE : CARTO_DARK_STYLE;
    loadedStyleThemeRef.current = themeRef.current;

    const map = new maplibregl.Map({
      container: el,
      style: initialStyle,
      center: GUINDY_CENTER,
      zoom: 12.6,
      minZoom: 10,
      maxZoom: 18,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');

    const popup = new maplibregl.Popup({
      closeButton: true,
      closeOnClick: true,
      offset: 18,
      maxWidth: '280px',
      focusAfterOpen: false,
    });
    popupRef.current = popup;

    const ensurePopupBelowHeader = (lngLat: [number, number]): void => {
      const pt = map.project(lngLat);
      if (pt.y < 195) map.panBy([0, pt.y - 225], { duration: 300 });
    };

    const syncCompactBadges = (): void => {
      if (map.getZoom() < BADGE_MIN_ZOOM) el.classList.add('bus-badges-compact');
      else el.classList.remove('bus-badges-compact');
    };
    const emitBounds = (): void => {
      const b = map.getBounds();
      onBoundsChangeRef.current([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
    };

    const installCustomLayers = (): void => {
      const isLight = themeRef.current === 'light';
      if (map.getSource('protomaps') && !map.getLayer('buildings-3d')) {
        const beforeLayer = map.getLayer('waterway_label') ? 'waterway_label' : undefined;
        map.addLayer(
          {
            id: 'buildings-3d',
            type: 'fill-extrusion',
            source: 'protomaps',
            'source-layer': 'buildings',
            filter: ['>=', ['coalesce', ['get', 'layer'], 0], 0],
            minzoom: 13.5,
            layout: { visibility: rideBusIdRef.current ? 'visible' : 'none' },
            paint: {
              'fill-extrusion-color': isLight ? '#cbd5e1' : '#1e293b',
              'fill-extrusion-height': ['coalesce', ['to-number', ['get', 'height']], 14],
              'fill-extrusion-base': ['coalesce', ['to-number', ['get', 'min_height']], 0],
              'fill-extrusion-opacity': isLight ? 0.65 : 0.72,
            },
          },
          beforeLayer,
        );
      }

      if (!map.getSource('active-route')) {
        map.addSource('active-route', { type: 'geojson', data: activeRouteDataRef.current });
        map.addLayer({
          id: 'active-route-variant',
          type: 'line',
          source: 'active-route',
          filter: ['==', ['get', 'is_canonical'], false],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 2.2,
            'line-opacity': 0.5,
            'line-dasharray': [2, 2],
          },
        });
        map.addLayer({
          id: 'active-route-glow',
          type: 'line',
          source: 'active-route',
          filter: ['==', ['get', 'is_canonical'], true],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 9,
            'line-opacity': isLight ? 0.25 : 0.22,
          },
        });
        map.addLayer({
          id: 'active-route-main',
          type: 'line',
          source: 'active-route',
          filter: ['==', ['get', 'is_canonical'], true],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': ['get', 'color'], 'line-width': 3.6, 'line-opacity': 0.95 },
        });
      }

      if (!map.getSource('qa-gaps')) {
        map.addSource('qa-gaps', { type: 'geojson', data: activeGapsDataRef.current });
        map.addLayer({
          id: 'qa-gaps-line',
          type: 'line',
          source: 'qa-gaps',
          layout: {
            visibility: showQaRef.current ? 'visible' : 'none',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#f43f5e',
            'line-width': 5,
            'line-dasharray': [2, 1.5],
            'line-opacity': 0.95,
          },
        });
      }

      if (!map.getSource('user-accuracy-halo')) {
        map.addSource('user-accuracy-halo', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.addLayer({
          id: 'user-accuracy-fill',
          type: 'fill',
          source: 'user-accuracy-halo',
          paint: { 'fill-color': '#0284c7', 'fill-opacity': isLight ? 0.16 : 0.14 },
        });
        map.addLayer({
          id: 'user-accuracy-ring',
          type: 'line',
          source: 'user-accuracy-halo',
          paint: { 'line-color': '#0284c7', 'line-width': 1.5, 'line-opacity': 0.55 },
        });
      }

      if (!map.getSource('all-mtc-stops')) {
        map.addSource('all-mtc-stops', { type: 'geojson', data: allStopsDataRef.current });
        map.addLayer({
          id: 'all-mtc-stops-dot',
          type: 'circle',
          source: 'all-mtc-stops',
          minzoom: 14.5,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 14.5, 4, 17, 6.5],
            'circle-color': isLight ? '#475569' : '#94a3b8',
            'circle-stroke-width': 1.5,
            'circle-stroke-color': isLight ? '#ffffff' : '#020617',
            'circle-opacity': 0.85,
          },
        });
      }

      if (!map.getSource('active-route-stops')) {
        map.addSource('active-route-stops', { type: 'geojson', data: activeStopsDataRef.current });
        map.addLayer({
          id: 'active-route-stops-dot',
          type: 'circle',
          source: 'active-route-stops',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 4, 15, 6.5],
            'circle-color': isLight ? '#ffffff' : '#0f172a',
            'circle-stroke-width': 2,
            'circle-stroke-color': ['get', 'color'],
          },
        });
      }

      if (!map.getSource('metro-stations')) {
        map.addSource('metro-stations', { type: 'geojson', data: metroDataRef.current });
        map.addLayer({
          id: 'metro-stations-dot',
          type: 'circle',
          source: 'metro-stations',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 14, 7],
            'circle-color': ['get', 'color'],
            'circle-stroke-width': 2,
            'circle-stroke-color': isLight ? '#ffffff' : '#020617',
          },
        });
      }

      if (!map.getSource('ride-upcoming-stops')) {
        map.addSource('ride-upcoming-stops', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        });
        map.addLayer({
          id: 'ride-upcoming-stops-dot',
          type: 'circle',
          source: 'ride-upcoming-stops',
          paint: {
            'circle-radius': 7,
            'circle-color': '#06b6d4',
            'circle-stroke-width': 2.5,
            'circle-stroke-color': isLight ? '#ffffff' : '#020617',
          },
        });
      }
    };

    syncCompactBadges();
    map.on('zoom', syncCompactBadges);
    map.on('moveend', emitBounds);

    const onMapError = (e: maplibregl.ErrorEvent): void => {
      if (e.error && e.error.message.toLowerCase().includes('style')) setStyleError(true);
    };
    map.on('error', onMapError);

    // Layer click/hover handlers survive style changes in MapLibre v5
    map.on('click', 'qa-gaps-line', (e) => {
      const feat = e.features?.[0];
      if (!feat) return;
      const div = document.createElement('div');
      div.className = 'text-xs font-semibold text-rose-500';
      div.textContent = String(feat.properties?.label ?? 'Flagged gap >1,000 m');
      popup.setLngLat(e.lngLat).setDOMContent(div).addTo(map);
      ensurePopupBelowHeader([e.lngLat.lng, e.lngLat.lat]);
    });
    map.on('click', 'all-mtc-stops-dot', (e) => {
      const sid = String(e.features?.[0]?.properties?.stop_id ?? '');
      if (sid) onSelectStopRef.current(sid);
    });
    map.on('mouseenter', 'all-mtc-stops-dot', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'all-mtc-stops-dot', () => {
      map.getCanvas().style.cursor = '';
    });
    map.on('click', 'active-route-stops-dot', (e) => {
      const sid = String(e.features?.[0]?.properties?.stop_id ?? '');
      if (sid) onSelectStopRef.current(sid);
    });
    map.on('mouseenter', 'active-route-stops-dot', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'active-route-stops-dot', () => {
      map.getCanvas().style.cursor = '';
    });
    map.on('click', 'metro-stations-dot', (e) => {
      const sid = String(e.features?.[0]?.properties?.stop_id ?? '');
      if (sid) onSelectMetroRef.current(sid);
    });
    map.on('mouseenter', 'metro-stations-dot', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'metro-stations-dot', () => {
      map.getCanvas().style.cursor = '';
    });

    map.on('style.load', () => {
      installCustomLayers();
      setStyleEpoch((n) => n + 1);
    });

    map.on('load', () => {
      installCustomLayers();
      emitBounds();
      setMapReady(true);
    });

    const guindy = metroStations.find((s) => s.stop_id === 'guindy');
    let guindyMarker: maplibregl.Marker | null = null;
    if (guindy) {
      const metroEl = document.createElement('button');
      metroEl.type = 'button';
      metroEl.className =
        'metro-guindy-pin flex items-center gap-1.5 rounded-full border border-cyan-500/80 bg-white/95 px-2.5 py-1 text-[10.5px] font-bold text-cyan-800 shadow-xl backdrop-blur-md cursor-pointer dark:border-cyan-300/90 dark:bg-slate-950/95 dark:text-cyan-200';
      const dot = document.createElement('span');
      dot.className = 'inline-block h-2 w-2 rounded-full bg-cyan-500 dark:bg-cyan-400';
      const label = document.createElement('span');
      label.textContent = guindy.name_ta
        ? `M · ${guindy.name} (${guindy.name_ta})`
        : `M · ${guindy.name}`;
      metroEl.appendChild(dot);
      metroEl.appendChild(label);
      metroEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onSelectMetroRef.current('guindy');
      });
      guindyMarker = new maplibregl.Marker({ element: metroEl, anchor: 'bottom' })
        .setLngLat([guindy.lon, guindy.lat])
        .addTo(map);
    }

    const busesMap = busesRef.current;
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      for (const entry of busesMap.values()) entry.marker.remove();
      busesMap.clear();
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      guindyMarker?.remove();
      popup.remove();
      map.off('zoom', syncCompactBadges);
      map.off('moveend', emitBounds);
      map.off('error', onMapError);
      map.remove();
      mapRef.current = null;
      popupRef.current = null;
    };
  }, [metroStations, metroGeoJson]);

  // Switch Carto Dark Matter <-> Carto Positron smoothly while preserving map state
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || loadedStyleThemeRef.current === theme) return;
    loadedStyleThemeRef.current = theme;
    setStyleError(false);
    map.setStyle(theme === 'light' ? CARTO_LIGHT_STYLE : CARTO_DARK_STYLE);
  }, [mapReady, theme]);

  // Update active route lines, route stop dots & QA gap layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const rSrc = map.getSource('active-route') as maplibregl.GeoJSONSource | undefined;
    if (rSrc) rSrc.setData(activeRouteGeoJson);
    const rsSrc = map.getSource('active-route-stops') as maplibregl.GeoJSONSource | undefined;
    if (rsSrc) rsSrc.setData(activeRouteStopsGeoJson);
    const gSrc = map.getSource('qa-gaps') as maplibregl.GeoJSONSource | undefined;
    if (gSrc) gSrc.setData(activeGapsGeoJson);
  }, [mapReady, styleEpoch, activeRouteGeoJson, activeRouteStopsGeoJson, activeGapsGeoJson]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const sSrc = map.getSource('all-mtc-stops') as maplibregl.GeoJSONSource | undefined;
    if (sSrc) sSrc.setData(allStopsGeoJson);
  }, [mapReady, styleEpoch, allStopsGeoJson]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.getLayer('qa-gaps-line')) return;
    map.setLayoutProperty('qa-gaps-line', 'visibility', showQaOverlay ? 'visible' : 'none');
  }, [mapReady, styleEpoch, showQaOverlay]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusTarget) return;
    map.flyTo({
      center: [focusTarget.lon, focusTarget.lat],
      zoom: Math.max(map.getZoom(), focusTarget.zoom ?? 14.2),
      duration: 650,
    });
  }, [mapReady, focusTarget]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const haloSrc = map.getSource('user-accuracy-halo') as maplibregl.GeoJSONSource | undefined;
    if (!userLocation) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      if (haloSrc) haloSrc.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    if (haloSrc) {
      haloSrc.setData(
        createAccuracyCircleGeoJson(userLocation.lon, userLocation.lat, userAccuracyM),
      );
    }
    if (!userMarkerRef.current) {
      const wrap = document.createElement('div');
      wrap.className = 'user-gps-marker';
      wrap.setAttribute('aria-label', 'You are here');
      const ring = document.createElement('div');
      ring.className = 'user-gps-ring';
      const core = document.createElement('div');
      core.className = 'user-gps-core';
      wrap.appendChild(ring);
      wrap.appendChild(core);
      userMarkerRef.current = new maplibregl.Marker({ element: wrap, anchor: 'center' })
        .setLngLat([userLocation.lon, userLocation.lat])
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat([userLocation.lon, userLocation.lat]);
    }
  }, [mapReady, styleEpoch, userLocation, userAccuracyM]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (rideBusId) {
      popupRef.current?.remove();
      const entry = busesRef.current.get(rideBusId);
      if (!preRideCameraRef.current) {
        const c = map.getCenter();
        preRideCameraRef.current = {
          center: [c.lng, c.lat],
          zoom: map.getZoom(),
          pitch: map.getPitch(),
          bearing: map.getBearing(),
        };
      }
      if (map.getLayer('buildings-3d')) {
        map.setLayoutProperty('buildings-3d', 'visibility', 'visible');
      }
      if (entry) {
        rideCameraRef.current = {
          lon: entry.current.lon,
          lat: entry.current.lat,
          bearing: entry.currentHeading,
        };
        map.easeTo({
          center: [entry.current.lon, entry.current.lat],
          zoom: 16.2,
          pitch: 60,
          bearing: entry.currentHeading,
          duration: 900,
        });
      }
    } else {
      if (map.getLayer('buildings-3d')) {
        map.setLayoutProperty('buildings-3d', 'visibility', 'none');
      }
      rideCameraRef.current = null;
      const saved = preRideCameraRef.current;
      if (saved) {
        preRideCameraRef.current = null;
        map.easeTo({
          center: saved.center,
          zoom: saved.zoom,
          pitch: saved.pitch,
          bearing: saved.bearing,
          duration: 750,
        });
      }
    }
  }, [mapReady, rideBusId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('ride-upcoming-stops') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (!rideBusId || !stopsLoaded) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    const veh = vehicles.find((v) => v.vehicleId === rideBusId);
    if (!veh) {
      src.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    const features: GeoJSON.Feature[] = [];
    for (const stu of veh.nextStops.slice(0, 3)) {
      const s = stopsLoaded.byId.get(stu.stopId);
      if (!s) continue;
      features.push({
        type: 'Feature',
        properties: { name: s.name },
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      });
    }
    src.setData({ type: 'FeatureCollection', features });
  }, [mapReady, styleEpoch, rideBusId, vehicles, stopsLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const nowMs = performance.now();
    const visibleIds = new Set<string>();
    const busesMap = busesRef.current;

    for (const vehicle of vehicles) {
      visibleIds.add(vehicle.vehicleId);
      const isActiveRoute = activeRouteChunk?.id === vehicle.routeId;
      const tripMeta = isActiveRoute ? lookupTripInChunk(activeRouteChunk, vehicle.tripId) : null;
      const matchedPoly = tripMeta ? (polylineByShapeId.get(tripMeta.shapeId) ?? null) : null;

      const existing = busesMap.get(vehicle.vehicleId);
      const freshness = classifyFreshness(vehicle.timestamp, nowSecRef.current);

      if (!existing) {
        const handle = createBusMarkerElement(vehicle.vehicleId, vehicle.routeId, () => {
          onSelectBusRef.current(vehicle);
        });
        const initialHeading = vehicle.bearing ?? 0;
        updateBusMarkerVisuals(
          handle,
          freshness,
          initialHeading,
          selectedBusIdRef.current === vehicle.vehicleId,
        );
        const marker = new maplibregl.Marker({ element: handle.element, anchor: 'center' })
          .setLngLat([vehicle.lon, vehicle.lat])
          .addTo(map);
        busesMap.set(vehicle.vehicleId, {
          marker,
          handle,
          vehicle,
          from: { lon: vehicle.lon, lat: vehicle.lat },
          to: { lon: vehicle.lon, lat: vehicle.lat },
          current: { lon: vehicle.lon, lat: vehicle.lat },
          fromHeading: initialHeading,
          toHeading: initialHeading,
          currentHeading: initialHeading,
          startMs: nowMs,
          durationMs: 1,
          polylineIndex: matchedPoly,
        });
      } else {
        existing.polylineIndex = matchedPoly;
        const moved =
          Math.abs(existing.to.lat - vehicle.lat) > 1e-6 ||
          Math.abs(existing.to.lon - vehicle.lon) > 1e-6;
        existing.vehicle = vehicle;
        if (moved) {
          existing.from = { ...existing.current };
          existing.to = { lon: vehicle.lon, lat: vehicle.lat };
          existing.fromHeading = existing.currentHeading;
          existing.toHeading = vehicle.bearing ?? existing.currentHeading;
          existing.startMs = nowMs;
          existing.durationMs = ANIMATION_DURATION_MS;
        } else if (vehicle.bearing !== null) {
          existing.toHeading = vehicle.bearing;
        }
        updateBusMarkerVisuals(
          existing.handle,
          freshness,
          existing.currentHeading,
          selectedBusIdRef.current === vehicle.vehicleId,
        );
      }
    }

    for (const [vid, entry] of busesMap.entries()) {
      if (!visibleIds.has(vid)) {
        entry.marker.remove();
        busesMap.delete(vid);
      }
    }
  }, [mapReady, vehicles, activeRouteChunk, polylineByShapeId]);

  useEffect(() => {
    for (const [vid, entry] of busesRef.current.entries()) {
      const freshness = classifyFreshness(entry.vehicle.timestamp, nowSec);
      updateBusMarkerVisuals(entry.handle, freshness, entry.currentHeading, selectedBusId === vid);
    }
  }, [nowSec, selectedBusId]);

  useEffect(() => {
    if (!mapReady) return;
    const tick = (frameMs: number): void => {
      for (const entry of busesRef.current.values()) {
        if (entry.durationMs <= 1) continue;
        const rawT = Math.max(0, Math.min(1, (frameMs - entry.startMs) / entry.durationMs));
        const step = interpolateAlongRoute(entry.from, entry.to, rawT, entry.polylineIndex);
        entry.current = { lon: step.coord[0], lat: step.coord[1] };
        const targetHeading = step.usedPolyline
          ? step.heading
          : (entry.vehicle.bearing ?? step.heading);
        entry.currentHeading = interpolateAngle(
          entry.fromHeading,
          targetHeading,
          Math.min(1, rawT * 2.5),
        );
        entry.marker.setLngLat(step.coord);
        entry.handle.arrow.style.transform = `rotate(${Math.round(entry.currentHeading)}deg)`;
        if (rawT >= 1) entry.durationMs = 1;
      }

      const activeRideId = rideBusIdRef.current;
      const map = mapRef.current;
      if (activeRideId && map) {
        const rideEntry = busesRef.current.get(activeRideId);
        if (rideEntry) {
          const prev = rideCameraRef.current ?? {
            lon: rideEntry.current.lon,
            lat: rideEntry.current.lat,
            bearing: rideEntry.currentHeading,
          };
          const nextLon = prev.lon + (rideEntry.current.lon - prev.lon) * 0.08;
          const nextLat = prev.lat + (rideEntry.current.lat - prev.lat) * 0.08;
          const nextBearing = interpolateAngle(prev.bearing, rideEntry.currentHeading, 0.06);
          if (
            Math.hypot(nextLon - prev.lon, nextLat - prev.lat) > 1e-7 ||
            Math.abs(nextBearing - prev.bearing) > 0.05
          ) {
            rideCameraRef.current = { lon: nextLon, lat: nextLat, bearing: nextBearing };
            map.jumpTo({ center: [nextLon, nextLat], bearing: nextBearing, pitch: 60 });
          }
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [mapReady]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" aria-label="Live Chennai MTC Bus Map" />
      {!rideBusId && (
        <button
          type="button"
          onClick={onLocateMe}
          disabled={locatingUser}
          aria-label={t('locateMeLabel')}
          title={t('locateMeLabel')}
          className={`pointer-events-auto fixed bottom-[162px] right-[10px] z-[24] flex h-11 w-11 items-center justify-center rounded-xl border shadow-xl backdrop-blur-md transition disabled:opacity-65 ${
            geoErrorActive
              ? 'border-amber-500/70 bg-white/95 text-amber-700 dark:border-amber-400/70 dark:bg-slate-950/92 dark:text-amber-300'
              : userLocation
                ? 'border-sky-500/80 bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:border-sky-400/80 dark:bg-sky-500/20 dark:text-sky-300 dark:hover:bg-sky-500/30'
                : 'border-slate-300 bg-white/95 text-slate-800 hover:border-cyan-500 hover:text-cyan-700 dark:border-slate-700/80 dark:bg-slate-950/92 dark:text-slate-100 dark:hover:border-cyan-400/60 dark:hover:text-cyan-300'
          }`}
        >
          {locatingUser ? (
            <Loader2 className="h-5 w-5 animate-spin text-sky-500 dark:text-sky-300" />
          ) : (
            <LocateFixed className="h-5 w-5" />
          )}
        </button>
      )}
      {styleError && (
        <div className="pointer-events-auto fixed left-1/2 top-24 z-30 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-amber-500/40 bg-white/95 px-3.5 py-2 text-xs text-amber-800 shadow-xl dark:bg-slate-950/92 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
          <span>{t('styleLoadError')}</span>
        </div>
      )}
      {showQaOverlay && (
        <div className="pointer-events-auto fixed bottom-[216px] right-2.5 z-20 w-60 rounded-2xl border border-rose-500/40 bg-white/95 p-3 text-[10.5px] text-slate-700 shadow-2xl backdrop-blur-md sm:bottom-4 sm:right-14 sm:w-64 dark:bg-slate-950/92 dark:text-slate-200">
          <div className="font-bold text-rose-600 dark:text-rose-300">{t('qaOverlayTitle')}</div>
          <p className="mt-1">
            {activeRouteChunk
              ? `Route ${activeRouteChunk.id}: ${Object.keys(activeRouteChunk.gaps).length} shape(s) with segments >1,000 m`
              : 'Select any route to highlight >1,000 m shape gaps (753 shapes flagged citywide).'}
          </p>
        </div>
      )}
    </div>
  );
}
