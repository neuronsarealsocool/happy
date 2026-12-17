import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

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
registerHooks({
    load(url, context, nextLoad) {
        if (!url.endsWith(provider)) return nextLoad(url, context);
        return { format: 'module', source: patchedSource(url), shortCircuit: true };
    },
});

// Retain the pinned daemon protocol/data version used by Desktop.
globalThis.HAPPY_AGENT_BUILD_VERSION = '2026.12.3';
if (import.meta.main) await import(cli.href);
