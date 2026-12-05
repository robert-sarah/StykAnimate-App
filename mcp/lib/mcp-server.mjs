/**
 * The Model Context Protocol server: JSON-RPC 2.0 with the MCP methods an AI client
 * calls (`initialize`, `tools/*`, `resources/*`, `prompts/*`).
 *
 * Transports: stdio (one JSON-RPC message per line, the transport MCP clients use for
 * local servers) and HTTP (`POST /mcp` with a JSON body, `GET /health`). Zero
 * dependencies: Node's own `node:http`, `node:readline` and `node:events` cover it.
 *
 * The protocol versions understood are `2025-06-18`, `2025-03-26` and `2024-11-05`;
 * the server answers with the one the client asked for when it knows it, and with
 * `2025-06-18` otherwise. Unknown methods answer `-32601`; a tool that throws answers
 * with `isError` content, which is how MCP says "the tool failed", not "the call
 * failed".
 */
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';

export const PROTOCOL_VERSION = '2025-06-18';
const SUPPORTED_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);

const JSONRPC = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
};

export class McpServer {
  /**
   * @param {object} options
   * @param {string} options.name server identity, shown to clients
   * @param {string} options.version server version
   * @param {Array} [options.tools] `{name, description, inputSchema, handler}`
   * @param {Array} [options.resources] `{uri, name, description, mimeType, read()}`
   * @param {Array} [options.prompts] `{name, description, arguments, build()}`
   */
  constructor({name, version, tools = [], resources = [], prompts = []}) {
    this.serverInfo = {name, version};
    this.tools = tools;
    this.resources = resources;
    this.prompts = prompts;
  }

  /** Answer one JSON-RPC message. Notifications (no `id`) answer `null`. */
  async handle(message) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
      return error(null, JSONRPC.INVALID_REQUEST, 'Invalid JSON-RPC request.');
    }
    const {id, method, params} = message;
    const notification = id === undefined || id === null;
    try {
      const result = await this.#dispatch(method, params ?? {});
      return notification ? null : {jsonrpc: '2.0', id, result};
    } catch (caught) {
      if (notification) return null;
      if (caught && caught.code !== undefined && caught.message !== undefined) {
        return error(id, caught.code, caught.message);
      }
      return error(id, JSONRPC.INTERNAL_ERROR, String(caught?.message ?? caught));
    }
  }

  async #dispatch(method, params) {
    switch (method) {
      case 'initialize': {
        const requested = params.protocolVersion;
        return {
          protocolVersion: SUPPORTED_VERSIONS.has(requested) ? requested : PROTOCOL_VERSION,
          capabilities: {
            tools: {listChanged: false},
            resources: {subscribe: false, listChanged: false},
            prompts: {listChanged: false},
          },
          serverInfo: this.serverInfo,
          instructions:
            'StykAnimate film tools. Open a project with project_open, inspect it, edit poses and ' +
            'keyframes, then build the film paperwork: screenplay_parse, storyboard shots, captions and ' +
            'a render plan. Projects are files on this machine; nothing is uploaded.',
        };
      }
      case 'notifications/initialized':
      case 'notifications/cancelled':
      case 'notifications/progress':
        return {};
      case 'ping':
        return {};
      case 'tools/list':
        return {
          tools: this.tools.map(({name, description, inputSchema}) => ({name, description, inputSchema})),
        };
      case 'tools/call': {
        const tool = this.tools.find(candidate => candidate.name === params?.name);
        if (!tool) throw rpcError(JSONRPC.INVALID_PARAMS, `Unknown tool: ${params?.name}`);
        try {
          const result = await tool.handler(params?.arguments ?? {});
          if (result && Array.isArray(result.content)) return result;
          return typeof result === 'string' ? textResult(result) : jsonResult(result);
        } catch (caught) {
          return {content: [{type: 'text', text: `Error: ${caught?.message ?? caught}`}], isError: true};
        }
      }
      case 'resources/list':
        return {
          resources: this.resources.map(({uri, name, description, mimeType}) => ({
            uri,
            name,
            description,
            mimeType: mimeType ?? 'text/plain',
          })),
        };
      case 'resources/read': {
        const resource = this.resources.find(candidate => candidate.uri === params?.uri);
        if (!resource) throw rpcError(JSONRPC.INVALID_PARAMS, `Unknown resource: ${params?.uri}`);
        return {
          contents: [
            {
              uri: resource.uri,
              mimeType: resource.mimeType ?? 'text/plain',
              text: await resource.read(),
            },
          ],
        };
      }
      case 'prompts/list':
        return {
          prompts: this.prompts.map(({name, description, arguments: args}) => ({
            name,
            description,
            arguments: args ?? [],
          })),
        };
      case 'prompts/get': {
        const prompt = this.prompts.find(candidate => candidate.name === params?.name);
        if (!prompt) throw rpcError(JSONRPC.INVALID_PARAMS, `Unknown prompt: ${params?.name}`);
        const built = await prompt.build(params?.arguments ?? {});
        return {
          description: prompt.description,
          messages: [
            {role: 'user', content: {type: 'text', text: typeof built === 'string' ? built : built.text}},
          ],
        };
      }
      case 'logging/setLevel':
        return {};
      default:
        throw rpcError(JSONRPC.METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }

  /** stdio transport: one JSON-RPC message per line each way. */
  startStdio({input = process.stdin, output = process.stdout} = {}) {
    const reader = createInterface({input, crlfDelay: Infinity});
    reader.on('line', async line => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let message;
      try {
        message = JSON.parse(trimmed);
      } catch {
        this.#write(output, error(null, JSONRPC.PARSE_ERROR, 'Invalid JSON.'));
        return;
      }
      const response = await this.handle(message);
      if (response) this.#write(output, response);
    });
    return reader;
  }

  /** HTTP transport: `POST /mcp` with a JSON-RPC body, `GET /health`. */
  startHttp(port, {host = '127.0.0.1'} = {}) {
    const server = createServer(async (request, response) => {
      if (request.method === 'GET' && request.url === '/health') {
        response.writeHead(200, {'content-type': 'application/json'});
        response.end(JSON.stringify({ok: true, server: this.serverInfo}));
        return;
      }
      if (request.method !== 'POST' || request.url !== '/mcp') {
        response.writeHead(404, {'content-type': 'application/json'});
        response.end(JSON.stringify({error: 'POST /mcp or GET /health'}));
        return;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) {
          response.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      let message;
      try {
        message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        response.writeHead(400, {'content-type': 'application/json'});
        response.end(JSON.stringify(error(null, JSONRPC.PARSE_ERROR, 'Invalid JSON.')));
        return;
      }
      const answer = await this.handle(message);
      response.writeHead(200, {'content-type': 'application/json'});
      response.end(JSON.stringify(answer ?? {}));
    });
    server.listen(port, host);
    return server;
  }

  #write(output, message) {
    output.write(`${JSON.stringify(message)}\n`);
  }
}

function error(id, code, message) {
  return {jsonrpc: '2.0', id, error: {code, message}};
}

function rpcError(code, message) {
  return {code, message};
}

export function textResult(text, extra = {}) {
  return {content: [{type: 'text', text: typeof text === 'string' ? text : JSON.stringify(text, null, 2)}], ...extra};
}

export function jsonResult(value) {
  return textResult(JSON.stringify(value, null, 2));
}
