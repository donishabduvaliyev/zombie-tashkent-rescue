"""
Headless Blender 5.3.0 generator for Tashkent City Finance Center & State Conservatory:
  1. finance_center_tc.glb   (~90m E-W x 36m N-S x ~98m tall, sleek triple-massing complex)
  2. state_conservatory.glb  (~124m E-W x 152m N-S x ~26m tall, white Uzbek neoclassical conservatory)

Run:
  /opt/homebrew/bin/blender --background --python pipeline/landmarks_tc_finance_conservatory.py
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
    raise FileNotFoundError(f"Missing texture: {filename}")


def make_mat(name, color=(0.90, 0.88, 0.84, 1.0), roughness=0.70, metallic=0.0,
             tex_diff=None, tex_nor=None, tex_rough=None, tex_metal=None,
             nor_strength=0.65, emission=None, emission_strength=0.0,
             uv_scale=(1.0, 1.0)):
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
    if tex_diff or tex_nor or tex_rough or tex_metal:
        tex_coord = nt.nodes.new("ShaderNodeTexCoord")
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
        nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    # Connect 512px JPEG ShaderNodeTexImage directly (no Mix/Math nodes!)
    if tex_diff:
        p = _load_tex_path(tex_diff)
        img = bpy.data.images.load(p, check_existing=True)
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])

    if tex_rough:
        p = _load_tex_path(tex_rough)
        img = bpy.data.images.load(p, check_existing=True)
        img.colorspace_settings.name = "Non-Color"
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        nt.links.new(node.outputs["Color"], bsdf.inputs["Roughness"])

    if tex_metal:
        p = _load_tex_path(tex_metal)
        img = bpy.data.images.load(p, check_existing=True)
        img.colorspace_settings.name = "Non-Color"
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        nt.links.new(node.outputs["Color"], bsdf.inputs["Metallic"])

    if tex_nor:
        p = _load_tex_path(tex_nor)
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


def apply_box_uv(bm, scale=0.10):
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


def add_rect_uv_face(bm, uv_layer, p0, p1, p2, p3, u0=0.0, v0=0.0, u1=1.0, v1=1.0):
    verts = [bm.verts.new(p) for p in (p0, p1, p2, p3)]
    f = bm.faces.new(verts)
    assign_quad_uv(f, uv_layer, u0, v0, u1, v1)
    return f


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
    rot = (
        Matrix.Rotation(rot_z, 4, "Z")
        @ Matrix.Rotation(rot_y, 4, "Y")
        @ Matrix.Rotation(rot_x, 4, "X")
    )
    m = Matrix.Translation((cx, cy, cz)) @ rot @ Matrix.Diagonal((sx, sy, sz, 1.0))
    return bmesh.ops.create_cube(bm, size=1.0, matrix=m)["verts"]


def add_box_uv(bm, uv_layer, cx, cy, cz, sx, sy, sz, uv_scale=0.10, rot_z=0.0):
    """Box with explicit box-projected UVs on only its newly created faces."""
    before = set(bm.faces)
    add_box(bm, cx, cy, cz, sx, sy, sz, rot_z=rot_z)
    for f in bm.faces:
        if f in before:
            continue
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * uv_scale, co.y * uv_scale)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * uv_scale, co.z * uv_scale)
            else:
                loop[uv_layer].uv = (co.x * uv_scale, co.z * uv_scale)


def add_bar_between(bm, p0, p1, w, d):
    """Creates a slim oriented structural bar/fin between p0 and p1."""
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
    rot = Matrix((
        (x_axis.x, y_axis.x, z_axis.x, 0.0),
        (x_axis.y, y_axis.y, z_axis.y, 0.0),
        (x_axis.z, y_axis.z, z_axis.z, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    ))
    mid = (p0 + p1) * 0.5
    m = Matrix.Translation(mid) @ rot @ Matrix.Diagonal((w, d, length, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def add_cyl(bm, cx, cy, cz, r_bot, r_top, h, segs=16, cap=True, rot_z=0.0):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, "Z")
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=h,
        matrix=m,
    )


def add_cyl_uv_band(bm, uv_layer, cx, cy, r_bot, r_top, z0, z1, segs=40,
                    u_tiles=8.0, v_tiles=1.0, v0=0.0, v1=1.0):
    bot_ring, top_ring = [], []
    for i in range(segs):
        a = (i / segs) * math.pi * 2.0
        ca, sa = math.cos(a), math.sin(a)
        bot_ring.append(bm.verts.new((cx + ca * r_bot, cy + sa * r_bot, z0)))
        top_ring.append(bm.verts.new((cx + ca * r_top, cy + sa * r_top, z1)))
    for i in range(segs):
        inext = (i + 1) % segs
        f = bm.faces.new((bot_ring[i], bot_ring[inext], top_ring[inext], top_ring[i]))
        u0 = (i / segs) * u_tiles
        u1 = ((i + 1) / segs) * u_tiles
        assign_quad_uv(f, uv_layer, u0, v0 * v_tiles, u1, v1 * v_tiles)


def add_fluted_column(bm_shaft, bm_trim, cx, cy, z0, z1,
                      r_bot=0.72, r_top=0.60, flutes=12, segs=16,
                      shaft_rings=3, base_h=1.05, cap_h=1.20,
                      rot_z=0.0, add_pedestal=True):
    """Neoclassical fluted Corinthian-inspired column with Attic base & bell capital."""
    if add_pedestal:
        pl = r_bot * 2.55
        add_box(bm_trim, cx, cy, z0 + base_h * 0.28, pl, pl, base_h * 0.56, rot_z=rot_z)
        add_cyl(bm_trim, cx, cy, z0 + base_h * 0.68, r_bot * 1.32, r_bot * 1.18, base_h * 0.24, segs=12)
        add_cyl(bm_trim, cx, cy, z0 + base_h * 0.90, r_bot * 1.18, r_bot * 1.06, base_h * 0.20, segs=12)
    else:
        add_cyl(bm_trim, cx, cy, z0 + base_h * 0.50, r_bot * 1.24, r_bot * 1.06, base_h, segs=12)

    sz0 = z0 + base_h
    sz1 = z1 - cap_h
    rings = []
    for ri in range(shaft_rings + 1):
        t = ri / shaft_rings
        z = sz0 + (sz1 - sz0) * t
        entasis = 1.0 + 0.042 * math.sin(t * math.pi)
        rb = (r_bot * (1.0 - t) + r_top * t) * entasis
        ring = []
        for si in range(segs):
            th = (si / segs) * math.pi * 2.0 + rot_z
            flute_mod = 1.0 - 0.055 * (0.5 - 0.5 * math.cos(flutes * th))
            rr = rb * flute_mod
            ring.append(bm_shaft.verts.new((cx + math.cos(th) * rr, cy + math.sin(th) * rr, z)))
        rings.append(ring)
    for ri in range(shaft_rings):
        for si in range(segs):
            sn = (si + 1) % segs
            bm_shaft.faces.new((rings[ri][si], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][si]))

    # Necking ring, bell capital & abacus
    add_cyl(bm_trim, cx, cy, sz1 + cap_h * 0.14, r_top * 1.14, r_top * 1.08, cap_h * 0.20, segs=12)
    add_cyl(bm_trim, cx, cy, sz1 + cap_h * 0.50, r_top * 1.04, r_top * 1.48, cap_h * 0.54, segs=12)
    ab_w = r_top * 2.75
    add_box(bm_trim, cx, cy, sz1 + cap_h * 0.88, ab_w, ab_w, cap_h * 0.26, rot_z=rot_z)


def add_frieze_wrap(bm, uv_layer, hx, hy, z0, z1, cx=0.0, cy=0.0, tile_len=7.5):
    """Wraps a continuous ganch ornamental frieze around a rectangular perimeter."""
    w = hx * 2.0
    d = hy * 2.0
    u_x = max(1.0, round(w / tile_len))
    u_y = max(1.0, round(d / tile_len))
    # South (-Y)
    add_rect_uv_face(
        bm, uv_layer,
        (cx - hx, cy - hy, z0), (cx + hx, cy - hy, z0),
        (cx + hx, cy - hy, z1), (cx - hx, cy - hy, z1),
        0.0, 0.0, u_x, 1.0,
    )
    # North (+Y)
    add_rect_uv_face(
        bm, uv_layer,
        (cx + hx, cy + hy, z0), (cx - hx, cy + hy, z0),
        (cx - hx, cy + hy, z1), (cx + hx, cy + hy, z1),
        0.0, 0.0, u_x, 1.0,
    )
    # West (-X)
    add_rect_uv_face(
        bm, uv_layer,
        (cx - hx, cy + hy, z0), (cx - hx, cy - hy, z0),
        (cx - hx, cy - hy, z1), (cx - hx, cy + hy, z1),
        0.0, 0.0, u_y, 1.0,
    )
    # East (+X)
    add_rect_uv_face(
        bm, uv_layer,
        (cx + hx, cy - hy, z0), (cx + hx, cy + hy, z0),
        (cx + hx, cy + hy, z1), (cx + hx, cy - hy, z1),
        0.0, 0.0, u_y, 1.0,
    )


def add_wall_strip(bm, uv_layer, p0, p1, z0, z1, u_scale=1.0, v_scale=1.0, u0=0.0, v0=0.0):
    """Single outward-oriented vertical quad from p0 -> p1 (XY), z0 -> z1."""
    vec = Vector((p1[0] - p0[0], p1[1] - p0[1], 0.0))
    ln = vec.length
    u1 = u0 + ln * u_scale
    v1 = v0 + (z1 - z0) * v_scale
    add_rect_uv_face(
        bm, uv_layer,
        (p0[0], p0[1], z0), (p1[0], p1[1], z0),
        (p1[0], p1[1], z1), (p0[0], p0[1], z1),
        u0, v0, u1, v1,
    )


def ground_scene_to_zero():
    min_z = float("inf")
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
    bpy.ops.object.select_all(action="SELECT")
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
    print(f"[tc_fin_cons] exported {filename} ({sz_kb:.1f} KB)")


# ---------------------------------------------------------------------------
# 1. Tashkent City Finance Center (~90m E-W x 36m N-S x ~98m tall)
#    Sleek triple-massing glass-and-travertine financial complex
#    (Uzpromstroybank / Asakabank / Aloqabank inspired skyline silhouette)
# ---------------------------------------------------------------------------
def _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office,
                            cx, cy, hx, hy, z0, z1, office_x_bands=()):
    """Creates a clean architectural curtain-wall tower volume with optional
    contrasting office-masonry core strips along specified X fractions."""
    # Roof cap on glass core
    top_v = [
        bm_glass.verts.new((cx - hx, cy - hy, z1)),
        bm_glass.verts.new((cx + hx, cy - hy, z1)),
        bm_glass.verts.new((cx + hx, cy + hy, z1)),
        bm_glass.verts.new((cx - hx, cy + hy, z1)),
    ]
    f_top = bm_glass.faces.new(top_v)
    assign_quad_uv(f_top, uv_glass, 0.0, 0.0, hx * 0.14, hy * 0.14)

    g_u, g_v = 0.088, 0.082
    o_u, o_v = 0.068, 0.058

    def _split_face_x(y_val, sign_y):
        # Build segments along x from cx-hx to cx+hx
        cuts = sorted({cx - hx, cx + hx} | {cx + hx * f for pair in office_x_bands for f in pair})
        for i in range(len(cuts) - 1):
            x0, x1 = cuts[i], cuts[i + 1]
            xm_norm = ((x0 + x1) * 0.5 - cx) / hx
            is_office = any(a <= xm_norm <= b for a, b in office_x_bands)
            if sign_y < 0:
                p0, p1 = (x0, y_val), (x1, y_val)
            else:
                p0, p1 = (x1, y_val), (x0, y_val)
            if is_office:
                add_wall_strip(bm_office, uv_office, p0, p1, z0, z1, u_scale=o_u, v_scale=o_v)
            else:
                add_wall_strip(bm_glass, uv_glass, p0, p1, z0, z1, u_scale=g_u, v_scale=g_v)

    _split_face_x(cy - hy, -1)
    _split_face_x(cy + hy, 1)

    # East & West flanks: glass center with subtle recessed office vertical band
    for side_x, sgn in ((cx - hx, -1), (cx + hx, 1)):
        ys = [cy - hy, cy - hy * 0.34, cy + hy * 0.34, cy + hy]
        for i in range(3):
            y0, y1 = ys[i], ys[i + 1]
            p0, p1 = ((side_x, y1), (side_x, y0)) if sgn < 0 else ((side_x, y0), (side_x, y1))
            if i == 1 and office_x_bands:
                add_wall_strip(bm_office, uv_office, p0, p1, z0, z1, u_scale=o_u, v_scale=o_v)
            else:
                add_wall_strip(bm_glass, uv_glass, p0, p1, z0, z1, u_scale=g_u, v_scale=g_v)


def _add_tower_spandrels_and_fins(bm_trav, bm_metal, bm_dark,
                                  cx, cy, hx, hy, z0, z1,
                                  floor_step=4.4, n_fins_x=6, n_fins_y=5,
                                  fin_depth=0.92, fin_w=0.68,
                                  include_diagrid=True, diag_levels=()):
    """Crisp horizontal floor-edge spandrels, vertical travertine/metal fins,
    and diagonal chevron bracing fins."""
    # Horizontal travertine/metal floor edge bands
    z = z0
    idx = 0
    while z <= z1 + 0.05:
        h_band = 0.72 if (idx % 4 == 0) else 0.42
        bm_b = bm_trav if (idx % 2 == 0) else bm_dark
        proj = 0.46 if (idx % 4 == 0) else 0.28
        # Perimeter hollow frame (4 bars so zero z-fighting with glass interior)
        add_box(bm_b, cx, cy - hy - proj * 0.4, z, hx * 2.0 + proj * 1.6, proj, h_band)
        add_box(bm_b, cx, cy + hy + proj * 0.4, z, hx * 2.0 + proj * 1.6, proj, h_band)
        add_box(bm_b, cx - hx - proj * 0.4, cy, z, proj, hy * 2.0 + proj * 0.4, h_band)
        add_box(bm_b, cx + hx + proj * 0.4, cy, z, proj, hy * 2.0 + proj * 0.4, h_band)
        z += floor_step
        idx += 1

    # Corner chamfered mega-piers in travertine
    h_tot = z1 - z0
    zc = (z0 + z1) * 0.5
    for sx in (-1, 1):
        for sy in (-1, 1):
            px = cx + sx * (hx + 0.12)
            py = cy + sy * (hy + 0.12)
            add_box(bm_trav, px, py, zc, 1.55, 1.55, h_tot + 0.4, rot_z=math.pi * 0.25)
            # Crisp thin metal corner reveal blade
            add_box(bm_metal, cx + sx * (hx + 0.58), cy + sy * (hy + 0.58), zc, 0.22, 0.52, h_tot + 0.6, rot_z=math.pi * 0.25)

    # Vertical structural travertine & champagne-metal fins along South/North facades
    for i in range(n_fins_x):
        t = -0.82 + 1.64 * (i / max(1, n_fins_x - 1))
        fx = cx + t * hx
        is_major = (i == 0 or i == n_fins_x - 1 or i == n_fins_x // 2 or (n_fins_x % 2 == 0 and i == n_fins_x // 2 - 1))
        bm_f = bm_trav if is_major else bm_metal
        w = fin_w if is_major else fin_w * 0.48
        d = fin_depth if is_major else fin_depth * 0.62
        for sy in (-1, 1):
            fy = cy + sy * (hy + d * 0.42)
            add_box(bm_f, fx, fy, zc, w, d, h_tot + 0.35)

    # Vertical structural fins along East/West flanks
    for i in range(n_fins_y):
        t = -0.78 + 1.56 * (i / max(1, n_fins_y - 1))
        fy = cy + t * hy
        is_major = (i == 0 or i == n_fins_y - 1)
        bm_f = bm_trav if is_major else bm_metal
        w = fin_w * 0.90 if is_major else fin_w * 0.44
        d = fin_depth * 0.85 if is_major else fin_depth * 0.58
        for sx in (-1, 1):
            fx = cx + sx * (hx + d * 0.42)
            add_box(bm_f, fx, fy, zc, d, w, h_tot + 0.35)

    # Signature contemporary diagonal bracing fins snapped cleanly to major fin grid
    if include_diagrid:
        fin_xs = [cx + (-0.82 + 1.64 * (i / max(1, n_fins_x - 1))) * hx for i in range(n_fins_x)]
        fin_ys = [cy + (-0.78 + 1.56 * (i / max(1, n_fins_y - 1))) * hy for i in range(n_fins_y)]
        for za, zb in diag_levels:
            if zb > z1 + 0.5 or za < z0 - 0.5:
                continue
            for sy in (-1, 1):
                fy = cy + sy * (hy + fin_depth * 0.50)
                # Crisp single chevron V-pair snapping cleanly between outer & center fins
                x_l = fin_xs[0]
                x_m = fin_xs[len(fin_xs) // 2]
                x_r = fin_xs[-1]
                add_bar_between(bm_metal, Vector((x_l, fy, za)), Vector((x_m, fy, zb)), 0.36, 0.44)
                add_bar_between(bm_metal, Vector((x_m, fy, zb)), Vector((x_r, fy, za)), 0.36, 0.44)
            for sx in (-1, 1):
                fx = cx + sx * (hx + fin_depth * 0.46)
                y_l = fin_ys[0]
                y_r = fin_ys[-1]
                add_bar_between(bm_metal, Vector((fx, y_l, za)), Vector((fx, y_r, zb)), 0.38, 0.32)
                add_bar_between(bm_metal, Vector((fx, y_r, za)), Vector((fx, y_l, zb)), 0.38, 0.32)


def _add_crown_light_ring(bm_light, bm_dark, cx, cy, hx, hy, z, h=0.62):
    """Illuminated architectural LED parapet band recessed inside dark trim rails."""
    add_box(bm_light, cx, cy - hy - 0.16, z, hx * 2.0 + 0.55, 0.34, h)
    add_box(bm_light, cx, cy + hy + 0.16, z, hx * 2.0 + 0.55, 0.34, h)
    add_box(bm_light, cx - hx - 0.16, cy, z, 0.34, hy * 2.0 + 0.55, h)
    add_box(bm_light, cx + hx + 0.16, cy, z, 0.34, hy * 2.0 + 0.55, h)
    for dz in (-h * 0.62, h * 0.62):
        add_box(bm_dark, cx, cy - hy - 0.24, z + dz, hx * 2.0 + 0.85, 0.46, 0.22)
        add_box(bm_dark, cx, cy + hy + 0.24, z + dz, hx * 2.0 + 0.85, 0.46, 0.22)
        add_box(bm_dark, cx - hx - 0.24, cy, z + dz, 0.46, hy * 2.0 + 0.85, 0.22)
        add_box(bm_dark, cx + hx + 0.24, cy, z + dz, 0.46, hy * 2.0 + 0.85, 0.22)


def _add_skybridge(bm_glass, uv_glass, bm_dark, bm_metal, bm_light, x0, x1, y_half, z0, z1):
    cx = (x0 + x1) * 0.5
    span = x1 - x0
    zc = (z0 + z1) * 0.5
    h = z1 - z0
    # Glass skybridge envelope
    for sy in (-1, 1):
        p0, p1 = ((x0, -y_half), (x1, -y_half)) if sy < 0 else ((x1, y_half), (x0, y_half))
        add_wall_strip(bm_glass, uv_glass, p0, p1, z0 + 0.35, z1 - 0.35, u_scale=0.14, v_scale=0.16)
    # Bottom & top deck slabs
    add_box(bm_dark, cx, 0.0, z0 + 0.22, span + 0.4, y_half * 2.0 + 0.55, 0.48)
    add_box(bm_dark, cx, 0.0, z1 - 0.22, span + 0.4, y_half * 2.0 + 0.55, 0.48)
    # Truss diagonal chords on S/N sides
    for sy in (-1, 1):
        fy = sy * (y_half + 0.22)
        add_bar_between(bm_metal, Vector((x0, fy, z0 + 0.35)), Vector((cx, fy, z1 - 0.35)), 0.26, 0.26)
        add_bar_between(bm_metal, Vector((cx, fy, z1 - 0.35)), Vector((x1, fy, z0 + 0.35)), 0.26, 0.26)
        add_box(bm_light, cx, sy * (y_half + 0.28), z0 + 0.50, span - 0.2, 0.16, 0.18)


def build_finance_center_tc():
    clear_scene()

    # Strictly 8 materials (<= 8)
    mat_trav = make_mat(
        "FC_Travertine", (0.90, 0.87, 0.80, 1.0), roughness=0.62,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", tex_rough="stone_rough.jpg",
        nor_strength=0.58, uv_scale=(1.0, 1.0),
    )
    mat_glass = make_mat(
        "FC_CurtainGlass", (0.45, 0.58, 0.68, 1.0), roughness=0.14, metallic=0.80,
        tex_diff="acg_glass_diff.jpg", tex_nor="acg_glass_nor.jpg",
        tex_rough="acg_glass_rough.jpg", tex_metal="acg_glass_metal.jpg",
        nor_strength=0.45, uv_scale=(1.0, 1.0),
    )
    mat_office = make_mat(
        "FC_OfficeWall", (0.64, 0.59, 0.54, 1.0), roughness=0.48, metallic=0.22,
        tex_diff="acg_office_diff.jpg", tex_nor="acg_office_nor.jpg",
        tex_rough="acg_office_rough.jpg", tex_metal="acg_office_metal.jpg",
        nor_strength=0.55, uv_scale=(1.0, 1.0),
    )
    mat_shop = make_mat(
        "FC_Shopfront", (0.38, 0.42, 0.46, 1.0), roughness=0.28, metallic=0.35,
        tex_diff="shopfront_diff.jpg", tex_nor="shopfront_nor.jpg", tex_rough="shopfront_rough.jpg",
        nor_strength=0.40, uv_scale=(1.0, 1.0),
    )
    mat_dark = make_mat("FC_DarkMetal", (0.14, 0.16, 0.19, 1.0), roughness=0.32, metallic=0.84)
    mat_metal = make_mat("FC_ChampagneFin", (0.72, 0.67, 0.56, 1.0), roughness=0.28, metallic=0.82)
    mat_granite = make_mat("FC_GraniteBase", (0.21, 0.21, 0.23, 1.0), roughness=0.52, metallic=0.04)
    mat_light = make_mat(
        "FC_CrownLight", (0.92, 0.97, 1.0, 1.0), roughness=0.20, metallic=0.0,
        emission=(0.82, 0.94, 1.0, 1.0), emission_strength=3.8,
    )

    bm_trav = bmesh.new()
    bm_glass = bmesh.new()
    bm_office = bmesh.new()
    bm_shop = bmesh.new()
    bm_dark = bmesh.new()
    bm_metal = bmesh.new()
    bm_gran = bmesh.new()
    bm_light = bmesh.new()

    uv_glass = ensure_uv_layer(bm_glass)
    uv_office = ensure_uv_layer(bm_office)
    uv_shop = ensure_uv_layer(bm_shop)

    # --- Ground Plinth & Shared Colonnaded Travertine Podium (90m x 36m x 11.4m) ---
    add_box(bm_gran, 0.0, 0.0, 0.35, 90.0, 36.0, 0.70)
    # Recessed granite curb trim around lobby
    add_box(bm_gran, 0.0, -17.4, 0.78, 88.2, 1.2, 0.22)
    add_box(bm_gran, 0.0, 17.4, 0.78, 88.2, 1.2, 0.22)

    # Recessed Ground + Mezzanine Lobby Core (shopfront bays mapped 1:1 per bay!)
    lob_hx, lob_hy = 41.2, 14.8
    lob_z0, lob_z1 = 0.70, 9.60
    # Upper recessed curtain wall mezzanine above shopfronts (5.6 -> 9.6)
    add_wall_strip(bm_glass, uv_glass, (-lob_hx, -lob_hy), (lob_hx, -lob_hy), 5.65, lob_z1, 0.09, 0.12)
    add_wall_strip(bm_glass, uv_glass, (lob_hx, lob_hy), (-lob_hx, lob_hy), 5.65, lob_z1, 0.09, 0.12)
    add_wall_strip(bm_glass, uv_glass, (-lob_hx, lob_hy), (-lob_hx, -lob_hy), 5.65, lob_z1, 0.09, 0.12)
    add_wall_strip(bm_glass, uv_glass, (lob_hx, -lob_hy), (lob_hx, lob_hy), 5.65, lob_z1, 0.09, 0.12)

    # Shopfront bays (0.70 -> 5.65)
    n_ew_bays = 12
    bw_ew = (lob_hx * 2.0) / n_ew_bays
    for i in range(n_ew_bays):
        xa = -lob_hx + i * bw_ew
        xb = xa + bw_ew
        add_rect_uv_face(bm_shop, uv_shop, (xa, -lob_hy, lob_z0), (xb, -lob_hy, lob_z0), (xb, -lob_hy, 5.65), (xa, -lob_hy, 5.65), 0.0, 0.0, 1.0, 1.0)
        add_rect_uv_face(bm_shop, uv_shop, (xb, lob_hy, lob_z0), (xa, lob_hy, lob_z0), (xa, lob_hy, 5.65), (xb, lob_hy, 5.65), 0.0, 0.0, 1.0, 1.0)
    n_ns_bays = 4
    bw_ns = (lob_hy * 2.0) / n_ns_bays
    for i in range(n_ns_bays):
        ya = -lob_hy + i * bw_ns
        yb = ya + bw_ns
        add_rect_uv_face(bm_shop, uv_shop, (-lob_hx, yb, lob_z0), (-lob_hx, ya, lob_z0), (-lob_hx, ya, 5.65), (-lob_hx, yb, 5.65), 0.0, 0.0, 1.0, 1.0)
        add_rect_uv_face(bm_shop, uv_shop, (lob_hx, ya, lob_z0), (lob_hx, yb, lob_z0), (lob_hx, yb, 5.65), (lob_hx, ya, 5.65), 0.0, 0.0, 1.0, 1.0)

    # Mezzanine slab beam between shopfront and upper lobby glass
    add_box(bm_dark, 0.0, -lob_hy - 0.16, 5.65, lob_hx * 2.0 + 0.4, 0.42, 0.36)
    add_box(bm_dark, 0.0, lob_hy + 0.16, 5.65, lob_hx * 2.0 + 0.4, 0.42, 0.36)
    add_box(bm_dark, -lob_hx - 0.16, 0.0, 5.65, 0.42, lob_hy * 2.0 + 0.4, 0.36)
    add_box(bm_dark, lob_hx + 0.16, 0.0, 5.65, 0.42, lob_hy * 2.0 + 0.4, 0.36)

    # Monumental travertine podium colonnade piers ringing all 4 sides
    pod_hx, pod_hy = 44.2, 17.2
    for i in range(17):
        px = -pod_hx + 0.8 + i * ((pod_hx * 2.0 - 1.6) / 16.0)
        # Clear central grand entrance canopy bay (16.8m wide canopy fits cleanly between piers!)
        if abs(px) < 9.2:
            continue
        for sy in (-1, 1):
            py = sy * (pod_hy - 0.65)
            add_box(bm_trav, px, py, 5.20, 1.25, 1.35, 9.0)
            add_box(bm_gran, px, py, 1.15, 1.42, 1.52, 0.90)
            add_box(bm_metal, px, sy * (pod_hy + 0.10), 5.20, 0.24, 0.22, 8.8)

    for i in range(6):
        py = -pod_hy + 4.4 + i * ((pod_hy * 2.0 - 8.8) / 5.0)
        for sx in (-1, 1):
            px = sx * (pod_hx - 0.65)
            add_box(bm_trav, px, py, 5.20, 1.35, 1.25, 9.0)
            add_box(bm_gran, px, py, 1.15, 1.52, 1.42, 0.90)
            add_box(bm_metal, sx * (pod_hx + 0.10), py, 5.20, 0.22, 0.24, 8.8)

    # Podium Entablature Roof Slab & Parapet Terrace (9.6 -> 11.4m)
    add_box(bm_trav, 0.0, 0.0, 10.50, 89.2, 35.2, 1.85)
    add_box(bm_dark, 0.0, 0.0, 11.55, 89.6, 35.6, 0.34)
    # Thin illuminated soffit accent strip under South/North podium cornice
    add_box(bm_light, 0.0, -17.32, 9.56, 86.4, 0.24, 0.16)
    add_box(bm_light, 0.0, 17.32, 9.56, 86.4, 0.24, 0.16)
    # Podium perimeter glass balustrade
    for sy in (-1, 1):
        add_box(bm_metal, 0.0, sy * 17.55, 12.68, 89.0, 0.20, 0.18)
        p0, p1 = ((-44.3, -17.55), (44.3, -17.55)) if sy < 0 else ((44.3, 17.55), (-44.3, 17.55))
        add_wall_strip(bm_glass, uv_glass, p0, p1, 11.72, 12.62, 0.16, 0.5)

    # Grand Cantilevered Entrance Canopies (South facing park + North boulevard)
    for sy in (-1, 1):
        cy_can = sy * 16.9
        add_box(bm_dark, 0.0, cy_can, 6.25, 16.8, 3.6, 0.42)
        add_box(bm_metal, 0.0, sy * 18.0, 6.32, 17.0, 0.26, 0.30)
        add_box(bm_light, 0.0, sy * 17.1, 6.02, 15.6, 0.28, 0.10)
        # Diagonal steel tension rods anchoring canopy to entablature
        for tx in (-6.6, -2.2, 2.2, 6.6):
            add_bar_between(
                bm_metal,
                Vector((tx, sy * 15.2, 9.55)),
                Vector((tx, sy * 17.7, 6.45)),
                0.16, 0.16,
            )

    # --- Triple Stepped Towers rising from Shared Podium (z = 11.4m upward) ---
    # 1) WEST TOWER (Asakabank-inspired): x in [-42.6, -18.4] (24.2m), peak 74.0m
    w_cx, w_cy, w_hx, w_hy = -30.5, 0.0, 12.1, 14.4
    _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office, w_cx, w_cy, w_hx, w_hy, 11.4, 65.6, office_x_bands=[(-0.56, -0.22)])
    _add_tower_spandrels_and_fins(
        bm_trav, bm_metal, bm_dark, w_cx, w_cy, w_hx, w_hy, 11.4, 65.6,
        floor_step=4.5, n_fins_x=6, n_fins_y=5, fin_depth=0.92, fin_w=0.68,
        include_diagrid=True, diag_levels=[(11.4, 24.9), (38.4, 51.9)],
    )
    # West stepped setback crown (65.6 -> 72.8m) + parapet fin frame (74.0m)
    _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office, w_cx, w_cy, w_hx - 2.2, w_hy - 2.2, 65.6, 72.2)
    _add_tower_spandrels_and_fins(
        bm_trav, bm_metal, bm_dark, w_cx, w_cy, w_hx - 2.2, w_hy - 2.2, 65.6, 72.8,
        floor_step=3.4, n_fins_x=4, n_fins_y=4, fin_depth=0.72, fin_w=0.56, include_diagrid=False,
    )
    _add_crown_light_ring(bm_light, bm_dark, w_cx, w_cy, w_hx, w_hy, 65.8, h=0.56)
    _add_crown_light_ring(bm_light, bm_dark, w_cx, w_cy, w_hx - 2.2, w_hy - 2.2, 72.7, h=0.64)
    add_box(bm_dark, w_cx, w_cy, 73.1, 12.6, 11.4, 1.8)
    add_box(bm_metal, w_cx, w_cy - 5.9, 73.4, 12.8, 0.25, 1.2)

    # 2) CENTER HERO TOWER (Uzpromstroybank-inspired): x in [-14.4, 14.4] (28.8m), peak 98.0m
    c_cx, c_cy, c_hx, c_hy = 0.0, 0.0, 14.4, 15.6
    # Lower shaft (11.4 -> 52.0m)
    _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office, c_cx, c_cy, c_hx, c_hy, 11.4, 52.0, office_x_bands=[(-0.34, 0.34)])
    _add_tower_spandrels_and_fins(
        bm_trav, bm_metal, bm_dark, c_cx, c_cy, c_hx, c_hy, 11.4, 52.0,
        floor_step=4.5, n_fins_x=7, n_fins_y=5, fin_depth=1.05, fin_w=0.78,
        include_diagrid=True, diag_levels=[(11.4, 24.9), (33.9, 47.4)],
    )
    # Recessed sculptural sky-lounge notch (52.0 -> 56.4m)
    _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office, c_cx, c_cy, c_hx - 1.5, c_hy - 1.5, 52.0, 56.4)
    _add_crown_light_ring(bm_light, bm_dark, c_cx, c_cy, c_hx - 1.35, c_hy - 1.35, 55.6, h=0.46)
    # Sky-lounge perimeter mega-columns passing straight through notch
    for sx in (-1, 1):
        for sy in (-1, 1):
            add_box(bm_trav, sx * (c_hx - 0.1), sy * (c_hy - 0.1), 54.2, 1.55, 1.55, 4.6, rot_z=math.pi * 0.25)

    # Upper shaft (56.4 -> 84.8m)
    _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office, c_cx, c_cy, c_hx, c_hy, 56.4, 84.8, office_x_bands=[(-0.22, 0.22)])
    _add_tower_spandrels_and_fins(
        bm_trav, bm_metal, bm_dark, c_cx, c_cy, c_hx, c_hy, 56.4, 84.8,
        floor_step=4.5, n_fins_x=7, n_fins_y=5, fin_depth=1.05, fin_w=0.78,
        include_diagrid=True, diag_levels=[(60.9, 74.4)],
    )
    # Hero upper setback sky-crown (84.8 -> 94.8m)
    _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office, c_cx, c_cy, c_hx - 2.6, c_hy - 2.6, 84.8, 94.4)
    _add_tower_spandrels_and_fins(
        bm_trav, bm_metal, bm_dark, c_cx, c_cy, c_hx - 2.6, c_hy - 2.6, 84.8, 94.6,
        floor_step=3.2, n_fins_x=5, n_fins_y=4, fin_depth=0.80, fin_w=0.62, include_diagrid=False,
    )
    # Sculptural inward-curving mega-fin crown shoulders on Center tower
    for fx in (-8.2, 0.0, 8.2):
        for sy in (-1, 1):
            add_bar_between(
                bm_trav,
                Vector((fx, sy * (c_hy + 0.35), 84.6)),
                Vector((fx * 0.72, sy * (c_hy - 2.2), 95.8)),
                1.05, 1.15,
            )
            add_bar_between(
                bm_light,
                Vector((fx, sy * (c_hy + 0.92), 85.2)),
                Vector((fx * 0.72, sy * (c_hy - 1.55), 95.6)),
                0.22, 0.16,
            )
    # Center Double Crown Light Rings + Mechanical Screen Cap (peak ~98.0m)
    _add_crown_light_ring(bm_light, bm_dark, c_cx, c_cy, c_hx, c_hy, 84.8, h=0.68)
    _add_crown_light_ring(bm_light, bm_dark, c_cx, c_cy, c_hx - 2.5, c_hy - 2.5, 94.6, h=0.76)
    add_box(bm_dark, c_cx, c_cy, 95.8, 16.4, 15.2, 2.8)
    add_box(bm_metal, c_cx, c_cy, 97.3, 17.0, 15.8, 0.36)
    # Twin slender rooftop beacon masts peaking at z = 98.0m
    for bx in (-4.8, 4.8):
        add_cyl(bm_metal, bx, 0.0, 97.65, 0.18, 0.10, 0.70, segs=10)
        add_cyl(bm_light, bx, 0.0, 97.92, 0.12, 0.08, 0.16, segs=8)

    # 3) EAST TOWER (Aloqabank-inspired): x in [18.4, 42.6] (24.2m), peak 61.5m
    e_cx, e_cy, e_hx, e_hy = 30.5, 0.0, 12.1, 14.4
    _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office, e_cx, e_cy, e_hx, e_hy, 11.4, 54.6, office_x_bands=[(0.22, 0.56)])
    _add_tower_spandrels_and_fins(
        bm_trav, bm_metal, bm_dark, e_cx, e_cy, e_hx, e_hy, 11.4, 54.6,
        floor_step=4.5, n_fins_x=6, n_fins_y=5, fin_depth=0.92, fin_w=0.68,
        include_diagrid=True, diag_levels=[(20.4, 33.9)],
    )
    # East stepped upper terrace & crown (54.6 -> 61.5m)
    _add_curtain_tower_core(bm_glass, uv_glass, bm_office, uv_office, e_cx, e_cy, e_hx - 2.3, e_hy - 2.3, 54.6, 60.4)
    _add_tower_spandrels_and_fins(
        bm_trav, bm_metal, bm_dark, e_cx, e_cy, e_hx - 2.3, e_hy - 2.3, 54.6, 60.8,
        floor_step=3.1, n_fins_x=4, n_fins_y=4, fin_depth=0.72, fin_w=0.56, include_diagrid=False,
    )
    _add_crown_light_ring(bm_light, bm_dark, e_cx, e_cy, e_hx, e_hy, 54.7, h=0.56)
    _add_crown_light_ring(bm_light, bm_dark, e_cx, e_cy, e_hx - 2.3, e_hy - 2.3, 60.7, h=0.62)
    add_box(bm_dark, e_cx, e_cy, 61.1, 11.8, 10.6, 0.9)

    # --- Sculptural Glazed Skybridges linking the 3 Towers ---
    _add_skybridge(bm_glass, uv_glass, bm_dark, bm_metal, bm_light, -18.4, -14.4, 5.2, 33.4, 38.2)
    _add_skybridge(bm_glass, uv_glass, bm_dark, bm_metal, bm_light, -18.4, -14.4, 4.4, 56.8, 61.0)
    _add_skybridge(bm_glass, uv_glass, bm_dark, bm_metal, bm_light, 14.4, 18.4, 5.2, 24.8, 29.6)
    _add_skybridge(bm_glass, uv_glass, bm_dark, bm_metal, bm_light, 14.4, 18.4, 4.4, 46.8, 51.0)

    finish_bm(bm_trav, "FC_Travertine", mat_trav, smooth=False, box_uv_scale=0.075)
    finish_bm(bm_glass, "FC_CurtainGlass", mat_glass, smooth=False)
    finish_bm(bm_office, "FC_OfficeWall", mat_office, smooth=False)
    finish_bm(bm_shop, "FC_Shopfront", mat_shop, smooth=False)
    finish_bm(bm_dark, "FC_DarkMetal", mat_dark, smooth=False)
    finish_bm(bm_metal, "FC_ChampagneFin", mat_metal, smooth=False)
    finish_bm(bm_gran, "FC_GraniteBase", mat_granite, smooth=False)
    finish_bm(bm_light, "FC_CrownLight", mat_light, smooth=False)

    export_glb("finance_center_tc.glb")


# ---------------------------------------------------------------------------
# 2. State Conservatory of Uzbekistan (~124m E-W x 152m N-S x ~26m tall)
#    White Uzbek neoclassical colonnaded monument bridging Mustaqillik & TC
# ---------------------------------------------------------------------------
def _add_window_opening(bm_win, uv_win, bm_trim, bm_trav,
                        cx, cy, z0, z1, width, normal_dir, add_pediment=False):
    """Adds a deeply framed tall neoclassical recessed window opening on an axis-aligned wall."""
    nx, ny = normal_dir
    hw = width * 0.5
    h = z1 - z0
    zc = (z0 + z1) * 0.5

    if abs(ny) > 0.5:
        # Faces South (-Y) or North (+Y) — glass proud of wall box, deep trim surrounds prouder
        p_y = cy + 0.08 * ny
        if ny < 0:
            add_rect_uv_face(bm_win, uv_win, (cx - hw, p_y, z0), (cx + hw, p_y, z0), (cx + hw, p_y, z1), (cx - hw, p_y, z1), 0.0, 0.0, 1.0, 1.0)
        else:
            add_rect_uv_face(bm_win, uv_win, (cx + hw, p_y, z0), (cx - hw, p_y, z0), (cx - hw, p_y, z1), (cx + hw, p_y, z1), 0.0, 0.0, 1.0, 1.0)
        # Side reveal jambs & sill
        for sx in (-1, 1):
            add_box(bm_trim, cx + sx * (hw + 0.16), cy + ny * 0.24, zc, 0.34, 0.48, h + 0.18)
        add_box(bm_trim, cx, cy + ny * 0.32, z0 - 0.14, width + 0.88, 0.68, 0.28)
        add_box(bm_trim, cx, cy + ny * 0.28, z1 + 0.16, width + 0.80, 0.58, 0.32)
        if add_pediment:
            # Projecting triangular classical lintel pediment
            add_box(bm_trim, cx, cy + ny * 0.36, z1 + 0.44, width + 1.08, 0.72, 0.24)
            add_bar_between(bm_trim, Vector((cx - hw - 0.46, cy + ny * 0.36, z1 + 0.56)), Vector((cx, cy + ny * 0.36, z1 + 1.18)), 0.26, 0.64)
            add_bar_between(bm_trim, Vector((cx, cy + ny * 0.36, z1 + 1.18)), Vector((cx + hw + 0.46, cy + ny * 0.36, z1 + 0.56)), 0.26, 0.64)
            add_box(bm_trav, cx, cy + ny * 0.20, z1 + 0.76, width * 0.55, 0.36, 0.42)
    else:
        # Faces West (-X) or East (+X) — glass proud of wall box, deep trim surrounds prouder
        p_x = cx + 0.08 * nx
        if nx < 0:
            add_rect_uv_face(bm_win, uv_win, (p_x, cy + hw, z0), (p_x, cy - hw, z0), (p_x, cy - hw, z1), (p_x, cy + hw, z1), 0.0, 0.0, 1.0, 1.0)
        else:
            add_rect_uv_face(bm_win, uv_win, (p_x, cy - hw, z0), (p_x, cy + hw, z0), (p_x, cy + hw, z1), (p_x, cy - hw, z1), 0.0, 0.0, 1.0, 1.0)
        for sy in (-1, 1):
            add_box(bm_trim, cx + nx * 0.24, cy + sy * (hw + 0.16), zc, 0.48, 0.34, h + 0.18)
        add_box(bm_trim, cx + nx * 0.32, cy, z0 - 0.14, 0.68, width + 0.88, 0.28)
        add_box(bm_trim, cx + nx * 0.28, cy, z1 + 0.16, 0.58, width + 0.80, 0.32)
        if add_pediment:
            add_box(bm_trim, cx + nx * 0.36, cy, z1 + 0.44, 0.72, width + 1.08, 0.24)
            add_bar_between(bm_trim, Vector((cx + nx * 0.36, cy - hw - 0.46, z1 + 0.56)), Vector((cx + nx * 0.36, cy, z1 + 1.18)), 0.64, 0.26)
            add_bar_between(bm_trim, Vector((cx + nx * 0.36, cy, z1 + 1.18)), Vector((cx + nx * 0.36, cy + hw + 0.46, z1 + 0.56)), 0.64, 0.26)
            add_box(bm_trav, cx + nx * 0.20, cy, z1 + 0.76, 0.36, width * 0.55, 0.42)


def _add_arched_portal(bm_win, uv_win, bm_trim, bm_gold, cx, wall_y, sign_y,
                       z_base, w_open, h_spring, r_arch):
    """Recessed classical semicircular arched portal with archivolt, keystone,
    radial fanlight bars, and paneled glazed double doors."""
    hw = w_open * 0.5
    p_y = wall_y + 0.12 * sign_y  # cleanly proud of main wall face, recessed inside deep arch surround
    # Glazed double doors rectangle
    if sign_y < 0:
        add_rect_uv_face(bm_win, uv_win, (cx - hw, p_y, z_base), (cx + hw, p_y, z_base), (cx + hw, p_y, z_base + h_spring), (cx - hw, p_y, z_base + h_spring), 0.0, 0.0, 1.0, 1.0)
    else:
        add_rect_uv_face(bm_win, uv_win, (cx + hw, p_y, z_base), (cx - hw, p_y, z_base), (cx - hw, p_y, z_base + h_spring), (cx + hw, p_y, z_base + h_spring), 0.0, 0.0, 1.0, 1.0)

    # Semicircular fanlight glass disc
    segs = 14
    vc = bm_win.verts.new((cx, p_y, z_base + h_spring))
    ring = []
    for i in range(segs + 1):
        a = (i / segs) * math.pi
        ring.append(bm_win.verts.new((cx - math.cos(a) * hw, p_y, z_base + h_spring + math.sin(a) * r_arch)))
    for i in range(segs):
        v1, v2 = (ring[i], ring[i + 1]) if sign_y < 0 else (ring[i + 1], ring[i])
        f = bm_win.faces.new((vc, v1, v2))
        for loop in f.loops:
            dx = (loop.vert.co.x - cx) / max(hw, 0.1)
            dz = (loop.vert.co.z - (z_base + h_spring)) / max(r_arch, 0.1)
            loop[uv_win].uv = (0.5 + dx * 0.45, 0.55 + dz * 0.40)

    # Deep bronze-gold door transom bar & vertical mullion + radial fanlight ribs
    add_box(bm_gold, cx, p_y + 0.14 * sign_y, z_base + h_spring, w_open + 0.10, 0.24, 0.26)
    add_box(bm_gold, cx, p_y + 0.14 * sign_y, z_base + h_spring * 0.5, 0.24, 0.22, h_spring)
    for k in range(1, 4):
        ang = (k / 4.0) * math.pi
        end = Vector((cx - math.cos(ang) * hw, p_y + 0.13 * sign_y, z_base + h_spring + math.sin(ang) * r_arch))
        add_bar_between(bm_gold, Vector((cx, p_y + 0.13 * sign_y, z_base + h_spring)), end, 0.14, 0.16)

    # Profiled stone piers & projecting impost blocks
    for sx in (-1, 1):
        add_box(bm_trim, cx + sx * (hw + 0.42), wall_y + 0.36 * sign_y, z_base + h_spring * 0.5, 0.84, 0.82, h_spring)
        add_box(bm_trim, cx + sx * (hw + 0.42), wall_y + 0.46 * sign_y, z_base + h_spring, 1.06, 0.98, 0.34)

    # Molded semicircular archivolt ring + gilded keystone
    for i in range(segs):
        a0 = (i / segs) * math.pi
        a1 = ((i + 1) / segs) * math.pi
        p0 = Vector((cx - math.cos(a0) * (r_arch + 0.34), wall_y + 0.42 * sign_y, z_base + h_spring + math.sin(a0) * (r_arch + 0.34)))
        p1 = Vector((cx - math.cos(a1) * (r_arch + 0.34), wall_y + 0.42 * sign_y, z_base + h_spring + math.sin(a1) * (r_arch + 0.34)))
        add_bar_between(bm_trim, p0, p1, 0.72, 0.72)
    add_box(bm_gold, cx, wall_y + 0.30 * sign_y, z_base + h_spring + r_arch + 0.38, 0.88, 0.90, 1.25)


def _add_balustrade_run(bm_trim, p0, p1, z_base, height=1.42, post_step=9.0, bal_step=1.15):
    """Crisp classical pierced parapet balustrade with top coping, bottom curb,
    rhythmically spaced balusters, and solid end/intermediate pedestal piers."""
    v = Vector((p1[0] - p0[0], p1[1] - p0[1], 0.0))
    length = v.length
    if length < 0.8:
        return
    d = v.normalized()
    rot_z = math.atan2(d.y, d.x)
    mid = Vector(((p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5, 0.0))
    # Bottom curb & top handrail coping
    add_box(bm_trim, mid.x, mid.y, z_base + 0.14, length, 0.52, 0.28, rot_z=rot_z)
    add_box(bm_trim, mid.x, mid.y, z_base + height - 0.12, length + 0.18, 0.62, 0.24, rot_z=rot_z)

    # Pedestal piers
    n_posts = max(2, int(round(length / post_step)) + 1)
    post_ts = [i / (n_posts - 1) for i in range(n_posts)]
    for t in post_ts:
        px = p0[0] + v.x * t
        py = p0[1] + v.y * t
        add_box(bm_trim, px, py, z_base + height * 0.5, 0.86, 0.86, height + 0.10, rot_z=rot_z)
        add_box(bm_trim, px, py, z_base + height + 0.12, 1.04, 1.04, 0.22, rot_z=rot_z)

    # Pierced vertical balusters between piers
    n_bal = max(1, int(length / bal_step))
    for i in range(1, n_bal):
        t = i / n_bal
        if any(abs(t - pt) * length < 0.68 for pt in post_ts):
            continue
        bx = p0[0] + v.x * t
        by = p0[1] + v.y * t
        add_box(bm_trim, bx, by, z_base + height * 0.5, 0.24, 0.26, height - 0.44, rot_z=rot_z)


def _add_wing_windows(bm_win, uv_win, bm_trim, bm_trav,
                      x0, x1, wall_y, ny, n_bays, z_lo=(3.4, 8.2), z_hi=(9.8, 15.0)):
    span = x1 - x0
    step = span / n_bays
    for i in range(n_bays):
        cx = x0 + (i + 0.5) * step
        _add_window_opening(bm_win, uv_win, bm_trim, bm_trav, cx, wall_y, z_lo[0], z_lo[1], min(2.9, step * 0.48), (0, ny), add_pediment=False)
        _add_window_opening(bm_win, uv_win, bm_trim, bm_trav, cx, wall_y, z_hi[0], z_hi[1], min(2.9, step * 0.48), (0, ny), add_pediment=(i % 2 == 0))


def _add_wing_windows_ew(bm_win, uv_win, bm_trim, bm_trav,
                         y0, y1, wall_x, nx, n_bays, z_lo=(3.4, 8.2), z_hi=(9.8, 15.0)):
    span = y1 - y0
    step = span / n_bays
    for i in range(n_bays):
        cy = y0 + (i + 0.5) * step
        _add_window_opening(bm_win, uv_win, bm_trim, bm_trav, wall_x, cy, z_lo[0], z_lo[1], min(2.9, step * 0.48), (nx, 0), add_pediment=False)
        _add_window_opening(bm_win, uv_win, bm_trim, bm_trav, wall_x, cy, z_hi[0], z_hi[1], min(2.9, step * 0.48), (nx, 0), add_pediment=(i % 2 == 0))


def _add_hipped_roof(bm_roof, uv_roof, cx, cy, hx, hy, z_eave, z_ridge, inset_x=4.5, inset_y=4.5, uv_scale=0.09):
    v0 = bm_roof.verts.new((cx - hx, cy - hy, z_eave))
    v1 = bm_roof.verts.new((cx + hx, cy - hy, z_eave))
    v2 = bm_roof.verts.new((cx + hx, cy + hy, z_eave))
    v3 = bm_roof.verts.new((cx - hx, cy + hy, z_eave))
    rx = max(0.8, hx - inset_x)
    ry = max(0.8, hy - inset_y)
    r0 = bm_roof.verts.new((cx - rx, cy - ry, z_ridge))
    r1 = bm_roof.verts.new((cx + rx, cy - ry, z_ridge))
    r2 = bm_roof.verts.new((cx + rx, cy + ry, z_ridge))
    r3 = bm_roof.verts.new((cx - rx, cy + ry, z_ridge))
    faces = [
        bm_roof.faces.new((v0, v1, r1, r0)),
        bm_roof.faces.new((v1, v2, r2, r1)),
        bm_roof.faces.new((v2, v3, r3, r2)),
        bm_roof.faces.new((v3, v0, r0, r3)),
        bm_roof.faces.new((r0, r1, r2, r3)),
    ]
    for f in faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co
            if abs(n.x) > abs(n.y):
                loop[uv_roof].uv = (co.y * uv_scale, (co.x + co.z) * uv_scale)
            else:
                loop[uv_roof].uv = (co.x * uv_scale, (co.y + co.z) * uv_scale)


def build_state_conservatory():
    clear_scene()

    # Strictly 7 materials (<= 8)
    mat_trav = make_mat(
        "SC_WhiteTravertine", (0.94, 0.92, 0.87, 1.0), roughness=0.66,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", tex_rough="stone_rough.jpg",
        nor_strength=0.45, uv_scale=(1.0, 1.0),
    )
    mat_gran = make_mat(
        "SC_GranitePlinth", (0.72, 0.71, 0.69, 1.0), roughness=0.64,
        tex_diff="concrete_diff.jpg", tex_nor="concrete_nor.jpg", tex_rough="concrete_rough.jpg",
        nor_strength=0.52, uv_scale=(1.0, 1.0),
    )
    mat_ganch = make_mat(
        "SC_GanchFrieze", (0.96, 0.94, 0.90, 1.0), roughness=0.58,
        tex_diff="ganch_frieze_diff.jpg", tex_nor="ganch_frieze_nor.jpg",
        nor_strength=0.80, uv_scale=(1.0, 1.0),
    )
    mat_win = make_mat(
        "SC_WindowPane", (0.35, 0.44, 0.56, 1.0), roughness=0.18, metallic=0.55,
        tex_diff="window_pane_diff.jpg", tex_nor="window_pane_nor.jpg", tex_rough="window_pane_rough.jpg",
        nor_strength=0.35, uv_scale=(1.0, 1.0),
    )
    mat_roof = make_mat(
        "SC_RoofMetal", (0.50, 0.53, 0.56, 1.0), roughness=0.50, metallic=0.38,
        tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", tex_rough="roof_rough.jpg",
        nor_strength=0.60, uv_scale=(1.0, 1.0),
    )
    mat_trim = make_mat("SC_MarbleTrim", (0.95, 0.93, 0.89, 1.0), roughness=0.38, metallic=0.0)
    mat_gold = make_mat("SC_BronzeGold", (0.78, 0.64, 0.30, 1.0), roughness=0.30, metallic=0.88)

    bm_trav = bmesh.new()
    bm_gran = bmesh.new()
    bm_ganch = bmesh.new()
    bm_win = bmesh.new()
    bm_roof = bmesh.new()
    bm_trim = bmesh.new()
    bm_gold = bmesh.new()

    uv_ganch = ensure_uv_layer(bm_ganch)
    uv_win = ensure_uv_layer(bm_win)
    uv_roof = ensure_uv_layer(bm_roof)

    # --- 1. Monumental Stepped Granite Stylobate / Plinth (124m x 152m footprint!) ---
    # Grounded cleanly at z = 0.0 -> plinth deck at z = 2.20m
    add_box(bm_gran, 0.0, 0.0, 0.55, 124.0, 134.0, 1.10)
    add_box(bm_gran, 0.0, 0.0, 1.65, 120.0, 128.0, 1.10)
    # Extending South & North ceremonial entrance forecourt terraces flush with cheek walls
    add_box(bm_gran, 0.0, -68.0, 0.45, 42.0, 16.0, 0.90)
    add_box(bm_gran, 0.0, 68.0, 0.45, 34.0, 16.0, 0.90)

    # Grand South ceremonial stairs (broad 38m front steps climbing from y = -76m to -64m)
    n_steps = 10
    for i in range(n_steps):
        t = i / n_steps
        sz = 0.11 + t * 2.09
        sy = -75.8 + t * 11.4
        add_box(bm_gran, 0.0, sy, sz * 0.5, 38.0, 1.45, sz)
    # Stair cheek walls with stone pedestal piers
    for sx in (-19.8, 19.8):
        add_box(bm_trim, sx, -70.0, 1.35, 1.65, 12.2, 2.70)
        add_box(bm_trim, sx, -75.8, 1.60, 2.15, 2.15, 3.20)
        add_box(bm_gold, sx, -75.8, 3.45, 0.72, 0.72, 0.65)

    # Secondary North ceremonial stairs (30m wide, y = 64m -> 76m)
    for i in range(n_steps):
        t = i / n_steps
        sz = 0.11 + t * 2.09
        sy = 75.8 - t * 11.4
        add_box(bm_gran, 0.0, sy, sz * 0.5, 30.0, 1.45, sz)
    for sx in (-15.8, 15.8):
        add_box(bm_trim, sx, 70.0, 1.35, 1.55, 12.2, 2.70)
        add_box(bm_trim, sx, 75.8, 1.55, 2.0, 2.0, 3.10)

    # Side East/West entrance stairs (16m wide)
    for sx in (-1, 1):
        for i in range(7):
            t = i / 7.0
            sz = 0.25 + t * 1.95
            px = sx * (61.8 - t * 4.2)
            add_box(bm_gran, px, 0.0, sz * 0.5, 1.15, 16.0, sz)

    # --- 2. Core White Uzbek Neoclassical Masses (z = 2.2 .. 17.8m) ---
    z_base = 2.20
    z_ent = 16.00
    h_wall = z_ent - z_base
    zc_wall = (z_base + z_ent) * 0.5

    # Grand central concert hall / foyer main block (68m E-W x 106m N-S -> x in [-34,34], y in [-53,53])
    add_box(bm_trav, 0.0, 0.0, zc_wall, 68.0, 106.0, h_wall)
    # Recessed lower water-table plinth molding
    add_box(bm_trim, 0.0, 0.0, z_base + 0.45, 68.6, 106.6, 0.90)

    # Symmetrical Flanking Classroom & Rehearsal Wings (extending to x in [-59.5, 59.5], ~119-120m walls)
    for sx in (-1, 1):
        # Connecting recessed gallery spine (x in [32, 42])
        add_box(bm_trav, sx * 37.5, 0.0, zc_wall, 11.0, 82.0, h_wall)
        # Main outer flanking classroom wing (x in [41, 58], y in [-54, 54])
        add_box(bm_trav, sx * 49.5, 0.0, zc_wall, 17.0, 108.0, h_wall)
        add_box(bm_trim, sx * 49.5, 0.0, z_base + 0.45, 17.6, 108.6, 0.90)
        # Projecting corner neoclassical pavilions (4 corners of the conservatory)
        for sy in (-1, 1):
            add_box(bm_trav, sx * 50.2, sy * 51.5, zc_wall + 0.35, 19.2, 19.0, h_wall + 0.70)
            add_box(bm_trim, sx * 50.2, sy * 51.5, z_base + 0.45, 19.8, 19.6, 0.90)
            # Corner pavilion pilasters (classical paired corner antae)
            for dx in (-8.4, 8.4):
                for dy in (-9.6, 9.6):
                    add_box(bm_trim, sx * 50.2 + dx, sy * 51.5 + dy, zc_wall, 1.35, 0.55, h_wall)
            for dy in (-8.4, 8.4):
                add_box(bm_trim, sx * 50.2 + sx * 9.7, sy * 51.5 + dy, zc_wall, 0.55, 1.35, h_wall)

    # Central horizontal belt-course stringcourse (stops cleanly outside portico triple arches)
    for sy in (-1, 1):
        add_box(bm_trim, -25.2, sy * 53.2, 9.05, 18.2, 0.56, 0.42)
        add_box(bm_trim, 25.2, sy * 53.2, 9.05, 18.2, 0.56, 0.42)
    for sx in (-1, 1):
        add_box(bm_trim, sx * 34.2, 0.0, 9.05, 0.56, 106.8, 0.42)
        add_box(bm_trim, sx * 49.5, 0.0, 9.05, 17.8, 108.8, 0.42)
        for sy in (-1, 1):
            add_box(bm_trim, sx * 50.2, sy * 51.5, 9.05, 20.0, 19.8, 0.42)

    # --- 3. Grand Monumental South Portico Colonnade (y = -53 .. -64.5m) ---
    # Deep shaded portico floor deck & back wall
    add_box(bm_gran, 0.0, -58.8, z_base - 0.1, 48.0, 12.6, 0.28)
    # 8 heroic fluted ivory-marble outer columns (x in [-21, 21]) + 2 inner return columns
    for i in range(8):
        cx = -21.0 + i * (42.0 / 7.0)
        add_fluted_column(bm_trim, bm_trim, cx, -62.6, z_base, z_ent - 0.2, r_bot=0.84, r_top=0.72, flutes=12, segs=16, base_h=1.25, cap_h=1.35)
    for sx in (-21.0, 21.0):
        add_fluted_column(bm_trim, bm_trim, sx, -57.6, z_base, z_ent - 0.2, r_bot=0.80, r_top=0.69, flutes=12, segs=16, base_h=1.20, cap_h=1.30)

    # South Portico Entablature, Ganch Frieze & Classical Pediment Roof (y = -52.5 .. -64.2m)
    add_box(bm_trav, 0.0, -58.4, z_ent + 0.50, 48.6, 12.6, 1.00)
    add_frieze_wrap(bm_ganch, uv_ganch, 24.15, 6.18, z_ent + 0.96, z_ent + 2.55, cx=0.0, cy=-58.4, tile_len=7.2)
    add_box(bm_gold, 0.0, -64.62, z_ent + 0.96, 48.4, 0.18, 0.16)
    add_box(bm_gold, 0.0, -64.62, z_ent + 2.55, 48.4, 0.18, 0.16)
    add_box(bm_trim, 0.0, -58.4, z_ent + 2.95, 50.6, 14.4, 0.85)
    # Sculpted neoclassical triangular pediment & full gabled portico roof connecting back to main block
    ped_z0 = z_ent + 3.35
    ped_z1 = z_ent + 6.95
    add_bar_between(bm_trim, Vector((-24.4, -64.4, ped_z0)), Vector((0.0, -64.4, ped_z1)), 1.05, 1.15)
    add_bar_between(bm_trim, Vector((0.0, -64.4, ped_z1)), Vector((24.4, -64.4, ped_z0)), 1.05, 1.15)
    # Front tympanum + solid gable roof planes spanning y = -64.2 -> -52.0
    tv = [bm_trav.verts.new((-22.8, -64.0, ped_z0)), bm_trav.verts.new((22.8, -64.0, ped_z0)), bm_trav.verts.new((0.0, -64.0, ped_z1 - 0.55))]
    bm_trav.faces.new(tv)
    p_l0 = bm_roof.verts.new((-24.8, -64.4, ped_z0 + 0.08))
    p_l1 = bm_roof.verts.new((-24.8, -51.8, ped_z0 + 0.08))
    p_r0 = bm_roof.verts.new((24.8, -64.4, ped_z0 + 0.08))
    p_r1 = bm_roof.verts.new((24.8, -51.8, ped_z0 + 0.08))
    p_t0 = bm_roof.verts.new((0.0, -64.4, ped_z1 + 0.12))
    p_t1 = bm_roof.verts.new((0.0, -51.8, ped_z1 + 0.12))
    for rf in (bm_roof.faces.new((p_l0, p_t0, p_t1, p_l1)), bm_roof.faces.new((p_t0, p_r0, p_r1, p_t1))):
        for loop in rf.loops:
            loop[uv_roof].uv = (loop.vert.co.x * 0.09, loop.vert.co.y * 0.09)
    # Gold tympanum emblem disc (Uzbek musical lyre/star medallion upright facing -Y)
    m_med = Matrix.Translation((0.0, -64.32, ped_z0 + 1.35)) @ Matrix.Rotation(math.pi * 0.5, 4, "X")
    bmesh.ops.create_cone(bm_gold, cap_ends=True, cap_tris=False, segments=18, radius1=1.35, radius2=1.35, depth=0.22, matrix=m_med)
    # Apex finial acroterion
    add_box(bm_trim, 0.0, -64.4, ped_z1 + 0.55, 1.8, 1.4, 1.10)
    add_cyl(bm_gold, 0.0, -64.4, ped_z1 + 1.55, 0.42, 0.14, 1.05, segs=10)

    # Matching Secondary North Portico Colonnade (6 ivory-marble fluted columns, y = 53 .. 63.5m)
    for i in range(6):
        cx = -16.5 + i * (33.0 / 5.0)
        add_fluted_column(bm_trim, bm_trim, cx, 61.8, z_base, z_ent - 0.2, r_bot=0.78, r_top=0.67, flutes=12, segs=16, base_h=1.18, cap_h=1.28)
    add_box(bm_trav, 0.0, 58.0, z_ent + 0.50, 38.6, 11.4, 1.00)
    add_frieze_wrap(bm_ganch, uv_ganch, 19.15, 5.55, z_ent + 0.96, z_ent + 2.55, cx=0.0, cy=58.0, tile_len=7.2)
    add_box(bm_trim, 0.0, 58.0, z_ent + 2.95, 40.6, 13.0, 0.85)
    _add_hipped_roof(bm_roof, uv_roof, 0.0, 58.0, 20.1, 6.4, z_ent + 3.36, z_ent + 5.2, inset_x=4.0, inset_y=4.2)

    # Outer East & West Colonnaded Entrance Loggias above garden stairs
    for sx in (-1, 1):
        for i in range(4):
            cy = -12.0 + i * 8.0
            add_fluted_column(bm_trim, bm_trim, sx * 59.8, cy, z_base, z_ent - 0.2, r_bot=0.68, r_top=0.58, flutes=10, segs=14, base_h=1.05, cap_h=1.15)
        add_box(bm_trav, sx * 59.2, 0.0, z_ent + 0.45, 3.8, 28.0, 0.90)
        add_box(bm_trim, sx * 59.2, 0.0, z_ent + 2.85, 4.8, 29.6, 0.82)
        add_frieze_wrap(bm_ganch, uv_ganch, 1.9, 14.0, z_ent + 0.88, z_ent + 2.45, cx=sx * 59.2, tile_len=7.0)

    # --- 4. Triple Arched Entrance Portals (South Hero + North Mirrored) ---
    # South grand triple portal at y = -53.0
    _add_arched_portal(bm_win, uv_win, bm_trim, bm_gold, 0.0, -53.0, -1, z_base, 7.2, 6.2, 3.6)
    _add_arched_portal(bm_win, uv_win, bm_trim, bm_gold, -11.4, -53.0, -1, z_base, 4.6, 5.4, 2.3)
    _add_arched_portal(bm_win, uv_win, bm_trim, bm_gold, 11.4, -53.0, -1, z_base, 4.6, 5.4, 2.3)
    # North triple portal at y = +53.0
    _add_arched_portal(bm_win, uv_win, bm_trim, bm_gold, 0.0, 53.0, 1, z_base, 6.4, 5.8, 3.2)
    _add_arched_portal(bm_win, uv_win, bm_trim, bm_gold, -10.2, 53.0, 1, z_base, 4.2, 5.0, 2.1)
    _add_arched_portal(bm_win, uv_win, bm_trim, bm_gold, 10.2, 53.0, 1, z_base, 4.2, 5.0, 2.1)

    # --- 5. Tall Recessed Neoclassical Windows wrapping all Main & Flanking Wings ---
    # South & North flanks of central main hall (outside porticoes)
    for sy in (-1, 1):
        _add_wing_windows(bm_win, uv_win, bm_trim, bm_trav, -33.0, -24.0, sy * 53.0, sy, 2)
        _add_wing_windows(bm_win, uv_win, bm_trim, bm_trav, 24.0, 33.0, sy * 53.0, sy, 2)
    # South & North fronts of flanking corner pavilions
    for sx in (-1, 1):
        for sy in (-1, 1):
            _add_wing_windows(bm_win, uv_win, bm_trim, bm_trav, sx * 50.2 - 7.5, sx * 50.2 + 7.5, sy * 61.0, sy, 2)
    # Outer long East & West facades of flanking wings (split cleanly around central garden loggia)
    for sx in (-1, 1):
        _add_wing_windows_ew(bm_win, uv_win, bm_trim, bm_trav, -41.0, -16.0, sx * 58.0, sx, 3)
        _add_wing_windows_ew(bm_win, uv_win, bm_trim, bm_trav, -12.0, 12.0, sx * 58.0, sx, 3)
        _add_wing_windows_ew(bm_win, uv_win, bm_trim, bm_trav, 16.0, 41.0, sx * 58.0, sx, 3)
        _add_wing_windows_ew(bm_win, uv_win, bm_trim, bm_trav, -58.5, -44.5, sx * 59.8, sx, 2)
        _add_wing_windows_ew(bm_win, uv_win, bm_trim, bm_trav, 44.5, 58.5, sx * 59.8, sx, 2)

    # --- 6. Continuous Carved Ganch Frieze, Dentil Cornice & Pierced Balustrade ---
    # Central main block frieze + cornice + dentils
    add_box(bm_trav, 0.0, 0.0, z_ent + 0.45, 68.8, 106.8, 0.90)
    add_frieze_wrap(bm_ganch, uv_ganch, 34.25, 53.25, z_ent + 0.88, z_ent + 2.45, tile_len=7.5)
    add_box(bm_trim, 0.0, 0.0, z_ent + 2.85, 70.6, 108.6, 0.82)
    # 3D projecting dentil blocks along S/N and E/W main cornices
    for x in range(-32, 33, 4):
        for sy in (-53.6, 53.6):
            add_box(bm_trim, float(x), sy, z_ent + 2.44, 1.05, 0.80, 0.34)
    # Flanking wings ganch frieze & cornice
    for sx in (-1, 1):
        add_box(bm_trav, sx * 49.5, 0.0, z_ent + 0.45, 17.8, 108.8, 0.90)
        add_frieze_wrap(bm_ganch, uv_ganch, 8.78, 54.25, z_ent + 0.88, z_ent + 2.45, cx=sx * 49.5, tile_len=7.5)
        add_box(bm_trim, sx * 49.5, 0.0, z_ent + 2.85, 19.4, 110.2, 0.82)
        for y in range(-50, 51, 5):
            add_box(bm_trim, sx * 58.6, float(y), z_ent + 2.44, 0.82, 1.15, 0.34)
        for sy in (-1, 1):
            add_box(bm_trav, sx * 50.2, sy * 51.5, z_ent + 0.72, 20.0, 19.8, 0.95)
            add_frieze_wrap(bm_ganch, uv_ganch, 9.85, 9.75, z_ent + 1.16, z_ent + 2.70, cx=sx * 50.2, cy=sy * 51.5, tile_len=7.0)
            add_box(bm_trim, sx * 50.2, sy * 51.5, z_ent + 3.08, 21.4, 21.2, 0.80)

    # Continuous Pierced Parapet Balustrade wrapping the main cornice (z = 19.25 .. 20.68m)
    zb_bal = z_ent + 3.25
    # Central hall S/N sides & roof perimeter
    _add_balustrade_run(bm_trim, (-34.2, -53.2), (-24.5, -53.2), zb_bal, 1.38, 9.5, 1.35)
    _add_balustrade_run(bm_trim, (24.5, -53.2), (34.2, -53.2), zb_bal, 1.38, 9.5, 1.35)
    _add_balustrade_run(bm_trim, (-34.2, 53.2), (-19.5, 53.2), zb_bal, 1.38, 9.5, 1.35)
    _add_balustrade_run(bm_trim, (19.5, 53.2), (34.2, 53.2), zb_bal, 1.38, 9.5, 1.35)
    # Outer flanking wing balustrades + corner urn finials
    for sx in (-1, 1):
        _add_balustrade_run(bm_trim, (sx * 58.2, -41.5), (sx * 58.2, 41.5), zb_bal, 1.38, 12.0, 1.45)
        for sy in (-1, 1):
            _add_balustrade_run(bm_trim, (sx * 41.2, sy * 61.0), (sx * 59.2, sy * 61.0), zb_bal + 0.22, 1.35, 9.0, 1.35)
            # Corner pavilion pedestal finial urns
            for dx in (-9.1, 9.1):
                add_box(bm_trim, sx * 50.2 + dx, sy * 61.0, zb_bal + 1.95, 1.15, 1.15, 0.72)
                add_cyl(bm_gold, sx * 50.2 + dx, sy * 61.0, zb_bal + 2.55, 0.34, 0.14, 0.56, segs=10)

    # --- 7. Hipped Standing-Seam Roofs & Central Elevated Concert Hall Drum (~26.0m peak) ---
    # Hipped classical roofs over East & West flanking wings
    for sx in (-1, 1):
        _add_hipped_roof(bm_roof, uv_roof, sx * 49.5, 0.0, 8.8, 54.4, z_ent + 3.25, 21.6, inset_x=4.2, inset_y=7.5)
        for sy in (-1, 1):
            _add_hipped_roof(bm_roof, uv_roof, sx * 50.2, sy * 51.5, 9.8, 9.7, z_ent + 3.45, 22.1, inset_x=4.8, inset_y=4.8)

    # Main central block hipped base roof (low pitch so clerestory fly-loft stands proud!)
    _add_hipped_roof(bm_roof, uv_roof, 0.0, 0.0, 34.4, 53.4, z_ent + 3.25, 20.4, inset_x=10.0, inset_y=12.0)

    # Central elevated Concert Hall fly-loft clerestory box (36m x 46m, rising clearly above roof to 22.8m)
    add_box(bm_trav, 0.0, 0.0, 21.10, 36.0, 46.0, 3.40)
    add_frieze_wrap(bm_ganch, uv_ganch, 18.06, 23.06, 22.05, 22.72, tile_len=7.2)
    add_box(bm_trim, 0.0, 0.0, 22.85, 37.4, 47.4, 0.46)
    _add_hipped_roof(bm_roof, uv_roof, 0.0, 0.0, 18.6, 23.6, 23.08, 23.65, inset_x=4.5, inset_y=6.5)
    # Recessed clerestory windows along concert hall fly-loft (proud of box!)
    for sy in (-1, 1):
        for cx in (-11.0, -3.7, 3.7, 11.0):
            _add_window_opening(bm_win, uv_win, bm_trim, bm_trav, cx, sy * 23.0, 20.55, 21.95, 3.4, (0, sy), add_pediment=False)
    for sx in (-1, 1):
        for cy in (-15.0, -5.0, 5.0, 15.0):
            _add_window_opening(bm_win, uv_win, bm_trim, bm_trav, sx * 18.0, cy, 20.55, 21.95, 3.6, (sx, 0), add_pediment=False)

    # Circular Elevated Concert Hall Drum (radius 13.8m, z = 22.8 .. 24.75m)
    r_drum = 13.8
    add_cyl(bm_trav, 0.0, 0.0, 23.72, r_drum + 0.5, r_drum + 0.15, 1.95, segs=40)
    add_cyl(bm_trim, 0.0, 0.0, 24.72, r_drum + 0.65, r_drum + 0.65, 0.34, segs=40)
    add_cyl_uv_band(bm_ganch, uv_ganch, 0.0, 0.0, r_drum + 0.24, r_drum + 0.24, 24.22, 24.58, segs=40, u_tiles=12.0, v_tiles=0.6)
    for i in range(16):
        a = (i / 16.0) * math.pi * 2.0
        add_box(bm_trim, math.cos(a) * (r_drum + 0.34), math.sin(a) * (r_drum + 0.34), 23.62, 0.44, 0.56, 1.55, rot_z=a)
        am = a + math.pi / 16.0
        add_box(bm_win, math.cos(am) * (r_drum + 0.26), math.sin(am) * (r_drum + 0.26), 23.58, 0.24, 1.65, 1.05, rot_z=am)

    # Low Neoclassical Ribbed Saucer Dome + Gilded Finial Spire (peaking at z = 26.2m)
    dome_base_z = 24.82
    dome_h = 1.05
    dome_r = 13.2
    rings, segs = 10, 40
    dgrid = []
    for ri in range(rings + 1):
        v = ri / rings
        phi = v * (math.pi * 0.5)
        r_ring = dome_r * math.cos(phi) if ri < rings else 0.45
        z_ring = dome_base_z + dome_h * (math.sin(phi) ** 0.90)
        row = []
        for si in range(segs):
            th = (si / segs) * math.pi * 2.0
            rib = 1.0 + 0.022 * abs(math.sin(th * 10.0)) * math.sin(v * math.pi)
            row.append(bm_roof.verts.new((math.cos(th) * r_ring * rib, math.sin(th) * r_ring * rib, z_ring)))
        dgrid.append(row)
    for ri in range(rings):
        for si in range(segs):
            sn = (si + 1) % segs
            f = bm_roof.faces.new((dgrid[ri][si], dgrid[ri][sn], dgrid[ri + 1][sn], dgrid[ri + 1][si]))
            for loop in f.loops:
                loop[uv_roof].uv = (loop.vert.co.x * 0.10, loop.vert.co.y * 0.10)
    # Gilded lantern pedestal & finial spire hitting ~26.2m
    add_cyl(bm_gold, 0.0, 0.0, 25.92, 0.92, 0.56, 0.24, segs=12)
    add_cyl(bm_gold, 0.0, 0.0, 26.12, 0.26, 0.06, 0.22, segs=10)

    obj_trav = finish_bm(bm_trav, "SC_WhiteTravertine", mat_trav, smooth=False, box_uv_scale=0.065)
    for p in obj_trav.data.polygons:
        c = p.center
        if (22.7 < c.z < 24.8) and (math.hypot(c.x, c.y) > 13.0):
            p.use_smooth = True
    finish_bm(bm_gran, "SC_GranitePlinth", mat_gran, smooth=False, box_uv_scale=0.075)
    finish_bm(bm_ganch, "SC_GanchFrieze", mat_ganch, smooth=False)
    finish_bm(bm_win, "SC_WindowPane", mat_win, smooth=False)
    obj_roof = finish_bm(bm_roof, "SC_RoofMetal", mat_roof, smooth=False)
    for p in obj_roof.data.polygons:
        if p.center.z > 24.75:
            p.use_smooth = True
    obj_trim = finish_bm(bm_trim, "SC_MarbleTrim", mat_trim, smooth=False)
    for p in obj_trim.data.polygons:
        c = p.center
        in_col_z = (3.45 < c.z < 14.5) and (abs(p.normal.z) < 0.25)
        is_south_col = in_col_z and (-64.0 < c.y < -56.0)
        is_north_col = in_col_z and (60.2 < c.y < 63.4)
        is_side_col = in_col_z and (58.7 < abs(c.x) < 60.9) and (abs(c.y) < 14.0)
        if is_south_col or is_north_col or is_side_col:
            p.use_smooth = True
    finish_bm(bm_gold, "SC_BronzeGold", mat_gold, smooth=True)

    export_glb("state_conservatory.glb")


if __name__ == "__main__":
    build_finance_center_tc()
    build_state_conservatory()
    print("[tc_fin_cons] both Tashkent City Finance Center & State Conservatory complete.")
