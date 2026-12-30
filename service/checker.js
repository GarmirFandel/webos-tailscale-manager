/*
 * Background check for new Tailscale versions, with a TV notification.
 *
 * A boot script in Homebrew Channel's init.d (installed by this service)
 * runs a small shell loop that calls backgroundCheck() every hour. The
 * service checks pkgs.tailscale.com at most once a day (wall-clock, so it
 * also works on TVs that mostly sleep instead of rebooting). News wait for
 * the next time the TV is turned on, not to interrupt who is watching, and
 * are notified only once. If the app is uninstalled, the loop stops
 * and the boot script deletes itself at the next boot.
 *
 * Node 8 on the TV: keep the syntax ES2017-safe.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');
var https = require('https');
var urlLib = require('url');
var pkg = require('./package.json');
var i18n = require('./i18n');

var APP_ID = 'com.github.garmirfandel.tailscale';
var SERVICE_ID = APP_ID + '.service';
var BOOT_SCRIPT = '/var/lib/webosbrew/init.d/tailscale-manager';
var PID_FILE = '/tmp/tailscale-manager-checker.pid';
var SETTINGS_DIR = '/var/lib/tailscale-manager';
var SETTINGS_FILE = SETTINGS_DIR + '/settings.json';
var VERSION_FILE = '/tmp/tailscale-manager-checker.version';
// A TV that is never turned off gets the notification anyway, after this.
var SHOW_ANYWAY_MS = 3 * 24 * 60 * 60 * 1000;
var CHECK_EVERY_MS = 20 * 60 * 60 * 1000; // "daily", with some slack
// Only the system's own callers may create alerts with buttons; Homebrew
// Channel uses the same identity for its own alerts.
var ALERT_CALLER = 'com.webos.service.secondscreen.gateway';
// Our Homebrew Channel repository, and Homebrew Channel's official one.
// When the app is in the official repository its version there counts, so
// the notice does not come before Homebrew Channel can install the update.
var REPO_URL = 'https://raw.githubusercontent.com/GarmirFandel/webos-tailscale-manager/hbchannel-repo/apps.json';
var OFFICIAL_REPO_URL = 'https://repo.webosbrew.org/api/apps.json';
var HBCHANNEL_ID = 'org.webosbrew.hbchannel';
var APP_CACHE_MS = 6 * 60 * 60 * 1000;

// The hourly loop ships in the service as update-check.sh; init.d gets a
// symlink to it (as Homebrew Channel's guidelines ask). Once the app is
// uninstalled the link points nowhere and run-parts skips it.
var CHECK_SCRIPT = require('path').join(__dirname, 'update-check.sh');

// --- Settings (kept outside the app folder, which reinstalls replace) ---

// language: 'auto' (the TV's) or one of i18n.LANGS, chosen in the app.
// pendingSince: news found, not notified yet.
// newsSeen: the app version whose release notes were last shown.
var DEFAULTS = {
  notify: true, lastCheck: null, pendingSince: null, notifiedVersion: null,
  notifiedSecurity: null, appNotifiedVersion: null, language: 'auto',
  exitAutoOff: false, showNews: true, newsSeen: null
};

function loadSettings() {
  var s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch (e) { /* defaults */ }
  return Object.assign({}, DEFAULTS, s);
}

function saveSettings(s) {
  if (!fs.existsSync(SETTINGS_DIR)) fs.mkdirSync(SETTINGS_DIR);
  fs.writeFileSync(SETTINGS_FILE + '.tmp', JSON.stringify(s, null, 2));
  fs.renameSync(SETTINGS_FILE + '.tmp', SETTINGS_FILE);
}

// --- Boot script and loop ---

function loopRunning() {
  try {
    process.kill(Number(fs.readFileSync(PID_FILE, 'utf8').trim()), 0);
    return true;
  } catch (e) { return false; }
}

