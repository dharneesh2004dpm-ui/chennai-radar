export const FEATURED_ROUTE_COLORS: Record<string, string> = {
  D70: '#38bdf8',
  '119': '#a78bfa',
  '3': '#2dd4bf',
  '51A': '#fb923c',
  S97: '#f472b6',
};

const PALETTE = [
  '#38bdf8',
  '#2dd4bf',
  '#a78bfa',
  '#fb923c',
  '#f472b6',
  '#4ade80',
  '#facc15',
  '#60a5fa',
  '#c084fc',
  '#f87171',
  '#34d399',
  '#fbbf24',
] as const;

/** Deterministic high-contrast color for any of the 1,117 MTC routes on dark maps. */
export function getRouteColor(routeId: string): string {
  const preset = FEATURED_ROUTE_COLORS[routeId];
  if (preset) return preset;
  let hash = 0;
  for (let i = 0; i < routeId.length; i += 1) {
    hash = (hash * 31 + routeId.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % PALETTE.length;
  return PALETTE[idx] ?? '#38bdf8';
}

export function getMetroLineColor(lineId: string): string {
  switch (lineId.toLowerCase()) {
    case 'blue':
      return '#38bdf8';
    case 'green':
      return '#4ade80';
    case 'yellow':
      return '#facc15';
    case 'mrts':
      return '#fb923c';
    default:
      return '#94a3b8';
  }
}
