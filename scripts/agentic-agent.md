# Happy Agent discovery fallback (Windows, experimental)

Keep `agentic-attachments.mjs` alongside the launcher. Restart the idle agent
after updating. Attachments use Happy's encrypted blob store (10 MiB each).
Images are passed to the model. Other files are saved in unique
`agentic-upload-*` folders inside the active local project. These files remain
on disk as plaintext; remove them when finished and do not commit private files.
UTF-8 TXT, MD, CSV, JSON and LOG files up to 8 KiB are also supplied to the
model as untrusted text. Other documents require file tools to interpret.

For mandatory Blender modelling across workspaces, install the whole
`.agents/skills/blender-studio` directory under `~/.agents/skills/` and
merge the 3D modelling section of the repository's AGENTS.md into
`~/happy/config/AGENTS.md`. Keep existing instructions. This is an agent
policy, not an OS restriction. The skill checks the exporter and reimports
the GLB; inspect the actual script and execution log to verify authorship.
Existing third-party models can still be viewed without Blender.

For Android Blender previews, keep `agentic-blend.mjs`, `agentic-blend.py`
and the repository's blender-studio skill with the launcher. Install
Blender 5.3 or set AGENTIC_BLENDER to its executable. Keep the
`scripts/agentic-blender/startup` folder with the launcher and restart it when idle.
On Windows, background Blender saves from local Happy Agent shell commands
record project, path and content-specific approvals under
`~/.happy/trusted-scenes/agent-saves`. The project reader checks the active
project and revision before rendering. A new save over a previously approved
agent revision can refresh consent. Removing the corresponding receipt revokes
that automatic approval. These are local records, not protection against
malicious code running as your own user. Linked dependencies are not fingerprinted.
Don't run untrusted modelling scripts or open projects from untrusted sources.

For imported scenes, desktop or MCP saves outside that workflow, and agents
without write access to the receipts directory, manually approve a trusted
revision with `node scripts/agentic-blend.mjs trust "path/to/file.blend"`.
Repeat after external editing; remove its manual approval under ~/.happy/trusted-scenes to revoke.
Only approve your own trusted scenes and their dependencies. Background
rendering disables Python auto-execution but Blender is not a sandbox.
The active camera and current frame are rendered at preview quality.
Interactive mode uses Blender's mesh export, not a Blender editor.
Source limit 256 MiB for rendering, generated GLB limit 50 MiB. Without
approval or if rendering fails, Android tries sibling -Preview.glb and
.glb files and identifies the export in the preview header.

Keep agentic-file-parts.mjs and agentic-file-actions.mjs beside agentic-agent.mjs.
The desktopFile RPC reveals local project files in Windows Explorer or opens
supported documents in the PC's default app. Restart the idle agent after updating.
The web app requests
up to 480 KiB per encrypted reply. On a native PC runner, all presented
file types up to 5 GiB are supported. Files over 50 MiB use byte ranges
through a service worker (HTTPS or localhost). Text and unknown binaries
are paged. Browser decoders, device memory and GPU limits still apply,
particularly to 3D models. Large HTML files run in an isolated frame.
Keep the preview
and its tab open during downloads. Reload after a file changes.
Regular file reads and revision reads keep their existing limits.

This is a launcher, not a replacement signed executable. Use Node 24.14.1
and a trusted, separately built [Happy Agent v2026.12.3](https://github.com/slopus/happy-agent/tree/e5e6cbb660c21125239ea41b4785b68654dde785)
checkout. Use its frozen pnpm lockfile, build the patched Parcel watcher
from source, then build happy-agent-modules and happy-agent. The launcher
requires both packages' dist directories and the pinned provider JS hash.
The Windows source build tested here emitted JS despite TypeBox and PID
typing errors. This is not a clean upstream build.

From the fork root in PowerShell, replacing the example checkout path:

```powershell
$env:AGENTIC_AGENT_SOURCE = 'D:\src\happy-agent'
node --test scripts/agentic-agent.test.mjs
node scripts/agentic-agent.mjs status
# Only when the previous daemon is idle and stopped:
node scripts/agentic-agent.mjs start
```

The launcher changes the Codex tool selector in memory only. After four
discovery-only rounds, the next request includes the session's authorized
tools directly. New runs start with discovery again. The test uses a
loopback server, not an OpenAI account.

To opt into local web startup, persist the checkout path as a Windows user
environment variable named AGENTIC_AGENT_SOURCE. Start a fresh terminal
and run start-local-web.cmd. It leaves any existing daemon alone, including
one started earlier by Desktop. The hosted web app uses whichever agent
is running on the connected PC.

To roll back when idle, stop the patched daemon with
`node scripts/agentic-agent.mjs stop`, remove the environment variable,
and start the original Happy Agent executable. Do not reuse the launcher
with newer agent versions without revalidating the build and tests.
