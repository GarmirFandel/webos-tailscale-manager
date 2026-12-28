/*
 * Known vulnerabilities of Tailscale versions, from Tailscale itself:
 * its security bulletins feed (which version fixed what) and, for the
 * running version, the "urgent security update" flag its servers send.
 *
 * Only bulletins that say in which client version they were fixed count,
 * and not those about software that does not run on a TV. When the feed
 * cannot be read nothing is flagged: `known` is false.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var updater = require('./updater');

var FEED_URL = 'https://tailscale.com/security-bulletins/index.xml';
var CACHE_FILE = '/var/lib/tailscale-manager/bulletins.json';
var WAIT_MS = 10000;
var CACHE_MS = 12 * 60 * 60 * 1000;
// In the first sentence of the bulletin: not for this client.
var NOT_ON_TV = /kubernetes|grafana|libtailscale|tssentineld|tsrecorder|macos|\bios\b|windows|android|freebsd/i;
var FIXED_IN = /fixed in (?:Tailscale )?(?:version )?v?(\d+\.\d+\.\d+)/i;

var cache = null; // { at, list: [{ id, fixed }] }

function decode(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
}

function parseFeed(xml) {
  var items = String(xml).split('<item>').slice(1);
  if (!items.length) throw new Error('Unexpected answer from tailscale.com');
  return items.map(function (item) {
    var id = (/<title>\s*(TS-\d+-\d+)/.exec(item) || [])[1];
    var html = (/<description>([\s\S]*?)<\/description>/.exec(item) || [])[1] || '';
    var text = decode(decode(html).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
    var fixed = (FIXED_IN.exec(text) || [])[1];
    var summary = text.split(/What happened/i)[0];
    return id && fixed && !NOT_ON_TV.test(summary) ? { id: id, fixed: fixed } : null;
  }).filter(Boolean);
}

function readCache() {
  if (cache) return cache;
  try {
    var c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (Array.isArray(c.list)) cache = c;
  } catch (e) { /* none yet */ }
  return cache;
}

function bulletins(force) {
  var c = readCache();
  if (c && !force && Date.now() - c.at < CACHE_MS && Date.now() >= c.at) return Promise.resolve(c.list);
  var fetched = updater.httpsGet(FEED_URL).then(function (xml) {
    cache = { at: Date.now(), list: parseFeed(xml) };
    try {
      if (!fs.existsSync(path.dirname(CACHE_FILE))) fs.mkdirSync(path.dirname(CACHE_FILE));
      fs.writeFileSync(CACHE_FILE + '.tmp', JSON.stringify(cache));
      fs.renameSync(CACHE_FILE + '.tmp', CACHE_FILE);
    } catch (e) { /* no root: memory only */ }
    return cache.list;
  });
  // Offline or slow: the last known ones. The app waits for this answer.
  return Promise.race([fetched, new Promise(function (r, reject) {
    setTimeout(function () { reject(new Error('timeout')); }, WAIT_MS);
  })]).catch(function () { return c ? c.list : null; });
}

// { known, vulnerable, ids, fixed } for one version; `fixed` is the first
// version without any of them.
function assess(version, list, urgent) {
  var hits = version && list ? list.filter(function (b) { return updater.compareVersions(version, b.fixed) < 0; }) : [];
  return {
    known: !!list || !!urgent,
    vulnerable: hits.length > 0 || !!urgent,
    ids: hits.map(function (b) { return b.id; }),
    fixed: hits.reduce(function (max, b) { return !max || updater.compareVersions(b.fixed, max) > 0 ? b.fixed : max; }, '')
  };
}

module.exports = { bulletins: bulletins, assess: assess, parseFeed: parseFeed };
