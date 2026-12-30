"""Phase 1 data source verification script for ChennaiRadar.

Inspects downloaded static GTFS zip archives, live GTFS-Realtime protobuf feeds,
and repository metadata (feeds.json) without modifying any source files.
"""

from __future__ import annotations

import json
import math
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd
from google.transit import gtfs_realtime_pb2

RAW_DIR = Path("data/raw")
REPORT_PATH = RAW_DIR / "phase1_report.json"
IST = ZoneInfo("Asia/Kolkata")

GTFS_ZIPS = [
    "mtc-bus.zip",
    "metro-cmrl.zip",
    "metro-india-metro.zip",
    "suburban-rail-mrts.zip",
]


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance in metres between two WGS84 coordinates."""
    radius_m = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    return 2.0 * radius_m * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def fmt_ts(epoch_seconds: int) -> dict[str, Any]:
    """Format a Unix epoch timestamp in UTC and Asia/Kolkata (IST)."""
    if epoch_seconds <= 0:
        return {"epoch": epoch_seconds, "utc": None, "ist": None}
    dt_utc = datetime.fromtimestamp(epoch_seconds, tz=UTC)
    dt_ist = dt_utc.astimezone(IST)
    return {
        "epoch": epoch_seconds,
        "utc": dt_utc.isoformat(),
        "ist": dt_ist.isoformat(),
    }


def read_gtfs_csv(zf: zipfile.ZipFile, filename: str) -> pd.DataFrame | None:
    """Read a CSV table from a GTFS zip archive with all columns as strings."""
    names = {Path(n).name: n for n in zf.namelist()}
    if filename not in names:
        return None
    with zf.open(names[filename]) as handle:
        return pd.read_csv(handle, dtype=str, keep_default_na=False)


def analyze_shape_spacing(shapes_df: pd.DataFrame) -> dict[str, Any]:
    """Measure average points per shape and inter-point spacing on a sample."""
    if shapes_df.empty:
        return {"unique_shapes": 0}

    counts = shapes_df.groupby("shape_id").size()
    sample_ids = list(counts.head(10).index)
    spacings: list[float] = []

    for shape_id in sample_ids:
        part = shapes_df[shapes_df["shape_id"] == shape_id].copy()
        part["seq"] = pd.to_numeric(part["shape_pt_sequence"], errors="coerce")
        part["lat"] = pd.to_numeric(part["shape_pt_lat"], errors="coerce")
        part["lon"] = pd.to_numeric(part["shape_pt_lon"], errors="coerce")
        part = part.dropna(subset=["seq", "lat", "lon"]).sort_values("seq")
        coords = list(zip(part["lat"], part["lon"], strict=False))
        for (lat1, lon1), (lat2, lon2) in zip(coords, coords[1:], strict=False):
            spacings.append(haversine_m(lat1, lon1, lat2, lon2))

    spacings_sorted = sorted(spacings)
    median_spacing = spacings_sorted[len(spacings_sorted) // 2] if spacings_sorted else None
    max_spacing = max(spacings_sorted) if spacings_sorted else None

    return {
        "unique_shapes": int(counts.shape[0]),
        "total_points": int(shapes_df.shape[0]),
        "min_points_per_shape": int(counts.min()),
        "median_points_per_shape": float(counts.median()),
        "max_points_per_shape": int(counts.max()),
        "sample_median_point_spacing_m": round(median_spacing, 1) if median_spacing else None,
        "sample_max_point_spacing_m": round(max_spacing, 1) if max_spacing else None,
    }


def inspect_gtfs_zip(zip_path: Path) -> tuple[dict[str, Any], dict[str, set[str]]]:
    """Inspect one static GTFS zip archive and return stats plus ID sets for cross-checks."""
    info: dict[str, Any] = {
        "file": zip_path.name,
        "exists": zip_path.exists(),
        "size_bytes": zip_path.stat().st_size if zip_path.exists() else 0,
    }
    ids: dict[str, set[str]] = {"route_ids": set(), "trip_ids": set(), "stop_ids": set()}
    if not zip_path.exists():
        return info, ids

    with zipfile.ZipFile(zip_path, "r") as zf:
        files_meta = [
            {
                "name": zinfo.filename,
                "size_bytes": zinfo.file_size,
                "modified": f"{zinfo.date_time[0]:04d}-{zinfo.date_time[1]:02d}-"
                f"{zinfo.date_time[2]:02d} {zinfo.date_time[3]:02d}:{zinfo.date_time[4]:02d}",
            }
            for zinfo in zf.infolist()
        ]
        info["files"] = files_meta

        agency = read_gtfs_csv(zf, "agency.txt")
        if agency is not None:
            info["agency"] = agency.to_dict(orient="records")

        feed_info = read_gtfs_csv(zf, "feed_info.txt")
        if feed_info is not None:
            info["feed_info"] = feed_info.to_dict(orient="records")

        calendar = read_gtfs_csv(zf, "calendar.txt")
        if calendar is not None and not calendar.empty:
            info["calendar"] = {
                "rows": int(calendar.shape[0]),
                "start_date_min": str(calendar["start_date"].min()),
                "end_date_max": str(calendar["end_date"].max()),
                "service_ids": calendar["service_id"].head(5).tolist(),
            }

        calendar_dates = read_gtfs_csv(zf, "calendar_dates.txt")
        if calendar_dates is not None and not calendar_dates.empty:
            info["calendar_dates"] = {
                "rows": int(calendar_dates.shape[0]),
                "date_min": str(calendar_dates["date"].min()),
                "date_max": str(calendar_dates["date"].max()),
            }

        routes = read_gtfs_csv(zf, "routes.txt")
        if routes is not None:
            ids["route_ids"] = set(routes["route_id"].tolist()) if "route_id" in routes else set()
            sample_cols = [
                c
                for c in ["route_id", "route_short_name", "route_long_name", "route_type"]
                if c in routes.columns
            ]
            info["routes"] = {
                "rows": int(routes.shape[0]),
                "columns": list(routes.columns),
                "sample": routes[sample_cols].head(5).to_dict(orient="records"),
            }

        stops = read_gtfs_csv(zf, "stops.txt")
        if stops is not None:
            ids["stop_ids"] = set(stops["stop_id"].tolist()) if "stop_id" in stops else set()
            lats = pd.to_numeric(stops.get("stop_lat", pd.Series(dtype=str)), errors="coerce")
            lons = pd.to_numeric(stops.get("stop_lon", pd.Series(dtype=str)), errors="coerce")
            guindy_mask = stops["stop_name"].str.contains("guindy", case=False, na=False)
            guindy_cols = [
                c for c in ["stop_id", "stop_name", "stop_lat", "stop_lon"] if c in stops.columns
            ]
            info["stops"] = {
                "rows": int(stops.shape[0]),
                "columns": list(stops.columns),
                "missing_coords": int((lats.isna() | lons.isna()).sum()),
                "lat_range": [round(float(lats.min()), 5), round(float(lats.max()), 5)]
                if not lats.dropna().empty
                else None,
                "lon_range": [round(float(lons.min()), 5), round(float(lons.max()), 5)]
                if not lons.dropna().empty
                else None,
                "guindy_matches_count": int(guindy_mask.sum()),
                "guindy_matches_sample": stops.loc[guindy_mask, guindy_cols]
                .head(10)
                .to_dict(orient="records"),
            }

        trips = read_gtfs_csv(zf, "trips.txt")
        if trips is not None:
            ids["trip_ids"] = set(trips["trip_id"].tolist()) if "trip_id" in trips else set()
            has_shape = (
                int((trips["shape_id"].str.strip() != "").sum())
                if "shape_id" in trips.columns
                else 0
            )
            has_dir = (
                trips["direction_id"].value_counts().to_dict()
                if "direction_id" in trips.columns
                else {}
            )
            info["trips"] = {
                "rows": int(trips.shape[0]),
                "columns": list(trips.columns),
                "with_shape_id": has_shape,
                "direction_id_counts": has_dir,
            }

        stop_times = read_gtfs_csv(zf, "stop_times.txt")
        if stop_times is not None:
            arr_col = stop_times.get("arrival_time", pd.Series(dtype=str))
            dep_col = stop_times.get("departure_time", pd.Series(dtype=str))
            arr_hours = pd.to_numeric(arr_col.str.split(":").str[0], errors="coerce")
            dep_hours = pd.to_numeric(dep_col.str.split(":").str[0], errors="coerce")
            info["stop_times"] = {
                "rows": int(stop_times.shape[0]),
                "columns": list(stop_times.columns),
                "missing_arrival_time": int((arr_col.str.strip() == "").sum()),
                "missing_departure_time": int((dep_col.str.strip() == "").sum()),
                "after_midnight_arrivals_ge_24h": int((arr_hours >= 24).sum()),
                "after_midnight_departures_ge_24h": int((dep_hours >= 24).sum()),
                "max_arrival_hour": int(arr_hours.max()) if not arr_hours.dropna().empty else None,
            }

        shapes = read_gtfs_csv(zf, "shapes.txt")
        if shapes is not None:
            info["shapes"] = analyze_shape_spacing(shapes)
        else:
            info["shapes"] = None

        frequencies = read_gtfs_csv(zf, "frequencies.txt")
        info["frequencies_rows"] = int(frequencies.shape[0]) if frequencies is not None else 0

    return info, ids


def summarize_ages(timestamps: list[int], reference_epoch: float) -> dict[str, Any]:
    """Compute age distribution statistics in seconds relative to reference_epoch."""
    valid = [t for t in timestamps if t > 0]
    if not valid:
        return {"valid_count": 0, "missing_count": len(timestamps)}
    ages = sorted(reference_epoch - t for t in valid)
    live_lt_120 = sum(1 for a in ages if a < 120)
    stale_ge_120 = sum(1 for a in ages if a >= 120)
    return {
        "valid_count": len(valid),
        "missing_count": len(timestamps) - len(valid),
        "min_age_s": round(ages[0], 1),
        "median_age_s": round(ages[len(ages) // 2], 1),
        "max_age_s": round(ages[-1], 1),
        "live_lt_120s": live_lt_120,
        "stale_ge_120s": stale_ge_120,
        "oldest_ist": fmt_ts(min(valid))["ist"],
        "newest_ist": fmt_ts(max(valid))["ist"],
    }


def inspect_vehicle_positions(pb_path: Path, mtc_ids: dict[str, set[str]]) -> dict[str, Any]:
    """Parse and inspect GTFS-RT vehicle_positions.pb."""
    if not pb_path.exists():
        return {"file": pb_path.name, "exists": False}

    raw_bytes = pb_path.read_bytes()
    feed = gtfs_realtime_pb2.FeedMessage()
    feed.ParseFromString(raw_bytes)

    ref_epoch = (
        float(feed.header.timestamp) if feed.header.timestamp > 0 else (pb_path.stat().st_mtime)
    )
    downloaded_epoch = pb_path.stat().st_mtime

    with_vehicle = 0
    has_trip_id = 0
    has_route_id = 0
    has_direction_id = 0
    has_position = 0
    has_bearing = 0
    has_speed = 0
    has_vehicle_id = 0
    has_vehicle_label = 0
    has_stop_id = 0
    has_stop_seq = 0
    matched_routes = 0
    matched_trips = 0

    timestamps: list[int] = []
    speeds: list[float] = []
    bearings: list[float] = []
    unique_routes: set[str] = set()
    samples: list[dict[str, Any]] = []

    for entity in feed.entity:
        if not entity.HasField("vehicle"):
            continue
        with_vehicle += 1
        veh = entity.vehicle
        trip = veh.trip
        pos = veh.position

        if trip.trip_id:
            has_trip_id += 1
            if trip.trip_id in mtc_ids["trip_ids"]:
                matched_trips += 1
        if trip.route_id:
            has_route_id += 1
            unique_routes.add(trip.route_id)
            if trip.route_id in mtc_ids["route_ids"]:
                matched_routes += 1
        if trip.HasField("direction_id"):
            has_direction_id += 1

        if veh.HasField("position"):
            has_position += 1
            if pos.HasField("bearing"):
                has_bearing += 1
                bearings.append(float(pos.bearing))
            if pos.HasField("speed"):
                has_speed += 1
                speeds.append(float(pos.speed))

        if veh.vehicle.id:
            has_vehicle_id += 1
        if veh.vehicle.label:
            has_vehicle_label += 1
        if veh.stop_id:
            has_stop_id += 1
        if veh.HasField("current_stop_sequence"):
            has_stop_seq += 1

        timestamps.append(int(veh.timestamp))

        if len(samples) < 5:
            samples.append(
                {
                    "entity_id": entity.id,
                    "vehicle_id": veh.vehicle.id,
                    "vehicle_label": veh.vehicle.label,
                    "route_id": trip.route_id,
                    "trip_id": trip.trip_id,
                    "direction_id": trip.direction_id if trip.HasField("direction_id") else None,
                    "lat": round(pos.latitude, 6) if veh.HasField("position") else None,
                    "lon": round(pos.longitude, 6) if veh.HasField("position") else None,
                    "bearing": round(pos.bearing, 1) if pos.HasField("bearing") else None,
                    "speed": round(pos.speed, 2) if pos.HasField("speed") else None,
                    "timestamp_ist": fmt_ts(int(veh.timestamp))["ist"],
                    "route_in_mtc_gtfs": trip.route_id in mtc_ids["route_ids"],
                    "trip_in_mtc_gtfs": trip.trip_id in mtc_ids["trip_ids"],
                }
            )

    return {
        "file": pb_path.name,
        "size_bytes": len(raw_bytes),
        "downloaded_ist": fmt_ts(int(downloaded_epoch))["ist"],
        "header": {
            "gtfs_realtime_version": feed.header.gtfs_realtime_version,
            "incrementality": int(feed.header.incrementality),
            "timestamp": fmt_ts(int(feed.header.timestamp)),
            "age_vs_download_s": round(downloaded_epoch - feed.header.timestamp, 1)
            if feed.header.timestamp > 0
            else None,
        },
        "total_entities": len(feed.entity),
        "with_vehicle": with_vehicle,
        "unique_route_ids": len(unique_routes),
        "field_coverage": {
            "trip_id": has_trip_id,
            "route_id": has_route_id,
            "direction_id": has_direction_id,
            "position": has_position,
            "bearing": has_bearing,
            "speed": has_speed,
            "vehicle_id": has_vehicle_id,
            "vehicle_label": has_vehicle_label,
            "stop_id": has_stop_id,
            "current_stop_sequence": has_stop_seq,
        },
        "mtc_gtfs_match": {
            "route_id_matched": matched_routes,
            "trip_id_matched": matched_trips,
        },
        "timestamps_vs_header": summarize_ages(timestamps, ref_epoch),
        "timestamps_vs_download": summarize_ages(timestamps, downloaded_epoch),
        "speed_stats": {
            "min": round(min(speeds), 2),
            "median": round(sorted(speeds)[len(speeds) // 2], 2),
            "max": round(max(speeds), 2),
            "nonzero_count": sum(1 for s in speeds if s > 0),
        }
        if speeds
        else None,
        "bearing_stats": {
            "min": round(min(bearings), 1),
            "max": round(max(bearings), 1),
            "nonzero_count": sum(1 for b in bearings if b > 0),
        }
        if bearings
        else None,
        "sample_entities": samples,
    }


def inspect_trip_updates(pb_path: Path, mtc_ids: dict[str, set[str]]) -> dict[str, Any]:
    """Parse and inspect GTFS-RT trip_updates.pb."""
    if not pb_path.exists():
        return {"file": pb_path.name, "exists": False}

    raw_bytes = pb_path.read_bytes()
    feed = gtfs_realtime_pb2.FeedMessage()
    feed.ParseFromString(raw_bytes)

    ref_epoch = (
        float(feed.header.timestamp) if feed.header.timestamp > 0 else (pb_path.stat().st_mtime)
    )
    downloaded_epoch = pb_path.stat().st_mtime

    with_tu = 0
    has_trip_id = 0
    has_route_id = 0
    has_stus = 0
    total_stus = 0
    stu_with_arrival_time = 0
    stu_with_arrival_delay = 0
    stu_with_departure_time = 0
    stu_with_stop_id = 0
    stu_stop_id_in_mtc = 0
    matched_routes = 0
    matched_trips = 0

    tu_timestamps: list[int] = []
    horizons_s: list[float] = []
    samples: list[dict[str, Any]] = []

    for entity in feed.entity:
        if not entity.HasField("trip_update"):
            continue
        with_tu += 1
        tu = entity.trip_update
        trip = tu.trip

        if trip.trip_id:
            has_trip_id += 1
            if trip.trip_id in mtc_ids["trip_ids"]:
                matched_trips += 1
        if trip.route_id:
            has_route_id += 1
            if trip.route_id in mtc_ids["route_ids"]:
                matched_routes += 1

        tu_timestamps.append(int(tu.timestamp))

        stus = list(tu.stop_time_update)
        if stus:
            has_stus += 1
        total_stus += len(stus)
        for stu in stus:
            if stu.stop_id:
                stu_with_stop_id += 1
                if stu.stop_id in mtc_ids["stop_ids"]:
                    stu_stop_id_in_mtc += 1
            if stu.HasField("arrival"):
                if stu.arrival.HasField("time"):
                    stu_with_arrival_time += 1
                    horizons_s.append(stu.arrival.time - ref_epoch)
                if stu.arrival.HasField("delay"):
                    stu_with_arrival_delay += 1
            if stu.HasField("departure") and stu.departure.HasField("time"):
                stu_with_departure_time += 1

        if len(samples) < 3:
            sample_stus = [
                {
                    "stop_sequence": stu.stop_sequence if stu.HasField("stop_sequence") else None,
                    "stop_id": stu.stop_id,
                    "stop_in_mtc_gtfs": stu.stop_id in mtc_ids["stop_ids"],
                    "arrival_ist": fmt_ts(int(stu.arrival.time))["ist"]
                    if stu.HasField("arrival") and stu.arrival.HasField("time")
                    else None,
                    "arrival_delay_s": stu.arrival.delay
                    if stu.HasField("arrival") and stu.arrival.HasField("delay")
                    else None,
                    "departure_ist": fmt_ts(int(stu.departure.time))["ist"]
                    if stu.HasField("departure") and stu.departure.HasField("time")
                    else None,
                }
                for stu in stus[:3]
            ]
            samples.append(
                {
                    "entity_id": entity.id,
                    "route_id": trip.route_id,
                    "trip_id": trip.trip_id,
                    "route_in_mtc_gtfs": trip.route_id in mtc_ids["route_ids"],
                    "trip_in_mtc_gtfs": trip.trip_id in mtc_ids["trip_ids"],
                    "timestamp_ist": fmt_ts(int(tu.timestamp))["ist"],
                    "stop_time_updates_count": len(stus),
                    "first_3_stus": sample_stus,
                }
            )

    horizons_sorted = sorted(horizons_s)
    return {
        "file": pb_path.name,
        "size_bytes": len(raw_bytes),
        "downloaded_ist": fmt_ts(int(downloaded_epoch))["ist"],
        "header": {
            "gtfs_realtime_version": feed.header.gtfs_realtime_version,
            "incrementality": int(feed.header.incrementality),
            "timestamp": fmt_ts(int(feed.header.timestamp)),
            "age_vs_download_s": round(downloaded_epoch - feed.header.timestamp, 1)
            if feed.header.timestamp > 0
            else None,
        },
        "total_entities": len(feed.entity),
        "with_trip_update": with_tu,
        "with_stop_time_updates": has_stus,
        "total_stop_time_updates": total_stus,
        "field_coverage": {
            "trip_id": has_trip_id,
            "route_id": has_route_id,
            "stu_stop_id": stu_with_stop_id,
            "stu_stop_id_in_mtc_gtfs": stu_stop_id_in_mtc,
            "stu_arrival_time": stu_with_arrival_time,
            "stu_arrival_delay": stu_with_arrival_delay,
            "stu_departure_time": stu_with_departure_time,
        },
        "mtc_gtfs_match": {
            "route_id_matched": matched_routes,
            "trip_id_matched": matched_trips,
        },
        "timestamps_vs_header": summarize_ages(tu_timestamps, ref_epoch),
        "arrival_horizon_min": {
            "min": round(horizons_sorted[0] / 60.0, 1),
            "median": round(horizons_sorted[len(horizons_sorted) // 2] / 60.0, 1),
            "max": round(horizons_sorted[-1] / 60.0, 1),
        }
        if horizons_sorted
        else None,
        "sample_entities": samples,
    }


def extract_chennai_feeds_metadata(feeds_path: Path) -> list[dict[str, Any]]:
    """Extract Chennai-related entries from India_GTFS feeds.json."""
    if not feeds_path.exists():
        return []
    data = json.loads(feeds_path.read_text(encoding="utf-8"))
    feeds = data.get("feeds", data) if isinstance(data, dict) else data
    if not isinstance(feeds, list):
        return []
    return [
        entry
        for entry in feeds
        if isinstance(entry, dict)
        and (
            "chennai"
            in f"{entry.get('id', '')} {entry.get('path', '')} {entry.get('name', '')}".lower()
        )
    ]


def main() -> None:
    """Run all Phase 1 checks and save JSON report."""
    static_results: list[dict[str, Any]] = []
    mtc_ids: dict[str, set[str]] = {"route_ids": set(), "trip_ids": set(), "stop_ids": set()}

    for zip_name in GTFS_ZIPS:
        info, ids = inspect_gtfs_zip(RAW_DIR / zip_name)
        static_results.append(info)
        if zip_name == "mtc-bus.zip":
            mtc_ids = ids

    vp_result = inspect_vehicle_positions(RAW_DIR / "vehicle_positions.pb", mtc_ids)
    tu_result = inspect_trip_updates(RAW_DIR / "trip_updates.pb", mtc_ids)
    chennai_meta = extract_chennai_feeds_metadata(RAW_DIR / "feeds.json")

    report = {
        "generated_at_ist": datetime.now(tz=IST).isoformat(),
        "static_gtfs": static_results,
        "live_vehicle_positions": vp_result,
        "live_trip_updates": tu_result,
        "feeds_json_chennai_entries": chennai_meta,
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
