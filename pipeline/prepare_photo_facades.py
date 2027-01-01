"""
Prepare real-photograph PBR facades & architectural glazing maps for
pipeline/build_architectural_city.py and pipeline/blender_landmarks.py.

1. Downloads & caches CC0 real-photograph architectural glass facade packs from ambientCG
   (Facade001, Facade005, Facade018A) into pipeline/cache/ambientcg/, extracting 512px JPEGs:
     - acg_glass_{diff,nor,rough,metal}.jpg  (Facade001: reflective curtain wall)
     - acg_office_{diff,nor,rough,metal}.jpg (Facade018A: skyscraper glass/metal)
2. Synthesizes two crisp 512x512 photographic-style PBR glazing textures:
     - window_pane_{diff,nor,rough}.jpg  (2x2 framed mullions, curtains/blinds, sky reflection)
     - shopfront_{diff,nor,rough}.jpg    (aluminum frame, glass door, warm retail interior, fascia)
3. Keeps the 5 bright Tashkent masonry styles (stone, concrete, plaster, brick, roof) plus
   user custom photo override support (pipeline/photos/styles/ & buildings/overrides.json).
"""
import io
import json
import math
import os
import random
import re
import urllib.request
import zipfile
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps, ImageStat

try:
    import numpy as np
    HAS_NUMPY = True
except ImportError:
    HAS_NUMPY = False

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TEX_SRC = os.path.join(ROOT, "public", "assets", "textures")
TEX_OUT = os.path.join(ROOT, "pipeline", "cache", "tex_512")
ACG_CACHE = os.path.join(ROOT, "pipeline", "cache", "ambientcg")
STYLES_DIR = os.path.join(ROOT, "pipeline", "photos", "styles")
BLDG_DIR = os.path.join(ROOT, "pipeline", "photos", "buildings")
OVERRIDES_PATH = os.path.join(BLDG_DIR, "overrides.json")

os.makedirs(TEX_OUT, exist_ok=True)
os.makedirs(ACG_CACHE, exist_ok=True)
os.makedirs(STYLES_DIR, exist_ok=True)
os.makedirs(BLDG_DIR, exist_ok=True)

USER_AGENT = "TashkentOutbreak/1.0 (https://github.com/tashkent-outbreak)"
IMG_EXTS = (".jpg", ".jpeg", ".png", ".webp")

# (prefix, style photo aliases, target RGB, blend weight, brightness boost, rough multiplier)
STYLE_SPECS = [
    ("stone",    ("stone", "travertine"), (238, 229, 210), 0.58, 1.35, 0.90),
    ("concrete", ("concrete", "precast"), (218, 213, 203), 0.52, 1.25, 0.92),
    ("plaster",  ("plaster",),            (234, 216, 186), 0.52, 1.20, 0.92),
    ("brick",    ("brick",),              (198, 146, 118), 0.48, 1.15, 0.92),
    ("roof",     ("roof",),               (142, 138, 134), 0.50, 1.15, 0.85),
]

AMBIENTCG_PACKS = [
    ("Facade001", "acg_glass"),
    ("Facade005", "acg_glass5"),
    ("Facade018A", "acg_office"),
]


def download_ambientcg_pack(pack_id: str, out_prefix: str):
    zip_path = os.path.join(ACG_CACHE, f"{pack_id}_1K-JPG.zip")
    diff_check = os.path.join(TEX_OUT, f"{out_prefix}_diff.jpg")
    if os.path.exists(diff_check) and os.path.getsize(diff_check) > 4096:
        print(f"[photo:acg] cached {out_prefix} ({pack_id})")
        return

    if not os.path.exists(zip_path) or os.path.getsize(zip_path) < 10000:
        url = f"https://ambientcg.com/get?file={pack_id}_1K-JPG.zip"
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        last_err = None
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=45) as resp:
                    data = resp.read()
                with open(zip_path, "wb") as f:
                    f.write(data)
                print(f"[photo:acg] downloaded {pack_id} ({len(data)/1024:.1f} KB)")
                break
            except Exception as exc:
                last_err = exc
        else:
            print(f"[photo:acg] WARN failed {pack_id}: {last_err}")
            return

    map_match = {
        "diff": ("_color", "color"),
        "nor": ("_normalgl", "normalgl"),
        "rough": ("_roughness", "roughness"),
        "metal": ("_metalness", "metalness"),
    }
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = [n for n in zf.namelist() if n.lower().endswith((".jpg", ".jpeg", ".png"))]
        for suf, tokens in map_match.items():
            picked = None
            for n in names:
                nl = n.lower()
                if any(t in nl for t in tokens):
                    picked = n
                    break
            if not picked:
                continue
            raw = zf.read(picked)
            with Image.open(io.BytesIO(raw)) as im:
                im = im.convert("RGB")
                im.thumbnail((512, 512), Image.Resampling.LANCZOS)
                if suf == "diff":
                    # Gently lift very dark curtain-wall reflections for crisp daylight Tashkent sky contrast
                    im = ImageEnhance.Brightness(im).enhance(1.18)
                dst = os.path.join(TEX_OUT, f"{out_prefix}_{suf}.jpg")
                q = 80 if suf == "diff" else (74 if suf == "nor" else 70)
                im.save(dst, "JPEG", quality=q, optimize=True)
                print(f"[photo:acg] extracted {out_prefix}_{suf}.jpg <- {os.path.basename(picked)} ({os.path.getsize(dst)/1024:.1f} KB)")


