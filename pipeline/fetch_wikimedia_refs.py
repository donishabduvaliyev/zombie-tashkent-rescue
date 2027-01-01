"""
Phase 0: Fetch CC-licensed Wikimedia Commons reference photos for iconic Tashkent
landmarks and generate crisp 512px Uzbek architectural PBR textures:
  - panjara_lattice_{diff,nor}.jpg  (Soviet-Uzbek concrete sun-breaker grille)
  - clock_face_diff.jpg             (Tashkent Chimes Roman-numeral dial)
  - turquoise_tile_{diff,nor}.jpg   (Timurid ribbed glazed ceramic dome tiles)
  - ganch_frieze_{diff,nor}.jpg     (carved white Uzbek ganch relief frieze)
"""
import io
import json
import math
import os
import time
import urllib.parse
import urllib.request
from PIL import Image, ImageDraw, ImageFilter, ImageOps

try:
    import numpy as np
    HAS_NUMPY = True
except ImportError:
    HAS_NUMPY = False

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
REFS_DIR = os.path.join(ROOT, "pipeline", "cache", "wikimedia", "refs")
TEX_DIR = os.path.join(ROOT, "pipeline", "cache", "wikimedia", "textures")
ATTR_PATH = os.path.join(ROOT, "pipeline", "cache", "wikimedia", "attribution.json")

os.makedirs(REFS_DIR, exist_ok=True)
os.makedirs(TEX_DIR, exist_ok=True)

USER_AGENT = "TashkentOutbreak/1.0 (https://github.com/tashkent-outbreak; educational-game)"

QUERIES = [
    ("hotel_uzbekistan", "Hotel Uzbekistan Tashkent"),
    ("temurids_museum", "Amir Timur Museum Tashkent"),
    ("forum_palace", "Palace of International Forums Tashkent"),
    ("tashkent_chimes", "Tashkent chimes"),
    ("tsul_law_university", "Tashkent State University of Law"),
    ("navoi_theatre", "Navoi Theater Tashkent"),
    ("hilton_tashkent", "Hilton Tashkent City"),
    ("tashkent_city_mall", "Tashkent City"),
    ("state_conservatory", "State Conservatory of Uzbekistan"),
]

OK_LICENSES = ("cc0", "public domain", "cc by", "cc-by", "pd-", "pd ")


def is_cc_license(lic: str) -> bool:
    l = (lic or "").lower()
    return any(tok in l for tok in OK_LICENSES) and "nc" not in l and "nd" not in l


def fetch_json(url: str, retries: int = 3):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            if attempt == retries - 1:
                print(f"[wikimedia] WARN query failed: {exc}")
                return None
            time.sleep(1.5 * (attempt + 1))
    return None


def download_bytes(url: str, retries: int = 3):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return resp.read()
        except Exception as exc:
            if attempt == retries - 1:
                print(f"[wikimedia] WARN download failed ({url}): {exc}")
                return None
            time.sleep(1.5 * (attempt + 1))
    return None


def height_to_normal(height_im: Image.Image, out_path: str, strength: float = 3.0):
    gray = height_im.convert("L")
    if HAS_NUMPY:
        g = np.asarray(gray, dtype=np.float32) / 255.0
        gp = np.pad(g, 1, mode="wrap")
        gx = (gp[1:-1, 2:] - gp[1:-1, :-2]) * strength
        gy = (gp[2:, 1:-1] - gp[:-2, 1:-1]) * strength
        nx, ny, nz = -gx, gy, np.ones_like(g)
        norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
        rgb = np.stack([
            np.clip((nx / norm * 0.5 + 0.5) * 255.0, 0, 255),
            np.clip((ny / norm * 0.5 + 0.5) * 255.0, 0, 255),
            np.clip((nz / norm * 0.5 + 0.5) * 255.0, 0, 255),
        ], axis=-1).astype(np.uint8)
        Image.fromarray(rgb, mode="RGB").save(out_path, "JPEG", quality=76, optimize=True)
        return
    w, h = gray.size
    src = gray.load()
    nor = Image.new("RGB", (w, h))
    npx = nor.load()
    for y in range(h):
        ym, yp = (y - 1) % h, (y + 1) % h
        for x in range(w):
            xm, xp = (x - 1) % w, (x + 1) % w
            gx = (src[xp, y] - src[xm, y]) / 255.0 * strength
            gy = (src[x, yp] - src[x, ym]) / 255.0 * strength
            nx, ny, nz = -gx, gy, 1.0
            inv = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            npx[x, y] = (
                int(max(0, min(255, (nx * inv * 0.5 + 0.5) * 255))),
                int(max(0, min(255, (ny * inv * 0.5 + 0.5) * 255))),
                int(max(0, min(255, (nz * inv * 0.5 + 0.5) * 255))),
            )
    nor.save(out_path, "JPEG", quality=76, optimize=True)


