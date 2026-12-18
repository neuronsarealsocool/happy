---
name: blender-studio
description: Use for creating, refining, inspecting, rendering and exporting 3D models in Agentic Messenger. Prefer Blender bpy for authored 3D assets.
---

Use local Blender and bpy by default unless the user specifies another tool.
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
GLB separately to verify geometry, materials and scale. Report any skipped checks.
Use present_files with the .glb first, then .blend and preview PNGs; include
paths in the final message if the client lacks presentation support.
