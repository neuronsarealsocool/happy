// Only handle private, per-tab stream URLs. Nothing is written to Cache Storage.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
    if (event.data === 'agentic-client') event.ports[0].postMessage(event.source.id);
});

function ask(client, token, offset) {
    return new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => {
            channel.port1.close();
            reject(new Error('Preview timed out'));
        }, 45000);
        channel.port1.onmessage = event => {
            clearTimeout(timer);
            channel.port1.close();
            if (event.data) resolve(event.data);
            else reject(new Error('Preview unavailable'));
        };
        client.postMessage({ type: 'agentic-range', token, offset }, [channel.port2]);
    });
}

async function serve(request, url) {
    const [, , id, token] = url.pathname.split('/');
    const client = await self.clients.get(id);
    if (!client || !token) return new Response(null, { status: 404 });
    const { size, mime, name } = await ask(client, token);
    const range = request.headers.get('Range');
    const match = range && /^bytes=(\d*)-(\d*)$/i.exec(range);
    const start = match && !match[1] ? Math.max(0, size - Number(match[2])) : Number(match?.[1] || 0);
    const end = match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if ((range && (!match || !(match[1] || match[2]))) || start > end) {
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    }
    const download = url.searchParams.has('download');
    // Never give a project document scripting access to the Messenger origin.
    const inline = /^(?:audio|video|image)\/[a-z0-9.+-]+$|^(?:application\/pdf|text\/html)$/i.test(mime);
    const headers = new Headers({
        'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff',
        'Content-Type': download ? 'application/octet-stream' : inline ? mime : 'text/plain; charset=utf-8',
        'Content-Length': String(end - start + 1),
        'Content-Security-Policy': mime === 'text/html' && !download
            ? "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'"
            : "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (download) headers.set('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name).replaceAll("'", '%27'));
    if (range) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
    let position = start;
    let cancelled = false;
    const body = request.method === 'HEAD' ? null : new ReadableStream({
        async pull(controller) {
            const bytes = await ask(client, token, position);
            if (cancelled) return;
            if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('Invalid chunk');
            const chunk = bytes.subarray(0, end - position + 1);
            controller.enqueue(chunk);
            position += chunk.length;
            if (position > end) controller.close();
        },
        cancel() { cancelled = true; },
    });
    return new Response(body, { status: range ? 206 : 200, headers });
}

self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    if (url.origin === self.location.origin && url.pathname.startsWith('/__agentic_stream/') &&
        ['GET', 'HEAD'].includes(event.request.method)) {
        event.respondWith(serve(event.request, url).catch(() => new Response(null, { status: 410 })));
    }
});