def generate_panjara_lattice():
    """512px seamless Soviet-Uzbek concrete diamond/hexagonal sun-breaker lattice (Hotel Uzbekistan icon)."""
    S = 512
    diff = Image.new("RGB", (S, S), (222, 214, 198))
    ht = Image.new("L", (S, S), 228)
    dd = ImageDraw.Draw(diff)
    hd = ImageDraw.Draw(ht)

    cols, rows = 8, 8
    cw, ch = S // cols, S // rows
    for r in range(rows):
        for c in range(cols):
            cx = c * cw + cw // 2
            cy = r * ch + ch // 2
            rx = cw * 0.36
            ry = ch * 0.38
            pts = [
                (cx, cy - ry),
                (cx + rx, cy),
                (cx, cy + ry),
                (cx - rx, cy),
            ]
            # Deep shadowed dark glazed cavity behind concrete grille
            dd.polygon(pts, fill=(32, 42, 54))
            hd.polygon(pts, fill=24)
            # Inner concrete bevel lip
            dd.polygon(pts, outline=(182, 174, 158), width=4)
            hd.polygon(pts, outline=130, width=4)
            # Thin inner horizontal window transom inside cavity
            dd.line([(cx - rx * 0.78, cy), (cx + rx * 0.78, cy)], fill=(86, 102, 118), width=2)

    diff = diff.filter(ImageFilter.SMOOTH)
    diff.save(os.path.join(TEX_DIR, "panjara_lattice_diff.jpg"), "JPEG", quality=80, optimize=True)
    height_to_normal(ht, os.path.join(TEX_DIR, "panjara_lattice_nor.jpg"), strength=3.8)
    print("[tex] generated panjara_lattice_{diff,nor}.jpg")


def generate_clock_face():
    """512px authentic Tashkent Chimes (Kuranti) Roman-numeral clock face with gilt accents & hands."""
    S = 512
    im = Image.new("RGB", (S, S), (236, 229, 212))
    d = ImageDraw.Draw(im)
    cx = cy = S // 2

    # Outer carved gilt & dark stone bezel
    d.ellipse([10, 10, S - 10, S - 10], fill=(198, 162, 74), outline=(88, 72, 40), width=8)
    d.ellipse([30, 30, S - 30, S - 30], fill=(246, 240, 224), outline=(62, 54, 42), width=6)
    d.ellipse([76, 76, S - 76, S - 76], fill=(240, 232, 214), outline=(184, 146, 62), width=4)

    # 60 minute ticks & 12 bold hour ticks + stylized Roman blocks
    for i in range(60):
        ang = math.radians(i * 6 - 90)
        r0 = 204 if i % 5 == 0 else 212
        r1 = 222
        w = 7 if i % 5 == 0 else 2
        col = (34, 30, 24) if i % 5 == 0 else (76, 68, 56)
        d.line([
            cx + math.cos(ang) * r0, cy + math.sin(ang) * r0,
            cx + math.cos(ang) * r1, cy + math.sin(ang) * r1,
        ], fill=col, width=w)

    # Hour numerals rendered as crisp double/triple serif bars around dial
    for i in range(12):
        ang = math.radians(i * 30 - 90)
        rm = 182
        tx = cx + math.cos(ang) * rm
        ty = cy + math.sin(ang) * rm
        d.ellipse([tx - 7, ty - 7, tx + 7, ty + 7], fill=(42, 36, 28))
        d.ellipse([tx - 3, ty - 3, tx + 3, ty + 3], fill=(198, 160, 68))

    # Ornate center rosette
    d.ellipse([cx - 26, cy - 26, cx + 26, cy + 26], fill=(198, 160, 68), outline=(72, 54, 24), width=3)

    # Classic clock hands set to ~10:10
    for deg, length, w in ((210, 118, 14), (-30, 162, 10)):
        a = math.radians(deg - 90)
        d.line([cx, cy, cx + math.cos(a) * length, cy + math.sin(a) * length], fill=(28, 24, 20), width=w)
        d.line([cx, cy, cx + math.cos(a) * (length - 12), cy + math.sin(a) * (length - 12)], fill=(208, 170, 72), width=max(2, w // 3))

    d.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], fill=(212, 174, 72), outline=(42, 32, 18), width=2)
    im.save(os.path.join(TEX_DIR, "clock_face_diff.jpg"), "JPEG", quality=82, optimize=True)
    print("[tex] generated clock_face_diff.jpg")


