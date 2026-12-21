'use strict';
// Discord IPC client. Wire format: an 8-byte header (opcode + length, int32 LE), then JSON.
const net = require('node:net');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const MAX_FRAME = 1024 * 1024;

function socketPaths({ platform = process.platform, env = process.env, uid = process.getuid?.(), darwinTmp = macTempDir } = {}) {
  const ids = Array.from({ length: 10 }, (_, i) => `discord-ipc-${i}`);
  if (platform === 'win32') return ids.map((id) => `\\\\?\\pipe\\${id}`);

  // Claude Desktop may start extensions with a trimmed environment, so
  // XDG_RUNTIME_DIR and TMPDIR can't be relied on.
  const bases = [env.XDG_RUNTIME_DIR, uid != null && platform === 'linux' ? `/run/user/${uid}` : null,
    env.TMPDIR, platform === 'darwin' ? darwinTmp() : null, env.TMP, env.TEMP, '/tmp'].filter(Boolean);
  const subs = platform === 'linux'
    ? ['', 'app/com.discordapp.Discord', 'snap.discord', '.flatpak/dev.vencord.Vesktop/xdg-run']
    : [''];
  const dirs = [...new Set(bases.flatMap((b) => subs.map((s) => path.posix.join(b, s))))];
  return dirs.flatMap((d) => ids.map((id) => path.posix.join(d, id)));
}

function macTempDir() {
  try { return execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8', timeout: 2000 }).trim(); }
  catch { return null; }
}

function encode(op, data) {
  const body = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

class Discord {
  constructor(clientId, { log = () => {}, paths = socketPaths } = {}) {
    this.clientId = clientId;
    this.log = log;
    this.paths = paths;
    this.socket = null;
    this.ready = false;
    this.error = null;
  }

  // Tries each socket until one answers READY.
  async connect() {
    if (this.ready) return true;
    let refused = null;
    for (const p of this.paths()) {
      const result = await this.#open(p);
      if (result === true) { this.error = null; return true; }
      if (result) refused = result;
    }
    this.error = refused || "Can't find the Discord desktop app. Make sure it's running.";
    return false;
  }

  #open(p) {
    return new Promise((resolve) => {
      const socket = net.createConnection(p);
      let buffer = Buffer.alloc(0);
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (value !== true) socket.destroy();
        resolve(value);
      };
      const timer = setTimeout(() => settle("Discord didn't answer."), 5000);

      socket.on('connect', () => socket.write(encode(OP.HANDSHAKE, { v: 1, client_id: this.clientId })));
      socket.on('error', () => settle(null));
      socket.on('close', () => {
        settle(null);
        if (this.socket === socket) { this.socket = null; this.ready = false; }
      });
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 8) {
          const op = buffer.readInt32LE(0);
          const len = buffer.readInt32LE(4);
          if (len < 0 || len > MAX_FRAME) { settle('Discord sent a reply this extension does not understand.'); socket.destroy(); return; }
          if (buffer.length < 8 + len) return;
          let msg = {};
          try { msg = JSON.parse(buffer.subarray(8, 8 + len).toString('utf8')); } catch { /* ignore */ }
          buffer = buffer.subarray(8 + len);

          if (op === OP.PING) socket.write(encode(OP.PONG, msg));
          else if (op === OP.CLOSE) {
            this.error = `Discord refused the connection: ${msg.message || msg.code || 'no reason given'}`;
            settle(this.error);
            socket.destroy();
          } else if (msg.evt === 'READY') {
            this.socket = socket;
            this.ready = true;
            this.log('connected to Discord');
            settle(true);
          } else if (msg.evt === 'ERROR') {
            this.error = `Discord rejected the card: ${msg.data?.message || 'no reason given'}`;
            this.log(this.error);
          } else if (msg.cmd === 'SET_ACTIVITY') {
            this.error = null;
          }
        }
      });
    });
  }

  // activity = null clears the card.
  setActivity(activity) {
    if (!this.ready) return false;
    const args = { pid: process.pid };
    if (activity) args.activity = activity;
    this.socket.write(encode(OP.FRAME, { cmd: 'SET_ACTIVITY', args, nonce: randomUUID() }));
    return true;
  }

  async close() {
    const socket = this.socket;
    if (!socket) return;
    this.setActivity(null);
    this.ready = false;
    await new Promise((resolve) => { socket.end(resolve); setTimeout(resolve, 500); });
    socket.destroy();
  }
}

module.exports = { Discord, socketPaths, encode, OP };
