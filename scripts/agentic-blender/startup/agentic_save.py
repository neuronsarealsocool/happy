"""Record only background Blender saves made by a local project tool."""
import hashlib
import os
from pathlib import Path

import bpy
from bpy.app.handlers import persistent

_pending = None
_loaded_external = False


def receipt(path):
    root = Path(os.environ["AGENTIC_BLEND_ROOT"]).resolve(strict=True)
    path = Path(path).resolve(strict=True)
    if (root == Path(root.anchor) or root == Path.home() or not path.is_relative_to(root)
            or path.suffix.lower() != ".blend" or not path.is_file()
            or path.stat().st_nlink != 1 or path.stat().st_size > 256 * 1024**2):
        return None
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    data = "\n".join((str(root).lower(), str(path).lower(), digest.hexdigest())).encode()
    name = hashlib.sha256(data).hexdigest()
    return Path(os.environ["AGENTIC_BLEND_RECEIPTS"]) / name


@persistent
def loaded(_):
    global _loaded_external
    try:
        src = bpy.data.filepath
        marker = receipt(src) if src else None
        _loaded_external = bool(src) and not (marker and marker.is_file())
    except (OSError, ValueError):
        _loaded_external = True


@persistent
def saving(filepath):
    global _pending
    _pending = None
    if _loaded_external or not filepath:
        return
    try:
        path = Path(filepath)
        if not path.is_absolute() or path.is_symlink():
            return
        if path.exists():
            marker = receipt(path)
            if not marker or not marker.is_file():
                return
        _pending = path.resolve()
    except (OSError, ValueError):
        pass


@persistent
def saved(filepath):
    global _pending
    pending, _pending = _pending, None
    try:
        if not pending or Path(filepath).resolve(strict=True) != pending:
            return
        marker = receipt(pending)
        if marker:
            marker.parent.mkdir(parents=True, exist_ok=True)
            marker.touch()
    except (OSError, ValueError) as error:
        print("Agentic scene approval unavailable:", error)


def register():
    if bpy.app.background and os.environ.get("AGENTIC_BLEND_ROOT") and os.environ.get("AGENTIC_BLEND_RECEIPTS"):
        bpy.app.handlers.load_post.append(loaded)
        bpy.app.handlers.save_pre.append(saving)
        bpy.app.handlers.save_post.append(saved)


def unregister():
    for handlers, callback in ((bpy.app.handlers.load_post, loaded),
                               (bpy.app.handlers.save_pre, saving),
                               (bpy.app.handlers.save_post, saved)):
        if callback in handlers:
            handlers.remove(callback)