// Called at service start when running as root: links the boot script
// (replacing the plain file older versions wrote) and starts the loop now,
// so no reboot is needed.
function ensureInstalled() {
  if (process.getuid() !== 0) return;
  try {
    fs.chmodSync(CHECK_SCRIPT, 493); // 0755, needed by run-parts
    var st = null;
    try { st = fs.lstatSync(BOOT_SCRIPT); } catch (e) { /* missing */ }
    var linked = st && st.isSymbolicLink() && fs.readlinkSync(BOOT_SCRIPT) === CHECK_SCRIPT;
    if (!linked) {
      // A loop started by an older version (another app id) would keep the
      // pid file: stop it, ours takes over.
      if (st && loopRunning()) {
        try { process.kill(Number(fs.readFileSync(PID_FILE, 'utf8').trim())); } catch (e) { /* gone */ }
        try { fs.unlinkSync(PID_FILE); } catch (e) { /* gone */ }
      }
      if (st) fs.unlinkSync(BOOT_SCRIPT);
      fs.symlinkSync(CHECK_SCRIPT, BOOT_SCRIPT);
    }
    // After an update of the app the loop still runs the old script (which
    // writes its version here): replace it.
    var version = '';
    try { version = fs.readFileSync(VERSION_FILE, 'utf8').trim(); } catch (e) { /* older app */ }
    if (version !== pkg.version && loopRunning()) {
      try { process.kill(Number(fs.readFileSync(PID_FILE, 'utf8').trim())); } catch (e) { /* gone */ }
      try { fs.unlinkSync(PID_FILE); } catch (e) { /* gone */ }
    }
    if (!loopRunning()) {
      var child = childProcess.spawn('/bin/sh', [CHECK_SCRIPT, 'now'], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch (e) {
    console.error('Cannot install the update check: ' + e.message);
  }
}

// --- Tailscale Manager's own updates ---

function getJson(url) {
  return new Promise(function (resolve, reject) {
    // Node 8: no https.get(url, options, callback).
    var opts = urlLib.parse(url);
    opts.headers = { 'User-Agent': 'tailscale-manager/' + pkg.version };
    var req = https.get(opts, function (res) {
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); }
      });
    });
    req.setTimeout(20000, function () { req.abort(); reject(new Error('The repository did not answer in time')); });
    req.on('error', reject);
  });
}

function newer(a, b) {
  var x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (var i = 0; i < 3; i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

var appCache = null;

function appUpdate(force) {
  if (!force && appCache && Date.now() - appCache.at < APP_CACHE_MS) return Promise.resolve(appCache.result);
  function versionIn(repo) {
    var entry = ((repo && repo.packages) || []).filter(function (p) { return p.id === APP_ID; })[0];
    return entry && entry.manifest ? entry.manifest.version : null;
  }
  return Promise.all([
    getJson(OFFICIAL_REPO_URL).catch(function () { return null; }),
    getJson(REPO_URL).catch(function (err) { return { error: err }; })
  ]).then(function (r) {
    var latest = versionIn(r[0]) || versionIn(r[1]);
    if (!latest && r[1] && r[1].error) throw r[1].error;
    var result = {
      installed: pkg.version,
      latest: latest,
      updateAvailable: !!latest && newer(latest, pkg.version),
      checkedAt: new Date().toISOString()
    };
    appCache = { at: Date.now(), result: result };
    return result;
  });
}

// --- Notifications ---

// In the language chosen in the app (the TV's by default). Short button
// labels: longer ones scroll inside the button.
function alertFor(title, text, vars, launch) {
  return alertWith(title, text, vars, function (t) {
    return [
      { label: t('open'), onclick: 'luna://com.webos.applicationManager/launch', params: launch },
      { label: t('later') }
    ];
  });
}

// The exit node in use is offline: `off` when it was turned off already.
// The button opens the app, which turns it off: webOS drops calls from a
// notification to our own service.
function notifyExitNode(name, off) {
  return alertWith('exitTitle', off ? 'exitOffText' : 'exitText', { name: name }, function (t) {
    return off ? [{ label: t('ok') }] : [
      { label: t('exitStop'), onclick: 'luna://com.webos.applicationManager/launch',
        params: { id: APP_ID, params: { action: 'exit-off' } } },
      { label: t('exitKeep') }
    ];
  });
}

function alertWith(title, text, vars, buttons) {
  return i18n.resolve(loadSettings().language).then(function (lang) {
    var t = i18n.notifyTexts(lang);
    return createAlert({
      sourceId: APP_ID,
      message: '<b>' + esc(t(title)) + '</b><br/>' + esc(t(text, vars)),
      buttons: buttons(t)
    });
  });
}

function esc(s) {
  return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; });
}

function notify(update) {
  return alertFor('tsTitle', 'tsText', update, { id: APP_ID, params: { action: 'update' } });
}

function notifySecurity(update) {
  return alertFor('secTitle', 'secText', update, { id: APP_ID, params: { action: 'update' } });
}

// Homebrew Channel cannot be opened on a given app's page: it opens on its list.
function notifyApp(update) {
  return alertFor('appTitle', 'appText', update, { id: HBCHANNEL_ID });
}

function createAlert(params) {
  return new Promise(function (resolve, reject) {
    childProcess.execFile('luna-send', ['-a', ALERT_CALLER, '-f', '-n', '1',
      'luna://com.webos.notification/createAlert', JSON.stringify(params)], { timeout: 15000 },
    function (err, stdout) {
      if (err) { reject(new Error('Cannot show the notification: ' + err.message)); return; }
      if (/"returnValue"\s*:\s*false/.test(stdout)) { reject(new Error('Notification refused: ' + stdout.trim())); return; }
      resolve();
    });
  });
}

