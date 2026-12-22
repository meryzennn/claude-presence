'use strict';
// Runs the real extension against a fake Discord. Usage: npm test
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { encode, OP, socketPaths } = require('../server/discord.js');
const { prettyModel, prettyNumber, fit } = require('../server/card.js');
const { imageFor } = require('../server/image.js');
const { githubUrl, localPath, originUrl } = require('../server/github.js');
const { Locations } = require('../server/locate.js');
const { Transcripts, projectName } = require('../server/transcript.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(20); }
  throw new Error(`Never happened: ${what}`);
}

function fakeDiscord(dir, { reject } = {}) {
  const pipe = process.platform === 'win32';
  const seen = { handshakes: [], cards: [], open: 0 };
  const sockets = new Set();
  const server = net.createServer((sock) => {
    sockets.add(sock); seen.open++;
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('close', () => { sockets.delete(sock); seen.open--; });
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
        const op = buf.readInt32LE(0), len = buf.readInt32LE(4);
        const msg = JSON.parse(buf.subarray(8, 8 + len)); buf = buf.subarray(8 + len);
        if (op === OP.HANDSHAKE) {
          seen.handshakes.push(msg);
          if (reject) { sock.end(encode(OP.CLOSE, { code: 4000, message: 'Invalid Client ID' })); continue; }
          // split in two on purpose, to exercise frame reassembly
          const ready = encode(OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: {} });
          sock.write(ready.subarray(0, 5)); setTimeout(() => sock.write(ready.subarray(5)), 20);
        } else if (op === OP.FRAME) {
          seen.cards.push(msg.args.activity ?? null);
          sock.write(encode(OP.FRAME, { cmd: 'SET_ACTIVITY', data: {}, evt: null, nonce: msg.nonce }));
        }
      }
    });
  });
  server.listen(pipe ? '\\\\?\\pipe\\discord-ipc-0' : path.join(dir, 'discord-ipc-0'));
  seen.last = () => seen.cards.at(-1);
  seen.stop = () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(r); });
  return seen;
}

const children = [];
function extension(home, env = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, '../server/index.js')], {
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '', HOME: home, USERPROFILE: home, XDG_RUNTIME_DIR: home,
      PRESENCE_CLIENT_ID: '123456789012345678', PRESENCE_SHOW_PROJECT: 'false', PRESENCE_SHOW_TOKENS: 'true',
      PRESENCE_LARGE_IMAGE: '${user_config.large_image}', PRESENCE_CLAUDE_DIR: '${user_config.claude_dir}',
      PRESENCE_TICK_MS: '60', PRESENCE_GAP_MS: '60', PRESENCE_RETRY_MS: '100', ...env,
    },
  });
  children.push(child);
  let out = '', id = 0; const replies = new Map();
  child.stdout.on('data', (d) => {
    out += d; let i;
    while ((i = out.indexOf('\n')) >= 0) { const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1); replies.set(m.id, m); }
  });
  child.stderr.on('data', (d) => { if (/Error/.test(d)) process.stderr.write(d); });
  child.call = async (method, params) => {
    const n = ++id; child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    return until(`reply to ${method}`, () => replies.get(n));
  };
  child.tool = async (name, args) => (await child.call('tools/call', { name, arguments: args })).result;
  child.quit = () => new Promise((r) => { child.on('exit', r); child.stdin.end(); });
  return child;
}

