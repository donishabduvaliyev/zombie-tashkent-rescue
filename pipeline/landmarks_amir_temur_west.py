"""
Headless Blender 5.3.0 generator for 4 Central Tashkent / Amir Temur West hero landmarks:
  1. tashkent_chimes.glb         (Twin 1947 + 2009 clock towers, ~17m apart, ~42m tall)
  2. tsul_law_university.glb     (Historic ~58m x 111m x 17m neoclassical gymnasium wings)
  3. poytaxt_business_center.glb (~88m x 58m x 26m podium + curved blue-glass curtain wall)
  4. amir_temur_monument.glb     (Sculpted bronze equestrian statue + octagonal granite plaza)

Strict rules:
  - Blender Z-up (+X East, +Y North, +Z Up), centered on XY=(0,0), base strictly at z=0.0
  - Only 512px JPEGs from pipeline/cache/tex_512/ and pipeline/cache/wikimedia/textures/
  - NEVER connect ShaderNodeMix or ShaderNodeMath to Base Color (avoids PNG bloat)
  - <= 8 materials, 6k-32k tris, <= 1.5 MB GLB (amir_temur_monument < 0.9 MB)

Run:
  /opt/homebrew/bin/blender --background --python pipeline/landmarks_amir_temur_west.py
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
             tex_emit=None, emit_color=None, emit_strength=0.0,
             normal_strength=0.65):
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

    if tex_emit and emit_strength > 0.0:
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = load_img(tex_emit, non_color=False)
        nt.links.new(node.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emit_strength
    elif emit_color is not None and emit_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emit_color
        bsdf.inputs["Emission Strength"].default_value = emit_strength

    return mat


def apply_box_uv(bm, scale_u=0.14, scale_v=0.14):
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


def finish_obj(bm, name, mat, smooth=False, uv_scale=0.14, uv_scale_v=None, keep_uv=False):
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


def add_box_uv_unit(bm, cx, cy, cz, sx, sy, sz, rot_z=0.0):
    """Add a box where each face has its own [0,1]x[0,1] UV (ideal for window panes)."""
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
                    u = lv.x / max(sx, 1e-4) + 0.5
                    v = lv.y / max(sy, 1e-4) + 0.5
                elif ax >= ay:
                    u = lv.y / max(sy, 1e-4) + 0.5
                    v = lv.z / max(sz, 1e-4) + 0.5
                else:
                    u = lv.x / max(sx, 1e-4) + 0.5
                    v = lv.z / max(sz, 1e-4) + 0.5
                loop[uv_layer].uv = (u, v)


def add_cyl(bm, cx, cy, cz, r1, r2, h, segs=16, rot_x=0.0, rot_y=0.0, rot_z=0.0, cap=True):
    rot = Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Rotation(rot_y, 4, "Y") @ Matrix.Rotation(rot_x, 4, "X")
    m = Matrix.Translation((cx, cy, cz)) @ rot
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)


def add_sphere(bm, cx, cy, cz, rx, ry, rz, u_segs=14, v_segs=10, rot_x=0.0, rot_y=0.0, rot_z=0.0):
    rot = Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Rotation(rot_y, 4, "Y") @ Matrix.Rotation(rot_x, 4, "X")
    m = Matrix.Translation((cx, cy, cz)) @ rot @ Matrix.Diagonal((rx, ry, rz, 1.0))
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=1.0, matrix=m)


def add_pointed_arch_band(bm, cx, cy, z_spring, half_w, arch_h, depth, thickness, rot_z=0.0, steps=10):
    """Add a 3D Timurid pointed (ogival) arch voussoir frame in local X-Z plane centered at (cx,cy)."""
    rot = Matrix.Rotation(rot_z, 4, "Z")
    pts = []
    # Left curve -> apex -> right curve
    for i in range(steps + 1):
        t = i / steps
        if t <= 0.5:
            u = t * 2.0
            x = -half_w * (1.0 - u) ** 0.85
            z = arch_h * math.sin(u * math.pi * 0.5) ** 0.9
        else:
            u = (t - 0.5) * 2.0
            x = half_w * (u ** 0.85)
            z = arch_h * math.cos(u * math.pi * 0.5) ** 0.9
        pts.append((x, z))
    for i in range(len(pts) - 1):
        x0, z0 = pts[i]
        x1, z1 = pts[i + 1]
        mx = (x0 + x1) * 0.5
        mz = z_spring + (z0 + z1) * 0.5
        seg_len = math.hypot(x1 - x0, z1 - z0) + thickness * 0.35
        ang = math.atan2(z1 - z0, x1 - x0)
        m = (
            Matrix.Translation((cx, cy, 0.0))
            @ rot
            @ Matrix.Translation((mx, 0.0, mz))
            @ Matrix.Rotation(-ang, 4, "Y")
            @ Matrix.Diagonal((seg_len, depth, thickness, 1.0))
        )
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def add_pointed_arch_panel(bm, cx, cy, z_base, half_w, rect_h, arch_h, depth, rot_z=0.0, steps=8):
    """Add a solid vertical recessed panel shaped like a rectangle topped by a pointed arch."""
    rot = Matrix.Rotation(rot_z, 4, "Z")
    outline = [(-half_w, 0.0), (half_w, 0.0), (half_w, rect_h)]
    # Right curve up to apex
    for i in range(1, steps):
        u = i / steps
        x = half_w * ((1.0 - u) ** 0.85)
        z = rect_h + arch_h * math.sin(u * math.pi * 0.5) ** 0.9
        outline.append((x, z))
    outline.append((0.0, rect_h + arch_h))
    # Left curve down
    for i in range(1, steps):
        u = i / steps
        x = -half_w * (u ** 0.85)
        z = rect_h + arch_h * math.cos(u * math.pi * 0.5) ** 0.9
        outline.append((x, z))
    outline.append((-half_w, rect_h))

    half_d = depth * 0.5
    front_v = []
    back_v = []
    for ox, oz in outline:
        p_f = Matrix.Translation((cx, cy, z_base)) @ rot @ Vector((ox, -half_d, oz))
        p_b = Matrix.Translation((cx, cy, z_base)) @ rot @ Vector((ox, half_d, oz))
        front_v.append(bm.verts.new(p_f))
        back_v.append(bm.verts.new(p_b))
    bm.faces.new(front_v)
    bm.faces.new(list(reversed(back_v)))
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((front_v[i], back_v[i], back_v[j], front_v[j]))


def add_torus_ring(bm, cx, cy, cz, major_r, minor_r, maj_segs=28, min_segs=10, rot_x=0.0, rot_y=0.0, rot_z=0.0):
    rot = Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Rotation(rot_y, 4, "Y") @ Matrix.Rotation(rot_x, 4, "X")
    xf = Matrix.Translation((cx, cy, cz)) @ rot
    rings = []
    for i in range(maj_segs):
        a = (i / maj_segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        row = []
        for j in range(min_segs):
            b = (j / min_segs) * math.tau
            cb, sb = math.cos(b), math.sin(b)
            r = major_r + minor_r * cb
            row.append(bm.verts.new(xf @ Vector((r * ca, r * sa, minor_r * sb))))
        rings.append(row)
    for i in range(maj_segs):
        inext = (i + 1) % maj_segs
        for j in range(min_segs):
            jnext = (j + 1) % min_segs
            bm.faces.new((rings[i][j], rings[inext][j], rings[inext][jnext], rings[i][jnext]))


def add_triangular_prism(bm, cx, cy, cz, width_x, depth_y, height_z, rot_z=0.0):
    """Triangular classical pediment prism spanning width_x along X, depth_y along Y, height_z up."""
    rot = Matrix.Rotation(rot_z, 4, "Z")
    xf = Matrix.Translation((cx, cy, cz)) @ rot
    hw, hd = width_x * 0.5, depth_y * 0.5
    pts = [(-hw, 0.0), (hw, 0.0), (0.0, height_z)]
    vf = [bm.verts.new(xf @ Vector((px, -hd, pz))) for px, pz in pts]
    vb = [bm.verts.new(xf @ Vector((px, hd, pz))) for px, pz in pts]
    bm.faces.new(vf)
    bm.faces.new(list(reversed(vb)))
    for i in range(3):
        j = (i + 1) % 3
        bm.faces.new((vf[i], vb[i], vb[j], vf[j]))


def add_hipped_roof(bm, cx, cy, z_base, sx, sy, ridge_h, inset=None):
    """Hipped roof box centered at (cx, cy), sitting at z_base."""
    hx, hy = sx * 0.5, sy * 0.5
    if inset is None:
        inset = min(hx, hy) * 0.85
    rx = max(0.05, hx - inset)
    ry = max(0.05, hy - inset)
    b0 = bm.verts.new((cx - hx, cy - hy, z_base))
    b1 = bm.verts.new((cx + hx, cy - hy, z_base))
    b2 = bm.verts.new((cx + hx, cy + hy, z_base))
    b3 = bm.verts.new((cx - hx, cy + hy, z_base))
    t0 = bm.verts.new((cx - rx, cy - ry, z_base + ridge_h))
    t1 = bm.verts.new((cx + rx, cy - ry, z_base + ridge_h))
    t2 = bm.verts.new((cx + rx, cy + ry, z_base + ridge_h))
    t3 = bm.verts.new((cx - rx, cy + ry, z_base + ridge_h))
    bm.faces.new((b0, b1, t1, t0))
    bm.faces.new((b1, b2, t2, t1))
    bm.faces.new((b2, b3, t3, t2))
    bm.faces.new((b3, b0, t0, t3))
    bm.faces.new((t0, t1, t2, t3))
    bm.faces.new((b3, b2, b1, b0))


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
    mats = len(bpy.data.materials)
    sz_mb = os.path.getsize(out_path) / (1024.0 * 1024.0)
    print(f"[export] {filename}: {sz_mb:.3f} MB | {tris} tris | {mats} mats")


# ---------------------------------------------------------------------------
# 1. Tashkent Chimes (twin 1947 + 2009 clock towers, ~17m apart, ~42m tall)
# ---------------------------------------------------------------------------
def build_tashkent_chimes():
    clear_scene()
    stone = make_mat(
        "Chimes_Stone", (0.94, 0.91, 0.85, 1.0), roughness=0.66,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.65,
    )
    ganch = make_mat(
        "Chimes_Ganch", (0.93, 0.90, 0.84, 1.0), roughness=0.64,
        tex_diff="ganch_frieze_diff.jpg", tex_nor="ganch_frieze_nor.jpg", normal_strength=0.80,
    )
    clock = make_mat(
        "Chimes_Clock", (1.0, 0.97, 0.88, 1.0), roughness=0.28,
        tex_diff="clock_face_diff.jpg", tex_emit="clock_face_diff.jpg", emit_strength=0.38,
    )
    turquoise = make_mat(
        "Chimes_Turquoise", (0.08, 0.56, 0.68, 1.0), roughness=0.24, metallic=0.14,
        tex_diff="turquoise_tile_diff.jpg", tex_nor="turquoise_tile_nor.jpg", normal_strength=0.75,
    )
    gold = make_mat("Chimes_Gold", (0.88, 0.69, 0.24, 1.0), roughness=0.24, metallic=0.92)
    dark = make_mat("Chimes_Dark", (0.11, 0.13, 0.16, 1.0), roughness=0.55, metallic=0.28)

    bm_s = bmesh.new()
    bm_gn = bmesh.new()
    bm_ck = bmesh.new()
    bm_tq = bmesh.new()
    bm_gd = bmesh.new()
    bm_dk = bmesh.new()
    uv_ck = bm_ck.loops.layers.uv.verify()
    uv_tq = bm_tq.loops.layers.uv.verify()

    for ox in (-8.5, 8.5):
        # --- Stepped stone plinth (z = 0.0 .. 2.2) ---
        add_box(bm_s, ox, 0.0, 0.35, 10.2, 10.2, 0.70)
        add_box(bm_s, ox, 0.0, 1.05, 9.5, 9.5, 0.70)
        add_box(bm_s, ox, 0.0, 1.80, 8.9, 8.9, 0.80)

        # --- Colonnaded arched lower base (z = 2.2 .. 9.6) ---
        # Inner core pier volume leaving recessed arch bays on all 4 sides
        add_box(bm_s, ox, 0.0, 5.9, 6.2, 6.2, 7.4)
        # 4 sturdy corner piers with subtle base collars & capitals
        for sx in (-3.25, 3.25):
            for sy in (-3.25, 3.25):
                add_box(bm_s, ox + sx, sy, 2.55, 2.25, 2.25, 0.70)
                add_box(bm_s, ox + sx, sy, 5.95, 1.95, 1.95, 6.2)
                add_box(bm_s, ox + sx, sy, 9.25, 2.20, 2.20, 0.65)
        # Corner/portal colonnettes, pointed arches & dark recessed openings on all 4 faces
        for rot_z in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
            rot = Matrix.Rotation(rot_z, 3, "Z")
            # Face midpoint at local -Y
            p_mid = rot @ Vector((0.0, -3.72, 0.0))
            p_rec = rot @ Vector((0.0, -3.12, 0.0))
            # Dark pointed-arch doorway recess
            add_pointed_arch_panel(bm_dk, ox + p_rec.x, p_rec.y, 2.2, 1.75, 3.4, 2.25, 0.35, rot_z=rot_z, steps=9)
            # Stone arch hood & crisp white framing colonnettes
            add_pointed_arch_band(bm_s, ox + p_mid.x, p_mid.y, 5.6, 1.92, 2.38, 0.78, 0.42, rot_z=rot_z, steps=10)
            for cu in (-1.92, 1.92):
                pc = rot @ Vector((cu, -3.72, 0.0))
                add_cyl(bm_s, ox + pc.x, pc.y, 3.95, 0.24, 0.21, 3.3, 12)
                add_box(bm_s, ox + pc.x, pc.y, 2.40, 0.60, 0.60, 0.40, rot_z=rot_z)
                add_box(bm_s, ox + pc.x, pc.y, 5.65, 0.58, 0.58, 0.36, rot_z=rot_z)
            # Spandrel lintel beam spanning top of lower pavilion
            p_top = rot @ Vector((0.0, -3.62, 0.0))
            add_box(bm_s, ox + p_top.x, p_top.y, 8.95, 4.9, 1.05, 1.0, rot_z=rot_z)
            # Decorative ganch frieze insert across upper spandrel
            p_sp = rot @ Vector((0.0, -4.08, 0.0))
            add_box(bm_gn, ox + p_sp.x, p_sp.y, 8.40, 4.2, 0.22, 0.52, rot_z=rot_z)

        # --- Tiered cornice transition (z = 9.6 .. 11.4) ---
        add_box(bm_s, ox, 0.0, 9.85, 9.2, 9.2, 0.55)
        add_box(bm_gn, ox, 0.0, 10.45, 7.9, 7.9, 0.70)
        add_box(bm_s, ox, 0.0, 11.10, 7.3, 7.3, 0.60)
        # Rhythmic dentil brackets under lower cornice
        for d in range(-3, 4):
            off = d * 1.15
            for s in (-4.42, 4.42):
                add_box(bm_s, ox + off, s, 9.52, 0.36, 0.42, 0.36)
                add_box(bm_s, ox + s, off, 9.52, 0.42, 0.36, 0.36)

        # --- Main shaft with carved ganch pointed niches (z = 11.4 .. 24.0) ---
        add_box(bm_gn, ox, 0.0, 17.7, 6.2, 6.2, 12.6)
        # White stone corner pilasters with stepped mid-band moldings
        for sx in (-3.05, 3.05):
            for sy in (-3.05, 3.05):
                add_box(bm_s, ox + sx, sy, 17.7, 0.92, 0.92, 12.6)
                add_box(bm_s, ox + sx, sy, 11.8, 1.12, 1.12, 0.72)
                add_box(bm_s, ox + sx, sy, 17.8, 1.10, 1.10, 0.48)
                add_box(bm_s, ox + sx, sy, 23.6, 1.12, 1.12, 0.72)
        # Horizontal white stone stringcourses dividing shaft tiers
        add_box(bm_s, ox, 0.0, 17.8, 6.85, 6.85, 0.46)
        add_box(bm_s, ox, 0.0, 23.85, 7.15, 7.15, 0.62)

        # Recessed tall pointed ganch niches & twin louver vents on ALL 4 shaft faces
        for rot_z in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
            rot = Matrix.Rotation(rot_z, 3, "Z")
            # Lower tall pointed blind niche (z=12.0..17.2)
            pn1 = rot @ Vector((0.0, -3.14, 0.0))
            add_pointed_arch_band(bm_s, ox + pn1.x, pn1.y, 15.1, 1.55, 1.85, 0.36, 0.28, rot_z=rot_z, steps=8)
            pn1_in = rot @ Vector((0.0, -3.10, 0.0))
            add_pointed_arch_panel(bm_gn, ox + pn1_in.x, pn1_in.y, 12.0, 1.38, 3.05, 1.68, 0.16, rot_z=rot_z, steps=7)
            for cu in (-1.55, 1.55):
                pc = rot @ Vector((cu, -3.14, 0.0))
                add_box(bm_s, ox + pc.x, pc.y, 13.6, 0.28, 0.36, 3.2, rot_z=rot_z)
            # Upper tall arched louver pair (z=18.3..23.2)
            for lu in (-1.08, 1.08):
                pl = rot @ Vector((lu, -3.12, 0.0))
                pl_dk = rot @ Vector((lu, -3.09, 0.0))
                add_pointed_arch_panel(bm_dk, ox + pl_dk.x, pl_dk.y, 18.6, 0.62, 2.75, 0.95, 0.18, rot_z=rot_z, steps=6)
                add_pointed_arch_band(bm_s, ox + pl.x, pl.y, 21.35, 0.72, 1.08, 0.32, 0.20, rot_z=rot_z, steps=7)
                for su in (-0.72, 0.72):
                    ps = rot @ Vector((lu + su, -3.13, 0.0))
                    add_box(bm_s, ox + ps.x, ps.y, 20.0, 0.20, 0.32, 2.8, rot_z=rot_z)
                # Horizontal dark louver slats inside
                for sz_slat in (19.2, 19.8, 20.4, 21.0):
                    psl = rot @ Vector((lu, -3.17, 0.0))
                    add_box(bm_s, ox + psl.x, psl.y, sz_slat, 1.16, 0.12, 0.08, rot_z=rot_z)

        # --- Clock Chamber (z = 24.1 .. 29.8) ---
        add_box(bm_s, ox, 0.0, 26.95, 6.7, 6.7, 5.7)
        for sx in (-3.32, 3.32):
            for sy in (-3.32, 3.32):
                add_cyl(bm_s, ox + sx, sy, 26.95, 0.36, 0.32, 5.7, 12)
                add_box(bm_s, ox + sx, sy, 24.35, 0.88, 0.88, 0.48)
                add_box(bm_s, ox + sx, sy, 29.55, 0.92, 0.92, 0.52)
        # Carved ganch spandrel frieze at top of clock chamber
        add_box(bm_gn, ox, 0.0, 29.50, 6.95, 6.95, 0.55)

        # 4 crisp UV-mapped Roman-numeral clock faces + sculpted gold bezels
        clock_r = 2.02
        clock_z = 26.90
        clock_segs = 32
        for rot_z in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
            rot = Matrix.Rotation(rot_z, 3, "Z")
            # Clock face disc lying in local X-Z plane at y = -3.41 (facing outward -Y before rot_z)
            face_center = Vector((ox, 0.0, clock_z)) + (rot @ Vector((0.0, -3.41, 0.0)))
            center_v = bm_ck.verts.new(face_center)
            ring_v = []
            for k in range(clock_segs):
                a = (k / clock_segs) * math.tau
                lu = math.cos(a) * clock_r
                lv = math.sin(a) * clock_r
                p = Vector((ox, 0.0, clock_z)) + (rot @ Vector((lu, -3.41, lv)))
                ring_v.append(bm_ck.verts.new(p))
            for k in range(clock_segs):
                kn = (k + 1) % clock_segs
                # Ensure outward normal (-Y rotated)
                f = bm_ck.faces.new((center_v, ring_v[kn], ring_v[k]))
                for lp in f.loops:
                    # Inverse transform back to local disc X-Z plane for exact [0,1] UV
                    dv = lp.vert.co - face_center
                    ld = Matrix.Rotation(-rot_z, 3, "Z") @ dv
                    u = 0.5 + (ld.x / (2.0 * clock_r)) * 0.99
                    v = 0.5 + (ld.z / (2.0 * clock_r)) * 0.99
                    lp[uv_ck].uv = (u, v)

            # Deep sculpted gold bezel ring around dial
            bz_c = Vector((ox, 0.0, clock_z)) + (rot @ Vector((0.0, -3.44, 0.0)))
            add_torus_ring(
                bm_gd, bz_c.x, bz_c.y, bz_c.z,
                major_r=clock_r + 0.06, minor_r=0.14,
                maj_segs=32, min_segs=10,
                rot_x=math.pi * 0.5, rot_z=rot_z,
            )
            # Outer carved stone surround frame
            st_c = Vector((ox, 0.0, clock_z)) + (rot @ Vector((0.0, -3.37, 0.0)))
            add_torus_ring(
                bm_s, st_c.x, st_c.y, st_c.z,
                major_r=clock_r + 0.28, minor_r=0.18,
                maj_segs=28, min_segs=8,
                rot_x=math.pi * 0.5, rot_z=rot_z,
            )

        # --- Cantilevered observation balcony with corbels & railings (z = 29.8 .. 31.6) ---
        # Carved corbel brackets supporting overhang
        for d in (-2.9, -1.74, -0.58, 0.58, 1.74, 2.9):
            for s in (-3.62, 3.62):
                add_box(bm_s, ox + d, s, 29.72, 0.34, 0.85, 0.66)
                add_box(bm_s, ox + s, d, 29.72, 0.85, 0.34, 0.66)
        # Balcony slab
        add_box(bm_s, ox, 0.0, 30.22, 8.6, 8.6, 0.48)
        # Corner pedestals & railing
        for sx in (-4.02, 4.02):
            for sy in (-4.02, 4.02):
                add_box(bm_s, ox + sx, sy, 31.05, 0.66, 0.66, 1.32)
                add_sphere(bm_gd, ox + sx, sy, 31.86, 0.18, 0.18, 0.18, u_segs=8, v_segs=6)
        # Top handrails & balusters on all 4 sides
        for s in (-4.02, 4.02):
            add_box(bm_gd, ox, s, 31.48, 7.8, 0.16, 0.14)
            add_box(bm_gd, ox + s, 0.0, 31.48, 0.16, 7.8, 0.14)
            add_box(bm_s, ox, s, 30.58, 7.8, 0.24, 0.22)
            add_box(bm_s, ox + s, 0.0, 30.58, 0.24, 7.8, 0.22)
            for b in range(-5, 6):
                off = b * 0.68
                add_cyl(bm_gd, ox + off, s, 31.02, 0.055, 0.055, 0.86, 6)
                add_cyl(bm_gd, ox + s, off, 31.02, 0.055, 0.055, 0.86, 6)

        # --- Open octagonal lantern belfry (z = 30.46 .. 35.2) ---
        add_cyl(bm_s, ox, 0.0, 30.95, 3.05, 2.95, 0.98, 8, rot_z=math.pi / 8)
        belfry_r = 2.52
        for k in range(8):
            a = (k / 8) * math.tau + math.pi / 8
            px = ox + math.cos(a) * belfry_r
            py = math.sin(a) * belfry_r
            add_cyl(bm_s, px, py, 33.15, 0.22, 0.19, 3.55, 10)
            add_box(bm_s, px, py, 31.50, 0.50, 0.50, 0.30, rot_z=a)
            add_box(bm_s, px, py, 34.88, 0.52, 0.52, 0.30, rot_z=a)
        # Hanging bronze chime bell inside open lantern
        add_cyl(bm_dk, ox, 0.0, 34.35, 0.12, 0.12, 1.1, 8)
        add_cyl(bm_gd, ox, 0.0, 33.35, 0.92, 0.48, 1.25, 16)
        add_torus_ring(bm_gd, ox, 0.0, 32.72, 0.94, 0.11, maj_segs=18, min_segs=8)
        # Lantern upper cornice & turquoise collar
        add_cyl(bm_s, ox, 0.0, 35.28, 3.25, 3.42, 0.62, 8, rot_z=math.pi / 8)
        add_cyl(bm_gn, ox, 0.0, 35.72, 3.02, 2.92, 0.36, 8, rot_z=math.pi / 8)

        # --- Faceted turquoise glazed tile spire (z = 35.9 .. 40.3) ---
        spire_rings = 7
        spire_segs = 8
        spire_base_z = 35.9
        spire_h = 4.55
        grid = []
        for ri in range(spire_rings + 1):
            t = ri / spire_rings
            # Subtle graceful concave Timurid spire taper
            rad = 2.95 * ((1.0 - t) ** 0.86) + 0.16 * t
            z = spire_base_z + t * spire_h
            row = []
            for si in range(spire_segs):
                a = (si / spire_segs) * math.tau + math.pi / 8
                row.append(bm_tq.verts.new((ox + math.cos(a) * rad, math.sin(a) * rad, z)))
            grid.append(row)
        for ri in range(spire_rings):
            t0 = ri / spire_rings
            t1 = (ri + 1) / spire_rings
            for si in range(spire_segs):
                sn = (si + 1) % spire_segs
                f = bm_tq.faces.new((grid[ri][si], grid[ri][sn], grid[ri + 1][sn], grid[ri + 1][si]))
                uvs = [(0.0, t0 * 2.2), (1.0, t0 * 2.2), (1.0, t1 * 2.2), (0.0, t1 * 2.2)]
                for lp, uv in zip(f.loops, uvs):
                    lp[uv_tq].uv = uv
        # Gold ridge ribs running up the 8 spire facets
        for si in range(spire_segs):
            a = (si / spire_segs) * math.tau + math.pi / 8
            p0 = Vector((ox + math.cos(a) * 2.98, math.sin(a) * 2.98, spire_base_z))
            p1 = Vector((ox + math.cos(a) * 0.18, math.sin(a) * 0.18, spire_base_z + spire_h))
            mid = (p0 + p1) * 0.5
            dvec = p1 - p0
            quat = dvec.normalized().to_track_quat("Z", "X")
            m = Matrix.Translation(mid) @ quat.to_matrix().to_4x4()
            bmesh.ops.create_cone(
                bm_gd, cap_ends=True, cap_tris=False, segments=6,
                radius1=0.065, radius2=0.035, depth=dvec.length, matrix=m,
            )

        # --- Gold finial spire with twin spheres & crescent (z = 40.3 .. 42.5) ---
        add_cyl(bm_gd, ox, 0.0, 40.52, 0.34, 0.18, 0.45, 12)
        add_sphere(bm_gd, ox, 0.0, 40.96, 0.29, 0.29, 0.27, u_segs=12, v_segs=8)
        add_sphere(bm_gd, ox, 0.0, 41.48, 0.19, 0.19, 0.18, u_segs=10, v_segs=8)
        add_cyl(bm_gd, ox, 0.0, 41.98, 0.08, 0.025, 0.96, 8)
        add_torus_ring(bm_gd, ox, 0.0, 42.42, 0.20, 0.04, maj_segs=14, min_segs=6, rot_x=math.pi * 0.5)

    finish_obj(bm_s, "Chimes_Stone", stone, smooth=False, uv_scale=0.16)
    finish_obj(bm_gn, "Chimes_Ganch", ganch, smooth=False, uv_scale=0.22)
    finish_obj(bm_ck, "Chimes_Clock", clock, smooth=False, keep_uv=True)
    finish_obj(bm_tq, "Chimes_Turquoise", turquoise, smooth=False, keep_uv=True)
    finish_obj(bm_gd, "Chimes_Gold", gold, smooth=True, uv_scale=0.25)
    finish_obj(bm_dk, "Chimes_Dark", dark, smooth=False, uv_scale=0.2)

    export_glb("tashkent_chimes.glb")


# ---------------------------------------------------------------------------
# 2. TSUL — Tashkent State University of Law (~58m E-W x 111m N-S, ~17m tall)
# ---------------------------------------------------------------------------
def build_tsul_law_university():
    clear_scene()
    plaster = make_mat(
        "TSUL_Plaster", (0.86, 0.72, 0.42, 1.0), roughness=0.80,
        tex_diff="plaster_diff.jpg", tex_nor="plaster_nor.jpg", normal_strength=0.55,
    )
    ochre = make_mat("TSUL_Ochre", (0.85, 0.67, 0.34, 1.0), roughness=0.76)
    stone = make_mat(
        "TSUL_Stone", (0.94, 0.91, 0.85, 1.0), roughness=0.66,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.60,
    )
    window = make_mat(
        "TSUL_Window", (0.28, 0.38, 0.48, 1.0), roughness=0.18, metallic=0.35,
        tex_diff="window_pane_diff.jpg", tex_nor="window_pane_nor.jpg",
        emit_color=(1.0, 0.86, 0.56, 1.0), emit_strength=0.10, normal_strength=0.45,
    )
    roof = make_mat(
        "TSUL_Roof", (0.48, 0.34, 0.28, 1.0), roughness=0.74, metallic=0.06,
        tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", normal_strength=0.70,
    )
    metal = make_mat("TSUL_Metal", (0.18, 0.16, 0.15, 1.0), roughness=0.40, metallic=0.72)

    bm_pl = bmesh.new()
    bm_oc = bmesh.new()
    bm_st = bmesh.new()
    bm_wn = bmesh.new()
    bm_rf = bmesh.new()
    bm_mt = bmesh.new()

    def add_classical_window_bay(wx, wy, rot_z, is_upper=False, w_win=2.05, h_win=3.05):
        """Add recessed window pane + white stone surround + sill + pediment hood."""
        rot = Matrix.Rotation(rot_z, 3, "Z")
        z_mid = 8.95 if is_upper else 4.15
        # Window plane recessed slightly against facade (local -Y outward)
        p_w = rot @ Vector((0.0, -0.14, 0.0))
        add_box_uv_unit(bm_wn, wx + p_w.x, wy + p_w.y, z_mid, w_win, 0.18, h_win, rot_z=rot_z)
        # Side jambs
        for su in (-(w_win * 0.5 + 0.16), w_win * 0.5 + 0.16):
            pj = rot @ Vector((su, -0.22, 0.0))
            add_box(bm_st, wx + pj.x, wy + pj.y, z_mid, 0.28, 0.34, h_win + 0.32, rot_z=rot_z)
        # Molded sill with brackets
        ps = rot @ Vector((0.0, -0.34, 0.0))
        add_box(bm_st, wx + ps.x, wy + ps.y, z_mid - h_win * 0.5 - 0.18, w_win + 0.72, 0.52, 0.24, rot_z=rot_z)
        # Upper lintel & decorative triangular hood on piano nobile
        pl = rot @ Vector((0.0, -0.34, 0.0))
        add_box(bm_st, wx + pl.x, wy + pl.y, z_mid + h_win * 0.5 + 0.22, w_win + 0.76, 0.54, 0.30, rot_z=rot_z)
        if is_upper:
            pp = rot @ Vector((0.0, -0.38, 0.0))
            add_triangular_prism(
                bm_st, wx + pp.x, wy + pp.y, z_mid + h_win * 0.5 + 0.37,
                w_win + 0.88, 0.52, 0.55, rot_z=rot_z,
            )
            # Subtle warm ochre spandrel panel beneath upper window
            po = rot @ Vector((0.0, -0.10, 0.0))
            add_box(bm_oc, wx + po.x, wy + po.y, z_mid - h_win * 0.5 - 0.82, w_win + 0.3, 0.16, 0.86, rot_z=rot_z)

    def add_pilaster(px, py, rot_z, z_bot=1.35, z_top=11.65, width=0.88):
        rot = Matrix.Rotation(rot_z, 3, "Z")
        p_out = rot @ Vector((0.0, -0.22, 0.0))
        h = z_top - z_bot
        add_box(bm_st, px + p_out.x, py + p_out.y, (z_bot + z_top) * 0.5, width, 0.48, h, rot_z=rot_z)
        add_box(bm_st, px + p_out.x, py + p_out.y, z_bot + 0.32, width + 0.26, 0.62, 0.64, rot_z=rot_z)
        add_box(bm_st, px + p_out.x, py + p_out.y, z_top - 0.30, width + 0.32, 0.66, 0.58, rot_z=rot_z)

    def add_cornice_with_dentils(cx, cy, sx, sy, z_level=11.65):
        # Frieze band (warm ochre) + projecting white cornice + dentils
        add_box(bm_oc, cx, cy, z_level - 0.35, sx + 0.35, sy + 0.35, 0.72)
        add_box(bm_st, cx, cy, z_level + 0.25, sx + 1.1, sy + 1.1, 0.46)
        add_box(bm_st, cx, cy, z_level + 0.72, sx + 1.8, sy + 1.8, 0.52)
        # Dentil blocks around perimeter (spaced every ~1.6m)
        nx = max(2, int(sx / 1.65))
        for i in range(nx + 1):
            x = cx - sx * 0.5 + i * (sx / nx)
            add_box(bm_st, x, cy - sy * 0.5 - 0.62, z_level + 0.46, 0.32, 0.38, 0.28)
            add_box(bm_st, x, cy + sy * 0.5 + 0.62, z_level + 0.46, 0.32, 0.38, 0.28)
        ny = max(2, int(sy / 1.65))
        for j in range(ny + 1):
            y = cy - sy * 0.5 + j * (sy / ny)
            add_box(bm_st, cx - sx * 0.5 - 0.62, y, z_level + 0.46, 0.38, 0.32, 0.28)
            add_box(bm_st, cx + sx * 0.5 + 0.62, y, z_level + 0.46, 0.38, 0.32, 0.28)

    def add_dormer(dx, dy, dz, rot_z):
        rot = Matrix.Rotation(rot_z, 3, "Z")
        add_box(bm_st, dx, dy, dz + 0.95, 2.35, 2.1, 1.9, rot_z=rot_z)
        pw = rot @ Vector((0.0, -1.08, 0.0))
        add_box_uv_unit(bm_wn, dx + pw.x, dy + pw.y, dz + 0.95, 1.4, 0.16, 1.35, rot_z=rot_z)
        add_triangular_prism(bm_rf, dx, dy, dz + 1.90, 2.75, 2.45, 0.95, rot_z=rot_z)

    # --- Monumental H-Plan Massing (~58m E-W x 111m N-S) ---
    # 1. Central projecting portico block (48m x 26m)
    add_box(bm_st, 0.0, 0.0, 0.68, 50.0, 27.6, 1.36)       # Stone plinth
    add_box(bm_pl, 0.0, 0.0, 6.50, 48.0, 26.0, 10.30)      # Plaster core
    add_box(bm_st, 0.0, 0.0, 6.18, 48.9, 26.9, 0.44)       # Belt course
    add_cornice_with_dentils(0.0, 0.0, 48.0, 26.0, z_level=11.65)
    add_box(bm_st, 0.0, 0.0, 12.82, 48.8, 26.8, 0.56)      # Low parapet rim
    add_hipped_roof(bm_rf, 0.0, 0.0, 12.60, 49.4, 27.4, 4.10, inset=10.5)
    add_box(bm_mt, 0.0, 0.0, 16.75, 28.4, 0.34, 0.24)      # Ridge cap

    # 2. Symmetrical North & South Gallery Wings (each 38m x 27m)
    for sy_sign in (-1.0, 1.0):
        wy = sy_sign * 26.5
        add_box(bm_st, 0.0, wy, 0.68, 39.6, 28.4, 1.36)
        add_box(bm_pl, 0.0, wy, 6.50, 38.0, 27.0, 10.30)
        add_box(bm_st, 0.0, wy, 6.18, 38.9, 27.6, 0.44)
        add_cornice_with_dentils(0.0, wy, 38.0, 27.0, z_level=11.65)
        add_hipped_roof(bm_rf, 0.0, wy, 12.55, 39.2, 28.0, 3.65, inset=11.0)
        add_box(bm_mt, 0.0, wy, 16.25, 0.32, 6.2, 0.22)

    # 3. Monumental North & South End Pavilions (each 56m x 16m, outer bounds +/-55.5m)
    for sy_sign in (-1.0, 1.0):
        py = sy_sign * 47.0
        add_box(bm_st, 0.0, py, 0.68, 57.6, 17.6, 1.36)
        add_box(bm_pl, 0.0, py, 6.50, 56.0, 16.0, 10.30)
        add_box(bm_st, 0.0, py, 6.18, 56.9, 16.9, 0.44)
        add_cornice_with_dentils(0.0, py, 56.0, 16.0, z_level=11.65)
        add_hipped_roof(bm_rf, 0.0, py, 12.55, 57.4, 17.4, 3.85, inset=7.2)
        add_box(bm_mt, 0.0, py, 16.45, 43.0, 0.32, 0.24)
        # Chimney stacks on outer wing corners
        for cx in (-22.0, 22.0):
            add_box(bm_st, cx, py + sy_sign * 4.2, 15.8, 1.5, 1.5, 2.8)
            add_box(bm_mt, cx, py + sy_sign * 4.2, 17.3, 1.75, 1.75, 0.35)

    # --- Grand West (-X, main street) & East (+X) Classical Pediment Porticos ---
    for side_x, rot_z, depth_proj, n_cols in ((-1.0, -math.pi * 0.5, 5.0, 6), (1.0, math.pi * 0.5, 4.2, 6)):
        base_x = side_x * 24.0
        col_x = side_x * (24.0 + depth_proj - 0.85)
        # Portico podium & broad entrance steps
        add_box(bm_st, base_x + side_x * depth_proj * 0.5, 0.0, 0.68, depth_proj + 0.8, 22.8, 1.36)
        for st_i in range(4):
            sx_step = base_x + side_x * (depth_proj + 0.6 + st_i * 0.65)
            add_box(bm_st, sx_step, 0.0, 1.15 - st_i * 0.28, 0.85, 18.0 + st_i * 0.6, 0.34)
        # 6 fluted neoclassical columns with plinth bases & Ionic capitals
        for ci in range(n_cols):
            cy = -9.0 + ci * (18.0 / (n_cols - 1))
            add_box(bm_st, col_x, cy, 1.72, 1.35, 1.35, 0.72)
            add_cyl(bm_st, col_x, cy, 6.65, 0.52, 0.44, 9.15, 14)
            add_box(bm_st, col_x, cy, 11.42, 1.38, 1.38, 0.52)
        # Portico entablature & triangular classical pediment
        mid_x = base_x + side_x * (depth_proj * 0.5)
        add_box(bm_oc, mid_x, 0.0, 12.15, depth_proj + 0.8, 22.4, 0.92)
        add_box(bm_st, mid_x, 0.0, 12.82, depth_proj + 1.6, 23.6, 0.56)
        add_triangular_prism(bm_st, mid_x, 0.0, 13.08, 23.8, depth_proj + 1.4, 4.45, rot_z=rot_z)
        # Recessed warm ochre tympanum inset + roof wedge behind pediment
        tym_x = base_x + side_x * (depth_proj + 0.52)
        add_triangular_prism(bm_oc, tym_x, 0.0, 13.38, 19.6, 0.42, 3.45, rot_z=rot_z)
        add_triangular_prism(bm_rf, mid_x - side_x * 0.4, 0.0, 13.10, 22.8, depth_proj + 0.5, 4.25, rot_z=rot_z)
        # Grand arched triple entrance doors inside portico
        for dy in (-4.4, 0.0, 4.4):
            add_box(bm_mt, base_x + side_x * 0.12, dy, 3.85, 0.35, 2.55, 4.95)
            add_box(bm_st, base_x + side_x * 0.25, dy, 6.45, 0.55, 3.15, 0.42)
        # Finial acroterion ornament on pediment apex
        add_box(bm_st, col_x + side_x * 0.5, 0.0, 17.85, 0.65, 0.85, 0.72)

    # --- Secondary Minor Pediments on North/South End Pavilion East/West Faces ---
    for sy_sign in (-1.0, 1.0):
        py = sy_sign * 47.0
        for side_x, rot_z in ((-1.0, -math.pi * 0.5), (1.0, math.pi * 0.5)):
            fx = side_x * 28.0
            add_triangular_prism(bm_st, fx + side_x * 0.35, py, 12.95, 13.6, 1.4, 2.55, rot_z=rot_z)
            add_triangular_prism(bm_oc, fx + side_x * 0.82, py, 13.15, 10.6, 0.36, 1.88, rot_z=rot_z)

    # --- Facade Articulation: Tall Windows & White-Travertine Pilasters ---
    # Gallery wing West (-X) & East (+X) faces
    for side_x, rot_z in ((-1.0, -math.pi * 0.5), (1.0, math.pi * 0.5)):
        fx = side_x * 19.0
        for sy_sign in (-1.0, 1.0):
            base_y = sy_sign * 26.5
            for bi in range(-2, 3):
                wy = base_y + bi * 5.0
                add_classical_window_bay(fx, wy, rot_z, is_upper=False)
                add_classical_window_bay(fx, wy, rot_z, is_upper=True)
            for pi in range(-3, 3):
                add_pilaster(fx, base_y + pi * 5.0 + 2.5, rot_z)
        # End Pavilion outer X faces (y = +/-47)
        pfx = side_x * 28.0
        for sy_sign in (-1.0, 1.0):
            base_y = sy_sign * 47.0
            for bi in (-1, 0, 1):
                wy = base_y + bi * 4.4
                add_classical_window_bay(pfx, wy, rot_z, is_upper=False)
                add_classical_window_bay(pfx, wy, rot_z, is_upper=True)
            for pi in (-1.5, -0.5, 0.5, 1.5):
                add_pilaster(pfx, base_y + pi * 4.4, rot_z)

    # End Pavilion North (+Y) & South (-Y) grand end facades (56m wide!)
    for sy_sign, rot_z in ((-1.0, 0.0), (1.0, math.pi)):
        fy = sy_sign * 55.0
        for bi in range(-5, 6):
            wx = bi * 4.8
            add_classical_window_bay(wx, fy, rot_z, is_upper=False)
            add_classical_window_bay(wx, fy, rot_z, is_upper=True)
        for pi in range(-5, 6):
            add_pilaster(pi * 4.8 + 2.4, fy, rot_z) if pi < 5 else None
        add_pilaster(-26.4, fy, rot_z)
        add_pilaster(26.4, fy, rot_z)
        # Decorative central attic pediment on end N/S facades
        add_triangular_prism(bm_st, 0.0, fy + sy_sign * 0.45, 12.95, 16.4, 1.4, 2.75, rot_z=rot_z)
        add_triangular_prism(bm_oc, 0.0, fy + sy_sign * 0.96, 13.18, 12.8, 0.34, 1.98, rot_z=rot_z)

    # Inner projecting wing side windows (North/South sides of central block at y=+/-13)
    for sy_sign, rot_z in ((-1.0, 0.0), (1.0, math.pi)):
        fy = sy_sign * 13.0
        for wx in (-21.8, -16.5, 16.5, 21.8):
            add_classical_window_bay(wx, fy, rot_z, is_upper=False, w_win=1.9)
            add_classical_window_bay(wx, fy, rot_z, is_upper=True, w_win=1.9)
        # Inner return faces of end pavilions (y = +/-39)
        rfy = sy_sign * 39.0
        rrot = math.pi if sy_sign < 0 else 0.0
        for wx in (-24.0, 24.0):
            add_classical_window_bay(wx, rfy, rrot, is_upper=False, w_win=1.85)
            add_classical_window_bay(wx, rfy, rrot, is_upper=True, w_win=1.85)

    # --- Roof Dormers along gallery wings & end pavilions ---
    for sy_sign in (-1.0, 1.0):
        for dy in (sy_sign * 21.0, sy_sign * 32.0):
            add_dormer(-14.0, dy, 12.85, -math.pi * 0.5)
            add_dormer(14.0, dy, 12.85, math.pi * 0.5)
        for dx in (-15.0, 0.0, 15.0):
            add_dormer(dx, sy_sign * 50.8, 12.95, 0.0 if sy_sign < 0 else math.pi)
    for dx in (-14.0, 14.0):
        add_dormer(dx, -9.8, 13.05, 0.0)
        add_dormer(dx, 9.8, 13.05, math.pi)

    finish_obj(bm_pl, "TSUL_Plaster", plaster, smooth=False, uv_scale=0.14)
    finish_obj(bm_oc, "TSUL_Ochre", ochre, smooth=False, uv_scale=0.15)
    finish_obj(bm_st, "TSUL_Stone", stone, smooth=False, uv_scale=0.16)
    finish_obj(bm_wn, "TSUL_Window", window, smooth=False, keep_uv=True)
    finish_obj(bm_rf, "TSUL_Roof", roof, smooth=False, uv_scale=0.18)
    finish_obj(bm_mt, "TSUL_Metal", metal, smooth=False, uv_scale=0.25)

    export_glb("tsul_law_university.glb")


# ---------------------------------------------------------------------------
# 3. Poytaxt Business Center / Ministry of Justice (~88m x 58m, ~26m tall)
# ---------------------------------------------------------------------------
def _rounded_rect_pts(hx, hy, radius, corner_segs=7):
    r = min(radius, hx * 0.9, hy * 0.9)
    pts = []
    corners = [
        (hx - r, -hy + r, -math.pi * 0.5, 0.0),
        (hx - r, hy - r, 0.0, math.pi * 0.5),
        (-hx + r, hy - r, math.pi * 0.5, math.pi),
        (-hx + r, -hy + r, math.pi, math.pi * 1.5),
    ]
    for cx, cy, a0, a1 in corners:
        for i in range(corner_segs + 1):
            a = a0 + (a1 - a0) * (i / corner_segs)
            pts.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    return pts


def _add_extruded_poly(bm, pts, z0, z1, uv_u=0.09, uv_v=0.10):
    uv_layer = bm.loops.layers.uv.verify()
    n = len(pts)
    vb = [bm.verts.new((px, py, z0)) for px, py in pts]
    vt = [bm.verts.new((px, py, z1)) for px, py in pts]
    # Perimeter length accumulation for clean seamless curtain-wall UV wrapping
    cum = [0.0]
    for i in range(n):
        p0, p1 = pts[i], pts[(i + 1) % n]
        cum.append(cum[-1] + math.hypot(p1[0] - p0[0], p1[1] - p0[1]))
    for i in range(n):
        j = (i + 1) % n
        f = bm.faces.new((vb[i], vb[j], vt[j], vt[i]))
        u0, u1 = cum[i] * uv_u, cum[i + 1] * uv_u
        v0, v1 = z0 * uv_v, z1 * uv_v
        for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
            lp[uv_layer].uv = uv
    ft = bm.faces.new(vt)
    fb = bm.faces.new(list(reversed(vb)))
    for f in (ft, fb):
        for lp in f.loops:
            lp[uv_layer].uv = (lp.vert.co.x * uv_u, lp.vert.co.y * uv_u)


def _add_extruded_ring(bm, outer_pts, z0, z1, inset_dist, uv_scale=0.14):
    """Create a horizontal projecting cornice/spandrel ring from a closed 2D polygon."""
    cx_pts = [(p[0], p[1]) for p in outer_pts]
    n = len(cx_pts)
    inner_pts = []
    for x, y in cx_pts:
        # Shrink slightly toward center for clean flat band
        sx = x * (1.0 - inset_dist / max(abs(x), 1.0)) if abs(x) > inset_dist else 0.0
        sy = y * (1.0 - inset_dist / max(abs(y), 1.0)) if abs(y) > inset_dist else 0.0
        inner_pts.append((sx, sy))
    _add_extruded_poly(bm, outer_pts, z0, z1, uv_u=uv_scale, uv_v=uv_scale)


def build_poytaxt_business_center():
    clear_scene()
    stone = make_mat(
        "Poytaxt_Stone", (0.93, 0.90, 0.84, 1.0), roughness=0.64,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.62,
    )
    glass = make_mat(
        "Poytaxt_Glass", (0.28, 0.44, 0.62, 1.0), roughness=0.14, metallic=0.62,
        tex_diff="acg_glass_diff.jpg", tex_nor="acg_glass_nor.jpg",
        tex_rough="acg_glass_rough.jpg", tex_metal="acg_glass_metal.jpg",
        normal_strength=0.55,
    )
    white_fin = make_mat("Poytaxt_WhiteFin", (0.94, 0.95, 0.96, 1.0), roughness=0.34, metallic=0.22)
    granite = make_mat(
        "Poytaxt_Granite", (0.58, 0.57, 0.55, 1.0), roughness=0.76,
        tex_diff="concrete_diff.jpg", tex_nor="concrete_nor.jpg", normal_strength=0.58,
    )
    dark_metal = make_mat("Poytaxt_DarkMetal", (0.16, 0.20, 0.26, 1.0), roughness=0.32, metallic=0.78)
    warm_glow = make_mat(
        "Poytaxt_WarmGlow", (1.0, 0.90, 0.70, 1.0), roughness=0.22,
        emit_color=(1.0, 0.86, 0.56, 1.0), emit_strength=1.1,
    )

    bm_st = bmesh.new()
    bm_gl = bmesh.new()
    bm_wf = bmesh.new()
    bm_gr = bmesh.new()
    bm_dm = bmesh.new()
    bm_wg = bmesh.new()

    # --- 1. Grand Stepped Granite Plinth (~88m x 58m) ---
    plinth_pts = _rounded_rect_pts(44.0, 29.0, 6.0, corner_segs=10)
    _add_extruded_poly(bm_gr, plinth_pts, 0.0, 0.55, uv_u=0.14, uv_v=0.14)
    plinth_pts2 = _rounded_rect_pts(42.8, 27.8, 5.6, corner_segs=10)
    _add_extruded_poly(bm_gr, plinth_pts2, 0.55, 1.05, uv_u=0.14, uv_v=0.14)

    # Monumental South (-Y) & North (+Y) entrance stair flights
    for sy_sign in (-1.0, 1.0):
        for i in range(4):
            add_box(bm_gr, 0.0, sy_sign * (29.2 + i * 0.65), 0.90 - i * 0.22, 24.0 + i * 0.8, 0.82, 0.30)

    # --- 2. 2-Story Neoclassical Travertine Colonnaded Podium (z = 1.05 .. 9.6) ---
    # Recessed glazed arcade core behind colonnade
    arcade_pts = _rounded_rect_pts(37.6, 22.8, 4.8, corner_segs=10)
    _add_extruded_poly(bm_gl, arcade_pts, 1.05, 8.65, uv_u=0.08, uv_v=0.10)
    # Stone spandrel band dividing 1st & 2nd floor podium glass
    sp_pts = _rounded_rect_pts(38.1, 23.2, 5.0, corner_segs=10)
    _add_extruded_poly(bm_st, sp_pts, 4.75, 5.35, uv_u=0.14, uv_v=0.14)

    # Grand perimeter travertine columns with stepped plinth bases, torus collars & capitals
    col_placed = []
    # Straight North/South edges (skip central portal opening x in (-9.5, 9.5))
    for x in (-34.0, -28.0, -22.0, -16.0, -11.0, 11.0, 16.0, 22.0, 28.0, 34.0):
        col_placed.append((x, -26.2))
        col_placed.append((x, 26.2))
    # Straight East/West edges
    for y in (-18.0, -12.0, -6.0, 0.0, 6.0, 12.0, 18.0):
        col_placed.append((-41.2, y))
        col_placed.append((41.2, y))
    # Curved corner columns (3 per quarter-circle for smooth neoclassical wrap)
    for cx0, cy0, a0, a1 in (
        (36.0, -21.0, -math.pi * 0.5, 0.0),
        (36.0, 21.0, 0.0, math.pi * 0.5),
        (-36.0, 21.0, math.pi * 0.5, math.pi),
        (-36.0, -21.0, math.pi, math.pi * 1.5),
    ):
        for t in (0.28, 0.72):
            a = a0 + (a1 - a0) * t
            col_placed.append((cx0 + math.cos(a) * 5.2, cy0 + math.sin(a) * 5.2))
    for cx, cy in col_placed:
        add_box(bm_st, cx, cy, 1.48, 1.55, 1.55, 0.86)
        add_torus_ring(bm_st, cx, cy, 1.98, 0.60, 0.10, maj_segs=16, min_segs=6)
        add_cyl(bm_st, cx, cy, 5.02, 0.58, 0.50, 6.26, 20)
        add_torus_ring(bm_st, cx, cy, 8.04, 0.54, 0.09, maj_segs=16, min_segs=6)
        add_box(bm_st, cx, cy, 8.32, 1.62, 1.62, 0.52)

    # Grand cantilevered South (-Y) & North (+Y) entrance canopies & atrium portals
    for sy_sign in (-1.0, 1.0):
        add_box(bm_dm, 0.0, sy_sign * 27.6, 5.45, 22.0, 4.8, 0.52)
        add_box(bm_wg, 0.0, sy_sign * 27.6, 5.15, 20.4, 3.8, 0.14)
        for sx in (-9.6, -4.8, 4.8, 9.6):
            add_cyl(bm_dm, sx, sy_sign * 29.3, 3.15, 0.14, 0.14, 4.4, 12)
        # Double-height portal framing piers
        for sx in (-11.2, 11.2):
            add_box(bm_st, sx, sy_sign * 25.8, 4.85, 2.2, 3.2, 7.6)

    # Overhanging podium entablature cornice & terrace parapet
    podium_top = _rounded_rect_pts(42.4, 27.4, 5.6, corner_segs=10)
    _add_extruded_poly(bm_st, podium_top, 8.55, 9.55, uv_u=0.14, uv_v=0.14)
    podium_lip = _rounded_rect_pts(43.2, 28.2, 5.9, corner_segs=10)
    _add_extruded_poly(bm_wf, podium_lip, 9.35, 9.75, uv_u=0.14, uv_v=0.14)
    # Rhythmic neoclassical dentil blocks under podium cornice
    for x in range(-36, 37, 2):
        for sy_s in (-27.85, 27.85):
            add_box(bm_st, float(x), sy_s, 9.22, 0.36, 0.44, 0.28)
    for y in range(-20, 21, 2):
        for sx_s in (-42.85, 42.85):
            add_box(bm_st, sx_s, float(y), 9.22, 0.44, 0.36, 0.28)
    add_box(bm_wg, 0.0, -27.45, 8.70, 72.0, 0.35, 0.18)
    add_box(bm_wg, 0.0, 27.45, 8.70, 72.0, 0.35, 0.18)

    # Podium terrace balustrade wall with rhythmic stone posts & top rail
    parapet_pts = _rounded_rect_pts(42.1, 27.1, 5.5, corner_segs=8)
    for i in range(len(parapet_pts)):
        p0 = parapet_pts[i]
        p1 = parapet_pts[(i + 1) % len(parapet_pts)]
        mx, my = (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5
        seg = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        ang = math.atan2(p1[1] - p0[1], p1[0] - p0[0])
        add_box(bm_st, mx, my, 10.12, seg + 0.12, 0.32, 0.78, rot_z=ang)
        add_box(bm_dm, mx, my, 10.62, seg + 0.14, 0.42, 0.12, rot_z=ang)
        add_box(bm_st, p0[0], p0[1], 10.22, 0.46, 0.46, 0.96, rot_z=ang)

    # --- 3. Stepped Curved/Chamfered Reflective Blue-Glass Tower (z = 9.55 .. 25.4) ---
    # Lower glass volume (z = 9.55 .. 20.8, 72m x 44m, curved corners r=8.2m)
    t1_pts = _rounded_rect_pts(36.0, 22.0, 8.2, corner_segs=14)
    _add_extruded_poly(bm_gl, t1_pts, 9.55, 20.85, uv_u=0.075, uv_v=0.09)
    # Crisp horizontal floor spandrel bands wrapping curved corners
    for z_band in (12.8, 16.0, 19.2):
        b_pts = _rounded_rect_pts(36.35, 22.35, 8.35, corner_segs=14)
        _add_extruded_poly(bm_wf, b_pts, z_band, z_band + 0.46, uv_u=0.14, uv_v=0.14)

    # Vertical white fins along all straight sides and around curved corners
    fin_placed = []
    for i in range(len(t1_pts)):
        x, y = t1_pts[i]
        if all(math.hypot(x - px, y - py) >= 2.1 for px, py in fin_placed):
            fin_placed.append((x, y))
    for x in range(-26, 27, 3):
        for sy_s in (-22.25, 22.25):
            add_box(bm_wf, float(x), sy_s, 15.2, 0.32, 0.86, 11.4)
    for y in range(-12, 13, 3):
        for sx_s in (-36.25, 36.25):
            add_box(bm_wf, sx_s, float(y), 15.2, 0.86, 0.32, 11.4)
    for cx, cy in fin_placed:
        if abs(cx) > 27.0 and abs(cy) > 13.0:
            ang = math.atan2(cy - math.copysign(13.8, cy), cx - math.copysign(27.8, cx))
            add_box(bm_wf, cx + math.cos(ang) * 0.32, cy + math.sin(ang) * 0.32, 15.2, 0.86, 0.32, 11.4, rot_z=ang)

    # Stepped mid-cornice shelf (z = 20.85 .. 21.65)
    shelf_pts = _rounded_rect_pts(37.4, 23.4, 8.8, corner_segs=14)
    _add_extruded_poly(bm_st, shelf_pts, 20.85, 21.45, uv_u=0.14, uv_v=0.14)
    shelf_lip = _rounded_rect_pts(38.2, 24.2, 9.1, corner_segs=14)
    _add_extruded_poly(bm_wf, shelf_lip, 21.45, 21.80, uv_u=0.14, uv_v=0.14)

    # Upper setback executive crown tier (z = 21.8 .. 25.0, 58m x 32m, r=6.8m)
    t2_pts = _rounded_rect_pts(29.0, 16.0, 6.8, corner_segs=14)
    _add_extruded_poly(bm_gl, t2_pts, 21.80, 25.00, uv_u=0.08, uv_v=0.10)
    for x in range(-21, 22, 3):
        for sy_s in (-16.22, 16.22):
            add_box(bm_wf, float(x), sy_s, 23.4, 0.32, 0.78, 3.25)
    for y in range(-9, 10, 3):
        for sx_s in (-29.22, 29.22):
            add_box(bm_wf, sx_s, float(y), 23.4, 0.78, 0.32, 3.25)
    fin2_placed = []
    for x, y in t2_pts:
        if abs(x) > 22.0 and abs(y) > 9.0 and all(math.hypot(x - px, y - py) >= 2.1 for px, py in fin2_placed):
            fin2_placed.append((x, y))
            ang = math.atan2(y - math.copysign(9.2, y), x - math.copysign(22.2, x))
            add_box(bm_wf, x + math.cos(ang) * 0.28, y + math.sin(ang) * 0.28, 23.4, 0.78, 0.32, 3.25, rot_z=ang)

    # --- 4. Overhanging Cornice Crown & Rooftop Mechanical Core (z = 25.0 .. 26.6) ---
    crown_pts = _rounded_rect_pts(31.4, 18.4, 7.6, corner_segs=14)
    _add_extruded_poly(bm_st, crown_pts, 25.00, 25.65, uv_u=0.14, uv_v=0.14)
    crown_lip = _rounded_rect_pts(32.6, 19.6, 8.0, corner_segs=14)
    _add_extruded_poly(bm_wf, crown_lip, 25.65, 26.25, uv_u=0.14, uv_v=0.14)
    for x in range(-22, 23, 2):
        for sy_s in (-18.8, 18.8):
            add_box(bm_wf, float(x), sy_s, 25.55, 0.32, 0.42, 0.24)
    # Recessed rooftop mechanical enclosure & skylight bar
    add_box(bm_dm, 0.0, 0.0, 26.45, 26.0, 11.0, 0.65)
    add_box(bm_gl, 0.0, 0.0, 26.90, 18.0, 6.2, 0.36)
    # Subtle cornice cove glow band
    add_box(bm_wg, 0.0, -18.55, 25.12, 42.0, 0.30, 0.16)
    add_box(bm_wg, 0.0, 18.55, 25.12, 42.0, 0.30, 0.16)

    finish_obj(bm_st, "Poytaxt_Stone", stone, smooth=False, uv_scale=0.14)
    finish_obj(bm_gl, "Poytaxt_Glass", glass, smooth=True, keep_uv=True)
    finish_obj(bm_wf, "Poytaxt_WhiteFin", white_fin, smooth=False, uv_scale=0.18)
    finish_obj(bm_gr, "Poytaxt_Granite", granite, smooth=False, uv_scale=0.14)
    finish_obj(bm_dm, "Poytaxt_DarkMetal", dark_metal, smooth=False, uv_scale=0.22)
    finish_obj(bm_wg, "Poytaxt_WarmGlow", warm_glow, smooth=False, uv_scale=0.2)

    export_glb("poytaxt_business_center.glb")


# ---------------------------------------------------------------------------
# 4. Amir Temur Monument (< 0.9 MB, crisp 512px textures, refined bronze statue)
# ---------------------------------------------------------------------------
def build_amir_temur_monument():
    clear_scene()
    granite = make_mat(
        "Monument_Granite", (0.76, 0.73, 0.69, 1.0), roughness=0.74,
        tex_diff="concrete_diff.jpg", tex_nor="concrete_nor.jpg", normal_strength=0.60,
    )
    stone = make_mat(
        "Monument_Stone", (0.88, 0.85, 0.80, 1.0), roughness=0.66,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.58,
    )
    marble = make_mat("Monument_Pedestal", (0.21, 0.18, 0.17, 1.0), roughness=0.28, metallic=0.15)
    lawn = make_mat("Monument_Lawn", (0.21, 0.40, 0.17, 1.0), roughness=0.92)
    flowers = make_mat("Monument_Flowers", (0.68, 0.18, 0.16, 1.0), roughness=0.88)
    bronze = make_mat("Monument_Bronze", (0.22, 0.17, 0.11, 1.0), roughness=0.38, metallic=0.84)

    bm_gr = bmesh.new()
    bm_st = bmesh.new()
    bm_m = bmesh.new()
    bm_l = bmesh.new()
    bm_f = bmesh.new()
    bm_b = bmesh.new()

    # --- Octagonal granite plaza base (z = 0.0 .. 1.6) ---
    add_cyl(bm_gr, 0.0, 0.0, 0.14, 21.0, 20.8, 0.28, 32)
    # 8 stepped octagonal coping walls & outer stone kerb ring
    add_cyl(bm_st, 0.0, 0.0, 0.60, 8.95, 8.45, 0.74, 8, rot_z=math.pi / 8)
    add_cyl(bm_st, 0.0, 0.0, 1.24, 6.30, 5.95, 0.64, 8, rot_z=math.pi / 8)
    add_cyl(bm_st, 0.0, 0.0, 0.30, 17.85, 17.85, 0.14, 32)
    # 8 ornamental plaza bollards with beveled stone caps & bronze collar rings
    for i in range(8):
        a = (i / 8) * math.tau
        bx, by = math.cos(a) * 19.2, math.sin(a) * 19.2
        add_cyl(bm_st, bx, by, 0.64, 0.28, 0.23, 1.02, 12)
        add_sphere(bm_st, bx, by, 1.18, 0.25, 0.25, 0.16, u_segs=10, v_segs=6)
        add_torus_ring(bm_b, bx, by, 1.02, 0.25, 0.035, maj_segs=12, min_segs=6)

    # --- Manicured grass & crimson flower bed rings ---
    add_cyl(bm_l, 0.0, 0.0, 0.32, 17.45, 17.45, 0.09, 32)
    add_cyl(bm_f, 0.0, 0.0, 0.37, 13.55, 13.55, 0.10, 32)
    add_cyl(bm_st, 0.0, 0.0, 0.34, 13.85, 13.85, 0.08, 32)

    # --- Dark polished marble pedestal (z = 1.56 .. 6.72) ---
    add_box(bm_m, 0.0, 0.0, 1.88, 3.95, 6.75, 0.64)
    add_box(bm_m, 0.0, 0.0, 3.98, 3.22, 6.02, 4.58)
    add_box(bm_m, 0.0, 0.0, 6.48, 3.82, 6.62, 0.52)
    # Bronze ornamental relief plaque frames on long & front/back faces
    for sx in (-1.63, 1.63):
        add_box(bm_b, sx, 0.0, 4.10, 0.10, 3.60, 1.55)
    for sy in (-3.03, 3.03):
        add_box(bm_b, 0.0, sy, 4.10, 1.85, 0.10, 1.40)

    # --- Sculpted Bronze Equestrian Amir Temur Statue (smooth, NO Subsurf bloat!) ---
    # Rearing warhorse torso: chest, ribcage, croup
    add_sphere(bm_b, 0.0, 0.72, 8.46, 0.74, 1.06, 0.78, u_segs=20, v_segs=14, rot_x=-0.10)
    add_sphere(bm_b, 0.0, -0.08, 8.26, 0.68, 0.96, 0.70, u_segs=18, v_segs=12)
    add_sphere(bm_b, 0.0, -0.92, 8.18, 0.72, 1.04, 0.72, u_segs=20, v_segs=14, rot_x=0.08)

    # Arched muscular neck & mane ridge
    add_cyl(bm_b, 0.0, 1.38, 9.18, 0.54, 0.36, 1.25, 16, rot_x=-0.52)
    add_cyl(bm_b, 0.0, 1.72, 9.85, 0.36, 0.28, 0.85, 16, rot_x=-0.38)
    add_sphere(bm_b, 0.0, 1.32, 9.52, 0.16, 0.28, 0.68, u_segs=12, v_segs=8, rot_x=-0.45)  # Flowing mane
    # Horse head, muzzle, ears & brow
    add_sphere(bm_b, 0.0, 2.08, 10.16, 0.26, 0.50, 0.27, u_segs=16, v_segs=12, rot_x=0.38)
    add_sphere(bm_b, 0.0, 2.46, 9.96, 0.17, 0.28, 0.16, u_segs=12, v_segs=8, rot_x=0.45)
    add_cyl(bm_b, -0.15, 1.90, 10.48, 0.06, 0.02, 0.26, 8, rot_x=-0.2, rot_y=0.18)
    add_cyl(bm_b, 0.15, 1.90, 10.48, 0.06, 0.02, 0.26, 8, rot_x=-0.2, rot_y=-0.18)

    # Sweeping horse tail (connected seamlessly into croup via joint sphere)
    def add_seg_limb(p0, p1, r0, r1, segs=12):
        mid = (p0 + p1) * 0.5
        d = p1 - p0
        q = d.normalized().to_track_quat("Z", "X")
        m = Matrix.Translation(mid) @ q.to_matrix().to_4x4()
        bmesh.ops.create_cone(bm_b, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=d.length, matrix=m)

    t0 = Vector((0.0, -1.55, 8.28))
    t1 = Vector((0.0, -1.96, 7.68))
    t2 = Vector((0.0, -2.10, 7.05))
    add_seg_limb(t0, t1, 0.22, 0.16, 12)
    add_sphere(bm_b, t1.x, t1.y, t1.z, 0.16, 0.16, 0.16, u_segs=10, v_segs=8)
    add_seg_limb(t1, t2, 0.16, 0.06, 10)

    # 4 articulated horse legs with shoulder/thigh, lower cannon & hooves
    def add_horse_leg(side_x, y_top, z_top, y_mid, z_mid, y_bot, z_bot, r_top=0.24):
        add_seg_limb(Vector((side_x, y_top, z_top)), Vector((side_x, y_mid, z_mid)), r_top, r_top * 0.58, 12)
        add_seg_limb(Vector((side_x, y_mid, z_mid)), Vector((side_x, y_bot, z_bot)), r_top * 0.56, r_top * 0.36, 12)
        add_sphere(bm_b, side_x, y_mid, z_mid, r_top * 0.52, r_top * 0.52, r_top * 0.50, u_segs=10, v_segs=8)
        add_cyl(bm_b, side_x, y_bot, z_bot + 0.06, r_top * 0.50, r_top * 0.42, 0.18, 10)

    # Hind legs planted firmly on plinth cap (z=6.74)
    add_horse_leg(-0.42, -1.10, 7.98, -1.32, 7.36, -1.18, 6.74, r_top=0.26)
    add_horse_leg(0.42, -1.10, 7.98, -1.28, 7.36, -1.04, 6.74, r_top=0.26)
    # Front right leg planted, front left raised dynamically
    add_horse_leg(0.40, 1.02, 8.10, 1.12, 7.42, 1.02, 6.74, r_top=0.24)
    add_horse_leg(-0.40, 1.08, 8.16, 1.56, 7.82, 1.32, 7.26, r_top=0.24)

    # Sculpted saddlecloth draping smoothly over horse barrel
    add_sphere(bm_b, 0.0, -0.05, 8.50, 0.72, 0.76, 0.42, u_segs=16, v_segs=10)

    # Armored Amir Temur rider: torso, shoulders, sculpted draped cape, head, helmet & raised arm
    add_sphere(bm_b, 0.0, -0.04, 9.68, 0.46, 0.34, 0.70, u_segs=18, v_segs=12)
    add_sphere(bm_b, 0.0, -0.04, 10.18, 0.54, 0.30, 0.22, u_segs=14, v_segs=10)  # Armored shoulders
    # Draped royal bronze cloak (narrow at shoulders, gracefully widening over croup!)
    c_top = Vector((0.0, -0.22, 10.18))
    c_mid = Vector((0.0, -0.60, 9.48))
    c_bot = Vector((0.0, -0.96, 8.80))
    m_c1 = Matrix.Translation((c_top + c_mid) * 0.5) @ (c_mid - c_top).normalized().to_track_quat("Z", "X").to_matrix().to_4x4() @ Matrix.Diagonal((0.88, 0.34, 1.0, 1.0))
    bmesh.ops.create_cone(bm_b, cap_ends=True, cap_tris=False, segments=14, radius1=0.38, radius2=0.52, depth=(c_mid - c_top).length, matrix=m_c1)
    m_c2 = Matrix.Translation((c_mid + c_bot) * 0.5) @ (c_bot - c_mid).normalized().to_track_quat("Z", "X").to_matrix().to_4x4() @ Matrix.Diagonal((0.96, 0.28, 1.0, 1.0))
    bmesh.ops.create_cone(bm_b, cap_ends=True, cap_tris=False, segments=14, radius1=0.52, radius2=0.60, depth=(c_bot - c_mid).length, matrix=m_c2)
    add_sphere(bm_b, 0.0, -0.18, 10.18, 0.44, 0.20, 0.16, u_segs=12, v_segs=8)
    # Rider legs astride saddle
    add_seg_limb(Vector((-0.44, 0.02, 9.10)), Vector((-0.66, 0.18, 8.15)), 0.17, 0.12, 10)
    add_seg_limb(Vector((0.44, 0.02, 9.10)), Vector((0.66, 0.18, 8.15)), 0.17, 0.12, 10)
    # Neck, head, beard profile & tall Timurid conical helmet with spire
    add_cyl(bm_b, 0.0, 0.0, 10.42, 0.18, 0.16, 0.32, 12)
    add_sphere(bm_b, 0.0, 0.02, 10.72, 0.25, 0.27, 0.29, u_segs=16, v_segs=12)
    add_cyl(bm_b, 0.0, 0.0, 11.06, 0.24, 0.07, 0.42, 12)
    add_cyl(bm_b, 0.0, 0.0, 11.36, 0.04, 0.015, 0.24, 8)
    # Left arm holding reins forward
    add_seg_limb(Vector((-0.42, 0.02, 10.12)), Vector((-0.44, 0.62, 9.68)), 0.13, 0.10, 10)
    # Right arm raised outward in iconic commanding gesture
    add_seg_limb(Vector((0.42, 0.02, 10.12)), Vector((0.76, 0.46, 10.48)), 0.13, 0.10, 10)
    add_sphere(bm_b, 0.80, 0.50, 10.52, 0.10, 0.10, 0.09, u_segs=8, v_segs=6)

    finish_obj(bm_gr, "Monument_Granite", granite, smooth=False, uv_scale=0.14)
    finish_obj(bm_st, "Monument_Stone", stone, smooth=False, uv_scale=0.18)
    finish_obj(bm_m, "Monument_Pedestal", marble, smooth=False, uv_scale=0.15)
    finish_obj(bm_l, "Monument_Lawn", lawn, smooth=False, uv_scale=0.15)
    finish_obj(bm_f, "Monument_Flowers", flowers, smooth=False, uv_scale=0.15)
    obj_bronze = finish_obj(bm_b, "Monument_Bronze", bronze, smooth=False, uv_scale=0.25)
    # Smooth ONLY the sculpted statue (z > 6.65); keep pedestal plaques & rings crisp!
    for p in obj_bronze.data.polygons:
        if p.center.z > 6.65:
            p.use_smooth = True

    export_glb("amir_temur_monument.glb")


if __name__ == "__main__":
    build_tashkent_chimes()
    build_tsul_law_university()
    build_poytaxt_business_center()
    build_amir_temur_monument()
    print("=== Amir Temur West landmarks exported ===")
