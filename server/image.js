'use strict';
// Turns an image setting into the image for one status.
// Accepts a link to an image, a link to a folder with one file per status, or the name of an
// asset uploaded in the Developer Portal. Uploaded assets can't be animated.

const MAX = 256; // Discord's limit for an image link or asset name

function imageFor(status, setting, extension = 'gif') {
  if (!setting) return null;
  let url;
  try { url = new URL(setting); } catch { return setting.length <= MAX ? setting : null; }
  if (url.protocol !== 'https:') return null;

  // Links copied from GitHub's address bar open a web page, not the file itself.
  const gh = url.hostname === 'github.com' && /^\/([^/]+\/[^/]+)\/(?:blob|tree|raw)\/(.+)$/.exec(url.pathname);
  if (gh) url = new URL(`https://raw.githubusercontent.com/${gh[1]}/${gh[2]}`);

  const last = url.pathname.split('/').pop();
  if (!last.includes('.')) url.pathname = `${url.pathname.replace(/\/$/, '')}/${status}.${extension}`;
  return url.href.length <= MAX ? url.href : null;
}

module.exports = { imageFor };
