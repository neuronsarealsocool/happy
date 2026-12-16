// Ported from slopus/happy-desktop v2026.12.3, htmlPreviewProxy.ts (see LICENSE).
// Shared by the loopback server and the session RPC client.
const PREVIEW_CONTENT_TYPE = {
    html: "text/html; charset=utf-8",
    htm: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    mjs: "text/javascript; charset=utf-8",
    cjs: "text/javascript; charset=utf-8",
    json: "application/json; charset=utf-8",
    map: "application/json; charset=utf-8",
    txt: "text/plain; charset=utf-8",
    csv: "text/csv; charset=utf-8",
    xml: "application/xml; charset=utf-8",
    webmanifest: "application/manifest+json; charset=utf-8",
    wasm: "application/wasm",
    pdf: "application/pdf",
    svg: "image/svg+xml",
    avif: "image/avif",
    bmp: "image/bmp",
    gif: "image/gif",
    heic: "image/heic",
    ico: "image/x-icon",
    jpeg: "image/jpeg",
    jpg: "image/jpeg",
    png: "image/png",
    tiff: "image/tiff",
    webp: "image/webp",
    m4v: "video/x-m4v",
    mkv: "video/x-matroska",
    mov: "video/quicktime",
    mp4: "video/mp4",
    webm: "video/webm",
    aac: "audio/aac",
    flac: "audio/flac",
    m4a: "audio/mp4",
    mp3: "audio/mpeg",
    ogg: "audio/ogg",
    wav: "audio/wav",
    otf: "font/otf",
    ttf: "font/ttf",
    woff: "font/woff",
    woff2: "font/woff2",
};

/** Cap on the bytes one previewed page may pull for a single asset. */
const PREVIEW_MAX_BYTES = 64 * 1024 * 1024;

function pathSegmentDecode(segment) {
    try {
        return decodeURIComponent(segment);
    } catch {
        return "..";
    }
}

/**
 * The requested path relative to the site root, or nothing when it leaves it.
 *
 * The root is the document's own folder, so `..` is not a path this proxy has an
 * answer for: it is the one way a page could ask for the rest of the machine,
 * and it is refused before anything is read rather than clamped into something
 * that looks like it worked.
 */
function pathWithin(segments) {
    const kept = [];
    for (const segment of segments) {
        if (segment === "" || segment === ".") continue;
        if (/[/:]/.test(segment) || /[. ]$/.test(segment) || segment.includes("\\") || segment.includes("\0")) return undefined;
        // A dotfile is never part of a page and is frequently a secret.
        if (segment.startsWith(".")) return undefined;
        kept.push(segment);
    }
    return kept.length > 0 ? kept.join("/") : undefined;
}

function extensionOf(path) {
    const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1) : "";
}


function previewAsset(requestPath) {
    const path = requestPath.endsWith('/') ? requestPath + 'index.html' : requestPath;
    const within = pathWithin(path.split('/').map(pathSegmentDecode));
    if (!within) return;
    const ext = extensionOf(within);
    if (!Object.prototype.hasOwnProperty.call(PREVIEW_CONTENT_TYPE, ext)) return;
    return { path: within, type: PREVIEW_CONTENT_TYPE[ext] };
}

module.exports = { previewAsset, PREVIEW_MAX_BYTES };
