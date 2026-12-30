import { estimateWalkMinutes, getIstDateParts, getIstMidnightEpoch } from './eta';
import { formatIstClock } from './freshness';
import { haversineMeters } from './geo';
import type { Language } from './i18n';
import type {
  CalendarRule,
  MetroStationV3,
  RouteChunkV3,
  RouteGraphData,
  RouteIndexEntry,
  StopIndexEntry,
} from '../types/transit';

export interface PlacePickV3 {
  id: string;
  label: string;
  sublabel: string;
  kind: 'metro' | 'stop' | 'gps';
  lat: number;
  lon: number;
  stopId?: string;
  metroStationId?: string;
  lines?: string[];
}

export interface JourneyLegV3 {
  mode: 'walk' | 'bus' | 'metro';
  routeLabel: string;
  directionLabel?: string;
  fromName: string;
  toName: string;
  stopCount: number; // number of intermediate/ride stops for bus/metro
  durationMin: number;
  distanceM: number;
  isApproxWalk: boolean;
  lat: number;
  lon: number;
  toLat: number;
  toLon: number;
  routeId?: string;
  isTransferSameStop?: boolean;
  isSingleDirection?: boolean;
}

export interface JourneyOptionV3 {
  id: string;
  kind: 'DIRECT_BUS' | 'METRO_PLUS_BUS' | 'TRANSFER_BUS';
  transfers: number;
  totalWalkM: number;
  totalDurationMin: number;
  summaryTitle: string;
  legs: JourneyLegV3[];
  routeIdsToHighlight: string[];
}

const MAX_CLUSTER_RADIUS_M = 650;
const METRO_AVG_KMH = 30;
const METRO_WAIT_MIN = 6;
const BUS_TRANSFER_WAIT_MIN = 6;
const WALK_TRANSFER_IGNORE_M = 25;

/** Format a single journey leg into beginner-friendly step-by-step text (EN or Tamil). */
export function formatJourneyStepText(leg: JourneyLegV3, lang: Language): string {
  if (leg.mode === 'walk') {
    if (lang === 'ta') {
      return `${leg.toName} செல்ல ~${leg.durationMin} நிமிடம் (${leg.distanceM} மீ தோராயம்) நடக்கவும்`;
    }
    return `Walk ~${leg.durationMin} min (${leg.distanceM} m approx.) to ${leg.toName}`;
  }
  if (leg.mode === 'metro') {
    if (lang === 'ta') {
      return `${leg.routeLabel} மெட்ரோவில் ${leg.fromName}-இல் ஏறி ${leg.toName}-இல் இறங்கவும் (~${leg.durationMin} நிமி, தோராயம்)`;
    }
    return `Take ${leg.routeLabel} from ${leg.fromName} to ${leg.toName} (~${leg.durationMin} min, approx.)`;
  }
  const stopsWordEn = leg.stopCount === 1 ? 'stop' : 'stops';
  const dirPart = leg.directionLabel ? ` toward ${leg.directionLabel}` : '';
  const dirPartTa = leg.directionLabel ? ` (${leg.directionLabel} செல்லும்)` : '';
  if (lang === 'ta') {
    return `${leg.fromName}-இல் Bus ${leg.routeLabel}${dirPartTa}-இல் ஏறி, ${leg.stopCount} நிறுத்தங்களுக்குப் பிறகு ${leg.toName}-இல் இறங்கவும் (~${leg.durationMin} நிமி)`;
  }
  return `Take Bus ${leg.routeLabel}${dirPart} from ${leg.fromName} · get down in ${leg.stopCount} ${stopsWordEn} at ${leg.toName} (~${leg.durationMin} min)`;
}

function estimateMetroLeg(a: MetroStationV3, b: MetroStationV3): { distM: number; mins: number } {
  const distM = haversineMeters({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon });
  const rideMin = Math.max(3, Math.ceil(distM / ((METRO_AVG_KMH * 1000) / 60)));
  const sameLine = a.lines.some((l) => b.lines.includes(l));
  return { distM: Math.round(distM), mins: rideMin + METRO_WAIT_MIN + (sameLine ? 0 : 7) };
}

function parsePatternKey(patKey: string): { routeId: string; dirStr: string } {
  const idx = patKey.indexOf('|');
  if (idx < 0) return { routeId: patKey, dirStr: '0' };
  return { routeId: patKey.slice(0, idx), dirStr: patKey.slice(idx + 1) };
}

