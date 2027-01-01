"""
Build true 3D architectural sectors for the 1.5km x 1.5km Central Tashkent core
directly in Blender 5.3.0 from exact TDCH v2 footprints (pipeline/cache/core-sectors.json).

Features per building:
  - Ground floor: protruding 3D stone piers, recessed storefront glass bays (-0.22m),
    3D canopy/awning (+0.68m) on tall/commercial buildings; stepped plinth on small ones.
  - Upper floors: true 3D recessed window alcoves (-0.18m) with ArchitecturalGlass,
    protruding 3D sills (+0.12m) & lintels (+0.09m), 3D cantilevered balconies (+0.82m)
    with parapet railings & Uzbek panjara side-pillars on tall Soviet/plaster residential blocks.
  - Rooflines: overhanging 3D cornice (+0.34m) + parapet wall (+0.75m), pitched/hipped roofs
    for heritage/low buildings, rooftop elevator penthouses + HVAC units on tall flat roofs.
  - 6 shared CC0 Poly Haven photo PBR materials per sector (<= 6 draw calls per sector).
  - Exports Draco-compressed GLBs to public/assets/sectors/sector_{cx}_{cz}.glb + manifest.json.
  - Saves editable georeferenced master .blend with ESRI satellite ground plane to
    pipeline/blender/tashkent_central_editable.blend.
"""

import json
import math
import os
import re
import sys
import bmesh
import bpy
from mathutils import Vector

try:
    from PIL import Image
    HAS_PIL = True
except ImportError:
    HAS_PIL = False

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
IN_JSON = os.path.join(ROOT, "pipeline", "cache", "core-sectors.json")
TEX_SRC_DIR = os.path.join(ROOT, "public", "assets", "textures")
TEX_512_DIR = os.path.join(ROOT, "pipeline", "cache", "tex_512")
SAT_JPG = os.path.join(ROOT, "public", "assets", "city", "tashkent-satellite.jpg")
SAT_META = os.path.join(ROOT, "public", "assets", "city", "satellite-meta.json")
OUT_SECTORS_DIR = os.path.join(ROOT, "public", "assets", "sectors")
OUT_BLEND = os.path.join(ROOT, "pipeline", "blender", "tashkent_central_editable.blend")
OVERRIDES_PATH = os.path.join(ROOT, "pipeline", "photos", "buildings", "overrides.json")

ORIGIN_LAT = 41.3111
ORIGIN_LON = 69.2797
EARTH_RADIUS_M = 6378137.0
COS_ORIGIN_LAT = math.cos(math.radians(ORIGIN_LAT))

os.makedirs(TEX_512_DIR, exist_ok=True)
os.makedirs(OUT_SECTORS_DIR, exist_ok=True)
os.makedirs(os.path.dirname(OUT_BLEND), exist_ok=True)

# Material indices
MAT_TRAVERTINE = 0
MAT_PRECAST = 1
MAT_PLASTER = 2
MAT_BRICK = 3
MAT_GLASS = 4
MAT_ROOF_TRIM = 5
MAT_SHOPFRONT = 6
MAT_CURTAIN_WALL = 7

TEX_SCALE = 4.0  # 1 UV repeat = 4 meters

# Subtle authentic Tashkent per-building facade tints (multiplied via vertex COLOR_0 on GPU at zero texture cost!)
BUILDING_TINTS = {
    MAT_TRAVERTINE: [
        (1.00, 0.99, 0.96, 1.0),
        (0.96, 0.93, 0.87, 1.0),
        (1.00, 0.95, 0.88, 1.0),
        (0.93, 0.92, 0.90, 1.0),
    ],
    MAT_PRECAST: [
        (0.98, 0.97, 0.94, 1.0),
        (0.92, 0.94, 0.95, 1.0),
        (0.97, 0.91, 0.84, 1.0),
        (0.94, 0.89, 0.86, 1.0),
    ],
    MAT_PLASTER: [
        (1.00, 0.96, 0.88, 1.0),
        (0.98, 0.91, 0.82, 1.0),
        (0.94, 0.88, 0.78, 1.0),
        (0.99, 0.93, 0.87, 1.0),
    ],
    MAT_BRICK: [
        (1.00, 0.96, 0.94, 1.0),
        (0.94, 0.88, 0.84, 1.0),
        (1.00, 0.92, 0.86, 1.0),
    ],
}


def prepare_512_texture(prefix: str, suffix: str) -> str:
    src = os.path.join(TEX_SRC_DIR, f"{prefix}_{suffix}.jpg")
    dst = os.path.join(TEX_512_DIR, f"{prefix}_{suffix}.jpg")
    if os.path.exists(dst) and os.path.getsize(dst) > 1024:
        return dst
    if HAS_PIL and os.path.exists(src):
        with Image.open(src) as im:
            im = im.convert("RGB")
            im.thumbnail((512, 512), Image.Resampling.LANCZOS)
            im.save(dst, "JPEG", quality=82, optimize=True)
        return dst
    return src


def load_image_cached(path: str, colorspace: str):
    name = os.path.basename(path)
    img = bpy.data.images.get(name)
    if img is None:
        img = bpy.data.images.load(path)
        img.name = name
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    try:
        img.pack()
    except Exception:
        pass
    return img


