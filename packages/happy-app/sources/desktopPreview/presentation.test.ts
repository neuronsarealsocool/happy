import { expect, it, vi } from 'vitest';
import { useSessionPreviewStore } from '../-session/sessionPreviewStore';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

it('keeps history closed, opens new presentations once and respects collapse', () => {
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
