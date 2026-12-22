'use strict';
// Finds the .claude folders to watch, so nobody has to type a path.
//
//   macOS, Linux:  ~/.claude
//   Windows:       %USERPROFILE%\.claude, plus the one inside each running WSL distro
//   Any system:    CLAUDE_CONFIG_DIR when it's set
//
// A folder chosen in the settings replaces all of these.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const WSL_CHECK_MS = 60_000;        // how often to look for WSL sessions
const DISTRO_LIST_MS = 10 * 60_000; // how often to re-read which distros are installed
const LXSS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss';

class Locations {
  constructor({ chosen, env = process.env, home = os.homedir(), platform = process.platform, run = runTool, wslRoots = uncRoots } = {}) {
    Object.assign(this, { chosen, run, wslRoots, platform });
    this.tools = path.win32.join(env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows', 'System32');
    this.local = [env.CLAUDE_CONFIG_DIR, path.join(home, '.claude')].filter(Boolean)
      .map((dir) => ({ label: 'home', dir }));
    this.wsl = [];
    this.nextWslCheck = 0;
    this.watchWslUntil = 0;
    this.distros = [];
    this.nextDistroList = 0;
  }

  async list(now) {
    if (this.chosen) return [{ label: 'chosen', dir: await claudeFolder(this.chosen) }];
    if (this.platform !== 'win32') return this.local;
    if (now >= this.nextWslCheck) {
      this.nextWslCheck = now + WSL_CHECK_MS;
      this.wsl = await this.#findWsl(now);
      return [...this.local, ...this.wsl];
    }
    // Between checks, stay out of WSL unless a session there is active.
    // Constant file access could keep an unused distro from shutting down.
    return now < this.watchWslUntil ? [...this.local, ...this.wsl] : this.local;
  }

  // Called with where the active sessions were found.
  watch(labels, now) {
    if (labels.some((label) => label.startsWith('wsl:'))) this.watchWslUntil = now + 2 * WSL_CHECK_MS;
  }

  async #findWsl(now) {
    // The registry tells us whether WSL is set up at all. On PCs without it,
    // running wsl.exe can offer to install it, so we never get that far.
    if (now >= this.nextDistroList) {
      this.nextDistroList = now + DISTRO_LIST_MS;
      const out = await this.run(path.win32.join(this.tools, 'reg.exe'), ['query', LXSS, '/s', '/v', 'DistributionName']);
      this.distros = [...out.matchAll(/DistributionName\s+REG_SZ\s+(.+?)\s*$/gm)].map((m) => m[1])
        .filter((name) => !name.startsWith('docker-desktop'));
    }
    if (!this.distros.length) return [];

    // Only running distros: this never starts one.
    const out = await this.run(path.win32.join(this.tools, 'wsl.exe'), ['--list', '--running', '--quiet']);
    const running = new Set(out.split(/\r?\n/).map((line) => line.trim()));
    const found = [];
    for (const distro of this.distros.filter((name) => running.has(name))) {
      for (const root of this.wslRoots(distro)) {
        const users = await fs.readdir(path.join(root, 'home')).catch(() => null);
        if (!users) continue;
        const homes = [...users.map((user) => path.join(root, 'home', user)), path.join(root, 'root')];
        for (const dir of homes.map((h) => path.join(h, '.claude'))) {
          if (await exists(path.join(dir, 'projects'))) found.push({ label: `wsl:${distro}`, dir });
        }
        break;
      }
    }
    return found;
  }
}

// People may pick .claude itself, its projects folder, or the home folder around it.
async function claudeFolder(dir) {
  if (path.basename(dir) === 'projects') return path.dirname(dir);
  if (!(await exists(path.join(dir, 'projects'))) && (await exists(path.join(dir, '.claude')))) return path.join(dir, '.claude');
  return dir;
}

const exists = (file) => fs.access(file).then(() => true, () => false);
const uncRoots = (distro) => [`\\\\wsl$\\${distro}\\`, `\\\\wsl.localhost\\${distro}\\`];

// Runs a Windows tool and returns its output, or '' if it fails.
function runTool(file, args) {
  return new Promise((resolve) => {
    const child = execFile(file, args, { encoding: 'buffer', timeout: 5000, windowsHide: true, env: { ...process.env, WSL_UTF8: '1' } },
      (error, stdout) => resolve(error ? '' : stdout.toString(stdout.includes(0) ? 'utf16le' : 'utf8')));
    child.stdin?.end();
  });
}

module.exports = { Locations };
