"""Build Navoi Opera Theatre, Trade Unions Palace, and Broadway Sayilgoh landmarks.

Run headless via:
  /opt/homebrew/bin/blender --background --python pipeline/landmarks_broadway_navoi.py

Exports to public/assets/landmarks/:
  - navoi_theatre.glb        (~109m x 70m, south front -Y)
  - trade_unions_palace.glb  (~96m x 44m, h ~24m, south front -Y)
  - broadway_sayilgoh.glb    (~52m x 40m, h ~15m, south promenade -Y)

Strict glTF texture discipline:
  - 512px JPEGs only from pipeline/cache/tex_512/ and pipeline/cache/wikimedia/textures/
  - Direct ShaderNodeTexImage -> Base Color / Normal Map (never Mix/Math nodes)
  - Draco compression level 6, JPEG export quality 80
  - Grounded strictly at z = 0.0 in Blender (+Y up in glTF)
"""

import math
import os
import bpy
import bmesh
from mathutils import Matrix, Vector

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TEX_DIR = os.path.join(REPO_ROOT, "pipeline", "cache", "tex_512")
WIKI_TEX_DIR = os.path.join(REPO_ROOT, "pipeline", "cache", "wikimedia", "textures")
OUT_DIR = os.path.join(REPO_ROOT, "public", "assets", "landmarks")
os.makedirs(OUT_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Scene, Material & Export Helpers
# ---------------------------------------------------------------------------

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _resolve_tex(filename, search_dirs=(TEX_DIR, WIKI_TEX_DIR)):
    for d in search_dirs:
        p = os.path.join(d, filename)
        if os.path.exists(p):
            return p
    raise FileNotFoundError(f"Texture not found: {filename} in {search_dirs}")


def _load_image(filename, colorspace="sRGB"):
    path = _resolve_tex(filename)
    for img in bpy.data.images:
        if os.path.abspath(img.filepath) == path:
            img.colorspace_settings.name = colorspace
            return img
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = colorspace
    return img


def make_mat(
    name,
    base_color=(0.88, 0.84, 0.76, 1.0),
    roughness=0.72,
    metallic=0.0,
    tex_diff=None,
    tex_nor=None,
    normal_strength=0.85,
    emission=None,
    emission_strength=0.0,
    double_sided=False,
):
    """Create a glTF-safe Principled BSDF material with ZERO Mix/Math nodes."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = not double_sided
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (420, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (120, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    if tex_diff:
        img_d = _load_image(tex_diff, "sRGB")
        node_d = nt.nodes.new("ShaderNodeTexImage")
        node_d.image = img_d
        node_d.location = (-260, 140)
        nt.links.new(node_d.outputs["Color"], bsdf.inputs["Base Color"])

    if tex_nor:
        img_n = _load_image(tex_nor, "Non-Color")
        node_n = nt.nodes.new("ShaderNodeTexImage")
        node_n.image = img_n
        node_n.location = (-260, -140)
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = normal_strength
        nm.location = (-20, -140)
        nt.links.new(node_n.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def apply_box_uv(bm, uv_scale=0.14):
    """Assign world-space box-projected UVs only to faces that don't have custom UVs."""
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * uv_scale, co.y * uv_scale
            elif ax >= ay:
                u, v = co.y * uv_scale, co.z * uv_scale
            else:
                u, v = co.x * uv_scale, co.z * uv_scale
            loop[uv_layer].uv = (u, v)


def finalize_bmesh(bm, name, mat, box_uv_scale=0.14, auto_uv=True, smooth=False):
    if len(bm.verts) == 0 or len(bm.faces) == 0:
        bm.free()
        return None
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if auto_uv:
        apply_box_uv(bm, box_uv_scale)
    else:
        bm.loops.layers.uv.verify()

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


def ground_scene_to_zero():
    """Shift all mesh objects vertically so global min z is strictly 0.0."""
    min_z = float("inf")
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH":
            for v in obj.data.vertices:
                wz = (obj.matrix_world @ v.co).z
                if wz < min_z:
                    min_z = wz
    if min_z != float("inf") and abs(min_z) > 1e-6:
        for obj in bpy.context.scene.objects:
            if obj.type == "MESH":
                obj.location.z -= min_z
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)


def report_scene_stats(label):
    total_tris = 0
    mats = set()
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in meshes:
        o.data.calc_loop_triangles()
        total_tris += len(o.data.loop_triangles)
        for m in o.data.materials:
            if m:
                mats.add(m.name)
        for v in o.data.vertices:
            p = o.matrix_world @ v.co
            mn.x, mn.y, mn.z = min(mn.x, p.x), min(mn.y, p.y), min(mn.z, p.z)
            mx.x, mx.y, mx.z = max(mx.x, p.x), max(mx.y, p.y), max(mx.z, p.z)
    sz = mx - mn
    print(
        f"[build] {label}: meshes={len(meshes)} mats={len(mats)} tris={total_tris} "
        f"bbox=({sz.x:.1f} x {sz.y:.1f} x {sz.z:.1f}m) minZ={mn.z:.4f}"
    )


def export_glb(filename):
    ground_scene_to_zero()
    report_scene_stats(filename)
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
    kb = os.path.getsize(out_path) / 1024.0
    print(f"[export] {filename}: {kb:.1f} KB ({kb / 1024.0:.3f} MB)")


# ---------------------------------------------------------------------------
# Procedural Geometry Helpers (Clean UVs & Low-Waste Architectural Detail)
# ---------------------------------------------------------------------------

def add_box(bm, cx, cy, cz, sx, sy, sz, rot_z=0.0):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def add_cyl(bm, cx, cy, cz, r1, r2, h, segs=12, rot_x=0.0, rot_y=0.0, rot_z=0.0):
    rot = Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Rotation(rot_y, 4, "Y") @ Matrix.Rotation(rot_x, 4, "X")
    m = Matrix.Translation((cx, cy, cz)) @ rot
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m
    )


def add_uv_box_panel(bm, cx, cy, cz, width, height, depth, facing="-Y", u0=0.0, u1=1.0, v0=0.0, v1=1.0):
    """Box with exact upright 0..1 UVs on its outer vertical faces (ideal for windows & shopfronts)."""
    uv_layer = bm.loops.layers.uv.verify()
    hw, hh, hd = width * 0.5, height * 0.5, depth * 0.5
    if facing in ("-Y", "+Y"):
        sx, sy, sz = width, depth, height
    else:
        sx, sy, sz = depth, width, height

    verts = [
        bm.verts.new((cx - sx * 0.5, cy - sy * 0.5, cz - sz * 0.5)),  # 0
        bm.verts.new((cx + sx * 0.5, cy - sy * 0.5, cz - sz * 0.5)),  # 1
        bm.verts.new((cx + sx * 0.5, cy + sy * 0.5, cz - sz * 0.5)),  # 2
        bm.verts.new((cx - sx * 0.5, cy + sy * 0.5, cz - sz * 0.5)),  # 3
        bm.verts.new((cx - sx * 0.5, cy - sy * 0.5, cz + sz * 0.5)),  # 4
        bm.verts.new((cx + sx * 0.5, cy - sy * 0.5, cz + sz * 0.5)),  # 5
        bm.verts.new((cx + sx * 0.5, cy + sy * 0.5, cz + sz * 0.5)),  # 6
        bm.verts.new((cx - sx * 0.5, cy + sy * 0.5, cz + sz * 0.5)),  # 7
    ]
    # Face vertex lists oriented outward
    face_defs = [
        (0, 1, 5, 4),  # -Y
        (2, 3, 7, 6),  # +Y
        (1, 2, 6, 5),  # +X
        (3, 0, 4, 7),  # -X
        (4, 5, 6, 7),  # +Z
        (3, 2, 1, 0),  # -Z
    ]
    for fi, idx in enumerate(face_defs):
        f = bm.faces.new([verts[i] for i in idx])
        if fi in (0, 1, 2, 3):
            coords = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
        else:
            coords = [(0.0, 0.0), (0.08, 0.0), (0.08, 0.08), (0.0, 0.08)]
        for loop, uv in zip(f.loops, coords):
            loop[uv_layer].uv = uv


def add_frieze_band_rect(bm, cx, cy, z0, z1, sx, sy, tile_aspect=1.0):
    """Wrap a rectangular band with v=0..1 vertically and continuous horizontal U."""
    uv_layer = bm.loops.layers.uv.verify()
    h = z1 - z0
    hx, hy = sx * 0.5, sy * 0.5
    corners_b = [
        bm.verts.new((cx - hx, cy - hy, z0)),
        bm.verts.new((cx + hx, cy - hy, z0)),
        bm.verts.new((cx + hx, cy + hy, z0)),
        bm.verts.new((cx - hx, cy + hy, z0)),
    ]
    corners_t = [
        bm.verts.new((cx - hx, cy - hy, z1)),
        bm.verts.new((cx + hx, cy - hy, z1)),
        bm.verts.new((cx + hx, cy + hy, z1)),
        bm.verts.new((cx - hx, cy + hy, z1)),
    ]
    sides = [(0, 1, sx), (1, 2, sy), (2, 3, sx), (3, 0, sy)]
    for i0, i1, length in sides:
        rep = max(1.0, round(length / max(0.5, h * tile_aspect)))
        f = bm.faces.new([corners_b[i0], corners_b[i1], corners_t[i1], corners_t[i0]])
        uvs = [(0.0, 0.0), (rep, 0.0), (rep, 1.0), (0.0, 1.0)]
        for loop, uv in zip(f.loops, uvs):
            loop[uv_layer].uv = uv
    # Cap top & bottom with edge color strip
    for verts in (corners_t, list(reversed(corners_b))):
        f = bm.faces.new(verts)
        for loop in f.loops:
            loop[uv_layer].uv = (0.0, 0.02)


