'use strict';
const { version } = require('../package.json');
const { Discord } = require('./discord.js');
const { Locations } = require('./locate.js');
const { Transcripts } = require('./transcript.js');
const { buildCard } = require('./card.js');
const { githubUrl } = require('./github.js');
const { serve } = require('./mcp.js');
const store = require('./store.js');

// stdout carries the MCP protocol, so logs go to stderr.
const log = (msg) => process.stderr.write(`[claude-presence] ${msg}\n`);

// An empty optional setting arrives as the literal text "${user_config.x}".
const env = (key) => {
  const v = (process.env[key] || '').trim();
  return v && !v.startsWith('${') ? v : null;
};
const config = {
  clientId: env('PRESENCE_CLIENT_ID'),
  title: env('PRESENCE_TITLE') || 'Claude Desktop',
  showProject: env('PRESENCE_SHOW_PROJECT') === 'true',
  showActivity: env('PRESENCE_SHOW_ACTIVITY') !== 'false',
  showGithub: env('PRESENCE_SHOW_GITHUB') === 'true',
  showEffort: env('PRESENCE_SHOW_EFFORT') !== 'false',
  showTokens: env('PRESENCE_SHOW_TOKENS') !== 'false',
  largeImage: env('PRESENCE_LARGE_IMAGE'),
  statusIcon: env('PRESENCE_STATUS_ICON'),
  claudeDir: env('PRESENCE_CLAUDE_DIR'), // null = find it
};

const TICK_MS = Number(env('PRESENCE_TICK_MS')) || 3_000;
const GAP_MS = Number(env('PRESENCE_GAP_MS')) || 5_000;      // Discord allows about 5 changes in 20 seconds
const RETRY_MS = Number(env('PRESENCE_RETRY_MS')) || 15_000;

const validId = /^\d{15,22}$/.test(config.clientId || '');
const idError = 'The Application ID is not valid. It should be numbers only, from the General Information page of the Discord Developer Portal.';
const discord = new Discord(config.clientId, { log });
const transcripts = new Transcripts(new Locations({ chosen: config.claudeDir }), store.playtime);
const SLEEP_MS = Number(env('PRESENCE_SLEEP_MS')) || 10 * 60_000;
let startedAt = Date.now();

let shown;            // last card sent on this connection, as JSON; undefined = none yet
let sentAt = 0;
let retryAt = 0;
let stopping = false;
let status = null;
let source = null;

async function tick() {
  const mine = store.claim({
    connected: discord.ready,
    status,
    source,
    error: validId ? discord.error : idError,
    card: discord.ready && shown ? JSON.parse(shown) : null,
  });
  if (!mine) {
    if (discord.ready) await discord.close();
    shown = undefined;
    return;
  }
  if (!validId) return;

  if (!discord.ready) {
    shown = undefined;
    if (Date.now() < retryAt) return;
    retryAt = Date.now() + RETRY_MS;
    if (!(await discord.connect())) return;
  }

  const { paused, text } = store.prefs();
  const session = paused ? null : await transcripts.active();
  status = paused ? null : session?.status || 'chat';
  source = session?.source || null;
  if (session && config.showGithub) session.github = await githubUrl(session.folder);
  const card = paused ? null : buildCard({ session, startedAt, playtime: transcripts.playtime?.total, customText: text, config });
  const next = JSON.stringify(card);
  if (next === shown || (shown === undefined && !card)) return;
  if (card && Date.now() - sentAt < GAP_MS) return;           // hiding the card never waits
  if (discord.setActivity(card)) { shown = next; sentAt = Date.now(); }
}

async function loop() {
  while (!stopping) {
    try { await tick(); } catch (e) { log(e.stack || e.message); }
    const before = Date.now();
    await new Promise((r) => setTimeout(r, TICK_MS));
    // A pause this long means the computer slept, so the chat timer starts over.
    if (Date.now() - before > SLEEP_MS) startedAt = Date.now();
  }
}

async function stop() {
  if (stopping) return;
  stopping = true;
  try { await discord.close(); store.release(); } catch { /* exit anyway */ }
  process.exit(0);
}

const until = (minutes, fallback) => {
  if (minutes === undefined) return fallback;
  if (!(Number(minutes) > 0)) throw new Error('minutes must be greater than 0.');
  return Date.now() + Number(minutes) * 60_000;
};
const minutes = (description) => ({ type: 'number', exclusiveMinimum: 0, description });

serve({
  name: 'claude-presence',
  version,
  onClose: stop,
  tools: [
    {
      name: 'presence_status',
      description: 'Check whether the Discord card is connected and what it currently shows.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { title: 'Presence status', readOnlyHint: true },
      run: () => {
        const s = store.status();
        const p = store.prefs();
        const start = s?.card?.timestamps?.start;
        return JSON.stringify({
          version,
          connected: !!s?.connected,
          paused: p.paused,
          customText: p.text,
          error: s?.error || null,
          status: s?.status || null,
          sessionFoundIn: s?.source || null,
          timerMinutes: start ? Math.round((Date.now() - start) / 60_000) : null,
          card: s?.card || null,
        }, null, 2);
      },
    },
    {
      name: 'presence_set_text',
      description: 'Replace the first line of the public Discord card with custom text. Use only when the user asks for it. Send an empty text to go back to automatic.',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', maxLength: 128 }, minutes: minutes('How long to keep it. Default 240.') },
        required: ['text'],
      },
      annotations: { title: 'Set presence text', readOnlyHint: false, destructiveHint: false },
      run: ({ text, minutes: m }) => {
        const clean = String(text || '').trim();
        store.setPrefs({ text: clean || null, textUntil: until(m, Date.now() + 240 * 60_000) });
        return clean ? `The card will show: ${clean}` : 'The card text is automatic again.';
      },
    },
    {
      name: 'presence_pause',
      description: 'Hide the Discord card, for a number of minutes or until resumed.',
      inputSchema: { type: 'object', properties: { minutes: minutes('Leave out to hide until resumed.') } },
      annotations: { title: 'Hide presence', readOnlyHint: false, destructiveHint: false },
      run: ({ minutes: m }) => {
        store.setPrefs({ pausedUntil: until(m, null) });
        return m === undefined ? 'The card is hidden until you resume it.' : `The card is hidden for ${m} minutes.`;
      },
    },
    {
      name: 'presence_resume',
      description: 'Show the Discord card again after it was hidden.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { title: 'Show presence', readOnlyHint: false, destructiveHint: false },
      run: () => { store.setPrefs({ pausedUntil: 0 }); return 'The card is visible again.'; },
    },
    {
      name: 'presence_reset_timer',
      description: 'Start the playtime on the Discord card over from zero. Use only when the user asks for it. This cannot be undone.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { title: 'Reset playtime', readOnlyHint: false, destructiveHint: true },
      run: () => { store.playtime.save({ total: 0, until: Date.now() }); return 'The playtime starts over from zero.'; },
    },
  ],
});

process.on('SIGTERM', stop);
process.on('SIGINT', stop);
loop();
