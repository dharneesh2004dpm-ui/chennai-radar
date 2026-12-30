export interface LonLat {
  lon: number;
  lat: number;
}

export interface PolylineIndex {
  coords: Array<[number, number]>; // [lon, lat]
  segLengthsM: number[];
  cumDistM: number[];
  totalLengthM: number;
}

export interface ProjectionResult {
  distanceAlongM: number;
  offsetM: number;
  snapped: [number, number];
  segmentIndex: number;
}

const EARTH_RADIUS_M = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDegrees(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Great-circle distance in metres between two WGS84 points. */
export function haversineMeters(a: LonLat, b: LonLat): number {
  const phi1 = toRadians(a.lat);
  const phi2 = toRadians(b.lat);
  const dPhi = toRadians(b.lat - a.lat);
  const dLam = toRadians(b.lon - a.lon);
  const sinDPhi = Math.sin(dPhi / 2);
  const sinDLam = Math.sin(dLam / 2);
  const h = sinDPhi * sinDPhi + Math.cos(phi1) * Math.cos(phi2) * sinDLam * sinDLam;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

/** Initial compass bearing (0..360 deg, 0 = North, 90 = East) from point a to point b. */
export function bearingDegrees(a: LonLat, b: LonLat): number {
  if (Math.abs(a.lat - b.lat) < 1e-10 && Math.abs(a.lon - b.lon) < 1e-10) {
    return 0;
  }
  const phi1 = toRadians(a.lat);
  const phi2 = toRadians(b.lat);
  const dLam = toRadians(b.lon - a.lon);
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return (toDegrees(Math.atan2(y, x)) + 360) % 360;
}

/** Shortest signed rotation in degrees (-180..180] from angle a to angle b. */
export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  const diff = ((toDeg - fromDeg + 540) % 360) - 180;
  return diff === -180 ? 180 : diff;
}

/** Smoothly interpolate compass heading along the shortest angular arc. */
export function interpolateAngle(fromDeg: number, toDeg: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return (fromDeg + shortestAngleDelta(fromDeg, toDeg) * clamped + 360) % 360;
}

/** Precompute cumulative segment lengths along a [lon, lat] polyline. */
export function buildPolylineIndex(coords: Array<[number, number]>): PolylineIndex {
  const segLengthsM: number[] = [];
  const cumDistM: number[] = [0];
  let total = 0;

  for (let i = 0; i < coords.length - 1; i += 1) {
    const p1 = coords[i];
    const p2 = coords[i + 1];
    if (!p1 || !p2) continue;
    const len = haversineMeters({ lon: p1[0], lat: p1[1] }, { lon: p2[0], lat: p2[1] });
    segLengthsM.push(len);
    total += len;
    cumDistM.push(total);
  }

  return { coords, segLengthsM, cumDistM, totalLengthM: total };
}

/** Project a WGS84 point onto the nearest segment of a polyline (local equirectangular metres). */
export function projectPointOntoPolyline(point: LonLat, index: PolylineIndex): ProjectionResult {
  const { coords, segLengthsM, cumDistM } = index;
  if (coords.length === 0) {
    return {
      distanceAlongM: 0,
      offsetM: Number.POSITIVE_INFINITY,
      snapped: [point.lon, point.lat],
      segmentIndex: 0,
    };
  }
  if (coords.length === 1) {
    const only = coords[0]!;
    return {
      distanceAlongM: 0,
      offsetM: haversineMeters(point, { lon: only[0], lat: only[1] }),
      snapped: [only[0], only[1]],
      segmentIndex: 0,
    };
  }

  let bestOffset = Number.POSITIVE_INFINITY;
  let bestAlong = 0;
  let bestSnapped: [number, number] = [point.lon, point.lat];
  let bestSeg = 0;

  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i];
    const b = coords[i + 1];
    const segLen = segLengthsM[i];
    const baseDist = cumDistM[i];
    if (!a || !b || segLen === undefined || baseDist === undefined) continue;

    const midLatRad = toRadians((a[1] + b[1]) / 2);
    const mPerDegLat = 111_132;
    const mPerDegLon = 111_320 * Math.cos(midLatRad);

    const bx = (b[0] - a[0]) * mPerDegLon;
    const by = (b[1] - a[1]) * mPerDegLat;
    const px = (point.lon - a[0]) * mPerDegLon;
    const py = (point.lat - a[1]) * mPerDegLat;

    const denom = bx * bx + by * by;
    const t = denom <= 1e-9 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / denom));
    const projX = t * bx;
    const projY = t * by;
    const offset = Math.hypot(px - projX, py - projY);

    if (offset < bestOffset) {
      bestOffset = offset;
      bestAlong = baseDist + t * segLen;
      bestSnapped = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      bestSeg = i;
    }
  }

  return {
    distanceAlongM: bestAlong,
    offsetM: bestOffset,
    snapped: bestSnapped,
    segmentIndex: bestSeg,
  };
}

