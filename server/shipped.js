'use strict';
// Spots a commit or push that Claude made. Only the kind is kept, never the command.

// Finds `git push` or `git commit` where a command can start, so not inside a
// message or other quoted text.
const GIT = /(?:^|[;&|(\n])\s*(?:\w+=\S*\s+)*git((?:\s+-[cC]\s+\S+|\s+--[\w-]+(?:=\S+)?)*)\s+(push|commit)\b([^;&|\n]*)/g;

function gitCommand(command) {
  if (typeof command !== 'string') return null;
  const bare = command
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2(?=\s|\)|$)/g, '""')
    .replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, '""');
  let found = null;
  for (const [, , kind, options] of bare.matchAll(GIT)) {
    if (/\s(--dry-run|--delete|-d)\b/.test(options)) continue;
    if (kind === 'push') return 'push';
    found = 'commit';
  }
  return found;
}

// A pipe can hide a failure, so the output is checked too.
function worked(result) {
  if (result.is_error) return false;
  const content = Array.isArray(result.content) ? result.content.map((b) => b?.text || '').join('\n') : String(result.content || '');
  return !/^\s*(error|fatal):|\[rejected\]|\[remote rejected\]|Everything up-to-date|nothing to commit|no changes added|nothing added to commit|running in (the )?background/im.test(content);
}

module.exports = { gitCommand, worked };