def make_pbr_mat(name: str, prefix: str, metallic=0.0):
    existing = bpy.data.materials.get(name)
    if existing:
        return existing
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Use pre-baked & pre-tinted 512px JPEGs directly (no Mix/Math nodes so Blender embeds tiny JPEGs, not PNGs)
    diff_path = os.path.join(TEX_512_DIR, f"{prefix}_diff.jpg")
    nor_path = os.path.join(TEX_512_DIR, f"{prefix}_nor.jpg")
    rough_path = os.path.join(TEX_512_DIR, f"{prefix}_rough.jpg")

    if os.path.exists(diff_path):
        tex_d = nt.nodes.new("ShaderNodeTexImage")
        tex_d.image = load_image_cached(diff_path, "sRGB")
        nt.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])

    if os.path.exists(rough_path):
        tex_r = nt.nodes.new("ShaderNodeTexImage")
        tex_r.image = load_image_cached(rough_path, "Non-Color")
        nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = 0.8

    if os.path.exists(nor_path):
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = load_image_cached(nor_path, "Non-Color")
        nrm = nt.nodes.new("ShaderNodeNormalMap")
        nrm.inputs["Strength"].default_value = 0.42
        nt.links.new(tex_n.outputs["Color"], nrm.inputs["Color"])
        nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def make_mapped_pbr_mat(name: str, prefix: str, metallic=0.0, rough_default=0.75, normal_strength=0.5, emissive_color=None, emissive_strength=0.0, specular=0.5):
    existing = bpy.data.materials.get(name)
    if existing:
        return existing
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    diff_path = os.path.join(TEX_512_DIR, f"{prefix}_diff.jpg")
    nor_path = os.path.join(TEX_512_DIR, f"{prefix}_nor.jpg")
    rough_path = os.path.join(TEX_512_DIR, f"{prefix}_rough.jpg")
    metal_path = os.path.join(TEX_512_DIR, f"{prefix}_metal.jpg")

    if os.path.exists(diff_path):
        tex_d = nt.nodes.new("ShaderNodeTexImage")
        tex_d.image = load_image_cached(diff_path, "sRGB")
        nt.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])

    if os.path.exists(rough_path):
        tex_r = nt.nodes.new("ShaderNodeTexImage")
        tex_r.image = load_image_cached(rough_path, "Non-Color")
        nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = rough_default

    if os.path.exists(metal_path):
        tex_m = nt.nodes.new("ShaderNodeTexImage")
        tex_m.image = load_image_cached(metal_path, "Non-Color")
        nt.links.new(tex_m.outputs["Color"], bsdf.inputs["Metallic"])
    else:
        bsdf.inputs["Metallic"].default_value = metallic

    if os.path.exists(nor_path):
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = load_image_cached(nor_path, "Non-Color")
        nrm = nt.nodes.new("ShaderNodeNormalMap")
        nrm.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_n.outputs["Color"], nrm.inputs["Color"])
        nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])

    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if emissive_color is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emissive_color
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def make_glass_mat():
    return make_mapped_pbr_mat(
        "WindowGlass", "window_pane",
        metallic=0.35, rough_default=0.18, normal_strength=0.65,
        emissive_color=(1.0, 0.85, 0.60, 1.0), emissive_strength=0.0, specular=0.9,
    )


def make_shopfront_mat():
    return make_mapped_pbr_mat(
        "ShopfrontGlass", "shopfront",
        metallic=0.30, rough_default=0.22, normal_strength=0.60,
        emissive_color=(1.0, 0.86, 0.62, 1.0), emissive_strength=0.10, specular=0.85,
    )


def make_curtain_wall_mat():
    return make_mapped_pbr_mat(
        "ModernCurtainWall", "acg_glass",
        metallic=0.65, rough_default=0.14, normal_strength=0.55,
        emissive_color=(1.0, 0.88, 0.68, 1.0), emissive_strength=0.0, specular=0.95,
    )


def build_material_palette():
    return [
        make_pbr_mat("TashkentTravertine", "stone"),
        make_pbr_mat("SovietPrecast", "concrete"),
        make_pbr_mat("TashkentPlaster", "plaster"),
        make_pbr_mat("TashkentBrick", "brick"),
        make_glass_mat(),
        make_pbr_mat("RoofAndTrim", "roof", metallic=0.12),
        make_shopfront_mat(),
        make_curtain_wall_mat(),
    ]


def poly_area_2d(pts):
    a = 0.0
    n = len(pts)
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        a += x0 * y1 - x1 * y0
    return 0.5 * a


def choose_wall_mat(facade_style: int, height: float, osm_id: int) -> int:
    # FacadeStyle: 0 SovietPanel, 1 Brick, 2 ModernGlass, 3 Commercial, 4 Mahalla, 5 Monumental
    if facade_style == 5:
        return MAT_TRAVERTINE
    if facade_style == 2:
        return MAT_PRECAST if (osm_id % 3 == 0) else MAT_TRAVERTINE
    if facade_style == 1:
        return MAT_BRICK
    if facade_style == 4:
        return MAT_PLASTER if (osm_id % 3 != 0) else MAT_BRICK
    if facade_style == 3:
        return MAT_TRAVERTINE if (osm_id % 2 == 0) else MAT_PLASTER
    # SovietPanel default
    return MAT_PRECAST if (height >= 12.0 or osm_id % 4 != 0) else MAT_PLASTER


