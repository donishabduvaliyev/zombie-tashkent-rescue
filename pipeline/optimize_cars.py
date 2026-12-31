"""
Batch-optimize all 16 downloaded Chevrolet/Daewoo car .glb models from /Users/a1/Downloads/
into lightweight, Draco-compressed, single-mesh, real-world-scaled GLBs in public/assets/models/cars/.

For each car:
  1. Unparent all meshes preserving world transforms & drop empties/cameras/lights/armatures.
  2. Bake matrix_world directly into mesh datablocks (fast even on 1,610-mesh Corvette Z06).
  3. Join all meshes into a single multi-material mesh (slashing draw calls).
  4. Rotate 90° around Z if X-axis is longer than Y-axis so length aligns with Blender Y (glTF Z).
  5. Scale uniformly to real-world length (meters), center X/Y at 0, ground min_z at 0.
  6. Collapse-decimate to target_tris (24k for drivable hero cars, 12k for abandoned-only cars).
  7. Resize packed images down to max_tex (512px hero, 256px abandoned) and pack.
  8. Export Draco-compressed GLB with JPEG textures.
"""
import math
import os
import sys
import bpy
from mathutils import Matrix, Vector

SRC_DIR = "/Users/a1/Downloads"
OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "assets", "models", "cars"))
os.makedirs(OUT_DIR, exist_ok=True)
FORCE = "--force" in sys.argv

# (source_filename, out_id, target_length_m, target_tris, max_tex)
CARS = [
    # 6 Drivable Hero Cars
    ("2015_tahoe_police_package.glb", "tahoe_police", 5.18, 24000, 512),
    ("2019_chevrolet_camaro.glb", "camaro", 4.78, 24000, 512),
    ("2023_chevrolet_corvette_z06_convertible.glb", "corvette_z06", 4.69, 24000, 512),
    ("chevrolet_malibu_2021.glb", "malibu_2021", 4.92, 24000, 512),
    ("chevrolet_cobalt_ltz.glb", "cobalt_ltz", 4.48, 24000, 512),
    ("nexia_2.glb", "nexia_2", 4.48, 24000, 512),
    # 10 Abandoned-Only Cars
    ("daewoo_matiz.glb", "matiz", 3.50, 12000, 256),
    ("chevrolet_spark.glb", "spark", 3.64, 12000, 256),
    ("chevrolet_onix.glb", "onix", 4.47, 12000, 256),
    ("chevrolet_malibu_2013.glb", "malibu_2013", 4.86, 12000, 256),
    ("2022_chevrolet_tracker_rs_335t.glb", "tracker_2022", 4.27, 12000, 256),
    ("chevrolet_tracker_2026.glb", "tracker_2026", 4.30, 12000, 256),
    ("chevrolet_trax_2021.glb", "trax_2021", 4.28, 12000, 256),
    ("2018_chevrolet_equinox_premier.glb", "equinox", 4.65, 12000, 256),
    ("2023_chevrolet_traverse_rs.glb", "traverse", 5.19, 12000, 256),
    ("2023_chevrolet_blazer_rs_4wd_7-seat.glb", "blazer", 4.86, 12000, 256),
]


def count_tris(mesh):
    total = 0
    for p in mesh.polygons:
        total += max(0, len(p.vertices) - 2)
    return total


