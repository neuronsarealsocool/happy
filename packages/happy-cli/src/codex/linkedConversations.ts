import { z } from 'zod';
import { CodexAppServerClient } from './codexAppServerClient';

export interface CodexConversation {
    id: string;
    cwd: string;
    name?: string | null;
    preview: string;
    model?: string | null;
    updatedAt: number;
    turns: Array<{
        id: string;
        status: string;
        items: Array<{ type: string; text?: string; content?: Array<{ type: string; text?: string }> }>;
    }>;
}

const thread = z.object({ id: z.string().uuid() });
const request = z.discriminatedUnion('action', [
    z.object({ action: z.literal('list'), archived: z.boolean(), cursor: z.string().max(4096).nullable() }),
    thread.extend({ action: z.literal('read'), before: z.number().int().nonnegative().optional() }),
    thread.extend({ action: z.literal('send'), text: z.string().trim().min(1).max(32000), lastTurn: z.string().nullable() }),
    thread.extend({ action: z.literal('branch'), text: z.string().trim().min(1).max(32000), lastTurn: z.string().nullable() }),
    thread.extend({ action: z.literal('stop') }),
]);

// Only project visible conversation text. Never forward tool results, reasoning or system prompts.
export function transcript(turns: CodexConversation['turns'], before?: number) {
    const rows: { role: 'user' | 'assistant'; text: string }[] = [];
    for (const turn of turns) {
        for (const item of turn.items) {
            if (item.type === 'agentMessage' && item.text) rows.push({ role: 'assistant', text: item.text });
            if (item.type === 'userMessage') {
                const text = item.content?.map(c => c.type === 'text' ? c.text : '[Attachment]').join('\n');
                if (text) rows.push({ role: 'user', text });
            }
        }
    }
    const end = Math.min(before ?? rows.length, rows.length);
    let start = end;
    let size = 0;
    while (start && end - start < 100 && size < 64000) {
        size += rows[--start].text.length;
    }
    return { rows: rows.slice(start, end), start, end };
}

export function linkedConversations(makeClient = () => new CodexAppServerClient()) {
    const running = new Map<string, CodexAppServerClient>();
    const failed = new Map<string, string | null>();
    let reader: CodexAppServerClient | undefined;
    let queue = Promise.resolve();
    let idle: NodeJS.Timeout | undefined;
    const handle = async (raw: unknown) => {
        clearTimeout(idle);
        const req = request.parse(raw);
        if (req.action === 'stop') {
            await running.get(req.id)?.interruptTurn();
            return { ok: true };
        }
        const client = reader ??= makeClient();
        await client.connect();
        if (req.action === 'list') {
            const page = await client.listConversations(req.archived, req.cursor);
            return {
                threads: page.data.map(t => ({
                    id: t.id, title: (t.name || t.preview || 'Codex conversation').slice(0, 140),
                    cwd: t.cwd, updatedAt: t.updatedAt,
                })),
                cursor: page.nextCursor ?? null,
            };
        }
        const current = await client.readConversation(req.id);
        if (current.id !== req.id) throw new Error('Unexpected thread');
        const last = current.turns.at(-1);
        const busy = running.has(req.id) || last?.status === 'inProgress';
        const lastTurn = last?.id ?? null;
        const models = await client.conversationModels();
        const model = (models.find(m => m.model === current.model) ?? models.find(m => m.isDefault))?.model;
        if (req.action === 'read') {
            return { ...transcript(current.turns, req.before), lastTurn, busy, model,
                canStop: running.has(req.id), failed: failed.get(req.id) === lastTurn || last?.status === 'failed' };
        }
        if (busy || req.lastTurn !== lastTurn) return { error: 'Conversation changed or busy. Refresh before sending.' };
        const writer = makeClient();
        let target = req.id;
        try {
            await writer.connect();
            const options = {
                threadId: req.id, cwd: current.cwd, model, approvalPolicy: 'on-request', sandbox: 'workspace-write',
            } as const;
            if (req.action === 'branch') {
                const fork = await writer.forkThread(options);
                if (!fork.threadId || fork.threadId === req.id) throw new Error('Unexpected branch');
                target = fork.threadId;
            } else {
                const resumed = await writer.resumeThread(options);
                if (resumed.threadId !== req.id) throw new Error('Unexpected resume');
            }
            const latest = (await client.readConversation(req.id)).turns.at(-1);
            if ((latest?.id ?? null) !== lastTurn || latest?.status === 'inProgress') throw new Error('Thread changed');
        } catch (error) {
            await writer.disconnect();
            if (req.action === 'send' && error instanceof Error && /already has an active writer/i.test(error.message)) {
                return { error: 'Another Codex window owns this chat. Close Codex Desktop on the PC, then retry.', code: 'writer_busy' };
            }
            return { error: req.action === 'branch' ? 'Could not start the branch. Check the conversation list before retrying.' : 'Codex could not resume this chat. Refresh and try again.' };
        }
        failed.delete(target);
        running.set(target, writer);
        // A successful resume isn't a successful send. Wait for turn/start, but not the full response.
        return new Promise<{ ok: true; threadId: string } | { error: string }>(resolve => {
            void writer.sendTurnAndWait(req.text, { model, waitForIdle: true }, () => resolve({ ok: true, threadId: target }))
                .then(({ aborted }) => {
                    if (aborted) failed.set(target, lastTurn);
                }).catch(() => {
                    failed.set(target, lastTurn);
                    resolve({ error: 'Codex did not confirm the send. Refresh before retrying.' });
                }).finally(() => {
                    running.delete(target);
                    return writer.disconnect();
                }).catch(() => {});
        });
    };
    // Serialize checks so two devices cannot start the same turn together.
    return (raw: unknown) => {
        const result = queue.then(() => handle(raw)).catch(async () => {
            await reader?.disconnect().catch(() => {});
            reader = undefined;
            return { error: 'Codex could not open this conversation. Check the PC and refresh.' };
        });
        queue = result.then(() => {
            idle = setTimeout(() => {
                void reader?.disconnect().catch(() => {});
                reader = undefined;
            }, 60000);
            idle.unref();
        });
        return result;
    };
}
