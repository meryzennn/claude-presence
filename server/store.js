'use strict';
// Shared state in ~/.claude-presence. Claude Desktop can run this extension more than
// once, so one process holds the card and the others wait.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIR = process.env.PRESENCE_DATA_DIR || path.join(os.homedir(), '.claude-presence');
const LOCK = path.join(DIR, 'active.json');
const PREFS = path.join(DIR, 'prefs.json');
const PLAYTIME = path.join(DIR, 'playtime.json');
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

// The playtime can't be worked out again once old transcripts are gone, so it's
// written to a second file first. A crash halfway then leaves the old one intact.
const playtime = {
  load: () => {
    const p = read(PLAYTIME);
    return Number.isFinite(p?.total) && Number.isFinite(p?.until) ? p : null;
  },
  save: (value) => {
    write(`${PLAYTIME}.new`, value);
    fs.renameSync(`${PLAYTIME}.new`, PLAYTIME);
  },
};

module.exports = { claim, release, prefs, setPrefs, playtime, status: () => read(LOCK) };
