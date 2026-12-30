"""
Convert cached zombie & Quaternius civilian assets into Draco-compressed GLBs in public/assets/models/:
  - zombie.glb          (ImageParSeconde Animated-Zombie, CC-BY-4.0: IDLE/WALK/RUN/ATK/HIT/DEAD)
  - civilian_male.glb   (Quaternius Casual Male + Character.glb anims, CC0: Idle/Walk/Run/Wave/Death)
  - civilian_female.glb (Quaternius Casual Female + Character.glb anims, CC0: Idle/Walk/Run/Wave/Death)
"""
import os
import bpy
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ZOMBIE_IN = os.path.join(ROOT, "pipeline", "cache", "models", "zombie", "scene.gltf")
QUAT_DIR = os.path.join(ROOT, "pipeline", "cache", "models", "quaternius")
OUT_DIR = os.path.join(ROOT, "public", "assets", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def world_bbox_meshes(objs):
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    found = False
    for obj in objs:
        if obj.type != "MESH" or obj.name.lower().startswith("icosphere"):
            continue
        ev = obj.evaluated_get(deps)
        mesh = ev.to_mesh()
        for v in mesh.vertices:
            wc = ev.matrix_world @ v.co
            mins.x = min(mins.x, wc.x)
            mins.y = min(mins.y, wc.y)
            mins.z = min(mins.z, wc.z)
            maxs.x = max(maxs.x, wc.x)
            maxs.y = max(maxs.y, wc.y)
            maxs.z = max(maxs.z, wc.z)
            found = True
        ev.to_mesh_clear()
    return (mins, maxs) if found else (None, None)


def normalize_roots(roots, meshes, target_height):
    bpy.context.view_layer.update()
    mins, maxs = world_bbox_meshes(meshes)
    if mins is None:
        return
    h = maxs.z - mins.z
    if h < 1e-4:
        return
    scale_f = target_height / h
    cx = (mins.x + maxs.x) * 0.5
    cy = (mins.y + maxs.y) * 0.5
    min_z = mins.z

    for r in roots:
        if r.parent is None:
            r.scale = r.scale * scale_f
            r.location.x = (r.location.x - cx) * scale_f
            r.location.y = (r.location.y - cy) * scale_f
            r.location.z = (r.location.z - min_z) * scale_f
    bpy.context.view_layer.update()
    print(f"[char] normalized height {h:.3f}m -> {target_height:.3f}m (scale {scale_f:.4f})")


def build_zombie():
    clear_scene()
    if not os.path.exists(ZOMBIE_IN):
        raise FileNotFoundError(f"Missing {ZOMBIE_IN}; run npm run assets:fetch first.")
    bpy.ops.import_scene.gltf(filepath=ZOMBIE_IN)
    bpy.ops.file.pack_all()

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.name.lower().startswith("icosphere")]
    roots = [o for o in bpy.context.scene.objects if o.parent is None]
    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    # Evaluate on WALK frame 1 so height & feet are grounded on the real pose
    if armatures and armatures[0].animation_data:
        for t in armatures[0].animation_data.nla_tracks:
            t.mute = ("WALK" not in t.name.upper())
        bpy.context.scene.frame_set(1)
    normalize_roots(roots, meshes, 1.82)
    if armatures and armatures[0].animation_data:
        for t in armatures[0].animation_data.nla_tracks:
            t.mute = False

    # Ensure animations exist and export cleanly
    print(f"[zombie] actions imported: {[a.name for a in bpy.data.actions]}")
    # Push every action onto NLA track so glTF exporter always keeps all clips
    if armatures:
        arm = armatures[0]
        if not arm.animation_data:
            arm.animation_data_create()
        # Clear any existing NLA tracks to avoid duplicates
        for t in list(arm.animation_data.nla_tracks):
            arm.animation_data.nla_tracks.remove(t)
        keep_keys = ("IDLE", "WALK", "RUN", "ATK", "HIT", "DEAD")
        for act in list(bpy.data.actions):
            if any(k in act.name.upper() for k in keep_keys):
                track = arm.animation_data.nla_tracks.new()
                track.name = act.name
                start = int(act.frame_range[0])
                strip = track.strips.new(act.name, start, act)
                if hasattr(strip, "action_slot") and len(act.slots) > 0:
                    strip.action_slot = act.slots[0]
        arm.animation_data.action = None

    # Simplify/resize oversized material textures if needed for fast web loading
    for img in bpy.data.images:
        if img.size[0] > 1024 or img.size[1] > 1024:
            img.scale(1024, 1024)
            img.pack()

    out_path = os.path.join(OUT_DIR, "zombie.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    print(f"[zombie] exported {out_path} ({os.path.getsize(out_path) / 1024:.1f} KB)")


def bind_donor_actions_to_armature(target_arm, donor_actions):
    """Push wanted donor actions onto target_arm as NLA strips (Blender 5.3 slot-safe)."""
    if not target_arm.animation_data:
        target_arm.animation_data_create()
    for t in list(target_arm.animation_data.nla_tracks):
        target_arm.animation_data.nla_tracks.remove(t)

    target_bones = {b.name for b in target_arm.data.bones}
    bound = []

    for clip_label, donor_act in donor_actions:
        act = donor_act.copy()
        act.name = clip_label

        # Inspect whether this action has Blender 5 layered channelbags or legacy fcurves
        matched_bones = 0
        if hasattr(act, "layers") and len(act.layers) > 0:
            for layer in act.layers:
                for strip in layer.strips:
                    if hasattr(strip, "channelbags"):
                        for bag in strip.channelbags:
                            to_remove = []
                            for fc in bag.fcurves:
                                if 'pose.bones["' in fc.data_path:
                                    bname = fc.data_path.split('pose.bones["')[1].split('"]')[0]
                                    if bname in target_bones:
                                        matched_bones += 1
                                    else:
                                        to_remove.append(fc)
                            for fc in to_remove:
                                bag.fcurves.remove(fc)
        elif hasattr(act, "fcurves"):
            to_remove = []
            for fc in act.fcurves:
                if 'pose.bones["' in fc.data_path:
                    bname = fc.data_path.split('pose.bones["')[1].split('"]')[0]
                    if bname in target_bones:
                        matched_bones += 1
                    else:
                        to_remove.append(fc)
            for fc in to_remove:
                act.fcurves.remove(fc)

        if matched_bones == 0:
            print(f"[civ] WARNING: action {clip_label} matched 0 bones on {target_arm.name}")
            continue

        track = target_arm.animation_data.nla_tracks.new()
        track.name = clip_label
        start = int(act.frame_range[0])
        nla_strip = track.strips.new(clip_label, start, act)
        if hasattr(nla_strip, "action_slot") and hasattr(act, "slots") and len(act.slots) > 0:
            nla_strip.action_slot = act.slots[0]
        bound.append((clip_label, matched_bones))

    target_arm.animation_data.action = None
    print(f"[civ] bound actions on {target_arm.name}: {bound}")


def build_civilian(src_filename, out_filename, target_height):
    clear_scene()
    donor_path = os.path.join(QUAT_DIR, "anim_donor.glb")
    src_path = os.path.join(QUAT_DIR, src_filename)
    if not os.path.exists(donor_path) or not os.path.exists(src_path):
        raise FileNotFoundError(f"Missing {donor_path} or {src_path}; run npm run assets:fetch first.")

    # 1. Import donor animations first
    bpy.ops.import_scene.gltf(filepath=donor_path)
    donor_objs = set(bpy.context.scene.objects)
    wanted = {
        "Idle_Neutral": "Idle",
        "Walk": "Walk",
        "Run": "Run",
        "Wave": "Wave",
        "Death": "Death",
    }
    donor_actions = []
    for act in list(bpy.data.actions):
        short = act.name.split("|")[-1]
        if short in wanted:
            # Make fake user so removing donor objects won't drop it
            act.use_fake_user = True
            donor_actions.append((wanted[short], act))
    print(f"[civ] donor actions collected: {[name for name, _ in donor_actions]}")

    # 2. Remove donor geometry & armature
    for obj in list(donor_objs):
        bpy.data.objects.remove(obj, do_unlink=True)

    # 3. Import target civilian character
    bpy.ops.import_scene.gltf(filepath=src_path)
    bpy.ops.file.pack_all()

    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if not armatures:
        raise RuntimeError(f"No armature found in {src_path}")
    target_arm = armatures[0]
    target_meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    target_roots = [o for o in bpy.context.scene.objects if o.parent is None]

    # Bind donor actions to target armature
    bind_donor_actions_to_armature(target_arm, donor_actions)

    # Normalize scale & floor alignment
    normalize_roots(target_roots, target_meshes, target_height)

    # Remove unused actions so file stays lean
    keep_names = {name for name, _ in donor_actions}
    for act in list(bpy.data.actions):
        if act.name not in keep_names:
            bpy.data.actions.remove(act)

    out_path = os.path.join(OUT_DIR, out_filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    print(f"[civ] exported {out_path} ({os.path.getsize(out_path) / 1024:.1f} KB)")


if __name__ == "__main__":
    build_zombie()
    build_civilian("casual_male.glb", "civilian_male.glb", 1.74)
    build_civilian("casual_female.glb", "civilian_female.glb", 1.66)
    print("=== All character GLBs built ===")