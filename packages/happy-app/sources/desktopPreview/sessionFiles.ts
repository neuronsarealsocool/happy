import { projectRelativePath } from './browser';
import { previewAsset } from './assets';

function sessionReadablePath(uri: string): string {
    if (!uri.startsWith('file://')) {
        return uri;
    }

    const decoded = decodeURIComponent(uri.slice('file://'.length));
    return decoded.replace(/^\/([A-Za-z]:\/)/, '$1');
}

export function fileLocation(uri: string, projectPath?: string | null) {
    let file: string;
    try { file = sessionReadablePath(uri).replaceAll('\\', '/'); } catch { return null; }
    if (!/^(?:[a-z]:\/|\/)/i.test(file)) {
        if (!projectPath || file.startsWith('~/')) return null;
        file = projectPath.replaceAll('\\', '/').replace(/\/+$/, '') + '/' + file.replace(/^\.\//, '');
    }
    if (file.split('/').includes('..') || /[\x00-\x1f]/.test(file)) return null;
    const windows = /^[a-z]:\//i.test(file);
    const path = windows ? file.replaceAll('/', '\\') : file;
    return { path, windows, folder: path.slice(0, file.lastIndexOf('/') + 1) };
}

export function sessionReadablePathCandidates(uri: string, projectPath?: string | null): string[] {
    const primary = sessionReadablePath(uri);
    const relative = projectRelativePath(primary, projectPath);
    const candidates = relative ? [relative, primary] : [primary];
    // Never substitute a different root file for a missing nested artifact.
    if (!relative && projectPath && !/^(?:[A-Za-z]:|[\\/])/.test(primary)) {
        const normalizedRoot = projectPath.replaceAll('\\', '/').replace(/\/+$/, '');
        candidates.push(`${normalizedRoot}/${primary.replaceAll('\\', '/')}`);
    }

    return Array.from(new Set(candidates));
}

export function friendlyReadError(error: string | undefined, title: string): string {
    if (!error) {
        return 'Could not read this artifact from the session.';
    }

    if (/ENOENT|no such file or directory|File does not exist/i.test(error)) {
        return `I could not find ${title} in this session folder. The agent may need to save or recreate it first.`;
    }

    if (/Access denied|outside the working directory/i.test(error)) {
        return 'This artifact is outside the session folder, so Agentic Messenger cannot preview it here.';
    }

    if (/exceeds the size limit/i.test(error)) {
        return 'This reader cannot open the file. The latest native PC launcher supports files up to 5 GiB.';
    }
    return error;
}

export function mimeForPath(path: string): string {
    const lower = path.toLowerCase();
    if (lower.endsWith('.pdf')) return 'application/pdf';
    if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
    if (lower.endsWith('.md')) return 'text/markdown';
    if (/\.(txt|csv|log|json|xml|yaml|yml|ts|tsx|js|jsx|py|css|sql|ini|toml)$/.test(lower)) return 'text/plain';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.svg')) return 'image/svg+xml';
    if (lower.endsWith('.apk')) return 'application/vnd.android.package-archive';
    if (lower.endsWith('.glb')) return 'model/gltf-binary';
    if (lower.endsWith('.gltf')) return 'model/gltf+json';
    if (lower.endsWith('.obj')) return 'model/obj';
    if (lower.endsWith('.stl')) return 'model/stl';
    const media = previewAsset(lower.split(/[\\/]/).pop()!)?.type;
    return media && /^(audio|video|image)\//.test(media) ? media : 'application/octet-stream';
}
