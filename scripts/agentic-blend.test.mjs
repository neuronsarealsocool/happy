import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sceneEnvironment, blendPreview } from './agentic-blend.mjs';

test('only a matching agent Blender save can authorize a project preview', {
    skip: process.platform !== 'win32' && !process.env.AGENTIC_BLENDER,
}, async () => {
    const dir = await realpath(await mkdtemp(join(process.env.TEST_RANGE_DIR ?? tmpdir(), 'save-test-')));
    const root = join(dir, 'project');
    await mkdir(root);
    const ordinary = { ...process.env };
    delete ordinary.AGENTIC_BLEND_ROOT;
    delete ordinary.AGENTIC_BLEND_RECEIPTS;
    const env = { ...ordinary };
    sceneEnvironment(env, root);
    const exe = process.env.AGENTIC_BLENDER || 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe';
    const save = (file, environment) => execFileSync(exe,
        ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1',
            '--python-expr', 'import bpy,sys; bpy.context.scene.render.engine="CYCLES"; bpy.context.scene.cycles.samples=1; bpy.context.scene.render.resolution_percentage=5; bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])', '--', file],
        { env: environment, windowsHide: true });
    const scene = join(root, 'New.blend');
    const copy = join(root, 'Copied.blend');
    const outside = join(dir, 'Outside.blend');
    try {
        save(scene, env);
        assert.equal(Buffer.from((await blendPreview(scene, root)).content, 'base64').toString('ascii', 0, 4), 'glTF');
        await assert.rejects(blendPreview(scene, dir), /Approve/);
        await copyFile(scene, copy);
        await assert.rejects(blendPreview(copy, root), /Approve/);
        save(copy, ordinary);
        await assert.rejects(blendPreview(copy, root), /Approve/);
        save(copy, env);
        await assert.rejects(blendPreview(copy, root), /Approve/);
        save(outside, env);
        await assert.rejects(blendPreview(outside, root), /Approve/);
        await assert.rejects(blendPreview(outside, dir), /Approve/);
        await appendFile(scene, 'changed');
        await assert.rejects(blendPreview(scene, root), /Approve/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