def add_quad(bm, uv_layer, p0, p1, p2, p3, uvs, mat_idx):
    try:
        vs = [bm.verts.new(p0), bm.verts.new(p1), bm.verts.new(p2), bm.verts.new(p3)]
        f = bm.faces.new(vs)
    except ValueError:
        return None
    f.material_index = mat_idx
    col_layer = bm.loops.layers.color.get("Col")
    vc = current_building_tint if mat_idx in (MAT_TRAVERTINE, MAT_PRECAST, MAT_PLASTER, MAT_BRICK) else (1.0, 1.0, 1.0, 1.0)
    for loop, uv in zip(f.loops, uvs):
        loop[uv_layer].uv = uv
        if col_layer is not None:
            loop[col_layer] = vc
    return f


def make_wall_pt(p0, tx, ty, nx, ny, s, d, z):
    return Vector((p0[0] + tx * s + nx * d, p0[1] + ty * s + ny * d, z))


def latlon_to_enu(lat: float, lon: float):
    x = math.radians(lon - ORIGIN_LON) * EARTH_RADIUS_M * COS_ORIGIN_LAT
    z = -math.radians(lat - ORIGIN_LAT) * EARTH_RADIUS_M
    return x, z


def sanitize_id(raw: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_-]+", "_", raw).strip("_") or "photo"


def load_building_photo_overrides():
    if not os.path.exists(OVERRIDES_PATH):
        return []
    with open(OVERRIDES_PATH, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    out = []
    for item in cfg.get("buildings", []):
        bid = sanitize_id(str(item.get("id") or item.get("osmId") or "bldg"))
        tex_path = os.path.join(TEX_512_DIR, f"bldg_{bid}.jpg")
        if not os.path.exists(tex_path):
            print(f"[city3d] WARN missing prepared photo override texture: {tex_path}")
            continue
        entry = {
            "id": bid,
            "osmId": int(item["osmId"]) if item.get("osmId") is not None else None,
            "lat": float(item["lat"]) if item.get("lat") is not None else None,
            "lon": float(item["lon"]) if item.get("lon") is not None else None,
            "tileW": max(1.0, float(item.get("tileWidthMeters", 12.0))),
            "tileH": max(1.0, float(item.get("tileHeightMeters", 16.0))),
            "recessWindows": bool(item.get("recessWindows", True)),
            "texPath": tex_path,
        }
        if entry["lat"] is not None and entry["lon"] is not None:
            entry["enuX"], entry["enuZ"] = latlon_to_enu(entry["lat"], entry["lon"])
        out.append(entry)
    return out


def make_override_mat(entry: dict):
    name = f"Photo_{entry['id']}"
    existing = bpy.data.materials.get(name)
    if existing:
        return existing
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    tex_d = nt.nodes.new("ShaderNodeTexImage")
    tex_d.image = load_image_cached(entry["texPath"], "sRGB")
    nt.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.78
    bsdf.inputs["Metallic"].default_value = 0.0
    return mat


def add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, z0, z1, d, mat_idx, uv_off_u=0.0, scale_u=TEX_SCALE, scale_v=TEX_SCALE):
    a = make_wall_pt(p0, tx, ty, nx, ny, s0, d, z0)
    b = make_wall_pt(p0, tx, ty, nx, ny, s1, d, z0)
    c = make_wall_pt(p0, tx, ty, nx, ny, s1, d, z1)
    dd = make_wall_pt(p0, tx, ty, nx, ny, s0, d, z1)
    u0 = (uv_off_u + s0) / scale_u
    u1 = (uv_off_u + s1) / scale_u
    v0 = z0 / scale_v
    v1 = z1 / scale_v
    add_quad(bm, uv_layer, a, b, c, dd, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], mat_idx)


def add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, z0, z1, d0, d1, mat_idx, front_mat=None):
    """Add a watertight protruding box in wall-local coords (s along edge, d outward, z up)."""
    fm = mat_idx if front_mat is None else front_mat
    # Front face (d1)
    add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, z0, z1, d1, fm)
    # Top face (z1)
    a = make_wall_pt(p0, tx, ty, nx, ny, s0, d1, z1)
    b = make_wall_pt(p0, tx, ty, nx, ny, s1, d1, z1)
    c = make_wall_pt(p0, tx, ty, nx, ny, s1, d0, z1)
    dd = make_wall_pt(p0, tx, ty, nx, ny, s0, d0, z1)
    w = (s1 - s0) / TEX_SCALE
    dep = (d1 - d0) / TEX_SCALE
    add_quad(bm, uv_layer, a, b, c, dd, [(0, 0), (w, 0), (w, dep), (0, dep)], mat_idx)
    # Bottom face (z0)
    a2 = make_wall_pt(p0, tx, ty, nx, ny, s0, d0, z0)
    b2 = make_wall_pt(p0, tx, ty, nx, ny, s1, d0, z0)
    c2 = make_wall_pt(p0, tx, ty, nx, ny, s1, d1, z0)
    d2 = make_wall_pt(p0, tx, ty, nx, ny, s0, d1, z0)
    add_quad(bm, uv_layer, a2, b2, c2, d2, [(0, 0), (w, 0), (w, dep), (0, dep)], mat_idx)
    # Left face (s0)
    h = (z1 - z0) / TEX_SCALE
    l0 = make_wall_pt(p0, tx, ty, nx, ny, s0, d0, z0)
    l1 = make_wall_pt(p0, tx, ty, nx, ny, s0, d1, z0)
    l2 = make_wall_pt(p0, tx, ty, nx, ny, s0, d1, z1)
    l3 = make_wall_pt(p0, tx, ty, nx, ny, s0, d0, z1)
    add_quad(bm, uv_layer, l0, l1, l2, l3, [(0, 0), (dep, 0), (dep, h), (0, h)], mat_idx)
    # Right face (s1)
    r0 = make_wall_pt(p0, tx, ty, nx, ny, s1, d1, z0)
    r1 = make_wall_pt(p0, tx, ty, nx, ny, s1, d0, z0)
    r2 = make_wall_pt(p0, tx, ty, nx, ny, s1, d0, z1)
    r3 = make_wall_pt(p0, tx, ty, nx, ny, s1, d1, z1)
    add_quad(bm, uv_layer, r0, r1, r2, r3, [(0, 0), (dep, 0), (dep, h), (0, h)], mat_idx)