// --- Check ---

// `checkUpdate` comes from service.js. params.test shows a notification even
// when there is nothing new (to try it out); params.force ignores the daily
// limit, the "already notified" memory and the wait for the next power on.
function backgroundCheck(checkUpdate, params) {
  if (params.test === 'app') {
    return appUpdate(false).then(function (app) {
      return notifyApp(app).then(function () { return { notified: true, test: true, app: app }; });
    });
  }
  if (params.test) {
    return checkUpdate(false).then(function (update) {
      return (params.test === 'security' ? notifySecurity : notify)(update)
        .then(function () { return { notified: true, test: true, update: update }; });
    });
  }
  var force = !!params.force;
  var s = loadSettings();
  if (!s.notify && !force) return Promise.resolve({ skipped: 'notifications are off' });
  var now = Date.now();
  var last = s.lastCheck ? Date.parse(s.lastCheck) : 0;
  var since = s.pendingSince ? Date.parse(s.pendingSince) : 0;
  var show = force || !!params.powerOn || (since && now - since > SHOW_ANYWAY_MS);
  var recent = last && now - last < CHECK_EVERY_MS && now >= last;
  if (!force && recent && !(since && show)) {
    return Promise.resolve({ skipped: since ? 'waiting for the TV to be turned on' : 'checked recently', lastCheck: s.lastCheck });
  }

  var result = { checked: true, notified: [] };
  var news = [];  // [{ name, send, done }]
  var failed = false;
  return checkUpdate(true).then(function (update) {
    if (update.latestError) throw new Error(update.latestError);
    s.lastCheck = new Date().toISOString();
    result.update = update;
    var sec = update.security;
    var secKey = update.installed + '/' + (sec && sec.fixed);
    // Also after choosing an older version: that skips only the plain notice.
    if (sec && sec.vulnerable && update.updateAvailable && (force || s.notifiedSecurity !== secKey)) {
      news.push({ name: 'security', send: function () { return notifySecurity(update); },
        done: function () { s.notifiedSecurity = secKey; s.notifiedVersion = update.latest; } });
    } else if (update.updateAvailable && (force || update.latest !== s.notifiedVersion)) {
      news.push({ name: 'tailscale', send: function () { return notify(update); }, done: function () { s.notifiedVersion = update.latest; } });
    }
  }).catch(function (err) { result.error = err.message; failed = true; })
    .then(function () { return appUpdate(true); })
    .then(function (app) {
      result.app = app;
      if (app.updateAvailable && (force || app.latest !== s.appNotifiedVersion)) {
        news.push({ name: 'app', send: function () { return notifyApp(app); }, done: function () { s.appNotifiedVersion = app.latest; } });
      }
    }).catch(function (err) { result.appError = err.message; })
    .then(function () {
      if (!show) return;
      return news.reduce(function (p, n) {
        return p.then(n.send).then(function () { n.done(); n.shown = true; result.notified.push(n.name); })
          .catch(function (err) { result.notifyError = err.message; });
      }, Promise.resolve());
    })
    .then(function () {
      // Offline (e.g. just turned on): what was waiting keeps waiting.
      var left = news.some(function (n) { return !n.shown; }) || (failed && since);
      s.pendingSince = left ? s.pendingSince || new Date().toISOString() : null;
      if (failed && params.powerOn) result.retry = true;
      saveSettings(s);
      return result;
    });
}

// Chosen an older version: do not offer `version` again, only newer ones.
function skipVersion(version) {
  var s = loadSettings();
  s.notifiedVersion = version;
  saveSettings(s);
}

function getSettings() {
  var s = loadSettings();
  return {
    notify: s.notify, lastCheck: s.lastCheck, scheduled: loopRunning(), language: s.language,
    exitAutoOff: s.exitAutoOff, showNews: s.showNews, newsSeen: s.newsSeen
  };
}

function setSettings(params) {
  var s = loadSettings();
  ['notify', 'exitAutoOff', 'showNews'].forEach(function (k) {
    if (typeof params[k] === 'boolean') s[k] = params[k];
  });
  if (typeof params.newsSeen === 'string') s.newsSeen = params.newsSeen;
  if (params.language === 'auto' || i18n.LANGS.indexOf(params.language) >= 0) s.language = params.language;
  saveSettings(s);
  return getSettings();
}

module.exports = {
  notifyExitNode: notifyExitNode,
  skipVersion: skipVersion,
  appUpdate: appUpdate,
  ensureInstalled: ensureInstalled,
  backgroundCheck: backgroundCheck,
  getSettings: getSettings,
  setSettings: setSettings
};