def add_extruded_polygon_wall(bm, pts_xz, cy, depth, facing="-Y", uv_mode="box", uv_scale=0.14):
    """Extrude a 2D polygon given in (u_local, z) along the normal axis centered at cy."""
    uv_layer = bm.loops.layers.uv.verify()
    hd = depth * 0.5
    n = len(pts_xz)
    if facing in ("-Y", "+Y"):
        front = [bm.verts.new((u, cy - hd, z)) for u, z in pts_xz]
        back = [bm.verts.new((u, cy + hd, z)) for u, z in pts_xz]
    else:
        front = [bm.verts.new((cy - hd, u, z)) for u, z in pts_xz]
        back = [bm.verts.new((cy + hd, u, z)) for u, z in pts_xz]

    f_front = bm.faces.new(front)
    f_back = bm.faces.new(list(reversed(back)))
    side_faces = []
    for i in range(n):
        j = (i + 1) % n
        side_faces.append(bm.faces.new([front[i], front[j], back[j], back[i]]))

    if uv_mode == "fit":
        us = [p[0] for p in pts_xz]
        zs = [p[1] for p in pts_xz]
        umin, umax = min(us), max(us)
        zmin, zmax = min(zs), max(zs)
        du = max(1e-4, umax - umin)
        dz = max(1e-4, zmax - zmin)
        for f in (f_front, f_back):
            for loop in f.loops:
                co = loop.vert.co
                u_val = co.x if facing in ("-Y", "+Y") else co.y
                loop[uv_layer].uv = ((u_val - umin) / du, (co.z - zmin) / dz)
        for sf in side_faces:
            for loop in sf.loops:
                loop[uv_layer].uv = (0.05, 0.05)
    else:
        for f in (f_front, f_back) + tuple(side_faces):
            nrm = f.normal
            ax, ay, az = abs(nrm.x), abs(nrm.y), abs(nrm.z)
            for loop in f.loops:
                co = loop.vert.co
                if az >= ax and az >= ay:
                    uv = (co.x * uv_scale, co.y * uv_scale)
                elif ax >= ay:
                    uv = (co.y * uv_scale, co.z * uv_scale)
                else:
                    uv = (co.x * uv_scale, co.z * uv_scale)
                loop[uv_layer].uv = uv


def pointed_arch_profile(cx, spring_z, apex_z, half_w, segs_per_side=7):
    """Return points from left springer -> pointed apex -> right springer."""
    rise = apex_z - spring_z
    pts = []
    # Smooth two-centered Uzbek pointed (lancet) curve
    for i in range(segs_per_side + 1):
        t = i / segs_per_side
        u = cx - half_w * math.pow(1.0 - t, 1.38)
        z = spring_z + rise * math.sin(t * math.pi * 0.5)
        pts.append((u, z))
    for i in range(1, segs_per_side + 1):
        t = i / segs_per_side
        u = cx + half_w * math.pow(t, 1.38)
        z = spring_z + rise * math.cos(t * math.pi * 0.5)
        pts.append((u, z))
    return pts


def round_arch_profile(cx, spring_z, rise, half_w, segs=12):
    pts = []
    for i in range(segs + 1):
        a = math.pi * (1.0 - i / segs)
        pts.append((cx + math.cos(a) * half_w, spring_z + math.sin(a) * rise))
    return pts


def add_pointed_arch_spandrel(bm, cx, cy, z_top, spring_z, apex_z, bay_w, arch_w, depth, facing="-Y", segs_per_side=7):
    """Solid masonry spandrel filling from arch extrados up to horizontal top edge z_top."""
    hw = arch_w * 0.5
    bhw = bay_w * 0.5
    arch_pts = pointed_arch_profile(cx, spring_z, apex_z, hw, segs_per_side=segs_per_side)
    # Build two neat closed halves (left and right of apex) to avoid concave n-gon triangulation issues
    mid = segs_per_side
    left_half = [(cx - bhw, spring_z), (cx - bhw, z_top), (cx, z_top)] + list(reversed(arch_pts[: mid + 1]))
    right_half = [(cx, z_top), (cx + bhw, z_top), (cx + bhw, spring_z)] + list(reversed(arch_pts[mid:]))
    add_extruded_polygon_wall(bm, left_half, cy, depth, facing=facing)
    add_extruded_polygon_wall(bm, right_half, cy, depth, facing=facing)


def add_pointed_arch_molding(bm, cx, cy, spring_z, apex_z, arch_w, rim_w, depth, facing="-Y", segs_per_side=7):
    """Raised projecting voussoir molding tracing the pointed arch."""
    hw = arch_w * 0.5
    inner = pointed_arch_profile(cx, spring_z, apex_z, hw, segs_per_side=segs_per_side)
    outer = pointed_arch_profile(cx, spring_z, apex_z + rim_w, hw + rim_w, segs_per_side=segs_per_side)
    for i in range(len(inner) - 1):
        quad = [inner[i], inner[i + 1], outer[i + 1], outer[i]]
        add_extruded_polygon_wall(bm, quad, cy, depth, facing=facing)


def add_pointed_tympanum(bm, cx, cy, spring_z, apex_z, arch_w, depth, facing="-Y", segs_per_side=7):
    """Carved ganch tympanum filling a pointed arch lunette with clean 0..1 UVs."""
    pts = pointed_arch_profile(cx, spring_z, apex_z, arch_w * 0.5, segs_per_side=segs_per_side)
    add_extruded_polygon_wall(bm, pts, cy, depth, facing=facing, uv_mode="fit")


def add_round_arch_spandrel(bm, cx, cy, z_top, spring_z, rise, bay_w, arch_w, depth, facing="-Y", segs=10):
    hw = arch_w * 0.5
    bhw = bay_w * 0.5
    arch_pts = round_arch_profile(cx, spring_z, rise, hw, segs=segs)
    mid = segs // 2
    left_half = [(cx - bhw, spring_z), (cx - bhw, z_top), (cx, z_top)] + list(reversed(arch_pts[: mid + 1]))
    right_half = [(cx, z_top), (cx + bhw, z_top), (cx + bhw, spring_z)] + list(reversed(arch_pts[mid:]))
    add_extruded_polygon_wall(bm, left_half, cy, depth, facing=facing)
    add_extruded_polygon_wall(bm, right_half, cy, depth, facing=facing)


def add_fluted_column(bm, cx, cy, z_base, height, r_bottom, r_top, flutes=10, rings=3):
    """Fluted neoclassical column with molded square plinth, torus base, and stepped capital."""
    plinth_h = min(0.85, height * 0.06)
    base_h = min(0.55, height * 0.04)
    cap_h = min(1.25, height * 0.09)
    shaft_z0 = z_base + plinth_h + base_h
    shaft_h = max(1.0, height - plinth_h - base_h - cap_h)

    # Plinth & torus base
    add_box(bm, cx, cy, z_base + plinth_h * 0.5, r_bottom * 2.55, r_bottom * 2.55, plinth_h)
    add_cyl(bm, cx, cy, z_base + plinth_h + base_h * 0.45, r_bottom * 1.24, r_bottom * 1.12, base_h * 0.9, segs=12)

    # Fluted shaft with subtle entasis
    n_pts = flutes * 2
    ring_verts = []
    for ri in range(rings + 1):
        t = ri / rings
        z = shaft_z0 + t * shaft_h
        entasis = math.sin(t * math.pi) * (r_bottom * 0.045)
        r_base = r_bottom * (1.0 - t) + r_top * t + entasis
        verts = []
        for si in range(n_pts):
            ang = 2.0 * math.pi * si / n_pts
            # Alternate crest and recessed flute valley
            r = r_base if (si % 2 == 0) else r_base * 0.89
            verts.append(bm.verts.new((cx + math.cos(ang) * r, cy + math.sin(ang) * r, z)))
        ring_verts.append(verts)
    for ri in range(rings):
        v0 = ring_verts[ri]
        v1 = ring_verts[ri + 1]
        for si in range(n_pts):
            sn = (si + 1) % n_pts
            bm.faces.new([v0[si], v0[sn], v1[sn], v1[si]])
    bm.faces.new(list(reversed(ring_verts[0])))
    bm.faces.new(ring_verts[-1])

    # Stepped classical capital + abacus
    cz0 = shaft_z0 + shaft_h
    add_cyl(bm, cx, cy, cz0 + cap_h * 0.16, r_top * 1.14, r_top * 1.18, cap_h * 0.32, segs=12)
    add_cyl(bm, cx, cy, cz0 + cap_h * 0.52, r_top * 1.04, r_top * 1.44, cap_h * 0.44, segs=12)
    add_box(bm, cx, cy, cz0 + cap_h * 0.86, r_top * 2.95, r_top * 2.95, cap_h * 0.28)


def add_octagonal_pillar(bm, cx, cy, z_base, height, r_bottom, r_top):
    """Uzbek-classicist chamfered/octagonal pilaster or colonnette with stepped capital."""
    add_box(bm, cx, cy, z_base + 0.38, r_bottom * 2.3, r_bottom * 2.3, 0.76)
    add_cyl(bm, cx, cy, z_base + 0.76 + (height - 1.56) * 0.5, r_bottom, r_top, height - 1.56, segs=8, rot_z=math.pi / 8)
    add_cyl(bm, cx, cy, z_base + height - 0.56, r_top * 1.05, r_top * 1.38, 0.48, segs=8, rot_z=math.pi / 8)
    add_box(bm, cx, cy, z_base + height - 0.18, r_top * 2.65, r_top * 2.65, 0.36)


