/* src/cache/menu.js — the storefront menu as the exact JSON string that will be
   sent, plus its weak ETag. One process, so a module-level object is enough;
   better-sqlite3 is synchronous, so invalidate() inside the write handler is
   already ordered before any later GET can read this. */
const crypto = require('crypto');

const TTL_MS = Number(process.env.MENU_CACHE_TTL_MS || 5 * 60 * 1000);

let entry = null; // { body, etag, at }

const etagOf = (body) => 'W/"' + crypto.createHash('sha1').update(body).digest('base64') + '"';

function get() {
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) { entry = null; return null; }
  return entry;
}

function set(body) {
  entry = { body, etag: etagOf(body), at: Date.now() };
  return entry;
}

function invalidate() {
  entry = null;
}

module.exports = { get, set, invalidate, TTL_MS };