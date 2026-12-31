"""
Download and stitch real ESRI World Imagery satellite tiles for Central Tashkent
aligned 1:1 to our ENU world projection (origin: 41.3111 N, 69.2797 E).
Outputs:
  - public/assets/city/tashkent-satellite.jpg (2048x2048)
  - public/assets/city/satellite-meta.json
"""
import io
import json
import math
import os
import sys
import urllib.request
from PIL import Image, ImageEnhance

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CACHE_DIR = os.path.join(ROOT, "pipeline", "cache", "satellite")
OUT_DIR = os.path.join(ROOT, "public", "assets", "city")
os.makedirs(CACHE_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)

ORIGIN_LAT = 41.3111
ORIGIN_LON = 69.2797
METERS_PER_DEG_LAT = 111320.0
METERS_PER_DEG_LON = 111320.0 * math.cos(math.radians(ORIGIN_LAT))

ZOOM = 17
HALF_EXTENT_M = 1100.0
TILE_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
HEADERS = {"User-Agent": "TashkentOutbreak/1.0"}


def enu_to_latlon(x_m: float, z_m: float) -> tuple[float, float]:
    # ENU: +X = East, -Z = North, +Z = South
    lat = ORIGIN_LAT - z_m / METERS_PER_DEG_LAT
    lon = ORIGIN_LON + x_m / METERS_PER_DEG_LON
    return lat, lon


def latlon_to_enu(lat: float, lon: float) -> tuple[float, float]:
    x_m = (lon - ORIGIN_LON) * METERS_PER_DEG_LON
    z_m = -(lat - ORIGIN_LAT) * METERS_PER_DEG_LAT
    return x_m, z_m


def latlon_to_tile(lat: float, lon: float, z: int) -> tuple[int, int]:
    n = 1 << z
    tx = int((lon + 180.0) / 360.0 * n)
    lat_rad = math.radians(lat)
    ty = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return tx, ty


def tile_to_latlon(tx: int, ty: int, z: int) -> tuple[float, float]:
    n = 1 << z
    lon = tx / n * 360.0 - 180.0
    lat_rad = math.atan(math.sinh(math.pi * (1.0 - 2.0 * ty / n)))
    lat = math.degrees(lat_rad)
    return lat, lon


def fetch_tile(z: int, x: int, y: int) -> Image.Image:
    cache_path = os.path.join(CACHE_DIR, f"{z}_{x}_{y}.jpg")
    if os.path.exists(cache_path) and os.path.getsize(cache_path) > 1000:
        return Image.open(cache_path).convert("RGB")
    url = TILE_URL.format(z=z, x=x, y=y)
    req = urllib.request.Request(url, headers=HEADERS)
    last_err = None
    for _ in range(3):
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                data = resp.read()
            with open(cache_path, "wb") as f:
                f.write(data)
            return Image.open(io.BytesIO(data)).convert("RGB")
        except Exception as exc:
            last_err = exc
    raise last_err  # type: ignore[misc]


def main() -> None:
    lat_n, lon_w = enu_to_latlon(-HALF_EXTENT_M, -HALF_EXTENT_M)
    lat_s, lon_e = enu_to_latlon(HALF_EXTENT_M, HALF_EXTENT_M)

    x_min, y_min = latlon_to_tile(lat_n, lon_w, ZOOM)
    x_max, y_max = latlon_to_tile(lat_s, lon_e, ZOOM)

    cols = x_max - x_min + 1
    rows = y_max - y_min + 1
    print(f"[sat] zoom={ZOOM} grid={cols}x{rows} ({cols * rows} tiles) x=[{x_min}..{x_max}] y=[{y_min}..{y_max}]")

    mosaic = Image.new("RGB", (cols * 256, rows * 256))
    done = 0
    for ty in range(y_min, y_max + 1):
        for tx in range(x_min, x_max + 1):
            img = fetch_tile(ZOOM, tx, ty)
            mosaic.paste(img, ((tx - x_min) * 256, (ty - y_min) * 256))
            done += 1
            if done % 40 == 0:
                print(f"[sat] fetched {done}/{cols * rows}")

    # Compute exact ENU world bounds of the stitched tile mosaic
    nw_lat, nw_lon = tile_to_latlon(x_min, y_min, ZOOM)
    se_lat, se_lon = tile_to_latlon(x_max + 1, y_max + 1, ZOOM)
    min_x, min_z = latlon_to_enu(nw_lat, nw_lon)  # min_x (west), min_z (north, negative)
    max_x, max_z = latlon_to_enu(se_lat, se_lon)  # max_x (east), max_z (south, positive)

    # Resize to 2048x2048 and apply gentle natural contrast/warmth balance
    out_img = mosaic.resize((2048, 2048), Image.Resampling.LANCZOS)
    out_img = ImageEnhance.Contrast(out_img).enhance(1.06)
    out_img = ImageEnhance.Color(out_img).enhance(0.95)
    jpg_path = os.path.join(OUT_DIR, "tashkent-satellite.jpg")
    out_img.save(jpg_path, format="JPEG", quality=86, optimize=True)

    meta = {
        "enabled": True,
        "url": "/assets/city/tashkent-satellite.jpg",
        "minX": round(min_x, 2),
        "maxX": round(max_x, 2),
        "minZ": round(min_z, 2),
        "maxZ": round(max_z, 2),
        "widthMeters": round(max_x - min_x, 2),
        "heightMeters": round(max_z - min_z, 2),
        "centerX": round((min_x + max_x) * 0.5, 2),
        "centerZ": round((min_z + max_z) * 0.5, 2),
        "zoom": ZOOM,
        "attribution": "Esri, Maxar, Earthstar Geographics",
    }
    meta_path = os.path.join(OUT_DIR, "satellite-meta.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)

    print(
        f"[sat] saved {jpg_path} ({os.path.getsize(jpg_path) / 1024:.1f} KB), "
        f"ENU x=[{meta['minX']}, {meta['maxX']}] z=[{meta['minZ']}, {meta['maxZ']}] "
        f"({meta['widthMeters']:.0f}x{meta['heightMeters']:.0f}m)"
    )


if __name__ == "__main__":
    main()