def add_balustrade_run(bm, x0, y0, x1, y1, z_base, height=1.25, spacing=1.55, thick=0.38, add_ends=True, trim_ends=0.0):
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy)
    if length < 0.4 + trim_ends * 2.0:
        return
    ux, uy = dx / length, dy / length
    sx0, sy0 = x0 + ux * trim_ends, y0 + uy * trim_ends
    sx1, sy1 = x1 - ux * trim_ends, y1 - uy * trim_ends
    span = math.hypot(sx1 - sx0, sy1 - sy0)
    ang = math.atan2(dy, dx)
    cx, cy = (sx0 + sx1) * 0.5, (sy0 + sy1) * 0.5
    # Bottom plinth and top coping rail
    add_box(bm, cx, cy, z_base + 0.14, span, thick * 1.15, 0.28, rot_z=ang)
    add_box(bm, cx, cy, z_base + height - 0.11, span, thick * 1.30, 0.22, rot_z=ang)
    # Periodic balusters
    count = max(1, int(span / spacing))
    bal_h = max(0.3, height - 0.50)
    bal_z = z_base + 0.28 + bal_h * 0.5
    for i in range(1, count):
        t = i / count
        bx, by = sx0 + (sx1 - sx0) * t, sy0 + (sy1 - sy0) * t
        add_box(bm, bx, by, bal_z, thick * 0.52, thick * 0.52, bal_h, rot_z=ang + math.pi * 0.25)
    if add_ends:
        ped_w = thick * 2.0
        for px, py in ((x0, y0), (x1, y1)):
            add_box(bm, px, py, z_base + height * 0.52, ped_w, ped_w, height * 1.04, rot_z=ang)
            add_box(bm, px, py, z_base + height * 1.08, ped_w * 1.18, ped_w * 1.18, 0.16, rot_z=ang)


def add_striped_awning(bm_terra, bm_navy, bm_iron, cx, cy, z_top, width, proj, drop, facing="-Y", stripes=7):
    """Crisp pitched canvas awning with alternating terracotta/navy stripe wedges and iron struts."""
    sw = width / stripes
    for i in range(stripes):
        bm = bm_terra if (i % 2 == 0) else bm_navy
        offset = -width * 0.5 + (i + 0.5) * sw
        hw = sw * 0.5
        if facing in ("-Y", "+Y"):
            sgn = -1.0 if facing == "-Y" else 1.0
            sx = cx + offset
            y0, y1 = cy, cy + sgn * proj
            p0 = bm.verts.new((sx - hw, y0, z_top))
            p1 = bm.verts.new((sx + hw, y0, z_top))
            p2 = bm.verts.new((sx + hw, y1, z_top - drop))
            p3 = bm.verts.new((sx - hw, y1, z_top - drop))
            p4 = bm.verts.new((sx - hw, y1, z_top - drop - 0.34))
            p5 = bm.verts.new((sx + hw, y1, z_top - drop - 0.34))
            # Underside depth offset for clean two-sided thickness without relying on culling
            p0b = bm.verts.new((sx - hw, y0, z_top - 0.06))
            p1b = bm.verts.new((sx + hw, y0, z_top - 0.06))
            p2b = bm.verts.new((sx + hw, y1 - sgn * 0.05, z_top - drop - 0.06))
            p3b = bm.verts.new((sx - hw, y1 - sgn * 0.05, z_top - drop - 0.06))
            bm.faces.new([p0, p1, p2, p3])
            bm.faces.new([p3, p2, p5, p4])
            bm.faces.new([p3b, p2b, p1b, p0b])
        else:
            sgn = -1.0 if facing == "-X" else 1.0
            sy = cy + offset
            x0, x1 = cx, cx + sgn * proj
            p0 = bm.verts.new((x0, sy - hw, z_top))
            p1 = bm.verts.new((x0, sy + hw, z_top))
            p2 = bm.verts.new((x1, sy + hw, z_top - drop))
            p3 = bm.verts.new((x1, sy - hw, z_top - drop))
            p4 = bm.verts.new((x1, sy - hw, z_top - drop - 0.34))
            p5 = bm.verts.new((x1, sy + hw, z_top - drop - 0.34))
            p0b = bm.verts.new((x0, sy - hw, z_top - 0.06))
            p1b = bm.verts.new((x0, sy + hw, z_top - 0.06))
            p2b = bm.verts.new((x1 - sgn * 0.05, sy + hw, z_top - drop - 0.06))
            p3b = bm.verts.new((x1 - sgn * 0.05, sy - hw, z_top - drop - 0.06))
            bm.faces.new([p0, p1, p2, p3])
            bm.faces.new([p3, p2, p5, p4])
            bm.faces.new([p3b, p2b, p1b, p0b])

    # Thin angled wrought-iron side struts
    for s_off in (-width * 0.44, width * 0.44):
        if facing in ("-Y", "+Y"):
            sgn = -1.0 if facing == "-Y" else 1.0
            add_box(bm_iron, cx + s_off, cy + sgn * proj * 0.45, z_top - drop * 0.55 - 0.25, 0.07, proj * 0.92, 0.07)
            add_box(bm_iron, cx + s_off, cy + sgn * 0.06, z_top - drop * 0.5 - 0.35, 0.07, 0.12, drop + 0.7)
        else:
            sgn = -1.0 if facing == "-X" else 1.0
            add_box(bm_iron, cx + sgn * proj * 0.45, cy + s_off, z_top - drop * 0.55 - 0.25, proj * 0.92, 0.07, 0.07)
            add_box(bm_iron, cx + sgn * 0.06, cy + s_off, z_top - drop * 0.5 - 0.35, 0.12, 0.07, drop + 0.7)


def add_cantilever_balcony(bm_stone, bm_iron, cx, cy, z_floor, width, proj, facing="-Y", rail_h=1.02):
    """Stone corbeled balcony slab + crisp wrought-iron railing."""
    if facing in ("-Y", "+Y"):
        sgn = -1.0 if facing == "-Y" else 1.0
        by = cy + sgn * proj * 0.5
        add_box(bm_stone, cx, by, z_floor, width, proj, 0.22)
        for sx in (-width * 0.36, 0.0, width * 0.36):
            add_box(bm_stone, cx + sx, cy + sgn * proj * 0.32, z_floor - 0.26, 0.26, proj * 0.65, 0.34)
            add_box(bm_stone, cx + sx, cy + sgn * proj * 0.16, z_floor - 0.52, 0.22, proj * 0.34, 0.28)
        # Front + side top/bottom iron rails
        fy = cy + sgn * (proj - 0.07)
        add_box(bm_iron, cx, fy, z_floor + rail_h, width - 0.06, 0.07, 0.07)
        add_box(bm_iron, cx, fy, z_floor + 0.20, width - 0.06, 0.06, 0.06)
        for sx in (-width * 0.5 + 0.07, width * 0.5 - 0.07):
            add_box(bm_iron, cx + sx, by, z_floor + rail_h, 0.07, proj - 0.06, 0.07)
            add_box(bm_iron, cx + sx, by, z_floor + 0.20, 0.06, proj - 0.06, 0.06)
            add_box(bm_iron, cx + sx, fy, z_floor + rail_h * 0.5, 0.08, 0.08, rail_h)
        # Vertical iron balusters
        n_bal = max(4, int(width / 0.34))
        for i in range(1, n_bal):
            bx = cx - width * 0.5 + 0.07 + (width - 0.14) * (i / n_bal)
            add_box(bm_iron, bx, fy, z_floor + 0.55, 0.04, 0.04, rail_h - 0.18)
        # Side balusters
        for sx in (-width * 0.5 + 0.07, width * 0.5 - 0.07):
            for j in range(1, 3):
                sy = cy + sgn * proj * (j / 3.0)
                add_box(bm_iron, cx + sx, sy, z_floor + 0.55, 0.04, 0.04, rail_h - 0.18)
    else:
        sgn = -1.0 if facing == "-X" else 1.0
        bx = cx + sgn * proj * 0.5
        add_box(bm_stone, bx, cy, z_floor, proj, width, 0.22)
        for sy in (-width * 0.36, 0.0, width * 0.36):
            add_box(bm_stone, cx + sgn * proj * 0.32, cy + sy, z_floor - 0.26, proj * 0.65, 0.26, 0.34)
            add_box(bm_stone, cx + sgn * proj * 0.16, cy + sy, z_floor - 0.52, proj * 0.34, 0.22, 0.28)
        fx = cx + sgn * (proj - 0.07)
        add_box(bm_iron, fx, cy, z_floor + rail_h, 0.07, width - 0.06, 0.07)
        add_box(bm_iron, fx, cy, z_floor + 0.20, 0.06, width - 0.06, 0.06)
        for sy in (-width * 0.5 + 0.07, width * 0.5 - 0.07):
            add_box(bm_iron, bx, cy + sy, z_floor + rail_h, proj - 0.06, 0.07, 0.07)
            add_box(bm_iron, bx, cy + sy, z_floor + 0.20, proj - 0.06, 0.06, 0.06)
            add_box(bm_iron, fx, cy + sy, z_floor + rail_h * 0.5, 0.08, 0.08, rail_h)
        n_bal = max(4, int(width / 0.34))
        for i in range(1, n_bal):
            by = cy - width * 0.5 + 0.07 + (width - 0.14) * (i / n_bal)
            add_box(bm_iron, fx, by, z_floor + 0.55, 0.04, 0.04, rail_h - 0.18)
        for sy in (-width * 0.5 + 0.07, width * 0.5 - 0.07):
            for j in range(1, 3):
                sx = cx + sgn * proj * (j / 3.0)
                add_box(bm_iron, sx, cy + sy, z_floor + 0.55, 0.04, 0.04, rail_h - 0.18)


