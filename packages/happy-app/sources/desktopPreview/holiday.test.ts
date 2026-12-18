import { describe, expect, it } from 'vitest';
import { gesture, emulatorCommand } from './emulator';
import { mimeForPath } from './sessionFiles';
import { discoverPreviewTargetInText, discoverSessionPreviewTarget, presentedFiles } from '../utils/sessionPreviewTargets';
import type { Message } from '../sync/typesMessage';
import { parseMarkdownSpans } from '../components/markdown/parseMarkdownSpans';
import { mobileHtml } from './mobileHtml';

describe('remote preview', () => {
    it('accepts all presented file types without guessing prose or traversing folders', () => {
        const paths = ['report 1.pdf', 'random.bin', 'backup.zip', 'LICENSE', 'custom.abc', 'logs.txt'];
        const messages = [{ kind: 'tool-call', id: 'files', createdAt: 1, children: [],
            tool: { name: 'present_files', state: 'completed', completedAt: 2,
                input: { filepaths: [...paths, '../private', 'https://other.test', 'data:test'] } } }] as Message[];
        expect(presentedFiles(messages).map(file => file.uri)).toEqual(paths);
        expect(mimeForPath('backup.zip')).toBe('application/octet-stream');
        expect(mimeForPath('logs.txt')).toBe('text/plain');
    });
    it('keeps the real presentation path even when the tool result names just the file', () => {
        const path = '.context/giallo/Giallo.glb';
        const messages = [{ kind: 'tool-call', id: 'p', createdAt: 1, children: [],
            tool: { name: 'present_files', state: 'completed', completedAt: 2,
                input: { filepaths: [path] }, result: 'Presented Giallo.glb' } },
            { kind: 'agent-text', text: 'The GLB file is ready.', createdAt: 3 }] as Message[];
        expect(discoverSessionPreviewTarget(messages)?.uri).toBe(path);
        expect(presentedFiles(messages, 'D:/work')[0].uri).toBe('D:/work/' + path);
        if (messages[0].kind === 'tool-call') messages[0].tool.state = 'error';
        expect(presentedFiles(messages)).toEqual([]);
    });
    it.each([
        ['mp4', 'video/mp4'], ['webm', 'video/webm'], ['wav', 'audio/wav'], ['mp3', 'audio/mpeg'],
        ['glb', 'model/gltf-binary'], ['gltf', 'model/gltf+json'], ['obj', 'model/obj'],
        ['stl', 'model/stl'], ['apk', 'application/vnd.android.package-archive'],
    ])('opens %s files from chat', (ext, type) => {
        const uri = 'output/demo.' + ext;
        const link = '[Demo](' + uri + ')';
        expect(discoverPreviewTargetInText(link)?.uri).toBe(uri);
        expect(parseMarkdownSpans(link, false)[0].url).toBe('artifact://' + encodeURIComponent(uri));
        expect(mimeForPath(uri)).toBe(type);
    });
    it('only sends bounded emulator gestures to a single virtual device', () => {
        expect(gesture([0, 0], [0, 0])).toBe('tap 0 0');
        expect(gesture([0.9, 0.9], [-1, 2])).toBe('swipe 900 900 0 1000');
        expect(() => emulatorCommand('tap 1 2; echo test')).toThrow();
        expect(() => emulatorCommand('tap 1001 1001')).toThrow();
        const script = atob(emulatorCommand('home').split(' ').pop()!).replaceAll('\0', '');
        expect(script).toContain('^emulator-');
        expect(script).toContain('$devices.Count -ne 1');
    });
    it('inlines a linked audio clip', async () => {
        expect(await mobileHtml('demo.html', '<audio src="sound.mp3">', async () => 'QQ=='))
            .toContain('data:audio/mpeg;base64,QQ==');
    });
});
