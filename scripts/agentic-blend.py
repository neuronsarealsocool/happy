"""Generate a camera still and touch viewer from an approved source, never save it."""
import sys
from pathlib import Path
import bpy

sys.dont_write_bytecode = True
out = Path(sys.argv[-1])
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".agents/skills/blender-studio"))
from package_preview import package

scene = bpy.context.scene
raw = out / "interactive.glb"
result = out / "preview.glb"
image = out / "camera.png"
# Protect against compositor file-output nodes writing to the user's saved paths.
tree = getattr(scene, "compositing_node_group", None) or getattr(scene, "node_tree", None)
for group in [tree, *bpy.data.node_groups]:
    if group:
        for node in group.nodes:
            if node.type == "OUTPUT_FILE":
                node.mute = True
if scene.camera:
    scene.render.resolution_percentage = min(scene.render.resolution_percentage,
        max(1, int(144000 / max(scene.render.resolution_x, scene.render.resolution_y))))
    if scene.render.engine == "CYCLES":
        scene.cycles.samples = min(24, scene.cycles.samples)
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = str(image)
    bpy.ops.render.render(write_still=True)

# Keep the studio in the camera render but don't let its huge floor dominate orbit framing.
for obj in scene.objects:
    obj.select_set(not obj.hide_render and obj.type not in {"LIGHT", "CAMERA"} and
                   not (obj.name.split(".")[0] in {"Cyclorama", "Studio Floor"} and
                        any(c.name == "Studio" for c in obj.users_collection)))
bpy.ops.export_scene.gltf(filepath=str(raw), export_format="GLB", use_selection=True,
                          export_apply=True, export_animations=False)
if image.exists():
    package(raw, image, result)
else:
    raw.rename(result)