def add_dentil_cornice_rect(bm, cx, cy, z_base, sx, sy, step=2.2, dentil_w=0.68, dentil_h=0.52, proj=0.55):
    """Wrap horizontal dentil blocks around a rectangular cornice perimeter."""
    hx, hy = sx * 0.5, sy * 0.5
    nx = max(2, int(sx / step))
    for i in range(nx + 1):
        x = cx - hx + sx * (i / nx)
        add_box(bm, x, cy - hy - proj * 0.5, z_base, dentil_w, proj, dentil_h)
        add_box(bm, x, cy + hy + proj * 0.5, z_base, dentil_w, proj, dentil_h)
    ny = max(2, int(sy / step))
    for j in range(1, ny):
        y = cy - hy + sy * (j / ny)
        add_box(bm, cx - hx - proj * 0.5, y, z_base, proj, dentil_w, dentil_h)
        add_box(bm, cx + hx + proj * 0.5, y, z_base, proj, dentil_w, dentil_h)


# ---------------------------------------------------------------------------
# 1. Alisher Navoi Opera & Ballet Theatre (~109m x 70m, Shchusev masterpiece)
# ---------------------------------------------------------------------------

def build_navoi_theatre():
    clear_scene()

    mat_stone = make_mat(
        "Navoi_Travertine", (0.93, 0.88, 0.78, 1.0), roughness=0.72,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.80,
    )
    mat_ganch = make_mat(
        "Navoi_Ganch", (0.94, 0.90, 0.82, 1.0), roughness=0.70,
        tex_diff="ganch_frieze_diff.jpg", tex_nor="ganch_frieze_nor.jpg", normal_strength=0.95,
    )
    mat_granite = make_mat(
        "Navoi_Granite", (0.43, 0.41, 0.39, 1.0), roughness=0.76, metallic=0.05,
    )
    mat_roof = make_mat(
        "Navoi_Roof", (0.42, 0.42, 0.44, 1.0), roughness=0.84,
        tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", normal_strength=0.85,
    )
    mat_glass = make_mat(
        "Navoi_Glass", (0.12, 0.16, 0.22, 1.0), roughness=0.14, metallic=0.45,
        emission=(1.0, 0.78, 0.44, 1.0), emission_strength=0.42,
    )
    mat_bronze = make_mat(
        "Navoi_Bronze", (0.20, 0.16, 0.11, 1.0), roughness=0.34, metallic=0.86,
    )
    mat_turq = make_mat(
        "Navoi_Turquoise", (0.08, 0.50, 0.62, 1.0), roughness=0.24, metallic=0.12,
        tex_diff="turquoise_tile_diff.jpg", tex_nor="turquoise_tile_nor.jpg", normal_strength=0.65,
    )

    bm_st = bmesh.new()   # travertine structure & arches
    bm_gn = bmesh.new()   # carved ganch friezes & tympanums
    bm_gr = bmesh.new()   # granite stepped base plinth & stairs
    bm_rf = bmesh.new()   # slate roof
    bm_gl = bmesh.new()   # glowing warm lobby glass
    bm_br = bmesh.new()   # bronze mullions, doors, lanterns
    bm_tq = bmesh.new()   # subtle turquoise tile accents

    # 1) Stepped granite plaza plinth (~109m x 70m) + broad front stairs (-Y)
    add_box(bm_gr, 0.0, 0.5, 0.35, 109.0, 69.0, 0.70)
    add_box(bm_gr, 0.0, 0.8, 1.02, 105.0, 64.5, 0.64)
    add_box(bm_gr, 0.0, 1.2, 1.66, 100.5, 60.5, 0.64)

    # Wide monumental south entrance staircase (centered at y = -34.0 .. -29.0)
    num_steps = 8
    for s in range(num_steps):
        sz = 0.24
        cz = (s + 0.5) * sz
        sy = 7.4 - s * 0.78
        add_box(bm_gr, 0.0, -34.5 + s * 0.39, cz, 42.0 - s * 0.15, sy, sz)
    # Staircase cheek walls & bronze lamp plinths
    for sx in (-21.8, 21.8):
        add_box(bm_gr, sx, -31.8, 1.15, 2.2, 6.2, 2.30)
        add_box(bm_st, sx, -31.8, 2.40, 2.5, 6.5, 0.30)
        add_cyl(bm_br, sx, -34.0, 3.65, 0.14, 0.10, 2.20, segs=8)
        add_cyl(bm_gl, sx, -34.0, 5.00, 0.34, 0.26, 0.65, segs=8)
        add_cyl(bm_br, sx, -34.0, 5.42, 0.38, 0.08, 0.24, segs=8)

    # Secondary side entrance steps (East & West loggias)
    for sgn in (-1.0, 1.0):
        for s in range(5):
            cz = (s + 0.5) * 0.36
            add_box(bm_gr, sgn * (52.8 - s * 0.55), 0.0, cz, 3.6 - s * 0.55, 22.0, 0.36)

    z0 = 1.98  # Main podium deck

    # 2) Inner auditorium core (set back behind perimeter arched loggias)
    core_w, core_d, core_h = 84.0, 48.0, 17.6
    core_top = z0 + core_h  # 19.58m
    add_box(bm_st, 0.0, 1.0, z0 + core_h * 0.5, core_w, core_d, core_h)

    # 3) Iconic South Front Portico (-Y) with TRIPLE POINTED UZBEK PORTAL ARCHES
    port_y = -28.2
    port_d = 3.2
    # Flanking solid bastion blocks of the front facade (front wall at y = -29.70)
    for sgn in (-1.0, 1.0):
        add_box(bm_st, sgn * 35.8, -25.4, z0 + 8.5, 19.0, 8.6, 17.0)
        # Prominent recessed-look arched niche cleanly proud of bastion face (-29.70)
        add_box(bm_gl, sgn * 35.8, -29.78, z0 + 6.8, 4.4, 0.20, 8.8)
        add_pointed_arch_molding(bm_st, sgn * 35.8, -30.08, z0 + 10.6, z0 + 13.8, 4.6, 0.68, 0.60, facing="-Y", segs_per_side=6)
        add_pointed_tympanum(bm_gn, sgn * 35.8, -29.85, z0 + 10.6, z0 + 13.8, 4.5, 0.24, facing="-Y", segs_per_side=6)
        # Tall bronze mullion cross inside corner windows
        add_box(bm_br, sgn * 35.8, -29.92, z0 + 6.8, 0.22, 0.18, 8.8)
        add_box(bm_br, sgn * 35.8, -29.92, z0 + 6.2, 4.4, 0.18, 0.22)
        add_box(bm_br, sgn * 35.8, -29.92, z0 + 8.8, 4.4, 0.18, 0.22)

    # Non-overlapping monumental piers separating the triple portals
    portal_specs = [
        (-12.2, 8.4, 10.8, 15.2, 18.6, 11.4, -28.05),  # West portal
        (0.0,   9.8, 11.6, 17.2, 20.6, 12.6, -28.60),  # Central taller royal portal (proud!)
        (12.2,  8.4, 10.8, 15.2, 18.6, 11.4, -28.05),  # East portal
    ]
    # 4 clean non-overlapping piers across front portico
    for px, pw, ph, py in [
        (-18.0, 2.8, 18.6, -28.05),
        (-6.2,  2.6, 20.6, -28.60),
        (6.2,   2.6, 20.6, -28.60),
        (18.0,  2.8, 18.6, -28.05),
    ]:
        add_box(bm_st, px, py, z0 + ph * 0.5, pw, port_d + 0.16, ph)

    for ox, aw, spring_h, apex_h, top_h, bay_w, py in portal_specs:
        # Engaged Uzbek colonnettes inside portal jambs
        for psgn in (-1.0, 1.0):
            add_octagonal_pillar(bm_st, ox + psgn * (aw * 0.5 + 0.05), py - 1.15, z0, spring_h, 0.50, 0.42)
        # Pointed Uzbek arch spandrel (slightly inset from pier faces to avoid z-fighting) & projecting molded voussoir
        add_pointed_arch_spandrel(
            bm_st, ox, py + 0.06, z0 + top_h, z0 + spring_h, z0 + apex_h, bay_w, aw, port_d - 0.12, facing="-Y", segs_per_side=7
        )
        add_pointed_arch_molding(
            bm_st, ox, py - port_d * 0.5 - 0.18, z0 + spring_h, z0 + apex_h, aw, 0.85, 0.72, facing="-Y", segs_per_side=7
        )
        # Deep carved ganch tympanum inside arch lunette (recessed nicely inside portal)
        add_pointed_tympanum(
            bm_gn, ox, py + 0.85, z0 + spring_h - 0.1, z0 + apex_h - 0.05, aw - 0.1, 0.45, facing="-Y", segs_per_side=7
        )
        # Decorative carved ganch rectangular attic panel framing portal head
        add_frieze_band_rect(bm_gn, ox, py - port_d * 0.5 - 0.08, z0 + top_h - 2.3, z0 + top_h - 0.4, bay_w - 1.0, 0.30)
        # Recessed warm glowing lobby glass doors + bronze transom grille
        add_box(bm_gl, ox, py + 1.10, z0 + (spring_h - 0.1) * 0.5, aw - 0.2, 0.36, spring_h - 0.1)
        for mx in (-aw * 0.24, 0.0, aw * 0.24):
            add_box(bm_br, ox + mx, py + 0.86, z0 + (spring_h - 0.1) * 0.5, 0.22, 0.20, spring_h - 0.1)
        for mz in (3.4, 6.2, spring_h - 0.18):
            add_box(bm_br, ox, py + 0.86, z0 + mz, aw - 0.2, 0.22, 0.24)
        # Overhead portal cornice & subtle turquoise crown strip
        add_box(bm_st, ox, py - 0.22, z0 + top_h + 0.45, bay_w + 1.6, port_d + 1.35, 0.90)
        add_box(bm_tq, ox, py - port_d * 0.5 - 0.44, z0 + top_h + 0.02, bay_w + 1.2, 0.22, 0.38)

    # Outer front roof connecting portico to inner core
    add_box(bm_rf, 0.0, -25.4, z0 + 17.2, 42.0, 6.6, 0.6)
    # Side portico-to-bastion bays (bridging x=±21..±26.5)
    for sgn in (-1.0, 1.0):
        add_box(bm_st, sgn * 23.6, -26.4, z0 + 8.5, 5.8, 5.8, 17.0)
        add_box(bm_gl, sgn * 23.6, -29.2, z0 + 6.8, 3.0, 0.3, 8.2)
        add_box(bm_br, sgn * 23.6, -29.38, z0 + 6.8, 0.18, 0.18, 8.2)
        add_box(bm_br, sgn * 23.6, -29.38, z0 + 6.5, 3.0, 0.18, 0.18)

    # 4) Perimeter Travertine Arched Loggia Arcades (East, West & North facades)
    # East & West side loggias (7 arched bays each at x = ±47.4)
    side_y_centers = [-19.5, -13.0, -6.5, 0.0, 6.5, 13.0, 19.5]
    for sgn in (-1.0, 1.0):
        lx = sgn * 47.4
        facing = "+X" if sgn > 0 else "-X"
        # End corner piers
        for py in (-24.6, 26.6):
            add_box(bm_st, lx, py, z0 + 8.5, 3.6, 4.6, 17.0)
        for yc in side_y_centers:
            # Round Uzbek loggia arch bay
            add_round_arch_spandrel(
                bm_st, yc, lx, z0 + 15.6, z0 + 10.6, 2.5, 6.5, 4.9, 1.8, facing=facing, segs=10
            )
            # Single clean octagonal loggia pier per bay edge (no duplicates!)
            add_octagonal_pillar(bm_st, lx, yc - 3.25, z0, 10.7, 0.62, 0.54)
            # Recessed warm gallery window on inner auditorium wall
            add_box(bm_gl, sgn * 42.1, yc, z0 + 7.2, 0.35, 3.8, 9.2)
            add_box(bm_br, sgn * 42.28, yc, z0 + 7.2, 0.22, 0.18, 9.2)
            add_box(bm_br, sgn * 42.28, yc, z0 + 6.8, 0.22, 3.8, 0.18)
            # Decorative ganch panel above each side arch
            add_frieze_band_rect(bm_gn, lx + sgn * 0.92, yc, z0 + 14.2, z0 + 15.6, 0.22, 4.6)
        # Closing final pier at north end of loggia
        add_octagonal_pillar(bm_st, lx, side_y_centers[-1] + 3.25, z0, 10.7, 0.62, 0.54)
        # Side loggia flat roof deck connecting back to core
        add_box(bm_rf, sgn * 44.8, 1.0, z0 + 15.8, 6.6, 52.0, 0.5)
        add_box(bm_st, sgn * 47.4, 1.0, z0 + 16.4, 2.6, 53.0, 1.6)

    # North rear facade (+Y) monumental arcade & pilasters (y = +27.4)
    north_x_centers = [-33.6, -25.2, -16.8, -8.4, 0.0, 8.4, 16.8, 25.2, 33.6]
    for xc in north_x_centers:
        add_round_arch_spandrel(
            bm_st, xc, 27.4, z0 + 15.6, z0 + 10.6, 2.7, 8.4, 5.8, 1.9, facing="+Y", segs=10
        )
        add_octagonal_pillar(bm_st, xc - 4.2, 27.8, z0, 10.8, 0.64, 0.56)
        add_box(bm_gl, xc, 25.08, z0 + 7.5, 4.4, 0.35, 9.0)
        add_box(bm_br, xc, 25.25, z0 + 7.5, 0.20, 0.18, 9.0)
        add_box(bm_br, xc, 25.25, z0 + 7.0, 4.4, 0.18, 0.20)
    add_octagonal_pillar(bm_st, 37.8, 27.8, z0, 10.8, 0.64, 0.56)
    add_box(bm_rf, 0.0, 26.2, z0 + 15.8, 86.0, 3.8, 0.5)
    add_box(bm_st, 0.0, 27.4, z0 + 16.4, 96.4, 2.6, 1.6)

    # 5) Encircling Carved Ganch Frieze, Heavy Cornice & Rooftop Balustrade
    add_frieze_band_rect(bm_gn, 0.0, 0.5, core_top - 1.9, core_top - 0.1, core_w + 0.5, core_d + 0.5, tile_aspect=1.0)
    add_frieze_band_rect(bm_gn, 0.0, 1.0, z0 + 15.9, z0 + 17.2, 97.2, 56.6, tile_aspect=1.0)
    add_box(bm_st, 0.0, 1.0, z0 + 17.8, 99.6, 59.0, 1.15)
    add_dentil_cornice_rect(bm_st, 0.0, 1.0, z0 + 17.05, 98.4, 57.8, step=2.6, dentil_w=0.65, dentil_h=0.52, proj=0.55)
    # Main auditorium roof slab
    add_box(bm_rf, 0.0, 1.0, z0 + 18.2, 96.0, 55.6, 0.5)

    # Rooftop stone balustrade around perimeter (no overlapping corner pedestals)
    bal_z = z0 + 18.38
    add_balustrade_run(bm_st, -48.2, -27.2, -22.2, -27.2, bal_z, height=1.35, spacing=1.8, add_ends=True)
    add_balustrade_run(bm_st, 22.2, -27.2, 48.2, -27.2, bal_z, height=1.35, spacing=1.8, add_ends=True)
    add_balustrade_run(bm_st, -48.2, 29.2, 48.2, 29.2, bal_z, height=1.35, spacing=1.8, add_ends=True)
    add_balustrade_run(bm_st, -48.2, -27.2, -48.2, 29.2, bal_z, height=1.35, spacing=1.8, add_ends=False, trim_ends=0.45)
    add_balustrade_run(bm_st, 48.2, -27.2, 48.2, 29.2, bal_z, height=1.35, spacing=1.8, add_ends=False, trim_ends=0.45)

    # 6) Stepped Central Stage Fly Tower (Shchusev stepped classicist crown)
    ft_y = 6.5
    ft_z0 = z0 + 18.0
    # Lower stage block
    add_box(bm_st, 0.0, ft_y, ft_z0 + 5.2, 40.0, 30.0, 10.4)
    # Recessed decorative blind pilasters on fly tower sides
    for px in (-16.0, -8.0, 0.0, 8.0, 16.0):
        add_box(bm_st, px, ft_y - 15.2, ft_z0 + 5.0, 1.4, 0.55, 9.4)
        add_box(bm_st, px, ft_y + 15.2, ft_z0 + 5.0, 1.4, 0.55, 9.4)
    for py in (-10.0, 0.0, 10.0):
        add_box(bm_st, -20.2, ft_y + py, ft_z0 + 5.0, 0.55, 1.4, 9.4)
        add_box(bm_st, 20.2, ft_y + py, ft_z0 + 5.0, 0.55, 1.4, 9.4)
    # Carved ganch frieze + turquoise accent strip + cornice around fly tower
    add_frieze_band_rect(bm_gn, 0.0, ft_y, ft_z0 + 8.6, ft_z0 + 10.2, 40.4, 30.4, tile_aspect=1.0)
    add_box(bm_tq, 0.0, ft_y, ft_z0 + 10.45, 41.2, 31.2, 0.45)
    add_box(bm_st, 0.0, ft_y, ft_z0 + 11.15, 42.6, 32.6, 1.0)
    add_dentil_cornice_rect(bm_st, 0.0, ft_y, ft_z0 + 10.65, 41.4, 31.4, step=2.4, dentil_w=0.6, dentil_h=0.45, proj=0.5)
    # Upper stepped attic lantern + slate roof cap
    add_box(bm_st, 0.0, ft_y, ft_z0 + 12.6, 30.0, 20.0, 2.2)
    add_box(bm_rf, 0.0, ft_y, ft_z0 + 11.8, 39.8, 29.8, 0.45)
    add_box(bm_rf, 0.0, ft_y, ft_z0 + 13.85, 29.0, 19.0, 0.45)
    # Rooftop small balustrade on fly tower rim (no overlapping corner pedestals)
    add_balustrade_run(bm_st, -19.8, ft_y - 14.8, 19.8, ft_y - 14.8, ft_z0 + 11.6, height=1.1, spacing=2.0, add_ends=True)
    add_balustrade_run(bm_st, -19.8, ft_y + 14.8, 19.8, ft_y + 14.8, ft_z0 + 11.6, height=1.1, spacing=2.0, add_ends=True)
    add_balustrade_run(bm_st, -19.8, ft_y - 14.8, -19.8, ft_y + 14.8, ft_z0 + 11.6, height=1.1, spacing=2.0, add_ends=False, trim_ends=0.45)
    add_balustrade_run(bm_st, 19.8, ft_y - 14.8, 19.8, ft_y + 14.8, ft_z0 + 11.6, height=1.1, spacing=2.0, add_ends=False, trim_ends=0.45)

    finalize_bmesh(bm_st, "Navoi_Travertine", mat_stone, box_uv_scale=0.14)
    finalize_bmesh(bm_gn, "Navoi_Ganch", mat_ganch, auto_uv=False)
    finalize_bmesh(bm_gr, "Navoi_Granite", mat_granite, box_uv_scale=0.10)
    finalize_bmesh(bm_rf, "Navoi_Roof", mat_roof, box_uv_scale=0.14)
    finalize_bmesh(bm_gl, "Navoi_Glass", mat_glass, box_uv_scale=0.20)
    finalize_bmesh(bm_br, "Navoi_Bronze", mat_bronze, box_uv_scale=0.25)
    finalize_bmesh(bm_tq, "Navoi_Turquoise", mat_turq, box_uv_scale=0.28)

    export_glb("navoi_theatre.glb")