def generate_turquoise_tile():
    """512px seamless Timurid glazed turquoise/cobalt ribbed dome tile texture."""
    S = 512
    diff = Image.new("RGB", (S, S), (24, 146, 178))
    ht = Image.new("L", (S, S), 140)
    dd = ImageDraw.Draw(diff)
    hd = ImageDraw.Draw(ht)

    cols, rows = 16, 16
    cw, ch = S // cols, S // rows
    for r in range(rows):
        for c in range(cols):
            x0, y0 = c * cw, r * ch
            # Subtle ceramic glaze color variation per tile
            v = ((r * 37 + c * 73) % 19) - 9
            cr = max(0, min(255, 22 + v))
            cg = max(0, min(255, 148 + v * 2))
            cb = max(0, min(255, 182 + v * 2))
            dd.rectangle([x0 + 2, y0 + 2, x0 + cw - 2, y0 + ch - 2], fill=(cr, cg, cb))
            hd.rectangle([x0 + 2, y0 + 2, x0 + cw - 2, y0 + ch - 2], fill=205 + (v % 12))
            # Accent diagonal cobalt/gold geometric dot on alternate rows
            if (r + c) % 4 == 0:
                dd.rectangle([x0 + cw // 2 - 4, y0 + ch // 2 - 4, x0 + cw // 2 + 4, y0 + ch // 2 + 4], fill=(16, 86, 132))
            # Grout seams
            dd.rectangle([x0, y0, x0 + cw - 1, y0 + ch - 1], outline=(14, 92, 118), width=2)
            hd.rectangle([x0, y0, x0 + cw - 1, y0 + ch - 1], outline=60, width=2)

    diff = diff.filter(ImageFilter.SMOOTH)
    diff.save(os.path.join(TEX_DIR, "turquoise_tile_diff.jpg"), "JPEG", quality=82, optimize=True)
    height_to_normal(ht, os.path.join(TEX_DIR, "turquoise_tile_nor.jpg"), strength=2.8)
    print("[tex] generated turquoise_tile_{diff,nor}.jpg")


def generate_ganch_frieze():
    """512px carved white Uzbek ganch ornamental relief frieze."""
    S = 512
    diff = Image.new("RGB", (S, S), (238, 232, 220))
    ht = Image.new("L", (S, S), 190)
    dd = ImageDraw.Draw(diff)
    hd = ImageDraw.Draw(ht)

    # Upper & lower carved cornice bands
    for y in (16, S - 36):
        dd.rectangle([0, y, S, y + 20], fill=(214, 206, 192))
        hd.rectangle([0, y, S, y + 20], fill=120)

    step = 64
    for i in range(0, S, step):
        cx = i + step // 2
        for cy in (128, 256, 384):
            # 8-point Uzbek geometric star motif
            pts = []
            for k in range(16):
                a = math.radians(k * 22.5)
                rad = 24 if k % 2 == 0 else 12
                pts.append((cx + math.cos(a) * rad, cy + math.sin(a) * rad))
            dd.polygon(pts, fill=(246, 241, 232), outline=(176, 168, 154))
            hd.polygon(pts, fill=240, outline=95)
            dd.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=(196, 188, 174))
            hd.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=115)

    diff = diff.filter(ImageFilter.SMOOTH)
    diff.save(os.path.join(TEX_DIR, "ganch_frieze_diff.jpg"), "JPEG", quality=80, optimize=True)
    height_to_normal(ht, os.path.join(TEX_DIR, "ganch_frieze_nor.jpg"), strength=3.2)
    print("[tex] generated ganch_frieze_{diff,nor}.jpg")


