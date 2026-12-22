'use strict';
// WHAT THE CARD SAYS. Edit this file to change the wording.
//
// On Discord:
//   name             = the title, from the "Card title" setting
//   details          = first line
//   state            = second line
//   timestamps.start = the running timer
//   assets           = the big image, the small status icon, and their hover texts
//   buttons          = links under the card (Discord hides them from you, others see them)
const { imageFor } = require('./image.js');

// First line during a Claude Code session: [with the project name, without it]
const SESSION_LINES = {
  thinking: ['Thinking in', 'Thinking with Claude'],
  working: ['Coding in', 'Coding with Claude'],
  waiting: ['Reviewing in', 'Reviewing with Claude'],
  idle: ['Idle in', 'Taking a break'],
};

// While working, the first line says what Claude is doing. File names and commands are never shown.
const ACTIVITY_LINES = {
  edit: ['Editing files in', 'Editing files with Claude'],
  read: ['Reading files in', 'Reading files with Claude'],
  search: ['Searching files in', 'Searching files with Claude'],
  run: ['Running commands in', 'Running commands with Claude'],
  web: ['Browsing the web for', 'Browsing the web with Claude'],
  background: ['Running a background task in', 'Running a background task'],
  agent: ['Running subagents in', 'Running subagents with Claude'],
};

// Hover text of the small icon
const STATUS_LABELS = { chat: 'Chatting', thinking: 'Thinking', working: 'Working', waiting: 'Your turn', idle: 'Idle' };

function buildCard({ session, startedAt, playtime = 0, customText, config }) {
  const status = session ? session.status : 'chat';
  const card = session ? codeCard(session, config) : chatCard(startedAt, playtime);

  card.name = config.title;
  if (customText) card.details = customText;
  const image = imageFor(status, config.largeImage);
  if (image) {
    card.assets = { large_image: image, large_text: fit(session ? sessionTotals(session, config) : config.title) };
    const icon = imageFor(status, config.statusIcon, 'png');
    if (icon) Object.assign(card.assets, { small_image: icon, small_text: STATUS_LABELS[status] });
    if (!card.assets.large_text) delete card.assets.large_text;
  }
  if (session?.github) card.buttons = [{ label: 'View on GitHub', url: session.github }];

  for (const key of ['name', 'details', 'state']) {
    card[key] = fit(card[key]);
    if (!card[key]) delete card[key];
  }
  return card;
}

// Regular chat: Claude Desktop doesn't tell extensions the model or the content.
// Discord can't show a paused timer, so the playtime is written out until you're back.
function chatCard(startedAt, playtime) {
  if (playtime >= 60_000) return { details: 'Using Claude Desktop', state: `Playtime ${prettyTime(playtime)}` };
  return {
    details: 'Using Claude Desktop',
    timestamps: { start: startedAt },
  };
}

// A Claude Code session is active (Code tab, terminal or IDE).
function codeCard(session, config) {
  const [inProject, plain] = (session.status === 'working' && config.showActivity && ACTIVITY_LINES[session.activity]) || SESSION_LINES[session.status];
  const info = [];
  if (session.model) info.push(prettyModel(session.model));
  if (config.showEffort && session.effort) info.push(`${session.effort} effort`);
  if (config.showTokens && session.tokens) info.push(`${prettyNumber(session.tokens)} tokens`);
  const line = config.showProject && session.project ? `${inProject} ${session.project}` : plain;
  return {
    details: session.running > 1 ? `${line} (1 of ${session.running})` : line,
    state: info.join(' · '),
    timestamps: { start: session.startedAt },
  };
}

// Hover text of the big image: "This session: 24 prompts · 3.8M tokens"
function sessionTotals(session, config) {
  const totals = [];
  if (session.prompts) totals.push(`${session.prompts} prompt${session.prompts === 1 ? '' : 's'}`);
  if (config.showTokens && session.tokens) totals.push(`${prettyNumber(session.tokens)} tokens`);
  return totals.length ? `This session: ${totals.join(' · ')}` : config.title;
}

// claude-opus-4-1-20250805 -> Opus 4.1, claude-3-5-sonnet-20241022 -> Sonnet 3.5
function prettyModel(id) {
  let m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(id);
  if (m) return `${capital(m[1])} ${m[2]}${m[3] ? '.' + m[3] : ''}`;
  m = /^claude-(\d{1,2})(?:-(\d{1,2}))?-([a-z]+)/.exec(id);
  if (m) return `${capital(m[3])} ${m[1]}${m[2] ? '.' + m[2] : ''}`;
  return id;
}

function prettyNumber(n) {
  if (n < 1000) return String(n);
  if (n < 999_500) return `${trim(n / 1000)}k`;
  return `${trim(n / 1_000_000)}M`;
}

function prettyTime(ms) {
  const minutes = Math.floor(ms / 60_000);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ');
}

const trim = (n) => (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toString();
const capital = (s) => s[0].toUpperCase() + s.slice(1);

// Discord rejects text outside 2-128 characters.
function fit(text) {
  const chars = [...String(text || '').replace(/\s+/g, ' ').trim()];
  if (chars.length < 2) return '';
  let out = chars.length > 128 ? chars.slice(0, 127).join('') + '…' : chars.join('');
  while (out.length > 128) out = [...out].slice(0, -2).join('') + '…'; // an emoji counts as more than one
  return out;
}

module.exports = { buildCard, prettyModel, prettyNumber, fit };
