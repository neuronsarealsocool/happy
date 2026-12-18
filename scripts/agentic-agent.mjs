import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFileReader } from './agentic-file-parts.mjs';

// Use a separately built Happy Agent v2026.12.3, never modify the installed binary or pnpm store.
const root = process.env.AGENTIC_AGENT_SOURCE;
if (!root) throw new Error('Set AGENTIC_AGENT_SOURCE to the built Happy Agent checkout.');
export const cli = pathToFileURL(resolve(root, 'packages/happy-agent/dist/cli.js'));
const provider = '/@slopus/happy-providers/dist/vendors/codex/CodexSession.js';
const expected = '4b7c38b31313b3898922394fafc7fa374bbc6f3a5a20734022a4b9e12fc5ac32';

function patchedSource(url) {
    const bytes = readFileSync(new URL(url));
    if (createHash('sha256').update(bytes).digest('hex') !== expected) {
        throw new Error('Unsupported Happy provider build. Check the pinned version before starting.');
    }
    const line = 'const turnTools = codexTurnTools(configuration.tools ?? [], isBedrockCredential(this.credential));';
    const source = bytes.toString();
    if (!source.includes(line)) throw new Error('Missing Codex tool selector');
    return source.replace(line,
        'const turnTools = codexTurnTools(configuration.tools ?? [], isBedrockCredential(this.credential) || toolSearchRounds >= CODEX_TOOL_SEARCH_MAX_ROUNDS);');
}

patchedSource(new URL('../node_modules' + provider, cli));
const bridge = '/happy-agent-modules/dist/happy/';
const edits = {
    'handleHappySessionRpc.js': [
        '9d8fe8f07ac8ee4c1daed98f47e7e08e516c8305c8b41406e6d1225fa2b92dfb',
        'options.readFile({ path: request.path })',
        'options.readFile({ path: request.path, previewPart: request.previewPart, previewHash: request.previewHash })',
    ],
    'HappyConnection.js': [
        '2efccea448a983377d745e143b4e7d8313a0768924f717a21745c0de1b8489b1',
        'async readFile(ctx, agentId, request) {',
        `async readFile(ctx, agentId, request) {
            if (request.previewPart !== undefined) {
                const root = await this.#readRoot(ctx, agentId);
                return readPreview(agentId, request, () => this.#files.read(root, { path: request.path }));
            }`,
    ],
};
registerHooks({
    load(url, context, nextLoad) {
        const file = url.split('/').at(-1);
        if (url.endsWith(bridge + file) && Object.hasOwn(edits, file)) {
            const [hash, before, after] = edits[file];
            const bytes = readFileSync(new URL(url));
            if (createHash('sha256').update(bytes).digest('hex') !== hash || !bytes.toString().includes(before)) {
                throw new Error('Unsupported Happy Agent file bridge build.');
            }
            const source = 'const readPreview = (' + createFileReader.toString() + ')();\n' +
                bytes.toString().replace(before, after);
            return { format: 'module', source, shortCircuit: true };
        }
        if (!url.endsWith(provider)) return nextLoad(url, context);
        return { format: 'module', source: patchedSource(url), shortCircuit: true };
    },
});

// Retain the pinned daemon protocol/data version used by Desktop.
globalThis.HAPPY_AGENT_BUILD_VERSION = '2026.12.3';
if (import.meta.main) await import(cli.href);