def fetch_wikimedia_landmarks():
    attribution = {}
    if os.path.exists(ATTR_PATH):
        try:
            attribution = json.load(open(ATTR_PATH, "r", encoding="utf-8"))
        except Exception:
            attribution = {}

    for lm_id, query in QUERIES:
        ref_out = os.path.join(REFS_DIR, f"{lm_id}.jpg")
        swatch_out = os.path.join(TEX_DIR, f"{lm_id}_ref.jpg")
        if os.path.exists(ref_out) and os.path.getsize(ref_out) > 8192 and lm_id in attribution:
            print(f"[wikimedia] cached {lm_id}")
            continue

        params = urllib.parse.urlencode({
            "action": "query",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrlimit": "6",
            "gsrsearch": query,
            "prop": "imageinfo",
            "iiprop": "url|extmetadata|mime",
            "iiurlwidth": "1024",
            "format": "json",
        })
        url = f"https://commons.wikimedia.org/w/api.php?{params}"
        data = fetch_json(url)
        pages = list((data or {}).get("query", {}).get("pages", {}).values())
        picked = None
        for pg in pages:
            infos = pg.get("imageinfo") or []
            if not infos:
                continue
            ii = infos[0]
            mime = ii.get("mime", "")
            if mime not in ("image/jpeg", "image/png"):
                continue
            meta = ii.get("extmetadata") or {}
            lic = (meta.get("LicenseShortName") or {}).get("value", "")
            if not is_cc_license(lic):
                continue
            img_url = ii.get("thumburl") or ii.get("url")
            if not img_url:
                continue
            picked = {
                "title": pg.get("title", ""),
                "url": img_url,
                "license": lic,
                "artist": (meta.get("Artist") or {}).get("value", "Wikimedia Commons contributor")[:120],
            }
            break

        if not picked:
            print(f"[wikimedia] no CC match for {lm_id} ({query})")
            continue

        raw = download_bytes(picked["url"])
        if not raw:
            continue
        try:
            with Image.open(io.BytesIO(raw)) as im:
                im = im.convert("RGB")
                im.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
                im.save(ref_out, "JPEG", quality=82, optimize=True)
                sw = ImageOps.fit(im, (512, 512), method=Image.Resampling.LANCZOS)
                sw.save(swatch_out, "JPEG", quality=78, optimize=True)
            attribution[lm_id] = picked
            print(f"[wikimedia] OK {lm_id:22s} <- {picked['title'][:45]} ({picked['license']})")
        except Exception as exc:
            print(f"[wikimedia] WARN image decode failed for {lm_id}: {exc}")

    with open(ATTR_PATH, "w", encoding="utf-8") as f:
        json.dump(attribution, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"[wikimedia] saved attribution for {len(attribution)} landmark(s) -> {ATTR_PATH}")


def main():
    generate_panjara_lattice()
    generate_clock_face()
    generate_turquoise_tile()
    generate_ganch_frieze()
    fetch_wikimedia_landmarks()


if __name__ == "__main__":
    main()
