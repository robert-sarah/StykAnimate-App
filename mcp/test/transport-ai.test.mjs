import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer as createHttp} from 'node:http';
import {createServer} from '../stykanimate-mcp.mjs';
import {AiBridge} from '../lib/ai-bridge.mjs';
import {scratchDir} from './helpers.mjs';

/** A stand-in for an AI endpoint: it answers like OpenAI-compatible or Anthropic. */
function mockAi({kind = 'openai-compatible', status = 200, text = 'hello from the mock'} = {}) {
  const seen = [];
  const server = createHttp(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push({url: request.url, headers: request.headers, body});
    if (status !== 200) {
      response.writeHead(status, {'content-type': 'application/json'});
      response.end(JSON.stringify({error: 'nope'}));
      return;
    }
    response.writeHead(200, {'content-type': 'application/json'});
    response.end(JSON.stringify(
      kind === 'anthropic'
        ? {model: 'mock-claude', content: [{type: 'text', text}]}
        : {model: 'mock-model', choices: [{message: {content: text}}]},
    ));
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({server, seen, port: server.address().port}));
  });
}

test('the server answers over HTTP as it does over stdio', async () => {
  const server = createServer({root: scratchDir()});
  const http = server.startHttp(0, {host: '127.0.0.1'});
  await new Promise(resolve => http.once('listening', resolve));
  const port = http.address().port;

  const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.server.name, 'stykanimate');

  const answer = await (await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list', params: {}}),
  })).json();
  assert.ok(answer.result.tools.length > 40, 'the same tool set as stdio');

  const missing = await fetch(`http://127.0.0.1:${port}/elsewhere`);
  assert.equal(missing.status, 404);
  const bad = await fetch(`http://127.0.0.1:${port}/mcp`, {method: 'POST', body: 'not json'});
  assert.equal(bad.status, 400);

  await new Promise(resolve => http.close(resolve));
});

test('the AI bridge talks to an OpenAI-compatible endpoint', async () => {
  const mock = await mockAi({text: 'the storyboard is ready'});
  const bridge = new AiBridge({
    provider: 'openai-compatible',
    baseUrl: `http://127.0.0.1:${mock.port}/v1`,
    model: 'mock-model',
    apiKey: 'secret-key-that-stays-in-the-config',
  });

  const status = bridge.status();
  assert.equal(status.configured, true);
  assert.equal(status.model, 'mock-model');
  assert.equal(status.authenticated, true);
  assert.ok(!JSON.stringify(status).includes('secret-key'), 'the key never appears in a status');

  const result = await bridge.complete('Write a storyboard.');
  assert.equal(result.text, 'the storyboard is ready');
  assert.equal(mock.seen[0].url, '/v1/chat/completions');
  assert.equal(mock.seen[0].headers.authorization, 'Bearer secret-key-that-stays-in-the-config');
  assert.equal(mock.seen[0].body.messages.at(-1).content, 'Write a storyboard.');

  await new Promise(resolve => mock.server.close(resolve));
});

test('the AI bridge speaks Anthropic too, and reports failures', async () => {
  const mock = await mockAi({kind: 'anthropic', text: 'a line of dialogue'});
  const bridge = new AiBridge({
    provider: 'anthropic',
    baseUrl: `http://127.0.0.1:${mock.port}`,
    model: 'mock-claude',
    apiKey: 'anthropic-secret',
    headers: {'x-styk-client': 'mcp'},
  });
  const result = await bridge.complete('Write a line.', {system: 'You are a screenwriter.'});
  assert.equal(result.text, 'a line of dialogue');
  assert.equal(mock.seen[0].url, '/v1/messages');
  assert.equal(mock.seen[0].headers['x-api-key'], 'anthropic-secret');
  assert.equal(mock.seen[0].headers['x-styk-client'], 'mcp');
  assert.equal(mock.seen[0].body.system, 'You are a screenwriter.');
  await new Promise(resolve => mock.server.close(resolve));

  const failing = await mockAi({status: 500});
  const broken = new AiBridge({provider: 'openai-compatible', baseUrl: `http://127.0.0.1:${failing.port}/v1`, model: 'x'});
  await assert.rejects(() => broken.complete('hi'), /answered 500/);
  await new Promise(resolve => failing.server.close(resolve));

  assert.throws(() => new AiBridge({provider: 'telepathy', baseUrl: 'http://x', model: 'y'}), /Unknown AI provider/);
  assert.throws(() => new AiBridge({provider: 'openai-compatible', model: 'y'}), /needs a baseUrl/);
});
