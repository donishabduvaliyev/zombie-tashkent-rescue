"""
Extract real Overture Maps 2026-12-16 building heights & missing footprints directly from
/Users/a1/Downloads/mapstl-my-selected-place.3mf (read-only) inside our Central Tashkent bbox.
Outputs: pipeline/cache/overture-buildings.json
"""
import json
import math
import os
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_3MF = "/Users/a1/Downloads/mapstl-my-selected-place.3mf"
OUT_PATH = os.path.join(ROOT, "pipeline", "cache", "overture-buildings.json")
os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)

ORIGIN_LAT = 41.3111
ORIGIN_LON = 69.2797
EARTH_RADIUS_M = 6378137.0
DEG_TO_RAD = math.pi / 180.0
COS_LAT = math.cos(ORIGIN_LAT * DEG_TO_RAD)

SOUTH, WEST, NORTH, EAST = 41.2980, 69.2460, 41.3250, 69.2920


def latlon_to_enu(lat: float, lon: float) -> tuple[float, float]:
    x = (lon - ORIGIN_LON) * DEG_TO_RAD * EARTH_RADIUS_M * COS_LAT
    z = -(lat - ORIGIN_LAT) * DEG_TO_RAD * EARTH_RADIUS_M
    return round(x, 2), round(z, 2)


def parse_float(val):
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val) if math.isfinite(val) else None
    s = str(val).strip().lower().replace("m", "").replace(",", ".").strip()
    try:
        v = float(s)
        return v if math.isfinite(v) else None
    except ValueError:
        return None


def main() -> None:
    with zipfile.ZipFile(SRC_3MF) as z:
        ov = json.loads(z.read("mapSTL/overture-data.json").decode("utf-8"))

    feats = ov.get("features", [])
    nodes = {}
    ways = {}
    for f in feats:
        ft = f.get("type")
        if ft == "node":
            nodes[f["id"]] = (f.get("lat"), f.get("lon"))
        elif ft == "way":
            ways[f["id"]] = f

    buildings = []
    with_height = 0
    with_levels = 0

    for f in feats:
        ft = f.get("type")
        tags = f.get("tags") or {}
        if "building" not in tags:
            continue
        coords = []
        if ft == "relation":
            for m in f.get("members") or []:
                if m.get("role", "outer") != "outer":
                    continue
                geom = m.get("geometry")
                if isinstance(geom, list) and len(geom) >= 3:
                    for pt in geom:
                        if isinstance(pt, dict) and "lat" in pt and "lon" in pt:
                            coords.append((float(pt["lat"]), float(pt["lon"])))
                    break
        elif ft == "way":
            geom = f.get("geometry")
            if isinstance(geom, list) and geom:
                for pt in geom:
                    if isinstance(pt, dict) and "lat" in pt and "lon" in pt:
                        coords.append((float(pt["lat"]), float(pt["lon"])))
            elif isinstance(f.get("nodes"), list):
                for nid in f["nodes"]:
                    nd = nodes.get(nid)
                    if nd and nd[0] is not None and nd[1] is not None:
                        coords.append((float(nd[0]), float(nd[1])))

        if len(coords) < 3:
            continue
        # Remove closing duplicate vertex
        if coords[0] == coords[-1] and len(coords) > 3:
            coords = coords[:-1]
        if len(coords) < 3:
            continue

        avg_lat = sum(c[0] for c in coords) / len(coords)
        avg_lon = sum(c[1] for c in coords) / len(coords)
        if not (SOUTH <= avg_lat <= NORTH and WEST <= avg_lon <= EAST):
            continue

        pts = [latlon_to_enu(lat, lon) for lat, lon in coords]
        cx = sum(p[0] for p in pts) / len(pts)
        cz = sum(p[1] for p in pts) / len(pts)

        h = parse_float(tags.get("height"))
        lv = parse_float(tags.get("building:levels"))
        if h is not None and 2.5 <= h <= 300.0:
            with_height += 1
        else:
            h = None
        if lv is not None and 1 <= lv <= 80:
            with_levels += 1
        else:
            lv = None

        eff_h = h if h is not None else (round(lv * 3.3 + 0.8, 1) if lv is not None else None)
        buildings.append({
            "cx": round(cx, 2),
            "cz": round(cz, 2),
            "h": round(eff_h, 2) if eff_h is not None else None,
            "lv": int(round(lv)) if lv is not None else None,
            "pts": pts,
        })

    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(buildings, f)

    print(
        f"[overture] extracted {len(buildings)} buildings inside Tashkent bbox "
        f"(height:{with_height}, levels:{with_levels}) -> {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.1f} KB)"
    )


if __name__ == "__main__":
    main()