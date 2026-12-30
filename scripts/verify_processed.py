"""Verification suite for V3 full-Chennai processed JSON chunks."""

from __future__ import annotations

import gzip
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from process_gtfs import gtfs_time_to_seconds, service_seconds_to_ist  # noqa: E402

DATA_DIR = Path("data/processed_v3")
ROUTES_DIR = DATA_DIR / "routes"


def load_json(path: Path) -> Any:
    """Read UTF-8 JSON file."""
    return json.loads(path.read_text(encoding="utf-8"))


def gz_kb(path: Path) -> float:
    """Return gzipped size in KB for a file."""
    return round(len(gzip.compress(path.read_bytes(), compresslevel=6)) / 1024.0, 1)


def main() -> None:
    """Validate all V3 indexes, 1,117 route files, 41 CMRL stations, and after-midnight math."""
    # After-midnight Asia/Kolkata sanity test
    assert gtfs_time_to_seconds("25:15:30") == 90930
    conv = service_seconds_to_ist("20261230", 90930)
    assert conv["ist_iso"] == "2026-12-31T01:15:30+05:30"
    assert conv["day_offset"] == 1

    manifest = load_json(DATA_DIR / "manifest.json")
    routes_index = load_json(DATA_DIR / "routes_index.json")
    stops_index = load_json(DATA_DIR / "stops_index.json")
    route_graph = load_json(DATA_DIR / "route_graph.json")
    metro_all = load_json(DATA_DIR / "metro_all.json")

    route_rows = routes_index["rows"]
    stop_rows = stops_index["rows"]
    assert len(route_rows) == 1117, f"Expected 1117 routes, got {len(route_rows)}"
    assert len(stop_rows) == 5438, f"Expected 5438 stops, got {len(stop_rows)}"
    assert len(metro_all["stations"]) == 41, "Expected 41 stations"
    assert metro_all["total_feeder_links_500m"] == 349

    stop_ids = {r[0] for r in stop_rows}
    assert len(stop_ids) == 5438, "Duplicate stop_id detected"
    for sid, _name, lat, lon, _routes in stop_rows:
        assert 12.4 <= lat <= 13.7 and 79.6 <= lon <= 80.5, f"OOB stop {sid}"

    # Verify all 41 Metro stations have >= 1 valid feeder stop_id & Guindy Tamil name
    guindy = next(s for s in metro_all["stations"] if s["stop_id"] == "guindy")
    assert guindy["name_ta"] == "கிண்டி"
    assert len(guindy["feeders"]) == 11
    for st in metro_all["stations"]:
        assert len(st["feeders"]) >= 1, f"No feeders for {st['stop_id']}"
        for f_sid, f_dist in st["feeders"]:
            assert f_sid in stop_ids and f_dist <= 500.0

    # Verify every single one of the 1,117 route files exists & is structurally valid
    files_count = 0
    total_trips_checked = 0
    for row in route_rows:
        rid = row[0]
        r_path = ROUTES_DIR / f"{rid}.json"
        assert r_path.exists(), f"Missing chunk {r_path}"
        files_count += 1
        data = load_json(r_path)
        assert data["id"] == rid
        for _d_str, d_obj in data["directions"].items():
            assert d_obj["canonical_shape_id"] in data["shapes"]
            for tpl in d_obj["templates"]:
                assert tpl["shape_id"] in data["shapes"]
                assert len(tpl["stops"]) == len(tpl["offsets"])
                for idx in range(1, len(tpl["offsets"])):
                    assert tpl["offsets"][idx] >= tpl["offsets"][idx - 1], f"Backwards {rid}"
            total_trips_checked += len(d_obj["trips"])

    # Verify route_graph cross-refs
    for pat_key, pat in route_graph["patterns"].items():
        assert len(pat["s"]) == len(pat["d"]), f"Graph length mismatch: {pat_key}"
        assert pat["s"][0] in stop_ids and pat["s"][-1] in stop_ids

    boot_gz_kb = round(
        gz_kb(DATA_DIR / "routes_index.json")
        + gz_kb(DATA_DIR / "metro_all.json")
        + gz_kb(DATA_DIR / "manifest.json"),
        1,
    )
    print("ALL V3 FULL-CHENNAI DATA CHECKS PASSED!")
    print(f"Per-route files verified: {files_count} (trips: {total_trips_checked})")
    print(f"Flagged shapes >1,000 m: {manifest['counts']['flagged_shapes_gt_1000m']}")
    print(
        f"After-midnight rows/trips: {manifest['after_midnight']['rows_ge_24h']} / "
        f"{manifest['after_midnight']['trips_ge_24h']}"
    )
    print(
        json.dumps(
            {
                "boot_total_gz_kb": boot_gz_kb,
                "routes_index_gz_kb": gz_kb(DATA_DIR / "routes_index.json"),
                "metro_all_gz_kb": gz_kb(DATA_DIR / "metro_all.json"),
                "manifest_gz_kb": gz_kb(DATA_DIR / "manifest.json"),
                "stops_index_gz_kb": gz_kb(DATA_DIR / "stops_index.json"),
                "route_graph_gz_kb": gz_kb(DATA_DIR / "route_graph.json"),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