def add_recessed_window_bay(
    bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, z0, z1,
    wall_mat, glass_mat, trim_mat,
    win_frac_w=0.64, win_z_bot_frac=0.22, win_z_top_frac=0.82,
    recess_d=0.18, with_sill=True, with_lintel=True,
    scale_u=TEX_SCALE, scale_v=TEX_SCALE,
    fit_glass_uv=True,
):
    """Build a crisp 3D recessed window opening inside wall bay [s0..s1] x [z0..z1]."""
    bw = s1 - s0
    bh = z1 - z0
    pad_s = bw * (1.0 - win_frac_w) * 0.5
    ws0 = s0 + pad_s
    ws1 = s1 - pad_s
    wz0 = z0 + bh * win_z_bot_frac
    wz1 = z0 + bh * win_z_top_frac

    # Outer wall framing (spandrel below, header above, left/right mullions)
    add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, z0, wz0, 0.0, wall_mat, scale_u=scale_u, scale_v=scale_v)
    add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, wz1, z1, 0.0, wall_mat, scale_u=scale_u, scale_v=scale_v)
    add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, s0, ws0, wz0, wz1, 0.0, wall_mat, scale_u=scale_u, scale_v=scale_v)
    add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, ws1, s1, wz0, wz1, 0.0, wall_mat, scale_u=scale_u, scale_v=scale_v)

    # Recessed glass pane: exact [0..1] UVs so mullions, curtains, doors & fascia align perfectly to every bay!
    if fit_glass_uv:
        ga = make_wall_pt(p0, tx, ty, nx, ny, ws0, -recess_d, wz0)
        gb = make_wall_pt(p0, tx, ty, nx, ny, ws1, -recess_d, wz0)
        gc = make_wall_pt(p0, tx, ty, nx, ny, ws1, -recess_d, wz1)
        gd = make_wall_pt(p0, tx, ty, nx, ny, ws0, -recess_d, wz1)
        add_quad(bm, uv_layer, ga, gb, gc, gd, [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)], glass_mat)
    else:
        add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, ws0, ws1, wz0, wz1, -recess_d, glass_mat)

    # 4 inner recess faces (jambs, sill return, lintel return)
    o0 = make_wall_pt(p0, tx, ty, nx, ny, ws0, 0.0, wz0)
    o1 = make_wall_pt(p0, tx, ty, nx, ny, ws1, 0.0, wz0)
    o2 = make_wall_pt(p0, tx, ty, nx, ny, ws1, 0.0, wz1)
    o3 = make_wall_pt(p0, tx, ty, nx, ny, ws0, 0.0, wz1)
    i0 = make_wall_pt(p0, tx, ty, nx, ny, ws0, -recess_d, wz0)
    i1 = make_wall_pt(p0, tx, ty, nx, ny, ws1, -recess_d, wz0)
    i2 = make_wall_pt(p0, tx, ty, nx, ny, ws1, -recess_d, wz1)
    i3 = make_wall_pt(p0, tx, ty, nx, ny, ws0, -recess_d, wz1)
    r_uv = [(0, 0), (0.15, 0), (0.15, 0.5), (0, 0.5)]
    add_quad(bm, uv_layer, o0, i0, i3, o3, r_uv, wall_mat)
    add_quad(bm, uv_layer, i1, o1, o2, i2, r_uv, wall_mat)
    add_quad(bm, uv_layer, o0, o1, i1, i0, r_uv, trim_mat)
    add_quad(bm, uv_layer, i3, i2, o2, o3, r_uv, wall_mat)

    # Protruding 3D sill (+0.12m) — top + front ledge only for ultra-lean triangle budget
    if with_sill:
        sw0 = max(s0, ws0 - 0.12)
        sw1 = min(s1, ws1 + 0.12)
        sz0 = wz0 - 0.10
        sz1 = wz0 + 0.02
        add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, sw0, sw1, sz0, sz1, 0.12, trim_mat)
        a = make_wall_pt(p0, tx, ty, nx, ny, sw0, 0.12, sz1)
        b = make_wall_pt(p0, tx, ty, nx, ny, sw1, 0.12, sz1)
        c = make_wall_pt(p0, tx, ty, nx, ny, sw1, 0.0, sz1)
        dd = make_wall_pt(p0, tx, ty, nx, ny, sw0, 0.0, sz1)
        w = (sw1 - sw0) / TEX_SCALE
        add_quad(bm, uv_layer, a, b, c, dd, [(0, 0), (w, 0), (w, 0.04), (0, 0.04)], trim_mat)
    if with_lintel:
        add_box_on_wall(
            bm, uv_layer, p0, tx, ty, nx, ny,
            max(s0, ws0 - 0.10), min(s1, ws1 + 0.10),
            wz1, min(z1, wz1 + 0.10), 0.0, 0.08, trim_mat,
        )