function findStopIndexInPattern(stops: string[], stopId: string): number {
  return stops.indexOf(stopId);
}

/**
 * Full-Chennai routing across ALL 2,118 canonical MTC patterns & ALL 41 CMRL stations.
 * Uses inverted stop->patterns index so Direct + Metro+Bus + 1-Transfer run in <20 ms.
 * Zero invented transfers: Bus->Bus transfers require an exact shared GTFS stop_id.
 */
export function planCityJourneys(
  from: PlacePickV3,
  to: PlacePickV3,
  stopsList: StopIndexEntry[],
  stopsById: Map<string, StopIndexEntry>,
  metroStations: MetroStationV3[],
  graph: RouteGraphData,
  inverted: Map<string, string[]>,
): JourneyOptionV3[] {
  if (haversineMeters({ lat: from.lat, lon: from.lon }, { lat: to.lat, lon: to.lon }) < 120) {
    return [];
  }

  // Cluster stops near origin & destination (solves opposite-side duplicate stop names!)
  const findCluster = (place: PlacePickV3): Array<{ stop: StopIndexEntry; distM: number }> => {
    const out: Array<{ stop: StopIndexEntry; distM: number }> = [];
    if (place.kind === 'stop' && place.stopId) {
      const exact = stopsById.get(place.stopId);
      if (exact) out.push({ stop: exact, distM: 0 });
    }
    for (const s of stopsList) {
      if (s.stopId === place.stopId) continue;
      if (Math.abs(s.lat - place.lat) > 0.008 || Math.abs(s.lon - place.lon) > 0.008) continue;
      const d = haversineMeters({ lat: place.lat, lon: place.lon }, { lat: s.lat, lon: s.lon });
      if (d <= MAX_CLUSTER_RADIUS_M) out.push({ stop: s, distM: d });
    }
    return out.sort((a, b) => a.distM - b.distM).slice(0, 14);
  };

  const fromCluster = findCluster(from);
  const toCluster = findCluster(to);
  const fromDist = new Map(fromCluster.map((x) => [x.stop.stopId, x.distM]));
  const toDist = new Map(toCluster.map((x) => [x.stop.stopId, x.distM]));

  // Patterns touching origin cluster and destination cluster
  const fromPatterns = new Set<string>();
  for (const x of fromCluster) {
    for (const pk of inverted.get(x.stop.stopId) ?? []) fromPatterns.add(pk);
  }
  const toPatterns = new Set<string>();
  for (const x of toCluster) {
    for (const pk of inverted.get(x.stop.stopId) ?? []) toPatterns.add(pk);
  }

  const bestByKey = new Map<string, JourneyOptionV3>();
  const register = (opt: JourneyOptionV3, dedupeKey: string): void => {
    const prev = bestByKey.get(dedupeKey);
    if (
      !prev ||
      opt.transfers < prev.transfers ||
      (opt.transfers === prev.transfers && opt.totalWalkM < prev.totalWalkM) ||
      (opt.transfers === prev.transfers &&
        opt.totalWalkM === prev.totalWalkM &&
        opt.totalDurationMin < prev.totalDurationMin)
    ) {
      bestByKey.set(dedupeKey, opt);
    }
  };

  // 1) DIRECT MTC BUSES (intersection of fromPatterns & toPatterns)
  const directRouteIds = new Set<string>();
  for (const pk of fromPatterns) {
    if (!toPatterns.has(pk)) continue;
    const pat = graph.patterns[pk];
    if (!pat) continue;
    const { routeId } = parsePatternKey(pk);

    let bestI = -1;
    let bestBoardD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < pat.s.length; i += 1) {
      const sid = pat.s[i];
      if (!sid) continue;
      const d = fromDist.get(sid);
      if (d !== undefined && d < bestBoardD) {
        bestBoardD = d;
        bestI = i;
      }
    }
    if (bestI < 0) continue;

    let bestJ = -1;
    let bestAlightD = Number.POSITIVE_INFINITY;
    for (let j = bestI + 1; j < pat.s.length; j += 1) {
      const sid = pat.s[j];
      if (!sid) continue;
      const d = toDist.get(sid);
      if (d !== undefined && d < bestAlightD) {
        bestAlightD = d;
        bestJ = j;
      }
    }
    if (bestJ < 0) continue;

    const boardStop = stopsById.get(pat.s[bestI]!);
    const alightStop = stopsById.get(pat.s[bestJ]!);
    if (!boardStop || !alightStop) continue;

    const startOff = pat.d[bestI] ?? 0;
    const endOff = pat.d[bestJ] ?? startOff;
    const rideMin = Math.max(2, Math.round((endOff - startOff) / 60));
    const walkStartM = Math.round(bestBoardD);
    const walkEndM = Math.round(bestAlightD);
    const walkStartMin = walkStartM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(walkStartM) : 0;
    const walkEndMin = walkEndM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(walkEndM) : 0;

    const legs: JourneyLegV3[] = [];
    if (walkStartM > WALK_TRANSFER_IGNORE_M) {
      legs.push({
        mode: 'walk',
        routeLabel: 'Walk',
        fromName: from.label,
        toName: boardStop.name,
        stopCount: 0,
        durationMin: walkStartMin,
        distanceM: walkStartM,
        isApproxWalk: true,
        lat: from.lat,
        lon: from.lon,
        toLat: boardStop.lat,
        toLon: boardStop.lon,
      });
    }
    legs.push({
      mode: 'bus',
      routeLabel: routeId,
      directionLabel: pat.t,
      fromName: boardStop.name,
      toName: alightStop.name,
      stopCount: bestJ - bestI,
      durationMin: rideMin,
      distanceM: 0,
      isApproxWalk: false,
      lat: boardStop.lat,
      lon: boardStop.lon,
      toLat: alightStop.lat,
      toLon: alightStop.lon,
      routeId,
    });
    if (walkEndM > WALK_TRANSFER_IGNORE_M) {
      legs.push({
        mode: 'walk',
        routeLabel: 'Walk',
        fromName: alightStop.name,
        toName: to.label,
        stopCount: 0,
        durationMin: walkEndMin,
        distanceM: walkEndM,
        isApproxWalk: true,
        lat: alightStop.lat,
        lon: alightStop.lon,
        toLat: to.lat,
        toLon: to.lon,
      });
    }

    directRouteIds.add(routeId);
    register(
      {
        id: `direct-${pk}-${boardStop.stopId}-${alightStop.stopId}`,
        kind: 'DIRECT_BUS',
        transfers: 0,
        totalWalkM: walkStartM + walkEndM,
        totalDurationMin: walkStartMin + rideMin + walkEndMin,
        summaryTitle: `Bus ${routeId}`,
        legs,
        routeIdsToHighlight: [routeId],
      },
      `direct:${routeId}`,
    );
  }

  // 2) COMBINED METRO + BUS via ALL 41 CMRL stations (uses pre-joined 500 m feeders!)
  const findNearestMetro = (p: PlacePickV3): { st: MetroStationV3; distM: number } | null => {
    if (p.kind === 'metro' && p.metroStationId) {
      const exact = metroStations.find((s) => s.stop_id === p.metroStationId);
      if (exact) return { st: exact, distM: 0 };
    }
    let best: { st: MetroStationV3; distM: number } | null = null;
    for (const st of metroStations) {
      if (Math.abs(st.lat - p.lat) > 0.015 || Math.abs(st.lon - p.lon) > 0.015) continue;
      const d = haversineMeters({ lat: p.lat, lon: p.lon }, { lat: st.lat, lon: st.lon });
      if (d <= 1200 && (!best || d < best.distM)) {
        best = { st, distM: d };
      }
    }
    return best;
  };

  const startMetro = findNearestMetro(from);
  const endMetro = findNearestMetro(to);

  // Case A: Metro (startMetro -> any transfer hub station) -> 500 m feeder Bus -> To
  if (startMetro) {
    const startWalkM = Math.round(startMetro.distM);
    const startWalkMin = startWalkM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(startWalkM) : 0;

    for (const hub of metroStations) {
      if (hub.stop_id === startMetro.st.stop_id) continue;
      if (hub.feeders.length === 0) continue;
      const metroRide = estimateMetroLeg(startMetro.st, hub);
      const sameLine = startMetro.st.lines.some((l) => hub.lines.includes(l));

      for (const [fSid, fDist] of hub.feeders) {
        const patternsAtFeeder = inverted.get(fSid) ?? [];
        for (const pk of patternsAtFeeder) {
          if (!toPatterns.has(pk)) continue;
          const pat = graph.patterns[pk];
          if (!pat) continue;
          const boardI = findStopIndexInPattern(pat.s, fSid);
          if (boardI < 0) continue;
          let alightJ = -1;
          let endD = Number.POSITIVE_INFINITY;
          for (let j = boardI + 1; j < pat.s.length; j += 1) {
            const d = toDist.get(pat.s[j]!);
            if (d !== undefined && d < endD) {
              endD = d;
              alightJ = j;
            }
          }
          if (alightJ < 0) continue;
          const { routeId } = parsePatternKey(pk);
          const boardStop = stopsById.get(fSid);
          const alightStop = stopsById.get(pat.s[alightJ]!);
          if (!boardStop || !alightStop) continue;

          const fWalkM = Math.round(fDist);
          const fWalkMin = fWalkM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(fWalkM) : 0;
          const eWalkM = Math.round(endD);
          const eWalkMin = eWalkM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(eWalkM) : 0;
          const busMin = Math.max(
            2,
            Math.round(((pat.d[alightJ] ?? 0) - (pat.d[boardI] ?? 0)) / 60),
          );

          const legs: JourneyLegV3[] = [];
          if (startWalkM > WALK_TRANSFER_IGNORE_M) {
            legs.push({
              mode: 'walk',
              routeLabel: 'Walk',
              fromName: from.label,
              toName: `${startMetro.st.name} Metro`,
              stopCount: 0,
              durationMin: startWalkMin,
              distanceM: startWalkM,
              isApproxWalk: true,
              lat: from.lat,
              lon: from.lon,
              toLat: startMetro.st.lat,
              toLon: startMetro.st.lon,
            });
          }
          legs.push({
            mode: 'metro',
            routeLabel: sameLine ? 'CMRL Metro' : 'CMRL Metro (line change)',
            fromName: startMetro.st.name,
            toName: hub.name_ta ? `${hub.name} (${hub.name_ta})` : hub.name,
            stopCount: 0,
            durationMin: metroRide.mins,
            distanceM: metroRide.distM,
            isApproxWalk: false,
            lat: startMetro.st.lat,
            lon: startMetro.st.lon,
            toLat: hub.lat,
            toLon: hub.lon,
          });
          if (fWalkM > WALK_TRANSFER_IGNORE_M) {
            legs.push({
              mode: 'walk',
              routeLabel: 'Feeder walk',
              fromName: hub.name,
              toName: boardStop.name,
              stopCount: 0,
              durationMin: fWalkMin,
              distanceM: fWalkM,
              isApproxWalk: true,
              lat: hub.lat,
              lon: hub.lon,
              toLat: boardStop.lat,
              toLon: boardStop.lon,
            });
          }
          legs.push({
            mode: 'bus',
            routeLabel: routeId,
            directionLabel: pat.t,
            fromName: boardStop.name,
            toName: alightStop.name,
            stopCount: alightJ - boardI,
            durationMin: busMin,
            distanceM: 0,
            isApproxWalk: false,
            lat: boardStop.lat,
            lon: boardStop.lon,
            toLat: alightStop.lat,
            toLon: alightStop.lon,
            routeId,
          });
          if (eWalkM > WALK_TRANSFER_IGNORE_M) {
            legs.push({
              mode: 'walk',
              routeLabel: 'Walk',
              fromName: alightStop.name,
              toName: to.label,
              stopCount: 0,
              durationMin: eWalkMin,
              distanceM: eWalkM,
              isApproxWalk: true,
              lat: alightStop.lat,
              lon: alightStop.lon,
              toLat: to.lat,
              toLon: to.lon,
            });
          }

          register(
            {
              id: `mb-${startMetro.st.stop_id}-${hub.stop_id}-${routeId}`,
              kind: 'METRO_PLUS_BUS',
              transfers: sameLine ? 1 : 2,
              totalWalkM: startWalkM + fWalkM + eWalkM,
              totalDurationMin: startWalkMin + metroRide.mins + fWalkMin + busMin + eWalkMin,
              summaryTitle: `Metro → ${hub.name} → Bus ${routeId}`,
              legs,
              routeIdsToHighlight: [routeId],
            },
            `mb:${hub.stop_id}:${routeId}`,
          );
        }
      }
    }
  }

  // Case B: From -> Bus -> hub 500 m feeder -> Metro -> endMetro
  if (endMetro) {
    const endWalkM = Math.round(endMetro.distM);
    const endWalkMin = endWalkM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(endWalkM) : 0;

    for (const hub of metroStations) {
      if (hub.stop_id === endMetro.st.stop_id) continue;
      if (hub.feeders.length === 0) continue;
      const metroRide = estimateMetroLeg(hub, endMetro.st);
      const sameLine = hub.lines.some((l) => endMetro.st.lines.includes(l));

      for (const [fSid, fDist] of hub.feeders) {
        const patternsAtFeeder = inverted.get(fSid) ?? [];
        for (const pk of patternsAtFeeder) {
          if (!fromPatterns.has(pk)) continue;
          const pat = graph.patterns[pk];
          if (!pat) continue;
          const alightJ = findStopIndexInPattern(pat.s, fSid);
          if (alightJ <= 0) continue;
          let boardI = -1;
          let startD = Number.POSITIVE_INFINITY;
          for (let i = 0; i < alightJ; i += 1) {
            const d = fromDist.get(pat.s[i]!);
            if (d !== undefined && d < startD) {
              startD = d;
              boardI = i;
            }
          }
          if (boardI < 0) continue;
          const { routeId } = parsePatternKey(pk);
          const boardStop = stopsById.get(pat.s[boardI]!);
          const alightStop = stopsById.get(fSid);
          if (!boardStop || !alightStop) continue;

          const sWalkM = Math.round(startD);
          const sWalkMin = sWalkM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(sWalkM) : 0;
          const fWalkM = Math.round(fDist);
          const fWalkMin = fWalkM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(fWalkM) : 0;
          const busMin = Math.max(
            2,
            Math.round(((pat.d[alightJ] ?? 0) - (pat.d[boardI] ?? 0)) / 60),
          );

          const legs: JourneyLegV3[] = [];
          if (sWalkM > WALK_TRANSFER_IGNORE_M) {
            legs.push({
              mode: 'walk',
              routeLabel: 'Walk',
              fromName: from.label,
              toName: boardStop.name,
              stopCount: 0,
              durationMin: sWalkMin,
              distanceM: sWalkM,
              isApproxWalk: true,
              lat: from.lat,
              lon: from.lon,
              toLat: boardStop.lat,
              toLon: boardStop.lon,
            });
          }
          legs.push({
            mode: 'bus',
            routeLabel: routeId,
            directionLabel: pat.t,
            fromName: boardStop.name,
            toName: alightStop.name,
            stopCount: alightJ - boardI,
            durationMin: busMin,
            distanceM: 0,
            isApproxWalk: false,
            lat: boardStop.lat,
            lon: boardStop.lon,
            toLat: alightStop.lat,
            toLon: alightStop.lon,
            routeId,
          });
          if (fWalkM > WALK_TRANSFER_IGNORE_M) {
            legs.push({
              mode: 'walk',
              routeLabel: 'Feeder walk',
              fromName: alightStop.name,
              toName: hub.name,
              stopCount: 0,
              durationMin: fWalkMin,
              distanceM: fWalkM,
              isApproxWalk: true,
              lat: alightStop.lat,
              lon: alightStop.lon,
              toLat: hub.lat,
              toLon: hub.lon,
            });
          }
          legs.push({
            mode: 'metro',
            routeLabel: sameLine ? 'CMRL Metro' : 'CMRL Metro (line change)',
            fromName: hub.name_ta ? `${hub.name} (${hub.name_ta})` : hub.name,
            toName: endMetro.st.name,
            stopCount: 0,
            durationMin: metroRide.mins,
            distanceM: metroRide.distM,
            isApproxWalk: false,
            lat: hub.lat,
            lon: hub.lon,
            toLat: endMetro.st.lat,
            toLon: endMetro.st.lon,
          });
          if (endWalkM > WALK_TRANSFER_IGNORE_M) {
            legs.push({
              mode: 'walk',
              routeLabel: 'Walk',
              fromName: `${endMetro.st.name} Metro`,
              toName: to.label,
              stopCount: 0,
              durationMin: endWalkMin,
              distanceM: endWalkM,
              isApproxWalk: true,
              lat: endMetro.st.lat,
              lon: endMetro.st.lon,
              toLat: to.lat,
              toLon: to.lon,
            });
          }

          register(
            {
              id: `bm-${routeId}-${hub.stop_id}-${endMetro.st.stop_id}`,
              kind: 'METRO_PLUS_BUS',
              transfers: sameLine ? 1 : 2,
              totalWalkM: sWalkM + fWalkM + endWalkM,
              totalDurationMin: sWalkMin + busMin + fWalkMin + metroRide.mins + endWalkM,
              summaryTitle: `Bus ${routeId} → ${hub.name} → Metro`,
              legs,
              routeIdsToHighlight: [routeId],
            },
            `bm:${hub.stop_id}:${routeId}`,
          );
        }
      }
    }
  }

  // 3) 1-TRANSFER BUS -> BUS (only exact shared GTFS stop_id; fast indexed lookup)
  if (directRouteIds.size < 3) {
    // Map every stop reachable downstream from origin patterns -> earliest leg1 info
    const reachFromOrigin = new Map<
      string,
      {
        routeId: string;
        patKey: string;
        boardIdx: number;
        xferIdx: number;
        leg1Min: number;
        sWalkM: number;
      }
    >();
    const sampleFromPatterns = [...fromPatterns].slice(0, 60);
    for (const pk of sampleFromPatterns) {
      const pat = graph.patterns[pk];
      if (!pat) continue;
      const { routeId } = parsePatternKey(pk);
      let boardI = -1;
      let sDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < pat.s.length; i += 1) {
        const d = fromDist.get(pat.s[i]!);
        if (d !== undefined && d < sDist) {
          sDist = d;
          boardI = i;
        }
      }
      if (boardI < 0) continue;
      for (let k = boardI + 1; k < pat.s.length; k += 1) {
        const xSid = pat.s[k]!;
        const leg1Min = Math.max(2, Math.round(((pat.d[k] ?? 0) - (pat.d[boardI] ?? 0)) / 60));
        const prev = reachFromOrigin.get(xSid);
        if (
          !prev ||
          leg1Min + Math.round(sDist / 75) < prev.leg1Min + Math.round(prev.sWalkM / 75)
        ) {
          reachFromOrigin.set(xSid, {
            routeId,
            patKey: pk,
            boardIdx: boardI,
            xferIdx: k,
            leg1Min,
            sWalkM: Math.round(sDist),
          });
        }
      }
    }

    const sampleToPatterns = [...toPatterns].slice(0, 60);
    for (const pk2 of sampleToPatterns) {
      const pat2 = graph.patterns[pk2];
      if (!pat2) continue;
      const { routeId: r2 } = parsePatternKey(pk2);
      if (directRouteIds.has(r2)) continue;

      let alightJ = -1;
      let eDist = Number.POSITIVE_INFINITY;
      for (let j = pat2.s.length - 1; j >= 0; j -= 1) {
        const d = toDist.get(pat2.s[j]!);
        if (d !== undefined && d < eDist) {
          eDist = d;
          alightJ = j;
        }
      }
      if (alightJ <= 0) continue;

      for (let m = 0; m < alightJ; m += 1) {
        const xSid = pat2.s[m]!;
        const leg1 = reachFromOrigin.get(xSid);
        if (!leg1 || leg1.routeId === r2 || directRouteIds.has(leg1.routeId)) continue;

        const pat1 = graph.patterns[leg1.patKey];
        if (!pat1) continue;
        const boardStop = stopsById.get(pat1.s[leg1.boardIdx]!);
        const xferStop = stopsById.get(xSid);
        const alightStop = stopsById.get(pat2.s[alightJ]!);
        if (!boardStop || !xferStop || !alightStop) continue;

        const leg2Min = Math.max(2, Math.round(((pat2.d[alightJ] ?? 0) - (pat2.d[m] ?? 0)) / 60));
        const sWalkMin =
          leg1.sWalkM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(leg1.sWalkM) : 0;
        const eWalkM = Math.round(eDist);
        const eWalkMin = eWalkM > WALK_TRANSFER_IGNORE_M ? estimateWalkMinutes(eWalkM) : 0;

        const legs: JourneyLegV3[] = [];
        if (leg1.sWalkM > WALK_TRANSFER_IGNORE_M) {
          legs.push({
            mode: 'walk',
            routeLabel: 'Walk',
            fromName: from.label,
            toName: boardStop.name,
            stopCount: 0,
            durationMin: sWalkMin,
            distanceM: leg1.sWalkM,
            isApproxWalk: true,
            lat: from.lat,
            lon: from.lon,
            toLat: boardStop.lat,
            toLon: boardStop.lon,
          });
        }
        legs.push({
          mode: 'bus',
          routeLabel: leg1.routeId,
          directionLabel: pat1.t,
          fromName: boardStop.name,
          toName: xferStop.name,
          stopCount: leg1.xferIdx - leg1.boardIdx,
          durationMin: leg1.leg1Min,
          distanceM: 0,
          isApproxWalk: false,
          lat: boardStop.lat,
          lon: boardStop.lon,
          toLat: xferStop.lat,
          toLon: xferStop.lon,
          routeId: leg1.routeId,
        });
        legs.push({
          mode: 'bus',
          routeLabel: r2,
          directionLabel: pat2.t,
          fromName: xferStop.name,
          toName: alightStop.name,
          stopCount: alightJ - m,
          durationMin: leg2Min,
          distanceM: 0,
          isApproxWalk: false,
          lat: xferStop.lat,
          lon: xferStop.lon,
          toLat: alightStop.lat,
          toLon: alightStop.lon,
          routeId: r2,
          isTransferSameStop: true,
        });
        if (eWalkM > WALK_TRANSFER_IGNORE_M) {
          legs.push({
            mode: 'walk',
            routeLabel: 'Walk',
            fromName: alightStop.name,
            toName: to.label,
            stopCount: 0,
            durationMin: eWalkMin,
            distanceM: eWalkM,
            isApproxWalk: true,
            lat: alightStop.lat,
            lon: alightStop.lon,
            toLat: to.lat,
            toLon: to.lon,
          });
        }

        register(
          {
            id: `xfer-${leg1.routeId}-${r2}-${xSid}`,
            kind: 'TRANSFER_BUS',
            transfers: 1,
            totalWalkM: leg1.sWalkM + eWalkM,
            totalDurationMin: sWalkMin + leg1.leg1Min + BUS_TRANSFER_WAIT_MIN + leg2Min + eWalkMin,
            summaryTitle: `Bus ${leg1.routeId} → ${r2}`,
            legs,
            routeIdsToHighlight: [leg1.routeId, r2],
          },
          `xfer:${leg1.routeId}->${r2}`,
        );
      }
    }
  }

  return [...bestByKey.values()]
    .sort((a, b) => {
      if (a.transfers !== b.transfers) return a.transfers - b.transfers;
      if (a.totalWalkM !== b.totalWalkM) return a.totalWalkM - b.totalWalkM;
      return a.totalDurationMin - b.totalDurationMin;
    })
    .slice(0, 8);
}

