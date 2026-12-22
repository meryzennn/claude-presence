'use strict';
// Shared state in ~/.claude-presence. Claude Desktop can run this extension more than
// once, so one process holds the card and the others wait.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIR = process.env.PRESENCE_DATA_DIR || path.join(os.homedir(), '.claude-presence');
const LOCK = path.join(DIR, 'active.json');
const PREFS = path.join(DIR, 'prefs.json');
const OPENED = path.join(DIR, 'opened.json');
const STALE_MS = 30_000;

const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
function write(file, data) {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// true when this process holds the card.
function claim(info) {
  let age = Infinity;
  try { age = Date.now() - fs.statSync(LOCK).mtimeMs; } catch { /* not there yet */ }
  const held = read(LOCK);
  const other = held ? held.pid !== process.pid && alive(held.pid) : age < 2000;
  if (other && age < STALE_MS) return false;
  write(LOCK, { pid: process.pid, ...info });
  return true;
}

function release() {
  if (read(LOCK)?.pid === process.pid) fs.rmSync(LOCK, { force: true });
}

function prefs(now = Date.now()) {
  const p = read(PREFS) || {};
  const live = (until) => until === null || until > now;
  return {
    paused: p.pausedUntil !== undefined && live(p.pausedUntil),
    text: p.text && live(p.textUntil ?? null) ? p.text : null,
  };
}
const setPrefs = (patch) => write(PREFS, { ...(read(PREFS) || {}), ...patch });

// When Claude Desktop was opened. It can restart this extension while it stays
// open, for example after a settings change, and then the time is kept. Closing
// Claude Desktop gives the next start a new parent process, so it begins again.
function openedAt(now = Date.now()) {
  const app = process.ppid;
  const saved = read(OPENED);
  const sinceBoot = now - os.uptime() * 1000;
  if (app > 1 && saved?.app === app && saved.at <= now && saved.at >= sinceBoot) return saved.at;
  try { write(OPENED, { app, at: now }); } catch { /* then a restart simply begins again */ }
  return now;
}

module.exports = { claim, release, prefs, setPrefs, openedAt, status: () => read(LOCK) };
