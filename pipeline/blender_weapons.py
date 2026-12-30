"""
Generate 4 crisp multi-part PBR Draco-compressed weapon .glb models for Tashkent Outbreak.
Convention (Blender Z-up exported with glTF +Y up):
  - Blender -Y maps to glTF/Three.js +Z (forward / barrel direction)
  - Blender +Z maps to glTF/Three.js +Y (up)
  - Grip center at (0, 0, 0)
  - Each file includes an empty child named `MuzzleSocket` at the exact barrel/claw tip.
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "assets", "models", "weapons"))
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, metallic=0.0, roughness=0.5):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
    return mat


def add_box(name, size, loc, mat, rot=(0.0, 0.0, 0.0), bevel=0.002):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.data.materials.append(mat)
    return obj


def add_cyl(name, radius, depth, loc, mat, rot=(math.pi / 2, 0.0, 0.0), verts=16):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    obj.data.materials.append(mat)
    return obj


def add_muzzle_socket(parent, loc):
    empty = bpy.data.objects.new("MuzzleSocket", None)
    empty.empty_display_size = 0.03
    empty.location = loc
    bpy.context.collection.objects.link(empty)
    empty.parent = parent
    return empty


def finish_and_export(parts, root_name, muzzle_loc, filename):
    root = bpy.data.objects.new(root_name, None)
    bpy.context.collection.objects.link(root)
    for p in parts:
        p.parent = root
    add_muzzle_socket(root, muzzle_loc)

    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    print(f"[weapons] exported {out_path} ({os.path.getsize(out_path) / 1024:.1f} KB)")


def build_crowbar():
    clear_scene()
    red_steel = make_mat("CrowbarRed", (0.68, 0.08, 0.06), metallic=0.55, roughness=0.38)
    bare_steel = make_mat("BareSteel", (0.72, 0.74, 0.78), metallic=0.92, roughness=0.25)

    # Hexagonal shaft extending along -Y (forward = +Z in glTF)
    parts = []
    shaft = add_cyl("Shaft", 0.013, 0.44, (0.0, -0.14, 0.0), red_steel, rot=(math.pi / 2, 0.0, 0.0), verts=6)
    parts.append(shaft)

    # Rear flattened pry tip (+Y end)
    tail_bend = add_box("TailBend", (0.022, 0.075, 0.011), (0.0, 0.11, -0.008), bare_steel, rot=(0.24, 0.0, 0.0), bevel=0.002)
    parts.append(tail_bend)

    # Front hook (curved J-hook with forked claw)
    hook1 = add_box("HookCurve1", (0.022, 0.065, 0.020), (0.0, -0.375, 0.015), red_steel, rot=(-0.62, 0.0, 0.0), bevel=0.002)
    hook2 = add_box("HookCurve2", (0.024, 0.055, 0.018), (0.0, -0.405, 0.055), red_steel, rot=(-1.45, 0.0, 0.0), bevel=0.002)
    hook3 = add_box("HookCurve3", (0.032, 0.062, 0.013), (0.0, -0.378, 0.095), bare_steel, rot=(-2.25, 0.0, 0.0), bevel=0.002)
    claw_l = add_box("ClawL", (0.010, 0.042, 0.009), (-0.011, -0.342, 0.118), bare_steel, rot=(-2.35, 0.0, 0.0), bevel=0.001)
    claw_r = add_box("ClawR", (0.010, 0.042, 0.009), (0.011, -0.342, 0.118), bare_steel, rot=(-2.35, 0.0, 0.0), bevel=0.001)
    parts.extend([hook1, hook2, hook3, claw_l, claw_r])

    finish_and_export(parts, "Crowbar", (0.0, -0.41, 0.08), "crowbar.glb")


def build_pistol():
    clear_scene()
    gunmetal = make_mat("Gunmetal", (0.14, 0.15, 0.17), metallic=0.82, roughness=0.34)
    slide_mat = make_mat("SlideSteel", (0.20, 0.21, 0.24), metallic=0.88, roughness=0.28)
    grip_mat = make_mat("GripPolymer", (0.11, 0.09, 0.08), metallic=0.08, roughness=0.72)
    steel = make_mat("BrightSteel", (0.62, 0.64, 0.68), metallic=0.95, roughness=0.22)

    parts = [
        # Grip anchored near (0,0,0)
        add_box("Grip", (0.030, 0.048, 0.112), (0.0, 0.012, -0.022), grip_mat, rot=(-0.22, 0.0, 0.0), bevel=0.004),
        add_box("MagBase", (0.031, 0.050, 0.012), (0.0, 0.026, -0.076), gunmetal, rot=(-0.22, 0.0, 0.0), bevel=0.002),
        # Lower frame
        add_box("Frame", (0.028, 0.165, 0.026), (0.0, -0.062, 0.034), gunmetal, bevel=0.002),
        # Trigger guard & trigger
        add_box("GuardBottom", (0.012, 0.052, 0.006), (0.0, -0.038, -0.004), gunmetal, bevel=0.001),
        add_box("GuardFront", (0.012, 0.007, 0.028), (0.0, -0.062, 0.010), gunmetal, rot=(0.2, 0.0, 0.0), bevel=0.001),
        add_box("Trigger", (0.006, 0.008, 0.022), (0.0, -0.026, 0.012), steel, rot=(0.3, 0.0, 0.0), bevel=0.001),
        # Upper slide
        add_box("Slide", (0.030, 0.190, 0.034), (0.0, -0.068, 0.062), slide_mat, bevel=0.003),
        # Slide serrations
        add_box("Serr1", (0.032, 0.004, 0.024), (0.0, 0.002, 0.062), gunmetal, bevel=0.0005),
        add_box("Serr2", (0.032, 0.004, 0.024), (0.0, -0.008, 0.062), gunmetal, bevel=0.0005),
        add_box("Serr3", (0.032, 0.004, 0.024), (0.0, -0.018, 0.062), gunmetal, bevel=0.0005),
        # Ejection port accent
        add_box("EjectPort", (0.016, 0.036, 0.014), (0.009, -0.062, 0.070), steel, bevel=0.001),
        # Barrel protruding slightly
        add_cyl("Barrel", 0.0075, 0.045, (0.0, -0.160, 0.062), steel, verts=14),
        # Front & rear iron sights
        add_box("FrontSight", (0.005, 0.010, 0.009), (0.0, -0.155, 0.082), gunmetal, bevel=0.001),
        add_box("RearSight", (0.018, 0.009, 0.009), (0.0, 0.012, 0.082), gunmetal, bevel=0.001),
        # Hammer
        add_box("Hammer", (0.008, 0.014, 0.018), (0.0, 0.028, 0.056), steel, rot=(-0.45, 0.0, 0.0), bevel=0.001),
    ]

    finish_and_export(parts, "Pistol9mm", (0.0, -0.185, 0.062), "pistol.glb")


def build_shotgun():
    clear_scene()
    steel_dark = make_mat("ShotgunSteel", (0.14, 0.15, 0.16), metallic=0.86, roughness=0.34)
    steel_bolt = make_mat("ShotgunBolt", (0.58, 0.60, 0.64), metallic=0.94, roughness=0.22)
    walnut = make_mat("WalnutWood", (0.31, 0.16, 0.07), metallic=0.02, roughness=0.58)
    rubber = make_mat("RecoilPad", (0.07, 0.07, 0.07), metallic=0.0, roughness=0.92)

    parts = [
        # Receiver centered slightly forward of grip
        add_box("Receiver", (0.042, 0.195, 0.068), (0.0, -0.06, 0.042), steel_dark, bevel=0.004),
        add_box("EjectionPort", (0.008, 0.070, 0.024), (0.020, -0.065, 0.048), steel_bolt, bevel=0.001),
        # Upper barrel & underbarrel magazine tube
        add_cyl("Barrel", 0.013, 0.56, (0.0, -0.43, 0.058), steel_dark, verts=16),
        add_cyl("MagTube", 0.012, 0.44, (0.0, -0.37, 0.025), steel_dark, verts=16),
        add_box("BarrelClamp", (0.030, 0.020, 0.056), (0.0, -0.56, 0.042), steel_dark, bevel=0.002),
        # Bead front sight
        add_cyl("FrontBead", 0.004, 0.010, (0.0, -0.695, 0.074), steel_bolt, rot=(0.0, 0.0, 0.0), verts=10),
        # Ribbed pump forend
        add_cyl("PumpForend", 0.023, 0.18, (0.0, -0.34, 0.024), walnut, verts=12),
        add_cyl("PumpRing1", 0.025, 0.012, (0.0, -0.29, 0.024), walnut, verts=12),
        add_cyl("PumpRing2", 0.025, 0.012, (0.0, -0.34, 0.024), walnut, verts=12),
        add_cyl("PumpRing3", 0.025, 0.012, (0.0, -0.39, 0.024), walnut, verts=12),
        # Trigger guard & grip wrist
        add_box("TriggerGuard", (0.016, 0.056, 0.024), (0.0, -0.012, 0.000), steel_dark, bevel=0.002),
        add_box("StockWrist", (0.036, 0.125, 0.046), (0.0, 0.075, 0.008), walnut, rot=(0.32, 0.0, 0.0), bevel=0.004),
        # Buttstock & rubber pad
        add_box("Buttstock", (0.038, 0.235, 0.098), (0.0, 0.235, -0.016), walnut, rot=(0.12, 0.0, 0.0), bevel=0.005),
        add_box("RecoilPad", (0.040, 0.020, 0.104), (0.0, 0.352, -0.028), rubber, rot=(0.12, 0.0, 0.0), bevel=0.003),
    ]

    finish_and_export(parts, "PumpShotgun", (0.0, -0.715, 0.058), "shotgun.glb")


def build_rifle():
    clear_scene()
    steel = make_mat("AKSteel", (0.14, 0.14, 0.15), metallic=0.84, roughness=0.38)
    steel_light = make_mat("AKBolt", (0.55, 0.57, 0.60), metallic=0.92, roughness=0.25)
    wood = make_mat("AKLaminateWood", (0.42, 0.20, 0.08), metallic=0.02, roughness=0.52)
    bakelite = make_mat("AKBakeliteMag", (0.52, 0.22, 0.09), metallic=0.04, roughness=0.45)
    grip_mat = make_mat("AKGrip", (0.16, 0.11, 0.08), metallic=0.04, roughness=0.68)

    parts = [
        # Stamped receiver + rounded dust cover
        add_box("Receiver", (0.038, 0.250, 0.062), (0.0, -0.095, 0.042), steel, bevel=0.003),
        add_box("DustCover", (0.035, 0.225, 0.026), (0.0, -0.085, 0.078), steel, bevel=0.006),
        add_box("BoltHandle", (0.024, 0.014, 0.012), (0.026, -0.105, 0.056), steel_light, bevel=0.002),
        # Pistol grip at origin (0,0,0)
        add_box("PistolGrip", (0.028, 0.040, 0.105), (0.0, 0.010, -0.022), grip_mat, rot=(-0.28, 0.0, 0.0), bevel=0.003),
        # Trigger guard
        add_box("TriggerGuard", (0.016, 0.050, 0.022), (0.0, -0.042, 0.000), steel, bevel=0.002),
        # Curved AK-74 magazine (two angled segments)
        add_box("MagUpper", (0.026, 0.062, 0.098), (0.0, -0.155, -0.030), bakelite, rot=(0.24, 0.0, 0.0), bevel=0.003),
        add_box("MagLower", (0.025, 0.058, 0.102), (0.0, -0.192, -0.112), bakelite, rot=(0.52, 0.0, 0.0), bevel=0.003),
        # Wooden handguard (upper + lower)
        add_box("HandguardLow", (0.034, 0.155, 0.038), (0.0, -0.295, 0.038), wood, bevel=0.004),
        add_box("HandguardUp", (0.030, 0.125, 0.026), (0.0, -0.285, 0.072), wood, bevel=0.004),
        # Gas tube, gas block, barrel & muzzle brake
        add_cyl("GasTube", 0.011, 0.19, (0.0, -0.355, 0.074), steel, verts=12),
        add_box("GasBlock", (0.022, 0.028, 0.048), (0.0, -0.450, 0.062), steel, bevel=0.002),
        add_cyl("Barrel", 0.0095, 0.40, (0.0, -0.415, 0.045), steel, verts=14),
        add_box("FrontSightBase", (0.018, 0.020, 0.062), (0.0, -0.575, 0.068), steel, bevel=0.002),
        add_cyl("MuzzleBrake", 0.0125, 0.065, (0.0, -0.635, 0.045), steel, verts=12),
        # Rear sight block
        add_box("RearSight", (0.024, 0.045, 0.018), (0.0, -0.195, 0.088), steel, bevel=0.002),
        # Wooden buttstock
        add_box("Buttstock", (0.034, 0.245, 0.095), (0.0, 0.145, 0.014), wood, rot=(0.14, 0.0, 0.0), bevel=0.005),
        add_box("ButtPlate", (0.036, 0.012, 0.100), (0.0, 0.268, -0.004), steel, rot=(0.14, 0.0, 0.0), bevel=0.002),
    ]

    finish_and_export(parts, "AK74Rifle", (0.0, -0.672, 0.045), "rifle.glb")


if __name__ == "__main__":
    build_crowbar()
    build_pistol()
    build_shotgun()
    build_rifle()
    print("=== All 4 weapon GLBs built ===")