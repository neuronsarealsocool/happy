import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { cli } from './agentic-agent.mjs';

const vendor = new URL('../node_modules/@slopus/happy-providers/dist/vendors/codex/', cli);
const { CodexSession } = await import(new URL('CodexSession.js', vendor));
const { tool_search } = await import(new URL('tools/index.js', vendor));
const { createRootContext } = await import(new URL('../node_modules/@steve.kite/stdlib/dist/index.js', cli));

test('Astra exits discovery without duplicating the prompt or adding tools', async t => {
    const requests = [];
    const server = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        requests.push(JSON.parse(body));
        const item = requests.length <= 4
            ? { type: 'tool_search_call', call_id: 'search-' + requests.length,
                execution: 'client', arguments: { query: 'missing capability' } }
            : { type: 'message', id: 'final', role: 'assistant',
                content: [{ type: 'output_text', text: 'Ready.', annotations: [] }] };
        const event = { type: 'response.completed', response: { output: [item],
            usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } } };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('event: response.completed\ndata: ' + JSON.stringify(event) + '\n\n');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const session = new CodexSession('test', {
        credential: { name: 'codex-api-key', credential: { apiKey: 'test' } },
        endpoint: 'http://127.0.0.1:' + server.address().port + '/v1',
        installationId: '00000000-0000-4000-8000-000000000001',
        instructions: 'Be brief.', transport: 'sse', userAgent: 'agentic-test',
        tools: [{ name: 'forecast', description: 'Weather forecast', defer: true,
            parameters: { type: 'object', properties: {} } }, tool_search],
    });
    const context = createRootContext().named('agentic-test');
    for (let i = 0; i < 2; i++) {
        let last;
        for await (const event of session.run(context, {
            model: 'gpt-6.3-astra', effort: 'low',
            context: { instructions: '', messages: [{ role: 'user', content: [{ type: 'text', text: 'Test' }] }] },
        })) last = event;
        assert.equal(last.state, 'normal');
    }
    assert.equal(requests.length, 6);
    const tools = requests.map(req => [...(req.tools ?? []),
        ...req.input.flatMap(item => item.type === 'additional_tools' ? item.tools : [])]);
    assert.deepEqual(tools.map(row => row.some(tool => tool.type === 'tool_search')),
        [true, true, true, true, false, true]);
    assert.deepEqual(tools[4].map(tool => tool.name), ['forecast']);
    assert.notEqual(tools[4][0].defer_loading, true);
    assert.equal(requests[4].input.filter(item => item.role === 'user').length, 1);
});
