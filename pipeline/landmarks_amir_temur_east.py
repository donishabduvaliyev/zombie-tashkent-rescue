"""
Headless Blender 5.3.0 generator for the 3 eastern Amir Temur Square hero landmarks:
  1. hotel_uzbekistan.glb  (~40m E-W x 90m N-S x 71.5m tall, open book facing West -X)
  2. temurids_museum.glb   (~73m diameter, grand entrance facing South -Y)
  3. forum_palace.glb      (~136m x 126m x 40m, plinth 136x126m, dome + stork spire ~41m)

Run:
  /opt/homebrew/bin/blender --background --python pipeline/landmarks_amir_temur_east.py
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TEX_512 = os.path.join(ROOT, "pipeline", "cache", "tex_512")
TEX_WIKI = os.path.join(ROOT, "pipeline", "cache", "wikimedia", "textures")
OUT_DIR = os.path.join(ROOT, "public", "assets", "landmarks")
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Scene & PBR Material Helpers (STRICT: no Mix/Math into Base Color!)
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _load_tex_path(filename):
    for d in (TEX_WIKI, TEX_512):
        p = os.path.join(d, filename)
        if os.path.exists(p):
            return p
    return None


def make_mat(name, color=(0.90, 0.88, 0.84, 1.0), roughness=0.70, metallic=0.0,
             tex_diff=None, tex_nor=None, tex_rough=None, nor_strength=0.65,
             emission=None, emission_strength=0.0, uv_scale=(1.0, 1.0)):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    mapping = None
    if tex_diff or tex_nor or tex_rough:
        tex_coord = nt.nodes.new("ShaderNodeTexCoord")
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
        nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    # Direct ShaderNodeTexImage -> Base Color (zero Mix/Math nodes!)
    if tex_diff:
        p = _load_tex_path(tex_diff)
        if p:
            img = bpy.data.images.load(p, check_existing=True)
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
            nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])

    if tex_rough:
        p = _load_tex_path(tex_rough)
        if p:
            img = bpy.data.images.load(p, check_existing=True)
            img.colorspace_settings.name = "Non-Color"
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
            nt.links.new(node.outputs["Color"], bsdf.inputs["Roughness"])

    if tex_nor:
        p = _load_tex_path(tex_nor)
        if p:
            img = bpy.data.images.load(p, check_existing=True)
            img.colorspace_settings.name = "Non-Color"
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = nor_strength
            nt.links.new(node.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


# ---------------------------------------------------------------------------
# Geometry & UV Helpers
# ---------------------------------------------------------------------------
def ensure_uv_layer(bm):
    uv = bm.loops.layers.uv.get("UVMap")
    if uv is None:
        uv = bm.loops.layers.uv.new("UVMap")
    return uv


def apply_box_uv(bm, scale=0.12):
    uv = ensure_uv_layer(bm)
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv].uv = (co.x * scale, co.y * scale)
            elif ax >= ay:
                loop[uv].uv = (co.y * scale, co.z * scale)
            else:
                loop[uv].uv = (co.x * scale, co.z * scale)


def assign_quad_uv(face, uv_layer, u0=0.0, v0=0.0, u1=1.0, v1=1.0):
    coords = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
    for i, loop in enumerate(face.loops):
        loop[uv_layer].uv = coords[i % 4]


def finish_bm(bm, name, mat, smooth=False, box_uv_scale=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if box_uv_scale is not None:
        apply_box_uv(bm, box_uv_scale)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def add_box(bm, cx, cy, cz, sx, sy, sz, rot_z=0.0, rot_y=0.0, rot_x=0.0):
    rot = Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Rotation(rot_y, 4, 'Y') @ Matrix.Rotation(rot_x, 4, 'X')
    m = Matrix.Translation((cx, cy, cz)) @ rot @ Matrix.Diagonal((sx, sy, sz, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    return res["verts"]


def add_bar_between(bm, p0, p1, w, d, cap=False):
    """Creates a slim oriented rectangular bar between p0 and p1 (no unnecessary caps by default)."""
    v = p1 - p0
    length = v.length
    if length < 1e-4:
        return
    z_axis = v.normalized()
    up = Vector((0, 0, 1))
    if abs(z_axis.dot(up)) > 0.95:
        up = Vector((1, 0, 0))
    x_axis = up.cross(z_axis).normalized()
    y_axis = z_axis.cross(x_axis).normalized()
    hx, hy = w * 0.5, d * 0.5
    corners = [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
    v0 = [bm.verts.new(p0 + x_axis * ox + y_axis * oy) for ox, oy in corners]
    v1 = [bm.verts.new(p1 + x_axis * ox + y_axis * oy) for ox, oy in corners]
    for i in range(4):
        ni = (i + 1) % 4
        bm.faces.new((v0[i], v0[ni], v1[ni], v1[i]))
    if cap:
        bm.faces.new(v0[::-1])
        bm.faces.new(v1)


def add_cyl(bm, cx, cy, cz, r1, r2, h, segs=24, cap=True, rot_z=0.0, rot_y=0.0, rot_x=0.0):
    rot = Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Rotation(rot_y, 4, 'Y') @ Matrix.Rotation(rot_x, 4, 'X')
    m = Matrix.Translation((cx, cy, cz)) @ rot
    bmesh.ops.create_cone(
        bm, cap_ends=cap, cap_tris=False, segments=segs,
        radius1=r1, radius2=r2, depth=h, matrix=m
    )


def add_cyl_uv_band(bm, uv_layer, r_bot, r_top, z0, z1, segs=48, u_tiles=6.0, v_tiles=1.0,
                    cap_bot=False, cap_top=False, cx=0.0, cy=0.0):
    """Cylinder/frustum with clean seamless cylindrical UVs."""
    ring_bot = []
    ring_top = []
    for i in range(segs + 1):
        th = (i / segs) * math.pi * 2.0
        ca, sa = math.cos(th), math.sin(th)
        ring_bot.append(bm.verts.new((cx + ca * r_bot, cy + sa * r_bot, z0)))
        ring_top.append(bm.verts.new((cx + ca * r_top, cy + sa * r_top, z1)))
    for i in range(segs):
        u0 = (i / segs) * u_tiles
        u1 = ((i + 1) / segs) * u_tiles
        f = bm.faces.new((ring_bot[i], ring_bot[i + 1], ring_top[i + 1], ring_top[i]))
        assign_quad_uv(f, uv_layer, u0, 0.0, u1, v_tiles)
    if cap_top:
        c = bm.verts.new((cx, cy, z1))
        for i in range(segs):
            f = bm.faces.new((ring_top[i], ring_top[i + 1], c))
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.5)
    if cap_bot:
        c = bm.verts.new((cx, cy, z0))
        for i in range(segs):
            f = bm.faces.new((ring_bot[i + 1], ring_bot[i], c))
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.5)


def add_fluted_column(bm_shaft, bm_trim, cx, cy, z_base, height, r_bot, r_top,
                      flutes=12, segs=24, base_h=1.2, cap_h=1.35, rot_z=0.0,
                      add_pedestal=True):
    """Architectural fluted column with stepped plinth, torus, entasis shaft, flared capital & abacus."""
    if add_pedestal:
        plinth_w = r_bot * 2.75
        add_box(bm_trim, cx, cy, z_base + base_h * 0.30, plinth_w, plinth_w, base_h * 0.60, rot_z=rot_z)
        add_box(bm_trim, cx, cy, z_base + base_h * 0.72, plinth_w * 0.86, plinth_w * 0.86, base_h * 0.24, rot_z=rot_z)
        add_cyl(bm_trim, cx, cy, z_base + base_h * 0.92, r_bot * 1.24, r_bot * 1.12, base_h * 0.20, segs=16)

    shaft_z0 = z_base + base_h
    shaft_z1 = z_base + height - cap_h
    shaft_rings = 3
    verts = []
    for ri in range(shaft_rings + 1):
        t = ri / shaft_rings
        z = shaft_z0 + (shaft_z1 - shaft_z0) * t
        # Subtle classical entasis curve
        entasis = 1.0 + 0.035 * math.sin(t * math.pi)
        r_base = (r_bot * (1.0 - t) + r_top * t) * entasis
        ring = []
        for si in range(segs):
            th = (si / segs) * math.pi * 2.0 + rot_z
            flute_mod = 1.0 - 0.055 * (0.5 - 0.5 * math.cos(flutes * th))
            rr = r_base * flute_mod
            ring.append(bm_shaft.verts.new((cx + math.cos(th) * rr, cy + math.sin(th) * rr, z)))
        verts.append(ring)
    for ri in range(shaft_rings):
        for si in range(segs):
            sn = (si + 1) % segs
            bm_shaft.faces.new((verts[ri][si], verts[ri][sn], verts[ri + 1][sn], verts[ri + 1][si]))

    # Necking ring, flared bell capital & square abacus
    add_cyl(bm_trim, cx, cy, shaft_z1 + cap_h * 0.12, r_top * 1.14, r_top * 1.08, cap_h * 0.18, segs=16)
    add_cyl(bm_trim, cx, cy, shaft_z1 + cap_h * 0.48, r_top * 1.04, r_top * 1.48, cap_h * 0.56, segs=16)
    ab_w = r_top * 2.85
    add_box(bm_trim, cx, cy, shaft_z1 + cap_h * 0.88, ab_w, ab_w, cap_h * 0.28, rot_z=rot_z)


def add_rect_uv_face(bm, uv_layer, p0, p1, p2, p3, u0=0.0, v0=0.0, u1=1.0, v1=1.0):
    v = [bm.verts.new(p) for p in (p0, p1, p2, p3)]
    f = bm.faces.new(v)
    assign_quad_uv(f, uv_layer, u0, v0, u1, v1)
    return f


def add_sphere(bm, cx, cy, cz, rx, ry, rz, u_segs=16, v_segs=10):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Diagonal((rx, ry, rz, 1.0))
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=1.0, matrix=m)


def ground_scene_to_zero():
    min_z = float("inf")
    deps = bpy.context.evaluated_depsgraph_get()
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        for corner in obj.bound_box:
            wz = (mw @ Vector(corner)).z
            if wz < min_z:
                min_z = wz
    if math.isfinite(min_z) and abs(min_z) > 1e-4:
        for obj in bpy.context.scene.objects:
            if obj.type == "MESH":
                obj.location.z -= min_z


def export_glb(filename):
    ground_scene_to_zero()
    bpy.ops.object.select_all(action='SELECT')
    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
        export_jpeg_quality=80,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    sz_kb = os.path.getsize(out_path) / 1024.0
    print(f"[landmarks_east] exported {filename} ({sz_kb:.1f} KB)")


# ---------------------------------------------------------------------------
# 1. Hotel Uzbekistan (~40m E-W x 90m N-S x 71.5m tall, open book facing -X)
# ---------------------------------------------------------------------------
def _hotel_curve(t):
    """Parametric curved open-book spine for t in [-1, 1] -> (x, y, normal_west, tangent)."""
    half_len = 42.6
    y = t * half_len
    # Graceful open book curving forward toward West (-X) as |t| increases
    x = 6.2 - 11.0 * (abs(t) ** 1.48)
    # Numerical tangent
    eps = 0.005
    t0 = max(-1.0, t - eps)
    t1 = min(1.0, t + eps)
    y0, y1 = t0 * half_len, t1 * half_len
    x0 = 6.2 - 11.0 * (abs(t0) ** 1.48)
    x1 = 6.2 - 11.0 * (abs(t1) ** 1.48)
    tang = Vector((x1 - x0, y1 - y0, 0.0)).normalized()
    # West-facing outward normal (tang points roughly +Y, so (-tang.y, tang.x) points -X!)
    n_west = Vector((-tang.y, tang.x, 0.0)).normalized()
    return x, y, n_west, tang


def _add_block_letter(bm, ch, cy_center, z_bottom, x_front, height, width, depth):
    """Minimal crisp 3D block strokes for the rooftop 'UZBEKISTAN' sign facing West (-X)."""
    t = height * 0.17  # stroke thickness
    cx = x_front + depth * 0.5
    segs = {
        'U': [(0, 0, 0, 1), (1, 0, 1, 1), (0, 0, 1, 0)],
        'Z': [(0, 1, 1, 1), (1, 1, 0, 0), (0, 0, 1, 0)],
        'B': [(0, 0, 0, 1), (0, 1, 0.85, 1), (0, 0.52, 0.85, 0.52), (0, 0, 0.85, 0),
              (0.85, 0.52, 0.92, 0.96), (0.85, 0, 0.95, 0.52)],
        'E': [(0, 0, 0, 1), (0, 1, 1, 1), (0, 0.5, 0.82, 0.5), (0, 0, 1, 0)],
        'K': [(0, 0, 0, 1), (0, 0.48, 0.95, 1), (0.15, 0.55, 1, 0)],
        'I': [(0.5, 0, 0.5, 1), (0.12, 1, 0.88, 1), (0.12, 0, 0.88, 0)],
        'S': [(1, 0.92, 0.12, 0.95), (0.12, 0.95, 0.08, 0.52), (0.08, 0.52, 0.92, 0.48),
              (0.92, 0.48, 0.92, 0.06), (0.92, 0.06, 0.08, 0.05)],
        'T': [(0, 1, 1, 1), (0.5, 0, 0.5, 1)],
        'A': [(0, 0, 0.5, 1), (1, 0, 0.5, 1), (0.2, 0.36, 0.8, 0.36)],
        'N': [(0, 0, 0, 1), (1, 0, 1, 1), (0, 1, 1, 0)],
    }.get(ch, [])
    for u0, v0, u1, v1 in segs:
        # Facing West (-X), left-to-right for viewer looking East is -Y to +Y (wait: looking +X, left is +Y, right is -Y!)
        p0 = Vector((cx, cy_center + (0.5 - u0) * width, z_bottom + v0 * height))
        p1 = Vector((cx, cy_center + (0.5 - u1) * width, z_bottom + v1 * height))
        add_bar_between(bm, p0, p1, depth, t, cap=True)


def build_hotel_uzbekistan():
    clear_scene()
    mat_concrete = make_mat(
        "Hotel_Concrete", color=(0.82, 0.78, 0.72, 1.0), roughness=0.70,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", tex_rough="stone_rough.jpg",
        nor_strength=0.45, uv_scale=(1.0, 1.0),
    )
    mat_fins = make_mat(
        "Hotel_PrecastFins", color=(0.79, 0.75, 0.69, 1.0), roughness=0.66,
    )
    mat_panjara = make_mat(
        "Hotel_Panjara", color=(0.82, 0.77, 0.70, 1.0), roughness=0.68,
        tex_diff="panjara_lattice_diff.jpg", tex_nor="panjara_lattice_nor.jpg",
        nor_strength=1.15, uv_scale=(1.0, 1.0),
    )
    mat_glass = make_mat(
        "Hotel_Glass", color=(0.11, 0.16, 0.22, 1.0), roughness=0.14, metallic=0.68,
        tex_diff="acg_glass_diff.jpg", tex_nor="acg_glass_nor.jpg", tex_rough="acg_glass_rough.jpg",
        nor_strength=0.35, uv_scale=(1.0, 1.0),
    )
    mat_granite = make_mat(
        "Hotel_GraniteBase", color=(0.40, 0.39, 0.38, 1.0), roughness=0.68,
        tex_diff="concrete_diff.jpg", tex_nor="concrete_nor.jpg", tex_rough="concrete_rough.jpg",
        nor_strength=0.55, uv_scale=(1.0, 1.0),
    )
    mat_metal = make_mat(
        "Hotel_DarkMetal", color=(0.13, 0.14, 0.16, 1.0), roughness=0.38, metallic=0.82,
    )
    mat_gold = make_mat(
        "Hotel_SignGold", color=(0.94, 0.78, 0.36, 1.0), roughness=0.25, metallic=0.88,
        emission=(0.95, 0.76, 0.32, 1.0), emission_strength=0.45,
    )

    bm_conc = bmesh.new()
    bm_fins = bmesh.new()
    bm_panj = bmesh.new()
    uv_panj = ensure_uv_layer(bm_panj)
    bm_gls = bmesh.new()
    uv_gls = ensure_uv_layer(bm_gls)
    bm_gran = bmesh.new()
    bm_mtl = bmesh.new()
    bm_gold = bmesh.new()

    n_bays = 28
    n_floors = 16
    z_pod = 7.0
    floor_h = 3.65
    z_top = z_pod + n_floors * floor_h  # 65.4m
    half_depth = 7.0  # total structural wing thickness ~14m

    stations = [_hotel_curve(-1.0 + 2.0 * i / n_bays) for i in range(n_bays + 1)]

    # --- Ground Podium & Granite Plinth ---
    add_box(bm_gran, 1.0, 0.0, 0.55, 32.5, 89.0, 1.1)
    add_box(bm_gran, -14.8, 0.0, 0.30, 8.2, 34.0, 0.60)
    # Grand West entrance steps
    for s in range(5):
        add_box(bm_gran, -16.8 - s * 0.78, 0.0, 0.92 - s * 0.18, 1.1, 26.0, 0.30)
    # Flanking planter curbs on podium
    for sy in (-16.0, 16.0):
        add_box(bm_gran, -13.5, sy, 1.35, 6.2, 3.8, 0.95)

    # Curved ground podium volume + dark glazed lobby ribbon + structural lobby piers
    for i in range(n_bays):
        x0, y0, nw0, _ = stations[i]
        x1, y1, nw1, _ = stations[i + 1]
        p0_f = Vector((x0, y0, 0.0)) + nw0 * (half_depth + 2.8)
        p1_f = Vector((x1, y1, 0.0)) + nw1 * (half_depth + 2.8)
        p0_b = Vector((x0, y0, 0.0)) - nw0 * (half_depth + 2.6)
        p1_b = Vector((x1, y1, 0.0)) - nw1 * (half_depth + 2.6)
        # Solid podium fascia slab at z = 6.2..7.0
        for za, zb, push in ((z_pod - 1.15, z_pod + 0.15, 0.75),):
            pf0 = p0_f + nw0 * push
            pf1 = p1_f + nw1 * push
            pb0 = p0_b - nw0 * 0.4
            pb1 = p1_b - nw1 * 0.4
            f_front = [Vector((pf0.x, pf0.y, za)), Vector((pf1.x, pf1.y, za)),
                       Vector((pf1.x, pf1.y, zb)), Vector((pf0.x, pf0.y, zb))]
            f_back = [Vector((pb1.x, pb1.y, za)), Vector((pb0.x, pb0.y, za)),
                      Vector((pb0.x, pb0.y, zb)), Vector((pb1.x, pb1.y, zb))]
            bm_conc.faces.new([bm_conc.verts.new(p) for p in f_front])
            bm_conc.faces.new([bm_conc.verts.new(p) for p in f_back])
            bm_conc.faces.new([bm_conc.verts.new(p) for p in (f_front[3], f_front[2], f_back[3], f_back[2])])
            bm_conc.faces.new([bm_conc.verts.new(p) for p in (f_back[0], f_back[1], f_front[1], f_front[0])])
        # Dark recessed lobby glazing
        add_rect_uv_face(
            bm_gls, uv_gls,
            (p0_f.x, p0_f.y, 1.05), (p1_f.x, p1_f.y, 1.05),
            (p1_f.x, p1_f.y, z_pod - 1.10), (p0_f.x, p0_f.y, z_pod - 1.10),
            0.0, 0.0, 1.0, 0.9,
        )
        add_rect_uv_face(
            bm_gls, uv_gls,
            (p1_b.x, p1_b.y, 1.05), (p0_b.x, p0_b.y, 1.05),
            (p0_b.x, p0_b.y, z_pod - 1.10), (p1_b.x, p1_b.y, z_pod - 1.10),
            0.0, 0.0, 1.0, 0.9,
        )
        # Rhythmic podium colonnade piers
        if i % 2 == 0:
            pc = p0_f + nw0 * 0.45
            add_box(bm_fins, pc.x, pc.y, 3.6, 0.72, 0.72, 5.2, rot_z=math.atan2(nw0.y, nw0.x))
            pcr = p0_b - nw0 * 0.35
            add_box(bm_fins, pcr.x, pcr.y, 3.6, 0.65, 0.65, 5.2, rot_z=math.atan2(nw0.y, nw0.x))

    # --- Sweeping Cantilevered West Entrance Portico Canopy (projects to x = -22.2m) ---
    add_box(bm_fins, -11.2, 0.0, 6.25, 22.0, 27.6, 0.72)
    add_box(bm_mtl, -11.2, 0.0, 6.66, 22.4, 28.0, 0.38)  # bronze edge fascia
    # Coffered underside ribs
    for ry in (-11.0, -7.0, -3.0, 1.0, 5.0, 9.0, 11.5):
        add_box(bm_fins, -12.5, ry, 5.75, 18.0, 0.40, 0.38)
    for rx in (-18.5, -13.5, -8.5):
        add_box(bm_fins, rx, 0.0, 5.75, 0.42, 26.8, 0.38)
    # Slim paired canopy support columns
    for sy in (-11.2, -5.2, 5.2, 11.2):
        add_cyl(bm_mtl, -20.6, sy, 3.15, 0.30, 0.30, 5.3, segs=12)
        add_cyl(bm_fins, -20.6, sy, 0.75, 0.48, 0.42, 0.5, segs=12)
    # Illuminated entrance marquee box
    add_box(bm_gold, -22.35, 0.0, 6.45, 0.25, 14.2, 0.42)
    # Dark glazed vestibule doors
    add_box(bm_gls, -2.2, 0.0, 3.0, 3.2, 14.0, 4.4)
    add_box(bm_mtl, -3.85, 0.0, 3.0, 0.2, 14.2, 0.25)

    # --- 16-Floor Curved Open-Book Tower Core + 3D Panjara Screen ---
    for i in range(n_bays):
        x0, y0, nw0, _ = stations[i]
        x1, y1, nw1, _ = stations[i + 1]
        f0 = Vector((x0, y0, 0.0)) + nw0 * half_depth
        f1 = Vector((x1, y1, 0.0)) + nw1 * half_depth
        b0 = Vector((x0, y0, 0.0)) - nw0 * half_depth
        b1 = Vector((x1, y1, 0.0)) - nw1 * half_depth
        bay_w = (f1 - f0).length
        u_span = max(0.75, bay_w / 3.4)

        # Continuous recessed reflective dark glass ribbons (West & East)
        add_rect_uv_face(
            bm_gls, uv_gls,
            (f0.x, f0.y, z_pod), (f1.x, f1.y, z_pod),
            (f1.x, f1.y, z_top), (f0.x, f0.y, z_top),
            0.0, 0.0, u_span * 1.4, n_floors * 0.55,
        )
        add_rect_uv_face(
            bm_gls, uv_gls,
            (b1.x, b1.y, z_pod), (b0.x, b0.y, z_pod),
            (b0.x, b0.y, z_top), (b1.x, b1.y, z_top),
            0.0, 0.0, u_span * 1.4, n_floors * 0.55,
        )
        # Roof deck cap connecting front & back
        bm_conc.faces.new([
            bm_conc.verts.new((f0.x, f0.y, z_top)),
            bm_conc.verts.new((f1.x, f1.y, z_top)),
            bm_conc.verts.new((b1.x, b1.y, z_top)),
            bm_conc.verts.new((b0.x, b0.y, z_top)),
        ])

        # Panjara screen spandrel & upper overhang ribbons along BOTH West (iconic) & East facades
        for fl in range(n_floors):
            za = z_pod + fl * floor_h
            zb = za + floor_h
            # Projecting horizontal slab ledge on West front (+1.05m proud of glass)
            sl0 = f0 + nw0 * 1.05
            sl1 = f1 + nw1 * 1.05
            slab_h = 0.52
            bm_fins.faces.new([
                bm_fins.verts.new((sl0.x, sl0.y, za)),
                bm_fins.verts.new((sl1.x, sl1.y, za)),
                bm_fins.verts.new((sl1.x, sl1.y, za + slab_h)),
                bm_fins.verts.new((sl0.x, sl0.y, za + slab_h)),
            ])
            bm_fins.faces.new([
                bm_fins.verts.new((f0.x, f0.y, za + slab_h)),
                bm_fins.verts.new((f1.x, f1.y, za + slab_h)),
                bm_fins.verts.new((sl1.x, sl1.y, za + slab_h)),
                bm_fins.verts.new((sl0.x, sl0.y, za + slab_h)),
            ])
            bm_fins.faces.new([
                bm_fins.verts.new((sl0.x, sl0.y, za)),
                bm_fins.verts.new((sl1.x, sl1.y, za)),
                bm_fins.verts.new((f1.x, f1.y, za)),
                bm_fins.verts.new((f0.x, f0.y, za)),
            ])

            # Rear East facade projecting horizontal slab ledge
            rb0 = b0 - nw0 * 0.65
            rb1 = b1 - nw1 * 0.65
            bm_fins.faces.new([
                bm_fins.verts.new((rb1.x, rb1.y, za)),
                bm_fins.verts.new((rb0.x, rb0.y, za)),
                bm_fins.verts.new((rb0.x, rb0.y, za + 0.50)),
                bm_fins.verts.new((rb1.x, rb1.y, za + 0.50)),
            ])
            bm_fins.faces.new([
                bm_fins.verts.new((b1.x, b1.y, za + 0.50)),
                bm_fins.verts.new((b0.x, b0.y, za + 0.50)),
                bm_fins.verts.new((rb0.x, rb0.y, za + 0.50)),
                bm_fins.verts.new((rb1.x, rb1.y, za + 0.50)),
            ])

            # Authentic 3D diagonal diamond panjara cross-ribs on EVERY West bay!
            px0 = f0 + nw0 * 0.88
            px1 = f1 + nw1 * 0.88
            mid_z = za + slab_h + (floor_h - slab_h) * 0.5
            p_bl = Vector((px0.x, px0.y, za + slab_h))
            p_br = Vector((px1.x, px1.y, za + slab_h))
            p_tl = Vector((px0.x, px0.y, zb))
            p_tr = Vector((px1.x, px1.y, zb))
            p_bm = (p_bl + p_br) * 0.5
            p_tm = (p_tl + p_tr) * 0.5
            p_lm = Vector((px0.x, px0.y, mid_z))
            p_rm = Vector((px1.x, px1.y, mid_z))
            # Outer diamond framing inside each floor bay -> iconic Uzbekistan Hotel relief!
            add_bar_between(bm_fins, p_bm, p_lm, 0.24, 0.19)
            add_bar_between(bm_fins, p_lm, p_tm, 0.24, 0.19)
            add_bar_between(bm_fins, p_tm, p_rm, 0.24, 0.19)
            add_bar_between(bm_fins, p_rm, p_bm, 0.24, 0.19)

            # Rear East facade textured panjara lattice spandrel ribbon
            add_rect_uv_face(
                bm_panj, uv_panj,
                (rb1.x, rb1.y, za + 0.50), (rb0.x, rb0.y, za + 0.50),
                (rb0.x, rb0.y, za + 1.65), (rb1.x, rb1.y, za + 1.65),
                0.0, 0.0, 0.55, 0.25,
            )

        # Vertical concrete structural fins between bays on West & East
        ang_n = math.atan2(nw0.y, nw0.x)
        fin_w = f0 + nw0 * 0.55
        add_box(bm_fins, fin_w.x, fin_w.y, z_pod + (z_top - z_pod) * 0.5, 1.15, 0.36, z_top - z_pod, rot_z=ang_n)
        fin_e = b0 - nw0 * 0.42
        add_box(bm_fins, fin_e.x, fin_e.y, z_pod + (z_top - z_pod) * 0.5, 0.85, 0.34, z_top - z_pod, rot_z=ang_n)

    # Final end fin at station n_bays
    xn, yn, nwn, _ = stations[-1]
    ang_end = math.atan2(nwn.y, nwn.x)
    fin_wn = Vector((xn, yn, 0.0)) + nwn * (half_depth + 0.55)
    add_box(bm_fins, fin_wn.x, fin_wn.y, z_pod + (z_top - z_pod) * 0.5, 1.15, 0.36, z_top - z_pod, rot_z=ang_end)

    # Solid concrete North & South flank shear walls wrapped in textured panjara accent strips
    for idx in (0, n_bays):
        xe, ye, nwe, tge = stations[idx]
        sign_y = -1.0 if idx == 0 else 1.0
        ang = math.atan2(nwe.y, nwe.x)
        add_box(bm_fins, xe, ye, z_top * 0.5, half_depth * 2.0 + 1.2, 2.0, z_top, rot_z=ang)
        # Central panjara ornamental lattice vertical strip on both end walls
        pe = Vector((xe, ye, 0.0)) + tge * (sign_y * 1.12)
        p_out = pe + nwe * 3.8
        p_in = pe - nwe * 3.8
        if sign_y < 0:
            add_rect_uv_face(
                bm_panj, uv_panj,
                (p_in.x, p_in.y, z_pod + 1.0), (p_out.x, p_out.y, z_pod + 1.0),
                (p_out.x, p_out.y, z_top - 1.5), (p_in.x, p_in.y, z_top - 1.5),
                0.0, 0.0, 1.0, 7.5,
            )
        else:
            add_rect_uv_face(
                bm_panj, uv_panj,
                (p_out.x, p_out.y, z_pod + 1.0), (p_in.x, p_in.y, z_pod + 1.0),
                (p_in.x, p_in.y, z_top - 1.5), (p_out.x, p_out.y, z_top - 1.5),
                0.0, 0.0, 1.0, 7.5,
            )
        # Subtle vertical pilaster relief ribs flanking panjara strip
        for off_x in (-4.4, 4.4):
            pp = pe + nwe * off_x
            add_box(bm_fins, pp.x, pp.y, z_pod + (z_top - z_pod) * 0.5, 0.65, 0.55, z_top - z_pod, rot_z=ang)

    # Rear East elevator core rising full height to rooftop crown
    add_box(bm_conc, 14.2, 0.0, z_top * 0.5 + 1.2, 5.2, 22.0, z_top + 2.4)
    add_box(bm_panj, 16.9, 0.0, z_top * 0.55, 0.4, 14.0, z_top * 0.78)
    for f in bm_panj.faces[-6:]:
        for loop in f.loops:
            loop[uv_panj].uv = (loop.vert.co.y * 0.14, loop.vert.co.z * 0.14)

    # Heavy curved rooftop parapet cornice
    for i in range(n_bays):
        x0, y0, nw0, _ = stations[i]
        x1, y1, nw1, _ = stations[i + 1]
        f0 = Vector((x0, y0, 0.0)) + nw0 * (half_depth + 1.35)
        f1 = Vector((x1, y1, 0.0)) + nw1 * (half_depth + 1.35)
        b0 = Vector((x0, y0, 0.0)) - nw0 * (half_depth + 0.95)
        b1 = Vector((x1, y1, 0.0)) - nw1 * (half_depth + 0.95)
        zb0, zb1 = z_top, z_top + 2.2
        bm_fins.faces.new([bm_fins.verts.new((f0.x, f0.y, zb0)), bm_fins.verts.new((f1.x, f1.y, zb0)),
                           bm_fins.verts.new((f1.x, f1.y, zb1)), bm_fins.verts.new((f0.x, f0.y, zb1))])
        bm_fins.faces.new([bm_fins.verts.new((b1.x, b1.y, zb0)), bm_fins.verts.new((b0.x, b0.y, zb0)),
                           bm_fins.verts.new((b0.x, b0.y, zb1)), bm_fins.verts.new((b1.x, b1.y, zb1))])
        bm_fins.faces.new([bm_fins.verts.new((f0.x, f0.y, zb1)), bm_fins.verts.new((f1.x, f1.y, zb1)),
                           bm_fins.verts.new((b1.x, b1.y, zb1)), bm_fins.verts.new((b0.x, b0.y, zb1))])

    # --- Rooftop Mechanical Crown & "UZBEKISTAN" Signboard (up to 71.5m!) ---
    add_box(bm_conc, 5.5, 0.0, z_top + 2.2, 13.5, 25.0, 4.4)
    add_box(bm_mtl, -1.35, 0.0, z_top + 2.5, 0.35, 18.0, 2.2)  # louver band
    add_box(bm_conc, 0.8, -24.0, z_top + 1.4, 9.5, 11.0, 2.8)
    add_box(bm_conc, 0.8, 24.0, z_top + 1.4, 9.5, 11.0, 2.8)
    add_box(bm_mtl, 6.0, 0.0, z_top + 4.7, 10.5, 18.0, 0.65)

    # Rooftop sign steel truss frame facing West (-X)
    sign_x = -2.2
    sign_z0 = z_top + 2.8   # 68.2m
    sign_h = 3.1            # top at 71.3m!
    sign_w = 27.0
    add_box(bm_mtl, sign_x + 0.35, 0.0, sign_z0 + 0.35, 0.30, sign_w, 0.25)
    add_box(bm_mtl, sign_x + 0.35, 0.0, sign_z0 + sign_h - 0.2, 0.30, sign_w, 0.25)
    for py in (-12.5, -7.5, -2.5, 2.5, 7.5, 12.5):
        add_bar_between(bm_mtl, Vector((sign_x + 0.4, py, z_top + 1.8)), Vector((sign_x + 0.4, py, sign_z0 + sign_h)), 0.24, 0.24)
        # Diagonal A-frame rear brace to mechanical penthouse
        add_bar_between(bm_mtl, Vector((sign_x + 0.4, py, sign_z0 + sign_h)), Vector((sign_x + 3.2, py, z_top + 2.0)), 0.20, 0.20)

    # Crisp 3D block letters spelling "UZBEKISTAN"
    word = "UZBEKISTAN"
    pitch = 2.48
    start_y = (len(word) - 1) * pitch * 0.5
    for idx, ch in enumerate(word):
        _add_block_letter(bm_gold, ch, start_y - idx * pitch, sign_z0 + 0.3, sign_x - 0.05, 2.45, 1.75, 0.42)

    finish_bm(bm_conc, "Hotel_Concrete", mat_concrete, smooth=False, box_uv_scale=0.08)
    finish_bm(bm_fins, "Hotel_PrecastFins", mat_fins, smooth=False)
    finish_bm(bm_panj, "Hotel_Panjara", mat_panjara, smooth=False)
    finish_bm(bm_gls, "Hotel_Glass", mat_glass, smooth=False)
    finish_bm(bm_gran, "Hotel_GraniteBase", mat_granite, smooth=False, box_uv_scale=0.14)
    finish_bm(bm_mtl, "Hotel_DarkMetal", mat_metal, smooth=False)
    finish_bm(bm_gold, "Hotel_SignGold", mat_gold, smooth=False)

    export_glb("hotel_uzbekistan.glb")


# ---------------------------------------------------------------------------
# 2. State Museum of Timurid History (~73m diameter, entrance facing South -Y)
# ---------------------------------------------------------------------------
def _pointed_arch_z(u, half_span, rise):
    """Smooth pointed 4-centered Uzbek arch profile for u in [-1, 1]."""
    au = abs(u)
    if au >= 1.0:
        return 0.0
    # Blend circular lower shoulder with crisp pointed ogival crown
    return rise * (1.0 - au ** 1.42) ** 0.68


def build_temurids_museum():
    clear_scene()
    mat_trav = make_mat(
        "Museum_Travertine", color=(0.86, 0.83, 0.77, 1.0), roughness=0.64,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", tex_rough="stone_rough.jpg",
        nor_strength=0.50, uv_scale=(1.0, 1.0),
    )
    mat_cream = make_mat(
        "Museum_CreamStone", color=(0.84, 0.81, 0.75, 1.0), roughness=0.62,
    )
    mat_gran = make_mat(
        "Museum_GranitePodium", color=(0.45, 0.44, 0.43, 1.0), roughness=0.68,
        tex_diff="concrete_diff.jpg", tex_nor="concrete_nor.jpg", tex_rough="concrete_rough.jpg",
        nor_strength=0.55, uv_scale=(1.0, 1.0),
    )
    mat_ganch = make_mat(
        "Museum_GanchFrieze", color=(0.88, 0.84, 0.78, 1.0), roughness=0.72,
        tex_diff="ganch_frieze_diff.jpg", tex_nor="ganch_frieze_nor.jpg",
        nor_strength=1.55, uv_scale=(1.0, 1.0),
    )
    mat_turq = make_mat(
        "Museum_TurquoiseTile", color=(0.06, 0.56, 0.70, 1.0), roughness=0.20, metallic=0.16,
        tex_diff="turquoise_tile_diff.jpg", tex_nor="turquoise_tile_nor.jpg",
        nor_strength=0.75, uv_scale=(1.0, 1.0),
    )
    mat_glass = make_mat(
        "Museum_Glass", color=(0.10, 0.17, 0.24, 1.0), roughness=0.12, metallic=0.68,
        tex_diff="acg_glass_diff.jpg", tex_nor="acg_glass_nor.jpg", tex_rough="acg_glass_rough.jpg",
        nor_strength=0.35, uv_scale=(1.0, 1.0),
    )
    mat_gold = make_mat(
        "Museum_Gold", color=(0.92, 0.74, 0.26, 1.0), roughness=0.22, metallic=0.94,
    )

    bm_trav = bmesh.new()
    bm_cream = bmesh.new()
    bm_gran = bmesh.new()
    bm_ganch = bmesh.new()
    uv_ganch = ensure_uv_layer(bm_ganch)
    bm_turq = bmesh.new()
    uv_turq = ensure_uv_layer(bm_turq)
    bm_gls = bmesh.new()
    uv_gls = ensure_uv_layer(bm_gls)
    bm_gold = bmesh.new()

    # --- Stepped Circular Granite Podium (~73m outer diameter!) ---
    add_cyl(bm_gran, 0, 0, 0.50, 36.5, 36.2, 1.0, segs=60)
    add_cyl(bm_gran, 0, 0, 1.50, 35.0, 34.7, 1.0, segs=60)
    add_cyl(bm_gran, 0, 0, 2.50, 33.4, 33.1, 1.0, segs=60)
    # Travertine nosing rings
    add_cyl(bm_cream, 0, 0, 1.02, 36.35, 36.25, 0.18, segs=60)
    add_cyl(bm_cream, 0, 0, 2.02, 34.85, 34.75, 0.18, segs=60)
    add_cyl(bm_cream, 0, 0, 3.04, 33.25, 33.15, 0.20, segs=60)

    # Grand South Entrance Staircase (-Y in Blender -> +Z in Three.js)
    for i in range(7):
        step_z = 2.85 - i * 0.42
        step_y = -33.2 - i * 0.96
        add_box(bm_gran, 0.0, step_y, step_z * 0.5, 22.8, 1.25, step_z)
        add_box(bm_trav, 0.0, step_y, step_z + 0.06, 22.9, 1.28, 0.12)
    # Flanking stair cheek walls with golden handrail accent
    for sx in (-11.9, 11.9):
        add_box(bm_trav, sx, -36.1, 1.55, 1.15, 7.2, 3.1)
        add_box(bm_gold, sx, -36.1, 3.22, 0.26, 7.1, 0.22)

    # --- 20-Column Fluted Travertine Perimeter Arcade with True Pointed Uzbek Arches ---
    n_cols = 20
    r_col = 29.0
    z_floor = 3.12
    col_h = 14.0
    arch_spring = z_floor + col_h - 0.55  # 16.57m
    arch_apex = 21.35
    cornice_bot = 22.05
    arch_depth = 1.65

    for i in range(n_cols):
        a = (i / n_cols) * math.pi * 2.0
        cx, cy = math.cos(a) * r_col, math.sin(a) * r_col
        add_fluted_column(
            bm_cream, bm_cream, cx, cy, z_floor, col_h,
            r_bot=0.92, r_top=0.80, flutes=12, segs=24,
            base_h=1.25, cap_h=1.35, rot_z=a, add_pedestal=True,
        )

        # True 3D pointed Uzbek arch spanning from column i to column i+1
        a_next = ((i + 1) / n_cols) * math.pi * 2.0
        a_mid = (a + a_next) * 0.5
        rad_dir = Vector((math.cos(a_mid), math.sin(a_mid), 0.0))
        tan_dir = Vector((-math.sin(a_mid), math.cos(a_mid), 0.0))
        chord = 2.0 * r_col * math.sin(math.pi / n_cols)
        half_clear = chord * 0.5 - 0.72
        center = rad_dir * r_col

        n_arch_segs = 14
        half_d = arch_depth * 0.5
        rise = arch_apex - arch_spring

        for s in range(n_arch_segs):
            u0 = -1.0 + 2.0 * (s / n_arch_segs)
            u1 = -1.0 + 2.0 * ((s + 1) / n_arch_segs)
            z0 = arch_spring + _pointed_arch_z(u0, half_clear, rise)
            z1 = arch_spring + _pointed_arch_z(u1, half_clear, rise)
            x0_t = u0 * half_clear
            x1_t = u1 * half_clear

            # Spandrel solid block (outer face, inner face, soffit, top)
            pf0 = center + tan_dir * x0_t + rad_dir * half_d
            pf1 = center + tan_dir * x1_t + rad_dir * half_d
            pb0 = center + tan_dir * x0_t - rad_dir * half_d
            pb1 = center + tan_dir * x1_t - rad_dir * half_d

            bm_trav.faces.new([
                bm_trav.verts.new((pf0.x, pf0.y, z0)),
                bm_trav.verts.new((pf1.x, pf1.y, z1)),
                bm_trav.verts.new((pf1.x, pf1.y, cornice_bot)),
                bm_trav.verts.new((pf0.x, pf0.y, cornice_bot)),
            ])
            bm_trav.faces.new([
                bm_trav.verts.new((pb1.x, pb1.y, z1)),
                bm_trav.verts.new((pb0.x, pb0.y, z0)),
                bm_trav.verts.new((pb0.x, pb0.y, cornice_bot)),
                bm_trav.verts.new((pb1.x, pb1.y, cornice_bot)),
            ])
            # Arch inner soffit
            bm_trav.faces.new([
                bm_trav.verts.new((pb0.x, pb0.y, z0)),
                bm_trav.verts.new((pb1.x, pb1.y, z1)),
                bm_trav.verts.new((pf1.x, pf1.y, z1)),
                bm_trav.verts.new((pf0.x, pf0.y, z0)),
            ])
            # Projecting molded archivolt rim on outer face (+0.28m proud!)
            rim_d = half_d + 0.28
            rf0 = center + tan_dir * x0_t + rad_dir * rim_d
            rf1 = center + tan_dir * x1_t + rad_dir * rim_d
            rim_w = 0.42
            bm_trav.faces.new([
                bm_trav.verts.new((rf0.x, rf0.y, z0)),
                bm_trav.verts.new((rf1.x, rf1.y, z1)),
                bm_trav.verts.new((rf1.x, rf1.y, min(cornice_bot, z1 + rim_w))),
                bm_trav.verts.new((rf0.x, rf0.y, min(cornice_bot, z0 + rim_w))),
            ])
            bm_trav.faces.new([
                bm_trav.verts.new((pf0.x, pf0.y, z0)),
                bm_trav.verts.new((pf1.x, pf1.y, z1)),
                bm_trav.verts.new((rf1.x, rf1.y, z1)),
                bm_trav.verts.new((rf0.x, rf0.y, z0)),
            ])

        # Solid pier spandrel filler behind each column capital up to cornice
        add_box(bm_trav, cx, cy, (arch_spring + cornice_bot) * 0.5, 1.9, 1.85, cornice_bot - arch_spring, rot_z=a)
        # Subtle gold keystone medallion at apex of each arch
        apex_p = center + rad_dir * (half_d + 0.34)
        add_box(bm_gold, apex_p.x, apex_p.y, arch_apex + 0.22, 0.16, 0.62, 0.62, rot_z=a_mid)

    # --- Recessed Arched Glass Rotunda Drum + Golden Mullion Framework ---
    r_glass = 23.2
    add_cyl_uv_band(bm_gls, uv_gls, r_glass, r_glass, z_floor, 22.8, segs=40, u_tiles=14.0, v_tiles=3.5)
    # Recessed ceiling soffit linking colonnade to inner rotunda
    add_cyl(bm_trav, 0, 0, 22.05, 30.2, 30.2, 0.75, segs=48)
    for i in range(40):
        a = (i / 40) * math.pi * 2.0
        add_box(bm_gold, math.cos(a) * (r_glass + 0.16), math.sin(a) * (r_glass + 0.16), 12.6, 0.22, 0.22, 18.8, rot_z=a)
    for hz in (7.8, 12.6, 17.4, 21.6):
        add_cyl(bm_gold, 0, 0, hz, r_glass + 0.24, r_glass + 0.24, 0.30, segs=48, cap=False)

    # --- Carved Ganch Frieze Band & Overhanging Cornice ---
    add_cyl(bm_cream, 0, 0, 22.30, 30.4, 30.5, 0.65, segs=60)  # lower architrave
    add_cyl_uv_band(bm_ganch, uv_ganch, 30.30, 30.30, 22.60, 25.05, segs=60, u_tiles=18.0, v_tiles=1.0)
    # Molded overhanging dentil cornice & attic parapet
    add_cyl(bm_cream, 0, 0, 25.45, 30.8, 31.4, 0.90, segs=60)
    add_cyl(bm_cream, 0, 0, 26.20, 30.6, 30.2, 0.70, segs=60)
    # Upper walkable terrace roof deck
    add_cyl(bm_cream, 0, 0, 26.15, 29.8, 29.8, 0.50, segs=48)
    # Gold frieze trim bead rings
    add_cyl(bm_gold, 0, 0, 22.62, 30.38, 30.38, 0.18, segs=60, cap=False)
    add_cyl(bm_gold, 0, 0, 25.04, 30.38, 30.38, 0.18, segs=60, cap=False)

    # --- Tall Fluted Drum with Turquoise Geometric Band & Clerestory Windows ---
    r_drum = 17.5
    add_cyl(bm_trav, 0, 0, 27.6, r_drum + 0.75, r_drum + 0.45, 2.5, segs=48)
    add_cyl(bm_trav, 0, 0, 30.6, r_drum, r_drum - 0.15, 4.4, segs=48)
    # 20 drum vertical pilasters + recessed dark clerestory arched glass slits
    for i in range(20):
        a = (i / 20) * math.pi * 2.0
        px, py = math.cos(a) * (r_drum + 0.18), math.sin(a) * (r_drum + 0.18)
        add_box(bm_trav, px, py, 29.5, 0.65, 0.72, 4.2, rot_z=a)
        am = a + math.pi / 20.0
        wx, wy = math.cos(am) * (r_drum - 0.02), math.sin(am) * (r_drum - 0.02)
        add_box(bm_gls, wx, wy, 28.6, 0.35, 1.55, 2.6, rot_z=am)
        add_box(bm_gold, wx, wy, 29.95, 0.42, 1.72, 0.22, rot_z=am)
    # Wide glazed turquoise geometric mosaic band wrapping upper drum
    add_cyl_uv_band(bm_turq, uv_turq, r_drum + 0.05, r_drum + 0.05, 30.45, 32.65, segs=56, u_tiles=12.0, v_tiles=1.2)
    add_cyl(bm_gold, 0, 0, 30.44, r_drum + 0.22, r_drum + 0.22, 0.22, segs=56, cap=False)
    add_cyl(bm_gold, 0, 0, 32.66, r_drum + 0.24, r_drum + 0.24, 0.24, segs=56, cap=False)
    # Transitional muqarnas collar flare into bulbous dome
    add_cyl(bm_trav, 0, 0, 32.95, r_drum + 0.15, r_drum + 0.65, 0.65, segs=56)

    # --- Deeply Ribbed Glazed Turquoise Timurid Dome (28 sculptural melon ribs!) ---
    n_ribs = 28
    rings = 22
    segs = n_ribs * 4  # 112 segments -> crisp rounded flutes & sharp shadow creases
    base_z = 33.1
    dome_h = 16.6
    dome_r = 17.5

    dome_grid = []
    for ri in range(rings + 1):
        v = ri / rings
        phi = v * (math.pi * 0.5)
        # Authentic slightly bulbous Timurid ogee curvature
        bulge = 1.0 + 0.085 * math.sin(min(1.0, v * 1.15) * math.pi)
        r_ring = dome_r * (math.cos(phi) ** 0.94) * bulge
        if ri == rings:
            r_ring = 0.22
        z_ring = base_z + dome_h * (math.sin(phi) ** 0.90)
        rib_amp = 0.058 * math.sin(v * math.pi) ** 0.72
        row = []
        for si in range(segs + 1):
            th = (si / segs) * math.pi * 2.0
            # Deep convex melon-rib profile (sharp crease between rounded glazed lobes)
            lobe = abs(math.sin(th * (n_ribs * 0.5))) ** 0.65
            rr = r_ring * (1.0 + rib_amp * lobe)
            row.append(bm_turq.verts.new((math.cos(th) * rr, math.sin(th) * rr, z_ring)))
        dome_grid.append(row)

    for ri in range(rings):
        v0 = (ri / rings) * 4.5
        v1 = ((ri + 1) / rings) * 4.5
        for si in range(segs):
            u0 = (si / segs) * 14.0
            u1 = ((si + 1) / segs) * 14.0
            f = bm_turq.faces.new((
                dome_grid[ri][si], dome_grid[ri][si + 1],
                dome_grid[ri + 1][si + 1], dome_grid[ri + 1][si],
            ))
            assign_quad_uv(f, uv_turq, u0, v0, u1, v1)

    # --- Golden Spire & Multi-Tier Qubba Finial (49.7m -> 56.8m) ---
    add_cyl(bm_gold, 0, 0, 49.9, 1.85, 1.05, 1.35, segs=24)
    add_cyl(bm_gold, 0, 0, 52.8, 0.34, 0.14, 5.2, segs=16)
    add_sphere(bm_gold, 0, 0, 51.35, 1.12, 1.12, 0.92, u_segs=20, v_segs=10)
    add_sphere(bm_gold, 0, 0, 52.95, 0.78, 0.78, 0.66, u_segs=18, v_segs=10)
    add_sphere(bm_gold, 0, 0, 54.15, 0.50, 0.50, 0.44, u_segs=16, v_segs=8)
    add_cyl(bm_gold, 0, 0, 55.6, 0.22, 0.05, 2.4, segs=12)
    # Stylized golden crescent tip
    add_sphere(bm_gold, 0, 0, 56.75, 0.38, 0.14, 0.38, u_segs=12, v_segs=8)

    finish_bm(bm_trav, "Museum_Travertine", mat_trav, smooth=False, box_uv_scale=0.075)
    finish_bm(bm_cream, "Museum_CreamStone", mat_cream, smooth=False)
    finish_bm(bm_gran, "Museum_GranitePodium", mat_gran, smooth=False, box_uv_scale=0.11)
    finish_bm(bm_ganch, "Museum_GanchFrieze", mat_ganch, smooth=True)
    finish_bm(bm_turq, "Museum_TurquoiseTile", mat_turq, smooth=True)
    finish_bm(bm_gls, "Museum_Glass", mat_glass, smooth=True)
    finish_bm(bm_gold, "Museum_Gold", mat_gold, smooth=True)

    export_glb("temurids_museum.glb")


# ---------------------------------------------------------------------------
# 3. Palace of International Forums (~136m x 126m x 40m + golden stork spire)
# ---------------------------------------------------------------------------
def _add_frieze_wrap(bm, uv_layer, hx, hy, z0, z1, tile_len=14.0):
    """Wraps a continuous ganch frieze band around a rectangle centered at origin with uniform UVs."""
    corners = [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
    for i in range(4):
        x0, y0 = corners[i]
        x1, y1 = corners[(i + 1) % 4]
        length = math.hypot(x1 - x0, y1 - y0)
        u_tiles = max(1.0, length / tile_len)
        add_rect_uv_face(bm, uv_layer, (x0, y0, z0), (x1, y1, z0), (x1, y1, z1), (x0, y0, z1), 0.0, 0.0, u_tiles, 1.0)


def _add_stork_finial(bm_gold, base_z):
    """Sculpted golden soaring stork (laylak) perched atop the Palace of Forums spire."""
    # Ornate base pedestal + globe + slender spire
    add_cyl(bm_gold, 0, 0, base_z + 0.55, 2.1, 1.05, 1.1, segs=24)
    add_sphere(bm_gold, 0, 0, base_z + 1.55, 0.95, 0.95, 0.85, u_segs=20, v_segs=10)
    add_cyl(bm_gold, 0, 0, base_z + 2.85, 0.34, 0.16, 2.4, segs=12)

    # Soaring golden stork body, sweeping wings, neck & beak (wingspan ~4.8m!)
    sz = base_z + 4.15
    # Body tilted gently forward (-Y / West-South toward Amir Temur Square)
    add_sphere(bm_gold, 0.0, 0.0, sz, 0.36, 0.95, 0.32, u_segs=14, v_segs=8)
    # Outstretched graceful neck & head + slender beak
    add_bar_between(bm_gold, Vector((0, -0.75, sz + 0.08)), Vector((0, -1.68, sz + 0.48)), 0.18, 0.18, cap=True)
    add_sphere(bm_gold, 0.0, -1.75, sz + 0.52, 0.18, 0.24, 0.16, u_segs=10, v_segs=6)
    add_bar_between(bm_gold, Vector((0, -1.92, sz + 0.52)), Vector((0, -2.55, sz + 0.45)), 0.09, 0.08, cap=True)
    # Trailing legs/tail
    add_bar_between(bm_gold, Vector((0, 0.85, sz)), Vector((-0.12, 1.75, sz - 0.14)), 0.09, 0.09, cap=True)
    add_bar_between(bm_gold, Vector((0, 0.85, sz)), Vector((0.12, 1.75, sz - 0.14)), 0.09, 0.09, cap=True)
    # Swept soaring wings (each side 2 graceful tapered segments)
    for sx in (-1.0, 1.0):
        add_bar_between(bm_gold, Vector((sx * 0.2, -0.20, sz + 0.05)), Vector((sx * 1.45, 0.08, sz + 0.55)), 0.58, 0.12, cap=True)
        add_bar_between(bm_gold, Vector((sx * 1.45, 0.08, sz + 0.55)), Vector((sx * 2.55, 0.58, sz + 0.38)), 0.36, 0.09, cap=True)


def build_forum_palace():
    clear_scene()
    mat_trav = make_mat(
        "Forum_WhiteTravertine", color=(0.86, 0.83, 0.78, 1.0), roughness=0.60,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", tex_rough="stone_rough.jpg",
        nor_strength=0.42, uv_scale=(1.0, 1.0),
    )
    mat_dome = make_mat(
        "Forum_WhiteMarbleDome", color=(0.86, 0.84, 0.80, 1.0), roughness=0.40,
    )
    mat_gran = make_mat(
        "Forum_GranitePlinth", color=(0.48, 0.46, 0.44, 1.0), roughness=0.66,
        tex_diff="concrete_diff.jpg", tex_nor="concrete_nor.jpg", tex_rough="concrete_rough.jpg",
        nor_strength=0.52, uv_scale=(1.0, 1.0),
    )
    mat_ganch = make_mat(
        "Forum_GanchFrieze", color=(0.90, 0.86, 0.80, 1.0), roughness=0.68,
        tex_diff="ganch_frieze_diff.jpg", tex_nor="ganch_frieze_nor.jpg",
        nor_strength=1.55, uv_scale=(1.0, 1.0),
    )
    mat_turq = make_mat(
        "Forum_TurquoiseCollar", color=(0.06, 0.56, 0.70, 1.0), roughness=0.20, metallic=0.16,
        tex_diff="turquoise_tile_diff.jpg", tex_nor="turquoise_tile_nor.jpg",
        nor_strength=0.70, uv_scale=(1.0, 1.0),
    )
    mat_glass = make_mat(
        "Forum_Glass", color=(0.12, 0.21, 0.30, 1.0), roughness=0.10, metallic=0.72,
        tex_diff="acg_glass_diff.jpg", tex_nor="acg_glass_nor.jpg", tex_rough="acg_glass_rough.jpg",
        nor_strength=0.32, uv_scale=(1.0, 1.0),
    )
    mat_gold = make_mat(
        "Forum_Gold", color=(0.93, 0.76, 0.28, 1.0), roughness=0.22, metallic=0.94,
    )

    bm_trav = bmesh.new()
    bm_dome = bmesh.new()
    bm_gran = bmesh.new()
    bm_ganch = bmesh.new()
    uv_ganch = ensure_uv_layer(bm_ganch)
    bm_turq = bmesh.new()
    uv_turq = ensure_uv_layer(bm_turq)
    bm_gls = bmesh.new()
    uv_gls = ensure_uv_layer(bm_gls)
    bm_gold = bmesh.new()

    # --- Monumental Stepped Plinth (exact 136m x 126m footprint!) ---
    add_box(bm_gran, 0, 0, 0.55, 136.0, 126.0, 1.10)
    add_box(bm_dome, 0, 0, 1.15, 136.2, 126.2, 0.16)
    add_box(bm_gran, 0, 0, 1.65, 129.0, 119.0, 0.90)
    add_box(bm_dome, 0, 0, 2.15, 129.2, 119.2, 0.16)
    add_box(bm_dome, 0, 0, 2.65, 121.0, 111.0, 0.90)
    z_deck = 3.10

    # Broad monumental approach stairs on South (-Y) & North (+Y)
    for sy in (-1.0, 1.0):
        for i in range(4):
            sz = z_deck - 0.35 - i * 0.65
            add_box(bm_gran, 0.0, sy * (56.5 + i * 2.1), sz * 0.5, 42.0, 2.4, sz)
        for sx in (-21.8, 21.8):
            add_box(bm_trav, sx, sy * 59.5, 1.6, 1.4, 8.2, 3.2)

    # --- Main Palace Core Volume (recessed behind colonnade for deep loggia shadows) ---
    core_w, core_d = 98.0, 88.0
    z_ent = 20.6
    add_box(bm_trav, 0, 0, z_deck + (z_ent - z_deck) * 0.5, core_w, core_d, z_ent - z_deck)
    # Corner solid shear bastions projecting out to frame the deep glazed loggias
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_box(bm_trav, sx * 49.0, sy * 44.0, z_deck + (z_ent - z_deck) * 0.5, 10.5, 10.5, z_ent - z_deck)

    # --- Deep Recessed Glazed Entrance Portico & All 4 Loggia Curtain Walls ---
    # South & North grand glazed walls
    for sy in (-1.0, 1.0):
        gy = sy * (core_d * 0.5 + 0.18)
        if sy < 0:
            add_rect_uv_face(bm_gls, uv_gls, (-41.0, gy, z_deck + 0.2), (41.0, gy, z_deck + 0.2),
                             (41.0, gy, z_ent - 1.4), (-41.0, gy, z_ent - 1.4), 0.0, 0.0, 14.0, 4.0)
        else:
            add_rect_uv_face(bm_gls, uv_gls, (41.0, gy, z_deck + 0.2), (-41.0, gy, z_deck + 0.2),
                             (-41.0, gy, z_ent - 1.4), (41.0, gy, z_ent - 1.4), 0.0, 0.0, 14.0, 4.0)
        # Grand recessed bronze entrance portal transom framing
        for mz in (8.6, 13.8):
            add_box(bm_gold, 0.0, sy * (core_d * 0.5 + 0.42), mz, 82.0, 0.35, 0.32)
        for mx in range(-36, 37, 9):
            add_box(bm_gold, float(mx), sy * (core_d * 0.5 + 0.42), 11.2, 0.28, 0.32, 16.0)
        # Deep entrance portico marquee canopy over South/North central doorway
        add_box(bm_trav, 0.0, sy * 48.0, 9.2, 26.0, 8.2, 0.72)
        add_box(bm_gold, 0.0, sy * 52.1, 9.2, 26.2, 0.28, 0.38)

    # West & East recessed glazed walls
    for sx in (-1.0, 1.0):
        gx = sx * (core_w * 0.5 + 0.18)
        if sx < 0:
            add_rect_uv_face(bm_gls, uv_gls, (gx, 36.0, z_deck + 0.2), (gx, -36.0, z_deck + 0.2),
                             (gx, -36.0, z_ent - 1.4), (gx, 36.0, z_ent - 1.4), 0.0, 0.0, 12.0, 4.0)
        else:
            add_rect_uv_face(bm_gls, uv_gls, (gx, -36.0, z_deck + 0.2), (gx, 36.0, z_deck + 0.2),
                             (gx, 36.0, z_ent - 1.4), (gx, -36.0, z_ent - 1.4), 0.0, 0.0, 12.0, 4.0)
        for mz in (8.6, 13.8):
            add_box(bm_gold, sx * (core_w * 0.5 + 0.42), 0.0, mz, 0.35, 72.0, 0.32)
        for my in range(-32, 33, 8):
            add_box(bm_gold, sx * (core_w * 0.5 + 0.42), float(my), 11.2, 0.32, 0.28, 16.0)

    # --- Full Perimeter Fluted White Travertine Colonnade (44+ columns!) ---
    col_h = z_ent - z_deck  # 17.5m
    col_x = 55.0
    col_y = 50.0
    # 13 columns along South & North edges (26 total)
    for i in range(13):
        x = -col_x + (2.0 * col_x / 12.0) * i
        for sy in (-col_y, col_y):
            add_fluted_column(
                bm_dome, bm_dome, x, sy, z_deck, col_h,
                r_bot=0.88, r_top=0.76, flutes=12, segs=22,
                base_h=1.2, cap_h=1.35, rot_z=0.0, add_pedestal=True,
            )
    # 9 interior columns along West & East edges (18 total -> 44 perimeter!)
    for i in range(1, 10):
        y = -col_y + (2.0 * col_y / 10.0) * i
        for sx in (-col_x, col_x):
            add_fluted_column(
                bm_dome, bm_dome, sx, y, z_deck, col_h,
                r_bot=0.88, r_top=0.76, flutes=12, segs=22,
                base_h=1.2, cap_h=1.35, rot_z=math.pi * 0.5, add_pedestal=True,
            )
    # Paired inner monumental entrance portico columns framing South & North doors (4 extra -> 48 total!)
    for sy in (-1.0, 1.0):
        for sx in (-13.5, 13.5):
            add_fluted_column(
                bm_dome, bm_dome, sx, sy * 46.8, z_deck, col_h,
                r_bot=0.80, r_top=0.70, flutes=12, segs=18,
                base_h=1.1, cap_h=1.25, rot_z=0.0, add_pedestal=True,
            )

    # --- Carved Ganch Entablature, Dentil Cornice & Stepped Parapet Terrace ---
    add_box(bm_dome, 0, 0, z_ent + 0.45, 114.6, 104.6, 0.90)  # architrave
    _add_frieze_wrap(bm_ganch, uv_ganch, 57.2, 52.2, z_ent + 0.88, z_ent + 2.95, tile_len=10.5)
    # Gold frieze trim strips
    for gz in (z_ent + 0.88, z_ent + 2.95):
        add_box(bm_gold, 0, 0, gz, 114.7, 104.7, 0.18)
    # Overhanging classical cornice
    add_box(bm_dome, 0, 0, z_ent + 3.45, 117.4, 107.4, 1.05)
    # 3D projecting dentil blocks underneath cornice
    for x in range(-56, 57, 4):
        for sy in (-53.0, 53.0):
            add_box(bm_dome, float(x), sy, z_ent + 2.96, 1.2, 0.9, 0.36)
    for y in range(-48, 49, 4):
        for sx in (-58.0, 58.0):
            add_box(bm_dome, sx, float(y), z_ent + 2.96, 0.9, 1.2, 0.36)

    # Stepped parapet attic terrace & corner acroteria
    add_box(bm_dome, 0, 0, 24.9, 112.0, 102.0, 1.20)
    for sx in (-55.0, 55.0):
        for sy in (-50.0, 50.0):
            add_box(bm_dome, sx, sy, 25.9, 5.2, 5.2, 1.25)
    add_box(bm_dome, 0, 0, 26.25, 86.0, 76.0, 1.55)  # upper stepped terrace podium

    # --- Central Drum, Turquoise Collar Ring & Ribbed White Dome ---
    r_drum = 20.0
    add_cyl(bm_dome, 0, 0, 28.5, r_drum + 0.8, r_drum + 0.25, 3.1, segs=56)
    # 24 vertical drum pilasters & recessed clerestory windows
    for i in range(24):
        a = (i / 24) * math.pi * 2.0
        add_box(bm_dome, math.cos(a) * (r_drum + 0.28), math.sin(a) * (r_drum + 0.28), 28.6, 0.55, 0.65, 2.8, rot_z=a)
        am = a + math.pi / 24.0
        add_box(bm_gls, math.cos(am) * (r_drum + 0.08), math.sin(am) * (r_drum + 0.08), 28.5, 0.30, 1.85, 1.85, rot_z=am)
    # Iconic glazed turquoise collar ring framed in gold
    add_cyl_uv_band(bm_turq, uv_turq, r_drum + 0.32, r_drum + 0.32, 29.85, 31.15, segs=56, u_tiles=14.0, v_tiles=0.9)
    add_cyl(bm_gold, 0, 0, 29.84, r_drum + 0.48, r_drum + 0.48, 0.20, segs=56, cap=False)
    add_cyl(bm_gold, 0, 0, 31.16, r_drum + 0.48, r_drum + 0.48, 0.20, segs=56, cap=False)

    # Gleaming 28-ribbed white marble dome (31.1m -> 37.2m)
    n_ribs = 28
    rings = 16
    segs = n_ribs * 4  # 112 segments
    dome_base_z = 31.1
    dome_h = 6.15
    dome_r = 19.6
    dgrid = []
    for ri in range(rings + 1):
        v = ri / rings
        phi = v * (math.pi * 0.5)
        r_ring = dome_r * math.cos(phi) if ri < rings else 0.35
        z_ring = dome_base_z + dome_h * (math.sin(phi) ** 0.92)
        rib_amp = 0.068 * (math.sin(v * math.pi) ** 0.72)
        row = []
        for si in range(segs):
            th = (si / segs) * math.pi * 2.0
            lobe = abs(math.sin(th * (n_ribs * 0.5))) ** 0.62
            rr = r_ring * (1.0 + rib_amp * lobe)
            row.append(bm_dome.verts.new((math.cos(th) * rr, math.sin(th) * rr, z_ring)))
        dgrid.append(row)
    for ri in range(rings):
        for si in range(segs):
            sn = (si + 1) % segs
            bm_dome.faces.new((dgrid[ri][si], dgrid[ri][sn], dgrid[ri + 1][sn], dgrid[ri + 1][si]))

    # --- Golden Stork (Laylak) Spire (37.2m -> ~41.8m) ---
    _add_stork_finial(bm_gold, 37.1)

    finish_bm(bm_trav, "Forum_WhiteTravertine", mat_trav, smooth=False, box_uv_scale=0.06)
    obj_dome = finish_bm(bm_dome, "Forum_WhiteMarbleDome", mat_dome, smooth=False)
    for p in obj_dome.data.polygons:
        if p.center.z > 30.9:
            p.use_smooth = True
    finish_bm(bm_gran, "Forum_GranitePlinth", mat_gran, smooth=False, box_uv_scale=0.08)
    finish_bm(bm_ganch, "Forum_GanchFrieze", mat_ganch, smooth=False)
    finish_bm(bm_turq, "Forum_TurquoiseCollar", mat_turq, smooth=True)
    finish_bm(bm_gls, "Forum_Glass", mat_glass, smooth=False)
    finish_bm(bm_gold, "Forum_Gold", mat_gold, smooth=True)

    export_glb("forum_palace.glb")


if __name__ == "__main__":
    build_hotel_uzbekistan()
    build_temurids_museum()
    build_forum_palace()
    print("[landmarks_east] all 3 Amir Temur East landmarks complete.")