export interface RouteLiveCounts {
  live: number;
  aging: number;
  stale: number;
  active: number; // live + aging
}

/**
 * Live-aware journey re-ranking:
 * Within each transfer tier, routes with active live GPS buses (LIVE or AGING) rank
 * ABOVE dead 0-live routes (e.g. D70 with live buses ranks above D70X with 0 live buses).
 */
export function rankJourneysWithLiveCounts(
  options: JourneyOptionV3[],
  liveByRoute: Map<string, RouteLiveCounts>,
): JourneyOptionV3[] {
  const scoreOption = (
    opt: JourneyOptionV3,
  ): { hasLive: number; hasActive: number; totalActive: number } => {
    const busRoutes = opt.routeIdsToHighlight;
    if (busRoutes.length === 0) return { hasLive: 0, hasActive: 0, totalActive: 0 };
    let minLive = Number.POSITIVE_INFINITY;
    let minActive = Number.POSITIVE_INFINITY;
    let totalActive = 0;
    for (const rid of busRoutes) {
      const c = liveByRoute.get(rid.toUpperCase());
      const l = c?.live ?? 0;
      const a = c?.active ?? 0;
      if (l < minLive) minLive = l;
      if (a < minActive) minActive = a;
      totalActive += a;
    }
    return {
      hasLive: minLive > 0 ? 1 : 0,
      hasActive: minActive > 0 ? 1 : 0,
      totalActive,
    };
  };

  return [...options].sort((a, b) => {
    if (a.transfers !== b.transfers) return a.transfers - b.transfers;
    const sa = scoreOption(a);
    const sb = scoreOption(b);
    if (sa.hasLive !== sb.hasLive) return sb.hasLive - sa.hasLive;
    if (sa.hasActive !== sb.hasActive) return sb.hasActive - sa.hasActive;
    if (sa.totalActive !== sb.totalActive) return sb.totalActive - sa.totalActive;
    if (a.totalWalkM !== b.totalWalkM) return a.totalWalkM - b.totalWalkM;
    return a.totalDurationMin - b.totalDurationMin;
  });
}

