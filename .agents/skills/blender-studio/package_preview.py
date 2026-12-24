"""Embed a portable studio reference in a Blender GLB without changing the mesh."""
import base64
import json
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def vector(v):
    return [v.x, v.z, -v.y]


def package(source, render, destination):
    scene = bpy.context.scene
    camera = scene.camera
    if not camera:
        raise ValueError("Set the active camera to the render view")
    if source.resolve() == destination.resolve():
        raise ValueError("Choose a separate output file")
    image = render.read_bytes()
    if not image.startswith(b'\x89PNG\r\n\x1a\n') or len(image) > 12 * 1024**2:
        raise ValueError("Provide a PNG up to 12 MiB")
    width, height = struct.unpack(">II", image[16:24])
    frame = camera.data.view_frame(scene=scene)
    lights = []
    for obj in scene.objects:
        if obj.type != 'LIGHT' or obj.hide_render:
            continue
        lights.append(dict(position=vector(obj.matrix_world.translation),
                           direction=vector(obj.matrix_world.to_quaternion() @ Vector((0, 0, -1))),
                           color=list(obj.data.color), power=obj.data.energy,
                           type=obj.data.type))
    preview = dict(position=vector(camera.matrix_world.translation),
                   direction=vector(camera.matrix_world.to_quaternion() @ Vector((0, 0, -1))),
                   aspect=width / height, tanHalfFov=abs(frame[0].y / frame[0].z),
                   lights=lights[:12], world=list(scene.world.color) if scene.world else None,
                   render="data:image/png;base64," + base64.b64encode(image).decode("ascii"))
    if camera.data.type != 'PERSP':
        # Keep the still but let the orbit viewer fit its own perspective camera.
        preview = {"render": preview["render"]}
    with source.open("rb") as f:
        magic, version, size, length, kind = struct.unpack("<4sIII4s", f.read(20))
        if (magic, version, kind) != (b'glTF', 2, b'JSON') or size != source.stat().st_size:
            raise ValueError("Invalid GLB")
        doc = json.loads(f.read(length))
        if "Blender" not in doc['asset']['generator']:
            raise ValueError("Use the Blender export")
        doc['scenes'][doc.get('scene', 0)].setdefault('extras', {})['agenticStudio'] = preview
        chunk = json.dumps(doc, separators=(',', ':'), allow_nan=False).encode()
        chunk += b' ' * (-len(chunk) % 4)
        import shutil
        with destination.open('wb') as out:
            out.write(struct.pack("<4sIII4s", magic, version, size + len(chunk) - length, len(chunk), kind))
            out.write(chunk)
            shutil.copyfileobj(f, out)


if __name__ == '__main__':
    package(*(Path(p) for p in sys.argv[sys.argv.index('--') + 1:]))