# ---------------------------------------------------------------------------
# 2. Trade Unions Palace (~96m x 44m, h ~24m, Soviet-neoclassical colonnade)
# ---------------------------------------------------------------------------

def build_trade_unions_palace():
    clear_scene()

    mat_stone = make_mat(
        "Trade_Travertine", (0.93, 0.89, 0.80, 1.0), roughness=0.70,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.80,
    )
    mat_ganch = make_mat(
        "Trade_Ganch", (0.95, 0.91, 0.83, 1.0), roughness=0.68,
        tex_diff="ganch_frieze_diff.jpg", tex_nor="ganch_frieze_nor.jpg", normal_strength=0.95,
    )
    mat_win = make_mat(
        "Trade_Window", (0.28, 0.36, 0.45, 1.0), roughness=0.20, metallic=0.38,
        tex_diff="window_pane_diff.jpg", tex_nor="window_pane_nor.jpg", normal_strength=0.55,
    )
    mat_roof = make_mat(
        "Trade_Roof", (0.38, 0.39, 0.41, 1.0), roughness=0.84,
        tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", normal_strength=0.85,
    )
    mat_granite = make_mat(
        "Trade_Granite", (0.44, 0.42, 0.40, 1.0), roughness=0.76, metallic=0.05,
    )
    mat_bronze = make_mat(
        "Trade_Bronze", (0.22, 0.17, 0.11, 1.0), roughness=0.32, metallic=0.88,
    )

    bm_st = bmesh.new()
    bm_gn = bmesh.new()
    bm_wn = bmesh.new()
    bm_rf = bmesh.new()
    bm_gr = bmesh.new()
    bm_br = bmesh.new()

    # 1) Stepped granite podium base (96m x 44m) + wide front stairs (-Y)
    add_box(bm_gr, 0.0, 0.0, 0.45, 96.0, 44.0, 0.90)
    add_box(bm_gr, 0.0, 0.6, 1.35, 92.8, 40.6, 0.90)
    # Monumental front steps across the central colonnade width (top step sits below deck at z=1.50)
    for s in range(5):
        cz = (s + 0.5) * 0.30
        add_box(bm_gr, 0.0, -22.2 + s * 0.45, cz, 56.0, 4.4 - s * 0.72, 0.30)
    for sx in (-29.0, 29.0):
        add_box(bm_gr, sx, -20.8, 0.95, 2.0, 4.8, 1.90)
        add_box(bm_st, sx, -20.8, 2.05, 2.25, 5.1, 0.30)

    z0 = 1.80  # Main stylobate deck

    # 2) Main monumental palace block (90m x 36m, height 17.0m above podium -> top at 18.8m)
    body_w, body_d, body_h = 88.0, 31.0, 17.0
    body_y = 2.0  # Shifted slightly north to give deep front colonnade gallery
    add_box(bm_st, 0.0, body_y, z0 + body_h * 0.5, body_w, body_d, body_h)

    # Rusticated lower podium wall band on main body
    add_box(bm_st, 0.0, body_y, z0 + 2.3, body_w + 0.8, body_d + 0.8, 4.6)

    # 3) Giant-order fluted colonnade along South (-Y) main facade (12 fluted columns)
    col_h = 15.6
    col_y = -17.2
    front_cols_x = [-25.0 + i * (50.0 / 11.0) for i in range(12)]
    for cx in front_cols_x:
        add_fluted_column(bm_st, cx, col_y, z0, col_h, 0.96, 0.80, flutes=10, rings=3)

    # Deep colonnade ceiling soffit & portico entablature deck
    add_box(bm_st, 0.0, -15.6, z0 + col_h + 0.65, 55.6, 5.8, 1.30)
    # Flanking projecting solid corner wings (x: ±28..±45)
    for sgn in (-1.0, 1.0):
        wx = sgn * 36.2
        add_box(bm_st, wx, -15.2, z0 + body_h * 0.5, 16.4, 5.0, body_h)
        # Giant-order engaged pilasters on wings
        for px in (wx - 6.8, wx - 2.3, wx + 2.3, wx + 6.8):
            add_box(bm_st, px, -17.9, z0 + body_h * 0.5, 1.45, 0.85, body_h - 0.6)
            add_box(bm_st, px, -18.0, z0 + 0.6, 1.85, 1.15, 1.2)
            add_box(bm_st, px, -18.0, z0 + body_h - 0.7, 1.95, 1.25, 1.1)

    # 4) Rear (+Y) neoclassical colonnade/pilaster facade
    rear_col_y = 18.4
    for cx in (-24.0, -16.0, -8.0, 0.0, 8.0, 16.0, 24.0):
        add_fluted_column(bm_st, cx, rear_col_y, z0, col_h, 0.88, 0.74, flutes=8, rings=2)
    add_box(bm_st, 0.0, 17.6, z0 + col_h + 0.65, 54.0, 3.8, 1.30)

    # 5) Recessed Tall Windows (0..1 per-window UV) & Monumental Entrance Doors
    def place_tall_window_bay(cx, cy, facing, win_w=2.9, lower_h=3.6, upper_h=7.8):
        # Ground-floor framed window
        add_uv_box_panel(bm_wn, cx, cy, z0 + 2.45, win_w, lower_h, 0.32, facing=facing)
        # Tall piano-nobile window with architrave frame, sill & classical lintel hood
        wz = z0 + 10.6
        add_uv_box_panel(bm_wn, cx, cy, wz, win_w, upper_h, 0.32, facing=facing)
        if facing in ("-Y", "+Y"):
            sgn = -1.0 if facing == "-Y" else 1.0
            add_box(bm_st, cx, cy + sgn * 0.25, wz - upper_h * 0.5 - 0.25, win_w + 0.8, 0.62, 0.38)
            add_box(bm_st, cx, cy + sgn * 0.32, wz + upper_h * 0.5 + 0.42, win_w + 1.1, 0.75, 0.56)
            for dx in (-win_w * 0.5 - 0.24, win_w * 0.5 + 0.24):
                add_box(bm_st, cx + dx, cy + sgn * 0.14, wz, 0.44, 0.38, upper_h + 0.3)
        else:
            sgn = -1.0 if facing == "-X" else 1.0
            add_box(bm_st, cx + sgn * 0.25, cy, wz - upper_h * 0.5 - 0.25, 0.62, win_w + 0.8, 0.38)
            add_box(bm_st, cx + sgn * 0.32, cy, wz + upper_h * 0.5 + 0.42, 0.75, win_w + 1.1, 0.56)
            for dy in (-win_w * 0.5 - 0.24, win_w * 0.5 + 0.24):
                add_box(bm_st, cx + sgn * 0.14, cy + dy, wz, 0.38, 0.44, upper_h + 0.3)

    # South inner wall behind colonnade (central triple bronze entrance doors + tall flanking bays)
    for ox in (-9.0, 0.0, 9.0):
        add_uv_box_panel(bm_wn, ox, -13.52, z0 + 3.0, 4.6, 5.6, 0.34, facing="-Y")
        add_box(bm_br, ox, -13.72, z0 + 3.0, 0.28, 0.22, 5.6)
        add_box(bm_br, ox, -13.72, z0 + 4.4, 4.6, 0.24, 0.26)
        add_box(bm_st, ox, -13.80, z0 + 6.1, 5.6, 0.75, 0.65)
        # Tall upper hall window above each door
        add_uv_box_panel(bm_wn, ox, -13.52, z0 + 11.4, 4.2, 7.6, 0.34, facing="-Y")
        add_box(bm_st, ox, -13.80, z0 + 15.5, 5.2, 0.72, 0.56)

    for ox in (-20.0, 20.0, -31.8, -36.2, -40.6, 31.8, 36.2, 40.6):
        wy = -13.52 if abs(ox) < 25.0 else -17.70
        place_tall_window_bay(ox, wy, "-Y", win_w=2.8, lower_h=3.6, upper_h=7.6)

    # Rear (+Y) windows
    for ox in (-38.0, -31.0, -20.0, -12.0, -4.0, 4.0, 12.0, 20.0, 31.0, 38.0):
        place_tall_window_bay(ox, 17.50, "+Y", win_w=2.9, lower_h=3.6, upper_h=7.6)

    # East & West side facades (+X / -X) with rhythmic pilasters & tall recessed windows
    for sgn in (-1.0, 1.0):
        sx = sgn * 44.02
        facing = "+X" if sgn > 0 else "-X"
        for yc in (-10.0, -3.2, 3.6, 10.4):
            place_tall_window_bay(sx, yc, facing, win_w=2.8, lower_h=3.6, upper_h=7.8)
        for py in (-13.6, -6.6, 0.2, 7.0, 13.8):
            add_box(bm_st, sgn * 44.3, py, z0 + body_h * 0.5, 0.80, 1.45, body_h - 0.6)
            add_box(bm_st, sgn * 44.4, py, z0 + body_h - 0.7, 1.15, 1.90, 1.0)

    # 6) Carved Ganch Frieze Band, Dentil Cornice, Stepped Attic Parapet & Roof Balustrade
    ent_z0 = z0 + 16.55  # 18.35m
    add_frieze_band_rect(bm_gn, 0.0, -0.2, ent_z0, ent_z0 + 1.55, 89.6, 36.8, tile_aspect=1.0)
    add_box(bm_st, 0.0, -0.2, ent_z0 + 2.05, 91.6, 38.8, 1.05)
    add_dentil_cornice_rect(bm_st, 0.0, -0.2, ent_z0 + 1.55, 90.4, 37.6, step=2.1, dentil_w=0.60, dentil_h=0.45, proj=0.58)
    add_box(bm_rf, 0.0, -0.2, ent_z0 + 2.25, 87.2, 34.4, 0.5)

    # Stepped Monumental Attic Parapet crowning central colonnade (reaches ~24.2m total!)
    att_z0 = ent_z0 + 2.45  # 20.80m
    add_box(bm_st, 0.0, -15.4, att_z0 + 1.35, 36.0, 5.4, 2.70)
    add_frieze_band_rect(bm_gn, 0.0, -18.18, att_z0 + 0.35, att_z0 + 2.15, 22.0, 0.24, tile_aspect=1.2)
    add_box(bm_st, 0.0, -15.4, att_z0 + 2.95, 37.6, 6.2, 0.65)
    # Central bronze crest medallion on attic
    add_cyl(bm_br, 0.0, -18.32, att_z0 + 1.25, 1.35, 1.35, 0.28, segs=16, rot_x=math.pi * 0.5)
    add_cyl(bm_st, 0.0, -18.22, att_z0 + 1.25, 1.65, 1.65, 0.16, segs=16, rot_x=math.pi * 0.5)
    # Stepped center plinth on attic
    add_box(bm_st, 0.0, -15.4, att_z0 + 3.50, 12.0, 4.8, 0.72)

    # Rear attic step
    add_box(bm_st, 0.0, 16.5, att_z0 + 0.95, 32.0, 4.2, 1.90)

    # Continuous rooftop balustrade around perimeter (no overlapping corner pedestals)
    bal_z = ent_z0 + 2.55
    add_balustrade_run(bm_st, -44.2, -18.4, -18.2, -18.4, bal_z, height=1.35, spacing=1.65, add_ends=True)
    add_balustrade_run(bm_st, 18.2, -18.4, 44.2, -18.4, bal_z, height=1.35, spacing=1.65, add_ends=True)
    add_balustrade_run(bm_st, -44.2, 18.0, -16.2, 18.0, bal_z, height=1.35, spacing=1.65, add_ends=True)
    add_balustrade_run(bm_st, 16.2, 18.0, 44.2, 18.0, bal_z, height=1.35, spacing=1.65, add_ends=True)
    add_balustrade_run(bm_st, -44.2, -18.4, -44.2, 18.0, bal_z, height=1.35, spacing=1.65, add_ends=False, trim_ends=0.45)
    add_balustrade_run(bm_st, 44.2, -18.4, 44.2, 18.0, bal_z, height=1.35, spacing=1.65, add_ends=False, trim_ends=0.45)

    # Low roof skylight monitors on flat roof
    for sx in (-24.0, 0.0, 24.0):
        add_box(bm_st, sx, 1.0, ent_z0 + 2.95, 16.0, 8.0, 1.0)
        add_box(bm_rf, sx, 1.0, ent_z0 + 3.60, 16.8, 8.8, 0.35)

    finalize_bmesh(bm_st, "Trade_Travertine", mat_stone, box_uv_scale=0.14)
    finalize_bmesh(bm_gn, "Trade_Ganch", mat_ganch, auto_uv=False)
    finalize_bmesh(bm_wn, "Trade_Window", mat_win, auto_uv=False)
    finalize_bmesh(bm_rf, "Trade_Roof", mat_roof, box_uv_scale=0.14)
    finalize_bmesh(bm_gr, "Trade_Granite", mat_granite, box_uv_scale=0.10)
    finalize_bmesh(bm_br, "Trade_Bronze", mat_bronze, box_uv_scale=0.25)

    export_glb("trade_unions_palace.glb")


