'use strict';
// Reads the active Claude Code session from <.claude folder>/projects/<project>/<session>.jsonl.
// Keeps only the model, tokens, times and working folder, never prompts or replies.
const fs = require('node:fs/promises');
const path = require('node:path');
const { localPath } = require('./github.js');

const ACTIVE_MS = 5 * 60_000;        // a session counts as over this long after its last message
const BREAK_MS = 5 * 60_000;         // a break longer than this doesn't count towards the timer
const NEW_STRETCH_MS = 30 * 60_000;  // a break this long restarts the timer
const IDLE_MS = 2 * 60_000;          // waiting this long after a reply turns into idle
const TOOL_MS = 45_000;              // keep saying "working" between tool calls this close together
const LONG_TOOL_MS = 15 * 60_000;    // a tool that hasn't answered keeps the session active this long
const LONG_TASK_MS = 30 * 60_000;    // the same for background tasks and subagents
const MAX_TASK_MS = 12 * 3600_000;   // longest finished background task that counts as work
const CHUNK = 1024 * 1024;

class Transcripts {
  constructor(locations) {
    this.locations = locations;
    this.sessions = new Map(); // file -> what we've read of it so far
    this.work = null;          // the timer: { startedAt, endedAt, from }
  }

  // The session to show, or null when none is active. The card stays with the
  // session you last sent a message in, so Claude working elsewhere doesn't pull
  // it away. Once that session is done, it moves to one that's still running.
  // A changed file isn't enough: just reopening an old session also writes to it.
  async active(now = Date.now()) {
    const files = await this.#allFiles(await this.locations.list(now));
    const recent = files.filter((f) => now - f.mtimeMs <= LONG_TASK_MS || this.sessions.get(f.file)?.background.size);
    for (const f of recent) await this.#read(f);

    const active = [];
    for (const { label, file } of recent) {
      const s = this.sessions.get(file);
      if (s && (await isActive(s, now))) active.push({ label, s, status: status(s, now) });
    }
    await this.#updateWork(files, new Set(active.filter((a) => a.status === 'working').map((a) => a.s)), now);
    this.locations.watch(active.map((a) => a.label), now);
    if (!active.length) return null;
    const running = active.filter((a) => a.status === 'working' || a.status === 'thinking');
    const [best] = (running.length ? running : active).sort((a, b) => b.s.promptAt - a.s.promptAt || b.s.lastAt - a.s.lastAt);
    return { ...summary(best.s, now), startedAt: this.work.startedAt, running: running.length, source: best.label, folder: { cwd: best.s.cwd, file: best.s.file } };
  }

  // One timer for all sessions, so moving between them never restarts it.
  // Older files are read only as far back as the current stretch of work goes.
  async #updateWork(files, busy, now) {
    let work = workedTime([...this.sessions.values()], busy, now);
    while (work) {
      const older = files.filter((f) => !this.sessions.has(f.file) && f.mtimeMs >= work.from - NEW_STRETCH_MS);
      if (!older.length) break;
      for (const f of older) await this.#read(f);
      work = workedTime([...this.sessions.values()], busy, now);
    }
    if (!work) return;
    this.work = work;
    const kept = new Set(files.filter((f) => f.mtimeMs >= work.from - NEW_STRETCH_MS || now - f.mtimeMs <= LONG_TASK_MS).map((f) => f.file));
    for (const [file, s] of this.sessions) if (!kept.has(file) && !s.background.size) this.sessions.delete(file);
  }

  async #read({ file, size }) {
    let s = this.sessions.get(file);
    if (!s || size < s.offset) s = freshSession(file);
    this.sessions.set(file, s);
    if (size > s.offset) await readNew(s).catch(() => this.sessions.delete(file)); // deleted in the meantime
  }

  async #allFiles(places) {
    const files = [];
    for (const { label, dir: claudeDir } of places) {
      const root = path.join(claudeDir, 'projects');
      for (const dir of await list(root)) {
        if (!dir.isDirectory()) continue;
        const folder = path.join(root, dir.name);
        for (const f of await list(folder)) {
          if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
          const file = path.join(folder, f.name);
          try {
            const st = await fs.stat(file);
            files.push({ label, file, size: st.size, mtimeMs: st.mtimeMs });
          } catch { /* deleted in the meantime */ }
        }
      }
    }
    return files;
  }
}