const home = (name) => { const d = path.join(root, name); fs.mkdirSync(d, { recursive: true }); return d; };
function transcript(h, cwd, name = 'session') {
  const dir = path.join(h, '.claude/projects/-x'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.jsonl`);
  return (...rows) => fs.appendFileSync(file, rows.map((r) => JSON.stringify({ timestamp: new Date().toISOString(), cwd, ...r })).join('\n') + '\n');
}
const TOOL = [{ type: 'tool_use', name: 'Bash', input: { command: 'SECRET' } }];
const RESULT = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'SECRET' }] } };
const PROMPT = { type: 'user', message: { role: 'user', content: 'SECRET' } };
const reply = (id, usage, extra = {}, model = 'claude-opus-4-1-20250805') =>
  ({ type: 'assistant', uuid: Math.random().toString(), message: { id, model, usage, content: [{ type: 'text', text: 'SECRET' }], ...extra } });

const tests = {
  'text formatting': () => {
    assert.equal(prettyModel('claude-opus-4-1-20250805'), 'Opus 4.1');
    assert.equal(prettyModel('claude-sonnet-4-20250514'), 'Sonnet 4');
    assert.equal(prettyModel('claude-3-5-sonnet-20241022'), 'Sonnet 3.5');
    assert.equal(prettyModel('claude-opus-5-6'), 'Opus 5.6');
    assert.equal(prettyModel('other-model'), 'other-model');
    assert.deepEqual([950, 1500, 999_499, 999_600, 2_340_000].map(prettyNumber), ['950', '1.5k', '999k', '1M', '2.3M']);
    assert.equal(fit('a'), '');
    assert.ok(fit('😀'.repeat(200)).length <= 128);
    assert.equal(fit('x'.repeat(300)).length, 128);
  },
  'project name': () => {
    assert.equal(projectName('/home/a/toko'), 'toko');
    assert.equal(projectName('D:\\coding\\toko'), 'toko');
    assert.equal(projectName('/home/a/toko/.claude/worktrees/lucid-fox-1'), 'toko');
    assert.equal(projectName(null), null);
  },
  'card image setting': () => {
    const raw = 'https://raw.githubusercontent.com/me/repo/main/assets';
    assert.equal(imageFor('chat', null), null);
    assert.equal(imageFor('chat', 'logo'), 'logo');
    assert.equal(imageFor('idle', 'https://x.dev/a/pic.gif?v=2'), 'https://x.dev/a/pic.gif?v=2');
    assert.equal(imageFor('working', raw), `${raw}/working.gif`);
    assert.equal(imageFor('idle', `${raw}/`), `${raw}/idle.gif`);
    assert.equal(imageFor('chat', 'https://github.com/me/repo/tree/main/assets'), `${raw}/chat.gif`);
    assert.equal(imageFor('chat', 'https://github.com/me/repo/blob/main/assets/chat.gif'), `${raw}/chat.gif`);
    assert.equal(imageFor('chat', 'http://x.dev/pic.gif'), null);
    assert.equal(imageFor('chat', 'https://x.dev/' + 'a'.repeat(300)), null);
  },
  'every status has a line and a picture': () => {
    const { buildCard } = require('../server/card.js');
    for (const status of ['chat', 'thinking', 'working', 'waiting', 'idle']) {
      const session = status === 'chat' ? null : { status, model: 'claude-opus-5-6', tokens: 5, project: 'shop', startedAt: 1 };
      const card = buildCard({ session, startedAt: 1, config: { title: 'T', showProject: true, showTokens: true, largeImage: 'https://x.dev/a' } });
      assert.equal(card.assets.large_image, `https://x.dev/a/${status}.gif`);
      assert.match(card.details, status === 'chat' ? /Claude Desktop/ : / in shop$/);
      const gif = path.join(__dirname, '../assets', `${status}.gif`);
      if (fs.existsSync(path.dirname(gif))) assert.ok(fs.existsSync(gif), gif);
    }
  },
  'finds .claude on every system': async () => {
    const at = async (options) => (await new Locations({ env: {}, run: async () => { throw new Error('should not run anything'); }, ...options }).list(0)).map((p) => p.dir);
    assert.deepEqual(await at({ platform: 'darwin', home: '/Users/a' }), [path.join('/Users/a', '.claude')]);
    assert.deepEqual(await at({ platform: 'linux', home: '/home/a' }), [path.join('/home/a', '.claude')]);
    assert.deepEqual(await at({ platform: 'linux', home: '/home/a', env: { CLAUDE_CONFIG_DIR: '/x' } }), ['/x', path.join('/home/a', '.claude')]);
    // A folder chosen by hand wins, whichever level of it was picked.
    const h = home('chosen'); fs.mkdirSync(path.join(h, '.claude/projects'), { recursive: true });
    for (const pick of [h, path.join(h, '.claude'), path.join(h, '.claude/projects')]) {
      assert.deepEqual(await at({ platform: 'win32', chosen: pick }), [path.join(h, '.claude')]);
    }
  },
  'finds Claude Code inside WSL without starting it': async () => {
    const win = home('win'), linux = home('linux'); const calls = [];
    let installed = true, running = 'Ubuntu\r\ndocker-desktop\r\n';
    const run = async (file, args) => {
      calls.push(path.win32.basename(file));
      if (file.endsWith('reg.exe')) return installed ? '\r\nHKEY_CURRENT_USER\\Lxss\\{1}\r\n    DistributionName    REG_SZ    Ubuntu\r\n\r\nHKEY_CURRENT_USER\\Lxss\\{2}\r\n    DistributionName    REG_SZ    Arch\r\n    DistributionName    REG_SZ    docker-desktop\r\n' : '';
      assert.deepEqual(args, ['--list', '--running', '--quiet']);
      return running;
    };
    const opened = [];
    const wslRoots = (distro) => { opened.push(distro); return [path.join(root, 'missing'), linux]; };
    const make = () => new Locations({ platform: 'win32', home: win, env: {}, run, wslRoots });
    const add = transcript(path.join(linux, 'home/tegar'), '/home/tegar/shop');
    add(reply('m1', { input_tokens: 10 }, { content: TOOL }));

    const now = Date.now(); const t = new Transcripts(make());
    const s = await t.active(now);
    assert.equal(s.source, 'wsl:Ubuntu'); assert.equal(s.project, 'shop'); assert.equal(s.status, 'working');
    assert.deepEqual(opened, ['Ubuntu']); // Arch is stopped, so it's left alone
    // It stays on the card between checks without running the tools again.
    calls.length = 0;
    assert.equal((await t.active(now + 5000)).source, 'wsl:Ubuntu'); assert.deepEqual(calls, []);
    // A newer Windows session takes over.
    await sleep(20); transcript(win, 'C:\\code\\api')(reply('m2', { input_tokens: 10 }));
    assert.equal((await t.active(now + 10_000)).project, 'api');

    // Both at once: WSL stays in view between checks, so the count doesn't flicker.
    const both = new Transcripts(make()); const later = now + 200_000;
    for (const at of [later, later + 3000, later + 6000]) assert.equal((await both.active(at)).running, 2);

    // Nothing running, or no WSL at all: only the Windows folder, and wsl.exe isn't touched without WSL.
    running = 'There are no running distributions.'; opened.length = 0;
    assert.equal((await make().list(0)).length, 1); assert.deepEqual(opened, []);
    installed = false; calls.length = 0;
    assert.equal((await make().list(0)).length, 1); assert.deepEqual(calls, ['reg.exe']);
  },
  'reopening an old session does not put it on the card': async () => {
    const h = home('reopened'); const now = Date.now(); const ago = (m) => new Date(now - m * 60_000).toISOString();
    const old = transcript(h, '/a/last-night', 'old'); const t = new Transcripts(new Locations({ chosen: h }));
    for (let m = 680; m >= 620; m -= 3) old({ ...reply(`o${m}`, { input_tokens: 9 }, { stop_reason: 'end_turn' }), timestamp: ago(m) });
    old({ type: 'last-prompt', timestamp: undefined }, { ...PROMPT, isMeta: true }, { type: 'progress', data: { type: 'hook_progress' } });
    assert.equal(await t.active(now), null); // the file is fresh, the messages aren't
    const current = transcript(h, '/a/today', 'current');
    for (let m = 60; m >= 0; m -= 3) current({ ...reply(`c${m}`, { input_tokens: 1 }, { content: TOOL }), timestamp: ago(m) });
    await sleep(20); old({ type: 'last-prompt', timestamp: undefined }); // the old file changes last
    const s = await t.active(now);
    assert.equal(s.project, 'today'); assert.equal(Math.round((now - s.startedAt) / 60_000), 120); // an hour last night and one today assert.equal(s.tokens, 21);
    old({ ...PROMPT, timestamp: new Date(now + 1000).toISOString() }); // continuing it for real does bring it back
    const back = await t.active(now + 1000);
    assert.equal(back.project, 'last-night'); assert.equal(back.startedAt, now - 120 * 60_000); // the timer carries on
  },
  'one timer across sessions': async () => {
    const min = 60_000; const base = Date.now(); let n = 0;
    const setup = (name) => {
      const h = home(`all-${name}`); const dir = path.join(h, '.claude/projects/-x');
      const say = (session, at, row = {}) => {
        transcript(h, `/a/${session}`, session)({ ...reply(`x${n++}`, { input_tokens: 1 }, { stop_reason: 'end_turn' }), timestamp: new Date(at).toISOString(), ...row });
        fs.utimesSync(path.join(dir, `${session}.jsonl`), new Date(at), new Date(at));
      };
      const work = (session, from, to) => { for (let m = from; m <= to; m += 2) say(session, base + m * min); };
      const make = () => new Transcripts(new Locations({ chosen: h }));
      const see = async (t, at) => { const s = await t.active(base + at * min); return s && [s.project, Math.round((base + at * min - s.startedAt) / min)]; };
      return { h, say, work, make, see };
    };

    // Blender for two hours, over to clipping, and back. The timer never restarts.
    let { say, work, make, see } = setup('switch'); let t = make();
    work('blender', 0, 120); assert.deepEqual(await see(t, 120), ['blender', 120]);
    work('clipping', 122, 160); assert.deepEqual(await see(t, 160), ['clipping', 160]); // blender's file is 40 minutes old by now
    assert.deepEqual(await see(make(), 160), ['clipping', 160]); // the same after restarting Claude Desktop
    work('blender', 162, 170); assert.deepEqual(await see(t, 170), ['blender', 170]);
    // Side by side counts once, and so does a short break.
    work('clipping', 170, 200); work('blender', 172, 200); assert.equal((await see(t, 200))[1], 200);
    work('clipping', 210, 220); assert.equal((await see(t, 220))[1], 220);
    // A long break isn't counted, but nothing is lost.
    work('blender', 260, 270); assert.deepEqual(await see(t, 270), ['blender', 230]); assert.deepEqual(await see(make(), 270), ['blender', 230]);

    // A command left running in one session covers the time before the other one starts.
    ({ say, work, make, see } = setup('covered')); t = make(); work('blender', 0, 10);
    say('blender', base + 10 * min + 1, { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] }, toolUseResult: { backgroundTaskId: 'bz4ehrk6q' } });
    say('blender', base + 10 * min + 2); assert.deepEqual(await see(t, 25), ['blender', 25]);
    work('clipping', 26, 30); assert.deepEqual(await see(t, 30), ['blender', 30]); // clipping is done, blender is still running

    // The time stays put while nothing happens, so the card isn't sent again for no reason.
    const at = base + 31 * min; assert.equal((await t.active(at)).startedAt, (await t.active(at + 3000)).startedAt);
  },
  'with several sessions, the card stays where you are': async () => {
    const { buildCard } = require('../server/card.js');
    const h = home('several'); const base = Date.now(); let clock = 0; let n = 0; const t = new Transcripts(new Locations({ chosen: h }));
    const put = (session, ...rows) => transcript(h, `/a/${session}`, session)(...rows.map((row) => ({ uuid: `q${n++}`, ...row, timestamp: new Date(base + ++clock * 1000).toISOString() })));
    const works = () => reply(`w${n++}`, { input_tokens: 1 }, { content: TOOL });
    const done = () => reply(`d${n++}`, { input_tokens: 1 }, { stop_reason: 'end_turn' });
    const line = async (extra = {}) => { const s = await t.active(base + clock * 1000); return buildCard({ session: s, startedAt: 1, config: { showActivity: true, showProject: true }, ...extra }).details; };

    put('blender', PROMPT, works()); assert.equal(await line(), 'Running commands in blender');
    put('clipping', PROMPT, works()); assert.equal(await line(), 'Running commands in clipping (1 of 2)');
    for (let i = 0; i < 5; i++) { put('blender', RESULT, works()); assert.equal(await line(), 'Running commands in clipping (1 of 2)'); } // no jumping
    assert.equal(await line({ customText: 'Rendering' }), 'Rendering');
    put('clipping', done()); assert.equal(await line(), 'Running commands in blender'); // your session is done, the other isn't
    put('clipping', PROMPT); assert.equal(await line(), 'Thinking in clipping (1 of 2)');
    put('blender', { type: 'queue-operation', operation: 'enqueue', content: 'make it darker' }); assert.match(await line(), /in blender \(1 of 2\)$/); // typed while Claude was busy
    put('clipping', { type: 'user', message: { content: '<command-name>/effort</command-name>' } }, works()); assert.match(await line(), /in clipping/);
    put('blender', { type: 'user', message: { content: '<task-notification>\n<task-id>zzz9zzz9z</task-id>\n<status>completed</status>\n</task-notification>' } }, works()); assert.match(await line(), /in clipping/); // not something you typed
    put('blender', done()); put('clipping', done()); assert.equal(await line(), 'Reviewing in clipping');
  },
  'the playtime survives sleep, restarts and deleted transcripts': async () => {
    const { memory } = require('../server/playtime.js');
    const min = 60_000; const hour = 60 * min; const base = Date.now(); let n = 0;
    const h = home('intact'); const dir = path.join(h, '.claude/projects/-x'); const saved = memory();
    const make = () => new Transcripts(new Locations({ chosen: h }), saved);
    const work = (session, from, to) => {
      const add = transcript(h, `/a/${session}`, session);
      for (let at = from; at <= to; at += 5 * min) add({ ...reply(`i${n++}`, { input_tokens: 1 }, { stop_reason: 'end_turn' }), timestamp: new Date(base + at).toISOString() });
      fs.utimesSync(path.join(dir, `${session}.jsonl`), new Date(base + to), new Date(base + to));
    };
    const minutesAt = async (t, at) => { const s = await t.active(base + at); return s && Math.round((base + at - s.startedAt) / min); };

    // Eight hours of work, seven and a half hours of sleep, then answering Claude.
    let t = make(); assert.equal(await minutesAt(t, 0), null);
    work('one', 0, 8 * hour); assert.equal(await minutesAt(t, 8 * hour), 480);
    for (const m of [10, 29, 31, 200, 449]) { assert.equal(await minutesAt(t, 8 * hour + m * min), null); assert.equal(t.playtime.total, 480 * min); } // asleep
    work('one', 15.5 * hour, 15.5 * hour); assert.equal(await minutesAt(t, 15.5 * hour), 480);
    work('one', 15.5 * hour + 5 * min, 16.5 * hour); assert.equal(await minutesAt(t, 16.5 * hour), 540);
    assert.equal(await minutesAt(make(), 16.5 * hour), 540); // restarting changes nothing

    // Days later, with Claude Desktop closed in between and the old transcript cleaned up.
    await t.active(base + 20 * hour); fs.rmSync(path.join(dir, 'one.jsonl'));
    work('two', 100 * hour, 102 * hour); work('three', 101 * hour, 102 * hour);
    t = make(); assert.equal(await minutesAt(t, 102 * hour), 660);
    assert.equal(t.sessions.size, 2);

    // The first count goes back a day, not through every transcript ever written.
    const first = new Transcripts(new Locations({ chosen: h })); work('ancient', 40 * hour, 60 * hour);
    assert.equal(await minutesAt(first, 102 * hour), 120);
  },
  'a regular chat shows the playtime, and it can be reset': async () => {
    const min = 60_000; const now = Date.now(); const h = home('chat-time'); const add = transcript(h, '/a/b'); const d = fakeDiscord(h);
    for (let m = 555; m >= 60; m -= 5) add({ ...reply(`m${m}`, { input_tokens: 1 }, { stop_reason: 'end_turn' }), timestamp: new Date(now - m * min).toISOString() });
    let x = extension(h); await until('playtime', () => d.last()?.state === 'Playtime 8h 15m');
    assert.equal(d.last().timestamps, undefined);
    await x.quit(); const seen = d.cards.length; x = extension(h); await until('the same after a restart', () => d.cards.slice(seen).some((c) => c?.state === 'Playtime 8h 15m'));
    add({ ...reply('back', { input_tokens: 1 }, { content: TOOL }) });
    const card = await until('ticking again', () => d.last()?.timestamps && d.last()); assert.equal(Math.round((Date.now() - card.timestamps.start) / min), 495);
    await x.tool('presence_reset_timer'); await until('zero', () => Date.now() - d.last().timestamps.start < 5000);
    const start = d.last().timestamps.start; await sleep(400); assert.equal(d.last().timestamps.start, start); // steady, not sent again and again
    await x.quit(); await d.stop();
  },
  'a background command keeps the session on the card': async () => {
    const { buildCard } = require('../server/card.js');
    const min = 60_000; let now = Date.now(); const start = now; let n = 0;
    const fresh = (name) => {
      const h = home(`bg-${name}`); const add = transcript(h, '/a/shop'); const file = path.join(h, '.claude/projects/-x/session.jsonl');
      const t = new Transcripts(new Locations({ chosen: h })); const stamp = () => ({ timestamp: new Date(now).toISOString() });
      return {
        h, put: (...rows) => { add(...rows.map((r) => ({ ...stamp(), uuid: `u${n++}`, ...r }))); fs.utimesSync(file, new Date(now), new Date(now)); },
        look: async () => { const s = await t.active(now); return s && { status: s.status, line: buildCard({ session: s, startedAt: 1, config: { showActivity: true, showProject: true } }).details, min: Math.round((now - s.startedAt) / min) }; },
      };
    };
    const id = 'bz4ehrk6q';
    const launch = (output = '/nowhere/x.output') => [{ ...PROMPT }, reply('a', { input_tokens: 1 }, { content: TOOL }),
      { ...RESULT, message: { role: 'user', content: [{ type: 'tool_result', content: `Command running in background with ID: ${id}. Output is being written to: ${output}` }] }, toolUseResult: { stdout: '', backgroundTaskId: id } },
      reply('b', { input_tokens: 1 }, { stop_reason: 'end_turn' })];
    const notice = (status, ids = [id]) => `<task-notification>\n${ids.map((i) => `<task-id>${i}</task-id>`).join('\n')}\n${status ? `<status>${status}</status>\n` : ''}</task-notification>`;
    const running = { status: 'working', line: 'Running a background task in shop' };

    // Claude has replied, the tests are still running. The card and the timer carry on.
    let s = fresh('tests'); s.put(...launch());
    assert.deepEqual(await s.look(), { ...running, min: 0 });
    now += 17 * min; assert.deepEqual(await s.look(), { ...running, min: 17 });
    s.put({ type: 'queue-operation', operation: 'enqueue', content: notice(null) }); assert.deepEqual(await s.look(), { ...running, min: 17 }); // only a progress notice
    now += 10 * min;
    s.put({ type: 'queue-operation', operation: 'enqueue', content: notice('completed') }, { type: 'user', isMeta: true, message: { content: notice('completed') } });
    s.put(reply('c', { input_tokens: 1 }, { stop_reason: 'end_turn' }));
    assert.deepEqual(await s.look(), { status: 'waiting', line: 'Reviewing in shop', min: 27 });
    now += 6 * min; assert.equal(await s.look(), null); // done, so the usual 5 minutes apply again

    // Past 30 minutes it depends on whether the command still writes output.
    now = start; const out = path.join(home('bg-out'), 'x.output'); fs.writeFileSync(out, '.');
    s = fresh('output'); s.put(...launch(out)); await s.look(); now += 45 * min;
    fs.utimesSync(out, new Date(now - min), new Date(now - min)); assert.deepEqual(await s.look(), { ...running, min: 45 });
    s.put({ type: 'user', message: { content: notice('failed') } }, reply('c', { input_tokens: 1 })); assert.equal((await s.look()).min, 45);

    // A dev server left on doesn't keep the card busy, and stopping it hours later isn't work.
    now = start; s = fresh('server'); s.put(...launch()); await s.look();
    now += 31 * min; assert.equal(await s.look(), null);
    now += 400 * min; s.put({ ...PROMPT }, { ...RESULT, toolUseResult: { task_id: id } }, reply('d', { input_tokens: 1 }, { stop_reason: 'end_turn' }));
    assert.deepEqual(await s.look(), { status: 'waiting', line: 'Reviewing in shop', min: 0 });

    // The notice can be written before the launch, and several tasks can end at once.
    now = start; s = fresh('order'); s.put({ type: 'queue-operation', content: notice('completed') }, ...launch()); assert.equal((await s.look()).status, 'waiting');
    s = fresh('many'); s.put(...launch(), { ...RESULT, toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'a1b2c3d4e' } }, { ...RESULT, toolUseResult: { success: true, taskId: '1' } }, reply('e', { input_tokens: 1 }, { stop_reason: 'end_turn' }));
    assert.equal((await s.look()).status, 'working');
    s.put({ type: 'queue-operation', content: notice('stopped', [id, 'a1b2c3d4e']) }); assert.equal((await s.look()).status, 'waiting');

    // A command in the foreground that takes a while.
    now = start; s = fresh('slow'); s.put({ ...PROMPT }, reply('a', { input_tokens: 1 }, { content: TOOL })); await s.look();
    now += 12 * min; assert.deepEqual(await s.look(), { status: 'working', line: 'Running commands in shop', min: 12 });
    now += 4 * min; assert.equal(await s.look(), null);
  },
  'a long-running command keeps the session active': async () => {
    const h = home('long'); const now = Date.now(); const ago = (m) => new Date(now - m * 60_000).toISOString();
    const add = transcript(h, '/a/b'); const t = new Transcripts(new Locations({ chosen: h }));
    add({ ...reply('m1', { input_tokens: 1 }, { content: TOOL }), timestamp: ago(12) });
    for (const m of [9, 6, 3, 1]) add({ type: 'progress', data: { type: 'bash_progress' }, timestamp: ago(m) });
    const s = await t.active(now); assert.equal(s.status, 'working'); assert.equal(Math.round((now - s.startedAt) / 60_000), 12);
  },
  'says what Claude is doing, without names': async () => {
    const { buildCard } = require('../server/card.js');
    const h = home('activity'); const add = transcript(h, '/a/shop'); const t = new Transcripts(new Locations({ chosen: h }));
    const card = async (config = {}) => buildCard({ session: await t.active(), startedAt: 1, config: { title: 'T', showActivity: true, showProject: true, showTokens: true, largeImage: 'big', statusIcon: 'https://x.dev/icons', ...config } });
    const use = (name, input = { file_path: '/a/shop/SECRET.ts', command: 'SECRET' }) => add(reply(name, { input_tokens: 1000 }, { content: [{ type: 'tool_use', name, input }] }));
    add({ ...PROMPT, uuid: 'p1' }, { ...PROMPT, uuid: 'p1' }, { ...PROMPT, uuid: 'p2' }, { type: 'user', uuid: 'c1', message: { content: '<command-name>/effort</command-name>' } });
    const lines = { Edit: 'Editing files in shop', Write: 'Editing files in shop', Read: 'Reading files in shop', Grep: 'Searching files in shop', Bash: 'Running commands in shop', WebSearch: 'Browsing the web for shop', Agent: 'Running subagents in shop', TodoWrite: 'Coding in shop', mcp__SECRET__query: 'Coding in shop' };
    for (const [tool, line] of Object.entries(lines)) { use(tool); assert.equal((await card()).details, line, tool); }
    use('Read'); add(RESULT); assert.equal((await card()).details, 'Reading files in shop'); // between tool calls
    assert.equal((await card({ showProject: false })).details, 'Reading files with Claude');
    assert.equal((await card({ showActivity: false })).details, 'Coding in shop');
    assert.deepEqual((await card()).assets, { large_image: 'big', large_text: 'This session: 2 prompts · 9k tokens', small_image: 'https://x.dev/icons/working.png', small_text: 'Working' });
    assert.equal((await card({ showTokens: false })).assets.large_text, 'This session: 2 prompts');
    assert.deepEqual(Object.keys((await card({ statusIcon: null })).assets), ['large_image', 'large_text']);
    assert.equal((await card({ largeImage: null })).assets, undefined); // Discord needs a big image to pin the small one to
    assert.doesNotMatch(JSON.stringify(await card()), /SECRET/);
    add({ ...PROMPT, uuid: 'p3' }); assert.equal((await card()).details, 'Thinking in shop');
    assert.equal(buildCard({ session: null, startedAt: 1, config: { title: 'T', largeImage: 'big', statusIcon: 'dot' } }).assets.small_text, 'Chatting');
  },
  'finds the GitHub page of a project': async () => {
    const url = (u) => originUrl(`[core]\n\tbare = false\n[remote "backup"]\n\turl = https://github.com/x/backup.git\n[remote "origin"]\n\turl = ${u}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n`);
    for (const u of ['https://github.com/me/shop.git', 'https://github.com/me/shop', 'git@github.com:me/shop.git', 'ssh://git@github.com/me/shop.git', 'https://me:SECRET@github.com/me/shop.git/']) {
      assert.equal(url(u), 'https://github.com/me/shop', u);
    }
    for (const u of ['https://gitlab.com/me/shop.git', 'https://github.com.evil.dev/me/shop', 'https://notgithub.com/me/shop', '/srv/shop.git']) assert.equal(url(u), null, u);
    assert.equal(originUrl('[core]\n'), null);
    assert.equal(localPath('/home/me/shop', '\\\\wsl$\\Ubuntu\\home\\me\\.claude\\projects\\x\\s.jsonl'), '\\\\wsl$\\Ubuntu\\home\\me\\shop');
    assert.equal(localPath('/home/me/shop', '/home/me/.claude/projects/x/s.jsonl'), '/home/me/shop');

    // From a subfolder, from a worktree, and outside any repo.
    const repo = home('repo'); const git = path.join(repo, '.git'); const tree = path.join(repo, '.claude/worktrees/lucid-fox');
    for (const d of [path.join(git, 'worktrees/lucid-fox'), path.join(repo, 'src/deep'), tree]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(git, 'config'), '[remote "origin"]\n\turl = git@github.com:me/shop.git\n');
    fs.writeFileSync(path.join(git, 'worktrees/lucid-fox/commondir'), '../..\n');
    fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${path.join(git, 'worktrees/lucid-fox')}\n`);
    assert.equal(await githubUrl({ cwd: path.join(repo, 'src/deep') }), 'https://github.com/me/shop');
    assert.equal(await githubUrl({ cwd: tree }), 'https://github.com/me/shop');
    assert.equal(await githubUrl({ cwd: path.join(root, 'nowhere') }), null);

    // On the real card: only when it's turned on.
    const d = fakeDiscord(repo); transcript(repo, repo)(reply('m', { input_tokens: 10 }));
    let x = extension(repo); await until('card', () => d.last()); assert.equal(d.last().buttons, undefined); await x.quit();
    const seen = d.cards.length; x = extension(repo, { PRESENCE_SHOW_GITHUB: 'true' });
    await until('button', () => d.cards.slice(seen).find((c) => c?.buttons));
    assert.deepEqual(d.last().buttons, [{ label: 'View on GitHub', url: 'https://github.com/me/shop' }]);
    await x.quit(); await d.stop();
  },
  'shows the effort level of the session': async () => {
    const { buildCard } = require('../server/card.js');
    const h = home('effort'); const add = transcript(path.join(h), '/a/b'); const t = new Transcripts(new Locations({ chosen: h }));
    const line = async (config = {}) => buildCard({ session: await t.active(), startedAt: 1, config: { showEffort: true, showTokens: true, ...config } }).state;
    const usage = { input_tokens: 500 };
    add({ ...reply('m1', usage, {}, 'claude-opus-5-6'), effort: 'high' });
    assert.equal(await line(), 'Opus 5.6 · high effort · 500 tokens');
    assert.equal(await line({ showEffort: false }), 'Opus 5.6 · 500 tokens');
    add(reply('m2', usage, { effort: 'xhigh' }, 'claude-opus-5-6')); assert.match(await line(), /xhigh effort/); // changed mid-session
    add({ ...reply('m3', usage, {}, 'claude-opus-5-6'), effort: { level: 'max' } }); assert.match(await line(), /max effort/);
    add({ ...reply('m4', usage, {}, 'claude-haiku-4-5'), effort: 'low', isSidechain: true }); assert.match(await line(), /Opus 5.6 · max effort/); // a subagent's doesn't count
    add(reply('m5', usage, {}, 'claude-haiku-4-5')); assert.equal(await line(), 'Haiku 4.5 · 2.5k tokens');
    add({ ...reply('m6', usage, {}, 'claude-haiku-4-5'), effort: 'not a level!' }); assert.doesNotMatch(await line(), /effort/);
  },
  'long breaks are left out of the timer': async () => {
    const min = 60_000, now = Date.now();
    const range = (from, to, step) => { const out = []; for (let a = from; a >= to; a -= step) out.push(a); return out; };
    const minutesShown = async (name, ages) => {
      const h = home(`timer-${name}`);
      transcript(h, '/a/b')(...ages.map((a, i) => ({ ...reply(`m${i}`, { input_tokens: 1 }), timestamp: new Date(now - a * min).toISOString() })));
      const s = await new Transcripts(new Locations({ chosen: h })).active(now);
      return Math.round((now - s.startedAt) / min);
    };
    const hour = range(60, 0, 3);
    assert.equal(await minutesShown('steady', hour), 60);
    assert.equal(await minutesShown('overnight', [...range(600, 561, 3), ...hour]), 99);
    assert.equal(await minutesShown('sparse', [...range(600, 75, 25), ...hour]), 600);
    assert.equal(await minutesShown('lunch', [...range(110, 80, 3), ...hour]), 110);
    assert.equal(await minutesShown('reordered', [...range(60, 3, 3), ...range(600, 560, 3), 0]), 60);
  },
  'the default image links point at files in this repo': () => {
    const { large_image: large, status_icon: icon } = require('../manifest.json').user_config;
    const base = 'https://raw.githubusercontent.com/meryzennn/claude-presence/main/';
    for (const status of ['chat', 'thinking', 'working', 'waiting', 'idle']) {
      for (const link of [imageFor(status, large.default), imageFor(status, icon.default, 'png')]) {
        assert.ok(link.startsWith(base), link);
        const file = path.join(__dirname, '..', link.slice(base.length));
        if (fs.existsSync(path.dirname(file))) assert.ok(fs.existsSync(file), file);
      }
    }
  },
  'socket locations per OS': () => {
    assert.equal(socketPaths({ platform: 'win32' })[0], '\\\\?\\pipe\\discord-ipc-0');
    assert.ok(socketPaths({ platform: 'linux', env: {}, uid: 1000 }).includes('/run/user/1000/discord-ipc-0'));
    assert.ok(socketPaths({ platform: 'darwin', env: {}, uid: 501, darwinTmp: () => '/var/folders/x/T/' }).includes('/var/folders/x/T/discord-ipc-0'));
  },
  'MCP protocol': async () => {
    const x = extension(home('mcp'));
    const init = await x.call('initialize', { protocolVersion: '2025-06-18' });
    assert.equal(init.result.protocolVersion, '2025-06-18');
    const names = (await x.call('tools/list')).result.tools.map((t) => t.name);
    assert.deepEqual(names, require('../manifest.json').tools.map((t) => t.name));
    assert.equal((await x.call('no/such')).error.code, -32601);
    assert.equal((await x.call('constructor')).error.code, -32601);
    assert.equal((await x.tool('presence_pause', { minutes: -1 })).isError, true);
    await x.quit();
  },
  'chat, then a Code session, without leaking the project name': async () => {
    const h = home('card'); const d = fakeDiscord(h); const x = extension(h);
    await until('chat card', () => d.last()?.details === 'Using Claude Desktop');
    assert.equal(d.handshakes[0].client_id, '123456789012345678');
    assert.equal(d.last().assets, undefined);
    assert.equal(d.last().name, 'Claude Desktop');
    const add = transcript(h, '/home/a/secret-client');
    add({ type: 'user', message: { role: 'user', content: 'SECRET' } },
      reply('m1', { input_tokens: 1000, output_tokens: 1, cache_creation_input_tokens: 400, cache_read_input_tokens: 9_000_000 }),
      reply('m1', { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 400, cache_read_input_tokens: 9_000_000 }));
    await until('code card', () => d.last()?.state === 'Opus 4.1 · 1.5k tokens');
    assert.equal(d.last().details, 'Thinking with Claude');
    add(reply('m1', { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 400 }, { content: TOOL }));
    await until('tool use', () => d.last()?.details === 'Running commands with Claude');
    add(reply('m2', { input_tokens: 500, output_tokens: 0 }, { stop_reason: 'end_turn' }));
    await until('turn finished', () => d.last()?.details === 'Reviewing with Claude' && d.last().state === 'Opus 4.1 · 2k tokens');
    assert.doesNotMatch(JSON.stringify(d.cards), /secret/i);
    await x.quit(); await until('card cleared on exit', () => d.last() === null); await d.stop();
  },
  'project name and image when turned on': async () => {
    const h = home('project'); const d = fakeDiscord(h);
    transcript(h, '/home/a/toko')(reply('m', { input_tokens: 10 }, { content: TOOL }));
    const x = extension(h, { PRESENCE_SHOW_PROJECT: 'true', PRESENCE_SHOW_TOKENS: 'false', PRESENCE_LARGE_IMAGE: 'logo', PRESENCE_TITLE: 'Other Title' });
    await until('project name', () => d.last()?.details === 'Running commands in toko');
    assert.equal(d.last().state, 'Opus 4.1');
    assert.equal(d.last().name, 'Other Title');
    assert.deepEqual(d.last().assets, { large_image: 'logo', large_text: 'Other Title' });
    await x.quit(); await d.stop();
  },
  'the image follows the status': async () => {
    const h = home('image'); const d = fakeDiscord(h); const x = extension(h, { PRESENCE_LARGE_IMAGE: 'https://x.dev/gifs' });
    const shows = (name) => until(name, () => d.last()?.assets?.large_image === `https://x.dev/gifs/${name}.gif`);
    await shows('chat');
    const add = transcript(h, '/a/b');
    const says = (line) => assert.equal(d.last().details, line);
    add(PROMPT); await shows('thinking'); says('Thinking with Claude');
    add(reply('m1', { input_tokens: 10 }, { content: TOOL })); await shows('working'); says('Running commands with Claude');
    add(RESULT); await sleep(250); assert.match(d.last().assets.large_image, /working/); // still the same turn
    add(reply('m2', { input_tokens: 10 }, { stop_reason: 'end_turn' })); await shows('waiting'); says('Reviewing with Claude');
    add(PROMPT); await shows('thinking'); // a new prompt doesn't inherit "working"
    add({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }); await shows('waiting');
    fs.rmSync(path.join(h, '.claude/projects/-x/session.jsonl'));
    const old = transcript(h, '/a/b', 'older'); const ago = new Date(Date.now() - 180_000).toISOString();
    old({ ...reply('m3', { input_tokens: 10 }, { stop_reason: 'end_turn' }), timestamp: ago }); await shows('idle'); says('Taking a break');
    await x.quit(); await d.stop();
  },
  'an old session is not active': async () => {
    const h = home('old'); const d = fakeDiscord(h);
    transcript(h, '/a/b')(reply('m', { input_tokens: 10 }));
    const old = new Date(Date.now() - 3600_000);
    fs.utimesSync(path.join(h, '.claude/projects/-x/session.jsonl'), old, old);
    const x = extension(h);
    await until('chat card', () => d.last()); await sleep(300);
    assert.equal(d.last().details, 'Using Claude Desktop');
    await x.quit(); await d.stop();
  },
  'hide, show, custom text': async () => {
    const h = home('tool'); const d = fakeDiscord(h); const x = extension(h);
    await until('card', () => d.last());
    await x.tool('presence_pause', {}); await until('hidden', () => d.last() === null);
    assert.equal(JSON.parse((await x.tool('presence_status')).content[0].text).paused, true);
    await x.tool('presence_resume', {}); await until('shown', () => d.last());
    await x.tool('presence_set_text', { text: 'Tweaking shaders' }); await until('text', () => d.last()?.details === 'Tweaking shaders');
    await x.tool('presence_set_text', { text: '' }); await until('automatic', () => d.last()?.details === 'Using Claude Desktop');
    await x.quit(); await d.stop();
  },
  'two processes share one card and the second takes over': async () => {
    const h = home('two'); const d = fakeDiscord(h); const a = extension(h);
    await until('card', () => d.last()); const b = extension(h); await b.call('ping'); await sleep(400);
    assert.equal(d.open, 1);
    await b.tool('presence_pause', {}); await until('second process can hide it', () => d.last() === null);
    await b.tool('presence_resume', {}); await until('shown', () => d.last());
    await a.quit(); await until('second process takes over', () => d.handshakes.length === 2 && d.open === 1 && d.last());
    await b.quit(); await d.stop();
  },
  'the chat timer starts over after the computer sleeps': async () => {
    if (process.platform === 'win32') return; // no way to suspend a process there
    const h = home('sleep'); const d = fakeDiscord(h); const x = extension(h, { PRESENCE_SLEEP_MS: '600' });
    const before = await until('card', () => d.last()?.timestamps.start);
    x.kill('SIGSTOP'); await sleep(1000); x.kill('SIGCONT');
    await until('a later start', () => d.last().timestamps.start >= before + 900);
    await x.quit(); await d.stop();
  },
  'Discord opens late and restarts': async () => {
    const h = home('late'); const x = extension(h); await sleep(300);
    assert.match(JSON.parse((await x.tool('presence_status')).content[0].text).error, /Can't find the Discord/);
    let d = fakeDiscord(h); await until('connected', () => d.last()); await d.stop();
    d = fakeDiscord(h); await until('reconnected', () => d.last()); await x.quit(); await d.stop();
  },
  'a wrong Application ID is explained': async () => {
    const h = home('id'); const d = fakeDiscord(h, { reject: true }); const x = extension(h);
    let s; await until('error', () => { s = null; try { s = JSON.parse(fs.readFileSync(path.join(h, '.claude-presence/active.json'))).error; } catch {} return /Invalid Client ID/.test(s || ''); });
    await x.quit(); await d.stop();
    const y = extension(home('id2'), { PRESENCE_CLIENT_ID: 'abc' }); await sleep(300);
    assert.match(JSON.parse((await y.tool('presence_status')).content[0].text).error, /Application ID is not valid/);
    await y.quit();
  },
};

(async () => {
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); console.log(`ok    ${name}`); }
    catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message}`); }
  }
  for (const c of children) c.kill();
  fs.rmSync(root, { recursive: true, force: true });
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
