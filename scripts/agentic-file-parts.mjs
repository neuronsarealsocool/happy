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
