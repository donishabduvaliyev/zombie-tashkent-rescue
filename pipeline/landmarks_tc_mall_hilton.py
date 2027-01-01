"""
Headless Blender 5.3.0 generator for 3 Tashkent City hero landmarks:
  1. tashkent_city_mall.glb (~170m E-W x 240m N-S, ~34m mall + ~85m hotel tower, < 1.5 MB)
  2. hilton_tashkent.glb    (~47m E-W x 34m N-S x 90m tall, < 1.3 MB)
  3. congress_hall_tc.glb   (~128m E-W x 150m N-S x ~22m tall, < 1.3 MB)

Strict rules:
  - Blender Z-up (+X East, +Y North, +Z Up), centered on XY=(0,0), base strictly at z=0.0
  - Only 512px JPEGs from pipeline/cache/tex_512/ and pipeline/cache/wikimedia/textures/
  - NEVER connect ShaderNodeMix or ShaderNodeMath to Base Color (avoids PNG bloat)
  - <= 8 materials, 6k-32k tris, <= 1.5 MB GLB (<= 1.3 MB for hilton & congress hall)
  - Draco compression level 6, JPEG quality 80, export_yup=True

Run:
  /opt/homebrew/bin/blender --background --python pipeline/landmarks_tc_mall_hilton.py
"""
import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TEX_512 = os.path.join(ROOT, "pipeline", "cache", "tex_512")
TEX_WIKI = os.path.join(ROOT, "pipeline", "cache", "wikimedia", "textures")
OUT_DIR = os.path.join(ROOT, "public", "assets", "landmarks")
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Core Scene, Material & Geometry Helpers
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _find_tex(filename):
    if not filename:
        return None
    for d in (TEX_512, TEX_WIKI):
        p = os.path.join(d, filename)
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f"Missing 512px texture: {filename}")


