import { describe, expect, it, vi } from 'vitest';
import { cloudArgs, cloudFailure, cloudStream } from './cloud';
import { appendDaemonSpawnModeArgs } from '../daemon/spawnModeArgs';

const threadId = '019ccca5-726b-7c61-b914-16de27dfab6e';

describe('Codex Cloud', () => {
    it('uses separate arguments, reads stdin and only selects the environment on creation', () => {
        const args: string[] = [];
        appendDaemonSpawnModeArgs(args, { directory: '/repo', codexCloud: { environment: 'env_1' } }, 'codex');
        expect(args).toEqual(['--cloud', '--env', 'env_1']);
        const turn = { environment: 'env_1', images: ['a b.png'], model: 'test' };
        expect(cloudArgs(turn)).toEqual(['exec', '--cloud', '--json', '--skip-git-repo-check', '--env', 'env_1', '--model', 'test', '--image', 'a b.png', '-']);
        expect(cloudArgs({ ...turn, threadId })).toEqual(['exec', '--cloud', '--json', '--skip-git-repo-check', '--image', 'a b.png', 'resume', threadId, '-']);
        expect(() => cloudArgs({ ...turn, threadId: '--last' })).toThrow();
    });

    it('uses the selected project for Cloud sessions with no environment ID', () => {
        const args: string[] = [];
        appendDaemonSpawnModeArgs(args, { directory: '/repo', codexCloud: {} }, 'codex');
        expect(args).toEqual(['--cloud']);
        for (const environment of [undefined, '', 'project']) {
            expect(cloudArgs({ images: [], environment })).toEqual(['exec', '--cloud', '--json', '-']);
        }
        expect(cloudArgs({ images: [], threadId })).toEqual(['exec', '--cloud', '--json', 'resume', threadId, '-']);
    });

    it('still supports an explicit repository-free environment', () => {
        expect(cloudArgs({ images: [], environment: 'asenvcfg_base' })).toEqual(['exec', '--cloud', '--json', '--skip-git-repo-check', '--env', 'asenvcfg_base', '-']);
        expect(cloudFailure('permission denied')).toContain('asenvcfg_base');
    });

    it('streams distinct replies once and saves the thread before completion', () => {
        const onThread = vi.fn(), onMessage = vi.fn();
        const stream = cloudStream({ onThread, onMessage });
        stream.line(JSON.stringify({ type: 'thread.started', thread_id: threadId }));
        expect(onThread).toHaveBeenCalledWith(threadId);
        for (const id of ['1', '2', '2']) {
            stream.line(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', id, text: 'answer ' + id } }));
        }
        expect(onMessage.mock.calls).toEqual([['answer 1', '1'], ['answer 2', '2']]);
        stream.line('{"type":"turn.completed"}');
        stream.finish(0, '');
    });

    it('fails closed on an incomplete or denied turn without echoing diagnostics', () => {
        const stream = cloudStream({ threadId, onThread: vi.fn(), onMessage: vi.fn() });
        stream.line('{"type":"turn.completed"}');
        expect(() => stream.finish(0, '')).toThrow(/final reply/);
        expect(() => stream.finish(1, 'RpcStatus { code: 7, .. }')).toThrow(/Access denied/);
        expect(cloudFailure('approval required: secret')).not.toContain('secret');
    });
});
