'use strict';
// The "Hidden projects" setting: folder names, separated by commas. `*` matches
// anything. A name hides that folder and everything inside it.

function parseHidden(setting) {
  return (setting || '').split(',').map((name) => name.trim()).filter(Boolean).map((name) => {
    const pattern = name.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp(`^${pattern}$`, 'i');
  });
}

// `places` are paths and links; any part of them can match.
function isHidden(hidden, ...places) {
  const names = places.flatMap((place) => (place || '').split(/[\\/]+/)).filter(Boolean);
  return hidden.some((pattern) => names.some((name) => pattern.test(name)));
}

module.exports = { parseHidden, isHidden };
