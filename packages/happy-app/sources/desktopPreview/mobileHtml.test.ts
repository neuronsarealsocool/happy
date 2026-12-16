import { describe, expect, it, vi } from 'vitest';
import { mobileAsset, mobileHtml } from './mobileHtml';
import { mimeForPath, sessionReadablePathCandidates } from './sessionFiles';

describe('Messenger Android previews', () => {
    it.each(['../outside.js', '%2E%2E/file.js', '.env', '//remote/path.png', 'https://other.test/asset.png',
        'file:///outside.css', 'data:foo.svg', 'a%2fb.png', 'a\\b.png', 'C:/outside.js', 'config.ts'])(
        'does not load %s', path => expect(mobileAsset(path, '')).toBeUndefined());

    it('inlines only session web assets and resolves CSS relative to its own folder', async () => {
        const files: Record<string, string> = {
            'demo/styles/site.css': 'body{background:url("../media/badge.svg")}',
            'demo/media/badge.svg': '<svg/>',
            'demo/scripts/app.js': 'window.started = true',
        };
        const read = vi.fn(async (path: string) => btoa(files[path]));
        const html = await mobileHtml('demo/index.html', [
            '<link rel="stylesheet" href="/styles/site.css">',
            '<script src="./scripts/app.js?v=2"></script>',
            '<img src="media/badge.svg"><img src="../other.png"><img src="https://example.org/a.jpg">',
        ].join(''), read);
        expect(html).toContain("default-src 'none'");
        expect(html).toContain('data:text/javascript;base64,' + btoa(files['demo/scripts/app.js']));
        const css = atob(html.match(/data:text\/css;base64,([^"]+)/)![1]);
        expect(css).toContain('data:image/svg+xml;base64,' + btoa('<svg/>'));
        expect(read.mock.calls.map(([path]) => path)).toEqual(Object.keys(files));
    });

    it('limits the number of subresource reads', async () => {
        const read = vi.fn(async () => btoa('x'));
        await mobileHtml('index.html', Array.from({ length: 40 }, (_, i) => '<img src="' + i + '.png">').join(''), read);
        expect(read).toHaveBeenCalledTimes(32);
    });

    it('keeps nested files distinct from namesakes at the project root', () => {
        expect(sessionReadablePathCandidates('docs/report.md', 'C:/App')).toEqual([
            'docs/report.md', 'C:/App/docs/report.md',
        ]);
        expect(sessionReadablePathCandidates('C:/App/docs/report.pdf', 'C:/App')).toEqual([
            'docs/report.pdf', 'C:/App/docs/report.pdf',
        ]);
    });

    it('uses the workspace-relative HTML path and never substitutes another index.html', () => {
        expect(sessionReadablePathCandidates('C:/App/site/index.html', 'c:\\app')).toEqual([
            'site/index.html', 'C:/App/site/index.html',
        ]);
        expect(mimeForPath('Report.PDF')).toBe('application/pdf');
        expect(mimeForPath('report.md')).toBe('text/markdown');
    });
});