def find_style_photo(aliases):
    for alias in aliases:
        for ext in IMG_EXTS:
            p = os.path.join(STYLES_DIR, f"{alias}{ext}")
            if os.path.exists(p):
                return p
    return None


def crop_square_512(im: Image.Image) -> Image.Image:
    im = im.convert("RGB")
    w, h = im.size
    side = min(w, h)
    left = (w - side) // 2
    top = (h - side) // 2
    im = im.crop((left, top, left + side, top + side))
    return im.resize((512, 512), Image.Resampling.LANCZOS)


def synthesize_normal_and_rough(diff_im: Image.Image, nor_out: str, rough_out: str, strength: float = 2.2):
    gray_im = diff_im.convert("L")
    if HAS_NUMPY:
        g = np.asarray(gray_im, dtype=np.float32) / 255.0
        gp = np.pad(g, 1, mode="wrap")
        gx = (
            (gp[:-2, 2:] + 2.0 * gp[1:-1, 2:] + gp[2:, 2:])
            - (gp[:-2, :-2] + 2.0 * gp[1:-1, :-2] + gp[2:, :-2])
        ) * strength
        gy = (
            (gp[2:, :-2] + 2.0 * gp[2:, 1:-1] + gp[2:, 2:])
            - (gp[:-2, :-2] + 2.0 * gp[:-2, 1:-1] + gp[:-2, 2:])
        ) * strength
        nx = -gx
        ny = gy
        nz = np.ones_like(g)
        norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
        rgb = np.stack([
            np.clip((nx / norm * 0.5 + 0.5) * 255.0, 0, 255),
            np.clip((ny / norm * 0.5 + 0.5) * 255.0, 0, 255),
            np.clip((nz / norm * 0.5 + 0.5) * 255.0, 0, 255),
        ], axis=-1).astype(np.uint8)
        Image.fromarray(rgb, mode="RGB").save(nor_out, "JPEG", quality=74, optimize=True)
        rough = np.clip((0.88 - g * 0.28) * 255.0, 120, 240).astype(np.uint8)
        Image.fromarray(rough, mode="L").save(rough_out, "JPEG", quality=70, optimize=True)
        return

    w, h = gray_im.size
    src = gray_im.load()
    nor_im = Image.new("RGB", (w, h))
    nor_px = nor_im.load()
    rough_im = Image.new("L", (w, h))
    rough_px = rough_im.load()
    for y in range(h):
        ym = (y - 1) % h
        yp = (y + 1) % h
        for x in range(w):
            xm = (x - 1) % w
            xp = (x + 1) % w
            gx = (src[xp, y] - src[xm, y]) / 255.0 * strength
            gy = (src[x, yp] - src[x, ym]) / 255.0 * strength
            nx, ny, nz = -gx, gy, 1.0
            inv = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            nor_px[x, y] = (
                int(max(0, min(255, (nx * inv * 0.5 + 0.5) * 255))),
                int(max(0, min(255, (ny * inv * 0.5 + 0.5) * 255))),
                int(max(0, min(255, (nz * inv * 0.5 + 0.5) * 255))),
            )
            g = src[x, y] / 255.0
            rough_px[x, y] = int(max(120, min(240, (0.88 - g * 0.28) * 255)))
    nor_im.save(nor_out, "JPEG", quality=74, optimize=True)
    rough_im.save(rough_out, "JPEG", quality=70, optimize=True)


def height_to_normal_jpg(height_im: Image.Image, out_path: str, strength: float = 3.0):
    gray = height_im.convert("L")
    if HAS_NUMPY:
        g = np.asarray(gray, dtype=np.float32) / 255.0
        gp = np.pad(g, 1, mode="edge")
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
    else:
        synthesize_normal_and_rough(gray, out_path, os.path.join(TEX_OUT, "_tmp_r.jpg"), strength)