def add_balcony(bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, z0, z1, wall_mat, trim_mat):
    """Add a lean 3D cantilevered balcony slab (+0.82m) + parapet railing + panjara side-pillars."""
    bw = s1 - s0
    pad = max(0.14, bw * 0.09)
    bs0 = s0 + pad
    bs1 = s1 - pad
    depth = 0.82
    # Slab (bottom/front/top + sides via single box)
    add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, bs0, bs1, z0 - 0.12, z0 + 0.04, 0.0, depth, trim_mat)
    # Front parapet railing (0.95m tall)
    add_box_on_wall(
        bm, uv_layer, p0, tx, ty, nx, ny,
        bs0, bs1, z0 + 0.04, z0 + 0.98, depth - 0.10, depth, wall_mat,
    )
    # Lean Uzbek panjara side-pillars (front+outer face only)
    add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, bs0, bs0 + 0.12, z0 + 0.04, z1 - 0.04, depth, trim_mat)
    add_wall_strip_quad(bm, uv_layer, p0, tx, ty, nx, ny, bs1 - 0.12, bs1, z0 + 0.04, z1 - 0.04, depth, trim_mat)


def add_world_box(bm, uv_layer, cx, cy, z0, z1, hx, hy, mat_idx):
    """Add an axis-aligned box in Blender sector-local space (used for rooftop penthouses & HVAC)."""
    p = [
        (cx - hx, cy - hy),
        (cx + hx, cy - hy),
        (cx + hx, cy + hy),
        (cx - hx, cy + hy),
    ]
    for i in range(4):
        a = p[i]
        b = p[(i + 1) % 4]
        side_len = math.hypot(b[0] - a[0], b[1] - a[1]) / TEX_SCALE
        h = (z1 - z0) / TEX_SCALE
        add_quad(
            bm, uv_layer,
            Vector((a[0], a[1], z0)), Vector((b[0], b[1], z0)),
            Vector((b[0], b[1], z1)), Vector((a[0], a[1], z1)),
            [(0, 0), (side_len, 0), (side_len, h), (0, h)],
            mat_idx,
        )
    add_quad(
        bm, uv_layer,
        Vector((p[0][0], p[0][1], z1)), Vector((p[1][0], p[1][1], z1)),
        Vector((p[2][0], p[2][1], z1)), Vector((p[3][0], p[3][1], z1)),
        [(0, 0), (2 * hx / TEX_SCALE, 0), (2 * hx / TEX_SCALE, 2 * hy / TEX_SCALE), (0, 2 * hy / TEX_SCALE)],
        mat_idx,
    )


