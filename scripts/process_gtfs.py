"""Phase V3 full-Chennai GTFS processing pipeline for ChennaiRadar.

Processes ALL 1,117 MTC bus routes, ALL 5,438 MTC stops, and ALL 41 CMRL/MRTS
Metro stations (with 349 pre-joined 500 m feeder links) into compact, lazy-loaded
indexes plus 1,117 individual per-route JSON chunks under public/data/routes/.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import re
import shutil
import zipfile
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd

RAW_DIR = Path("data/raw")
OUT_DIR = Path("data/processed_v3")
ROUTES_OUT_DIR = OUT_DIR / "routes"
IST = ZoneInfo("Asia/Kolkata")

FEEDER_RADIUS_M = 500.0
LARGE_GAP_M = 1000.0
MAX_SNAP_WARN_M = 200.0
FORWARD_TOLERANCE_M = 25.0
ROUND_SHAPE_DIGITS = 6
ROUND_INDEX_DIGITS = 5

MTC_ZIP = RAW_DIR / "mtc-bus.zip"
INDIA_METRO_ZIP = RAW_DIR / "metro-india-metro.zip"
CMRL_ZIP = RAW_DIR / "metro-cmrl.zip"

SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance in metres between two WGS84 points."""
    radius_m = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    return 2.0 * radius_m * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def gtfs_time_to_seconds(time_str: str) -> int:
    """Parse GTFS HH:MM:SS (including >= 24:00:00) into seconds from service midnight."""
    parts = time_str.strip().split(":")
    if len(parts) != 3:
        raise ValueError(f"Invalid GTFS time: {time_str!r}")
    hours, minutes, seconds = int(parts[0]), int(parts[1]), int(parts[2])
    if hours < 0 or not (0 <= minutes < 60) or not (0 <= seconds < 60):
        raise ValueError(f"Out-of-range GTFS time: {time_str!r}")
    return hours * 3600 + minutes * 60 + seconds


def service_seconds_to_ist(service_date: str, secs: int) -> dict[str, Any]:
    """Convert GTFS service-day seconds to an Asia/Kolkata timestamp and day offset."""
    if len(service_date) != 8 or not service_date.isdigit():
        raise ValueError(f"Invalid YYYYMMDD service_date: {service_date!r}")
    base = datetime(
        int(service_date[:4]),
        int(service_date[4:6]),
        int(service_date[6:8]),
        0,
        0,
        0,
        tzinfo=IST,
    )
    target = base + timedelta(seconds=secs)
    rem = secs % 86400
    return {
        "ist_iso": target.isoformat(),
        "day_offset": secs // 86400,
        "display_hhmm": f"{rem // 3600:02d}:{(rem % 3600) // 60:02d}",
    }


def read_gtfs_csv(zf: zipfile.ZipFile, filename: str) -> pd.DataFrame:
    """Read a required CSV table from a GTFS zip archive as strings."""
    names = {Path(n).name: n for n in zf.namelist()}
    if filename not in names:
        raise FileNotFoundError(f"{filename} missing from {zf.filename}")
    with zf.open(names[filename]) as handle:
        return pd.read_csv(handle, dtype=str, keep_default_na=False)


def read_gtfs_csv_optional(zf: zipfile.ZipFile, filename: str) -> pd.DataFrame | None:
    """Read an optional CSV table from a GTFS zip archive if present."""
    names = {Path(n).name: n for n in zf.namelist()}
    if filename not in names:
        return None
    with zf.open(names[filename]) as handle:
        return pd.read_csv(handle, dtype=str, keep_default_na=False)