def generate_window_pane_pbr():
    """Crisp 512x512 multi-pane Tashkent apartment/office window with framed mullions, blinds & sky reflection."""
    S = 512
    diff = Image.new("RGB", (S, S), (222, 224, 220))
    height = Image.new("L", (S, S), 220)
    rough = Image.new("L", (S, S), 195)

    dd = ImageDraw.Draw(diff)
    hd = ImageDraw.Draw(height)
    rd = ImageDraw.Draw(rough)

    # Outer dark shadow seam
    dd.rectangle([0, 0, S - 1, S - 1], fill=(168, 172, 170))
    # Main crisp off-white PVC/painted wood outer frame
    frame = 24
    dd.rectangle([6, 6, S - 7, S - 7], fill=(236, 236, 232))
    hd.rectangle([6, 6, S - 7, S - 7], fill=240)
    rd.rectangle([6, 6, S - 7, S - 7], fill=165)

    # Inner glass cavity (2 columns x 2 rows with horizontal transom higher up like Soviet/modern Tashkent windows)
    inner = [frame, frame, S - frame, S - frame]
    split_x = S // 2
    split_y = int(S * 0.34)
    panes = [
        (inner[0] + 6, inner[1] + 6, split_x - 8, split_y - 8),
        (split_x + 8, inner[1] + 6, inner[2] - 6, split_y - 8),
        (inner[0] + 6, split_y + 8, split_x - 8, inner[3] - 6),
        (split_x + 8, split_y + 8, inner[2] - 6, inner[3] - 6),
    ]

    # Deep dark recessed rubber gasket background inside frame
    dd.rectangle(inner, fill=(44, 52, 60))
    hd.rectangle(inner, fill=90)
    rd.rectangle(inner, fill=140)

    rng = random.Random(4131)
    for idx, (x0, y0, x1, y1) in enumerate(panes):
        pw = x1 - x0
        ph = y1 - y0
        # Glossy sky-reflected architectural glass gradient
        pane = Image.new("RGB", (pw, ph))
        px = pane.load()
        for y in range(ph):
            t = y / max(1, ph - 1)
            # Upper pane reflects azure Tashkent sky, lower pane fades to darker room interior
            r = int(112 * (1 - t) + 38 * t)
            g = int(152 * (1 - t) + 60 * t)
            b = int(188 * (1 - t) + 84 * t)
            # Subtle interior Venetian blinds / soft cream curtains behind upper portion of lower panes
            for x in range(pw):
                u = x / max(1, pw - 1)
                diag = max(0.0, 1.0 - abs((u * 0.9 + t * 0.6) - 0.62) * 5.2)
                rr = r + int(diag * 44)
                gg = g + int(diag * 48)
                bb = b + int(diag * 52)
                if idx >= 2 and t < 0.42:
                    stripe = 0.72 + 0.28 * math.sin(y * 0.78)
                    rr = int(rr * 0.52 + 165 * 0.48 * stripe)
                    gg = int(gg * 0.52 + 158 * 0.48 * stripe)
                    bb = int(bb * 0.52 + 144 * 0.48 * stripe)
                elif idx >= 2 and (u < 0.16 or u > 0.84):
                    fold = 0.86 + 0.14 * math.sin(u * 40.0)
                    rr = int(rr * 0.55 + 190 * 0.45 * fold)
                    gg = int(gg * 0.55 + 184 * 0.45 * fold)
                    bb = int(bb * 0.55 + 170 * 0.45 * fold)
                px[x, y] = (min(255, rr), min(255, gg), min(255, bb))
        diff.paste(pane, (x0, y0))
        hd.rectangle([x0, y0, x1, y1], fill=40)
        rd.rectangle([x0, y0, x1, y1], fill=34 + rng.randint(0, 10))
        # Subtle inner glazing lip highlight
        dd.rectangle([x0, y0, x1, y1], outline=(210, 214, 216), width=2)

    # Crisp mullions
    dd.rectangle([split_x - 7, frame, split_x + 7, S - frame], fill=(230, 232, 228))
    dd.rectangle([frame, split_y - 7, S - frame, split_y + 7], fill=(230, 232, 228))
    hd.rectangle([split_x - 7, frame, split_x + 7, S - frame], fill=215)
    hd.rectangle([frame, split_y - 7, S - frame, split_y + 7], fill=215)
    rd.rectangle([split_x - 7, frame, split_x + 7, S - frame], fill=160)
    rd.rectangle([frame, split_y - 7, S - frame, split_y + 7], fill=160)

    # Small metal latch handle on center casement
    dd.rectangle([split_x - 16, int(S * 0.60), split_x - 10, int(S * 0.67)], fill=(96, 102, 108))

    diff = diff.filter(ImageFilter.SMOOTH)
    diff.save(os.path.join(TEX_OUT, "window_pane_diff.jpg"), "JPEG", quality=82, optimize=True)
    height_to_normal_jpg(height, os.path.join(TEX_OUT, "window_pane_nor.jpg"), strength=3.4)
    rough.save(os.path.join(TEX_OUT, "window_pane_rough.jpg"), "JPEG", quality=76, optimize=True)
    print("[photo:glazing] generated window_pane_{diff,nor,rough}.jpg")


