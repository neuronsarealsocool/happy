import { it, expect, vi } from 'vitest';
import { loadBlend } from './blend';
import { discoverPreviewTargetInText } from '../utils/sessionPreviewTargets';

const camera = 'data:image/png;base64,iVBORw0KGgo=';
const json = JSON.stringify({ scenes: [{ extras: { agenticStudio: { render: camera } } }] });
const chunk = json.padEnd(Math.ceil(json.length / 4) * 4);
const header = new Uint32Array([0x46546c67, 2, chunk.length + 20, chunk.length, 0x4e4f534a]);
const content = btoa(String.fromCharCode(...new Uint8Array(header.buffer)) + chunk);

it('discovers Blender files and requests the PC preview first', async () => {
    const path = 'D:/App/Rosso.blend';
    expect(discoverPreviewTargetInText('[Scene](Rosso.blend)', {projectPath:'D:/App'})?.uri).toBe(path);
    const read = vi.fn(async () => ({ success:true, content }));
    const scene = await loadBlend(path, read, new AbortController().signal);
    expect(read).toHaveBeenCalledWith(path + '.agentic-preview.glb');
    expect(scene?.camera).toBe(camera);
    expect(scene?.fallback).toBeUndefined();
    expect(scene?.file.size).toBe(chunk.length + 20);
});

it('labels an existing export when generation fails and skips malformed data', async () => {
    const scene = await loadBlend('dir/Rosso.blend', async path => ({
        success: !path.includes('agentic-preview'), content: path === 'dir/Rosso.glb' ? content : 'AAAA'
    }), new AbortController().signal);
    expect(scene?.fallback).toBe('Rosso.glb');
});

it('explains approval without displaying binary bytes', async () => {
    await expect(loadBlend('x.blend', async () => ({ success:false, error:'Approve this scene revision' }),
        new AbortController().signal)).rejects.toThrow(/Approve/);
});

it('stops reading after dismissal', async () => {
    const controller = new AbortController();
    const read = vi.fn(async () => { controller.abort(); return { success:false }; });
    await loadBlend('x.blend', read, controller.signal);
    expect(read).toHaveBeenCalledTimes(1);
});
