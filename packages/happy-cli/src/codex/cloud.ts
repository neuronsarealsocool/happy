import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { sanitizeSessionEnvironment } from '../daemon/sessionEnvironment';
import { projectPath } from '../projectPath';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Without --env, Codex infers a GitHub checkout from the relay's working
// directory. Only request that checkout when the user chooses "project".
export const defaultCloudEnvironment = 'asenvcfg_base';

type CloudTurn = {
    prompt: string;
    threadId?: string;
    environment?: string;
    model?: string;
    images: string[];
    signal: AbortSignal;
    onThread: (id: string) => void;
    onMessage: (text: string, id?: string) => void;
};

export function cloudArgs(turn: Pick<CloudTurn, 'threadId' | 'environment' | 'model' | 'images'>) {
    const args = ['exec', '--cloud', '--json'];
    const environment = turn.environment || defaultCloudEnvironment;
    // For an explicit remote environment the relay folder need not be a Git repo.
    if (environment !== 'project') args.push('--skip-git-repo-check');
    if (turn.threadId) {
        if (!uuid.test(turn.threadId)) throw new Error('Invalid Codex Cloud thread ID');
    } else {
        if (environment !== 'project') args.push('--env', environment);
        if (turn.model && turn.model !== 'default') args.push('--model', turn.model);
    }
    for (const image of turn.images) args.push('--image', image);
    if (turn.threadId) args.push('resume', turn.threadId);
    return [...args, '-'];
}

// Don't relay raw CLI diagnostics, which can contain local paths and credentials.
export function cloudFailure(detail: string) {
    if (/approval|requires input|user input/i.test(detail)) return 'Open Codex Cloud to answer the request for approval or input.';
    if (/code: 7\b|forbidden|permission denied|403/i.test(detail)) return 'Access denied. Check the environment and GitHub connection in Codex. For a chat without a repository, start a new Cloud session with the environment ID blank. Check for an existing task before retrying.';
    if (/login|log in|sign in|unauthenticated|401/i.test(detail)) return 'Sign in with ChatGPT using codex login on the selected computer.';
    if (/environment|repository|github/i.test(detail)) return 'Check the saved Cloud environment ID or select a project connected to GitHub.';
    if (/4 MiB/i.test(detail)) return 'Cloud images must total at most 4 MiB.';
    return 'No confirmed final reply. Check the task in Codex Cloud before retrying.';
}

export function cloudStream(turn: Pick<CloudTurn, 'threadId' | 'onThread' | 'onMessage'>) {
    const seen = new Set<string>();
    let thread = turn.threadId;
    let failed = '';
    let completed = false;
    let replied = false;
    return {
        line(line: string) {
            let event;
            try { event = JSON.parse(line); } catch { return; }
            if (event?.type === 'thread.started') {
                if (typeof event.thread_id !== 'string' || !uuid.test(event.thread_id) || (thread && thread !== event.thread_id)) {
                    failed = 'invalid thread';
                } else if (!thread) {
                    thread = event.thread_id;
                    turn.onThread(thread!);
                }
            } else if (event?.type === 'item.completed' && event.item?.type === 'agent_message' && thread && !failed) {
                const { id, text, phase } = event.item;
                if (typeof text !== 'string' || !text.trim() || (id && seen.has(id))) return;
                if (id) seen.add(id);
                turn.onMessage(text, id);
                if (phase !== 'commentary') replied = true;
            } else if (event?.type === 'turn.completed') {
                completed = true;
            } else if (event?.type === 'turn.failed') {
                failed = event.error?.message || 'turn failed';
            }
        },
        finish(code: number | null, stderr: string) {
            if (failed || code !== 0 || !completed || !replied) throw new Error(cloudFailure(failed + ' ' + stderr));
        },
    };
}

export async function runCloudTurn(turn: CloudTurn) {
    const args = cloudArgs(turn);
    const resolve = createRequire(join(projectPath(), 'package.json')).resolve;
    const launcher = resolve('@openai/codex/bin/codex.js');
    // Spawn the native Windows process directly so abort doesn't leave an orphan.
    const windows = process.platform === 'win32';
    const executable = windows
        ? join(dirname(createRequire(launcher).resolve('@openai/codex-win32-' + process.arch + '/package.json')),
            'vendor', (process.arch === 'arm64' ? 'aarch64' : 'x86_64') + '-pc-windows-msvc', 'bin', 'codex.exe')
        : process.execPath;
    turn.signal.throwIfAborted();
    const child = spawn(executable, windows ? args : [launcher, ...args], {
        windowsHide: true, env: sanitizeSessionEnvironment(process.env), stdio: 'pipe',
    });
    const stream = cloudStream(turn);
    let diagnostics = '';
    const stop = () => { child.kill(); };
    turn.signal.addEventListener('abort', stop, { once: true });
    try {
        const exit = new Promise<number | null>((resolve, reject) => {
            child.once('error', () => reject(new Error('Codex Cloud CLI failed to start. Reinstall the Agentic Messenger CLI.')));
            child.once('close', resolve);
        });
        child.stderr.setEncoding('utf8').on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-8192); });
        createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', stream.line);
        child.stdin.on('error', stop);
        child.stdin.end(turn.prompt);
        const code = await exit;
        turn.signal.throwIfAborted();
        stream.finish(code, diagnostics);
    } finally {
        turn.signal.removeEventListener('abort', stop);
    }
}
