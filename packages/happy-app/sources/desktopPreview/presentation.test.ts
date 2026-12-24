import { expect, it, vi } from 'vitest';
import { useSessionPreviewStore } from '../-session/sessionPreviewStore';
import { conversationArtifact } from '../utils/sessionPreviewTargets';
import type { Message } from '../sync/typesMessage';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

it('reopens the same file on entry, but respects collapse during a visit', () => {
    const state = useSessionPreviewStore.getState;
    const file = { id: 'a', kind: 'file', uri: 'red.glb', title: 'red.glb', source: 'detected', createdAt: 1 } as const;
    state().registerDetectedPreview('red', file, 'enter');
    state().collapsePane('red');
    state().registerDetectedPreview('red', file, true);
    expect(state().sessions.red.isOpen).toBe(false);
    state().registerDetectedPreview('red', file, 'enter');
    expect(state().sessions.red.isOpen).toBe(true);
});

it('chooses the primary of the newest presentation unless a later turn delivers another artifact', () => {
    const present = (createdAt: number, file: string) => ({
        kind: 'tool-call', id: String(createdAt), createdAt, children: [],
        tool: { name: 'present_files', state: 'completed', input: { filepaths: [file, 'Front.png'] } },
    } as Message);
    const history = [present(3, 'Rosso.glb'), present(1, 'old.glb'),
        { kind: 'agent-text', id: 'summary', createdAt: 4, text: 'Also rendered Front.png' }] as Message[];
    expect(conversationArtifact(history)?.uri).toBe('Rosso.glb');
    history.push({ kind: 'user-text', id: 'next', createdAt: 5, text: 'Export a PDF' } as Message,
        { kind: 'agent-text', id: 'done', createdAt: 6, text: 'Created report.pdf' } as Message);
    expect(conversationArtifact(history.reverse())?.uri).toBe('report.pdf');
});

it('ignores thinking, tool inputs and conversations without an artifact', () => {
    expect(conversationArtifact([])).toBeNull();
    expect(conversationArtifact([{ kind: 'agent-text', isThinking: true, text: 'try test.png', createdAt: 1 },
        { kind: 'tool-call', tool: { name: 'read', input: { path: 'sample.pdf' } } }] as Message[])).toBeNull();
});

it('keeps passive detection closed, opens new presentations once and respects collapse', () => {
    const state = useSessionPreviewStore.getState;
    const target = { kind: 'file', title: 'car.glb', uri: 'car.glb', source: 'detected',
        createdAt: 1, id: 'original' } as const;
    state().registerDetectedPreview('test', target);
    expect(state().sessions.test.isOpen).toBe(false);
    const next = { ...target, id: 'new', createdAt: 2 };
    state().registerDetectedPreview('test', next, true);
    expect(state().sessions.test.isOpen).toBe(true);
    state().collapsePane('test');
    state().registerDetectedPreview('test', next, true);
    expect(state().sessions.test.isOpen).toBe(false);
    state().registerDetectedPreview('test', { ...next, id: 'revised', createdAt: 3 }, true);
    expect(state().sessions.test.isOpen).toBe(true);
});
