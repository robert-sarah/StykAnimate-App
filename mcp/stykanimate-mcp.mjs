#!/usr/bin/env node
/**
 * StykAnimate MCP server: let any AI assistant read, edit and render StykAnimate
 * projects, and drive a whole stickman film pipeline on this machine.
 *
 *   node mcp/stykanimate-mcp.mjs                  # stdio (what MCP clients spawn)
 *   node mcp/stykanimate-mcp.mjs --http 8787      # HTTP: POST /mcp, GET /health
 *   node mcp/stykanimate-mcp.mjs --root ~/films   # projects folder the tools may touch
 *   node mcp/stykanimate-mcp.mjs --ai-config ai.json   # optional AI endpoint
 *
 * Zero dependencies: Node.js 22+ is the only requirement. See docs/MCP.md.
 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {McpServer, jsonResult, textResult} from './lib/mcp-server.mjs';
import {Session, buildTools} from './lib/tools.mjs';
import {AiBridge} from './lib/ai-bridge.mjs';
import {newFilm, parseScreenplay, renderPlan} from './lib/film.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function parseArgs(argv) {
  const options = {root: process.cwd(), http: null, aiConfig: null, stdio: true};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') options.root = argv[++i];
    else if (arg === '--http') {
      options.http = Number(argv[++i]);
      options.stdio = false;
    } else if (arg === '--ai-config') options.aiConfig = argv[++i];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--version' || arg === '-v') options.version = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

export function createServer({root, ai = null} = {}) {
  const session = new Session({root, ai});
  const resources = [
    {
      uri: 'styk://film-workflow',
      name: 'Film workflow',
      description: 'How to take a script to a rendered stickman film with these tools.',
      mimeType: 'text/markdown',
      read: () => readFileSync(new URL('./resources/film-workflow.md', import.meta.url), 'utf8'),
    },
    {
      uri: 'styk://document-model',
      name: 'Document model',
      description: 'What a StykAnimate project file holds: keyframes, poses, camera, layers.',
      mimeType: 'text/markdown',
      read: () => readFileSync(new URL('./resources/document-model.md', import.meta.url), 'utf8'),
    },
  ];
  const prompts = [
    {
      name: 'direct_a_film',
      description: 'Turn a story into a shot list and animate it, scene by scene.',
      arguments: [{name: 'story', description: 'The story or screenplay, in a few lines or many.', required: true}],
      build: ({story}) => ({
        text:
          'You are directing a stickman film in StykAnimate.\n\n' +
          `Story:\n${story}\n\n` +
          'Work through the film workflow resource: parse the screenplay, build the shot list and cast, ' +
          'open the project, pose and tween each shot, set the camera, add captions, run continuity_check and ' +
          'finish with render_plan. Save the project after each finished shot.',
      }),
    },
    {
      name: 'inbetween_shot',
      description: 'Produce the inbetweens for one shot with clean timing and easing.',
      arguments: [{name: 'shot', description: 'Shot id in the film plan.', required: true}],
      build: ({shot}) => ({
        text:
          `Produce the inbetweens for shot ${shot}. Read its pose keyframes, decide the timing arc ` +
          'of the action, fill inbetweens with the easing that fits the weight of the movement, and ' +
          'check the result with timeline_list before saving.',
      }),
    },
    {
      name: 'polish_dialogue',
      description: 'Rewrite the dialogue of a shot and re-time its captions.',
      arguments: [{name: 'shot', description: 'Shot id in the film plan.', required: true}],
      build: ({shot}) => ({
        text:
          `Polish the dialogue of shot ${shot}: keep each line short enough to be spoken inside the ` +
          'shot, keep the characters voices distinct, then update the captions with caption_add and ' +
          'check continuity_check.',
      }),
    },
  ];
  const server = new McpServer({
    name: 'stykanimate',
    version: VERSION,
    tools: buildTools(session),
    resources,
    prompts,
  });
  server.session = session;
  return server;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(
      'StykAnimate MCP server\n\n' +
        '  --root <dir>        folder the tools may read and write (default: current directory)\n' +
        '  --http <port>       serve over HTTP (POST /mcp) instead of stdio\n' +
        '  --ai-config <file>  JSON file naming an AI endpoint for the bridge tools\n' +
        '  --version, --help\n',
    );
    return;
  }
  if (options.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const ai = options.aiConfig ? AiBridge.fromFile(options.aiConfig) : null;
  const server = createServer({root: options.root, ai});
  if (options.http) {
    server.startHttp(options.http);
    process.stdout.write(`stykanimate mcp listening on http://127.0.0.1:${options.http}/mcp\n`);
  } else {
    server.startStdio();
    process.stderr.write(`stykanimate mcp ready (root: ${options.root})\n`);
  }
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}

export {jsonResult, textResult, newFilm, parseScreenplay, renderPlan};