export interface NextScheduledDepartureInfo {
  epochSec: number;
  istClock: string;
  minutesAway: number;
  destination: string;
  directionId: number;
}

const WEEKDAY_KEYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

/**
 * Find the next scheduled departure from a loaded RouteChunkV3 using Asia/Kolkata service dates
 * and supporting after-midnight (>= 24:00:00) trips.
 */
export function findNextScheduledDeparture(
  chunk: RouteChunkV3 | null,
  nowSec: number,
  calendar: CalendarRule[] = [],
  serviceIds: string[] = ['Regular', 'HSC'],
): NextScheduledDepartureInfo | null {
  if (!chunk) return null;
  const ist = getIstDateParts(nowSec);
  const midnight = getIstMidnightEpoch(ist.ymd);
  const dayKey = WEEKDAY_KEYS[ist.weekday];

  const activeSvcIdx = new Set<number>();
  serviceIds.forEach((sid, idx) => {
    const rule = calendar.find((r) => r.service_id === sid);
    if (!rule || !dayKey) {
      activeSvcIdx.add(idx);
    } else if (rule[dayKey] === '1') {
      activeSvcIdx.add(idx);
    }
  });

  let best: NextScheduledDepartureInfo | null = null;
  for (const [dStr, dir] of Object.entries(chunk.directions)) {
    const dirId = Number(dStr);
    for (const [, svcIdx, , startSecs, afterMid] of dir.trips) {
      if (activeSvcIdx.size > 0 && !activeSvcIdx.has(svcIdx)) continue;
      // Also check previous-day after-midnight runs between 00:00 and 03:00 IST
      const baseMidnight =
        afterMid === 1 && ist.secondsSinceMidnight < 3 * 3600 ? midnight - 86400 : midnight;
      const depEpoch = baseMidnight + startSecs;
      if (depEpoch < nowSec - 30) continue;
      if (!best || depEpoch < best.epochSec) {
        best = {
          epochSec: depEpoch,
          istClock: formatIstClock(depEpoch).slice(0, 5),
          minutesAway: Math.max(0, Math.ceil((depEpoch - nowSec) / 60)),
          destination: dir.destination,
          directionId: dirId,
        };
      }
    }
  }
  return best;
}

