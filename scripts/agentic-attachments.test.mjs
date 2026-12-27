import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { saveDocument } from './agentic-attachments.mjs';

test('documents stay under the project, preserve bytes and cannot overwrite one another', async t => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'upload-test-')));
    t.after(() => rm(root, { recursive: true, force: true }));
    const file = { name: '../nested/../../test.txt', size: 3 };
    const path = await saveDocument(root, file, Buffer.from('abc'));
    assert.equal(dirname(dirname(path)), root);
    assert.notEqual(await saveDocument(root, file, Buffer.from('def')), path);
    assert.equal(await readFile(path, 'utf8'), 'abc');
    await assert.rejects(saveDocument(root, file, Buffer.from('bad length')));
});
