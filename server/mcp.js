'use strict';
// Minimal MCP server over stdio (JSON-RPC, one message per line).
const readline = require('node:readline');

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

function serve({ name, version, tools, onClose }) {
  const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');

  const methods = {
    initialize: (p) => ({
      protocolVersion: VERSIONS.includes(p?.protocolVersion) ? p.protocolVersion : VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name, version },
    }),
    ping: () => ({}),
    'tools/list': () => ({ tools: tools.map(({ run, ...t }) => t) }),
    'tools/call': async (p) => {
      const tool = tools.find((t) => t.name === p?.name);
      if (!tool) throw Object.assign(new Error(`Unknown tool: ${p?.name}`), { code: -32602 });
      try {
        return { content: [{ type: 'text', text: await tool.run(p.arguments || {}) }] };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: e.message }] };
      }
    },
  };

  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'Parse error' } }); }
    if (msg?.id === undefined || !msg.method) return; // a notification or a reply
    const fn = Object.hasOwn(methods, msg.method) ? methods[msg.method] : null;
    if (!fn) return send({ id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
    try { send({ id: msg.id, result: await fn(msg.params) }); }
    catch (e) { send({ id: msg.id, error: { code: e.code || -32603, message: e.message } }); }
  });
  rl.on('close', onClose);
}

module.exports = { serve };