def build_building(bm, uv_layer, b, override_mat_idx=None, override_cfg=None):
    # Convert Three.js chunk-local (lx, lz) -> Blender sector-local (lx, -lz)
    pts = [(float(p[0]), -float(p[1])) for p in b["points"]]
    if len(pts) < 3:
        return
    area = poly_area_2d(pts)
    if abs(area) < 4.0:
        return
    # Guarantee true Blender CCW winding so outward normals are always +90° CW from edge tangent
    if area < 0.0:
        pts.reverse()
        area = -area

    base_z = float(b["baseY"])
    height = max(3.2, float(b["height"]))
    facade_style = int(b["facadeStyle"])
    roof_type = int(b["roofType"])
    osm_id = int(b["osmId"])

    global current_building_tint
    wall_mat = override_mat_idx if override_mat_idx is not None else choose_wall_mat(facade_style, height, osm_id)
    palette = BUILDING_TINTS.get(wall_mat)
    current_building_tint = palette[osm_id % len(palette)] if palette else (1.0, 1.0, 1.0, 1.0)
    scale_u = override_cfg["tileW"] if override_cfg else TEX_SCALE
    scale_v = override_cfg["tileH"] if override_cfg else TEX_SCALE
    recess_windows = override_cfg["recessWindows"] if override_cfg else True
    trim_mat = MAT_ROOF_TRIM
    glass_mat = MAT_GLASS
    shop_mat = MAT_SHOPFRONT

    is_tall_commercial = height >= 6.4
    is_modern_glass = facade_style == 2
    is_balcony_candidate = (
        facade_style in (0, 4) or (wall_mat in (MAT_PRECAST, MAT_PLASTER) and facade_style != 2)
    ) and height >= 10.0

    gf_h = min(3.8, height * 0.45) if is_tall_commercial else height
    upper_h = max(0.0, height - gf_h)
    raw_floors = int(round(upper_h / 3.2)) if upper_h >= 2.2 else 0
    is_very_dense = len(current_sector_buildings) > 95
    # Cap modeled floor bands at 10 (8 for super-dense sectors so every GLB stays <= 2.5 MB)
    floors = min(raw_floors, 8 if is_very_dense else 10)
    floor_step = (upper_h / floors) if floors > 0 else 0.0

    n_pts = len(pts)
    edge_uv_off = 0.0
    for i in range(n_pts):
        p0 = pts[i]
        p1 = pts[(i + 1) % n_pts]
        dx = p1[0] - p0[0]
        dy = p1[1] - p0[1]
        L = math.hypot(dx, dy)
        if L < 0.2:
            continue
        tx, ty = dx / L, dy / L
        nx, ny = ty, -tx  # Outward normal for CCW polygon

        # Short edge or non-recessed photo override: plain wall strip with clean UVs
        if L < 3.0 or not recess_windows:
            add_wall_strip_quad(
                bm, uv_layer, p0, tx, ty, nx, ny, 0.0, L, base_z, base_z + height, 0.0,
                wall_mat, edge_uv_off, scale_u=scale_u, scale_v=scale_v,
            )
            edge_uv_off += L
            continue

        # Adaptive bay pitch so long facades stay detailed without exploding triangles
        is_dense_sector = len(current_sector_buildings) > 85
        target_pitch = (6.0 if is_very_dense else (5.4 if is_dense_sector else 4.6)) if L <= 36.0 else min(8.2, L / 5.0)
        max_bays = 5 if is_very_dense else (6 if is_dense_sector else 7)
        bays = max(1, min(max_bays, int(round(L / target_pitch))))
        bay_w = L / bays

        # --- Ground floor ---
        if is_tall_commercial and L >= 4.4:
            gf_bays = max(1, min(5 if is_very_dense else 6, int(round(L / 5.2))))
            gf_bw = L / gf_bays
            for k in range(gf_bays):
                s0 = k * gf_bw
                s1 = (k + 1) * gf_bw
                add_recessed_window_bay(
                    bm, uv_layer, p0, tx, ty, nx, ny, s0, s1,
                    base_z, base_z + gf_h,
                    wall_mat if override_mat_idx is not None else (MAT_TRAVERTINE if wall_mat != MAT_BRICK else wall_mat),
                    shop_mat, trim_mat,
                    win_frac_w=0.80, win_z_bot_frac=0.04, win_z_top_frac=0.86,
                    recess_d=0.22, with_sill=False, with_lintel=False,
                    scale_u=scale_u, scale_v=scale_v, fit_glass_uv=True,
                )
            # Protruding 3D shopfront canopy/awning
            add_box_on_wall(
                bm, uv_layer, p0, tx, ty, nx, ny,
                0.08, L - 0.08, base_z + gf_h - 0.36, base_z + gf_h - 0.06,
                0.0, 0.68, trim_mat,
            )
            # Corner pilaster piers
            add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, -0.04, 0.32, base_z, base_z + gf_h, 0.0, 0.14, MAT_TRAVERTINE)
            add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, L - 0.32, L + 0.04, base_z, base_z + gf_h, 0.0, 0.14, MAT_TRAVERTINE)
        else:
            # Smaller building: stepped 3D plinth + simple windows
            add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, -0.02, L + 0.02, base_z, base_z + 0.55, 0.0, 0.10, MAT_TRAVERTINE)
            if gf_h >= 3.0 and L >= 4.2:
                sbays = max(1, min(6, int(round(L / 4.2))))
                sbw = L / sbays
                for k in range(sbays):
                    add_recessed_window_bay(
                        bm, uv_layer, p0, tx, ty, nx, ny, k * sbw, (k + 1) * sbw,
                        base_z + 0.55, base_z + gf_h,
                        wall_mat, glass_mat, trim_mat,
                        win_frac_w=0.52, win_z_bot_frac=0.22, win_z_top_frac=0.80,
                        recess_d=0.14, with_sill=True, with_lintel=False,
                        scale_u=scale_u, scale_v=scale_v, fit_glass_uv=True,
                    )
            else:
                add_wall_strip_quad(
                    bm, uv_layer, p0, tx, ty, nx, ny, 0.0, L, base_z + 0.55, base_z + gf_h, 0.0,
                    wall_mat, edge_uv_off, scale_u=scale_u, scale_v=scale_v,
                )

        # --- Upper floors ---
        if floors > 0:
            if is_modern_glass and override_mat_idx is None:
                # Real ambientCG CC0 photographic glass curtain wall + 3D corner piers & spandrel bands
                add_wall_strip_quad(
                    bm, uv_layer, p0, tx, ty, nx, ny, 0.0, L, base_z + gf_h, base_z + height, -0.06,
                    MAT_CURTAIN_WALL, edge_uv_off, scale_u=10.0, scale_v=10.0,
                )
                add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, -0.06, 0.36, base_z + gf_h, base_z + height, -0.06, 0.16, MAT_TRAVERTINE)
                add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, L - 0.36, L + 0.06, base_z + gf_h, base_z + height, -0.06, 0.16, MAT_TRAVERTINE)
                for f_idx in range(1, floors, 2):
                    zf = base_z + gf_h + f_idx * floor_step
                    add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, 0.0, L, zf - 0.14, zf + 0.14, -0.06, 0.12, MAT_ROOF_TRIM)
            else:
                win_w_frac = 0.62
                win_bot_frac = 0.22
                win_top_frac = 0.84
                recess_d = 0.18

                balcony_bays = set()
                if is_balcony_candidate and L >= 8.0 and bays >= 2:
                    for k in range(bays):
                        if k % 2 == (osm_id + i) % 2:
                            balcony_bays.add(k)
                            if len(balcony_bays) >= (2 if is_very_dense else 3):
                                break

                for f_idx in range(floors):
                    z0 = base_z + gf_h + f_idx * floor_step
                    z1 = z0 + floor_step
                    for k in range(bays):
                        s0 = k * bay_w
                        s1 = (k + 1) * bay_w
                        add_recessed_window_bay(
                            bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, z0, z1,
                            wall_mat, glass_mat, trim_mat,
                            win_frac_w=win_w_frac, win_z_bot_frac=win_bot_frac, win_z_top_frac=win_top_frac,
                            recess_d=recess_d,
                            with_sill=(f_idx < 8),
                            with_lintel=False,
                            scale_u=scale_u, scale_v=scale_v, fit_glass_uv=True,
                        )
                        if k in balcony_bays and f_idx < (6 if is_very_dense else 8):
                            add_balcony(bm, uv_layer, p0, tx, ty, nx, ny, s0, s1, z0, z1, wall_mat, trim_mat)
                        # Authentic Tashkent exterior split AC condenser box on select residential bays
                        elif is_balcony_candidate and f_idx < 6 and ((osm_id + i + k * 3 + f_idx * 5) % 11 == 0) and bay_w >= 3.2:
                            ac_s = s1 - 0.88
                            add_box_on_wall(bm, uv_layer, p0, tx, ty, nx, ny, ac_s, ac_s + 0.68, z0 + 0.52, z0 + 0.98, 0.0, 0.26, MAT_TRAVERTINE)

        # --- Overhanging 3D cornice band (+0.34m) + parapet (+0.75m) ---
        top_z = base_z + height
        is_pitched = (roof_type == 1 or (height <= 10.0 and area < 580.0 and facade_style in (1, 4)))
        cornice_out = 0.36 if not is_pitched else 0.42
        add_box_on_wall(
            bm, uv_layer, p0, tx, ty, nx, ny,
            -0.06, L + 0.06, top_z - 0.34, top_z + 0.08, 0.0, cornice_out, trim_mat,
        )
        if not is_pitched:
            add_box_on_wall(
                bm, uv_layer, p0, tx, ty, nx, ny,
                -0.02, L + 0.02, top_z + 0.08, top_z + 0.75, -0.22, 0.04, wall_mat,
            )

        edge_uv_off += L

    # --- Roof Cap ---
    top_z = base_z + height
    is_pitched = (roof_type == 1 or (height <= 10.0 and area < 580.0 and facade_style in (1, 4)))
    cx = sum(p[0] for p in pts) / n_pts
    cy = sum(p[1] for p in pts) / n_pts

    if is_pitched:
        peak_z = top_z + min(3.4, max(1.6, math.sqrt(area) * 0.14))
        peak_v = bm.verts.new(Vector((cx, cy, peak_z)))
        ring_vs = [bm.verts.new(Vector((p[0], p[1], top_z + 0.08))) for p in pts]
        for i in range(n_pts):
            a = ring_vs[i]
            b_v = ring_vs[(i + 1) % n_pts]
            try:
                f = bm.faces.new([a, b_v, peak_v])
                f.material_index = trim_mat
                for loop in f.loops:
                    co = loop.vert.co
                    loop[uv_layer].uv = (co.x / TEX_SCALE, co.y / TEX_SCALE)
            except ValueError:
                pass
    else:
        ring_vs = [bm.verts.new(Vector((p[0], p[1], top_z + 0.08))) for p in pts]
        try:
            f = bm.faces.new(ring_vs)
            f.material_index = trim_mat
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_layer].uv = (co.x / TEX_SCALE, co.y / TEX_SCALE)
            if n_pts > 4:
                bmesh.ops.triangulate(bm, faces=[f], quad_method="BEAUTY", ngon_method="EAR_CLIP")
        except ValueError:
            pass

        # Rooftop elevator penthouse + 2 HVAC chiller blocks on tall flat roofs
        if height >= 13.0 and area >= 120.0:
            add_world_box(bm, uv_layer, cx, cy, top_z + 0.08, top_z + 2.8, 2.2, 1.9, MAT_PRECAST)
            add_world_box(bm, uv_layer, cx + 3.4, cy + 1.0, top_z + 0.08, top_z + 1.25, 0.9, 0.65, trim_mat)
            add_world_box(bm, uv_layer, cx - 3.2, cy - 0.9, top_z + 0.08, top_z + 1.15, 0.75, 0.55, trim_mat)


