"""
Optimize the 3 real downloaded Tashkent landmarks (read-only originals in /Users/a1/Downloads/):
  1. Nest One Tower       -> public/assets/landmarks/nest_one.glb       (266m tall)
  2. Tashkent TV Tower    -> public/assets/landmarks/tashkent_tv_tower.glb (375m tall)
  3. NBU Complex Tower    -> public/assets/landmarks/nbu_complex.glb    (108m tall)
"""
import io
import os
import sys
import zipfile
import bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_DIR = os.path.join(ROOT, "public", "assets", "landmarks")
CACHE_DIR = os.path.join(ROOT, "pipeline", "cache", "models")
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(CACHE_DIR, exist_ok=True)

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
FORCE = "--force" in ARGS
TEX_512 = os.path.join(ROOT, "pipeline", "cache", "tex_512")


def count_tris(mesh):
    return sum(max(0, len(p.vertices) - 2) for p in mesh.polygons)


def extract_nbu_raw():
    out = os.path.join(CACHE_DIR, "nbu_raw.glb")
    if os.path.exists(out) and os.path.getsize(out) > 100000:
        return out
    with zipfile.ZipFile("/Users/a1/Downloads/nbu-uzbekistan-tashkent.zip") as z:
        inner_bytes = z.read("source/X7afoQh0.zip")
        with zipfile.ZipFile(io.BytesIO(inner_bytes)) as iz:
            data = iz.read("NBU_COMPLEX+ALL+BUILDING_W.glb")
            with open(out, "wb") as f:
                f.write(data)
    print(f"[landmarks] extracted NBU raw GLB ({len(data) / 1048576:.2f} MB)")
    return out