def optimize_one(src_name, out_id, target_len, target_tris, max_tex):
    src_path = os.path.join(SRC_DIR, src_name)
    out_path = os.path.join(OUT_DIR, f"{out_id}.glb")
    if not os.path.exists(src_path):
        print(f"[cars] MISSING {src_path}, skipping")
        return False
    if not FORCE and os.path.exists(out_path) and os.path.getsize(out_path) > 8192:
        print(f"[cars] cached {out_id}.glb ({os.path.getsize(out_path) / 1024:.1f} KB)")
        return True

    raw_mb = os.path.getsize(src_path) / (1024 * 1024)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src_path)
    bpy.context.view_layer.update()

    # Collect mesh objects and bake their world transforms directly into vertex data
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and len(o.data.vertices) > 0]
    if not meshes:
        print(f"[cars] NO MESHES in {src_name}")
        return False

    seen_data = set()
    for obj in meshes:
        # Ensure unique mesh datablock if instanced
        if obj.data.users > 1 or obj.data in seen_data:
            obj.data = obj.data.copy()
        seen_data.add(obj.data)
        mw = obj.matrix_world.copy()
        obj.parent = None
        obj.data.transform(mw)
        obj.matrix_world = Matrix.Identity(4)

    # Remove non-mesh objects
    for obj in list(bpy.context.scene.objects):
        if obj not in meshes:
            bpy.data.objects.remove(obj, do_unlink=True)

    # Join all meshes into one multi-material object
    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    car = bpy.context.view_layer.objects.active
    car.name = out_id

    # Compute exact vertex bounds
    verts = car.data.vertices
    min_x = min(v.co.x for v in verts)
    max_x = max(v.co.x for v in verts)
    min_y = min(v.co.y for v in verts)
    max_y = max(v.co.y for v in verts)
    min_z = min(v.co.z for v in verts)
    max_z = max(v.co.z for v in verts)

    # Align longest horizontal axis to Blender Y (glTF Z)
    dx = max_x - min_x
    dy = max_y - min_y
    if dx > dy:
        car.data.transform(Matrix.Rotation(math.pi / 2.0, 4, "Z"))
        min_x = min(v.co.x for v in verts)
        max_x = max(v.co.x for v in verts)
        min_y = min(v.co.y for v in verts)
        max_y = max(v.co.y for v in verts)
        min_z = min(v.co.z for v in verts)
        max_z = max(v.co.z for v in verts)
        dx = max_x - min_x
        dy = max_y - min_y

    # Scale uniformly to real-world length, center X/Y at 0, ground min_z at 0
    scale_f = target_len / max(dy, 1e-4)
    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5
    xform = Matrix.Scale(scale_f, 4) @ Matrix.Translation(Vector((-cx, -cy, -min_z)))
    car.data.transform(xform)
    car.data.update()

    # Check hood height at -Y vs +Y to hint orientation (lower avg top Z in front 30% -> front)
    half_len = target_len * 0.5
    neg_zs = [v.co.z for v in verts if v.co.y < -half_len * 0.45]
    pos_zs = [v.co.z for v in verts if v.co.y > half_len * 0.45]
    neg_top = max(neg_zs) if neg_zs else 0.0
    pos_top = max(pos_zs) if pos_zs else 0.0
    front_hint = "-Y(+Z_gltf)" if neg_top < pos_top else "+Y(-Z_gltf)"

    # Decimate heavy meshes
    raw_tris = count_tris(car.data)
    if raw_tris > int(target_tris * 1.15):
        ratio = max(0.012, min(0.95, target_tris / float(raw_tris)))
        mod = car.modifiers.new("Decimate", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    final_tris = count_tris(car.data)

    # Resize huge embedded textures down to max_tex
    resized_imgs = 0
    for img in list(bpy.data.images):
        if img.size[0] <= 0 or img.size[1] <= 0:
            continue
        w, h = img.size[0], img.size[1]
        if max(w, h) > max_tex:
            s = max_tex / float(max(w, h))
            nw = max(16, int(round(w * s)))
            nh = max(16, int(round(h * s)))
            try:
                img.scale(nw, nh)
                img.pack()
                resized_imgs += 1
            except Exception:
                pass

    # Build safe export kwargs compatible with Blender 5.3.0
    props = bpy.ops.export_scene.gltf.get_rna_type().properties
    export_kw = {
        "filepath": out_path,
        "export_format": "GLB",
        "use_selection": True,
        "export_apply": True,
        "export_draco_mesh_compression_enable": True,
        "export_draco_mesh_compression_level": 6,
    }
    if "export_image_format" in props:
        export_kw["export_image_format"] = "JPEG"
    if "export_jpeg_quality" in props:
        export_kw["export_jpeg_quality"] = 78
    elif "export_image_quality" in props:
        export_kw["export_image_quality"] = 78

    bpy.ops.object.select_all(action="DESELECT")
    car.select_set(True)
    bpy.context.view_layer.objects.active = car
    bpy.ops.export_scene.gltf(**export_kw)

    out_kb = os.path.getsize(out_path) / 1024.0
    print(
        f"[cars] OK {out_id:14s}  {raw_mb:5.1f}MB -> {out_kb:6.1f}KB  "
        f"tris:{raw_tris//1000:4d}k->{final_tris//1000:2d}k  len:{target_len:.2f}m  "
        f"imgs_resized:{resized_imgs:2d}  front:{front_hint}"
    )
    return True


def main():
    ok = 0
    for spec in CARS:
        try:
            if optimize_one(*spec):
                ok += 1
        except Exception as exc:
            print(f"[cars] FAILED {spec[1]}: {exc}")
    print(f"=== Optimized {ok}/{len(CARS)} car GLBs ===")


if __name__ == "__main__":
    main()