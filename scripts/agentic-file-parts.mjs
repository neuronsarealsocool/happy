// Only called for a native runner after ProjectFilesModule has resolved a regular
// file inside the authorized project. Never turn a remote runner path into a local read.
export async function readRange(path, request, verifyPath) {
    const { open, lstat } = await import('node:fs/promises');
    const { constants } = await import('node:fs');
    const { createHash } = await import('node:crypto');
    const changed = { success: false, error: 'File changed. Reload the preview.' };
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
        const stat = await file.stat({ bigint: true });
        if (!stat.isFile()) return changed;
        if (stat.size > 5n * 1024n ** 3n) return { success: false, error: 'File exceeds the 5 GiB download limit.' };
        const version = info => createHash('sha256')
            .update([info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')).digest('hex');
        const hash = version(stat);
        const size = Number(stat.size);
        const offset = request.offset;
        let content;
        if (offset !== undefined) {
            if (request.hash !== hash || !Number.isSafeInteger(offset) || offset < 0 || offset >= size) return changed;
            const bytes = Buffer.alloc(Math.min(480 * 1024, size - offset));
            const result = await file.read(bytes, 0, bytes.length, offset);
            if (result.bytesRead !== bytes.length) return changed;
            content = bytes.toString('base64');
        }
        if (await verifyPath() !== path || version(await lstat(path, { bigint: true })) !== hash) return changed;
        return { success: true, streamSize: size, hash, content };
    } finally {
        await file.close();
    }
}

// Keep individual encrypted replies below Happy's existing 700,000 byte JSON budget.
// Only a continuation for the same session and file can access this short-lived snapshot.
export function createFileReader() {
    const width = 640 * 1024; // base64 characters, aligned to four
    const snapshots = new Map();
    function drop(key) {
        clearTimeout(snapshots.get(key)?.timer);
        snapshots.delete(key);
    }
    return async function read(agentId, request, load) {
        const index = request.previewPart;
        if (!Number.isSafeInteger(index) || index < 0 || index >= 107) {
            return { success: false, error: 'Invalid preview part.' };
        }
        const key = JSON.stringify([agentId, request.path]);
        if (index === 0) {
            const { content, hash } = await load();
            if (content.length <= width) return { success: true, content, hash };
            drop(key);
            let retained = content.length;
            for (const entry of snapshots.values()) retained += entry.content.length;
            while (snapshots.size && (retained > 96 * 1024 * 1024 || snapshots.size >= 16)) {
                const oldest = snapshots.keys().next().value;
                retained -= snapshots.get(oldest).content.length;
                drop(oldest);
            }
            snapshots.set(key, { content, hash });
        }
        const snapshot = snapshots.get(key);
        if (!snapshot || (index && snapshot.hash !== request.previewHash) || index * width >= snapshot.content.length) {
            return { success: false, error: 'Preview expired. Reload the file.' };
        }
        const { content, hash } = snapshot;
        const parts = Math.ceil(content.length / width);
        clearTimeout(snapshot.timer);
        snapshot.timer = setTimeout(() => drop(key), 30000).unref();
        return { success: true, content: content.slice(index * width, (index + 1) * width), hash, parts };
    };
}
