import type {
  LiveVehicle,
  MetroStationV3,
  RouteIndexEntry,
  StopIndexEntry,
} from '../types/transit';

export type SearchCategoryV3 = 'route' | 'metro' | 'stop' | 'bus';

export interface GlobalSearchItemV3 {
  id: string;
  category: SearchCategoryV3;
  title: string;
  subtitle: string;
  routeId?: string;
  vehicleId?: string;
  stopEntry?: StopIndexEntry;
  metroStation?: MetroStationV3;
  lat?: number;
  lon?: number;
}

const TRANSLIT_ALIASES: Array<{ triggers: string[]; targets: string[] }> = [
  { triggers: ['kindi', 'gindi', 'guindi', 'கிண்டி'], targets: ['guindy', 'கிண்டி'] },
  { triggers: ['velacheri', 'velachery', 'வேளச்சேரி'], targets: ['velachery'] },
  {
    triggers: ['t nagar', 'tnagar', 't.nagar', 'thyagaraya', 'tiyagaraya'],
    targets: ['thyagaraya nagar', 't. nagar', 'panagal'],
  },
  { triggers: ['thambaram', 'tambaram', 'தாம்பரம்'], targets: ['tambaram'] },
  { triggers: ['tiruvanmiyur', 'thiruvanmiyur', 'திருவான்மியூர்'], targets: ['thiruvanmiyur'] },
  { triggers: ['ambathur', 'ambattur'], targets: ['ambattur'] },
  { triggers: ['saidapettai', 'saidapet', 'சைதாப்பேட்டை'], targets: ['saidapet', 'சைதாப்பேட்டை'] },
  {
    triggers: ['vimana', 'airport', 'meenambakkam', 'விமான'],
    targets: ['airport', 'meenambakkam'],
  },
  { triggers: ['central', 'சென்ட்ரல்', 'sentral'], targets: ['chennai central', 'சென்ட்ரல்'] },
  { triggers: ['alandur', 'aalandur', 'ஆலந்தூர்'], targets: ['alandur', 'ஆலந்தூர்'] },
  { triggers: ['adyar', 'adaiyar', 'அடையாறு'], targets: ['adyar'] },
  { triggers: ['koyambedu', 'cmbt', 'கோயம்பேடு'], targets: ['koyambedu'] },
  {
    triggers: ['sholinganallur', 'semmancheri', 'omr'],
    targets: ['sholinganallur', 'semmancheri'],
  },
];

export function expandChennaiQuery(raw: string): string[] {
  const clean = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return [];
  const terms = new Set<string>([clean]);
  for (const entry of TRANSLIT_ALIASES) {
    if (
      entry.triggers.some((tr) => clean.includes(tr) || (clean.length >= 4 && tr.includes(clean)))
    ) {
      for (const target of entry.targets) terms.add(target);
    }
  }
  return [...terms];
}

function matchesAny(haystack: string, terms: string[]): boolean {
  const low = haystack.toLowerCase();
  return terms.some((t) => low.includes(t));
}

