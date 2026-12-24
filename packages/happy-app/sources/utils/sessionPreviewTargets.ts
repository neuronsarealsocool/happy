import type { Message } from '@/sync/typesMessage';

export type SessionPreviewTargetKind = 'url' | 'file';
export type SessionPreviewViewport = 'responsive' | 'mobile';

export type SessionPreviewTarget = {
    id: string;
    kind: SessionPreviewTargetKind;
    uri: string;
    title: string;
    preferredViewport?: SessionPreviewViewport;
    source: 'detected' | 'explicit';
    createdAt: number;
};

type PreviewCandidate = Omit<SessionPreviewTarget, 'id' | 'source' | 'createdAt'>;

const URL_RE = /\bhttps?:\/\/[^\s<>"'`)\]]+/gi;
const FILE_URL_RE = /\bfile:\/\/\/[^\s<>"'`)\]]+/gi;
const WINDOWS_PATH_RE = /(?:[A-Za-z]:[\\/][^\s<>"'`|]+?\.(?:html?|png|jpe?g|gif|webp|svg|pdf|md|mp4|webm|mov|mkv|m4a|mp3|flac|ogg|wav|aac|glb|gltf|obj|stl|blend|apk))/gi;
const POSIX_PATH_RE = /(?:~?\/[^\s<>"'`|]+?\.(?:html?|png|jpe?g|gif|webp|svg|pdf|md|mp4|webm|mov|mkv|m4a|mp3|flac|ogg|wav|aac|glb|gltf|obj|stl|blend|apk))/gi;
const RELATIVE_PATH_RE = /(?:\.{1,2}[\\/])?[A-Za-z0-9_.@()[\]\-]+(?:[\\/][A-Za-z0-9_.@()[\]\-]+)*\.(?:html?|png|jpe?g|gif|webp|svg|pdf|md|mp4|webm|mov|mkv|m4a|mp3|flac|ogg|wav|aac|glb|gltf|obj|stl|blend|apk)\b/gi;
const PREVIEW_WORD_RE = /\b(preview|deployed|deployment|live|website|site|app|open|hosted|published|available|served|running)\b/i;
const ARTIFACT_WORD_RE = /\b(created|generated|wrote|saved|exported|rendered|built|made|artifact|file|pdf|image|download)\b/i;
const MOBILE_PREVIEW_WORD_RE = /\b(expo(?:\s+(?:go|router))?|react[ -]?native|metro bundler|mobile (?:app|preview)|ios simulator|android emulator)\b/i;

const PREVIEW_EXT_RE = /\.(?:html?|png|jpe?g|gif|webp|svg|pdf|md|mp4|webm|mov|mkv|m4a|mp3|flac|ogg|wav|aac|glb|gltf|obj|stl|blend|apk)(?:[?#].*)?$/i;

export function presentedFiles(messages: Message[], projectPath?: string | null): SessionPreviewTarget[] {
    let latest: SessionPreviewTarget[] = [];
    for (const message of messages) {
        if (message.kind !== 'tool-call' || message.tool.state !== 'completed' ||
            message.tool.name !== 'present_files') continue;
        let input = message.tool.input;
        if (typeof input?.value === 'string') {
            try { input = JSON.parse(input.value); } catch { continue; }
        }
        const paths: unknown = input?.filepaths;
        const createdAt = message.tool.completedAt ?? message.createdAt;
        if (!Array.isArray(paths) || (latest.length && latest[0].createdAt >= createdAt)) continue;
        // Explicit file presentations aren't guesses from prose. Keep exact names,
        // including extensionless files and spaces, but never accept a URL.
        const files = paths.filter((path): path is string => typeof path === 'string' &&
            !!path.trim() && !/[\x00-\x1f]/.test(path) && !/^(?![a-z]:[\\/])[^/\\]+:/i.test(path) &&
            !/^[\\/]{2}|[\\/]$/.test(path) && !path.split(/[\\/]/).includes('..'));
        if (files.length) latest = [...new Set(files)].map(path => {
            const normalized = path.replaceAll('\\', '/').replace(/^\.\//, '');
            const uri = projectPath && !isAbsolutePath(normalized)
                ? projectPath.replaceAll('\\', '/').replace(/\/+$/, '') + '/' + normalized : normalized;
            return { id: message.id + ':file:' + uri, uri, title: titleForUri(uri),
                kind: 'file', source: 'detected', createdAt };
        });
    }
    return latest;
}

// Prefer the agent's chosen primary file over the accompanying summary.
// A subsequent turn can deliver a newer artifact without using present_files.
export function conversationArtifact(messages: Message[], projectPath?: string | null, primary = presentedFiles(messages, projectPath)[0]) {
    let after = 0;
    if (primary) {
        const next = messages.filter(m => m.kind === 'user-text' && m.createdAt > primary.createdAt);
        if (!next.length) return primary;
        after = Math.min(...next.map(m => m.createdAt));
    }
    const replies = messages.filter(m => m.kind === 'agent-text' && !m.isThinking && m.createdAt >= after);
    return discoverSessionPreviewTarget(replies, { projectPath }) ?? primary ?? null;
}

export function discoverSessionPreviewTarget(messages: Message[], options?: { projectPath?: string | null }): SessionPreviewTarget | null {
    let latest: SessionPreviewTarget | null = null;

    for (const message of messages) {
        if (message.kind !== 'agent-text' && message.kind !== 'tool-call') {
            continue;
        }

        if (message.kind === 'tool-call' && message.tool.name === 'present_files') continue;
        const text = getPreviewSearchText(message);
        if (!text) continue;

        const candidate = discoverPreviewTargetInText(text, options);
        if (!candidate) continue;

        const target = {
            ...candidate,
            id: `${message.id}:${candidate.kind}:${candidate.uri}`,
            source: 'detected' as const,
            createdAt: message.createdAt,
        };
        if (!latest || target.createdAt > latest.createdAt) {
            latest = target;
        }
    }

    const presented = presentedFiles(messages, options?.projectPath)[0];
    return presented && (!latest || presented.createdAt >= latest.createdAt) ? presented : latest;
}

export function discoverPreviewTargetInText(text: string, options?: { projectPath?: string | null }): PreviewCandidate | null {
    return discoverPreviewTargetsInText(text, options, 1)[0] ?? null;
}

export function discoverPreviewTargetsInText(text: string, options?: { projectPath?: string | null }, limit = 6): PreviewCandidate[] {
    const targets: PreviewCandidate[] = [];
    const seen = new Set<string>();

    const addTarget = (target: PreviewCandidate) => {
        const key = `${target.kind}:${target.uri}`;
        if (seen.has(key)) return;
        seen.add(key);
        targets.push(target);
    };

    const urlCandidates = collectMatches(text, URL_RE)
        .concat(collectMatches(text, FILE_URL_RE))
        .map((raw) => normalizeTrailingPunctuation(raw))
        .map((uri, index) => ({ uri, index, priority: previewUrlPriority(uri) }))
        .sort((a, b) => b.priority - a.priority || b.index - a.index)
        .map(({ uri }) => uri);

    for (const uri of urlCandidates) {
        if (isLikelyPreviewUrl(uri, text)) {
            const preferredViewport = MOBILE_PREVIEW_WORD_RE.test(text) ? 'mobile' as const : undefined;
            addTarget({
                kind: uri.startsWith('file://') ? 'file' : 'url',
                uri,
                title: titleForUri(uri),
                ...(preferredViewport ? { preferredViewport } : {}),
            });
            if (targets.length >= limit) return targets;
        }
    }

    // Avoid interpreting a suffix of a Markdown link as a second, root-level file.
    const paths = text.replace(URL_RE, ' ').replace(/\[[^\]\n]*\]\(/g, ' ');
    const byEnd = new Map<number, string>();
    for (const pattern of [RELATIVE_PATH_RE, POSIX_PATH_RE, WINDOWS_PATH_RE]) {
        for (const match of paths.matchAll(pattern)) {
            const end = match.index + match[0].length;
            const raw = normalizeTrailingPunctuation(match[0]);
            if (raw.length > (byEnd.get(end)?.length ?? 0)) byEnd.set(end, raw);
        }
    }
    const fileCandidates = Array.from(byEnd.values())
        .sort((a, b) => a.length - b.length);

    for (let i = fileCandidates.length - 1; i >= 0; i--) {
        const uri = normalizeSessionFilePath(fileCandidates[i], options?.projectPath);
        if (isLikelyPreviewFile(uri, text)) {
            addTarget({
                kind: 'file',
                uri,
                title: titleForUri(uri),
            });
            if (targets.length >= limit) return targets;
        }
    }

    return targets;
}

export function createExplicitPreviewTarget(input: {
    uri: string;
    title?: string | null;
    kind?: SessionPreviewTargetKind;
    preferredViewport?: SessionPreviewViewport;
    createdAt?: number;
}): SessionPreviewTarget {
    const uri = normalizeTrailingPunctuation(input.uri.trim());
    const kind = input.kind ?? (uri.startsWith('http://') || uri.startsWith('https://') ? 'url' : 'file');
    return {
        id: `explicit:${kind}:${uri}`,
        kind,
        uri,
        title: input.title?.trim() || titleForUri(uri),
        ...(input.preferredViewport ? { preferredViewport: input.preferredViewport } : {}),
        source: 'explicit',
        createdAt: input.createdAt ?? Date.now(),
    };
}

function previewUrlPriority(rawUri: string): number {
    try {
        const host = new URL(rawUri).hostname.toLowerCase();
        if (host === 'exp.direct' || host.endsWith('.exp.direct')) return 2;
        return isLoopbackPreviewHost(host) ? 0 : 1;
    } catch {
        return 0;
    }
}

export function canEmbedSessionPreviewUrl(uri: string, currentOrigin?: string): boolean {
    try {
        const url = new URL(uri);
        const host = url.hostname.toLowerCase();
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
        if (host === 'here.now' || host.endsWith('.here.now')) return url.origin === currentOrigin;
        if (isLoopbackPreviewHost(host) || host === 'exp.direct' || host.endsWith('.exp.direct')) {
            return true;
        }

        return url.protocol === 'https:' || url.origin === currentOrigin;
    } catch {
        return false;
    }
}

export function isLoopbackPreviewHost(host: string): boolean {
    const normalizedHost = host.toLowerCase();
    return normalizedHost === 'localhost'
        || normalizedHost === '127.0.0.1'
        || normalizedHost === '0.0.0.0'
        || normalizedHost.endsWith('.localhost');
}

function getPreviewSearchText(message: Message): string {
    if (message.kind === 'agent-text') {
        return message.text;
    }
    if (message.kind !== 'tool-call') {
        return '';
    }

    const parts: string[] = [];
    if (message.tool.description) parts.push(message.tool.description);
    collectStructuredPreviewHints(message.tool.input, parts);
    collectText(message.tool.input, parts);
    collectText(message.tool.result, parts);
    for (const child of message.children) {
        parts.push(getPreviewSearchText(child));
    }
    return parts.join('\n');
}

function collectStructuredPreviewHints(value: unknown, parts: string[]) {
    if (!value || typeof value !== 'object') return;
    const input = value as Record<string, unknown>;
    const parsed = input.parsed_cmd;
    if (Array.isArray(parsed)) {
        for (const item of parsed) {
            if (!item || typeof item !== 'object') continue;
            const command = item as Record<string, unknown>;
            if (typeof command.name === 'string') parts.push(command.name);
            if (typeof command.path === 'string') parts.push(command.path);
            if (typeof command.file_path === 'string') parts.push(command.file_path);
        }
    }
    for (const key of ['path', 'file_path', 'filename', 'name', 'output', 'output_path', 'url', 'uri']) {
        const item = input[key];
        if (typeof item === 'string') parts.push(item);
    }
}

function collectText(value: unknown, parts: string[]) {
    if (typeof value === 'string') {
        parts.push(value);
        return;
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
        for (const item of value) collectText(item, parts);
        return;
    }
    for (const item of Object.values(value as Record<string, unknown>)) {
        collectText(item, parts);
    }
}

function isLikelyPreviewUrl(rawUri: string, surroundingText: string): boolean {
    try {
        const uri = new URL(rawUri);
        const hostname = uri.hostname.toLowerCase();
        if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0') return true;
        if (hostname.endsWith('.localhost')) return true;
        if (hostname === 'here.now' || hostname.endsWith('.here.now')) return true;
        if (hostname === 'exp.direct' || hostname.endsWith('.exp.direct')) return true;
        if (hostname.includes('vercel.app') || hostname.includes('netlify.app') || hostname.includes('pages.dev')) return true;
        if (PREVIEW_EXT_RE.test(uri.pathname)) return true;
        return PREVIEW_WORD_RE.test(surroundingText);
    } catch {
        return rawUri.startsWith('file://') && PREVIEW_EXT_RE.test(rawUri);
    }
}

function isLikelyPreviewFile(uri: string, surroundingText: string): boolean {
    if (!PREVIEW_EXT_RE.test(uri)) return false;
    if (!uri.toLowerCase().endsWith('.md')) return true;
    return ARTIFACT_WORD_RE.test(surroundingText);
}

function collectMatches(text: string, regex: RegExp): string[] {
    regex.lastIndex = 0;
    return Array.from(text.matchAll(regex), (match) => match[0]);
}

function normalizeTrailingPunctuation(value: string): string {
    return value.replace(/[.,;:!?]+$/g, '').replace(/^['"`([{]+|['"`)\]}]+$/g, '');
}

function titleForUri(uri: string): string {
    if (isAbsolutePath(uri.replaceAll('\\', '/'))) {
        const parts = uri.split(/[\\/]/).filter(Boolean);
        return parts[parts.length - 1] ?? uri;
    }

    try {
        const url = new URL(uri);
        return url.hostname || uri;
    } catch {
        const parts = uri.split(/[\\/]/).filter(Boolean);
        return parts[parts.length - 1] ?? uri;
    }
}

function normalizeSessionFilePath(path: string, projectPath?: string | null): string {
    let out = path.trim();
    if (!/[\\/]/.test(out) && /\s/.test(out)) {
        const fileName = out.match(/[A-Za-z0-9_.@()[\]-]+\.(?:html?|png|jpe?g|gif|webp|svg|pdf|md|mp4|webm|mov|mkv|m4a|mp3|flac|ogg|wav|aac|glb|gltf|obj|stl|blend|apk)$/i)?.[0];
        if (fileName) out = fileName;
    }
    if (out.startsWith('file:///')) {
        out = decodeURIComponent(out.slice('file:///'.length));
    }

    const normalizedPath = out.replaceAll('\\', '/');
    if (projectPath) {
        const normalizedRoot = projectPath.replaceAll('\\', '/').replace(/\/+$/, '');
        if (normalizedPath.toLowerCase().startsWith(normalizedRoot.toLowerCase() + '/')) {
            return normalizedPath;
        }
        if (!isAbsolutePath(normalizedPath)) {
            const relative = normalizedPath.replace(/^\.?[\\/]/, '');
            return `${normalizedRoot}/${relative}`;
        }
        const fileName = basenameFromPath(normalizedPath);
        return fileName ? `${normalizedRoot}/${fileName}` : normalizedPath;
    }

    return normalizedPath.replace(/^\.?[\\/]/, '');
}

function isAbsolutePath(path: string): boolean {
    return /^[A-Za-z]:\//.test(path) || path.startsWith('/');
}

function basenameFromPath(path: string): string | null {
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? null;
}
