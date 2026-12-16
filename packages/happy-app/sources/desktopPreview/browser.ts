// BrowserPanel's framed history, adapted from Happy Desktop v2026.12.3.
// Cross-origin frames only expose the addresses opened via our own bar.
import { previewAsset, PREVIEW_MAX_BYTES } from './assets';

export type BrowserFrameHistory = { entries: string[]; index: number };

export function navigate(frame: BrowserFrameHistory, uri: string): BrowserFrameHistory {
    if (frame.entries[frame.index] === uri) return frame;
    return { entries: [...frame.entries.slice(0, frame.index + 1), uri], index: frame.index + 1 };
}

export function browserAddress(input: string): string | null {
    const text = input.trim();
    if (!text) return null;
    const local = /^(?:localhost|[\w.-]+\.localhost|\[::1\]|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:[/?#]|$)/i;
    try {
        const url = new URL(local.test(text) ? 'http://' + text
            : /^\w[\w+.-]*:/.test(text) ? text : 'https://' + text);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
        return url.href;
    } catch {
        return null;
    }
}

export function projectRelativePath(file: string, project?: string | null) {
    if (!project) return null;
    const path = file.replaceAll('\\', '/');
    const root = project.replaceAll('\\', '/').replace(/\/+$/, '') + '/';
    const matches = /^[A-Za-z]:/.test(root) ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root);
    return matches ? path.slice(root.length) : null;
}

type Read = (path: string) => Promise<string | undefined>;

// The browser never sends the session ID, directory or credentials to the
// server. Validate every asset again here before touching the session RPC.
export async function openHtmlSite(file: string, html: string, read: Read, signal: AbortSignal,
    disconnected: () => void): Promise<string | null> {
    if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(location.origin)) return null;
    const path = file.replaceAll('\\', '/');
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    const name = path.slice(directory.length);
    if (directory.split('/').includes('..') || !previewAsset(encodeURIComponent(name))) return null;
    const response = await fetch('/__happy_preview', { signal, cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
    const { token, port } = await response.json();
    if (!/^[a-f0-9]{64}$/.test(token) || !Number.isInteger(port) || signal.aborted) return null;
    return new Promise((resolve) => {
        const socket = new WebSocket('ws://127.0.0.1:' + port + '/' + token);
        let ready = false;
        const timer = setTimeout(() => socket.close(), 5000);
        signal.addEventListener('abort', () => socket.close(), { once: true });
        socket.onclose = () => {
            clearTimeout(timer);
            if (ready && !signal.aborted) disconnected();
            resolve(null);
        };
        socket.onmessage = async event => {
            try {
                const { host, id, path: request } = JSON.parse(event.data);
                if (!ready) {
                    if (typeof host !== 'string' || !/^[a-f0-9]{32}\.localhost:\d+$/.test(host)
                        || !host.endsWith(':' + port)) return socket.close();
                    clearTimeout(timer);
                    ready = true;
                    resolve('http://' + host + '/' + encodeURIComponent(name));
                    return;
                }
                const asset = previewAsset(request);
                if (!asset || !Number.isSafeInteger(id) || signal.aborted) return socket.close();
                const content = asset.path === name ? html : await read(directory + asset.path).catch(() => undefined);
                if (socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ id, content: content && content.length > 2 * PREVIEW_MAX_BYTES ? null : content }));
                }
            } catch {
                socket.close();
            }
        };
    });
}