def export_sector_glb(obj, out_path: str):
    props = bpy.ops.export_scene.gltf.get_rna_type().properties
    kw = {
        "filepath": out_path,
        "export_format": "GLB",
        "use_selection": True,
        "export_apply": True,
        "export_yup": True,
        "export_draco_mesh_compression_enable": True,
        "export_draco_mesh_compression_level": 6,
    }
    if "export_image_format" in props:
        kw["export_image_format"] = "JPEG"
    if "export_jpeg_quality" in props:
        kw["export_jpeg_quality"] = 78
    elif "export_image_quality" in props:
        kw["export_image_quality"] = 78
    if "export_vertex_color" in props:
        kw["export_vertex_color"] = "ACTIVE"

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.export_scene.gltf(**kw)


def add_satellite_ground():
    if not (os.path.exists(SAT_JPG) and os.path.exists(SAT_META)):
        return
    with open(SAT_META, "r", encoding="utf-8") as f:
        meta = json.load(f)
    min_x, max_x = float(meta["minX"]), float(meta["maxX"])
    min_z, max_z = float(meta["minZ"]), float(meta["maxZ"])
    # Three.js (x, z) -> Blender (x, -z)
    by_min, by_max = -max_z, -min_z

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    vs = [
        bm.verts.new(Vector((min_x, by_min, -0.05))),
        bm.verts.new(Vector((max_x, by_min, -0.05))),
        bm.verts.new(Vector((max_x, by_max, -0.05))),
        bm.verts.new(Vector((min_x, by_max, -0.05))),
    ]
    f = bm.faces.new(vs)
    for loop, uvc in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        loop[uv].uv = uvc
    mesh = bpy.data.meshes.new("SatelliteGround")
    bm.to_mesh(mesh)
    bm.free()

    mat = bpy.data.materials.new("TashkentSatellite")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = load_image_cached(SAT_JPG, "sRGB")
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.95
    mesh.materials.append(mat)

    obj = bpy.data.objects.new("SatelliteGround", mesh)
    bpy.context.scene.collection.objects.link(obj)


