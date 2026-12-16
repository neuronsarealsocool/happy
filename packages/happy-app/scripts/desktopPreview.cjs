// Browser transport for Happy Desktop's htmlPreviewProxy.ts (v2026.12.3).
// See ../sources/desktopPreview/LICENSE. The server has no workspace credentials
// or filesystem access: each tab answers requests via its encrypted session.
const { randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { Server: WebSocketServer } = require('ws');
const { previewAsset, PREVIEW_MAX_BYTES } = require('../sources/desktopPreview/assets');

function startPreviewServer() {
    const sites = new Map();
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 2 * PREVIEW_MAX_BYTES });
    const token = randomBytes(32).toString('hex');
    const server = createServer((req, res) => {
        const site = sites.get(req.headers.host);
        if (!site || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end();
        const path = req.url.split('?')[0];
        const asset = previewAsset(path);
        if (!asset) return res.writeHead(404).end();
        if (site.pending.size >= 32) return res.writeHead(429).end();

        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Content-Security-Policy', [
            "default-src 'self' data: blob:", "script-src 'self' 'unsafe-inline' blob:",
            "style-src 'self' 'unsafe-inline'", "connect-src 'self'", "object-src 'none'",
            "frame-src 'none'", "worker-src 'none'", "base-uri 'none'", "form-action 'none'",
            "sandbox allow-scripts allow-same-origin", "frame-ancestors " + site.origin,
        ].join('; '));
        const id = ++site.sequence;
        const timer = setTimeout(() => res.writeHead(504).end(), 20000);
        res.on('close', () => {
            clearTimeout(timer);
            site.pending.delete(id);
        });
        site.pending.set(id, content => {
            if (res.writableEnded || res.destroyed) return;
            if (typeof content !== 'string') return res.writeHead(404).end();
            const bytes = Buffer.from(content, 'base64');
            if (bytes.length > PREVIEW_MAX_BYTES) return res.writeHead(413).end();
            writeAsset(req, res, asset.type, bytes);
        });
        site.socket.send(JSON.stringify({ id, path }));
    });
    server.on('upgrade', (req, socket, head) => {
        const origin = req.headers.origin;
        const port = server.address().port;
        if (req.headers.host !== '127.0.0.1:' + port ||
            !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) ||
            req.url !== '/' + token || sites.size >= 32) return socket.destroy();
        sockets.handleUpgrade(req, socket, head, ws => {
            const host = randomBytes(16).toString('hex') + '.localhost:' + port;
            const pending = new Map();
            sites.set(host, { pending, origin, socket: ws, sequence: 0 });
            ws.on('message', data => {
                try {
                    const { id, content } = JSON.parse(data.toString());
                    pending.get(id)?.(content);
                    pending.delete(id);
                } catch {
                    ws.terminate();
                }
            });
            ws.on('error', () => ws.terminate());
            ws.on('close', () => {
                sites.delete(host);
                for (const finish of pending.values()) finish(null);
            });
            ws.send(JSON.stringify({ host }));
        });
    });
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            server.unref();
            resolve({ port: server.address().port, token, server });
        });
    });
}

function previewMiddleware(next) {
    let started;
    return async (req, res, pass) => {
        if (req.url !== '/__happy_preview') return next(req, res, pass);
        // Metro can also be reachable over LAN. Issue the capability only to
        // the browser on this machine, not to cross-origin fetches or frames.
        const port = req.socket.localPort;
        if (req.method !== 'GET' || req.headers['sec-fetch-site'] !== 'same-origin' ||
            !['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host) ||
            !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
            return res.writeHead(403).end();
        }
        try {
            started ??= startPreviewServer();
            const { port: previewPort, token } = await started;
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ port: previewPort, token }));
        } catch {
            started = undefined;
            res.writeHead(503).end();
        }
    };
}

module.exports = { previewMiddleware, startPreviewServer };

function writeAsset(
    request,
    response,
    contentType,
    bytes,
) {
    const total = bytes.byteLength;
    const headers = {
        "content-type": contentType,
        "accept-ranges": "bytes",
        // The file under a preview is being worked on: what it holds now is the
        // only correct answer, and reloading must never show the previous one.
        "cache-control": "no-store",
        // The media type here is decided by the extension allowlist, so a page
        // must not be able to talk Chromium into reading it as another kind.
        "x-content-type-options": "nosniff",
    };
    const range = /^bytes=(\d*)-(\d*)$/u.exec(request.headers.range ?? "");
    if (range && (range[1] !== "" || range[2] !== "")) {
        const suffix = range[1] === "";
        const start = suffix ? Math.max(total - Number(range[2]), 0) : Number(range[1]);
        const end = suffix || range[2] === "" ? total - 1 : Math.min(Number(range[2]), total - 1);
        if (start > end || start >= total) {
            response.writeHead(416, { ...headers, "content-range": `bytes */${String(total)}` });
            response.end();
            return;
        }
        response.writeHead(206, {
            ...headers,
            "content-range": `bytes ${String(start)}-${String(end)}/${String(total)}`,
            "content-length": String(end - start + 1),
        });
        response.end(request.method === "HEAD" ? undefined : bytes.subarray(start, end + 1));
        return;
    }
    response.writeHead(200, { ...headers, "content-length": String(total) });
    response.end(request.method === "HEAD" ? undefined : bytes);
}