/** Sample a [lon, lat] position and tangent bearing at a given distance along a polyline. */
export function pointAtDistance(
  index: PolylineIndex,
  distanceM: number,
): { coord: [number, number]; heading: number } {
  const { coords, segLengthsM, cumDistM, totalLengthM } = index;
  if (coords.length === 0) {
    return { coord: [80.21308, 13.00927], heading: 0 };
  }
  if (coords.length === 1) {
    return { coord: coords[0]!, heading: 0 };
  }

  const target = Math.max(0, Math.min(totalLengthM, distanceM));
  for (let i = 0; i < segLengthsM.length; i += 1) {
    const startDist = cumDistM[i] ?? 0;
    const segLen = segLengthsM[i] ?? 0;
    const a = coords[i];
    const b = coords[i + 1];
    if (!a || !b) continue;
    if (target <= startDist + segLen || i === segLengthsM.length - 1) {
      const ratio = segLen <= 1e-6 ? 0 : Math.max(0, Math.min(1, (target - startDist) / segLen));
      const lon = a[0] + ratio * (b[0] - a[0]);
      const lat = a[1] + ratio * (b[1] - a[1]);
      return {
        coord: [lon, lat],
        heading: bearingDegrees({ lon: a[0], lat: a[1] }, { lon: b[0], lat: b[1] }),
      };
    }
  }

  const last = coords[coords.length - 1]!;
  return { coord: last, heading: 0 };
}

/**
 * Interpolate smoothly between two GPS pings along a matched route polyline.
 * Falls back to direct linear GPS interpolation when either point is too far off-route
 * (> maxSnapOffsetM) or moves backwards unexpectedly (avoiding wrong-side snaps).
 */
export function interpolateAlongRoute(
  from: LonLat,
  to: LonLat,
  t: number,
  index: PolylineIndex | null,
  maxSnapOffsetM = 120,
): { coord: [number, number]; heading: number; usedPolyline: boolean } {
  const clamped = Math.max(0, Math.min(1, t));

  if (index && index.coords.length >= 2) {
    const pFrom = projectPointOntoPolyline(from, index);
    const pTo = projectPointOntoPolyline(to, index);
    const delta = pTo.distanceAlongM - pFrom.distanceAlongM;
    // Only glide along the polyline when both pings cleanly match the route in forward direction
    // (small negative jitter <= 40m allowed, large jump > 4km falls back to direct lerp).
    if (
      pFrom.offsetM <= maxSnapOffsetM &&
      pTo.offsetM <= maxSnapOffsetM &&
      delta >= -40 &&
      Math.abs(delta) <= 4000
    ) {
      const dist = pFrom.distanceAlongM + Math.max(0, delta) * clamped;
      const sample = pointAtDistance(index, dist);
      return { ...sample, usedPolyline: true };
    }
  }

  const lon = from.lon + (to.lon - from.lon) * clamped;
  const lat = from.lat + (to.lat - from.lat) * clamped;
  return {
    coord: [lon, lat],
    heading: bearingDegrees(from, to),
    usedPolyline: false,
  };
}
