'use strict';
// The timer on the card: all the time you've worked with Claude Code, across
// every session. It never starts over by itself. Long breaks, such as a night's
// sleep, simply don't add to it.
const LONG_BREAK_MS = 30 * 60_000;     // shorter breaks count, longer ones don't
const FIRST_LOOK_MS = 24 * 3600_000;   // the very first count starts this far back

// `saved` is { total, until }: the time counted so far, and up to when. Only work
// after that is added, so old transcripts can be deleted without losing any.
function countUp(periods, saved, now) {
  let { total } = saved;
  let end = null;
  const recent = periods
    .filter((p) => p[1] > saved.until && p[0] <= now)
    .map((p) => [Math.max(p[0], saved.until), Math.min(p[1], now)])
    .sort((a, b) => a[0] - b[0]);
  for (const [from, to] of recent) {
    // Sessions that ran side by side count once.
    if (end === null || from - end > LONG_BREAK_MS) total += to - from;
    else if (to > end) total += to - end;
    end = Math.max(end ?? to, to);
  }
  const endedAt = end ?? saved.until;
  return { total, endedAt, startedAt: endedAt - total };
}

// Keeps the count in memory. The extension itself uses a file, see store.js.
function memory(value = null) {
  return { load: () => value, save: (next) => { value = next; } };
}

module.exports = { countUp, memory, LONG_BREAK_MS, FIRST_LOOK_MS };
