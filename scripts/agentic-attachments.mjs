import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

export function describeDocument(path, bytes) {
    if (bytes.length <= 8192 && /\.(txt|md|csv|json|log)$/i.test(path) && !bytes.includes(0)) {
        try {
            return { path, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
        } catch {
            // Preserve non-UTF-8 files without substituting corrupt text.
        }
    }
    return { path };
}

// Never use an incoming name as a directory, device, executable or project config file.
export async function saveDocument(root, attachment, bytes) {
    if (!isAbsolute(root) || !Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)
        || bytes.length !== attachment.size || bytes.length > 10 * 1024 * 1024) {
        throw Error('Invalid document upload.');
    }
    const safe = attachment.name.split(/[\\/]/).pop().replace(/[^a-zA-Z0-9_.-]/g, '_').slice(-100);
    const name = 'file-' + (safe || 'attachment');
    const folder = await mkdtemp(join(await realpath(root), 'agentic-upload-'));
    const path = join(folder, name);
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
    return path;
}
