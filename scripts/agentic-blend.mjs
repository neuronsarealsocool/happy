import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const trusted = join(homedir(), '.happy', 'trusted-scenes');
const script = fileURLToPath(new URL('./agentic-blend.py', import.meta.url));
const exe = process.env.AGENTIC_BLENDER || 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe';
let active;

async function identity(path) {
    const source = await realpath(path);
    if (!/\.blend$/i.test(source) || (await stat(source)).size > 256 * 1024 ** 2)
        throw Error('Expected a Blender scene up to 256 MiB.');
    const hash = createHash('sha256').update(source).update(await readFile(source)).digest('hex');
    return { source, hash };
}

if (import.meta.main && process.argv[2] === 'trust') {
    const { source, hash } = await identity(process.argv[3]);
    await mkdir(trusted, { recursive: true });
    await writeFile(join(trusted, hash), source);
    console.log('Approved this revision:', source);
}

// Called only after the native project reader has resolved a regular file within the session.
export async function blendPreview(path) {
    const { source, hash } = await identity(path);
    if (await readFile(join(trusted, hash), 'utf8').catch(() => '') !== source)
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
