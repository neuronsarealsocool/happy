type Reply = { success: boolean; content?: string; error?: string; hash?: string; parts?: number };

export async function readPreviewParts(read: (index: number, hash?: string) => Promise<Reply>, signal?: AbortSignal): Promise<Reply> {
    const first = await read(0);
    if (!first.success || first.parts === undefined) return first;
    const { hash, parts } = first;
    const invalid = { success: false, error: 'Incomplete preview. Reload the file.' };
    if (!hash || !Number.isInteger(parts) || parts < 2 || parts > 107 || first.content?.length !== 655360) return invalid;
    const chunks = [first.content];
    for (let i = 1; i < parts; i++) {
        if (signal?.aborted) return invalid;
        const next = await read(i, hash);
        if (!next.success) return next;
        if (next.hash !== hash || next.parts !== parts || !next.content || next.content.length > 655360 ||
            (i < parts - 1 && next.content.length !== 655360)) return invalid;
        chunks.push(next.content);
    }
    return { success: true, content: chunks.join(''), hash };
}
