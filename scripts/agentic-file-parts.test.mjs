import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFileReader } from './agentic-file-parts.mjs';
import { readPreviewParts } from '../packages/happy-app/sources/desktopPreview/readParts.ts';
import { readFileSync } from 'node:fs';

test('encrypted file replies fit the JSON budget and reassemble exactly', async () => {
    const bytes = process.env.TEST_GLB ? readFileSync(process.env.TEST_GLB) : Buffer.alloc(2884152, 135);
    const reader = createFileReader();
    let loads = 0;
    const load = async () => {
        loads++;
        return { content: bytes.toString('base64'), hash: 'fixture' };
    };
    const run = path => readPreviewParts(async (previewPart, previewHash) => {
        const request = { path, previewPart, previewHash };
        if (previewPart) {
            assert.equal((await reader('other', request, load)).success, false);
            assert.equal((await reader('a', { ...request, previewHash: 'changed' }, load)).success, false);
        }
        const reply = await reader('a', request, load);
        assert.ok(Buffer.byteLength(JSON.stringify(reply)) < 700000);
        return reply;
    });
    const results = await Promise.all([run('one.glb'), run('two.glb')]);
    for (const result of results) assert.ok(bytes.equals(Buffer.from(result.content, 'base64')));
    assert.equal(loads, 2);
});