def generate_shopfront_pbr():
    """Realistic 512x512 Tashkent ground-floor commercial storefront with fascia, mullions, glass door & warm interior."""
    S = 512
    diff = Image.new("RGB", (S, S), (58, 64, 72))
    height = Image.new("L", (S, S), 195)
    rough = Image.new("L", (S, S), 120)

    dd = ImageDraw.Draw(diff)
    hd = ImageDraw.Draw(height)
    rd = ImageDraw.Draw(rough)

    # Top commercial fascia signboard band
    fascia_h = 84
    dd.rectangle([0, 0, S, fascia_h], fill=(42, 49, 58))
    dd.rectangle([12, 12, S - 12, fascia_h - 10], fill=(214, 206, 192))
    # Subtle abstract signboard typography bars (neutral modern retail look)
    dd.rectangle([96, 30, 310, 44], fill=(46, 54, 64))
    dd.rectangle([96, 50, 224, 58], fill=(118, 98, 72))
    dd.rectangle([386, 26, 464, 60], fill=(32, 110, 126))
    hd.rectangle([0, 0, S, fascia_h], fill=235)
    rd.rectangle([0, 0, S, fascia_h], fill=145)

    # Aluminum framing + low stone kickplate
    kick_y = S - 46
    dd.rectangle([0, kick_y, S, S], fill=(158, 152, 142))
    hd.rectangle([0, kick_y, S, S], fill=220)
    rd.rectangle([0, kick_y, S, S], fill=210)

    # 3 storefront bays: Left window, Center double glass door, Right window
    bays = [
        (16, fascia_h + 14, 174, kick_y - 4, False),
        (188, fascia_h + 14, 324, S - 4, True),
        (338, fascia_h + 14, S - 16, kick_y - 4, False),
    ]
    for x0, y0, x1, y1, is_door in bays:
        pw, ph = x1 - x0, y1 - y0
        glass = Image.new("RGB", (pw, ph))
        gx = glass.load()
        for y in range(ph):
            t = y / max(1, ph - 1)
            # Soft warm retail interior behind cool daylight reflection
            base_r = int(52 * (1 - t) + 116 * t)
            base_g = int(68 * (1 - t) + 102 * t)
            base_b = int(84 * (1 - t) + 84 * t)
            if t < 0.25:
                # Warm ceiling pendant strip glow inside shop
                glow = (1.0 - abs(t - 0.14) / 0.14)
                glow = max(0.0, glow)
                base_r += int(glow * 78)
                base_g += int(glow * 64)
                base_b += int(glow * 36)
            for x in range(pw):
                u = x / max(1, pw - 1)
                # Diagonal street/sky reflection sheen
                sheen = max(0.0, 1.0 - abs((u * 0.8 + t * 0.5) - 0.58) * 5.0)
                rr = base_r + int(sheen * 48)
                gg = base_g + int(sheen * 56)
                bb = base_b + int(sheen * 68)
                # Subtle display shelving / counter silhouette inside window
                if (not is_door) and 0.62 < t < 0.86 and 0.14 < u < 0.86:
                    rr = int(rr * 0.72 + 45)
                    gg = int(gg * 0.72 + 38)
                    bb = int(bb * 0.72 + 28)
                gx[x, y] = (min(255, rr), min(255, gg), min(255, bb))
        diff.paste(glass, (x0, y0))
        hd.rectangle([x0, y0, x1, y1], fill=48)
        rd.rectangle([x0, y0, x1, y1], fill=32)

        if is_door:
            mid = (x0 + x1) // 2
            dd.rectangle([mid - 4, y0, mid + 4, y1], fill=(42, 48, 54))
            hd.rectangle([mid - 4, y0, mid + 4, y1], fill=190)
            # Chrome push handles
            hy0 = int(y0 + ph * 0.50)
            dd.rectangle([mid - 14, hy0, mid - 9, hy0 + 48], fill=(210, 214, 218))
            dd.rectangle([mid + 9, hy0, mid + 14, hy0 + 48], fill=(210, 214, 218))
        else:
            # Transom bar across retail glass
            ty = int(y0 + ph * 0.24)
            dd.rectangle([x0, ty - 4, x1, ty + 4], fill=(46, 52, 60))
            hd.rectangle([x0, ty - 4, x1, ty + 4], fill=185)

    diff.save(os.path.join(TEX_OUT, "shopfront_diff.jpg"), "JPEG", quality=82, optimize=True)
    height_to_normal_jpg(height, os.path.join(TEX_OUT, "shopfront_nor.jpg"), strength=3.0)
    rough.save(os.path.join(TEX_OUT, "shopfront_rough.jpg"), "JPEG", quality=76, optimize=True)
    print("[photo:glazing] generated shopfront_{diff,nor,rough}.jpg")


