/*
 * What's new in the latest versions of this app: the notes of its GitHub
 * releases (they may be corrected after a release), or the CHANGELOG.md in
 * this folder when GitHub cannot be reached.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var updater = require('./updater');
var pkg = require('./package.json');

var RELEASES_URL = 'https://api.github.com/repos/GarmirFandel/webos-tailscale-manager/releases?per_page=30';
var FIRST = '1.0.0'; // the ones before have no notes
var MAX = 10;
var WAIT_MS = 6000;
var CACHE_MS = 10 * 60 * 1000;

var cache = null; // { at, list }

// The installed version and the ones before it, newest first.
function pick(list) {
  return list.filter(function (r) {
    return updater.compareVersions(r.version, FIRST) >= 0 && updater.compareVersions(r.version, pkg.version) <= 0;
  }).sort(function (a, b) { return updater.compareVersions(b.version, a.version); }).slice(0, MAX);
}

// "## 1.2.2 - 2026-12-29" and what follows, up to the next version.
function bundled() {
  var text = '';
  try { text = fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf8'); } catch (e) { /* no notes */ }
  return text.split(/^## /m).slice(1).map(function (s) {
    var m = /^(\d+\.\d+\.\d+)(?: - (\S+))?/.exec(s);
    return m ? { version: m[1], date: m[2] || null, notes: s.slice(s.indexOf('\n') + 1).trim() } : null;
  }).filter(Boolean);
}

function fromGitHub() {
  if (cache && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.list);
  var fetched = updater.httpsGet(RELEASES_URL).then(function (text) {
    var list = JSON.parse(text).filter(function (r) {
      return !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+$/.test(r.tag_name);
    }).map(function (r) {
      var notes = String(r.body || '').replace(/\r/g, '').replace(/^.*Full Changelog.*$/gm, '').trim();
      return { version: r.tag_name.slice(1), date: r.published_at || null, notes: notes };
    });
    cache = { at: Date.now(), list: list };
    return list;
  });
  return Promise.race([fetched, new Promise(function (r, reject) {
    setTimeout(function () { reject(new Error('timeout')); }, WAIT_MS);
  })]);
}

// { installed, releases: [{ version, date, notes (Markdown) }] }
function releases() {
  var own = bundled();
  return fromGitHub().catch(function () { return []; }).then(function (online) {
    // A release without notes yet (just published): our copy.
    var list = online.filter(function (r) { return r.notes; });
    own.forEach(function (r) {
      if (!list.some(function (x) { return x.version === r.version; })) list.push(r);
    });
    return { installed: pkg.version, releases: pick(list) };
  });
}

module.exports = { releases: releases, bundled: bundled };
