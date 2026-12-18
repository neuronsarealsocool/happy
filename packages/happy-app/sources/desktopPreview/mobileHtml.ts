import { decodeBase64, encodeBase64 } from '@/encryption/base64';
import { previewAsset } from './assets';

const MAX_ASSETS = 32;
const MAX_ENCODED_SIZE = 12 * 1024 * 1024;

export function mobileAsset(reference: string, parent: string) {
    const path = reference.split(/[?#]/)[0].trim();
    if (!path || path.startsWith('//') || path.includes(':') || path.includes('\\')) return;
    const parts = path.startsWith('/') ? [] : parent.split('/').slice(0, -1);
    for (const segment of path.split('/')) {
        if (segment === '..') {
            if (!parts.length) return;
            parts.pop();
        } else if (segment !== '.' && segment) {
            parts.push(segment);
        }
    }
    return previewAsset(parts.join('/'));
}

// Android can't reach the PC's localhost proxy. Only inline static assets from
// the document folder; the page never receives an RPC bridge or a file URL.
export async function mobileHtml(file: string, source: string, read: (path: string) => Promise<string | undefined>,
    webAsset?: (path: string, type: string) => Promise<string | undefined>) {
    const normalized = file.replaceAll('\\', '/');
    const root = normalized.slice(0, normalized.lastIndexOf('/') + 1);
    const cache = new Map<string, string>();
    let size = source.length;
    if ((!webAsset && size > MAX_ENCODED_SIZE) || root.split('/').includes('..')) throw new Error('Unsupported document');

    async function inline(ref: string, parent: string): Promise<string | undefined> {
        const asset = mobileAsset(ref, parent);
        if (!asset || !/^(image\/|font\/|audio\/|video\/|text\/(?:css|javascript))/.test(asset.type)) return;
        if (!cache.has(asset.path)) {
            if (cache.size >= MAX_ASSETS) return;
            cache.set(asset.path, '');
            if (webAsset && !asset.type.startsWith('text/css')) {
                const url = await webAsset(root + asset.path, asset.type);
                if (url) cache.set(asset.path, url);
                return url;
            }
            const bytes = await read(root + asset.path);
            if (!bytes) return;
            let content = bytes;
            if (asset.type.startsWith('text/css')) {
                const css = new TextDecoder().decode(decodeBase64(bytes));
                const result = await replaceRefs(css, /url\(\s*["']?([^'")]+)["']?\s*\)/gi, asset.path);
                content = encodeBase64(new TextEncoder().encode(result));
            }
            cache.set(asset.path, 'data:' + asset.type.split(';')[0] + ';base64,' + content);
        }
        const uri = cache.get(asset.path);
        size += uri?.length ?? 0;
        if (!webAsset && size > MAX_ENCODED_SIZE) throw new Error('Preview too large');
        return uri || undefined;
    }

    async function replaceRefs(text: string, pattern: RegExp, parent: string) {
        let output = '';
        let offset = 0;
        for (const match of text.matchAll(pattern)) {
            const uri = await inline(match[1], parent);
            if (!uri) continue;
            const start = match.index + match[0].lastIndexOf(match[1]);
            output += text.slice(offset, start) + uri;
            offset = start + match[1].length;
        }
        return output + text.slice(offset);
    }

    const markup = await replaceRefs(source,
        /<(?:script|img|video|audio|source|link)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"']+)["']/gi, '');
    const extra = webAsset ? ' blob:' : '';
    const policy = `default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:${extra}; style-src 'unsafe-inline' data:; script-src 'unsafe-inline' data:${extra}; base-uri 'none'; form-action 'none'; frame-src 'none'`;
    return '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1">' + markup;
}
