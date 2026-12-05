import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createServer} from '../stykanimate-mcp.mjs';
import {encodeContainer, decodeContainer} from '../lib/container.mjs';
import {testDocument, scratchDir, writeProject} from './helpers.mjs';

const call = (server, method, params, id = 1) => server.handle({jsonrpc: '2.0', id, method, params});

test('the handshake offers tools, resources and prompts', async () => {
  const server = createServer({root: scratchDir()});
  const init = await call(server, 'initialize', {protocolVersion: '2025-06-18'});
  assert.equal(init.result.serverInfo.name, 'stykanimate');
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.ok(init.result.capabilities.tools);

  const tools = await call(server, 'tools/list', {});
  const names = tools.result.tools.map(tool => tool.name);
  for (const expected of ['project_open', 'pose_set', 'keyframe_interpolate', 'camera_move', 'screenplay_parse', 'render_plan', 'ai_status']) {
    assert.ok(names.includes(expected), `${expected} is offered`);
  }
  for (const tool of tools.result.tools) {
    assert.ok(tool.description.length > 10, `${tool.name} describes itself`);
    assert.equal(tool.inputSchema.type, 'object');
  }

  const resources = await call(server, 'resources/list', {});
  assert.equal(resources.result.resources.length, 2);
  const workflow = await call(server, 'resources/read', {uri: 'styk://film-workflow'});
  assert.match(workflow.result.contents[0].text, /screenplay_parse/);

  const prompts = await call(server, 'prompts/list', {});
  assert.ok(prompts.result.prompts.some(prompt => prompt.name === 'direct_a_film'));
  const prompt = await call(server, 'prompts/get', {name: 'direct_a_film', arguments: {story: 'A stickman climbs a tower.'}});
  assert.match(prompt.result.messages[0].content.text, /climbs a tower/);
});

test('a client can open, inspect, edit and save a project', async () => {
  const root = scratchDir();
  const path = writeProject(root, 'film.styk', encodeContainer(testDocument(), 'styk'));
  const server = createServer({root});

  const opened = await call(server, 'tools/call', {name: 'project_open', arguments: {path: 'film.styk'}});
  assert.equal(opened.result.isError, undefined);
  assert.equal(JSON.parse(opened.result.content[0].text).keyframes, 2);

  const figures = await call(server, 'tools/call', {name: 'figure_list', arguments: {}});
  assert.equal(JSON.parse(figures.result.content[0].text)[0].name, 'Blue');

  const posed = await call(server, 'tools/call', {
    name: 'pose_set',
    arguments: {unique_id: 1, keyframe: 0, pose: {root_x: 500, angles: [1, 0.5, -0.5]}},
  });
  assert.equal(JSON.parse(posed.result.content[0].text).root_x, 500);

  const tweened = await call(server, 'tools/call', {
    name: 'keyframe_interpolate',
    arguments: {from: 0, to: 1, count: 2, ease: 'ease-in-out'},
  });
  assert.equal(JSON.parse(tweened.result.content[0].text).inserted.length, 2);

  const saved = await call(server, 'tools/call', {name: 'project_save', arguments: {}});
  assert.equal(JSON.parse(saved.result.content[0].text).saved, path);
  const reopened = decodeContainer(readFileSync(path)).document;
  assert.equal(reopened.keyframes.length, 4);
  assert.equal(reopened.keyframes[0].objects[0].root_x, 500);
});

test('the film paperwork round-trips through the tools', async () => {
  const root = scratchDir();
  writeProject(root, 'film.styk', encodeContainer(testDocument(), 'styk'));
  const server = createServer({root});
  await call(server, 'tools/call', {name: 'project_open', arguments: {path: 'film.styk'}});

  await call(server, 'tools/call', {name: 'film_new', arguments: {title: 'Rooftop', fps: 24}});
  await call(server, 'tools/call', {name: 'cast_add', arguments: {name: 'ALICE'}});
  await call(server, 'tools/call', {
    name: 'shot_add',
    arguments: {id: 'SH1', start_frame: 0, duration_frames: 48, framing: 'wide', action: 'They meet.'},
  });
  await call(server, 'tools/call', {name: 'caption_add', arguments: {text: 'You came.', start_frame: 12, end_frame: 36}});

  const parsed = await call(server, 'tools/call', {
    name: 'screenplay_parse',
    arguments: {text: 'INT. ROOFTOP - NIGHT\n\nALICE\nYou came.\n'},
  });
  assert.equal(JSON.parse(parsed.result.content[0].text).scenes.length, 1);

  const continuity = await call(server, 'tools/call', {name: 'continuity_check', arguments: {}});
  assert.equal(JSON.parse(continuity.result.content[0].text).ok, true);

  const srt = await call(server, 'tools/call', {name: 'caption_export_srt', arguments: {path: 'captions.srt'}});
  assert.match(JSON.parse(srt.result.content[0].text).srt, /You came\./);

  const saved = await call(server, 'tools/call', {name: 'film_save', arguments: {}});
  const plan = JSON.parse(readFileSync(JSON.parse(saved.result.content[0].text).saved, 'utf8'));
  assert.equal(plan.title, 'Rooftop');
  assert.equal(plan.shots.length, 1);

  const plan2 = await call(server, 'tools/call', {name: 'render_plan', arguments: {}});
  assert.equal(JSON.parse(plan2.result.content[0].text).total_frames, 48);
  assert.ok(readFileSync(join(root, 'captions.srt'), 'utf8').includes('You came.'));
});

test('errors explain themselves instead of failing quietly', async () => {
  const root = scratchDir();
  const server = createServer({root});

  const noProject = await call(server, 'tools/call', {name: 'project_info', arguments: {}});
  assert.equal(noProject.result.isError, true);
  assert.match(noProject.result.content[0].text, /project_open/);

  const outside = await call(server, 'tools/call', {name: 'project_open', arguments: {path: '../../etc/passwd'}});
  assert.equal(outside.result.isError, true);
  assert.match(outside.result.content[0].text, /outside the server root/);

  const missing = await call(server, 'tools/call', {name: 'no_such_tool', arguments: {}});
  assert.ok(missing.error, 'a missing method answers a JSON-RPC error');

  const method = await call(server, 'nonsense/method', {});
  assert.equal(method.error.code, -32601);

  const ai = await call(server, 'tools/call', {name: 'ai_status', arguments: {}});
  assert.equal(JSON.parse(ai.result.content[0].text).configured, false);
});

test('notifications answer nothing, pings answer {}', async () => {
  const server = createServer({root: scratchDir()});
  assert.equal(await server.handle({jsonrpc: '2.0', method: 'notifications/initialized'}), null);
  const pong = await call(server, 'ping', {});
  assert.deepEqual(pong.result, {});
});