def make_mat(name, color=(0.9, 0.9, 0.9, 1.0), roughness=0.72, metallic=0.0,
             tex_diff=None, tex_nor=None, tex_rough=None, tex_metal=None,
             emit_color=None, emit_strength=0.0, normal_strength=0.65):
    """Create a glTF-safe Principled BSDF material (direct TexImage links only, zero Mix/Math)."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    loaded = {}

    def load_img(fn, non_color=False):
        if fn in loaded:
            return loaded[fn]
        p = _find_tex(fn)
        img = bpy.data.images.load(p, check_existing=True)
        if non_color:
            img.colorspace_settings.name = "Non-Color"
        loaded[fn] = img
        return img

    if tex_diff:
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = load_img(tex_diff, non_color=False)
        nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])

    if tex_rough:
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = load_img(tex_rough, non_color=True)
        nt.links.new(node.outputs["Color"], bsdf.inputs["Roughness"])

    if tex_metal:
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = load_img(tex_metal, non_color=True)
        nt.links.new(node.outputs["Color"], bsdf.inputs["Metallic"])

    if tex_nor:
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = load_img(tex_nor, non_color=True)
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = normal_strength
        nt.links.new(node.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    if emit_color is not None and emit_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emit_color
        bsdf.inputs["Emission Strength"].default_value = emit_strength

    return mat


def apply_box_uv(bm, scale_u=0.12, scale_v=0.12):
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * scale_u, co.y * scale_v)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * scale_u, co.z * scale_v)
            else:
                loop[uv_layer].uv = (co.x * scale_u, co.z * scale_v)


def finish_obj(bm, name, mat, smooth=False, uv_scale=0.12, uv_scale_v=None, keep_uv=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if not keep_uv:
        apply_box_uv(bm, uv_scale, uv_scale if uv_scale_v is None else uv_scale_v)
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


def add_box(bm, cx, cy, cz, sx, sy, sz, rot_z=0.0):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def add_box_uv_scaled(bm, cx, cy, cz, sx, sy, sz, u_per_m, v_per_m, rot_z=0.0):
    uv_layer = bm.loops.layers.uv.verify()
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    verts = set(ret["verts"])
    rot = Matrix.Rotation(-rot_z, 3, "Z")
    for f in bm.faces:
        if all(v in verts for v in f.verts):
            ln = rot @ f.normal
            ax, ay, az = abs(ln.x), abs(ln.y), abs(ln.z)
            for loop in f.loops:
                lv = rot @ (loop.vert.co - Vector((cx, cy, cz)))
                if az >= ax and az >= ay:
                    loop[uv_layer].uv = (lv.x * u_per_m, lv.y * v_per_m)
                elif ax >= ay:
                    loop[uv_layer].uv = (lv.y * u_per_m, lv.z * v_per_m)
                else:
                    loop[uv_layer].uv = (lv.x * u_per_m, lv.z * v_per_m)


def add_cyl(bm, cx, cy, cz, r1, r2, h, segs=16, rot_x=0.0, rot_y=0.0, rot_z=0.0, cap=True):
    rot = Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Rotation(rot_y, 4, "Y") @ Matrix.Rotation(rot_x, 4, "X")
    m = Matrix.Translation((cx, cy, cz)) @ rot
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)


def add_strut(bm, p0, p1, r0, r1=None, segs=8):
    if r1 is None:
        r1 = r0
    v0 = Vector(p0)
    v1 = Vector(p1)
    d = v1 - v0
    length = d.length
    if length < 1e-4:
        return
    mid = (v0 + v1) * 0.5
    q = d.normalized().to_track_quat("Z", "X")
    m = Matrix.Translation(mid) @ q.to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=length, matrix=m)


def add_sphere(bm, cx, cy, cz, rx, ry, rz, u_segs=10, v_segs=7):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Diagonal((rx, ry, rz, 1.0))
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=1.0, matrix=m)


def rounded_rect_pts(cx, cy, hx, hy, radius, corner_segs=7, wave_amp=0.0, wave_freq=2.0, wave_phase=0.0):
    """CCW closed 2D polygon for a rounded rectangle with optional smooth sculptural façade wave."""
    r = min(radius, hx * 0.92, hy * 0.92)
    corners = [
        (cx + hx - r, cy + hy - r, 0.0, math.pi * 0.5),
        (cx - hx + r, cy + hy - r, math.pi * 0.5, math.pi),
        (cx - hx + r, cy - hy + r, math.pi, math.pi * 1.5),
        (cx + hx - r, cy - hy + r, math.pi * 1.5, math.tau),
    ]
    pts = []
    for ox, oy, a0, a1 in corners:
        for i in range(corner_segs):
            t = i / corner_segs
            a = a0 + (a1 - a0) * t
            pts.append((ox + math.cos(a) * r, oy + math.sin(a) * r))
    if wave_amp != 0.0:
        out = []
        n = len(pts)
        for i, (px, py) in enumerate(pts):
            # Subtle wave mostly along East/West and South/North sweeping faces
            nx = px - cx
            ny = py - cy
            ln = math.hypot(nx, ny)
            if ln > 1e-4:
                ang = math.atan2(ny, nx)
                w = wave_amp * math.sin(ang * wave_freq + wave_phase)
                px += (nx / ln) * w
                py += (ny / ln) * w
            out.append((px, py))
        return out
    return pts


def chamfer_rect_pts(cx, cy, hx, hy, ch):
    """CCW closed 2D polygon for a chamfered rectangle."""
    c = min(ch, hx * 0.45, hy * 0.45)
    return [
        (cx + hx - c, cy - hy),
        (cx + hx, cy - hy + c),
        (cx + hx, cy + hy - c),
        (cx + hx - c, cy + hy),
        (cx - hx + c, cy + hy),
        (cx - hx, cy + hy - c),
        (cx - hx, cy - hy + c),
        (cx - hx + c, cy - hy),
    ]


def add_extruded_poly(bm, pts, z0, z1, cap_top=True, cap_bottom=True):
    """Extrude a 2D CCW polygon vertically from z0 to z1."""
    b_verts = [bm.verts.new((x, y, z0)) for x, y in pts]
    t_verts = [bm.verts.new((x, y, z1)) for x, y in pts]
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((b_verts[i], b_verts[j], t_verts[j], t_verts[i]))
    if cap_top:
        bm.faces.new(t_verts)
    if cap_bottom:
        bm.faces.new(list(reversed(b_verts)))


def add_ring_band(bm, outer_pts, inner_pts, z0, z1):
    """Extrude a hollow ring slab between outer_pts and inner_pts (same length, CCW)."""
    n = len(outer_pts)
    ob = [bm.verts.new((x, y, z0)) for x, y in outer_pts]
    ot = [bm.verts.new((x, y, z1)) for x, y in outer_pts]
    ib = [bm.verts.new((x, y, z0)) for x, y in inner_pts]
    it = [bm.verts.new((x, y, z1)) for x, y in inner_pts]
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((ob[i], ob[j], ot[j], ot[i]))
        bm.faces.new((ib[j], ib[i], it[i], it[j]))
        bm.faces.new((ot[i], ot[j], it[j], it[i]))
        bm.faces.new((ib[i], ib[j], ob[j], ob[i]))


def add_lofted_ribbon(bm, pts_bot, pts_top, z0, z1, thick=1.8, cap_bottom=True, cap_top=True):
    """Build a crisp thick overhanging ribbon band whose outer face tapers from pts_bot to pts_top."""
    n = len(pts_bot)
    cx = sum(p[0] for p in pts_bot) / n
    cy = sum(p[1] for p in pts_bot) / n

    def inset(pts, d):
        res = []
        for i in range(n):
            p = Vector((pts[i][0], pts[i][1]))
            p_prev = Vector((pts[(i - 1) % n][0], pts[(i - 1) % n][1]))
            p_next = Vector((pts[(i + 1) % n][0], pts[(i + 1) % n][1]))
            t1 = (p - p_prev)
            t2 = (p_next - p)
            if t1.length > 1e-5:
                t1.normalize()
            if t2.length > 1e-5:
                t2.normalize()
            # Outward normal for CCW is (ty, -tx)
            n1 = Vector((t1.y, -t1.x))
            n2 = Vector((t2.y, -t2.x))
            nv = n1 + n2
            if nv.length < 1e-4:
                nv = Vector((p.x - cx, p.y - cy)).normalized()
            else:
                nv.normalize()
            res.append((p.x - nv.x * d, p.y - nv.y * d))
        return res

    ib_pts = inset(pts_bot, thick)
    it_pts = inset(pts_top, thick)

    ob = [bm.verts.new((x, y, z0)) for x, y in pts_bot]
    ot = [bm.verts.new((x, y, z1)) for x, y in pts_top]
    ib = [bm.verts.new((x, y, z0)) for x, y in ib_pts]
    it = [bm.verts.new((x, y, z1)) for x, y in it_pts]
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((ob[i], ob[j], ot[j], ot[i]))
        bm.faces.new((ib[j], ib[i], it[i], it[j]))
        if cap_top:
            bm.faces.new((ot[i], ot[j], it[j], it[i]))
        if cap_bottom:
            bm.faces.new((ib[i], ib[j], ob[j], ob[i]))


def add_poly_wall_uv(bm, pts, z0, z1, u_per_m=0.06, v_per_m=0.06):
    """Build vertical perimeter wall faces with continuous arc-length UV mapping (zero corner distortion!)."""
    uv_layer = bm.loops.layers.uv.verify()
    n = len(pts)
    arc = [0.0]
    for i in range(n):
        p0 = pts[i]
        p1 = pts[(i + 1) % n]
        arc.append(arc[-1] + math.hypot(p1[0] - p0[0], p1[1] - p0[1]))
    b_verts = [bm.verts.new((x, y, z0)) for x, y in pts]
    t_verts = [bm.verts.new((x, y, z1)) for x, y in pts]
    for i in range(n):
        j = (i + 1) % n
        f = bm.faces.new((b_verts[i], b_verts[j], t_verts[j], t_verts[i]))
        u0 = arc[i] * u_per_m
        u1 = arc[i + 1] * u_per_m
        v0 = z0 * v_per_m
        v1 = z1 * v_per_m
        f.loops[0][uv_layer].uv = (u0, v0)
        f.loops[1][uv_layer].uv = (u1, v0)
        f.loops[2][uv_layer].uv = (u1, v1)
        f.loops[3][uv_layer].uv = (u0, v1)


def add_mullions_along_poly(bm, pts, z0, z1, spacing=6.0, width=0.28, depth=0.38, inset_d=0.0):
    """Place vertical architectural mullions evenly along a closed 2D polygon perimeter."""
    n = len(pts)
    acc = 0.0
    for i in range(n):
        p0 = Vector(pts[i])
        p1 = Vector(pts[(i + 1) % n])
        seg = p1 - p0
        slen = seg.length
        if slen < 1e-4:
            continue
        t_dir = seg / slen
        out_n = Vector((t_dir.y, -t_dir.x))
        ang = math.atan2(t_dir.y, t_dir.x)
        pos = (spacing - (acc % spacing)) % spacing
        while pos < slen:
            pt = p0 + t_dir * pos - out_n * inset_d
            add_box(bm, pt.x, pt.y, (z0 + z1) * 0.5, width, depth, z1 - z0, rot_z=ang)
            pos += spacing
        acc += slen


def add_columns_along_poly(bm, pts, z0, z1, spacing=12.0, col_w=1.2, col_d=1.2):
    n = len(pts)
    acc = 0.0
    for i in range(n):
        p0 = Vector(pts[i])
        p1 = Vector(pts[(i + 1) % n])
        seg = p1 - p0
        slen = seg.length
        if slen < 1e-4:
            continue
        t_dir = seg / slen
        ang = math.atan2(t_dir.y, t_dir.x)
        pos = (spacing * 0.5) if acc == 0.0 else (spacing - (acc % spacing)) % spacing
        while pos < slen:
            pt = p0 + t_dir * pos
            add_box(bm, pt.x, pt.y, (z0 + z1) * 0.5, col_w, col_d, z1 - z0, rot_z=ang)
            pos += spacing
        acc += slen


def poly_inset(pts, d):
    n = len(pts)
    out = []
    for i in range(n):
        p = Vector(pts[i])
        p_prev = Vector(pts[(i - 1) % n])
        p_next = Vector(pts[(i + 1) % n])
        t1 = p - p_prev
        t2 = p_next - p
        if t1.length > 1e-5:
            t1.normalize()
        if t2.length > 1e-5:
            t2.normalize()
        n1 = Vector((t1.y, -t1.x))
        n2 = Vector((t2.y, -t2.x))
        nv = n1 + n2
        if nv.length < 1e-4:
            nv = n1
        else:
            nv.normalize()
        out.append((p.x - nv.x * d, p.y - nv.y * d))
    return out


def ground_scene_to_zero():
    min_z = None
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        for corner in obj.bound_box:
            wz = (obj.matrix_world @ Vector(corner)).z
            min_z = wz if min_z is None else min(min_z, wz)
    if min_z is not None and abs(min_z) > 1e-4:
        for obj in bpy.context.scene.objects:
            if obj.type == "MESH":
                obj.location.z -= min_z


def export_glb(filename):
    ground_scene_to_zero()
    bpy.context.view_layer.update()
    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_image_format="JPEG",
        export_jpeg_quality=80,
    )
    tris = sum(
        sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
        for obj in bpy.context.scene.objects
        if obj.type == "MESH"
    )
    meshes = sum(1 for obj in bpy.context.scene.objects if obj.type == "MESH")
    mats = len(bpy.data.materials)
    sz_mb = os.path.getsize(out_path) / (1024.0 * 1024.0)
    xs, ys, zs = [], [], []
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        for c in obj.bound_box:
            wc = obj.matrix_world @ Vector(c)
            xs.append(wc.x)
            ys.append(wc.y)
            zs.append(wc.z)
    dims = (max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)) if xs else (0, 0, 0)
    print(f"[export] {filename}: {sz_mb:.3f} MB | {tris} tris | {meshes} meshes | {mats} mats | {dims[0]:.1f}x{dims[1]:.1f}x{dims[2]:.1f}m | z0={min(zs):.3f}")


def render_preview(out_png, cam_pos, target=(0.0, 0.0, 20.0), lens=32.0, res=(960, 640)):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.use_denoising = False
    scene.render.resolution_x = res[0]
    scene.render.resolution_y = res[1]
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = out_png

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.58, 0.72, 0.90, 1.0)
    bg.inputs["Strength"].default_value = 0.85

    sun_data = bpy.data.lights.new("PreviewSun", type="SUN")
    sun_data.energy = 3.2
    sun_data.angle = math.radians(1.5)
    sun_obj = bpy.data.objects.new("PreviewSun", sun_data)
    scene.collection.objects.link(sun_obj)
    sun_obj.rotation_euler = (math.radians(50), math.radians(12), math.radians(-38))

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = lens
    cam_data.clip_end = 1500.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = Vector(cam_pos)
    direction = Vector(target) - Vector(cam_pos)
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    bpy.ops.render.render(write_still=True)
    # Clean preview objects so export stays spotless
    for obj in (cam_obj, sun_obj):
        bpy.data.objects.remove(obj, do_unlink=True)
    scene.world = None


# ---------------------------------------------------------------------------
# 1. Tashkent City Mall (~170m E-W x 240m N-S, ~34m mall + ~85m hotel tower)
# ---------------------------------------------------------------------------
def build_tashkent_city_mall(preview_dir=None):
    clear_scene()
    stone = make_mat(
        "TCM_Stone", (0.91, 0.84, 0.73, 1.0), roughness=0.62,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.65,
    )
    glass = make_mat(
        "TCM_Glass", (0.52, 0.68, 0.80, 1.0), roughness=0.18, metallic=0.55,
        tex_diff="acg_glass_diff.jpg", tex_nor="acg_glass_nor.jpg",
        tex_rough="acg_glass_rough.jpg", tex_metal="acg_glass_metal.jpg",
        normal_strength=0.45,
    )
    tower_glass = make_mat(
        "TCM_TowerGlass", (0.38, 0.54, 0.68, 1.0), roughness=0.15, metallic=0.68,
        tex_diff="acg_office_diff.jpg", tex_nor="acg_office_nor.jpg",
        tex_rough="acg_office_rough.jpg", tex_metal="acg_office_metal.jpg",
        normal_strength=0.50,
    )
    metal = make_mat("TCM_Metal", (0.76, 0.74, 0.70, 1.0), roughness=0.28, metallic=0.82)
    roof = make_mat(
        "TCM_Roof", (0.28, 0.30, 0.33, 1.0), roughness=0.82,
        tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", normal_strength=0.60,
    )
    green = make_mat("TCM_Green", (0.22, 0.40, 0.20, 1.0), roughness=0.88)
    shop = make_mat(
        "TCM_Shopfront", (0.82, 0.78, 0.72, 1.0), roughness=0.38,
        tex_diff="shopfront_diff.jpg", tex_nor="shopfront_nor.jpg", normal_strength=0.55,
    )
    glow = make_mat(
        "TCM_Glow", (1.0, 0.90, 0.68, 1.0), roughness=0.22,
        emit_color=(1.0, 0.88, 0.64, 1.0), emit_strength=2.6,
    )

    bm_st = bmesh.new()
    bm_gl = bmesh.new()
    bm_tg = bmesh.new()
    bm_mt = bmesh.new()
    bm_rf = bmesh.new()
    bm_gr = bmesh.new()
    bm_sh = bmesh.new()
    bm_gw = bmesh.new()

    # Grounded stepped plaza apron (~170m x 240m)
    apron_outer = rounded_rect_pts(0.0, 0.0, 85.0, 120.0, 30.0, corner_segs=9)
    apron_step = rounded_rect_pts(0.0, 0.0, 82.0, 117.0, 29.0, corner_segs=9)
    add_extruded_poly(bm_st, apron_outer, 0.0, 0.55)
    add_extruded_poly(bm_st, apron_step, 0.55, 1.15)

    # Subtle green planter beds along South-East arrival apron corners
    for px, py, sx, sy, rz in (
        (-52.0, -110.5, 24.0, 5.2, 0.0),
        (58.0, -104.0, 16.0, 5.0, 0.45),
        (-74.0, -45.0, 5.2, 26.0, 0.0),
        (-74.0, 32.0, 5.2, 28.0, 0.0),
    ):
        add_box(bm_st, px, py, 1.48, sx + 1.0, sy + 1.0, 0.72, rot_z=rz)
        add_box(bm_gr, px, py, 1.88, sx, sy, 0.28, rot_z=rz)

    # Main Mall sweeping curved massing (z = 1.15 .. 27.6 main body, terraced sky deck up to 34.0m)
    p_ground = rounded_rect_pts(0.0, 0.0, 74.0, 108.0, 26.0, corner_segs=9, wave_amp=2.6, wave_freq=2.0, wave_phase=0.5)
    p_lvl1 = rounded_rect_pts(0.0, 0.0, 77.2, 111.2, 27.5, corner_segs=9, wave_amp=3.4, wave_freq=2.0, wave_phase=0.35)
    p_lvl2 = rounded_rect_pts(0.0, 0.0, 79.4, 113.4, 28.5, corner_segs=9, wave_amp=4.0, wave_freq=2.0, wave_phase=0.10)
    p_lvl3 = rounded_rect_pts(0.0, 0.0, 77.8, 111.8, 28.0, corner_segs=9, wave_amp=3.2, wave_freq=2.0, wave_phase=-0.20)
    p_lvl4 = rounded_rect_pts(0.0, 0.0, 74.8, 108.8, 27.0, corner_segs=9, wave_amp=2.4, wave_freq=2.0, wave_phase=-0.45)

    # Ground retail frontage recessed under sweeping sandstone overhang
    add_poly_wall_uv(bm_sh, p_ground, 1.15, 7.6, u_per_m=0.09, v_per_m=0.15)
    add_columns_along_poly(bm_st, poly_inset(p_lvl1, 1.4), 1.15, 7.8, spacing=13.5, col_w=1.35, col_d=1.65)

    # Alternating curved sandstone horizontal ribbon bands & recessed curved curtain-wall glazing
    ribbons = [
        (p_ground, p_lvl1, 7.2, 9.6, 3.6),
        (p_lvl1, p_lvl2, 14.2, 16.5, 3.8),
        (p_lvl2, p_lvl3, 20.8, 23.2, 3.8),
        (p_lvl3, p_lvl4, 26.8, 29.2, 4.2),
    ]
    for pb, pt, z0, z1, thk in ribbons:
        add_lofted_ribbon(bm_st, pb, pt, z0, z1, thick=thk, cap_bottom=True, cap_top=True)
        # Subtle metallic edge bullnose strip on outer lip of each ribbon
        edge_pts = pt
        add_lofted_ribbon(bm_mt, edge_pts, edge_pts, z1 - 0.36, z1 + 0.06, thick=0.45)
        # Warm cove soffit glow along main ribbon underside
        add_lofted_ribbon(bm_gw, poly_inset(pb, 0.35), poly_inset(pb, 0.35), z0 - 0.14, z0 + 0.04, thick=0.28)

    # Continuous curved glass bands tucked smoothly behind each sandstone ribbon
    gl_bands = [
        (poly_inset(p_lvl1, 2.2), 9.2, 14.5),
        (poly_inset(p_lvl2, 2.4), 16.1, 21.2),
        (poly_inset(p_lvl3, 2.3), 22.8, 27.1),
    ]
    for gp, z0, z1 in gl_bands:
        add_poly_wall_uv(bm_gl, gp, z0, z1, u_per_m=0.055, v_per_m=0.075)
        add_mullions_along_poly(bm_mt, gp, z0, z1, spacing=6.8, width=0.24, depth=0.38)

    # Main roof deck slab at z = 28.0..28.8
    add_extruded_poly(bm_rf, poly_inset(p_lvl4, 2.0), 27.8, 28.8)

    # Terraced sky-deck upper pavilion (z = 28.8..34.0m) with green perimeter strips & glass railings
    sky_outer = rounded_rect_pts(-4.0, -6.0, 62.0, 92.0, 22.0, corner_segs=8)
    sky_glass = poly_inset(sky_outer, 2.2)
    sky_roof = rounded_rect_pts(-4.0, -6.0, 63.5, 93.5, 22.5, corner_segs=8)
    # Green terraced planting border around the sky deck edge
    add_ring_band(bm_gr, poly_inset(p_lvl4, 2.8), poly_inset(p_lvl4, 7.2), 28.82, 29.22)
    # Glass balustrade around outer terrace parapet
    add_poly_wall_uv(bm_gl, poly_inset(p_lvl4, 1.3), 29.2, 30.6, u_per_m=0.08, v_per_m=0.12)
    add_mullions_along_poly(bm_mt, poly_inset(p_lvl4, 1.3), 29.2, 30.7, spacing=8.5, width=0.18, depth=0.20)
    # Low stylized rooftop greenery clumps along the terrace rim
    for ang_deg in range(15, 350, 22):
        ang = math.radians(ang_deg)
        gx = math.cos(ang) * 65.5
        gy = math.sin(ang) * 98.5
        if gx < 10.0 and gy > 46.0:
            continue  # Keep clear of hotel tower base
        add_sphere(bm_gr, gx, gy, 30.4, 2.6, 2.6, 1.4, u_segs=8, v_segs=5)
        add_sphere(bm_gr, gx + 1.8, gy - 1.2, 30.0, 1.8, 1.8, 1.1, u_segs=7, v_segs=5)

    # Upper sky pavilion glazed volume + overhanging sandstone fascia + dark slate roof
    add_poly_wall_uv(bm_gl, sky_glass, 28.8, 33.0, u_per_m=0.06, v_per_m=0.09)
    add_mullions_along_poly(bm_mt, sky_glass, 28.8, 33.0, spacing=7.0, width=0.24, depth=0.34)
    add_lofted_ribbon(bm_st, sky_outer, sky_roof, 32.7, 34.1, thick=3.2)
    add_extruded_poly(bm_rf, poly_inset(sky_roof, 2.2), 33.0, 33.75)

    # Central glazed skylight barrel rising modestly over the dark slate sky-deck roof
    add_box(bm_mt, 2.0, -18.0, 34.6, 28.0, 62.0, 1.8)
    add_box_uv_scaled(bm_gl, 2.0, -18.0, 35.65, 25.5, 59.5, 0.55, 0.08, 0.08)
    for my in range(-44, 12, 8):
        add_box(bm_mt, 2.0, float(my), 35.85, 26.2, 0.42, 0.85)
    for mx in (-6.5, 2.0, 10.5):
        add_box(bm_mt, mx, -18.0, 35.85, 0.42, 60.0, 0.85)

    # Rooftop sky-garden green courtyard strips, pergolas & low canopy tree clusters
    for gx, gy, sx, sy in (
        (-28.0, -14.0, 12.0, 56.0),
        (32.0, -14.0, 12.0, 56.0),
        (2.0, -68.0, 52.0, 10.0),
        (28.0, 38.0, 26.0, 12.0),
    ):
        add_box(bm_st, gx, gy, 33.92, sx + 1.0, sy + 1.0, 0.40)
        add_box(bm_gr, gx, gy, 34.16, sx, sy, 0.24)
    # Modern metallic shade pergolas flanking the skylight promenade
    for px_side in (-28.0, 32.0):
        for py_pos in range(-36, 12, 11):
            add_box(bm_mt, px_side - 4.5, float(py_pos), 35.65, 0.35, 0.35, 3.1)
            add_box(bm_mt, px_side + 4.5, float(py_pos), 35.65, 0.35, 0.35, 3.1)
            add_box(bm_mt, px_side, float(py_pos), 37.25, 9.8, 0.38, 0.32)
        for sl_x in (-3.2, 0.0, 3.2):
            add_box(bm_mt, px_side + sl_x, -14.0, 37.32, 0.24, 48.0, 0.22)
    # Lush rooftop canopy tree clusters on sky-deck green strips
    for gx, gy in (
        (-28.0, -34.0), (-28.0, -8.0), (-28.0, 10.0),
        (32.0, -32.0), (32.0, -4.0), (32.0, 12.0),
        (-16.0, -68.0), (4.0, -68.0), (20.0, -68.0),
        (20.0, 38.0), (36.0, 38.0),
    ):
        add_sphere(bm_gr, gx, gy, 35.3, 2.9, 2.9, 1.6, u_segs=8, v_segs=5)
        add_sphere(bm_gr, gx + 1.8, gy + 1.4, 34.9, 2.1, 2.1, 1.2, u_segs=7, v_segs=5)

    # Low mechanical rooftop screens (dark slate)
    for mx, my, sx, sy, sh in (
        (38.0, 56.0, 15.0, 18.0, 2.8),
        (-38.0, -56.0, 16.0, 18.0, 2.6),
    ):
        add_box(bm_rf, mx, my, 33.75 + sh * 0.5, sx, sy, sh)
        add_box(bm_mt, mx, my, 33.75 + sh + 0.15, sx + 0.6, sy + 0.6, 0.30)

    # --- Grand South-East Multi-Story Glazed Atrium Entrance ---
    atr_cx, atr_cy, atr_rot = 20.0, -110.5, 0.20
    # Tall monumental recessed glass atrium box piercing the lower 3 ribbons
    add_box_uv_scaled(bm_gl, atr_cx, atr_cy + 1.5, 14.5, 52.0, 10.5, 27.0, 0.06, 0.07, rot_z=atr_rot)
    # Framing monumental sandstone portal jambs & upper lintel
    rot_m = Matrix.Rotation(atr_rot, 4, "Z")
    for sx in (-27.6, 27.6):
        p = Vector((atr_cx, atr_cy + 1.5, 14.5)) + (rot_m @ Vector((sx, 0.0, 0.0)))
        add_box(bm_st, p.x, p.y, 14.5, 4.2, 12.2, 28.0, rot_z=atr_rot)
    p_hdr = Vector((atr_cx, atr_cy + 1.5, 28.4)) + (rot_m @ Vector((0.0, -1.2, 0.0)))
    add_box(bm_st, p_hdr.x, p_hdr.y, 28.4, 59.5, 14.0, 2.8, rot_z=atr_rot)
    # Atrium vertical & diagonal structural steel mullions
    for mx in range(-22, 24, 5):
        pm = Vector((atr_cx, atr_cy + 1.5, 14.5)) + (rot_m @ Vector((float(mx), -5.3, 0.0)))
        add_box(bm_mt, pm.x, pm.y, 14.5, 0.36, 0.65, 26.8, rot_z=atr_rot)
    for mz in (6.5, 12.5, 18.5, 24.0):
        pm = Vector((atr_cx, atr_cy + 1.5, mz)) + (rot_m @ Vector((0.0, -5.35, 0.0)))
        add_box(bm_mt, pm.x, pm.y, mz, 52.2, 0.55, 0.38, rot_z=atr_rot)
    # Diagonal steel tension braces across the atrium glass
    for sx in (-16.0, 0.0, 16.0):
        p_bl = Vector((atr_cx, atr_cy + 1.5, 2.0)) + (rot_m @ Vector((sx - 6.0, -5.6, 0.0)))
        p_tr = Vector((atr_cx, atr_cy + 1.5, 26.5)) + (rot_m @ Vector((sx + 6.0, -5.6, 0.0)))
        add_strut(bm_mt, p_bl, p_tr, 0.22, segs=6)
        p_br = Vector((atr_cx, atr_cy + 1.5, 2.0)) + (rot_m @ Vector((sx + 6.0, -5.6, 0.0)))
        p_tl = Vector((atr_cx, atr_cy + 1.5, 26.5)) + (rot_m @ Vector((sx - 6.0, -5.6, 0.0)))
        add_strut(bm_mt, p_br, p_tl, 0.22, segs=6)

    # Cantilevered Steel & Glass Main Canopy projecting ~16m south-east
    can_p = Vector((atr_cx, atr_cy, 10.6)) + (rot_m @ Vector((0.0, -9.5, 0.0)))
    add_box(bm_mt, can_p.x, can_p.y, 10.8, 56.0, 16.0, 0.95, rot_z=atr_rot)
    add_box_uv_scaled(bm_gl, can_p.x, can_p.y, 11.4, 52.5, 13.5, 0.25, 0.1, 0.1, rot_z=atr_rot)
    add_box(bm_gw, can_p.x, can_p.y, 10.22, 53.0, 14.0, 0.18, rot_z=atr_rot)
    # Tapered V-struts supporting the cantilevered canopy
    for sx in (-20.0, -6.5, 6.5, 20.0):
        base = Vector((atr_cx, atr_cy, 1.15)) + (rot_m @ Vector((sx, -11.5, 0.0)))
        top_l = Vector((atr_cx, atr_cy, 10.4)) + (rot_m @ Vector((sx - 2.2, -14.8, 0.0)))
        top_r = Vector((atr_cx, atr_cy, 10.4)) + (rot_m @ Vector((sx + 2.2, -14.8, 0.0)))
        add_strut(bm_mt, base, top_l, 0.34, 0.24, segs=8)
        add_strut(bm_mt, base, top_r, 0.34, 0.24, segs=8)

    # Secondary East Face Glazed Entrance & Framed Portal + Canopy
    add_box_uv_scaled(bm_gl, 79.4, -12.0, 11.8, 5.8, 34.0, 21.0, 0.06, 0.07)
    for sy in (-30.4, 6.4):
        add_box(bm_st, 79.2, sy, 12.0, 7.6, 3.0, 22.6)
    add_box(bm_st, 79.4, -12.0, 23.0, 8.2, 40.0, 2.4)
    for my in range(-26, 4, 5):
        add_box(bm_mt, 82.45, float(my), 11.8, 0.45, 0.30, 20.6)
    for mz in (6.5, 12.0, 17.5):
        add_box(bm_mt, 82.45, -12.0, mz, 0.45, 34.2, 0.32)
    add_box(bm_mt, 83.6, -12.0, 9.2, 10.2, 37.5, 0.85)
    add_box_uv_scaled(bm_gl, 83.6, -12.0, 9.75, 8.6, 34.5, 0.22, 0.1, 0.1)
    add_box(bm_gw, 83.6, -12.0, 8.68, 9.0, 35.0, 0.16)
    for sy in (-25.0, -12.0, 1.0):
        add_strut(bm_mt, (85.2, sy, 1.15), (86.6, sy, 8.9), 0.30, 0.22, segs=8)

    # --- Integrated Modern Hotel Tower (NW/N end, rising smoothly to 85.0m) ---
    tx, ty = -24.0, 68.0
    tw_hx, tw_hy = 22.0, 14.8
    tw_pts = chamfer_rect_pts(tx, ty, tw_hx, tw_hy, 3.8)
    tw_core = poly_inset(tw_pts, 0.5)
    # Main tower glazed shaft (z = 26.0 .. 79.0m) anchored down into mall podium
    add_extruded_poly(bm_tg, tw_core, 26.0, 79.0)
    add_poly_wall_uv(bm_tg, tw_pts, 26.0, 79.0, u_per_m=0.042, v_per_m=0.045)

    # Corner sculptural stone piers framing the tower corners
    for cx_s in (-1.0, 1.0):
        for cy_s in (-1.0, 1.0):
            px = tx + cx_s * (tw_hx - 1.6)
            py = ty + cy_s * (tw_hy - 1.6)
            add_box(bm_st, px, py, 55.2, 4.2, 4.2, 56.5, rot_z=math.pi * 0.25)

    # Crisp horizontal metallic louver fins wrapping the hotel tower every floor band
    for z in range(32, 79, 4):
        add_lofted_ribbon(bm_mt, tw_pts, tw_pts, float(z), float(z) + 0.48, thick=0.95)
        add_extruded_poly(bm_mt, tw_pts, float(z), float(z) + 0.45, cap_top=False, cap_bottom=False)
    # Subtle vertical accent fins on broad North & South faces
    for fx in (-13.0, -4.5, 4.5, 13.0):
        add_box(bm_mt, tx + fx, ty - tw_hy - 0.35, 54.0, 0.42, 0.72, 50.0)
        add_box(bm_mt, tx + fx, ty + tw_hy + 0.35, 54.0, 0.42, 0.72, 50.0)

    # Setback top sky-lounge tier (z = 78.6 .. 83.4m) + illuminated crown rim (max z = 85.0m)
    crown_pts = chamfer_rect_pts(tx, ty, 20.5, 14.0, 3.2)
    add_poly_wall_uv(bm_tg, crown_pts, 78.6, 83.2, u_per_m=0.06, v_per_m=0.07)
    add_lofted_ribbon(bm_mt, crown_pts, chamfer_rect_pts(tx, ty, 21.8, 15.2, 3.5), 82.8, 85.0, thick=2.4)
    add_lofted_ribbon(bm_gw, chamfer_rect_pts(tx, ty, 21.95, 15.35, 3.55), chamfer_rect_pts(tx, ty, 21.95, 15.35, 3.55), 83.4, 84.3, thick=0.35)
    add_extruded_poly(bm_rf, chamfer_rect_pts(tx, ty, 19.6, 13.1, 2.8), 82.8, 84.4)

    # Finish objects (1 object per material => 8 draw calls / 8 materials)
    finish_obj(bm_st, "TCM_Stone", stone, smooth=False, uv_scale=0.065)
    finish_obj(bm_gl, "TCM_Glass", glass, smooth=False, keep_uv=True)
    finish_obj(bm_tg, "TCM_TowerGlass", tower_glass, smooth=False, keep_uv=True)
    finish_obj(bm_mt, "TCM_Metal", metal, smooth=False, uv_scale=0.10)
    finish_obj(bm_rf, "TCM_Roof", roof, smooth=False, uv_scale=0.055)
    finish_obj(bm_gr, "TCM_Green", green, smooth=False, uv_scale=0.10)
    finish_obj(bm_sh, "TCM_Shopfront", shop, smooth=False, keep_uv=True)
    finish_obj(bm_gw, "TCM_Glow", glow, smooth=False, uv_scale=0.12)

    if preview_dir:
        render_preview(
            os.path.join(preview_dir, "preview_tc_mall.png"),
            cam_pos=(185.0, -245.0, 95.0),
            target=(0.0, -5.0, 26.0),
            lens=30.0,
        )

    export_glb("tashkent_city_mall.glb")


# ---------------------------------------------------------------------------
# 2. Hilton Tashkent City (~47m E-W x 34m N-S x 90m tall)
# ---------------------------------------------------------------------------
def build_hilton_tashkent(preview_dir=None):
    clear_scene()
    tower_glass = make_mat(
        "Hilton_TowerGlass", (0.34, 0.49, 0.64, 1.0), roughness=0.14, metallic=0.70,
        tex_diff="acg_office_diff.jpg", tex_nor="acg_office_nor.jpg",
        tex_rough="acg_office_rough.jpg", tex_metal="acg_office_metal.jpg",
        normal_strength=0.52,
    )
    stone = make_mat(
        "Hilton_Stone", (0.90, 0.86, 0.79, 1.0), roughness=0.62,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.65,
    )
    metal = make_mat("Hilton_Metal", (0.80, 0.82, 0.85, 1.0), roughness=0.24, metallic=0.84)
    shop = make_mat(
        "Hilton_Shopfront", (0.80, 0.78, 0.74, 1.0), roughness=0.34,
        tex_diff="shopfront_diff.jpg", tex_nor="shopfront_nor.jpg", normal_strength=0.50,
    )
    roof = make_mat(
        "Hilton_Roof", (0.25, 0.27, 0.30, 1.0), roughness=0.80,
        tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", normal_strength=0.58,
    )
    dark = make_mat("Hilton_DarkMetal", (0.17, 0.19, 0.22, 1.0), roughness=0.34, metallic=0.78)
    glow = make_mat(
        "Hilton_CrownGlow", (1.0, 0.90, 0.70, 1.0), roughness=0.20,
        emit_color=(1.0, 0.89, 0.66, 1.0), emit_strength=3.0,
    )

    bm_tg = bmesh.new()
    bm_st = bmesh.new()
    bm_mt = bmesh.new()
    bm_sh = bmesh.new()
    bm_rf = bmesh.new()
    bm_dk = bmesh.new()
    bm_gw = bmesh.new()

    # --- Wide 3-Story Stepped Stone & Glass Podium (~47m E-W x 34m N-S, z = 0..13.6m) ---
    # Stepped granite arrival apron
    add_box(bm_st, 0.0, 0.0, 0.22, 47.0, 34.0, 0.44)
    add_box(bm_st, 0.0, 0.0, 0.56, 46.2, 32.0, 0.28)
    # Level 1 ground lobby & entrances (z = 0.70 .. 5.2m)
    add_box_uv_scaled(bm_sh, 0.0, 0.0, 2.95, 44.4, 28.0, 4.5, 0.11, 0.20)
    # Rhythmic stone podium piers around all 4 sides
    for px in (-22.0, -14.8, -7.4, 0.0, 7.4, 14.8, 22.0):
        add_box(bm_st, px, -14.2, 6.8, 1.65, 1.45, 12.2)
        add_box(bm_st, px, 14.2, 6.8, 1.65, 1.45, 12.2)
    for py in (-13.8, -6.9, 0.0, 6.9, 13.8):
        add_box(bm_st, -22.2, py, 6.8, 1.45, 1.65, 12.2)
        add_box(bm_st, 22.2, py, 6.8, 1.45, 1.65, 12.2)

    # Grand South Porte-Cochere Canopy (stays within 34m N-S envelope!)
    add_box(bm_mt, 0.0, -15.3, 5.45, 21.0, 3.6, 0.72)
    add_box(bm_dk, 0.0, -15.3, 5.05, 19.6, 3.0, 0.22)
    add_box(bm_gw, 0.0, -16.95, 5.26, 20.4, 0.18, 0.16)
    for sx in (-8.2, 8.2):
        add_box(bm_st, sx, -16.3, 2.85, 1.05, 1.05, 4.4)

    # Podium Level 1->2 cornice ledge
    add_box(bm_st, 0.0, 0.0, 5.45, 45.8, 29.6, 0.90)
    # Podium Levels 2-3 stepped glazed volume + stone horizontal bands
    add_box_uv_scaled(bm_tg, 0.0, 0.0, 9.2, 43.2, 26.8, 6.9, 0.07, 0.08)
    add_box(bm_st, 0.0, 0.0, 9.1, 44.6, 28.4, 0.85)
    add_box(bm_st, 0.0, 0.0, 12.9, 45.2, 29.0, 1.05)
    add_box(bm_mt, 0.0, 0.0, 13.52, 45.6, 29.4, 0.28)
    # Podium roof deck + crisp parapet coping + corner terrace planters + balustrade
    add_box(bm_rf, 0.0, 0.0, 13.15, 42.6, 26.4, 0.40)
    add_box(bm_dk, 0.0, 0.0, 13.78, 43.4, 27.2, 0.35)
    podium_rail = chamfer_rect_pts(0.0, 0.0, 22.3, 14.3, 0.8)
    add_mullions_along_poly(bm_mt, podium_rail, 13.65, 14.90, spacing=2.8, width=0.14, depth=0.16)
    add_lofted_ribbon(bm_mt, podium_rail, podium_rail, 14.82, 14.98, thick=0.22)
    for sx in (-19.2, 19.2):
        for sy in (-11.2, 11.2):
            add_box(bm_st, sx, sy, 14.0, 3.8, 3.8, 0.72)
            add_sphere(bm_dk, sx, sy, 14.8, 1.3, 1.3, 0.75, u_segs=8, v_segs=5)

    # --- Upgraded Chamfered Modern Curtain-Wall Hotel Tower (z = 13.2 .. 82.0m) ---
    tw_hx, tw_hy, tw_ch = 20.0, 11.4, 3.2
    tw_pts = chamfer_rect_pts(0.0, 0.0, tw_hx, tw_hy, tw_ch)
    add_extruded_poly(bm_tg, poly_inset(tw_pts, 0.2), 13.2, 79.0)
    add_poly_wall_uv(bm_tg, tw_pts, 13.2, 79.0, u_per_m=0.044, v_per_m=0.046)

    # Sculptural corner structural piers (stone) anchoring the 4 chamfered corners
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            # Lower muscular base pier segment
            px = sx * (tw_hx - 1.25)
            py = sy * (tw_hy - 1.25)
            add_box(bm_st, px, py, 26.0, 3.6, 3.6, 26.0, rot_z=math.pi * 0.25)
            # Continuous slender upper pier segment up to sky lounge
            add_box(bm_st, px, py, 59.5, 3.0, 3.0, 44.5, rot_z=math.pi * 0.25)
            # Stone belt collars framing key structural transitions
            for cz in (13.9, 39.2, 62.5, 78.6):
                add_box(bm_mt, px, py, cz, 3.9, 3.9, 0.55, rot_z=math.pi * 0.25)
            # Subtle upper glow strip framing corner piers beneath the crown
            add_box(bm_gw, sx * (tw_hx - 0.12), sy * (tw_hy - 0.12), 75.5, 0.35, 0.35, 11.0, rot_z=math.pi * 0.25)

    # Crisp projecting horizontal metallic floor fins every floor (20 crisp bands!)
    for idx in range(20):
        fz = 16.4 + idx * 3.15
        fin_thick = 0.48 if (idx % 5 != 0) else 0.85
        fin_proj = 0.65 if (idx % 5 != 0) else 0.98
        add_lofted_ribbon(bm_mt, tw_pts, chamfer_rect_pts(0.0, 0.0, tw_hx + fin_proj, tw_hy + fin_proj, tw_ch + 0.18), fz, fz + fin_thick, thick=1.05)
        add_extruded_poly(bm_dk, tw_pts, fz - 0.20, fz, cap_top=False, cap_bottom=False)
        # Fine sunshade louver mullions between major floor ribbons for rich silhouette
        if idx % 2 == 0:
            add_mullions_along_poly(bm_dk, chamfer_rect_pts(0.0, 0.0, tw_hx + 0.28, tw_hy + 0.28, tw_ch + 0.06), fz + fin_thick, fz + 3.0, spacing=2.8, width=0.14, depth=0.34)

    # Rhythmic vertical metallic accent blades on broad South & North facades
    for fx in (-15.0, -12.5, -10.0, -7.5, -5.0, -2.5, 0.0, 2.5, 5.0, 7.5, 10.0, 12.5, 15.0):
        blade_w = 0.46 if abs(fx) in (0.0, 5.0, 10.0, 15.0) else 0.22
        blade_d = 0.95 if abs(fx) in (0.0, 5.0, 10.0, 15.0) else 0.56
        add_box(bm_mt, fx, -tw_hy - 0.40, 46.5, blade_w, blade_d, 65.5)
        add_box(bm_mt, fx, tw_hy + 0.40, 46.5, blade_w, blade_d, 65.5)
    # Center vertical fins on East & West chamfered end walls
    for fy in (-6.0, -3.0, 0.0, 3.0, 6.0):
        add_box(bm_mt, -tw_hx - 0.38, fy, 46.5, 0.82, 0.34, 65.5)
        add_box(bm_mt, tw_hx + 0.38, fy, 46.5, 0.82, 0.34, 65.5)

    # --- Executive Setback Sky-Lounge & Illuminated Hilton Crown (z = 78.6 .. 90.0m) ---
    top_pts = chamfer_rect_pts(0.0, 0.0, 17.6, 9.6, 2.6)
    add_poly_wall_uv(bm_tg, top_pts, 78.6, 86.2, u_per_m=0.06, v_per_m=0.06)
    # Corner stone caps framing the sky-lounge setback
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_box(bm_st, sx * 16.4, sy * 8.4, 82.6, 2.6, 2.6, 8.2, rot_z=math.pi * 0.25)

    # Proud cantilevered aluminum crown frame & dark louver grille
    crown_bot = chamfer_rect_pts(0.0, 0.0, 18.8, 10.6, 2.9)
    crown_top = chamfer_rect_pts(0.0, 0.0, 19.6, 11.4, 3.1)
    add_lofted_ribbon(bm_dk, top_pts, crown_bot, 85.6, 86.6, thick=2.0)
    add_lofted_ribbon(bm_mt, crown_bot, crown_top, 86.5, 90.0, thick=2.2)
    # Vertical louvre fins along crown recess
    add_mullions_along_poly(bm_dk, poly_inset(crown_top, 0.25), 86.8, 89.6, spacing=1.8, width=0.22, depth=0.35)
    # Glowing golden-white Hilton crown rim band encircling all 4 chamfered sides
    glow_pts = chamfer_rect_pts(0.0, 0.0, 19.55, 11.35, 3.08)
    add_lofted_ribbon(bm_gw, glow_pts, glow_pts, 87.9, 89.05, thick=0.32)

    # Mechanical dark-slate roof core hidden neatly inside crown parapet
    add_extruded_poly(bm_rf, chamfer_rect_pts(0.0, 0.0, 16.2, 8.4, 2.2), 85.5, 88.8)
    add_box(bm_dk, 0.0, 0.0, 89.2, 18.0, 8.2, 1.2)

    finish_obj(bm_tg, "Hilton_TowerGlass", tower_glass, smooth=False, keep_uv=True)
    finish_obj(bm_st, "Hilton_Stone", stone, smooth=False, uv_scale=0.08)
    finish_obj(bm_mt, "Hilton_Metal", metal, smooth=False, uv_scale=0.10)
    finish_obj(bm_sh, "Hilton_Shopfront", shop, smooth=False, keep_uv=True)
    finish_obj(bm_rf, "Hilton_Roof", roof, smooth=False, uv_scale=0.07)
    finish_obj(bm_dk, "Hilton_DarkMetal", dark, smooth=False, uv_scale=0.12)
    finish_obj(bm_gw, "Hilton_CrownGlow", glow, smooth=False, uv_scale=0.12)

    if preview_dir:
        render_preview(
            os.path.join(preview_dir, "preview_hilton.png"),
            cam_pos=(104.0, -128.0, 56.0),
            target=(0.0, 0.0, 44.0),
            lens=30.0,
        )

    export_glb("hilton_tashkent.glb")


# ---------------------------------------------------------------------------
# 3. Tashkent City International Congress Hall (~128m E-W x 150m N-S x ~22m)
# ---------------------------------------------------------------------------
def build_congress_hall_tc(preview_dir=None):
    clear_scene()
    trav = make_mat(
        "CH_Travertine", (0.95, 0.93, 0.89, 1.0), roughness=0.60,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.62,
    )
    glass = make_mat(
        "CH_Glass", (0.48, 0.65, 0.78, 1.0), roughness=0.16, metallic=0.62,
        tex_diff="acg_glass_diff.jpg", tex_nor="acg_glass_nor.jpg",
        tex_rough="acg_glass_rough.jpg", tex_metal="acg_glass_metal.jpg",
        normal_strength=0.45,
    )
    ganch = make_mat(
        "CH_Ganch", (0.93, 0.90, 0.84, 1.0), roughness=0.58,
        tex_diff="ganch_frieze_diff.jpg", tex_nor="ganch_frieze_nor.jpg", normal_strength=0.92,
    )
    roof = make_mat(
        "CH_Roof", (0.24, 0.26, 0.29, 1.0), roughness=0.80,
        tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", normal_strength=0.60,
    )
    metal = make_mat("CH_Metal", (0.79, 0.78, 0.74, 1.0), roughness=0.27, metallic=0.82)
    bronze = make_mat("CH_DarkBronze", (0.18, 0.17, 0.16, 1.0), roughness=0.38, metallic=0.72)
    glow = make_mat(
        "CH_WarmGlow", (1.0, 0.90, 0.72, 1.0), roughness=0.24,
        emit_color=(1.0, 0.88, 0.66, 1.0), emit_strength=2.2,
    )

    bm_tr = bmesh.new()
    bm_gl = bmesh.new()
    bm_gn = bmesh.new()
    bm_rf = bmesh.new()
    bm_mt = bmesh.new()
    bm_br = bmesh.new()
    bm_gw = bmesh.new()

    # --- Sweeping Stepped Arrival Plaza & Ceremonial Stairs (~128m x 150m, z = 0..2.2m) ---
    # Base wide apron slab
    add_box(bm_tr, 0.0, 0.0, 0.22, 128.0, 150.0, 0.44)
    # 6 sweeping monumental steps rising from z=0.44 to z=2.20m
    num_steps = 6
    for s in range(num_steps):
        z0 = 0.44 + s * (1.76 / num_steps)
        z1 = 0.44 + (s + 1) * (1.76 / num_steps)
        sx = 124.0 - s * 1.45
        sy = 146.0 - s * 1.85
        add_box(bm_tr, 0.0, 0.0, (z0 + z1) * 0.5, sx, sy, z1 - z0)

    # Low sculpted cheek walls flanking the main South ceremonial arrival stair
    for cx_s in (-46.0, 46.0):
        add_box(bm_tr, cx_s, -70.5, 1.35, 3.6, 9.5, 1.85)
        add_box(bm_mt, cx_s, -70.5, 2.34, 3.85, 9.75, 0.16)
    for cx_s in (-44.0, 44.0):
        add_box(bm_tr, cx_s, 70.5, 1.35, 3.4, 8.8, 1.85)
        add_box(bm_mt, cx_s, 70.5, 2.34, 3.65, 9.05, 0.16)

    # Subtle inset decorative bronze/metal paving framing bands on top plaza deck
    deck_ring = rounded_rect_pts(0.0, 0.0, 56.5, 67.5, 5.0, corner_segs=4)
    add_ring_band(bm_mt, deck_ring, poly_inset(deck_ring, 0.55), 2.18, 2.24)

    # --- Recessed Monumental Curtain-Wall Foyer (z = 2.2 .. 16.0m) ---
    foyer_pts = rounded_rect_pts(0.0, 0.0, 46.5, 57.5, 4.5, corner_segs=5)
    # Solid interior travertine auditorium core tucked inside foyer for depth
    add_extruded_poly(bm_tr, rounded_rect_pts(0.0, 0.0, 38.0, 48.0, 6.0, corner_segs=5), 2.2, 16.2)
    # Outer towering glazed curtain wall
    add_poly_wall_uv(bm_gl, foyer_pts, 2.2, 16.0, u_per_m=0.055, v_per_m=0.068)
    # Crisp vertical mullions & horizontal transoms
    add_mullions_along_poly(bm_mt, foyer_pts, 2.2, 16.0, spacing=4.6, width=0.22, depth=0.40)
    for tz in (5.8, 9.4, 13.0):
        add_lofted_ribbon(bm_mt, foyer_pts, foyer_pts, tz, tz + 0.28, thick=0.38)

    # Grand South & North Recessed Bronze Entry Portals & Slim Entry Canopies
    for sy_sign in (-1.0, 1.0):
        py = sy_sign * 57.7
        add_box(bm_br, 0.0, py, 4.9, 28.0, 1.4, 5.4)
        add_box_uv_scaled(bm_gl, 0.0, py + sy_sign * 0.4, 4.6, 25.0, 0.55, 4.8, 0.12, 0.16)
        for dx in (-10.0, -5.0, 0.0, 5.0, 10.0):
            add_box(bm_mt, dx, py + sy_sign * 0.72, 4.6, 0.22, 0.35, 4.8)
        # Slim projecting bronze-edged entrance canopy
        add_box(bm_mt, 0.0, py + sy_sign * 2.8, 7.8, 32.0, 6.2, 0.58)
        add_box(bm_gw, 0.0, py + sy_sign * 2.8, 7.46, 30.0, 5.2, 0.14)

    # --- Colossal Perimeter Colonnade supporting the Cantilevered Overhang ---
    col_z0, col_z1 = 2.2, 15.9

    def add_monumental_pier(px, py, w=1.65, d=1.65):
        # Stepped travertine plinth
        add_box(bm_tr, px, py, col_z0 + 0.45, w * 1.38, d * 1.38, 0.90)
        # Tapered faceted column shaft
        add_cyl(bm_tr, px, py, (col_z0 + col_z1) * 0.5, w * 0.62, w * 0.52, col_z1 - col_z0 - 1.6, segs=8, rot_z=math.pi / 8)
        # Crisp bronze neck ring
        add_cyl(bm_br, px, py, col_z1 - 1.25, w * 0.56, w * 0.56, 0.26, segs=8, rot_z=math.pi / 8)
        # Flared modern travertine capital meeting cantilevered soffit
        add_box(bm_tr, px, py, col_z1 - 0.52, w * 1.52, d * 1.52, 0.98)

    # East & West long colonnades
    for y_idx in range(-5, 6):
        py = y_idx * 11.4
        add_monumental_pier(-53.5, py, 1.72, 1.72)
        add_monumental_pier(53.5, py, 1.72, 1.72)
    # South & North ceremonial portico colonnades (extra generous central axis bay!)
    for px in (-44.0, -33.0, -22.0, -11.0, 11.0, 22.0, 33.0, 44.0):
        add_monumental_pier(px, -63.5, 1.85, 1.85)
        add_monumental_pier(px, 63.5, 1.78, 1.78)
    # Monumental doubled corner square piers for visual gravitas
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_box(bm_tr, sx * 53.5, sy * 63.5, (col_z0 + col_z1) * 0.5, 3.8, 3.8, col_z1 - col_z0)
            add_box(bm_tr, sx * 53.5, sy * 63.5, col_z0 + 0.55, 4.6, 4.6, 1.1)
            add_box(bm_mt, sx * 53.5, sy * 63.5, col_z1 - 0.4, 4.5, 4.5, 0.35)

    # --- Monumental Cantilevered Travertine Roof Overhang & Carved Ganch Frieze ---
    ov_bot = rounded_rect_pts(0.0, 0.0, 60.5, 71.5, 3.8, corner_segs=4)
    ov_mid = rounded_rect_pts(0.0, 0.0, 61.6, 72.6, 4.0, corner_segs=4)
    ov_top = rounded_rect_pts(0.0, 0.0, 62.6, 73.6, 4.2, corner_segs=4)

    # Solid coffered cantilevered soffit slab closing down over foyer & colonnade
    add_extruded_poly(bm_tr, ov_bot, 15.65, 16.55)
    # Coffered ceiling beams underneath the overhang between colonnade and foyer
    for px in range(-52, 54, 11):
        add_box(bm_mt, float(px), -60.5, 15.56, 0.55, 14.0, 0.28)
        add_box(bm_mt, float(px), 60.5, 15.56, 0.55, 14.0, 0.28)
    for py in range(-57, 58, 11):
        add_box(bm_mt, -50.5, float(py), 15.56, 12.0, 0.55, 0.28)
        add_box(bm_mt, 50.5, float(py), 15.56, 12.0, 0.55, 0.28)
    # Linear warm soffit light strip ringing the cantilevered ceiling
    glow_ring = rounded_rect_pts(0.0, 0.0, 56.8, 67.8, 3.2, corner_segs=4)
    add_ring_band(bm_gw, glow_ring, poly_inset(glow_ring, 0.55), 15.52, 15.66)

    # Lower cantilevered travertine cornice ledge
    add_lofted_ribbon(bm_tr, ov_bot, ov_mid, 16.3, 17.05, thick=3.2)
    # Continuous carved geometric roofline frieze (ganch_frieze_diff/nor.jpg)
    frieze_pts = poly_inset(ov_mid, 0.35)
    add_poly_wall_uv(bm_gn, frieze_pts, 17.0, 19.85, u_per_m=0.18, v_per_m=0.38)
    # Rhythmic slender stone pilasters dividing the frieze into crisp architectural panels
    add_mullions_along_poly(bm_tr, ov_mid, 17.0, 19.88, spacing=11.0, width=0.95, depth=0.72)
    # Proud cantilevered upper cornice coping & metal drip edge
    add_lofted_ribbon(bm_tr, ov_mid, ov_top, 19.80, 20.95, thick=3.6)
    add_lofted_ribbon(bm_mt, ov_top, ov_top, 20.85, 21.12, thick=0.55)

    # Subtle ceremonial arrival bollards & stair handrails on plaza
    for bx in (-42.0, -28.0, -14.0, 14.0, 28.0, 42.0):
        add_cyl(bm_br, bx, -73.6, 0.90, 0.16, 0.14, 0.92, segs=8)
        add_box(bm_mt, bx, -69.5, 1.85, 0.12, 8.2, 0.12)
        add_box(bm_br, bx, -69.5, 1.25, 0.10, 8.0, 0.10)

    # --- Dark Slate Mechanical Roof Deck & Ribbed Auditorium Skylight Lantern (max z ~22.0m) ---
    add_extruded_poly(bm_rf, poly_inset(ov_mid, 2.8), 19.9, 20.55)
    # Low recessed rooftop equipment parapet grid seams on dark slate deck
    for ry in (-56.0, -40.0, 40.0, 56.0):
        add_box(bm_mt, 0.0, ry, 20.62, 108.0, 0.45, 0.18)
    for rx in (-48.0, 48.0):
        add_box(bm_mt, rx, 0.0, 20.62, 0.45, 126.0, 0.18)

    # Monumental coffered glass-and-aluminum auditorium skylight lantern rising cleanly to 22.0m
    add_box(bm_mt, 0.0, 0.0, 20.98, 53.6, 65.6, 0.86)
    add_box_uv_scaled(bm_gl, 0.0, 0.0, 21.48, 51.6, 63.6, 0.42, 0.08, 0.08)
    # Crisp structural roof skylight mullion grid over the glass lantern
    for sx in range(-22, 24, 7):
        add_box(bm_mt, float(sx), 0.0, 21.74, 0.48, 64.2, 0.46)
    for sy in range(-28, 30, 8):
        add_box(bm_mt, 0.0, float(sy), 21.74, 52.4, 0.48, 0.46)
    # Flanking louvered mechanical rooftop screens
    for sx in (-39.0, 39.0):
        add_box(bm_rf, sx, 22.0, 21.12, 11.5, 26.0, 1.18)
        add_box(bm_mt, sx, 22.0, 21.76, 12.0, 26.5, 0.18)
        for ly in range(11, 34, 3):
            add_box(bm_br, sx, float(ly), 21.2, 11.9, 0.22, 0.88)

    finish_obj(bm_tr, "CH_Travertine", trav, smooth=False, uv_scale=0.06)
    finish_obj(bm_gl, "CH_Glass", glass, smooth=False, keep_uv=True)
    finish_obj(bm_gn, "CH_Ganch", ganch, smooth=False, keep_uv=True)
    finish_obj(bm_rf, "CH_Roof", roof, smooth=False, uv_scale=0.055)
    finish_obj(bm_mt, "CH_Metal", metal, smooth=False, uv_scale=0.09)
    finish_obj(bm_br, "CH_DarkBronze", bronze, smooth=False, uv_scale=0.12)
    finish_obj(bm_gw, "CH_WarmGlow", glow, smooth=False, uv_scale=0.12)

    if preview_dir:
        render_preview(
            os.path.join(preview_dir, "preview_congress_hall.png"),
            cam_pos=(145.0, -175.0, 62.0),
            target=(0.0, 0.0, 11.0),
            lens=32.0,
        )

    export_glb("congress_hall_tc.glb")


if __name__ == "__main__":
    preview_dir = os.environ.get("PREVIEW_DIR")
    if preview_dir:
        os.makedirs(preview_dir, exist_ok=True)
    build_tashkent_city_mall(preview_dir=preview_dir)
    build_hilton_tashkent(preview_dir=preview_dir)
    build_congress_hall_tc(preview_dir=preview_dir)
    print("=== Tashkent City Mall, Hilton & Congress Hall exported ===")
