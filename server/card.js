'use strict';
// WHAT THE CARD SAYS. Edit this file to change the wording.
//
// On Discord:
//   name             = the title, from the "Card title" setting
//   details          = first line
//   state            = second line
//   timestamps.start = the running timer
const { imageFor } = require('./image.js');

// First line during a Claude Code session: [with the project name, without it]
const SESSION_LINES = {
  thinking: ['Thinking in', 'Thinking with Claude'],
  working: ['Coding in', 'Coding with Claude'],
  waiting: ['Reviewing in', 'Reviewing with Claude'],
  idle: ['Idle in', 'Taking a break'],
};

function buildCard({ session, startedAt, customText, config }) {
  const status = session ? session.status : 'chat';
  const card = session ? codeCard(session, config) : chatCard(startedAt);

  card.name = config.title;
  if (customText) card.details = customText;
  const image = imageFor(status, config.largeImage);
  if (image) card.assets = { large_image: image };

  for (const key of ['name', 'details', 'state']) {
    card[key] = fit(card[key]);
    if (!card[key]) delete card[key];
  }
  return card;
}

// Regular chat: Claude Desktop doesn't tell extensions the model or the content.
function chatCard(startedAt) {
  return {
    details: 'Using Claude Desktop',
    timestamps: { start: startedAt },
  };
}

// A Claude Code session is active (Code tab, terminal or IDE).
function codeCard(session, config) {
  const [inProject, plain] = SESSION_LINES[session.status];
  const info = [];
  if (session.model) info.push(prettyModel(session.model));
  if (config.showEffort && session.effort) info.push(`${session.effort} effort`);
  if (config.showTokens && session.tokens) info.push(`${prettyNumber(session.tokens)} tokens`);
  return {
    details: config.showProject && session.project
      ? `${inProject} ${session.project}`
      : plain,
    state: info.join(' · '),
    timestamps: { start: session.startedAt },
  };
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
