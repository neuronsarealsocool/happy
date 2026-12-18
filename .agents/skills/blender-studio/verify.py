"""Validate an authored Blender scene and its glTF export in a disposable process."""
import json
from pathlib import Path
import struct
import sys

import bpy


def geometry(label):
    objects = [obj for obj in bpy.context.scene.objects
               if obj.type in {'MESH', 'CURVE', 'SURFACE', 'FONT', 'META'}]
    graph = bpy.context.evaluated_depsgraph_get()
    faces = 0
    for obj in objects:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        try:
            if mesh:
                faces += len(mesh.polygons)
        finally:
            evaluated.to_mesh_clear()
    if not faces:
        raise ValueError(f"{label}: no surface geometry")
    print(f"{label}: {len(objects)} objects, {faces} faces, {len(bpy.data.materials)} materials")


def verify(scene, export):
    with export.open("rb") as f:
        magic, version, size, length, kind = struct.unpack("<4sIII4s", f.read(20))
        if (magic, version, kind) != (b"glTF", 2, b"JSON") or size != export.stat().st_size or length > size - 20:
            raise ValueError("Invalid GLB header")
        generator = json.loads(f.read(length))["asset"].get("generator", "")
        if "blender" not in generator.lower():
            raise ValueError(f"Not a Blender GLB export: {generator!r}")
        print("Exporter:", generator)

    bpy.ops.wm.open_mainfile(filepath=str(scene), use_scripts=False)
    geometry("Editable scene")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if 'FINISHED' not in bpy.ops.import_scene.gltf(filepath=str(export)):
        raise ValueError("Could not import GLB")
    geometry("Reimported GLB")


if __name__ == "__main__":
    if not bpy.app.background:
        raise RuntimeError("Run in a separate background Blender process")
    verify(*(Path(arg).resolve(strict=True) for arg in sys.argv[sys.argv.index("--") + 1:]))