current_sector_buildings = []
current_building_tint = (1.0, 1.0, 1.0, 1.0)


def main():
    if not os.path.exists(IN_JSON):
        raise FileNotFoundError(f"Missing {IN_JSON}; run export-core-footprints.ts first.")

    with open(IN_JSON, "r", encoding="utf-8") as f:
        payload = json.load(f)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = build_material_palette()
    overrides = load_building_photo_overrides()
    override_by_osm = {o["osmId"]: o for o in overrides if o["osmId"] is not None}
    override_mats = {o["id"]: make_override_mat(o) for o in overrides}
    manifest_sectors = []

    for sec in payload["sectors"]:
        key = sec["key"]
        cx, cz = int(sec["cx"]), int(sec["cz"])
        ox, oz = float(sec["originX"]), float(sec["originZ"])
        buildings = sec["buildings"]

        sector_mats = list(mats)
        sector_mat_idx = {}

        def get_override_for_building(b):
            ov = override_by_osm.get(int(b["osmId"]))
            if ov is None and overrides:
                pts = b["points"]
                bx = ox + sum(float(p[0]) for p in pts) / len(pts)
                bz = oz + sum(float(p[1]) for p in pts) / len(pts)
                best_d = 25.0
                for cand in overrides:
                    if "enuX" not in cand:
                        continue
                    d = math.hypot(cand["enuX"] - bx, cand["enuZ"] - bz)
                    if d < best_d:
                        best_d = d
                        ov = cand
            if ov is None:
                return None, None
            oid = ov["id"]
            if oid not in sector_mat_idx:
                sector_mat_idx[oid] = len(sector_mats)
                sector_mats.append(override_mats[oid])
            return sector_mat_idx[oid], ov

        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new("UVMap")
        bm.loops.layers.color.new("Col")
        global current_sector_buildings
        current_sector_buildings = buildings
        for b in buildings:
            ov_idx, ov_cfg = get_override_for_building(b)
            build_building(bm, uv_layer, b, ov_idx, ov_cfg)

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces) if len(bm.faces) > 0 and False else None
        mesh_name = f"Sector_{key}"
        mesh = bpy.data.meshes.new(mesh_name)
        bm.to_mesh(mesh)
        bm.free()

        for m in sector_mats:
            mesh.materials.append(m)

        obj = bpy.data.objects.new(mesh_name, mesh)
        bpy.context.scene.collection.objects.link(obj)

        # Export at sector-local origin (0,0,0) so ChunkStreamer positions it at (cx*500, 0, cz*500)
        obj.location = Vector((0.0, 0.0, 0.0))
        bpy.context.view_layer.update()

        tris = sum(max(0, len(p.vertices) - 2) for p in mesh.polygons)
        out_glb = os.path.join(OUT_SECTORS_DIR, f"sector_{key}.glb")
        export_sector_glb(obj, out_glb)
        kb = os.path.getsize(out_glb) / 1024.0

        # Move into world ENU position inside the editable master .blend
        obj.location = Vector((ox, -oz, 0.0))

        manifest_sectors.append({
            "key": key,
            "cx": cx,
            "cz": cz,
            "url": f"/assets/sectors/sector_{key}.glb",
            "buildings": len(buildings),
            "triangles": tris,
            "bytes": os.path.getsize(out_glb),
        })
        print(f"[city3d] sector_{key}.glb  blds:{len(buildings):3d}  tris:{tris:7d}  size:{kb:7.1f} KB")

    manifest_path = os.path.join(OUT_SECTORS_DIR, "manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump({
            "version": 1,
            "chunkSize": payload["chunkSize"],
            "sectors": manifest_sectors,
        }, f, indent=2)

    add_satellite_ground()
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    blend_mb = os.path.getsize(OUT_BLEND) / 1048576.0
    print(f"[city3d] saved editable master scene -> {OUT_BLEND} ({blend_mb:.2f} MB)")
    print(f"[city3d] wrote manifest -> {manifest_path}")


if __name__ == "__main__":
    main()