# ---------------------------------------------------------------------------
# 3. Broadway / Sayilgoh Commercial Promenade (~52m x 40m, h ~15m)
# ---------------------------------------------------------------------------

def build_broadway_sayilgoh():
    clear_scene()

    mat_plaster = make_mat(
        "Broad_Plaster", (0.91, 0.78, 0.56, 1.0), roughness=0.86,
        tex_diff="plaster_diff.jpg", tex_nor="plaster_nor.jpg", normal_strength=0.70,
    )
    mat_stone = make_mat(
        "Broad_Stone", (0.94, 0.89, 0.79, 1.0), roughness=0.72,
        tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", normal_strength=0.75,
    )
    mat_shop = make_mat(
        "Broad_Shopfront", (0.35, 0.36, 0.38, 1.0), roughness=0.28, metallic=0.26,
        tex_diff="shopfront_diff.jpg", tex_nor="shopfront_nor.jpg", normal_strength=0.60,
    )
    mat_win = make_mat(
        "Broad_Window", (0.28, 0.36, 0.45, 1.0), roughness=0.22, metallic=0.35,
        tex_diff="window_pane_diff.jpg", tex_nor="window_pane_nor.jpg", normal_strength=0.50,
    )
    mat_roof = make_mat(
        "Broad_Roof", (0.48, 0.35, 0.30, 1.0), roughness=0.80,
        tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", normal_strength=0.85,
    )
    mat_terra = make_mat(
        "Broad_AwningTerra", (0.50, 0.09, 0.035, 1.0), roughness=0.84, double_sided=True,
    )
    mat_navy = make_mat(
        "Broad_AwningNavy", (0.018, 0.052, 0.16, 1.0), roughness=0.84, double_sided=True,
    )
    mat_iron = make_mat(
        "Broad_Iron", (0.11, 0.12, 0.13, 1.0), roughness=0.40, metallic=0.84,
    )

    bm_pl = bmesh.new()   # warm plastered upper walls
    bm_st = bmesh.new()   # cream travertine arcade piers, arches, quoins, cornice
    bm_sh = bmesh.new()   # ground-floor retail shopfronts
    bm_wn = bmesh.new()   # upper-floor recessed windows
    bm_rf = bmesh.new()   # pitched slate/shingle roof
    bm_at = bmesh.new()   # terracotta awning stripes
    bm_an = bmesh.new()   # navy awning stripes
    bm_ir = bmesh.new()   # wrought-iron balconies & awning struts

    W, D = 50.0, 38.0
    hw, hd = W * 0.5, D * 0.5
    z_plinth = 0.28
    gf_h = 4.2
    uf_top = 12.2

    # 1) Ground stone plinth / sidewalk apron (52m x 40m max footprint)
    add_box(bm_st, 0.0, 0.0, z_plinth * 0.5, 52.0, 40.0, z_plinth)

    # 2) Inner commercial building mass (warm plaster upper 3 stories + recessed ground core)
    add_box(bm_st, 0.0, 0.0, z_plinth + gf_h * 0.5, W - 2.6, D - 2.6, gf_h)
    add_box(bm_pl, 0.0, 0.0, (z_plinth + gf_h + uf_top) * 0.5, W, D, uf_top - (z_plinth + gf_h))

    # Horizontal stringcourse bands separating stories (4 stories total)
    floor_zs = [z_plinth + gf_h, 7.0, 9.6, uf_top]
    for fz in floor_zs[:-1]:
        add_box(bm_st, 0.0, 0.0, fz, W + 0.55, D + 0.55, 0.32)

    # Corner ground-floor solid masonry piers closing the arcade corners cleanly
    for sx in (-hw, hw):
        for sy in (-hd, hd):
            add_box(bm_st, sx - (0.35 if sx > 0 else -0.35), sy - (0.35 if sy > 0 else -0.35), z_plinth + gf_h * 0.5, 2.4, 2.4, gf_h)

    # Corner stone quoins wrapping all four corners
    for sx in (-hw, hw):
        for sy in (-hd, hd):
            for qi in range(11):
                qz = z_plinth + gf_h + 0.35 + qi * 0.72
                qx_w = 1.25 if qi % 2 == 0 else 0.85
                qy_w = 0.85 if qi % 2 == 0 else 1.25
                add_box(bm_st, sx, sy, qz, qx_w, qy_w, 0.54)

    # 3) Ground-floor Arched Retail Shopfront Arcade + Striped Terracotta/Navy Awnings
    def build_facade_bays(count, span, fixed_coord, facing, is_promenade=False):
        bay_w = span / count
        for i in range(count):
            u = -span * 0.5 + (i + 0.5) * bay_w
            arch_w = bay_w * 0.72
            if facing in ("-Y", "+Y"):
                cx, cy = u, fixed_coord
                sgn = -1.0 if facing == "-Y" else 1.0
                # Arcade arch spandrel & piers
                add_round_arch_spandrel(
                    bm_st, cx, cy, z_plinth + gf_h + 0.15, z_plinth + 2.45, 1.35, bay_w, arch_w, 0.90, facing=facing, segs=10
                )
                add_box(bm_st, cx - bay_w * 0.5 + 0.45, cy, z_plinth + 1.22, 0.90, 0.92, 2.45)
                if i == count - 1:
                    add_box(bm_st, cx + bay_w * 0.5 - 0.45, cy, z_plinth + 1.22, 0.90, 0.92, 2.45)
                # Recessed shopfront panel (0..1 upright UV)
                add_uv_box_panel(bm_sh, cx, cy - sgn * 0.95, z_plinth + 1.85, arch_w + 0.3, 3.65, 0.35, facing=facing)
                # Alternating terracotta/navy striped shop awning over bay
                aw_proj = 1.95 if is_promenade else 1.45
                add_striped_awning(
                    bm_at, bm_an, bm_ir, cx, cy + sgn * 0.42, z_plinth + 2.82, arch_w + 0.4, aw_proj, 0.72, facing=facing, stripes=7
                )
                # Upper 3 floors recessed windows (floors 2, 3, 4)
                for fi, wz_base in enumerate((z_plinth + gf_h + 0.45, 7.35, 9.92)):
                    wh = 1.82 if fi < 2 else 1.62
                    add_uv_box_panel(bm_wn, cx, cy - sgn * 0.08, wz_base + wh * 0.5, 1.95, wh, 0.28, facing=facing)
                    add_box(bm_st, cx, cy + sgn * 0.14, wz_base - 0.08, 2.32, 0.42, 0.20)
                    add_box(bm_st, cx, cy + sgn * 0.14, wz_base + wh + 0.12, 2.38, 0.38, 0.24)
                    # Stone frame jambs
                    for jx in (-1.06, 1.06):
                        add_box(bm_st, cx + jx, cy + sgn * 0.06, wz_base + wh * 0.5, 0.22, 0.22, wh + 0.1)
                    # Wrought-iron cantilevered balconies on floors 2 & 3 (and alternating floor 4 corners)
                    if fi in (0, 1) and (i % 2 == 0 or is_promenade):
                        add_cantilever_balcony(
                            bm_st, bm_ir, cx, cy + sgn * 0.02, wz_base - 0.12, 2.75, 1.08, facing=facing
                        )
                    elif fi == 2 and i in (0, count - 1):
                        add_cantilever_balcony(
                            bm_st, bm_ir, cx, cy + sgn * 0.02, wz_base - 0.12, 2.45, 0.88, facing=facing
                        )
            else:
                cx, cy = fixed_coord, u
                sgn = -1.0 if facing == "-X" else 1.0
                add_round_arch_spandrel(
                    bm_st, cy, cx, z_plinth + gf_h + 0.15, z_plinth + 2.45, 1.35, bay_w, arch_w, 0.90, facing=facing, segs=10
                )
                add_box(bm_st, cx, cy - bay_w * 0.5 + 0.45, z_plinth + 1.22, 0.92, 0.90, 2.45)
                if i == count - 1:
                    add_box(bm_st, cx, cy + bay_w * 0.5 - 0.45, z_plinth + 1.22, 0.92, 0.90, 2.45)
                add_uv_box_panel(bm_sh, cx - sgn * 0.95, cy, z_plinth + 1.85, arch_w + 0.3, 3.65, 0.35, facing=facing)
                add_striped_awning(
                    bm_at, bm_an, bm_ir, cx + sgn * 0.42, cy, z_plinth + 2.82, arch_w + 0.4, 1.55, 0.72, facing=facing, stripes=7
                )
                for fi, wz_base in enumerate((z_plinth + gf_h + 0.45, 7.35, 9.92)):
                    wh = 1.82 if fi < 2 else 1.62
                    add_uv_box_panel(bm_wn, cx - sgn * 0.08, cy, wz_base + wh * 0.5, 1.95, wh, 0.28, facing=facing)
                    add_box(bm_st, cx + sgn * 0.14, cy, wz_base - 0.08, 0.42, 2.32, 0.20)
                    add_box(bm_st, cx + sgn * 0.14, cy, wz_base + wh + 0.12, 0.38, 2.38, 0.24)
                    for jy in (-1.06, 1.06):
                        add_box(bm_st, cx + sgn * 0.06, cy + jy, wz_base + wh * 0.5, 0.22, 0.22, wh + 0.1)
                    if fi in (0, 1) and (i % 2 == 0):
                        add_cantilever_balcony(
                            bm_st, bm_ir, cx + sgn * 0.02, cy, wz_base - 0.12, 2.65, 1.00, facing=facing
                        )

    build_facade_bays(9, W - 2.0, -hd, "-Y", is_promenade=True)
    build_facade_bays(9, W - 2.0, hd, "+Y", is_promenade=False)
    build_facade_bays(7, D - 2.0, -hw, "-X", is_promenade=False)
    build_facade_bays(7, D - 2.0, hw, "+X", is_promenade=False)

    # 4) Heavy Projecting Cornice & Dentils
    add_box(bm_st, 0.0, 0.0, uf_top + 0.35, W + 1.4, D + 1.4, 0.65)
    add_dentil_cornice_rect(bm_st, 0.0, 0.0, uf_top - 0.08, W + 0.6, D + 0.6, step=1.8, dentil_w=0.45, dentil_h=0.36, proj=0.38)

    # 5) Hipped / Pitched Roof (clear ~11° Tashkent hipped profile peaking ~16.5m) + Dormers + Chimneys
    eave_z = uf_top + 0.62
    ridge_z = 16.50
    ew, ed = hw + 0.75, hd + 0.75
    rw = 14.0  # Half ridge length along X
    v_fl = bm_rf.verts.new((-ew, -ed, eave_z))
    v_fr = bm_rf.verts.new((ew, -ed, eave_z))
    v_br = bm_rf.verts.new((ew, ed, eave_z))
    v_bl = bm_rf.verts.new((-ew, ed, eave_z))
    v_rl = bm_rf.verts.new((-rw, 0.0, ridge_z))
    v_rr = bm_rf.verts.new((rw, 0.0, ridge_z))
    bm_rf.faces.new([v_fl, v_fr, v_rr, v_rl])  # South slope
    bm_rf.faces.new([v_br, v_bl, v_rl, v_rr])  # North slope
    bm_rf.faces.new([v_fr, v_br, v_rr])        # East hip
    bm_rf.faces.new([v_bl, v_fl, v_rl])        # West hip
    bm_rf.faces.new([v_bl, v_br, v_fr, v_fl])  # Bottom closure

    # Decorative pitched ridge beam & subtle dormer windows on South/North slopes
    add_box(bm_st, 0.0, 0.0, ridge_z + 0.08, rw * 2.0 + 0.4, 0.42, 0.24)
    for dx in (-11.0, 0.0, 11.0):
        for sgn, fac in ((-1.0, "-Y"), (1.0, "+Y")):
            dy = sgn * (ed - 2.9)
            add_box(bm_st, dx, dy, eave_z + 0.92, 2.5, 3.0, 1.80)
            add_uv_box_panel(bm_wn, dx, dy + sgn * 1.52, eave_z + 1.05, 1.45, 1.05, 0.16, facing=fac)
            add_box(bm_rf, dx, dy, eave_z + 1.92, 2.9, 3.4, 0.28)
            add_box(bm_st, dx, dy + sgn * 1.58, eave_z + 1.98, 2.7, 0.25, 0.28)

    # Corner stone roof chimneys
    for cx, cy in ((-14.0, -7.5), (14.0, 7.5)):
        add_box(bm_st, cx, cy, ridge_z - 0.15, 1.45, 1.15, 2.1)
        add_box(bm_st, cx, cy, ridge_z + 0.98, 1.75, 1.45, 0.26)

    finalize_bmesh(bm_pl, "Broad_Plaster", mat_plaster, box_uv_scale=0.14)
    finalize_bmesh(bm_st, "Broad_Stone", mat_stone, box_uv_scale=0.16)
    finalize_bmesh(bm_sh, "Broad_Shopfront", mat_shop, auto_uv=False)
    finalize_bmesh(bm_wn, "Broad_Window", mat_win, auto_uv=False)
    finalize_bmesh(bm_rf, "Broad_Roof", mat_roof, box_uv_scale=0.22)
    finalize_bmesh(bm_at, "Broad_AwningTerra", mat_terra, box_uv_scale=0.35)
    finalize_bmesh(bm_an, "Broad_AwningNavy", mat_navy, box_uv_scale=0.35)
    finalize_bmesh(bm_ir, "Broad_Iron", mat_iron, box_uv_scale=0.40)

    export_glb("broadway_sayilgoh.glb")


if __name__ == "__main__":
    build_navoi_theatre()
    build_trade_unions_palace()
    build_broadway_sayilgoh()
    print("[done] All 3 Broadway / Navoi landmarks exported.")
