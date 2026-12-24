type Read = (path: string) => Promise<{ success: boolean; content?: string; error?: string }>;

export function studioRender(value: unknown): string | undefined {
    return typeof value === 'string' && value.length < 17e6 &&
        /^data:image\/png;base64,iVBORw0KGgo/.test(value) ? value : undefined;
}

// Extract the camera image without starting WebGL, including on phones with no GPU context.
function unpack(content: string) {
    const raw = atob(content);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const view = new DataView(bytes.buffer);
    if (raw.slice(0, 4) !== 'glTF' || view.getUint32(4, true) !== 2 ||
        view.getUint32(8, true) !== bytes.length || raw.slice(16, 20) !== 'JSON') return;
    const end = 20 + view.getUint32(12, true);
    if (end > bytes.length) return;
    const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, end)));
    const camera = studioRender(doc.scenes?.[doc.scene ?? 0]?.extras?.agenticStudio?.render);
    return { camera, file: new Blob([bytes], { type: 'model/gltf-binary' }) };
}

export async function loadBlend(path: string, read: Read, signal: AbortSignal) {
    const stem = path.slice(0, -6);
    const generated = path + '.agentic-preview.glb';
    let reason = 'Blender preview unavailable. Check your PC connection and scene approval.';
    for (const candidate of [generated, stem + '-Preview.glb', stem + '.glb']) {
        if (signal.aborted) return;
        try {
            const response = await read(candidate);
            if (signal.aborted) return;
            if (candidate === generated && /approve/i.test(response.error ?? '')) {
                reason = 'Approve this scene revision on your PC to render it.';
            }
            if (!response.success || !response.content) continue;
            const result = unpack(response.content);
            if (result) return { ...result, fallback: candidate === generated ? undefined : candidate.split(/[\\/]/).pop() };
        } catch {
            // Older agents and malformed exports can still have a usable sibling GLB.
        }
    }
    throw new Error(reason + ' You can also export a matching GLB beside the scene.');
}
