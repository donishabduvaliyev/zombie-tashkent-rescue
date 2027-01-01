"""
Drop-in importer for Tripo AI / Meshy AI / Sketchfab / RealityScan 3D landmarks.

Reads pipeline/custom_landmarks/registry.json, optimizes every entry with "enabled": true
into a Draco-compressed GLB in public/assets/landmarks/<id>.glb, and automatically registers
it in public/assets/manifest.json and pipeline/config/tashkent.json.

Usage:
  npm run landmarks:import
  npm run landmarks:import -- -- --dry-run
  npm run landmarks:import -- -- --force
"""
import json
import math
import os
import sys
import bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BASE_DIR = os.path.join(ROOT, "pipeline", "custom_landmarks")
REGISTRY_PATH = os.path.join(BASE_DIR, "registry.json")
OUT_DIR = os.path.join(ROOT, "public", "assets", "landmarks")
ASSET_MANIFEST_PATH = os.path.join(ROOT, "public", "assets", "manifest.json")
CITY_CONFIG_PATH = os.path.join(ROOT, "pipeline", "config", "tashkent.json")

os.makedirs(OUT_DIR, exist_ok=True)

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
DRY_RUN = "--dry-run" in ARGS
FORCE = "--force" in ARGS


def count_tris(mesh) -> int:
    return sum(max(0, len(p.vertices) - 2) for p in mesh.polygons)


def resolve_source(src: str) -> str:
    if os.path.isabs(src):
        return src
    return os.path.normpath(os.path.join(BASE_DIR, src))


def import_model(filepath: str) -> None:
    ext = os.path.splitext(filepath)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=filepath)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=filepath)
    elif ext == ".obj":
        if hasattr(bpy.ops.wm, "obj_import"):
            bpy.ops.wm.obj_import(filepath=filepath)
        else:
            bpy.ops.import_scene.obj(filepath=filepath)
    else:
        raise ValueError(f"Unsupported format '{ext}' (use .glb, .gltf, .fbx, or .obj): {filepath}")


def process_entry(entry: dict) -> dict:
    lm_id = entry["id"]
    src_path = resolve_source(entry["source"])
    out_path = os.path.join(OUT_DIR, f"{lm_id}.glb")
    if not os.path.exists(src_path):
        raise FileNotFoundError(f"[{lm_id}] Source file not found: {src_path}")

    if not FORCE and os.path.exists(out_path) and os.path.getmtime(out_path) >= os.path.getmtime(src_path):
        print(f"[landmarks:import] up-to-date {lm_id}.glb (use --force to rebuild)")
        return {"id": lm_id, "skipped": True}

    raw_mb = os.path.getsize(src_path) / 1048576.0
    target_h = float(entry.get("heightMeters", 30.0))
    target_tris = int(entry.get("targetTris", 24000))
    max_tex = int(entry.get("maxTex", 1024))
    preserve_up = bool(entry.get("preserveUp", False))

    bpy.ops.wm.read_factory_settings(use_empty=True)
    import_model(src_path)
    bpy.context.view_layer.update()

    meshes = [
        o for o in bpy.context.scene.objects
        if o.type == "MESH"
        and len(o.data.vertices) > 0
        and "terrain" not in o.name.lower()
        and "snapshot" not in o.name.lower()
    ]
    if not meshes:
        raise RuntimeError(f"[{lm_id}] No valid meshes found in {src_path}")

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
    lm.name = lm_id

    verts = lm.data.vertices
    min_x = min(v.co.x for v in verts)
    max_x = max(v.co.x for v in verts)
    min_y = min(v.co.y for v in verts)
    max_y = max(v.co.y for v in verts)
    min_z = min(v.co.z for v in verts)
    max_z = max(v.co.z for v in verts)

    if not preserve_up:
        sx, sy, sz = max_x - min_x, max_y - min_y, max_z - min_z
        if sy > sz * 1.15 and sy > sx * 1.15:
            lm.data.transform(Matrix.Rotation(math.pi * 0.5, 4, "X"))
        elif sx > sz * 1.15 and sx > sy * 1.15:
            lm.data.transform(Matrix.Rotation(-math.pi * 0.5, 4, "Y"))
        min_x = min(v.co.x for v in verts)
        max_x = max(v.co.x for v in verts)
        min_y = min(v.co.y for v in verts)
        max_y = max(v.co.y for v in verts)
        min_z = min(v.co.z for v in verts)
        max_z = max(v.co.z for v in verts)

    cur_h = max(max_z - min_z, 1e-4)
    scale_f = target_h / cur_h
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
        "export_yup": True,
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

    out_kb = os.path.getsize(out_path) / 1024.0
    print(
        f"[landmarks:import] OK {lm_id}.glb  {raw_mb:.2f}MB -> {out_kb:.1f}KB  "
        f"tris:{raw_tris}->{final_tris}  h:{target_h:.1f}m  imgs_resized:{resized}"
    )
    return {"id": lm_id, "skipped": False, "kb": out_kb, "tris": final_tris}


