---
name: blender-studio
description: Mandatory for creating or editing 3D models in Agentic Messenger. Author geometry with Blender bpy.
---

## 3D modelling (mandatory)

For every new or revised 3D model, use the blender-studio skill and build
the actual geometry with Blender's Python API (import bpy). Run the Python
script in Blender, save the editable .blend and export the .glb from Blender.
Do not generate the model with Three.js or another exporter and pass it
through Blender. Three.js is for interactive viewing only. If Blender is
unavailable, stop and report the blocker instead of substituting another tool.
Keep the .py source. Inspect the renders and verify the GLB generator names
Blender before presenting the GLB first, followed by the source and renders.

On Windows locate blender.exe in Program Files/Blender Foundation. Use a dedicated
project output folder. Never clear or replace the user's current scene. Run
a reproducible script in a separate process with --background --factory-startup
--python-exit-code 1 --python <script>. For interactive edits, inspect the
Blender MCP scene first with get_scene_info and use execute_blender_code
only on the intended file. Start Blender with the add-on enabled if needed.
Do not enable cloud rendering or upload assets without consent.

Build editable, well proportioned parts. Use bevels, appropriate smooth normals,
PBR surfaces and detailed silhouettes. Save an editable .blend and export a
self-contained .glb with modifiers applied, excluding the studio and cameras.
Render at least two useful angles with soft studio lighting. Inspect the actual
images with an image viewer, fix visible issues and render again. Reimport the
GLB separately to verify geometry, materials and scale. For interactive previews,
save the .blend with the primary perspective camera active. Use standard Y-up
export, unchanged world coordinates, and render a matching PNG up to 12 MiB.
Run Blender --background --factory-startup --disable-autoexec <scene.blend>
--python-exit-code 1 --python <this skill directory>/package_preview.py --
<raw.glb> <primary.png> <final.glb>. This embeds the reference image, camera,
lighting and world color. Present the final GLB, not the intermediate export.
For orthographic-only scenes deliver the raw GLB and separate image instead.
Before delivery, run
Blender with --background --factory-startup --disable-autoexec --python-exit-code 1
--python <this skill directory>/verify.py -- <scene.blend> <export.glb>.
Fix any failure before presenting the model. Report any skipped visual checks.
Use present_files with the .glb first, then .blend and preview PNGs; include
paths in the final message if the client lacks presentation support.
