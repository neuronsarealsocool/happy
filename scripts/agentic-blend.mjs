import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const trusted = join(homedir(), '.happy', 'trusted-scenes');
const script = fileURLToPath(new URL('./agentic-blend.py', import.meta.url));
const exe = process.env.AGENTIC_BLENDER || 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe';
let active;
const receipts = join(trusted, 'agent-saves');

export function sceneEnvironment(env, cwd) {
    if (!cwd || !isAbsolute(cwd)) return;
    const startup = fileURLToPath(new URL('./agentic-blender/', import.meta.url));
    env.BLENDER_SYSTEM_SCRIPTS = [env.BLENDER_SYSTEM_SCRIPTS, startup].filter(Boolean).join(delimiter);
    env.AGENTIC_BLEND_ROOT = cwd;
    env.AGENTIC_BLEND_RECEIPTS = receipts;
}

async function identity(path) {
    const source = await realpath(path);
    if (!/\.blend$/i.test(source) || (await stat(source)).size > 256 * 1024 ** 2)
        throw Error('Expected a Blender scene up to 256 MiB.');
    const bytes = await readFile(source);
    const hash = createHash('sha256').update(source).update(bytes).digest('hex');
    return { source, hash, digest: createHash('sha256').update(bytes).digest('hex') };
}

export async function agentSaved({ source, digest }, project) {
    if (!project) return false;
    const root = await realpath(project);
    const child = relative(root, source);
    if (!child || isAbsolute(child) || child.startsWith('..') || (await stat(source)).nlink !== 1) return false;
    const name = createHash('sha256').update([root.toLowerCase(), source.toLowerCase(), digest].join('\n')).digest('hex');
    return stat(join(receipts, name)).then(s => s.isFile(), () => false);
}

if (import.meta.main && process.argv[2] === 'trust') {
    const { source, hash } = await identity(process.argv[3]);
    await mkdir(trusted, { recursive: true });
    await writeFile(join(trusted, hash), source);
    console.log('Approved this revision:', source);
}

// Called only after the native project reader has resolved a regular file within the session.
export async function blendPreview(path, project) {
    const revision = await identity(path);
    const { source, hash } = revision;
    if (await readFile(join(trusted, hash), 'utf8').catch(() => '') !== source &&
        !await agentSaved(revision, project))
        throw Error('Approve this scene revision on your PC first.');
    if (active?.hash === hash) return active.job;
    if (active && !active.done) throw Error('Blender is busy.');
    const job = render(source, hash);
    const entry = active = { hash, job, done: false };
    try {
        const result = await job;
        entry.done = true;
        setTimeout(() => { if (entry === active) active = undefined; }, 300000).unref();
        return result;
    } catch {
        active = undefined;
        throw Error('Blender could not generate the scene preview.');
    }
}

async function render(source, hash) {
    const dir = await mkdtemp(join(tmpdir(), 'agentic-scene-'));
    try {
        await promisify(execFile)(exe, ['--background', '--factory-startup', '--disable-autoexec', source,
            '--python-exit-code', '1', '--python', script, '--', dir],
            { windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 ** 2 });
        const file = join(dir, 'preview.glb');
        if ((await identity(source)).hash !== hash || (await stat(file)).size > 50 * 1024 ** 2)
            throw Error('Scene changed or export too large.');
        const bytes = await readFile(file);
        return { content: bytes.toString('base64'), hash: createHash('sha256').update(bytes).digest('hex') };
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}