export interface CorridorAlternative {
  routeId: string;
  sharedStops: number;
  origin: string;
  destination: string;
}

/**
 * Find real MTC routes sharing >= 2 GTFS stops with the selected route
 * (e.g. D70X -> D70, S12CT -> S97/other corridor routes).
 */
export function findCorridorAlternativeRoutes(
  routeId: string,
  graph: RouteGraphData | null,
  routesById: Map<string, RouteIndexEntry>,
  limit = 6,
): CorridorAlternative[] {
  if (!graph) return [];
  const targetStops = new Set<string>();
  const prefix = `${routeId}|`;
  for (const [patKey, pat] of Object.entries(graph.patterns)) {
    if (patKey.startsWith(prefix)) {
      for (const sid of pat.s) targetStops.add(sid);
    }
  }
  if (targetStops.size === 0) return [];

  const sharedByRoute = new Map<string, Set<string>>();
  for (const [patKey, pat] of Object.entries(graph.patterns)) {
    const pipe = patKey.indexOf('|');
    const otherId = pipe > 0 ? patKey.slice(0, pipe) : patKey;
    if (otherId === routeId) continue;
    for (const sid of pat.s) {
      if (!targetStops.has(sid)) continue;
      let s = sharedByRoute.get(otherId);
      if (!s) {
        s = new Set<string>();
        sharedByRoute.set(otherId, s);
      }
      s.add(sid);
    }
  }

  return [...sharedByRoute.entries()]
    .filter(([, shared]) => shared.size >= 2)
    .map(([otherId, shared]) => {
      const meta = routesById.get(otherId);
      return {
        routeId: otherId,
        sharedStops: shared.size,
        origin: meta?.origin ?? '',
        destination: meta?.destination ?? '',
      };
    })
    .sort((a, b) => b.sharedStops - a.sharedStops)
    .slice(0, limit);
}