def sanitize_id(raw: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "_", raw).strip("_") or "photo"


def prepare_styles():
    for prefix, aliases, target_rgb, mix_base, bright_boost, rough_mult in STYLE_SPECS:
        user_photo = find_style_photo(aliases)
        diff_out = os.path.join(TEX_OUT, f"{prefix}_diff.jpg")
        nor_out = os.path.join(TEX_OUT, f"{prefix}_nor.jpg")
        rough_out = os.path.join(TEX_OUT, f"{prefix}_rough.jpg")

        if user_photo:
            with Image.open(user_photo) as im:
                diff_im = crop_square_512(im)
                diff_im.save(diff_out, "JPEG", quality=80, optimize=True)
            synthesize_normal_and_rough(diff_im, nor_out, rough_out)
            mean = [round(x, 1) for x in ImageStat.Stat(diff_im).mean]
            print(f"[photo:styles] CUSTOM {prefix:8s} <- {os.path.basename(user_photo)} (mean RGB {mean})")
            continue

        for suf in ("diff", "nor", "rough"):
            src = os.path.join(TEX_SRC, f"{prefix}_{suf}.jpg")
            dst = os.path.join(TEX_OUT, f"{prefix}_{suf}.jpg")
            if not os.path.exists(src):
                print(f"[photo:styles] WARN missing {src}")
                continue
            with Image.open(src) as im:
                im = im.convert("RGB")
                im.thumbnail((512, 512), Image.Resampling.LANCZOS)
                if suf == "diff":
                    im = ImageEnhance.Brightness(im).enhance(bright_boost)
                    im = ImageOps.autocontrast(im, cutoff=1)
                    base_im = Image.new("RGB", im.size, target_rgb)
                    im = Image.blend(im, base_im, mix_base)
                    mean = [round(x, 1) for x in ImageStat.Stat(im).mean]
                    print(f"[photo:styles] CC0    {prefix:8s} (mean RGB {mean})")
                elif suf == "rough":
                    im = ImageEnhance.Brightness(im).enhance(rough_mult)
                q = 76 if suf == "diff" else (72 if suf == "nor" else 68)
                im.save(dst, "JPEG", quality=q, optimize=True)


def prepare_building_overrides():
    if not os.path.exists(OVERRIDES_PATH):
        return
    with open(OVERRIDES_PATH, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    items = cfg.get("buildings", [])
    if not items:
        print("[photo:buildings] 0 custom building photo overrides configured")
        return

    prepared = 0
    for item in items:
        bid = sanitize_id(str(item.get("id") or item.get("osmId") or "bldg"))
        photo_name = item.get("photo", "")
        src = photo_name if os.path.isabs(photo_name) else os.path.join(BLDG_DIR, photo_name)
        if not photo_name or not os.path.exists(src):
            print(f"[photo:buildings] WARN missing photo for {bid}: {src}")
            continue
        dst = os.path.join(TEX_OUT, f"bldg_{bid}.jpg")
        with Image.open(src) as im:
            im = im.convert("RGB")
            im.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            im.save(dst, "JPEG", quality=82, optimize=True)
        print(f"[photo:buildings] OK bldg_{bid}.jpg ({os.path.getsize(dst)/1024:.1f} KB)")
        prepared += 1
    print(f"[photo:buildings] prepared {prepared}/{len(items)} building photos")


def main():
    for pack_id, prefix in AMBIENTCG_PACKS:
        download_ambientcg_pack(pack_id, prefix)
    generate_window_pane_pbr()
    generate_shopfront_pbr()
    prepare_styles()
    prepare_building_overrides()


if __name__ == "__main__":
    main()
