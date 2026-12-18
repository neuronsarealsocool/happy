import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open, lstat, realpath, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { cli } from './agentic-agent.mjs';

test('pinned native project reader serves offsets above 4 GiB without lifting normal read limits', async () => {
    const { ProjectFilesModule } = await import(new URL('../../happy-agent-modules/dist/files/ProjectFilesModule.js', cli));
    const root = await realpath(process.env.TEST_RANGE_DIR ?? process.cwd());
    const name = 'sparse-' + randomUUID() + '.mp4';
    const file = path.join(root, name);
    const size = 5 * 1024 ** 3;
    const fd = await open(file, 'wx');
    try {
        await fd.truncate(size);
        const machine = { fs: {
            realpath: (_, file) => realpath(file),
            lstat: async (_, file) => ({ isFile: true, size: (await lstat(file)).size }),
        } };
        const runners = { paths: () => path, machine: () => machine, native: () => true };
        const files = new ProjectFilesModule({}, {}, {}, runners);
        const read = stream => files.read({ root }, { path: name }, undefined, stream);
        await assert.rejects(read(), /size limit/);
        await assert.rejects(files.read({ root }, { path: '../outside' }, undefined, {}), /traversal/);
        const { hash, streamSize } = await read({});
        assert.equal(streamSize, size);
        const end = await read({ offset: size - 8, hash });
        assert.deepEqual(Buffer.from(end.content, 'base64'), Buffer.alloc(8));
        for (const offset of [-1, size, 1.2]) assert.equal((await read({ offset, hash })).success, false);
        assert.equal((await read({ offset: 0, hash: 'changed' })).success, false);
        runners.native = () => false;
        assert.equal(await read({}), null);
        runners.native = () => true;
        await fd.truncate(size + 1);
        assert.match((await read({})).error, /5 GiB/);
    } finally {
        await fd.close();
        await unlink(file);
    }
});
