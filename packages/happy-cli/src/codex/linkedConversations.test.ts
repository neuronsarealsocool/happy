import { expect, it, vi } from 'vitest';
import { linkedConversations, transcript } from './linkedConversations';
import { CodexAppServerClient } from './codexAppServerClient';

it('keeps the linked writer alive between the final message and turn completion', async () => {
    const client = new CodexAppServerClient();
    const notify = (method: string, params: unknown) => (client as any).handleNotification(method, params);
    vi.spyOn(client, 'sendTurn').mockImplementation(async () => {
        notify('turn/started', { turn: { id: 't1' } });
        notify('item/completed', { turnId: 't1', item: { type: 'agentMessage', phase: 'final_answer', text: 'done' } });
    });
    const complete = vi.fn();
    const turn = client.sendTurnAndWait('test', { waitForIdle: true }).then(complete);
    await new Promise(resolve => setImmediate(resolve));
    expect(complete).not.toHaveBeenCalled();
    notify('turn/completed', { turn: { id: 't1', status: 'completed' } });
    await turn;
    expect(complete).toHaveBeenCalledWith({ aborted: false });
});

const id = '01a2d098-1ad9-75a3-88f5-456f8ae520aa';
it('only forks explicitly and waits for turn acceptance before acknowledging a send', async () => {
    const writer = {
        connect: async () => {}, disconnect: async () => {},
        readConversation: async () => ({ id, turns: [] }),
        conversationModels: async () => [],
        resumeThread: async () => { throw new Error('thread already has an active writer'); },
        forkThread: vi.fn(async () => ({ threadId: 'new' })),
        sendTurnAndWait: vi.fn(async (_text, _opts, accept) => { accept(); return { aborted: false }; }),
    };
    const call = linkedConversations(() => writer as unknown as CodexAppServerClient);
    const payload = { id, lastTurn: null, text: 'draft' };
    expect(await call({ ...payload, action: 'send' })).toHaveProperty('code', 'writer_busy');
    expect(writer.forkThread).not.toHaveBeenCalled();
    expect(writer.sendTurnAndWait).not.toHaveBeenCalled();
    expect(await call({ ...payload, action: 'branch' })).toEqual({ ok: true, threadId: 'new' });
    writer.sendTurnAndWait.mockRejectedValueOnce(new Error('rejected'));
    expect(await call({ ...payload, action: 'branch' })).toHaveProperty('error');
});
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
        sendTurnAndWait: vi.fn((_text, _options, accepted) => {
            accepted();
            return new Promise(() => {});
        }),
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