def register_in_configs(imported_entries: list[dict]) -> None:
    if not imported_entries:
        return

    with open(ASSET_MANIFEST_PATH, "r", encoding="utf-8") as f:
        manifest = json.load(f)
    manifest.setdefault("landmarks", {})
    for entry in imported_entries:
        lm_id = entry["id"]
        manifest["landmarks"][lm_id] = f"/assets/landmarks/{lm_id}.glb"
    with open(ASSET_MANIFEST_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")

    with open(CITY_CONFIG_PATH, "r", encoding="utf-8") as f:
        city_cfg = json.load(f)
    heroes = city_cfg.setdefault("heroLandmarks", [])
    by_id = {h["id"]: h for h in heroes}
    for entry in imported_entries:
        lm_id = entry["id"]
        yaw_rad = round(math.radians(float(entry.get("yawDeg", 0.0))), 4)
        payload = {
            "id": lm_id,
            "name": entry.get("name", lm_id),
            "lat": float(entry["lat"]),
            "lon": float(entry["lon"]),
            "osmIds": entry.get("osmIds", []),
            "radius": float(entry.get("radius", 40)),
            "yaw": yaw_rad,
            "modelUrl": None,
        }
        if lm_id in by_id:
            by_id[lm_id].update(payload)
        else:
            heroes.append(payload)
    with open(CITY_CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(city_cfg, f, indent=2)
        f.write("\n")
    print(f"[landmarks:import] updated manifest.json & tashkent.json for {len(imported_entries)} landmark(s)")


def main() -> None:
    if not os.path.exists(REGISTRY_PATH):
        raise FileNotFoundError(f"Missing registry: {REGISTRY_PATH}")

    with open(REGISTRY_PATH, "r", encoding="utf-8") as f:
        reg = json.load(f)

    entries = reg.get("landmarks", [])
    enabled = [e for e in entries if e.get("enabled")]
    disabled = [e for e in entries if not e.get("enabled")]
    print(f"[landmarks:import] registry: {len(enabled)} enabled, {len(disabled)} disabled (dry_run={DRY_RUN}, force={FORCE})")

    for e in disabled:
        print(f"  - [disabled] {e['id']} ({e['source']})")

    if DRY_RUN:
        for e in enabled:
            src = resolve_source(e["source"])
            exists = os.path.exists(src)
            print(f"  - [enabled]  {e['id']} -> {src} (exists={exists}, h={e.get('heightMeters')}m, tris={e.get('targetTris', 24000)})")
        print("[landmarks:import] dry-run complete (no files modified)")
        return

    if not enabled:
        print("[landmarks:import] nothing enabled yet; set \"enabled\": true in pipeline/custom_landmarks/registry.json after dropping a model into raw/")
        return

    for e in enabled:
        process_entry(e)
    register_in_configs(enabled)
    print("=== Custom landmark import complete ===")


if __name__ == "__main__":
    main()
