import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createWorkspaceStore } from './workspace.mjs';
import { createCloudSync } from './cloud.mjs';

export const MCP_TOOLS = [
  {
    name: 'typebridge_list_history',
    description: 'List recent TypeBridge voice dictations and transcripts with app context and Convex cloud sync status.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Maximum items to return (default 20).' },
        query: { type: 'string', description: 'Optional substring filter.' },
      },
    },
  },
  {
    name: 'typebridge_search_transcripts',
    description: 'Search local history, voice notes, meetings, and synced Convex cloud transcripts.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Search text.' },
        includeCloud: { type: 'boolean', description: 'Whether to query Convex cloud as well.' },
      },
    },
  },
  {
    name: 'typebridge_list_notes',
    description: 'List or search TypeBridge Voice Notes (Second Brain workspace).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional filter text.' },
      },
    },
  },
  {
    name: 'typebridge_create_note',
    description: 'Create or update a TypeBridge Voice Note and optionally sync to Convex cloud.',
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
        pinned: { type: 'boolean' },
      },
    },
  },
  {
    name: 'typebridge_list_meetings',
    description: 'List recorded long-form meetings with AI summaries and action items.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'typebridge_manage_dictionary',
    description: 'List or add custom dictionary terms or voice snippets in TypeBridge.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add_word', 'add_snippet'] },
        term: { type: 'string' },
        replacement: { type: 'string' },
        trigger: { type: 'string' },
        expansion: { type: 'string' },
      },
    },
  },
  {
    name: 'typebridge_get_stats',
    description: 'Get dictation productivity analytics (WPM, total words, time saved, streaks, top apps).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

function toolText(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function transcriptFields(row) {
  const fields = {};
  for (const key of ['id', 'requestId', 'createdAt', 'status', 'transcript', 'output', 'source', 'language', 'durationSec']) {
    if (typeof row[key] === 'string' || typeof row[key] === 'number') fields[key] = row[key];
  }
  if (typeof row.appContext?.appName === 'string') fields.appContext = { appName: row.appContext.appName };
  return fields;
}

function permitsDesktopNoteSync(dataDirectory) {
  if (!dataDirectory) return true;
  try {
    const preferences = JSON.parse(readFileSync(path.join(dataDirectory, 'desktop-preferences.json'), 'utf8'));
    return preferences.CloudSyncEnabled !== false && preferences.cloudSyncEnabled !== false;
  } catch (error) {
    return error.code === 'ENOENT';
  }
}

export async function handleMcpRequest(rpc, { workspace, cloud, dataDirectory, getHistory = () => [] } = {}) {
  if (!rpc || typeof rpc !== 'object') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } };
  }
  const id = rpc.id ?? null;
  const method = rpc.method;
  const params = rpc.params || {};

  if (method === 'notifications/initialized') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'typebridge-mcp', version: '0.8.1' },
      },
    };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }

  if (method === 'tools/call') {
    const name = params.name;
    const args = params.arguments || {};
    try {
      const history = typeof getHistory === 'function' ? getHistory() : [];
      if (name === 'typebridge_list_history') {
        const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);
        const needle = String(args.query || '').trim().toLowerCase();
        const items = [...history]
          .reverse()
          .filter(h => !needle || `${h.output || ''} ${h.transcript || ''} ${h.appContext?.appName || ''}`.toLowerCase().includes(needle))
          .slice(0, limit)
          .map(transcriptFields);
        return { jsonrpc: '2.0', id, result: toolText({ count: items.length, items }) };
      }

      if (name === 'typebridge_search_transcripts') {
        const q = String(args.query || '').trim().toLowerCase();
        if (!q) return { jsonrpc: '2.0', id, result: toolText({ error: 'query is required' }) };
        const localMatches = [...history]
          .reverse()
          .filter(h => `${h.output || ''} ${h.transcript || ''}`.toLowerCase().includes(q))
          .slice(0, 20)
          .map(transcriptFields);
        const noteMatches = workspace.listNotes({ query: q }).slice(0, 10);
        const meetingMatches = workspace.listMeetings()
          .filter(m => `${m.title} ${m.summary} ${m.transcript}`.toLowerCase().includes(q))
          .slice(0, 10);
        let cloudMatches = [];
        if (args.includeCloud !== false && cloud?.isConfigured()) {
          try {
            const list = await cloud.listTranscripts({ limit: 80 });
            cloudMatches = (list || []).filter(c => typeof c.text === 'string' && c.text.toLowerCase().includes(q))
              .slice(0, 20).map(c => ({ ...transcriptFields(c), text: c.text }));
          } catch {
            // Preserve local matches even if cloud lookup fails.
          }
        }
        return {
          jsonrpc: '2.0',
          id,
          result: toolText({ query: q, localMatches, noteMatches, meetingMatches, cloudMatches }),
        };
      }

      if (name === 'typebridge_list_notes') {
        const notes = workspace.listNotes({ query: args.query || '' });
        return { jsonrpc: '2.0', id, result: toolText({ count: notes.length, notes }) };
      }

      if (name === 'typebridge_create_note') {
        const note = workspace.upsertNote({ title: args.title, content: args.content, pinned: args.pinned });
        if (cloud?.isConfigured() && cloud.getStatus().autoSync === true && permitsDesktopNoteSync(dataDirectory)) {
          try {
            const synced = await cloud.pushTranscript({ text: `${note.title}\n${note.content}`, source: 'typebridge-note' });
            if (synced?.id) workspace.upsertNote({ id: note.id, title: note.title, content: note.content, cloudId: synced.id });
          } catch {
            // Keep note saved locally.
          }
        }
        return { jsonrpc: '2.0', id, result: toolText({ note }) };
      }

      if (name === 'typebridge_list_meetings') {
        const meetings = workspace.listMeetings();
        return { jsonrpc: '2.0', id, result: toolText({ count: meetings.length, meetings }) };
      }

      if (name === 'typebridge_manage_dictionary') {
        const action = args.action || 'list';
        if (action === 'add_word') {
          const item = workspace.upsertDictionaryItem({ term: args.term, replacement: args.replacement });
          return { jsonrpc: '2.0', id, result: toolText({ item }) };
        }
        if (action === 'add_snippet') {
          const snippet = workspace.upsertSnippet({ trigger: args.trigger, expansion: args.expansion });
          return { jsonrpc: '2.0', id, result: toolText({ snippet }) };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: toolText({ dictionary: workspace.listDictionary(), snippets: workspace.listSnippets() }),
        };
      }

      if (name === 'typebridge_get_stats') {
        const status = cloud?.getStatus?.();
        return {
          jsonrpc: '2.0',
          id,
          result: toolText({ stats: workspace.getStats(history), cloud: status ? { configured: status.configured === true, syncedCount: Number(status.syncedCount) || 0 } : null }),
        };
      }

      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } };
    } catch (error) {
      return { jsonrpc: '2.0', id, error: { code: -32000, message: error?.message || 'MCP_TOOL_FAILED' } };
    }
  }

  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method: ${method}` } };
}

export function mcpSignature(token, purpose, challenge, serverPort, clientPort, message = null) {
  const envelope = ['TypeBridge local MCP v1', purpose, challenge, serverPort, clientPort, message];
  return createHmac('sha256', token).update(JSON.stringify(envelope)).digest('hex');
}

async function receiverRpc(rpc, port, dataDir) {
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535 || !path.isAbsolute(dataDir)) {
    throw new Error('INVALID_DESKTOP_MCP_CONFIG');
  }
  const token = (await readFile(path.join(dataDir, 'pairing-token'), 'utf8')).trim();
  if (!token) throw new Error('DESKTOP_MCP_UNAVAILABLE');
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const connection = { agent, hostname: '127.0.0.1', port: Number(port), signal: AbortSignal.timeout(30000) };
  async function request(options, body, byteLimit = Infinity) {
    const response = await new Promise((resolve, reject) => {
      const req = http.request({ ...connection, ...options }, resolve);
      req.on('error', reject);
      req.end(body);
    });
    if (response.statusCode !== 200) throw new Error('DESKTOP_MCP_UNAVAILABLE');
    const clientPort = response.socket.localPort;
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > byteLimit) throw new Error('DESKTOP_MCP_UNAVAILABLE');
      chunks.push(chunk);
    }
    return { message: JSON.parse(Buffer.concat(chunks).toString('utf8')), clientPort, signature: response.headers['x-typebridge-mcp-signature'] };
  }
  try {
    const challenge = randomBytes(32).toString('hex');
    const identity = await request({ method: 'GET', path: '/api/mcp/identity?challenge=' + challenge }, undefined, 256);
    const sign = (purpose, message) => mcpSignature(token, purpose, challenge, Number(port), identity.clientPort, message);
    if (identity.message?.proof !== sign('receiver')) throw new Error('DESKTOP_MCP_UNAVAILABLE');
    // A reconnect would give a new listener an unverified socket. Only reuse the verified connection.
    agent.createConnection = () => { throw new Error('DESKTOP_MCP_UNAVAILABLE'); };
    const result = await request({ method: 'POST', path: '/api/mcp', headers: {
      'x-typebridge-mcp-signature': sign('request', rpc), 'content-type': 'application/json',
    } }, JSON.stringify(rpc));
    if (result.signature !== sign('response', result.message)) throw new Error('DESKTOP_MCP_UNAVAILABLE');
    return result.message;
  } finally {
    agent.destroy();
  }
}

// Early Node 24 releases lack import.meta.main. Resolve aliases used by packaged desktop launchers.
if (import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)))) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const dataDir = process.env.TYPEBRIDGE_DATA || path.join(root, '.local');
  const port = process.env.TYPEBRIDGE_MCP_PORT;
  // Desktop clients share the receiver's live state. Standalone clients retain the local workspace.
  const context = port === undefined ? {
    dataDirectory: dataDir,
    workspace: createWorkspaceStore({ dataDirectory: dataDir }),
    cloud: createCloudSync({ dataDirectory: dataDir }),
    getHistory() {
      try {
        const items = JSON.parse(readFileSync(path.join(dataDir, 'desktop-history.json'), 'utf8'));
        return Array.isArray(items) ? items.filter(item => item && typeof item === 'object')
          .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0)).slice(-100) : [];
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        return [];
      }
    },
  } : null;
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let rpc;
    try {
      rpc = JSON.parse(line);
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
      continue;
    }
    // JSON-RPC notifications have no response on the stdio transport.
    if (rpc && typeof rpc.method === 'string' && rpc.id === undefined) continue;
    try {
      const reply = context ? await handleMcpRequest(rpc, context) : await receiverRpc(rpc, port, dataDir);
      if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: rpc?.id ?? null, error: { code: -32000, message: 'Desktop MCP request failed' } }) + '\n');
    }
  }
}