def optimize_landmark(src_path, out_name, target_height_m, target_tris, max_tex, lift_dark_glass=False):
    out_path = os.path.join(OUT_DIR, out_name)
    if not FORCE and os.path.exists(out_path) and os.path.getsize(out_path) > 10000:
        print(f"[landmarks] cached {out_name} ({os.path.getsize(out_path) / 1024:.1f} KB)")
        return

    raw_mb = os.path.getsize(src_path) / 1048576.0
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src_path)
    bpy.context.view_layer.update()

    meshes = [
        o for o in bpy.context.scene.objects
        if o.type == "MESH"
        and len(o.data.vertices) > 0
        and "terrain" not in o.name.lower()
        and "snapshot" not in o.name.lower()
    ]
    if not meshes:
        raise RuntimeError(f"No meshes in {src_path}")

    seen_data = set()
    for obj in meshes:
        if obj.data.users > 1 or obj.data in seen_data:
            obj.data = obj.data.copy()
        seen_data.add(obj.data)
        mw = obj.matrix_world.copy()
        obj.parent = None
        obj.data.transform(mw)
        obj.matrix_world = Matrix.Identity(4)

    for obj in list(bpy.context.scene.objects):
        if obj not in meshes:
            bpy.data.objects.remove(obj, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    lm = bpy.context.view_layer.objects.active
    lm.name = os.path.splitext(out_name)[0]

    verts = lm.data.vertices
    min_x = min(v.co.x for v in verts)
    max_x = max(v.co.x for v in verts)
    min_y = min(v.co.y for v in verts)
    max_y = max(v.co.y for v in verts)
    min_z = min(v.co.z for v in verts)
    max_z = max(v.co.z for v in verts)

    # Ensure tallest axis is Blender Z (up)
    sx, sy, sz = max_x - min_x, max_y - min_y, max_z - min_z
    if sy > sz and sy > sx:
        lm.data.transform(Matrix.Rotation(1.57079632679, 4, "X"))
    elif sx > sz and sx > sy:
        lm.data.transform(Matrix.Rotation(-1.57079632679, 4, "Y"))

    min_x = min(v.co.x for v in verts)
    max_x = max(v.co.x for v in verts)
    min_y = min(v.co.y for v in verts)
    max_y = max(v.co.y for v in verts)
    min_z = min(v.co.z for v in verts)
    max_z = max(v.co.z for v in verts)
    h = max(max_z - min_z, 1e-4)

    scale_f = target_height_m / h
    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5
    lm.data.transform(Matrix.Scale(scale_f, 4) @ Matrix.Translation(Vector((-cx, -cy, -min_z))))
    lm.data.update()

    raw_tris = count_tris(lm.data)
    if target_tris > 0 and raw_tris > int(target_tris * 1.15):
        mod = lm.modifiers.new("Decimate", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = max(0.05, min(0.95, target_tris / float(raw_tris)))
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    final_tris = count_tris(lm.data)

    if lift_dark_glass:
        # Box-project clean world-meter UVs so ambientCG glass curtain-wall maps crisply across all 51 floors
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(lm.data)
        uv_layer = bm.loops.layers.uv.verify()
        uv_scale = 1.0 / 18.0
        for f in bm.faces:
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
        bm.to_mesh(lm.data)
        bm.free()

        def load_512(name, colorspace):
            p = os.path.join(TEX_512, name)
            if not os.path.exists(p):
                return None
            img = bpy.data.images.get(name) or bpy.data.images.load(p)
            img.name = name
            try:
                img.colorspace_settings.name = colorspace
                img.pack()
            except Exception:
                pass
            return img

        diff_img = load_512("acg_office_diff.jpg", "sRGB")
        nor_img = load_512("acg_office_nor.jpg", "Non-Color")
        rough_img = load_512("acg_office_rough.jpg", "Non-Color")
        metal_img = load_512("acg_office_metal.jpg", "Non-Color")

        for mat in bpy.data.materials:
            if not mat.use_nodes:
                continue
            nt = mat.node_tree
            bsdf = nt.nodes.get("Principled BSDF")
            if not bsdf:
                continue
            if "sabizi" in mat.name.lower():
                bsdf.inputs["Base Color"].default_value = (0.76, 0.50, 0.22, 1.0)
                bsdf.inputs["Metallic"].default_value = 0.62
                bsdf.inputs["Roughness"].default_value = 0.28
            elif diff_img is not None:
                # Replace pure-white untextured box material with real ambientCG glass curtain-wall PBR
                td = nt.nodes.new("ShaderNodeTexImage")
                td.image = diff_img
                nt.links.new(td.outputs["Color"], bsdf.inputs["Base Color"])
                if rough_img is not None:
                    tr = nt.nodes.new("ShaderNodeTexImage")
                    tr.image = rough_img
                    nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])
                else:
                    bsdf.inputs["Roughness"].default_value = 0.16
                if metal_img is not None:
                    tm = nt.nodes.new("ShaderNodeTexImage")
                    tm.image = metal_img
                    nt.links.new(tm.outputs["Color"], bsdf.inputs["Metallic"])
                else:
                    bsdf.inputs["Metallic"].default_value = 0.65
                if nor_img is not None:
                    tn = nt.nodes.new("ShaderNodeTexImage")
                    tn.image = nor_img
                    nm = nt.nodes.new("ShaderNodeNormalMap")
                    nm.inputs["Strength"].default_value = 0.55
                    nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
                    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
                if "Emission Color" in bsdf.inputs:
                    bsdf.inputs["Emission Color"].default_value = (0.88, 0.94, 1.0, 1.0)
                    bsdf.inputs["Emission Strength"].default_value = 0.04
            else:
                bsdf.inputs["Base Color"].default_value = (0.34, 0.49, 0.64, 1.0)
                bsdf.inputs["Metallic"].default_value = 0.55
                bsdf.inputs["Roughness"].default_value = 0.22

    resized = 0
    for img in list(bpy.data.images):
        if img.size[0] <= 0 or img.size[1] <= 0:
            continue
        w, ih = img.size[0], img.size[1]
        if max(w, ih) > max_tex:
            s = max_tex / float(max(w, ih))
            try:
                img.scale(max(16, int(round(w * s))), max(16, int(round(ih * s))))
                img.pack()
                resized += 1
            except Exception:
                pass

    props = bpy.ops.export_scene.gltf.get_rna_type().properties
    kw = {
        "filepath": out_path,
        "export_format": "GLB",
        "use_selection": True,
        "export_apply": True,
        "export_draco_mesh_compression_enable": True,
        "export_draco_mesh_compression_level": 6,
    }
    if "export_image_format" in props:
        kw["export_image_format"] = "JPEG"
    if "export_jpeg_quality" in props:
        kw["export_jpeg_quality"] = 80
    elif "export_image_quality" in props:
        kw["export_image_quality"] = 80

    bpy.ops.object.select_all(action="DESELECT")
    lm.select_set(True)
    bpy.context.view_layer.objects.active = lm
    bpy.ops.export_scene.gltf(**kw)

    print(
        f"[landmarks] OK {out_name:22s} {raw_mb:5.2f}MB -> {os.path.getsize(out_path)/1024:6.1f}KB  "
        f"tris:{raw_tris//1000:3d}k->{final_tris//1000:2d}k  h:{target_height_m:.0f}m  imgs_resized:{resized}"
    )


if __name__ == "__main__":
    optimize_landmark(
        "/Users/a1/Downloads/3d_model_uzbekistan_tashkent_sity_nest_one.glb",
        "nest_one.glb",
        266.0,
        28000,
        512,
        lift_dark_glass=True,
    )
    optimize_landmark(
        "/Users/a1/Downloads/tashkent_tv_tower.glb",
        "tashkent_tv_tower.glb",
        375.0,
        22000,
        1024,
        lift_dark_glass=False,
    )
    nbu_raw = extract_nbu_raw()
    optimize_landmark(
        nbu_raw,
        "nbu_complex.glb",
        108.0,
        16000,
        512,
        lift_dark_glass=False,
    )
    print("=== All 3 Tashkent landmarks optimized ===")