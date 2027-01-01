import { expect, it, vi } from 'vitest';
import { linkedConversations, transcript } from './linkedConversations';
import type { CodexAppServerClient } from './codexAppServerClient';

const id = '01a2d098-1ad9-75a3-88f5-456f8ae520aa';
it('returns only visible text, keeping history pages contiguous', () => {
    const turns = Array.from({ length: 51 }, (_, n) => ({ id: String(n), status: 'completed', items: [
        { type: 'userMessage', content: [{ type: 'text', text: String(n) }] },
        { type: 'reasoning', text: 'private' },
        { type: 'commandExecution', text: 'private' },
        { type: 'agentMessage', text: 'reply' },
    ] }));
    const latest = transcript(turns);
    expect(latest.start).toBe(2);
    expect(transcript(turns, latest.start).rows).toEqual([{ role: 'user', text: '0' }, { role: 'assistant', text: 'reply' }]);
    expect(JSON.stringify(latest)).not.toContain('private');
});

it('cannot replay history, send from a stale device or race two submissions', async () => {
    const writer = {
        connect: async () => {}, readConversation: async () => ({ id, turns: [{ id: 'latest', items: [] }] }),
        conversationModels: async () => [{ model: 'default', isDefault: true }],
        resumeThread: async () => ({ threadId: id }),
        sendTurnAndWait: vi.fn(() => new Promise(() => {})),
    };
    const call = linkedConversations(() => writer as unknown as CodexAppServerClient);
    const send = { action: 'send', text: 'hello', id, lastTurn: 'latest' };
    await call({ action: 'read', id });
    expect(await call({ ...send, lastTurn: 'old' })).toHaveProperty('error');
    expect(writer.sendTurnAndWait).not.toHaveBeenCalled();
    const result = await Promise.all([call(send), call(send)]);
    expect(result[0]).toHaveProperty('ok');
    expect(result[1]).toHaveProperty('error');
    expect(writer.sendTurnAndWait).toHaveBeenCalledTimes(1);
});
