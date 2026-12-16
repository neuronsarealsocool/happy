const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const http = require('node:http');
const WebSocket = require('ws');
const { startPreviewServer } = require('./desktopPreview.cjs');

test('temporary HTML origin only serves allowed session assets until the pane closes', async t => {
    const { port, server, token } = await startPreviewServer();
    t.after(() => server.close());
    const connect = (origin, key = token) => new WebSocket('ws://127.0.0.1:' + port + '/' + key, { origin });
    const local = 'http://localhost:8081';
    await assert.rejects(once(connect('https://example.org'), 'open'));
    await assert.rejects(once(connect(local, 'unknown'), 'open'));

    const socket = connect(local);
    t.after(() => socket.terminate());
    const { host } = JSON.parse((await once(socket, 'message'))[0].toString());
    const reads = [];
    socket.on('message', data => {
        const { id, path } = JSON.parse(data.toString());
        reads.push(path);
        socket.send(JSON.stringify({ id, content: Buffer.from('123456').toString('base64') }));
    });
    const get = (path, headers = {}) => new Promise((resolve, reject) => {
        http.get({ hostname: '127.0.0.1', port, path, headers: { host, ...headers } }, res => {
            let body = '';
            res.on('data', b => body += b);
            res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body }));
        }).on('error', reject);
    });

    assert.equal((await get('/.env')).code, 404);
    assert.equal((await get('/secret.ts')).code, 404);
    assert.equal((await get('/x.js', { host: 'unknown.localhost' })).code, 404);
    assert.deepEqual(reads, []);
    const index = await get('/');
    assert.equal(index.code, 200);
    assert.equal(index.headers['cache-control'], 'no-store');
    assert.match(index.headers['content-security-policy'], /connect-src 'self'/);
    const range = await get('/media/clip.mp4?v=2', { range: 'bytes=2-4' });
    assert.equal(range.code, 206);
    assert.equal(range.body, '345');
    assert.equal(range.headers['content-range'], 'bytes 2-4/6');
    assert.deepEqual(reads, ['/', '/media/clip.mp4']);
    socket.close();
    await once(socket, 'close');
    assert.equal((await get('/')).code, 404);
});
