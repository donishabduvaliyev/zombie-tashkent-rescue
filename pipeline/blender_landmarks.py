"""
Headless Blender 5.3.0 generator for 5 architectural-precision Central Tashkent
hero landmarks exported as Draco-compressed .glb files.

Run:
  /opt/homebrew/bin/blender --background --python pipeline/blender_landmarks.py
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
TEX_DIR = os.path.join(ROOT, "public", "assets", "textures")
OUT_DIR = os.path.join(ROOT, "public", "assets", "landmarks")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color=(0.9, 0.9, 0.9, 1.0), roughness=0.72, metallic=0.0,
             tex_diff=None, tex_nor=None, emission=None, emission_strength=0.0,
             uv_scale=1.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    tex_coord = None
    mapping = None
    if tex_diff or tex_nor:
        tex_coord = nt.nodes.new("ShaderNodeTexCoord")
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (uv_scale, uv_scale, 1.0)
        nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    if tex_diff:
        p = os.path.join(TEX_DIR, tex_diff)
        if os.path.exists(p):
            img = bpy.data.images.load(p, check_existing=True)
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
            # Subtle stone grain multiply so white Tashkent travertine stays bright and clean
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs["Factor"].default_value = 0.16
            mix.inputs["B"].default_value = color
            nt.links.new(node.outputs["Color"], mix.inputs["A"])
            nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])

    if tex_nor:
        p = os.path.join(TEX_DIR, tex_nor)
        if os.path.exists(p):
            img = bpy.data.images.load(p, check_existing=True)
            img.colorspace_settings.name = 'Non-Color'
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = 0.5
            nt.links.new(node.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def box_uv(obj, scale=0.12):
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * scale, co.y * scale)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * scale, co.z * scale)
            else:
                loop[uv_layer].uv = (co.x * scale, co.z * scale)
    bm.to_mesh(mesh)
    bm.free()


def finish_obj(bm, name, mat, smooth=False, uv_scale=0.12):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    box_uv(obj, uv_scale)
    return obj


def add_box(bm, cx, cy, cz, sx, sy, sz, rot_z=0.0):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Diagonal((sx, sy, sz, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def add_cyl(bm, cx, cy, cz, r1, r2, h, segs=16, rot_x=0.0, rot_y=0.0, rot_z=0.0):
    rot = Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Rotation(rot_y, 4, 'Y') @ Matrix.Rotation(rot_x, 4, 'X')
    m = Matrix.Translation((cx, cy, cz)) @ rot
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=h, matrix=m)


def export_glb(filename):
    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    sz = os.path.getsize(out_path) / 1024.0
    print(f"[blender] exported {filename} ({sz:.1f} KB)")


# ---------------------------------------------------------------------------
# 1. State Museum of Timurid History (73m diameter circular arched colonnade)
# ---------------------------------------------------------------------------
def build_temurids_museum():
    clear_scene()
    travertine = make_mat("Travertine", (0.94, 0.91, 0.85, 1.0), roughness=0.68,
                          tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", uv_scale=0.55)
    cream = make_mat("CreamTrim", (0.98, 0.95, 0.89, 1.0), roughness=0.6)
    turquoise = make_mat("TimuridTurquoise", (0.06, 0.52, 0.66, 1.0), roughness=0.22, metallic=0.18,
                         emission=(0.04, 0.25, 0.34, 1.0), emission_strength=0.12)
    gold = make_mat("Gold", (0.86, 0.68, 0.24, 1.0), roughness=0.25, metallic=0.92)
    glass = make_mat("MuseumGlass", (0.09, 0.16, 0.22, 1.0), roughness=0.12, metallic=0.55,
                     emission=(0.95, 0.78, 0.48, 1.0), emission_strength=0.18)
    blue_band = make_mat("DrumMosaic", (0.09, 0.32, 0.56, 1.0), roughness=0.35, metallic=0.15)

    # Stepped circular podium + broad south staircase
    bm_stone = bmesh.new()
    add_cyl(bm_stone, 0, 0, 0.45, 35.5, 35.2, 0.9, 40)
    add_cyl(bm_stone, 0, 0, 1.35, 34.2, 33.8, 0.9, 40)
    add_cyl(bm_stone, 0, 0, 2.25, 32.8, 32.5, 0.9, 40)

    # Monumental front steps facing South (-Y in Blender -> +Z in Three.js)
    for i in range(6):
        add_box(bm_stone, 0, -34.0 - i * 0.95, 2.35 - i * 0.4, 22.0, 1.4, 0.45)
    # Staircase balustrades
    add_box(bm_stone, -11.4, -36.5, 1.6, 0.9, 6.2, 1.4)
    add_box(bm_stone, 11.4, -36.5, 1.6, 0.9, 6.2, 1.4)

    # 20 fluted perimeter columns with stepped plinth bases, capitals & arch spandrels
    n_cols = 20
    r_col = 28.6
    for i in range(n_cols):
        a = (i / n_cols) * math.pi * 2
        x = math.cos(a) * r_col
        y = math.sin(a) * r_col
        # Base plinth + torus collar
        add_box(bm_stone, x, y, 3.35, 2.5, 2.5, 1.3, rot_z=a)
        add_cyl(bm_stone, x, y, 11.7, 0.95, 0.85, 15.6, 12)
        # Capital
        add_box(bm_stone, x, y, 19.6, 2.4, 2.4, 0.9, rot_z=a)

        # Curved semicircular arch voussoirs spanning between adjacent columns
        a_next = ((i + 1) / n_cols) * math.pi * 2
        a_mid = (a + a_next) * 0.5
        span = 2 * r_col * math.sin(math.pi / n_cols)
        arch_r = span * 0.44
        for s in range(7):
            t0 = math.pi * (s / 7.0)
            t1 = math.pi * ((s + 1) / 7.0)
            tm = (t0 + t1) * 0.5
            # Local tangent offset along arch chord
            local_u = math.cos(tm) * arch_r
            local_z = 19.8 + math.sin(tm) * (arch_r * 0.68)
            tx = -math.sin(a_mid)
            ty = math.cos(a_mid)
            ax = math.cos(a_mid) * r_col + tx * local_u
            ay = math.sin(a_mid) * r_col + ty * local_u
            add_box(bm_stone, ax, ay, local_z, 1.9, span / 6.2, 1.25, rot_z=a_mid)
            # Spandrel infill block up to cornice
            sp_h = max(0.3, 23.0 - local_z)
            add_box(bm_stone, ax, ay, local_z + sp_h * 0.5, 1.65, span / 6.1, sp_h, rot_z=a_mid)

    # Heavy overhanging cornice ring & attic parapet
    add_cyl(bm_stone, 0, 0, 23.6, 30.8, 31.2, 2.2, 40)
    add_cyl(bm_stone, 0, 0, 25.0, 29.8, 29.4, 1.4, 40)
    # Upper terrace deck
    add_cyl(bm_stone, 0, 0, 25.6, 28.0, 28.0, 0.8, 36)
    finish_obj(bm_stone, "Museum_Stone", travertine, smooth=False, uv_scale=0.06)

    # Recessed cylindrical glass rotunda + gold geometric mullions
    bm_glass = bmesh.new()
    add_cyl(bm_glass, 0, 0, 12.6, 23.2, 23.2, 19.6, 32)
    finish_obj(bm_glass, "Museum_Glass", glass, smooth=True)

    bm_gold = bmesh.new()
    for i in range(40):
        a = (i / 40) * math.pi * 2
        add_box(bm_gold, math.cos(a) * 23.35, math.sin(a) * 23.35, 12.6, 0.25, 0.25, 19.2, rot_z=a)
    for z in (7.5, 12.5, 17.5):
        add_cyl(bm_gold, 0, 0, z, 23.45, 23.45, 0.35, 32)
    # Iconic multi-tier golden finial spire
    add_cyl(bm_gold, 0, 0, 49.0, 1.35, 0.9, 1.6, 16)
    add_cyl(bm_gold, 0, 0, 51.0, 0.95, 0.95, 1.5, 16)
    add_cyl(bm_gold, 0, 0, 53.0, 0.72, 0.72, 1.2, 16)
    add_cyl(bm_gold, 0, 0, 55.6, 0.52, 0.12, 4.6, 12)
    finish_obj(bm_gold, "Museum_Gold", gold, smooth=True)

    # Drum + mosaic band + clerestory arches
    bm_drum = bmesh.new()
    add_cyl(bm_drum, 0, 0, 28.4, 17.2, 16.8, 5.6, 32)
    finish_obj(bm_drum, "Museum_Drum", cream, smooth=True)

    bm_band = bmesh.new()
    add_cyl(bm_band, 0, 0, 29.8, 17.35, 17.2, 1.8, 32)
    for i in range(16):
        a = (i / 16) * math.pi * 2
        add_box(bm_band, math.cos(a) * 17.25, math.sin(a) * 17.25, 27.2, 0.4, 1.4, 2.5, rot_z=a)
    finish_obj(bm_band, "Museum_Mosaic", blue_band, smooth=True)

    # 24-ribbed fluted Timurid turquoise dome (true parametric fluted ribs!)
    bm_dome = bmesh.new()
    rings = 16
    segs = 48
    base_z = 31.0
    dome_h = 17.5
    dome_r = 17.0
    verts_grid = []
    for ri in range(rings + 1):
        v = ri / rings
        phi = v * (math.pi * 0.5)
        # Slightly pointed Timurid ogee profile
        r_ring = dome_r * math.cos(phi) * (1.0 + 0.08 * math.sin(v * math.pi))
        z_ring = base_z + dome_h * math.sin(phi) ** 0.92
        row = []
        for si in range(segs):
            th = (si / segs) * math.pi * 2
            # 24 distinct sculptural vertical flutes
            flute = 1.0 + 0.036 * abs(math.cos(th * 12.0)) * math.sin(v * math.pi)
            row.append(bm_dome.verts.new((math.cos(th) * r_ring * flute, math.sin(th) * r_ring * flute, z_ring)))
        verts_grid.append(row)
    for ri in range(rings):
        for si in range(segs):
            sn = (si + 1) % segs
            bm_dome.faces.new((verts_grid[ri][si], verts_grid[ri][sn], verts_grid[ri + 1][sn], verts_grid[ri + 1][si]))
    finish_obj(bm_dome, "Museum_Dome", turquoise, smooth=True)

    export_glb("temurids_museum.glb")


# ---------------------------------------------------------------------------
# 2. Hotel Uzbekistan (iconic curved open-book 3D panjara lattice tower)
# ---------------------------------------------------------------------------
def build_hotel_uzbekistan():
    clear_scene()
    concrete = make_mat("UzConcrete", (0.90, 0.88, 0.83, 1.0), roughness=0.72,
                        tex_diff="plaster_diff.jpg", tex_nor="plaster_nor.jpg", uv_scale=0.35)
    lattice = make_mat("PanjaraLattice", (0.91, 0.87, 0.80, 1.0), roughness=0.65)
    glass = make_mat("HotelGlass", (0.11, 0.17, 0.23, 1.0), roughness=0.14, metallic=0.6,
                     emission=(0.95, 0.78, 0.5, 1.0), emission_strength=0.14)
    gold_sign = make_mat("SignTrim", (0.85, 0.68, 0.28, 1.0), roughness=0.3, metallic=0.85)

    # Grand ground podium + cantilevered west entrance portico
    bm_base = bmesh.new()
    add_box(bm_base, 2.5, 0, 3.2, 34.0, 88.0, 6.4)
    add_box(bm_base, -17.5, 0, 5.2, 12.0, 26.0, 0.85)  # Cantilevered lobby canopy
    for sy in (-10.5, -5.0, 5.0, 10.5):
        add_cyl(bm_base, -21.8, sy, 2.5, 0.45, 0.45, 5.0, 10)
    # Entrance stairs
    for i in range(4):
        add_box(bm_base, -15.2 - i * 0.9, 0, 0.6 - i * 0.16, 1.2, 22.0, 0.35)
    # Rooftop mechanical crown
    add_box(bm_base, 4.0, 0, 72.8, 15.0, 26.0, 4.8)
    add_box(bm_base, -1.5, -24.0, 71.2, 11.0, 12.0, 2.2)
    add_box(bm_base, -1.5, 24.0, 71.2, 11.0, 12.0, 2.2)
    finish_obj(bm_base, "Hotel_Base", concrete, uv_scale=0.06)

    # Core structural wings (open book facing West = -X)
    bm_lat = bmesh.new()
    bm_gls = bmesh.new()

    wings = [
        (4.5, 0.0, 0.0, 15.0, 27.0, 64.0),       # center wing
        (-1.2, 26.5, -0.32, 13.5, 34.0, 62.0),   # north wing
        (-1.2, -26.5, 0.32, 13.5, 34.0, 62.0),   # south wing
    ]

    for wx, wy, wz_rot, depth, width, height in wings:
        # Solid structural back/core
        add_box(bm_gls, wx, wy, 6.4 + height * 0.5, depth - 0.8, width - 0.8, height - 0.6, rot_z=wz_rot)
        # Side & top concrete end caps
        m_rot = Matrix.Rotation(wz_rot, 4, 'Z')
        for side_s in (-1, 1):
            off = m_rot @ Vector((0, side_s * (width * 0.5 - 0.8), 0))
            add_box(bm_lat, wx + off.x, wy + off.y, 6.4 + height * 0.5, depth + 0.6, 1.8, height + 0.6, rot_z=wz_rot)
        # Roof parapet
        add_box(bm_lat, wx, wy, 6.4 + height, depth + 1.0, width + 1.0, 1.8, rot_z=wz_rot)

        # Authentic 3D geometric panjara sun-breaker grid on the iconic West face!
        n_floors = 16
        n_cols = 8 if width > 30 else 6
        face_x = -(depth * 0.5 + 0.35)
        for f in range(n_floors + 1):
            fz = 6.8 + f * ((height - 1.2) / n_floors)
            fo = m_rot @ Vector((face_x, 0, 0))
            add_box(bm_lat, wx + fo.x, wy + fo.y, fz, 1.45, width + 0.4, 0.58, rot_z=wz_rot)
        for c in range(n_cols + 1):
            ly = -width * 0.48 + c * ((width * 0.96) / n_cols)
            fo = m_rot @ Vector((face_x, ly, 0))
            add_box(bm_lat, wx + fo.x, wy + fo.y, 6.4 + height * 0.5, 1.6, 0.52, height, rot_z=wz_rot)

    finish_obj(bm_lat, "Hotel_Lattice", lattice, uv_scale=0.08)
    finish_obj(bm_gls, "Hotel_Glass", glass)

    # Rooftop sign emblem accent band
    bm_gold = bmesh.new()
    add_box(bm_gold, -3.5, 0, 74.2, 0.6, 18.0, 1.1)
    finish_obj(bm_gold, "Hotel_Sign", gold_sign)

    export_glb("hotel_uzbekistan.glb")


# ---------------------------------------------------------------------------
# 3. Palace of International Forums "Uzbekistan" (neoclassical portico + dome)
# ---------------------------------------------------------------------------
def build_forum_palace():
    clear_scene()
    white = make_mat("WhiteTravertine", (0.96, 0.94, 0.90, 1.0), roughness=0.62,
                     tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", uv_scale=0.5)
    trim = make_mat("PalaceTrim", (0.87, 0.83, 0.76, 1.0), roughness=0.68)
    glass = make_mat("PalaceGlass", (0.14, 0.24, 0.34, 1.0), roughness=0.10, metallic=0.78,
                     emission=(0.95, 0.82, 0.58, 1.0), emission_strength=0.22)
    turquoise = make_mat("PalaceTurquoise", (0.08, 0.54, 0.66, 1.0), roughness=0.25, metallic=0.2)
    gold = make_mat("PalaceGold", (0.88, 0.70, 0.24, 1.0), roughness=0.24, metallic=0.92)

    bm_w = bmesh.new()
    bm_t = bmesh.new()
    bm_g = bmesh.new()

    # Broad stepped podium
    add_box(bm_t, 0, 0, 1.2, 118, 108, 2.4)
    add_box(bm_t, 0, 0, 2.9, 112, 102, 1.2)
    # Main palace volume
    add_box(bm_w, 0, 0, 15.2, 100, 90, 23.6)

    # 40 classical fluted perimeter columns with plinth bases & capitals
    for i in range(-5, 6):
        x = i * 9.0
        for sy in (-49.2, 49.2):
            add_box(bm_t, x, sy, 4.1, 2.2, 2.2, 1.2)
            add_cyl(bm_w, x, sy, 15.0, 0.82, 0.72, 20.6, 12)
            add_box(bm_t, x, sy, 25.8, 2.3, 2.3, 1.1)
    for i in range(-4, 5):
        y = i * 9.6
        for sx in (-53.2, 53.2):
            add_box(bm_t, sx, y, 4.1, 2.2, 2.2, 1.2)
            add_cyl(bm_w, sx, y, 15.0, 0.82, 0.72, 20.6, 12)
            add_box(bm_t, sx, y, 25.8, 2.3, 2.3, 1.1)

    # Deep recessed glazed loggias on all 4 facades
    add_box(bm_g, 0, -45.2, 14.5, 76, 1.2, 17.5)
    add_box(bm_g, 0, 45.2, 14.5, 76, 1.2, 17.5)
    add_box(bm_g, -50.2, 0, 14.5, 1.2, 66, 17.5)
    add_box(bm_g, 50.2, 0, 14.5, 1.2, 66, 17.5)

    # Projecting molded cornice & stepped attic terrace
    add_box(bm_w, 0, 0, 27.8, 114, 104, 2.8)
    add_box(bm_t, 0, 0, 30.2, 86, 76, 2.2)

    # Central rotunda drum + white palace dome
    add_cyl(bm_w, 0, 0, 33.8, 19.2, 18.6, 5.4, 32)
    bmesh.ops.create_uvsphere(
        bm_w, u_segments=32, v_segments=14, radius=18.2,
        matrix=Matrix.Translation((0, 0, 35.8)) @ Matrix.Diagonal((1.0, 1.0, 0.54, 1.0)),
    )
    finish_obj(bm_w, "Forum_White", white, uv_scale=0.05)
    finish_obj(bm_t, "Forum_Trim", trim, uv_scale=0.06)
    finish_obj(bm_g, "Forum_Glass", glass)

    # Turquoise collar ring
    bm_tq = bmesh.new()
    add_cyl(bm_tq, 0, 0, 36.2, 19.5, 19.5, 1.1, 32)
    finish_obj(bm_tq, "Forum_Turquoise", turquoise, smooth=True)

    # Golden stork finial spire + mullions
    bm_gd = bmesh.new()
    add_cyl(bm_gd, 0, 0, 47.4, 1.1, 0.35, 5.5, 12)
    add_box(bm_gd, 0, 0, 50.5, 4.2, 0.45, 0.7)  # Stylized soaring wings
    finish_obj(bm_gd, "Forum_Gold", gold, smooth=True)

    export_glb("forum_palace.glb")


# ---------------------------------------------------------------------------
# 4. Tashkent Chimes (1947 & 2009 Twin White-Stone Kuranti Towers)
# ---------------------------------------------------------------------------
def build_tashkent_chimes():
    clear_scene()
    stone = make_mat("ChimesStone", (0.96, 0.94, 0.89, 1.0), roughness=0.64,
                     tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", uv_scale=0.6)
    clock_mat = make_mat("ClockFace", (1.0, 0.96, 0.84, 1.0), roughness=0.18,
                         emission=(1.0, 0.84, 0.48, 1.0), emission_strength=2.2)
    turquoise = make_mat("ChimesTurquoise", (0.09, 0.53, 0.65, 1.0), roughness=0.25, metallic=0.2)
    gold = make_mat("ChimesGold", (0.85, 0.66, 0.22, 1.0), roughness=0.28, metallic=0.9)
    dark = make_mat("ChimesArch", (0.14, 0.17, 0.21, 1.0), roughness=0.6)

    bm_s = bmesh.new()
    bm_c = bmesh.new()
    bm_t = bmesh.new()
    bm_g = bmesh.new()
    bm_d = bmesh.new()

    for ox in (-9.2, 9.2):
        # Stepped plinth & arched lower base
        add_box(bm_s, ox, 0, 1.0, 10.6, 10.6, 2.0)
        add_box(bm_s, ox, 0, 5.2, 9.0, 9.0, 6.8)
        # Recessed pointed arch openings on lower base
        for side in (-4.55, 4.55):
            add_box(bm_d, ox, side, 4.2, 3.8, 0.35, 5.2)
            add_box(bm_d, ox + side, 0, 4.2, 0.35, 3.8, 5.2)
        # Tiered cornice ledge
        add_box(bm_s, ox, 0, 9.0, 9.9, 9.9, 0.9)
        add_box(bm_s, ox, 0, 10.0, 7.6, 7.6, 1.2)
        # Main shaft with corner pilasters
        add_box(bm_s, ox, 0, 18.8, 6.4, 6.4, 16.8)
        for px in (-3.25, 3.25):
            for py in (-3.25, 3.25):
                add_box(bm_s, ox + px, py, 18.8, 0.85, 0.85, 16.8)
        # Upper clock gallery cornice
        add_box(bm_s, ox, 0, 27.6, 7.6, 7.6, 1.0)
        # Open lantern belfry
        for px in (-2.1, 2.1):
            for py in (-2.1, 2.1):
                add_cyl(bm_s, ox + px, py, 30.2, 0.32, 0.32, 4.2, 8)
        add_box(bm_s, ox, 0, 32.5, 5.4, 5.4, 0.7)

        # 4 glowing recessed clock dials with gold bezel rings & 3D clock hands
        dirs = [
            (0, -3.28, 0, math.pi * 0.5, 0),
            (0, 3.28, math.pi, math.pi * 0.5, 0),
            (3.28, 0, 0, 0, math.pi * 0.5),
            (-3.28, 0, 0, 0, -math.pi * 0.5),
        ]
        for dx, dy, rz, rx, ry in dirs:
            add_cyl(bm_c, ox + dx, dy, 24.4, 1.85, 1.85, 0.16, 20, rot_x=rx, rot_y=ry, rot_z=rz)
            add_cyl(bm_g, ox + dx * 1.02, dy * 1.02, 24.4, 2.02, 2.02, 0.08, 20, rot_x=rx, rot_y=ry, rot_z=rz)
            # Clock hands
            add_box(bm_d, ox + dx * 1.05, dy * 1.05, 24.85, 0.12 if dy else 0.12, 0.12 if dx else 0.12, 1.1)

        # Octagonal turquoise spire + golden finial
        add_cyl(bm_t, ox, 0, 36.6, 3.4, 0.25, 7.6, 8)
        add_cyl(bm_g, ox, 0, 41.2, 0.3, 0.06, 2.2, 8)

    finish_obj(bm_s, "Chimes_Stone", stone, uv_scale=0.1)
    finish_obj(bm_c, "Chimes_Clock", clock_mat, smooth=True)
    finish_obj(bm_t, "Chimes_Spire", turquoise, smooth=False)
    finish_obj(bm_g, "Chimes_Gold", gold, smooth=True)
    finish_obj(bm_d, "Chimes_Dark", dark)

    export_glb("tashkent_chimes.glb")


# ---------------------------------------------------------------------------
# 5. Amir Temur Monument & Square (stepped plaza + sculpted bronze statue)
# ---------------------------------------------------------------------------
def build_amir_temur_monument():
    clear_scene()
    granite = make_mat("PlazaGranite", (0.78, 0.75, 0.70, 1.0), roughness=0.72,
                       tex_diff="sidewalk_diff.jpg", tex_nor="sidewalk_nor.jpg", uv_scale=0.6)
    marble = make_mat("DarkMarble", (0.28, 0.25, 0.23, 1.0), roughness=0.35, metallic=0.15)
    lawn = make_mat("MonumentLawn", (0.24, 0.42, 0.19, 1.0), roughness=0.92,
                    tex_diff="grass_diff.jpg", tex_nor="grass_nor.jpg", uv_scale=0.7)
    flowers = make_mat("FlowerBed", (0.68, 0.18, 0.16, 1.0), roughness=0.88)
    bronze = make_mat("StatuaryBronze", (0.24, 0.20, 0.14, 1.0), roughness=0.32, metallic=0.88)

    bm_g = bmesh.new()
    # Octagonal stepped plaza & coping walls
    add_cyl(bm_g, 0, 0, 0.14, 21.0, 20.8, 0.28, 32)
    add_cyl(bm_g, 0, 0, 0.6, 8.8, 8.4, 0.75, 8)
    add_cyl(bm_g, 0, 0, 1.25, 6.2, 5.9, 0.65, 8)
    # 8 ornamental plaza bollards
    for i in range(8):
        a = (i / 8) * math.pi * 2
        add_cyl(bm_g, math.cos(a) * 19.2, math.sin(a) * 19.2, 0.65, 0.26, 0.22, 1.1, 10)
    finish_obj(bm_g, "Monument_Granite", granite, uv_scale=0.12)

    bm_l = bmesh.new()
    add_cyl(bm_l, 0, 0, 0.29, 17.5, 17.5, 0.08, 32)
    finish_obj(bm_l, "Monument_Lawn", lawn, uv_scale=0.15)

    bm_f = bmesh.new()
    add_cyl(bm_f, 0, 0, 0.34, 13.6, 13.6, 0.09, 32)
    finish_obj(bm_f, "Monument_Flowers", flowers)

    bm_m = bmesh.new()
    add_box(bm_m, 0, 0, 3.85, 3.2, 6.0, 4.8)
    add_box(bm_m, 0, 0, 6.45, 3.7, 6.5, 0.55)
    add_box(bm_m, 0, 0, 1.85, 3.8, 6.6, 0.65)
    finish_obj(bm_m, "Monument_Pedestal", marble)

    # Smooth sculpted bronze equestrian Amir Temur statue (spheres + tapered limbs, smoothed!)
    bm_b = bmesh.new()
    # Horse barrel torso (two overlapping ellipsoids)
    bmesh.ops.create_uvsphere(bm_b, u_segments=14, v_segments=10, radius=0.82,
                              matrix=Matrix.Translation((0, 0.45, 8.35)) @ Matrix.Diagonal((0.82, 1.45, 0.85, 1.0)))
    bmesh.ops.create_uvsphere(bm_b, u_segments=14, v_segments=10, radius=0.76,
                              matrix=Matrix.Translation((0, -0.75, 8.15)) @ Matrix.Diagonal((0.8, 1.35, 0.82, 1.0)))
    # Horse neck & head (rearing forward-upward)
    add_cyl(bm_b, 0, 1.45, 9.35, 0.52, 0.3, 1.7, 12, rot_x=-0.55)
    bmesh.ops.create_uvsphere(bm_b, u_segments=12, v_segments=8, radius=0.34,
                              matrix=Matrix.Translation((0, 2.02, 10.05)) @ Matrix.Diagonal((0.68, 1.4, 0.72, 1.0)))
    # Horse tail & 4 legs (front left slightly raised in classic equestrian pose)
    add_cyl(bm_b, 0, -1.85, 7.65, 0.22, 0.08, 1.75, 10, rot_x=0.35)
    add_cyl(bm_b, -0.38, -1.1, 7.25, 0.16, 0.11, 1.85, 10)
    add_cyl(bm_b, 0.38, -1.1, 7.25, 0.16, 0.11, 1.85, 10)
    add_cyl(bm_b, 0.38, 1.05, 7.35, 0.16, 0.11, 1.95, 10, rot_x=-0.12)
    add_cyl(bm_b, -0.38, 1.38, 7.95, 0.15, 0.1, 1.25, 10, rot_x=-0.95)
    # Armored Amir Temur rider, flowing cape, crown/helmet & raised hand
    bmesh.ops.create_uvsphere(bm_b, u_segments=12, v_segments=10, radius=0.52,
                              matrix=Matrix.Translation((0, -0.1, 9.75)) @ Matrix.Diagonal((0.92, 0.72, 1.45, 1.0)))
    add_cyl(bm_b, 0, -0.62, 9.45, 0.55, 0.78, 1.9, 10, rot_x=0.32)  # Flowing cape
    bmesh.ops.create_uvsphere(bm_b, u_segments=12, v_segments=10, radius=0.28,
                              matrix=Matrix.Translation((0, -0.05, 10.75)))
    add_cyl(bm_b, 0, -0.05, 11.12, 0.22, 0.08, 0.38, 10)  # Helmet spire
    add_cyl(bm_b, 0.52, 0.28, 10.2, 0.13, 0.1, 1.15, 10, rot_x=-0.85, rot_y=0.35)  # Raised arm

    obj_statue = finish_obj(bm_b, "Monument_Statue", bronze, smooth=True)
    sub = obj_statue.modifiers.new("Subsurf", 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1

    export_glb("amir_temur_monument.glb")


# ---------------------------------------------------------------------------
# 6. Alisher Navoi Opera Theatre (real ~96m x 62m Shchusev Uzbek-classicist palace)
# ---------------------------------------------------------------------------
def build_navoi_theatre():
    clear_scene()
    travertine = make_mat("NavoiTravertine", (0.91, 0.85, 0.74, 1.0), roughness=0.72,
                          tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", uv_scale=0.35)
    trim = make_mat("NavoiTrim", (0.82, 0.76, 0.65, 1.0), roughness=0.68,
                    tex_diff="plaster_diff.jpg", tex_nor="plaster_nor.jpg", uv_scale=0.35)
    granite = make_mat("NavoiGranite", (0.58, 0.56, 0.53, 1.0), roughness=0.78,
                       tex_diff="sidewalk_diff.jpg", tex_nor="sidewalk_nor.jpg", uv_scale=0.4)
    glass = make_mat("NavoiGlass", (0.14, 0.22, 0.30, 1.0), roughness=0.16, metallic=0.42,
                     emission=(1.0, 0.84, 0.56, 1.0), emission_strength=0.18)
    roof = make_mat("NavoiRoof", (0.45, 0.44, 0.42, 1.0), roughness=0.82,
                    tex_diff="roof_diff.jpg", tex_nor="roof_nor.jpg", uv_scale=0.25)

    bm_t = bmesh.new()
    bm_tr = bmesh.new()
    bm_gr = bmesh.new()
    bm_gl = bmesh.new()
    bm_rf = bmesh.new()

    # Stepped granite base plinth
    add_box(bm_gr, 0, 0, 0.9, 102, 68, 1.8)
    add_box(bm_gr, 0, 4.5, 0.45, 58, 62, 0.9)

    # Main auditorium massing & cornice frieze
    add_box(bm_t, 0, 0, 10.6, 94, 58, 17.6)
    add_box(bm_tr, 0, 0, 20.1, 97, 61, 1.6)
    add_box(bm_tr, 0, 0, 21.4, 98.5, 62.5, 1.1)

    # Signature Shchusev triple pointed entrance portal portico facing south (-Y in Blender)
    add_box(bm_t, 0, -29.8, 10.4, 40, 3.6, 17.2)
    add_box(bm_tr, 0, -31.8, 19.6, 42, 4.6, 1.8)
    for ox in (-10.5, 0.0, 10.5):
        # Deep recessed lobby glazing & piers
        add_box(bm_gl, ox, -30.5, 7.6, 6.8, 1.2, 11.4)
        add_box(bm_tr, ox - 4.4, -31.8, 9.2, 2.0, 2.2, 14.8)
        add_box(bm_tr, ox + 4.4, -31.8, 9.2, 2.0, 2.2, 14.8)
        # Decorative arched tympanum band
        add_box(bm_tr, ox, -31.6, 14.8, 8.8, 1.8, 1.4)

    # Perimeter classical Uzbek travertine colonnade (side & front bays)
    for i in range(-4, 5):
        if abs(i) <= 1:
            continue
        add_cyl(bm_tr, i * 10.2, -30.6, 10.2, 0.85, 0.72, 16.6, 12)
        add_cyl(bm_tr, i * 10.2, 30.6, 10.2, 0.85, 0.72, 16.6, 12)
    for j in range(-2, 3):
        add_cyl(bm_tr, -48.2, j * 11.0, 10.2, 0.85, 0.72, 16.6, 12)
        add_cyl(bm_tr, 48.2, j * 11.0, 10.2, 0.85, 0.72, 16.6, 12)
        add_box(bm_gl, -47.2, j * 11.0, 9.5, 0.9, 5.2, 9.5)
        add_box(bm_gl, 47.2, j * 11.0, 9.5, 0.9, 5.2, 9.5)

    # Central stage fly tower with stepped carved frieze
    add_box(bm_t, 0, 5.0, 25.0, 36, 28, 10.0)
    add_box(bm_tr, 0, 5.0, 30.6, 38.5, 30.5, 1.4)
    add_box(bm_rf, 0, 0, 19.6, 92, 56, 0.5)
    add_box(bm_rf, 0, 5.0, 31.4, 35, 27, 0.6)

    finish_obj(bm_t, "Navoi_Body", travertine, uv_scale=0.06)
    finish_obj(bm_tr, "Navoi_Trim", trim, uv_scale=0.08)
    finish_obj(bm_gr, "Navoi_Base", granite, uv_scale=0.08)
    finish_obj(bm_gl, "Navoi_Glass", glass)
    finish_obj(bm_rf, "Navoi_Roof", roof, uv_scale=0.06)

    export_glb("navoi_theatre.glb")


# ---------------------------------------------------------------------------
# 7. Hilton Tashkent City (real ~48m x 34m x 90m modern curtain-wall tower)
# ---------------------------------------------------------------------------
def build_hilton_tashkent():
    clear_scene()
    acg_tex = os.path.join(ROOT, "pipeline", "cache", "tex_512", "acg_office_diff.jpg")
    acg_nor = os.path.join(ROOT, "pipeline", "cache", "tex_512", "acg_office_nor.jpg")
    glass = bpy.data.materials.new(name="HiltonCurtainWall")
    glass.use_nodes = True
    bsdf = glass.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.28, 0.42, 0.56, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["Metallic"].default_value = 0.68
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.88, 0.66, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 0.08
    if os.path.exists(acg_tex):
        tex_d = glass.node_tree.nodes.new("ShaderNodeTexImage")
        tex_d.image = bpy.data.images.load(acg_tex, check_existing=True)
        glass.node_tree.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])
    if os.path.exists(acg_nor):
        tex_n = glass.node_tree.nodes.new("ShaderNodeTexImage")
        img_n = bpy.data.images.load(acg_nor, check_existing=True)
        img_n.colorspace_settings.name = "Non-Color"
        tex_n.image = img_n
        nm = glass.node_tree.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = 0.55
        glass.node_tree.links.new(tex_n.outputs["Color"], nm.inputs["Color"])
        glass.node_tree.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    metal = make_mat("HiltonMetalFin", (0.78, 0.81, 0.85, 1.0), roughness=0.28, metallic=0.72)
    podium_stone = make_mat("HiltonPodium", (0.86, 0.84, 0.80, 1.0), roughness=0.68,
                            tex_diff="stone_diff.jpg", tex_nor="stone_nor.jpg", uv_scale=0.35)
    dark = make_mat("HiltonRoofDark", (0.22, 0.24, 0.27, 1.0), roughness=0.6, metallic=0.4)

    bm_g = bmesh.new()
    bm_m = bmesh.new()
    bm_p = bmesh.new()
    bm_d = bmesh.new()

    # Wide stepped podium & congress hall wing
    add_box(bm_p, 0, 0, 6.0, 50, 36, 12.0)
    add_box(bm_g, 0, -17.6, 5.2, 42, 1.6, 9.6)
    add_box(bm_m, 0, 0, 12.4, 51.5, 37.5, 0.9)

    # Main 90m curtain-wall hotel tower with subtle upper setback
    add_box(bm_g, 0, 0, 48.0, 42, 26, 72.0)
    add_box(bm_g, 0, 0, 86.0, 36, 20, 8.0)

    # Crisp horizontal metallic floor spandrel bands & vertical edge fins
    for z in range(18, 84, 6):
        add_box(bm_m, 0, 0, float(z), 43.2, 27.2, 0.55)
    for ox in (-21.1, 21.1):
        add_box(bm_m, ox, -13.1, 48.5, 0.9, 0.9, 73.0)
        add_box(bm_m, ox, 13.1, 48.5, 0.9, 0.9, 73.0)
    for ox in (-10.5, 0.0, 10.5):
        add_box(bm_m, ox, -13.25, 48.5, 0.45, 0.65, 73.0)
        add_box(bm_m, ox, 13.25, 48.5, 0.45, 0.65, 73.0)

    # Rooftop crown & mechanical housing
    add_box(bm_m, 0, 0, 90.2, 37.6, 21.6, 1.2)
    add_box(bm_d, 0, 0, 89.2, 24, 12, 2.2)

    finish_obj(bm_g, "Hilton_Glass", glass, uv_scale=0.06)
    finish_obj(bm_m, "Hilton_Metal", metal)
    finish_obj(bm_p, "Hilton_Podium", podium_stone, uv_scale=0.08)
    finish_obj(bm_d, "Hilton_Roof", dark)

    export_glb("hilton_tashkent.glb")


if __name__ == "__main__":
    build_temurids_museum()
    build_hotel_uzbekistan()
    build_forum_palace()
    build_tashkent_chimes()
    build_amir_temur_monument()
    build_navoi_theatre()
    build_hilton_tashkent()
    print("=== All 7 Blender hero landmarks built ===")