// Adds up the latest stretch of work across sessions, going back until a long
// break. Sessions that ran side by side count once.
function workedTime(sessions, busy, now) {
  const periods = [];
  for (const s of sessions) {
    s.periods.forEach(([start, end], i) => periods.push([start, busy.has(s) && i === s.periods.length - 1 ? Math.max(end, now) : end]));
  }
  if (!periods.length) return null;
  periods.sort((a, b) => b[1] - a[1]);
  const endedAt = periods[0][1];
  let from = endedAt;
  let total = 0;
  for (const [start, end] of periods) {
    const gap = from - end;
    if (gap > NEW_STRETCH_MS) break;
    if (gap > 0 && gap <= BREAK_MS) total += gap;
    if (start < from) { total += Math.min(end, from) - start; from = start; }
  }
  return { startedAt: endedAt - total, endedAt, from };
}

const list = (dir) => fs.readdir(dir, { withFileTypes: true }).catch(() => []);

function freshSession(file) {
  return { file, offset: 0, rest: Buffer.alloc(0), usage: new Map(), model: null, effort: null, cwd: null, periods: [], lastAt: 0, phase: 'thinking', toolAt: 0, tool: null, prompts: new Set(), promptAt: 0, background: new Map(), finished: new Set() };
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
  if (!r || typeof r !== 'object') return;
  // A background task that ended reports back in a notice, in one of two kinds of line.
  const ended = r.isSidechain ? 0 : endTasks(s, r);
  if (r.type === 'queue-operation' || r.isMeta) {
    // A message you typed while Claude was busy
    if (r.operation === 'enqueue' && typeof r.content === 'string' && !r.content.trimStart().startsWith('<')) s.promptAt = Date.parse(r.timestamp) || s.promptAt;
    if (ended) addTime(s, Date.parse(r.timestamp), ended);
    return;
  }
  // Long-running commands and subagents report progress between messages.
  const progress = r.type === 'progress' && !/hook/.test(r.data?.type || '');
  if (r.type !== 'user' && r.type !== 'assistant' && !progress) return;

  addTime(s, Date.parse(r.timestamp), ended);
  if (progress) return;
  if (r.cwd) s.cwd = r.cwd;
  if (!r.isSidechain) {
    startTask(s, r);
    updatePhase(s, r);
  }

  const m = r.message;
  if (r.type !== 'assistant' || !m) return;
  if (m.model && m.model !== '<synthetic>' && !r.isSidechain) {
    s.model = m.model;
    s.effort = effortLevel(r) || effortLevel(m); // missing on models without effort levels
  }
  if (m.usage) {
    // One reply can span several lines that repeat its usage, so count each
    // message.id once, at its highest figure.
    const u = m.usage;
    const total = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0);
    const id = m.id || r.uuid;
    s.usage.set(id, Math.max(total, s.usage.get(id) || 0));
  }
}

// Keeps the periods of work in a session. A break starts a new period.
function addTime(s, at, taskMs) {
  if (!(at > s.lastAt)) return;
  const gap = at - s.lastAt;
  const busy = s.phase === 'working' || s.background.size > 0;
  if (gap <= BREAK_MS || (busy && gap <= LONG_TASK_MS) || gap <= taskMs) s.periods.at(-1)[1] = at;
  else s.periods.push([at, at]); // also the very first line, where lastAt is 0
  s.lastAt = at;
}

// Commands and subagents that keep running after Claude's turn.
const isTaskId = (id) => typeof id === 'string' && /^[a-z0-9]{6,}$/i.test(id);
function startTask(s, r) {
  const result = r.toolUseResult;
  if (!result || typeof result !== 'object') return;
  const id = [result.backgroundTaskId, result.taskId, result.isAsync && result.agentId].find(isTaskId);
  if (!id || s.finished.has(id)) return; // the notice can come first
  const text = JSON.stringify(r.message?.content ?? '');
  const output = result.outputFile || /Output is being written to: (.+?\.output)/.exec(text)?.[1].replace(/\\\\/g, '\\');
  s.background.set(id, output ? localPath(output, s.file) : null);
}

