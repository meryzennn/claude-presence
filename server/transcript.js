'use strict';
// Reads the active Claude Code session from ~/.claude/projects/<project>/<session>.jsonl.
// Keeps only the model, tokens, times and working folder, never prompts or replies.
const fs = require('node:fs/promises');
const path = require('node:path');

const ACTIVE_MS = 5 * 60_000;        // a session counts as over once its file is quiet this long
const BREAK_MS = 5 * 60_000;         // a break longer than this doesn't count towards the timer
const NEW_STRETCH_MS = 30 * 60_000;  // a break this long restarts the timer
const IDLE_MS = 2 * 60_000;          // waiting this long after a reply turns into idle
const TOOL_MS = 45_000;              // keep saying "working" between tool calls this close together
const CHUNK = 1024 * 1024;

class Transcripts {
  constructor(claudeDir) {
    this.root = path.join(claudeDir, 'projects');
    this.current = null;
  }

  // The most recently written session, or null when none is active.
  async active(now = Date.now()) {
    const newest = await this.#newest();
    if (!newest || now - newest.mtimeMs > ACTIVE_MS) { this.current = null; return null; }
    if (this.current?.file !== newest.file || newest.size < this.current.offset) {
      this.current = freshSession(newest.file);
    }
    await readNew(this.current);
    return this.current.lastAt ? summary(this.current, now) : null;
  }

  async #newest() {
    let best = null;
    for (const dir of await list(this.root)) {
      if (!dir.isDirectory()) continue;
      const folder = path.join(this.root, dir.name);
      for (const f of await list(folder)) {
        if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
        const file = path.join(folder, f.name);
        try {
          const st = await fs.stat(file);
          if (!best || st.mtimeMs > best.mtimeMs) best = { file, mtimeMs: st.mtimeMs, size: st.size };
        } catch { /* deleted in the meantime */ }
      }
    }
    return best;
  }
}

const list = (dir) => fs.readdir(dir, { withFileTypes: true }).catch(() => []);

function freshSession(file) {
  return { file, offset: 0, rest: Buffer.alloc(0), usage: new Map(), model: null, cwd: null, activeMs: 0, lastAt: 0, phase: 'thinking', toolAt: 0 };
}

// Reads only what was added since the last read.
async function readNew(s) {
  const handle = await fs.open(s.file, 'r');
  try {
    const buf = Buffer.alloc(CHUNK);
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, CHUNK, s.offset);
      if (!bytesRead) break;
      s.offset += bytesRead;
      const data = Buffer.concat([s.rest, buf.subarray(0, bytesRead)]);
      const end = data.lastIndexOf(10);
      s.rest = Buffer.from(data.subarray(end + 1));
      if (end < 0) continue;
      for (const line of data.subarray(0, end).toString('utf8').split('\n')) addLine(s, line);
    }
  } finally { await handle.close(); }
}

function addLine(s, line) {
  if (!line.trim()) return;
  let r;
  try { r = JSON.parse(line); } catch { return; }
  if (!r || typeof r !== 'object' || (r.type !== 'user' && r.type !== 'assistant')) return;

  const at = Date.parse(r.timestamp);
  if (at > s.lastAt) {
    const gap = at - s.lastAt;
    if (gap > NEW_STRETCH_MS) s.activeMs = 0; // also the very first line, where lastAt is 0
    else if (gap <= BREAK_MS) s.activeMs += gap;
    s.lastAt = at;
  }
  if (r.cwd) s.cwd = r.cwd;
  if (!r.isSidechain && !r.isMeta) updatePhase(s, r);

  const m = r.message;
  if (r.type !== 'assistant' || !m) return;
  if (m.model && m.model !== '<synthetic>' && !r.isSidechain) s.model = m.model;
  if (m.usage) {
    // One reply can span several lines that repeat its usage, so count each
    // message.id once, at its highest figure.
    const u = m.usage;
    const total = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0);
    const id = m.id || r.uuid;
    s.usage.set(id, Math.max(total, s.usage.get(id) || 0));
  }
}

// Who has the turn: Claude (thinking, or working when it uses tools) or you (waiting).
function updatePhase(s, r) {
  const content = r.message?.content;
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: content }];
  const has = (type) => blocks.some((b) => b?.type === type);
  if (r.type === 'assistant') {
    if (has('tool_use')) { s.phase = 'working'; s.toolAt = s.lastAt; }
    else s.phase = r.message?.stop_reason === 'end_turn' ? 'waiting' : 'thinking';
  } else if (blocks.some((b) => String(b?.text || '').startsWith('[Request interrupted'))) {
    s.phase = 'waiting';
  } else {
    s.phase = 'thinking';
    if (!has('tool_result')) s.toolAt = 0; // a new prompt starts a new turn
  }
}

function status(s, now) {
  if (s.phase === 'waiting') return now - s.lastAt > IDLE_MS ? 'idle' : 'waiting';
  return s.phase === 'thinking' && s.toolAt && now - s.toolAt < TOOL_MS ? 'working' : s.phase;
}

function summary(s, now) {
  let tokens = 0;
  for (const n of s.usage.values()) tokens += n;
  return { model: s.model, tokens, project: projectName(s.cwd), startedAt: s.lastAt - s.activeMs, status: status(s, now) };
}

// The Code tab can work in <repo>/.claude/worktrees/<random name>; use the repo's name.
function projectName(cwd) {
  if (!cwd) return null;
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  const i = parts.findIndex((p, n) => p === '.claude' && parts[n + 1] === 'worktrees');
  return (i > 0 ? parts[i - 1] : parts.at(-1)) || null;
}

module.exports = { Transcripts, projectName };