/** Search ALL 1,117 MTC routes, 41 CMRL stations, 5,438 MTC stops, and active live buses. */
export function runGlobalSearchV3(
  rawQuery: string,
  params: {
    routes: RouteIndexEntry[];
    metroStations: MetroStationV3[];
    stops: StopIndexEntry[];
    vehicles: LiveVehicle[];
  },
): GlobalSearchItemV3[] {
  const { routes, metroStations, stops, vehicles } = params;
  const terms = expandChennaiQuery(rawQuery);

  if (terms.length === 0) {
    const featuredIds = ['D70', '5E', '119', '3', '51A', 'S97', '21G', '70V'];
    const starter: GlobalSearchItemV3[] = [];
    const guindy = metroStations.find((s) => s.stop_id === 'guindy');
    if (guindy) {
      starter.push({
        id: `metro:${guindy.stop_id}`,
        category: 'metro',
        title: guindy.name_ta ? `${guindy.name} (${guindy.name_ta}) Metro` : `${guindy.name} Metro`,
        subtitle: `CMRL Blue · ${guindy.feeders.length} feeder stops (500 m)`,
        metroStation: guindy,
        lat: guindy.lat,
        lon: guindy.lon,
      });
    }
    for (const rid of featuredIds) {
      const r = routes.find((x) => x.id === rid);
      if (!r) continue;
      starter.push({
        id: `route:${r.id}`,
        category: 'route',
        title: `MTC ${r.short}`,
        subtitle: `${r.origin} ↔ ${r.destination} (${r.tripCount} trips)`,
        routeId: r.id,
      });
    }
    return starter;
  }

  const out: GlobalSearchItemV3[] = [];

  // 1) Routes (exact short-name matches ranked first!)
  const routeHits: Array<{ item: GlobalSearchItemV3; score: number }> = [];
  for (const r of routes) {
    const hay = `${r.id} ${r.short} ${r.long} ${r.origin} ${r.destination}`;
    if (!matchesAny(hay, terms)) continue;
    const isExact = terms.includes(r.short.toLowerCase()) || terms.includes(r.id.toLowerCase());
    const startsWith = terms.some((t) => r.short.toLowerCase().startsWith(t));
    routeHits.push({
      score: isExact ? 0 : startsWith ? 1 : 2,
      item: {
        id: `route:${r.id}`,
        category: 'route',
        title: `MTC ${r.short}`,
        subtitle: `${r.origin || r.long} → ${r.destination || ''} · ${r.dirCount === 1 ? 'One-way' : '2-way'}`,
        routeId: r.id,
      },
    });
  }
  routeHits.sort((a, b) => a.score - b.score || a.item.title.localeCompare(b.item.title));
  out.push(...routeHits.slice(0, 10).map((x) => x.item));

  // 2) CMRL Metro stations (English + Tamil)
  for (const st of metroStations) {
    const hay = `${st.name} ${st.name_ta ?? ''} ${st.stop_id} metro ${st.lines.join(' ')}`;
    if (matchesAny(hay, terms)) {
      out.push({
        id: `metro:${st.stop_id}`,
        category: 'metro',
        title: st.name_ta ? `${st.name} (${st.name_ta}) Metro` : `${st.name} Metro`,
        subtitle: `CMRL ${st.lines.map((l) => l.toUpperCase()).join(' / ')} · ${st.feeders.length} feeders`,
        metroStation: st,
        lat: st.lat,
        lon: st.lon,
      });
    }
  }

  // 3) Live buses matching vehicleId / label
  for (const v of vehicles) {
    if (matchesAny(`${v.vehicleId} ${v.vehicleLabel}`, terms)) {
      out.push({
        id: `bus:${v.vehicleId}`,
        category: 'bus',
        title: `Bus ${v.vehicleLabel} (${v.routeId})`,
        subtitle: 'Active live GPS vehicle',
        vehicleId: v.vehicleId,
        routeId: v.routeId,
        lat: v.lat,
        lon: v.lon,
      });
    }
  }

  // 4) All 5,438 MTC stops (prioritize stops with more serving routes)
  const stopHits: Array<{ item: GlobalSearchItemV3; routeCnt: number }> = [];
  for (const s of stops) {
    if (matchesAny(`${s.name} ${s.stopId}`, terms)) {
      stopHits.push({
        routeCnt: s.routes.length,
        item: {
          id: `stop:${s.stopId}`,
          category: 'stop',
          title: `${s.name} (${s.stopId})`,
          subtitle:
            s.routes.length > 0
              ? `${s.routes.slice(0, 6).join(', ')}${s.routes.length > 6 ? ` +${s.routes.length - 6}` : ''}`
              : 'MTC Stop',
          stopEntry: s,
          lat: s.lat,
          lon: s.lon,
        },
      });
    }
    if (stopHits.length >= 40) break;
  }
  stopHits.sort((a, b) => b.routeCnt - a.routeCnt || a.item.title.localeCompare(b.item.title));
  out.push(...stopHits.slice(0, 10).map((x) => x.item));

  return out.slice(0, 24);
}
