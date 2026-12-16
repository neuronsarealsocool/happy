import { describe, expect, it } from 'vitest';
import { parseMarkdown } from './parseMarkdown';

const item = (spans: { styles: string[]; text: string; url: string | null }[]) => ({
    depth: 0,
    spans,
});

describe('parseMarkdown', () => {
    it('parses unordered lists across common markdown bullet markers and preserves clickable links', () => {
        const blocks = parseMarkdown([
            '* first item',
            '+ second item with [docs](https://example.com/docs)',
            '- third item with https://example.com/raw.',
        ].join('\n'));

        expect(blocks).toHaveLength(1);
        expect(blocks[0]?.type).toBe('list');

        if (blocks[0]?.type !== 'list') {
            throw new Error('Expected markdown list block');
        }

        expect(blocks[0].items).toHaveLength(3);
        expect(blocks[0].items[1]).toEqual(item([
            { styles: [], text: 'second item with ', url: null },
            { styles: [], text: 'docs', url: 'https://example.com/docs' },
        ]));
        expect(blocks[0].items[2]).toEqual(item([
            { styles: [], text: 'third item with ', url: null },
            { styles: [], text: 'https://example.com/raw', url: 'https://example.com/raw' },
            { styles: [], text: '.', url: null },
        ]));
    });

    it('parses standalone markdown image blocks', () => {
        const blocks = parseMarkdown('![Markdown renderable image](data:image/png;base64,abc123)');

        expect(blocks).toEqual([
            {
                type: 'image',
                alt: 'Markdown renderable image',
                url: 'data:image/png;base64,abc123',
            },
        ]);
    });

    it('auto-linkifies bare URLs in text blocks', () => {
        const blocks = parseMarkdown('Visit https://example.com/docs for more.');

        expect(blocks).toHaveLength(1);
        expect(blocks[0]?.type).toBe('text');

        if (blocks[0]?.type !== 'text') {
            throw new Error('Expected markdown text block');
        }

        expect(blocks[0].content).toEqual([
            { styles: [], text: 'Visit ', url: null },
            { styles: [], text: 'https://example.com/docs', url: 'https://example.com/docs' },
            { styles: [], text: ' for more.', url: null },
        ]);
    });

    it('marks direct Markdown links as explicit artifacts', () => {
        const [block] = parseMarkdown('[Notes](docs/notes.md)');
        if (block.type !== 'text') throw new Error('Expected a text block');
        expect(block.content[0].url).toBe('artifact://docs%2Fnotes.md');
    });

    it('makes labeled session artifact links open the preview without rewriting HTTPS links', () => {
        const [block] = parseMarkdown('[Demo](site/index.html) [PDF](https://example.com/file.pdf)');
        if (block.type !== 'text') throw new Error('Expected a text block');
        expect(block.content.map(span => span.url)).toEqual([
            'artifact://site%2Findex.html', null, 'https://example.com/file.pdf',
        ]);
    });

    it('auto-linkifies previewable artifact paths in text blocks', () => {
        const blocks = parseMarkdown('Created reports/demo.pdf and image.png.');

        expect(blocks).toHaveLength(1);
        expect(blocks[0]?.type).toBe('text');

        if (blocks[0]?.type !== 'text') {
            throw new Error('Expected markdown text block');
        }

        expect(blocks[0].content).toEqual([
            { styles: [], text: 'Created ', url: null },
            { styles: [], text: 'reports/demo.pdf', url: `artifact://${encodeURIComponent('reports/demo.pdf')}` },
            { styles: [], text: ' and ', url: null },
            { styles: [], text: 'image.png', url: `artifact://${encodeURIComponent('image.png')}` },
            { styles: [], text: '.', url: null },
        ]);
    });

    it('auto-linkifies previewable artifact paths in inline code', () => {
        const blocks = parseMarkdown('Created `reports/demo.pdf`.');

        expect(blocks).toHaveLength(1);
        expect(blocks[0]?.type).toBe('text');

        if (blocks[0]?.type !== 'text') {
            throw new Error('Expected markdown text block');
        }

        expect(blocks[0].content).toEqual([
            { styles: [], text: 'Created ', url: null },
            { styles: ['code'], text: 'reports/demo.pdf', url: `artifact://${encodeURIComponent('reports/demo.pdf')}` },
            { styles: [], text: '.', url: null },
        ]);
    });
});
