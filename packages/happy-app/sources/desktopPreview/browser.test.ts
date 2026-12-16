import { describe, expect, it } from 'vitest';
import { browserAddress, navigate, projectRelativePath } from './browser';
import { previewAsset } from './assets';

describe('Desktop browser preview', () => {
    it('keeps forward history on reload and drops it on new navigation', () => {
        const current = { entries: ['one', 'two'], index: 0 };
        expect(navigate(current, 'one')).toBe(current);
        expect(navigate(current, 'three')).toEqual({ entries: ['one', 'three'], index: 1 });
    });
    it('normalizes development addresses and refuses non-web schemes', () => {
        expect(browserAddress('localhost:5000')).toBe('http://localhost:5000/');
        expect(browserAddress('example.org/test')).toBe('https://example.org/test');
        expect(browserAddress('javascript:alert(1)')).toBeNull();
        expect(browserAddress('file:///data')).toBeNull();
        expect(browserAddress('https://user:pass@example.org')).toBeNull();
    });
    it('retains nested workspace paths and uses platform case rules', () => {
        expect(projectRelativePath('C:\\App\\site\\index.html', 'c:/app')).toBe('site/index.html');
        expect(projectRelativePath('/App/index.html', '/app')).toBeNull();
        expect(projectRelativePath('/app2/index.html', '/app')).toBeNull();
    });
    it('maps a folder to its index and serves relative web assets', () => {
        expect(previewAsset('/nested/')).toMatchObject({ path: 'nested/index.html' });
        expect(previewAsset('/images/a%20b.png')).toEqual({ path: 'images/a b.png', type: 'image/png' });
    });
    it.each(['/../key.js', '/.env', '/.git/config.json', '/secrets.ts', '/%2e%2e/out.js',
        '/..%2foutside.js', '/a%5cb.js', '/foo:bar.js', '/file.constructor', '/%00a.svg', '/bad%zz.js'])(
        'does not read %s', path => expect(previewAsset(path)).toBeUndefined());
});