def sha256_file(path: Path) -> str:
    """Compute SHA-256 hex digest of a file."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_json_compact(path: Path, payload: Any) -> int:
    """Write compact UTF-8 JSON and return byte length."""
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return path.stat().st_size


def _project_point_onto_segment_m(
    lat: float,
    lon: float,
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
    seg_len_m: float,
) -> tuple[float, float]:
    """Project (lat, lon) onto a polyline segment in local equirectangular metres."""
    ref_lat_rad = math.radians((lat1 + lat2) / 2.0)
    m_per_deg_lat = 111_132.0
    m_per_deg_lon = 111_320.0 * math.cos(ref_lat_rad)

    bx = (lon2 - lon1) * m_per_deg_lon
    by = (lat2 - lat1) * m_per_deg_lat
    px = (lon - lon1) * m_per_deg_lon
    py = (lat - lat1) * m_per_deg_lat

    denom = bx * bx + by * by
    if denom <= 1e-9:
        return math.hypot(px, py), 0.0

    t = max(0.0, min(1.0, (px * bx + py * dy_safe(by)) / denom))
    return math.hypot(px - t * bx, py - t * by), t * seg_len_m


def dy_safe(value: float) -> float:
    """Keep projection expression readable and Ruff-friendly."""
    return value


def analyze_shape(
    coords_latlon: list[tuple[float, float]],
) -> tuple[list[float], list[float], list[dict[str, Any]]]:
    """Compute segment lengths, cumulative distances, and >1,000 m gap segments."""
    seg_lengths: list[float] = []
    cum_m: list[float] = [0.0]
    gaps: list[dict[str, Any]] = []
    for idx, ((lat1, lon1), (lat2, lon2)) in enumerate(
        zip(coords_latlon, coords_latlon[1:], strict=False)
    ):
        d = haversine_m(lat1, lon1, lat2, lon2)
        seg_lengths.append(d)
        cum_m.append(cum_m[-1] + d)
        if d > LARGE_GAP_M:
            gaps.append(
                {
                    "seg": idx,
                    "m": round(d, 1),
                    "from": [round(lon1, ROUND_SHAPE_DIGITS), round(lat1, ROUND_SHAPE_DIGITS)],
                    "to": [round(lon2, ROUND_SHAPE_DIGITS), round(lat2, ROUND_SHAPE_DIGITS)],
                }
            )
    return seg_lengths, cum_m, gaps


def project_stops_monotonic(
    stop_ids: list[str],
    stop_coords: dict[str, tuple[float, float]],
    stop_names: dict[str, str],
    coords_latlon: list[tuple[float, float]],
    seg_lengths: list[float],
    cum_m: list[float],
) -> list[list[Any]]:
    """Project canonical stops onto shape respecting direction & sequence.

    Returns compact rows: [stop_id, stop_name, shape_dist_m, snap_offset_m, ambiguous_01].
    """
    out: list[list[Any]] = []
    prev_dist = 0.0
    for sid in stop_ids:
        lat, lon = stop_coords[sid]
        best_fwd: tuple[float, float] | None = None
        best_any: tuple[float, float] | None = None

        for idx, ((lat1, lon1), (lat2, lon2), slen) in enumerate(
            zip(coords_latlon, coords_latlon[1:], seg_lengths, strict=False)
        ):
            offset_m, along_m = _project_point_onto_segment_m(
                lat, lon, lat1, lon1, lat2, lon2, slen
            )
            shape_dist = cum_m[idx] + along_m
            if best_any is None or offset_m < best_any[0]:
                best_any = (offset_m, shape_dist)
            if shape_dist >= prev_dist - FORWARD_TOLERANCE_M and (
                best_fwd is None or offset_m < best_fwd[0]
            ):
                best_fwd = (offset_m, shape_dist)

        ambiguous = 0
        if best_fwd is not None and best_fwd[0] <= MAX_SNAP_WARN_M:
            off_m, s_dist = best_fwd
        elif best_any is not None:
            off_m, s_dist = best_any
            ambiguous = 1
        else:
            off_m, s_dist = 0.0, 0.0
            ambiguous = 1

        prev_dist = max(prev_dist, s_dist)
        out.append([sid, stop_names[sid], round(s_dist, 1), round(off_m, 1), ambiguous])
    return out


def build_metro_all(
    india_metro_zip: Path,
    cmrl_zip: Path,
    mtc_stops_rows: list[tuple[str, str, float, float]],
) -> tuple[dict[str, Any], int]:
    """Extract all 41 CMRL/MRTS parent stations with Tamil names & 500 m MTC feeders."""
    with zipfile.ZipFile(india_metro_zip, "r") as zf:
        feed_info = read_gtfs_csv(zf, "feed_info.txt").to_dict(orient="records")
        calendar = read_gtfs_csv(zf, "calendar.txt").to_dict(orient="records")
        routes_df = read_gtfs_csv(zf, "routes.txt")
        stops_df = read_gtfs_csv(zf, "stops.txt")
        trips_df = read_gtfs_csv(zf, "trips.txt")
        stop_times_df = read_gtfs_csv(zf, "stop_times.txt")
        freq_df = read_gtfs_csv_optional(zf, "frequencies.txt")
        trans_df = read_gtfs_csv_optional(zf, "translations.txt")

    ta_names: dict[str, str] = {}
    if trans_df is not None:
        ta_rows = trans_df[
            (trans_df["table_name"] == "stops")
            & (trans_df["field_name"] == "stop_name")
            & (trans_df["language"] == "ta")
        ]
        for row in ta_rows.itertuples(index=False):
            ta_names[str(row.record_id)] = str(row.translation)

    child_lines = (
        stop_times_df[["stop_id", "trip_id"]]
        .merge(trips_df[["trip_id", "route_id"]], on="trip_id", how="inner")
        .merge(stops_df[["stop_id", "parent_station"]], on="stop_id", how="inner")
    )
    lines_by_parent: dict[str, list[str]] = {}
    for parent_id, grp in child_lines.groupby("parent_station"):
        if str(parent_id):
            lines_by_parent[str(parent_id)] = sorted(set(grp["route_id"].astype(str)))

    parents = stops_df[stops_df.get("location_type", pd.Series(dtype=str)) == "1"].copy()
    parents = parents.sort_values("stop_name")

    # Pre-join 500 m MTC feeder stops for EVERY CMRL/MRTS parent station
    stations: list[dict[str, Any]] = []
    total_feeder_links = 0
    for row in parents.itertuples(index=False):
        sid = str(row.stop_id)
        lat = float(row.stop_lat)
        lon = float(row.stop_lon)
        feeders: list[list[Any]] = []
        for m_sid, _m_name, m_lat, m_lon in mtc_stops_rows:
            if abs(m_lat - lat) > 0.006 or abs(m_lon - lon) > 0.006:
                continue
            d = haversine_m(lat, lon, m_lat, m_lon)
            if d <= FEEDER_RADIUS_M:
                feeders.append([m_sid, round(d, 1)])
        feeders.sort(key=lambda pair: pair[1])
        total_feeder_links += len(feeders)

        stations.append(
            {
                "stop_id": sid,
                "name": str(row.stop_name),
                "name_ta": ta_names.get(sid),
                "lat": round(lat, ROUND_INDEX_DIGITS),
                "lon": round(lon, ROUND_INDEX_DIGITS),
                "lines": lines_by_parent.get(sid, []),
                "feeders": feeders,
            }
        )

    frequencies: list[dict[str, Any]] = []
    if freq_df is not None and not freq_df.empty:
        freq_joined = freq_df.merge(
            trips_df[["trip_id", "route_id", "service_id", "direction_id", "trip_headsign"]],
            on="trip_id",
            how="inner",
        )
        for row in freq_joined.itertuples(index=False):
            frequencies.append(
                {
                    "route_id": str(row.route_id),
                    "service_id": str(row.service_id),
                    "direction_id": str(row.direction_id),
                    "headsign": str(row.trip_headsign),
                    "start_time": str(row.start_time),
                    "end_time": str(row.end_time),
                    "headway_secs": int(row.headway_secs),
                    "exact_times": int(row.exact_times),
                }
            )

    # Cross-check Guindy station coords against metro-cmrl.zip
    with zipfile.ZipFile(cmrl_zip, "r") as zf:
        c_stops = read_gtfs_csv(zf, "stops.txt")
        c_info = read_gtfs_csv(zf, "feed_info.txt").to_dict(orient="records")
    c_guindy = c_stops[c_stops["stop_id"] == "STN_SGU"].iloc[0]
    p_guindy = next(s for s in stations if s["stop_id"] == "guindy")
    delta_m = haversine_m(
        float(p_guindy["lat"]),
        float(p_guindy["lon"]),
        float(c_guindy["stop_lat"]),
        float(c_guindy["stop_lon"]),
    )

    payload = {
        "version": 3,
        "source": {
            "file": india_metro_zip.name,
            "feed_info": feed_info[0] if feed_info else None,
            "licence": "ODbL (stations and track from OpenStreetMap)",
        },
        "cmrl_cross_check": {
            "file": cmrl_zip.name,
            "feed_info": c_info[0] if c_info else None,
            "guindy_coord_delta_m": round(delta_m, 1),
        },
        "note": (
            "CMRL and MRTS do not publish live train GPS. Sunday Blue/Green lines use "
            "headway-based frequencies.txt (exact_times=0). Feeder distances are straight-line "
            "approximations within 500 m."
        ),
        "calendar": calendar,
        "routes": routes_df[
            ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"]
        ].to_dict(orient="records"),
        "frequencies": frequencies,
        "total_feeder_links_500m": total_feeder_links,
        "stations": stations,
    }
    return payload, total_feeder_links


def main() -> None:
    """Build all V3 full-Chennai compact indexes and 1,117 per-route JSON chunks."""
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    ROUTES_OUT_DIR.mkdir(parents=True, exist_ok=True)

    print("Loading mtc-bus.zip...")
    with zipfile.ZipFile(MTC_ZIP, "r") as zf:
        feed_info = read_gtfs_csv(zf, "feed_info.txt").to_dict(orient="records")
        calendar_rows = read_gtfs_csv(zf, "calendar.txt").to_dict(orient="records")
        routes_df = read_gtfs_csv(zf, "routes.txt")
        stops_df = read_gtfs_csv(zf, "stops.txt")
        trips_df = read_gtfs_csv(zf, "trips.txt")
        stop_times_df = read_gtfs_csv(zf, "stop_times.txt")
        shapes_df = read_gtfs_csv(zf, "shapes.txt")

    # Validate route_ids are filename-safe & collision-free
    route_ids = list(routes_df["route_id"])
    seen_lower: set[str] = set()
    for rid in route_ids:
        if not SAFE_NAME_RE.match(rid):
            raise ValueError(f"Unsafe route_id for filename: {rid!r}")
        low = rid.lower()
        if low in seen_lower:
            raise ValueError(f"Case-insensitive filename collision for route_id: {rid!r}")
        seen_lower.add(low)

    # Validate stop coordinates & build lookups
    stops_df["lat_f"] = pd.to_numeric(stops_df["stop_lat"], errors="raise")
    stops_df["lon_f"] = pd.to_numeric(stops_df["stop_lon"], errors="raise")
    oob = stops_df[
        (stops_df["lat_f"] < 12.4)
        | (stops_df["lat_f"] > 13.7)
        | (stops_df["lon_f"] < 79.6)
        | (stops_df["lon_f"] > 80.5)
    ]
    if not oob.empty:
        raise ValueError(f"Found {len(oob)} out-of-bounds MTC stops")

    stop_coords: dict[str, tuple[float, float]] = {}
    stop_names: dict[str, str] = {}
    mtc_stops_rows: list[tuple[str, str, float, float]] = []
    for row in stops_df.itertuples(index=False):
        sid = str(row.stop_id)
        sname = str(row.stop_name)
        lat = float(row.lat_f)
        lon = float(row.lon_f)
        stop_coords[sid] = (lat, lon)
        stop_names[sid] = sname
        mtc_stops_rows.append((sid, sname, lat, lon))

    # Build service_id -> compact index map
    svc_id_list = [str(r["service_id"]) for r in calendar_rows]
    svc_to_idx = {sid: idx for idx, sid in enumerate(svc_id_list)}

    # Vectorized parsing of stop_times arrival seconds & sequence
    print("Parsing 1.47M stop_times rows (after-midnight aware)...")
    t_parts = stop_times_df["arrival_time"].str.split(":", expand=True)
    arr_secs_series = (
        t_parts[0].astype(int) * 3600 + t_parts[1].astype(int) * 60 + t_parts[2].astype(int)
    )
    stop_times_df["arr_s"] = arr_secs_series
    stop_times_df["seq_i"] = pd.to_numeric(stop_times_df["stop_sequence"], errors="raise").astype(
        int
    )
    after_mid_mask = arr_secs_series >= 86400
    full_after_mid_rows = int(after_mid_mask.sum())
    full_after_mid_trips = int(stop_times_df.loc[after_mid_mask, "trip_id"].nunique())

    # Pre-sort stop_times by (trip_id, seq_i) and group into compact dicts
    print("Indexing trips and stop_times...")
    stop_times_sorted = stop_times_df.sort_values(["trip_id", "seq_i"])
    st_by_trip: dict[str, tuple[list[str], list[int]]] = {}
    trip_ids_col = stop_times_sorted["trip_id"].tolist()
    stop_ids_col = stop_times_sorted["stop_id"].tolist()
    arr_s_col = stop_times_sorted["arr_s"].tolist()
    if trip_ids_col:
        cur_tid = trip_ids_col[0]
        cur_stops: list[str] = [stop_ids_col[0]]
        cur_arrs: list[int] = [arr_s_col[0]]
        for idx in range(1, len(trip_ids_col)):
            tid = trip_ids_col[idx]
            if tid != cur_tid:
                st_by_trip[cur_tid] = (cur_stops, cur_arrs)
                cur_tid = tid
                cur_stops = [stop_ids_col[idx]]
                cur_arrs = [arr_s_col[idx]]
            else:
                cur_stops.append(stop_ids_col[idx])
                cur_arrs.append(arr_s_col[idx])
        st_by_trip[cur_tid] = (cur_stops, cur_arrs)

    # Pre-index shapes cleanly
    print("Indexing 3,716 shapes and flagging gaps >1,000 m...")
    shapes_df["seq_i"] = pd.to_numeric(shapes_df["shape_pt_sequence"], errors="raise")
    shapes_df["lat_f"] = pd.to_numeric(shapes_df["shape_pt_lat"], errors="raise")
    shapes_df["lon_f"] = pd.to_numeric(shapes_df["shape_pt_lon"], errors="raise")
    shape_cache: dict[
        str, tuple[list[tuple[float, float]], list[float], list[float], list[dict[str, Any]]]
    ] = {}
    flagged_shapes_count = 0
    for shape_id, grp in shapes_df.sort_values(["shape_id", "seq_i"]).groupby(
        "shape_id", sort=False
    ):
        sid = str(shape_id)
        coords = list(zip(grp["lat_f"].tolist(), grp["lon_f"].tolist(), strict=True))
        seg_lens, cum_m, gaps = analyze_shape(coords)
        if gaps:
            flagged_shapes_count += 1
        shape_cache[sid] = (coords, seg_lens, cum_m, gaps)

    # Group trips by route_id
    trips_by_route: dict[str, list[tuple[str, str, str, str]]] = defaultdict(list)
    routes_per_stop: dict[str, set[str]] = defaultdict(set)
    for row in trips_df.itertuples(index=False):
        rid = str(row.route_id)
        tid = str(row.trip_id)
        trips_by_route[rid].append(
            (tid, str(row.direction_id), str(row.service_id), str(row.shape_id))
        )
        s_list = st_by_trip.get(tid)
        if s_list:
            for st_id in s_list[0]:
                routes_per_stop[st_id].add(rid)

    # Build routes_index, route_graph, and ALL 1,117 per-route split JSON files
    print("Writing 1,117 per-route JSON chunks...")
    routes_index_rows: list[list[Any]] = []
    route_graph_patterns: dict[str, dict[str, Any]] = {}
    total_route_bytes = 0
    total_route_gzip_bytes = 0

    for r_row in routes_df.itertuples(index=False):
        rid = str(r_row.route_id)
        r_short = str(r_row.route_short_name)
        r_long = str(r_row.route_long_name)
        r_trips = trips_by_route.get(rid, [])

        by_dir: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
        for tid, did, svc, sh_id in r_trips:
            by_dir[did].append((tid, svc, sh_id))

        route_shapes: dict[str, list[list[float]]] = {}
        route_gaps: dict[str, list[dict[str, Any]]] = {}
        has_large_gap = False
        directions_out: dict[str, Any] = {}
        origin0 = ""
        dest0 = ""

        for d_str in sorted(by_dir.keys()):
            d_list = by_dir[d_str]
            shape_counts: dict[str, int] = defaultdict(int)
            for _, _, sh_id in d_list:
                shape_counts[sh_id] += 1
            canonical_shape_id = max(shape_counts.items(), key=lambda kv: kv[1])[0]

            # Add shapes & gap flags for every shape used by this direction
            for sh_id in shape_counts:
                if sh_id in route_shapes or sh_id not in shape_cache:
                    continue
                coords, _, _, gaps = shape_cache[sh_id]
                route_shapes[sh_id] = [
                    [round(lon, ROUND_SHAPE_DIGITS), round(lat, ROUND_SHAPE_DIGITS)]
                    for lat, lon in coords
                ]
                if gaps:
                    route_gaps[sh_id] = gaps
                    has_large_gap = True

            # Deduplicate trip templates by (shape_id, stop_ids_tuple, rel_offsets_tuple)
            templates: list[dict[str, Any]] = []
            tpl_index: dict[tuple[str, tuple[str, ...], tuple[int, ...]], int] = {}
            compact_trips: list[list[Any]] = []
            canonical_stops_list: list[str] = []
            canonical_offsets_list: list[int] = []
            best_can_count = -1
            tpl_counts: dict[int, int] = defaultdict(int)

            for tid, svc, sh_id in d_list:
                st_pair = st_by_trip.get(tid)
                if not st_pair:
                    continue
                s_ids, arrs = st_pair
                start_s = arrs[0]
                rel_offsets = tuple(a - start_s for a in arrs)
                s_tuple = tuple(s_ids)
                key = (sh_id, s_tuple, rel_offsets)
                if key not in tpl_index:
                    tpl_idx = len(templates)
                    tpl_index[key] = tpl_idx
                    templates.append(
                        {
                            "shape_id": sh_id,
                            "stops": s_ids,
                            "offsets": list(rel_offsets),
                        }
                    )
                else:
                    tpl_idx = tpl_index[key]
                tpl_counts[tpl_idx] += 1
                after_mid = 1 if any(a >= 86400 for a in arrs) else 0
                compact_trips.append([tid, svc_to_idx.get(svc, 0), tpl_idx, start_s, after_mid])

            compact_trips.sort(key=lambda item: (item[3], item[0]))

            # Pick canonical template for this direction (most common on canonical shape)
            for t_idx, tpl in enumerate(templates):
                score = tpl_counts[t_idx] + (10000 if tpl["shape_id"] == canonical_shape_id else 0)
                if score > best_can_count:
                    best_can_count = score
                    canonical_stops_list = tpl["stops"]
                    canonical_offsets_list = tpl["offsets"]

            origin = stop_names.get(canonical_stops_list[0], "") if canonical_stops_list else ""
            dest = stop_names.get(canonical_stops_list[-1], "") if canonical_stops_list else ""
            if not origin0:
                origin0, dest0 = origin, dest

            if canonical_shape_id in shape_cache and canonical_stops_list:
                coords, seg_lens, cum_m, _ = shape_cache[canonical_shape_id]
                proj_stops = project_stops_monotonic(
                    canonical_stops_list, stop_coords, stop_names, coords, seg_lens, cum_m
                )
            else:
                proj_stops = [[s, stop_names.get(s, s), 0.0, 0.0, 1] for s in canonical_stops_list]

            directions_out[d_str] = {
                "canonical_shape_id": canonical_shape_id,
                "origin": origin,
                "destination": dest,
                "stops": proj_stops,
                "trip_count": len(compact_trips),
                "templates": templates,
                "trips": compact_trips,
            }

            if canonical_stops_list:
                route_graph_patterns[f"{rid}|{d_str}"] = {
                    "s": canonical_stops_list,
                    "d": canonical_offsets_list,
                    "o": origin,
                    "t": dest,
                }

        route_payload = {
            "id": rid,
            "short": r_short,
            "long": r_long,
            "has_large_gap": has_large_gap,
            "shapes": route_shapes,
            "gaps": route_gaps,
            "directions": directions_out,
        }
        out_path = ROUTES_OUT_DIR / f"{rid}.json"
        raw_bytes = json.dumps(route_payload, ensure_ascii=False, separators=(",", ":")).encode(
            "utf-8"
        )
        out_path.write_bytes(raw_bytes)
        total_route_bytes += len(raw_bytes)
        total_route_gzip_bytes += len(gzip.compress(raw_bytes, compresslevel=6))

        routes_index_rows.append(
            [
                rid,
                r_short,
                r_long,
                len(directions_out),
                len(r_trips),
                1 if has_large_gap else 0,
                origin0,
                dest0,
            ]
        )

    # Build stops_index.json (compact arrays: [stop_id, stop_name, lat, lon, routes[]])
    stops_index_rows = [
        [
            sid,
            sname,
            round(lat, ROUND_INDEX_DIGITS),
            round(lon, ROUND_INDEX_DIGITS),
            sorted(routes_per_stop.get(sid, ())),
        ]
        for sid, sname, lat, lon in mtc_stops_rows
    ]

    # Build metro_all.json (all 41 CMRL/MRTS stations + 349 500 m MTC feeders!)
    print("Building metro_all.json (41 stations + 500 m feeders)...")
    metro_all, total_feeder_links = build_metro_all(INDIA_METRO_ZIP, CMRL_ZIP, mtc_stops_rows)

    routes_idx_bytes = write_json_compact(
        OUT_DIR / "routes_index.json", {"version": 3, "rows": routes_index_rows}
    )
    stops_idx_bytes = write_json_compact(
        OUT_DIR / "stops_index.json", {"version": 3, "rows": stops_index_rows}
    )
    graph_bytes = write_json_compact(
        OUT_DIR / "route_graph.json", {"version": 3, "patterns": route_graph_patterns}
    )
    metro_bytes = write_json_compact(OUT_DIR / "metro_all.json", metro_all)

    sample_after_mid = service_seconds_to_ist("20261230", 86400 + 15 * 60)
    manifest = {
        "version": 3,
        "generated_at_ist": datetime.now(tz=IST).isoformat(),
        "timezone": "Asia/Kolkata",
        "calendar": calendar_rows,
        "service_ids": svc_id_list,
        "counts": {
            "mtc_routes": len(routes_index_rows),
            "mtc_stops": len(stops_index_rows),
            "mtc_trips": int(len(trips_df)),
            "mtc_shapes": len(shape_cache),
            "flagged_shapes_gt_1000m": flagged_shapes_count,
            "route_graph_patterns": len(route_graph_patterns),
            "cmrl_stations": len(metro_all["stations"]),
            "cmrl_feeder_links_500m": total_feeder_links,
        },
        "after_midnight": {
            "rows_ge_24h": full_after_mid_rows,
            "trips_ge_24h": full_after_mid_trips,
            "example_24_15_00_ist": sample_after_mid,
        },
        "sources": {
            "mtc_bus_zip": {
                "file": MTC_ZIP.name,
                "feed_info": feed_info[0] if feed_info else None,
                "sha256": sha256_file(MTC_ZIP),
                "licence": (
                    "none stated by source (MTC ITS timetable via reclaimchennai/ChennaiGTFS)"
                ),
            },
            "metro_india_metro_zip": metro_all["source"],
        },
        "attribution": [
            "Live bus data: MTC (Chennai), via reclaim.city",
            "Static GTFS: reclaimchennai/India_GTFS",
            "Base map & Metro station/track data © OpenStreetMap contributors (ODbL)",
        ],
        "sizes_bytes": {
            "routes_index.json": routes_idx_bytes,
            "stops_index.json": stops_idx_bytes,
            "route_graph.json": graph_bytes,
            "metro_all.json": metro_bytes,
            "routes_dir_raw_total": total_route_bytes,
            "routes_dir_gzip_total": total_route_gzip_bytes,
        },
    }
    manifest_bytes = write_json_compact(OUT_DIR / "manifest.json", manifest)

    print("V3 FULL CHENNAI BUILD COMPLETE!")
    print(
        json.dumps(
            {
                "routes_index_kb": round(routes_idx_bytes / 1024, 1),
                "stops_index_kb": round(stops_idx_bytes / 1024, 1),
                "route_graph_kb": round(graph_bytes / 1024, 1),
                "metro_all_kb": round(metro_bytes / 1024, 1),
                "manifest_kb": round(manifest_bytes / 1024, 1),
                "routes_dir_files": len(routes_index_rows),
                "routes_dir_raw_mb": round(total_route_bytes / (1024 * 1024), 2),
                "routes_dir_gz_mb": round(total_route_gzip_bytes / (1024 * 1024), 2),
                "avg_route_gz_kb": round(total_route_gzip_bytes / len(routes_index_rows) / 1024, 2),
                "flagged_shapes_gt_1000m": flagged_shapes_count,
                "cmrl_feeder_links_500m": total_feeder_links,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