// Returns how long a gap may be and still count as that task's work, or 0 if nothing ended.
function endTasks(s, r) {
  const stopped = r.toolUseResult?.task_id;
  if (isTaskId(stopped)) { s.background.delete(stopped); s.finished.add(stopped); }
  const content = r.content ?? r.message?.content;
  const text = Array.isArray(content) ? content.map((b) => b?.text || '').join('\n') : content;
  if (typeof text !== 'string' || !text.trimStart().startsWith('<task-notification>')) return 0;
  const result = /<status>(\w+)<\/status>/.exec(text)?.[1];
  if (!result) return 0; // a progress notice: the task is still going
  let waitedFor = false;
  for (const [, id] of text.matchAll(/<task-id>([^<]+)<\/task-id>/g)) {
    waitedFor = s.background.delete(id) || waitedFor;
    s.finished.add(id);
  }
  // A server that was stopped after hours wasn't work, but a test run that ended by itself was.
  return waitedFor && /^(completed|failed)$/.test(result) ? MAX_TASK_MS : 0;
}

async function isActive(s, now) {
  const quiet = now - s.lastAt;
  if (quiet <= ACTIVE_MS) return true;
  if (s.phase === 'working' && quiet <= (activity(s.tool) === 'agent' ? LONG_TASK_MS : LONG_TOOL_MS)) return true;
  if (!s.background.size) return false;
  if (quiet <= LONG_TASK_MS) return true;
  // After that, only while a task is still writing output.
  for (const output of s.background.values()) {
    const st = output && (await fs.stat(output).catch(() => null));
    if (st && now - st.mtimeMs <= ACTIVE_MS) return true;
  }
  return false;
}

// Who has the turn: Claude (thinking, or working when it uses tools) or you (waiting).
function updatePhase(s, r) {
  const content = r.message?.content;
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: content }];
  const has = (type) => blocks.some((b) => b?.type === type);
  if (r.type === 'assistant') {
    if (has('tool_use')) {
      s.phase = 'working';
      s.toolAt = s.lastAt;
      s.tool = blocks.findLast((b) => b?.type === 'tool_use').name;
    }
    else s.phase = r.message?.stop_reason === 'end_turn' ? 'waiting' : 'thinking';
  } else if (blocks.some((b) => String(b?.text || '').startsWith('[Request interrupted'))) {
    s.phase = 'waiting';
  } else {
    s.phase = 'thinking';
    if (has('tool_result')) return;
    s.toolAt = 0; // a new prompt starts a new turn
    s.tool = null;
    // Slash commands and automatic notices are written as <tags>, so they aren't prompts.
    const tagged = blocks.map((b) => String(b?.text || '')).find((text) => text.startsWith('<'));
    if (!tagged) s.prompts.add(r.uuid || r.timestamp);
    if (!tagged || tagged.startsWith('<command-name>')) s.promptAt = Date.parse(r.timestamp) || s.promptAt;
  }
}

// The kind of tool, never its name: names of connected tools can be private.
function activity(tool) {
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool)) return 'edit';
  if (/^(Read|NotebookRead)$/.test(tool)) return 'read';
  if (/^(Grep|Glob|LS)$/.test(tool)) return 'search';
  if (/^(Bash|BashOutput|PowerShell)$/.test(tool)) return 'run';
  if (/^(WebFetch|WebSearch)$/.test(tool)) return 'web';
  if (/^(Task|Agent)$/.test(tool)) return 'agent';
  return null;
}

function status(s, now) {
  if (s.phase === 'waiting' && s.background.size) return 'working';
  if (s.phase === 'waiting') return now - s.lastAt > IDLE_MS ? 'idle' : 'waiting';
  return s.phase === 'thinking' && s.toolAt && now - s.toolAt < TOOL_MS ? 'working' : s.phase;
}

function effortLevel({ effort }) {
  const level = effort?.level ?? effort;
  return typeof level === 'string' && /^[a-z]{2,12}$/.test(level) ? level : null;
}

function summary(s, now) {
  let tokens = 0;
  for (const n of s.usage.values()) tokens += n;
  return { model: s.model, effort: s.effort, tokens, project: projectName(s.cwd), status: status(s, now), activity: s.phase === 'waiting' && s.background.size ? 'background' : activity(s.tool), prompts: s.prompts.size };
}

// The Code tab can work in <repo>/.claude/worktrees/<random name>; use the repo's name.
function projectName(cwd) {
  if (!cwd) return null;
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  const i = parts.findIndex((p, n) => p === '.claude' && parts[n + 1] === 'worktrees');
  return (i > 0 ? parts[i - 1] : parts.at(-1)) || null;
}

module.exports = { Transcripts, projectName, NEW_STRETCH_MS };
