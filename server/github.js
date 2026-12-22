'use strict';
// Finds the GitHub page of the project a session is working in, by reading
// .git/config. It never runs git and never contacts GitHub, so it can't tell
// whether a repo is private. That's why the button is off by default.
const fs = require('node:fs/promises');
const path = require('node:path');

const CACHE_MS = 60_000;
const cache = new Map();

async function githubUrl({ cwd, file }, now = Date.now()) {
  if (!cwd) return null;
  const hit = cache.get(cwd);
  if (hit && now - hit.at < CACHE_MS) return hit.url;
  const url = await find(localPath(cwd, file)).catch(() => null);
  cache.set(cwd, { at: now, url });
  return url;
}

// A session inside WSL has a Linux path. From Windows, that folder sits under
// the same \\wsl$\<distro> prefix as the transcript.
function localPath(cwd, file) {
  const wsl = /^\\\\wsl(?:\$|\.localhost)\\[^\\]+/i.exec(file || '');
  return wsl && cwd.startsWith('/') ? wsl[0] + cwd.replace(/\//g, '\\') : cwd;
}

async function find(start) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    const git = path.join(dir, '.git');
    const st = await fs.stat(git).catch(() => null);
    if (st) return originUrl(await fs.readFile(path.join(st.isDirectory() ? git : await worktreeGitDir(git), 'config'), 'utf8'));
    if (path.dirname(dir) === dir) return null;
  }
}

// In a worktree, .git is a file that points at <repo>/.git/worktrees/<name>.
async function worktreeGitDir(gitFile) {
  const target = /^gitdir:\s*(.+?)\s*$/m.exec(await fs.readFile(gitFile, 'utf8'))[1];
  const dir = path.resolve(path.dirname(gitFile), target);
  const common = await fs.readFile(path.join(dir, 'commondir'), 'utf8').catch(() => '.');
  return path.resolve(dir, common.trim());
}

function originUrl(config) {
  const section = /^\s*\[remote "origin"\]\s*$([^[]*)/m.exec(config);
  const remote = section && /^\s*url\s*=\s*(.+?)\s*$/m.exec(section[1]);
  // Only the owner and repo are kept, so a login saved in the address never gets out.
  const m = remote && /(?:^|[@/])github\.com(?::\d+)?[/:]([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(remote[1]);
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

module.exports = { githubUrl, localPath, originUrl };
