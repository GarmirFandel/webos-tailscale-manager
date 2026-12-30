/*
 * Tailscale Manager UI: polls the Luna service and renders the state.
 * Rendering only touches the DOM when the generated HTML changes, so the
 * focused element survives the periodic refresh.
 */
(function () {
  'use strict';

  var PING_COUNT = 10;
  var POLL_MS = 5000;
  var POLL_FAST_MS = 2000;
  var HBCHANNEL_EXEC = 'luna://org.webosbrew.hbchannel.service/exec';
  var APP_MANAGER_LAUNCH = 'luna://com.webos.applicationManager/launch';
  var HBCHANNEL_ID = 'org.webosbrew.hbchannel';
  var KEY_EXPIRY_WARN_DAYS = 14;
  // Health messages nobody can act on from here: /etc is read-only on webOS
  // (DNS configuration), the kernel lacks some iptables targets, and the app
  // never accepts subnet routes (they would cut the TV off its own LAN).
  var WEBOS_HEALTH = /read-only file system|iptables|ip6tables|accept-routes/i;
  var ELEVATE_CMD = '/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/elevate-service com.github.garmirfandel.tailscale.service';

  var state = {
    info: null,
    status: null,
    statusError: null,
    actionError: null,
    // The service did not answer getInfo (cleared once it does).
    serviceError: null,
    // ... because no answer came at all, rather than an error.
    serviceSilent: false,
    // Account active before "Add another account": back to it if that login is abandoned.
    addFromId: null,
    busy: false,
    // Open overlay: null | 'peer' | 'login' | 'logout' | 'update' | 'settings'
    overlay: null,
    // Overlays below the open one ({ overlay, focusKey }), e.g. settings >
    // accounts > log out: closing one returns to the previous.
    stack: [],
    // Accounts on this TV: { currentId, profiles: [{ id, name, tailnet, current }] }
    profiles: null,
    // The login overlay saw a login address (it closes once the login is done).
    loginSawUrl: false,
    // Devices shown: 'all' | 'online' | 'exit'
    peerFilter: loadPref('peerFilter', 'all'),
    // Last ping in the device detail: { id, pending } | { id, result } | { id, error }
    ping: null,
    // Ping test: { id, name, results: [{ ms, how } | { lost: true }], running }
    pingTest: null,
    showQr: false,
    // Tailscale Manager's own update check (Homebrew Channel repository)
    app: null,
    // Versions offered: { loading } | { error } | { installed, latest, versions: [{ version, date, latest }] }
    versions: null,
    // Version waiting for confirmation
    pickVersion: null,
    // Action in progress, shown with a spinner: { key, label }
    pending: null,
    nameSaving: false,
    // Name dialog: 'login' | 'add' | 'rename'
    nameMode: null,
    detailId: null,
    // Element to focus again when the overlay closes.
    returnFocusKey: null,
    // checkUpdate result: { installed, latest, updateAvailable } or { error }
    update: null,
    updateAt: 0,
    // Install/update job from the service: { state, step, progress, error, version }
    job: null,
    // Exit node menu open in the TV card, and the node being switched to.
    exitMenu: false,
    exitTarget: null,
    // What's new: { loading } | { installed, releases: [{ version, date, notes }] },
    // and the version whose notes are open.
    news: null,
    notesVersion: null,
    // Service settings: { notify, scheduled, bootStart, language, exitAutoOff, showNews, newsSeen }
    settings: null,
    // Root access being requested (true at launch until the automatic
    // attempt is over): a quiet note instead of the warning banner.
    elevating: true
  };
  var pollTimer = null;
  var jobTimer = null;
  var UPDATE_RECHECK_MS = 30 * 60 * 1000;

  var $ = function (id) { return document.getElementById(id); };
  var t = I18N.t;
  var th = I18N.html;

  function loadPref(key, def) {
    try { return localStorage.getItem('tsm.' + key) || def; } catch (e) { return def; }
  }
  function savePref(key, value) {
    try { localStorage.setItem('tsm.' + key, value); } catch (e) { /* not kept */ }
  }

  // --- Language: 'auto' (the TV's menu language) or a code of I18N.NAMES.
  // Kept by the app (it works without root) and copied to the service, for
  // the notifications. ---

  function languageChoice() {
    return loadPref('lang', '') || (state.settings && state.settings.language) || 'auto';
  }

  function tvLanguage() {
    return (state.info && state.info.tvLocale) || navigator.language || 'en';
  }

  // Returns true when the language changed.
  function applyLanguage() {
    var c = languageChoice();
    // Until the service tells the TV's language: the one used last time.
    var code = c !== 'auto' ? c : state.info && state.info.tvLocale ? state.info.tvLocale : loadPref('lastLang', '') || tvLanguage();
    var changed = I18N.set(code);
    if (changed) savePref('lastLang', I18N.lang);
    return changed;
  }

  // The service keeps its own copy (it writes the notifications).
  var languageSynced = false;
  function syncLanguage() {
    var mine = loadPref('lang', '');
    var s = state.settings;
    if (!s || !s.language) return;
    // First launch after a reinstall: take the service's choice back.
    if (!mine) { if (s.language !== 'auto') savePref('lang', s.language); return; }
    if (mine !== s.language && isRoot() && !languageSynced) {
      languageSynced = true;
      Luna.service('setSettings', { language: mine }).then(function (res) { state.settings = res; })
        .catch(function () { languageSynced = false; });
    }
  }

  // --- Icons: 24x24 line drawings made of straight lines and circle arcs
  // (exact geometry, no free-hand curves). ---

  // Gear: one closed outline, 8 teeth (inner radius 7.2, tips 9.6), and a hub.
  function gearPath() {
    var pts = [];
    for (var i = 0; i < 8; i++) {
      var a = i * 45;
      [[7.2, a - 14], [9.6, a - 8], [9.6, a + 8], [7.2, a + 14]].forEach(function (p) {
        var t = p[1] * Math.PI / 180;
        pts.push((12 + p[0] * Math.cos(t)).toFixed(2) + ' ' + (12 + p[0] * Math.sin(t)).toFixed(2));
      });
    }
    return 'M' + pts.join(' L') + ' Z M15 12 A3 3 0 1 1 9 12 A3 3 0 1 1 15 12';
  }

  var ICONS = {
    // Power: 270 degree arc (radius 7, open at the top) and a bar.
    power: 'M7.05 7.05 A7 7 0 1 0 16.95 7.05 M12 3 V12',
    download: 'M12 4 V15 M7 10 L12 15 L17 10 M5 20 H19',
    play: 'M8 5 L19 12 L8 19 Z',
    // Circular arrow: 315 degree arc, arrowhead at 45 degrees to its tangent.
    refresh: 'M19 12 A7 7 0 1 1 16.95 7.05 M16.95 3.05 V7.05 H12.95',
    external: 'M14 4 H20 V10 M20 4 L11 13 M18 14 V19 H5 V6 H10',
    close: 'M6 6 L18 18 M18 6 L6 18',
    login: 'M14 4 H19 V20 H14 M4 12 H14 M10 8 L14 12 L10 16',
    logout: 'M10 4 H5 V20 H10 M9 12 H20 M16 8 L20 12 L16 16',
    settings: gearPath(),
    pulse: 'M3 12 H7 L10 5 L14 19 L17 12 H21',
    plus: 'M12 5 V19 M5 12 H19',
    check: 'M5 12 L10 17 L19 7',
    down: 'M5 9 L12 16 L19 9',
    chevron: 'M9 5 L16 12 L9 19',
    chart: 'M4 4 V20 H20 M7 15 L11 10 L14 13 L19 7',
    // Triangle with an exclamation mark (the dot: a zero-length line, round cap).
    warning: 'M12 3 L22 20 H2 Z M12 9 V14 M12 17 V17',
    back: 'M19 12 H5 M11 6 L5 12 L11 18',
    qr: 'M4 4 H10 V10 H4 Z M14 4 H20 V10 H14 Z M4 14 H10 V20 H4 Z M14 14 H16 V16 H14 Z M18 18 H20 V20 H18 Z'
  };

  var BUTTON_ICONS = {
    install: 'download', update: 'download', 'start-daemon': 'play',
    connect: 'power', disconnect: 'power', login: 'login',
    'exit-use': 'external', 'exit-stop': 'close', settings: 'settings',
    logout: 'logout', 'logout-confirm': 'logout',
    'open-hbc': 'external', ping: 'pulse', 'ping-test': 'chart', 'ping-again': 'refresh', qr: 'qr',
    'add-account': 'plus', retry: 'refresh', reauth: 'refresh'
  };

  function icon(name, cls) {
    return ICONS[name] ? '<svg class="icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24"><path d="' + ICONS[name] + '"/></svg>' : '';
  }

  // --- Formatting ---

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function timeAgo(iso) {
    if (!iso) return '';
    var sec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (sec < 90) return t('just now');
    var min = sec / 60;
    if (min < 60) return t('{n} min ago', { n: Math.round(min) });
    var h = min / 60;
    if (h < 36) return t('{n} h ago', { n: Math.round(h) });
    return t('{n} days ago', { n: Math.round(h / 24) });
  }

  function formatDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString(I18N.lang === 'en' ? 'en-GB' : I18N.lang, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function formatBytes(n) {
    if (!n) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB', 'TB'];
    var i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return (n / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + units[i];
  }

  function ipv4(node) { return (node.ips || []).filter(function (ip) { return ip.indexOf(':') < 0; })[0] || ''; }
  function ipv6(node) { return (node.ips || []).filter(function (ip) { return ip.indexOf(':') >= 0; })[0] || ''; }

  function connectionText(p) {
    if (!p.online) return '—';
    if (p.curAddr) return t('Direct ({addr})', { addr: p.curAddr });
    if (p.relay) return t('Relayed via DERP {r}', { r: p.relay.toUpperCase() });
    return '—';
  }

  function findPeer(id) {
    var peers = state.status ? state.status.peers : [];
    return peers.filter(function (p) { return p.id === id; })[0] || null;
  }

  // Replaces innerHTML only when it actually changed.
  function setHtml(el, html) {
    if (el.__html !== html) { el.innerHTML = html; el.__html = html; }
  }

  // Spinning circle, in place of an icon while something is in progress.
  function spinner(cls) {
    return '<span class="spinner' + (cls ? ' ' + cls : '') + '"></span>';
  }

  // The action in progress: { key, label }. Its control shows the spinner and
  // keeps the focus (it is not disabled like the other buttons meanwhile).
  function isPending(key) {
    return !!(state.pending && state.pending.key === key);
  }

  function button(key, label, cls, disabled, extra) {
    var pending = isPending(key);
    return '<button class="btn ' + (cls || '') + ' focusable" data-key="' + key + '" data-action="' + key + '"' +
      (disabled && !pending ? ' disabled' : '') + (extra || '') + '>' +
      (pending ? spinner() + esc(state.pending.label) : icon(BUTTON_ICONS[key]) + esc(label)) + '</button>';
  }

  // Logged in = any state except NeedsLogin/NoState.
  function loggedIn() {
    var b = state.statusError ? null : backend();
    return b === 'Running' || b === 'Starting' || b === 'Stopped' || b === 'NeedsMachineAuth';
  }

  function daysUntil(iso) {
    return (new Date(iso).getTime() - Date.now()) / 86400000;
  }

  // [label, value, true (monospace) or a class]
  function kvList(rows) {
    return '<dl class="kv">' + rows.filter(function (r) { return r; }).map(function (r) {
      return '<dt>' + esc(r[0]) + '</dt><dd' + (r[2] ? ' class="' + (r[2] === true ? 'mono' : r[2]) + '"' : '') + '>' + esc(r[1]) + '</dd>';
    }).join('') + '</dl>';
  }

  function isRoot() {
    return !!(state.info && state.info.elevated);
  }

  function canWrite() {
    return isRoot() && !state.busy && !state.statusError;
  }

  // Tailscale binaries missing: known only once checkUpdate answered as root
  // (without root the service is jailed and cannot see them).
  function notInstalled() {
    return !!(state.update && !state.update.error && state.update.root && !state.update.installed);
  }

  function versionText() {
    var u = state.update;
    var v = (u && u.installed) || (state.status && (state.status.version || '').split('-')[0]) || '';
    return v || '—';
  }

  // --- Rendering ---

  var STATES = {
    Running: ['Connected', 'state-good'],
    Starting: ['Connecting…', 'state-warn'],
    Stopped: ['Disconnected', 'state-muted'],
    NeedsLogin: ['Login required', 'state-warn'],
    NeedsMachineAuth: ['Waiting for admin approval', 'state-warn'],
    NoState: ['Starting…', 'state-muted']
  };

  function backend() { return state.status ? state.status.backendState : null; }

  // Connected / connecting / disconnected: a switch that also says the state.
  // Any other state: a plain label.
  function renderState() {
    var label, cls;
    if (notInstalled()) { label = t('Not installed'); cls = 'state-muted'; }
    else if (state.statusError && peersMode() !== 'loading') {
      // Off on purpose, when the TV does not start it.
      var off = !!state.settings && state.settings.bootStart === false;
      label = off ? t('Off') : t('Not running'); cls = off ? 'state-muted' : 'state-bad';
    } else if (!state.status || state.statusError) { label = t('Loading…'); cls = 'state-muted'; }
    else {
      var s = STATES[backend()] || [backend(), 'state-muted'];
      label = t(s[0]); cls = s[1];
    }
    var b = state.statusError ? null : backend();
    var html;
    if (b === 'Running' || b === 'Starting' || b === 'Stopped') {
      var pending = isPending('conn-toggle') || isPending('connect');
      var on = pending ? state.pending.on : b !== 'Stopped';
      if (pending) { label = state.pending.label; cls = 'state-warn'; }
      var spin = pending || b === 'Starting';
      html = '<button class="conn focusable ' + cls + '" role="switch" aria-checked="' + on +
        '" data-key="conn-toggle" data-action="conn-toggle"' + (canWrite() || pending ? '' : ' disabled') + '>' + esc(label) +
        '<span class="switch' + (on ? ' on' : '') + '"><span class="knob">' + (spin ? spinner() : '') + '</span></span></button>';
    } else {
      html = '<div class="state ' + cls + '"><span class="state-dot"></span>' + esc(label) + '</div>';
    }
    setHtml($('state-box'), html);
  }

  function renderBanner() {
    if (!$('app-version').textContent && state.info && state.info.serviceVersion) {
      $('app-version').textContent = 'v' + state.info.serviceVersion;
    }
    var noRoot = !!(state.info && !state.info.elevated);
    var mode = peersMode();
    $('topnote').hidden = !(noRoot && state.elevating) || mode === 'elevating';
    var banner = $('banner');
    // With nothing to view, the same button is in the middle of the screen.
    banner.hidden = !noRoot || state.elevating || mode === 'noroot';
    if (!banner.hidden) {
      setHtml(banner, '<p>' + icon('warning') + '<span>' + esc(t('The service has no root access, so Tailscale can only be viewed, not controlled.')) + '</span></p>' +
        button('elevate', t('Grant root access'), 'btn-primary'));
    }
  }

  function keyRow(iso) {
    if (!iso) return [t('Key'), t('No expiry')];
    var d = daysUntil(iso);
    return d < 0 ? [t('Key'), t('Expired'), 'bad'] : d < 1 ? [t('Key'), t('Expires today'), 'bad']
      : [t('Key'), t('Expires in {n} days', { n: Math.ceil(d) }), d < KEY_EXPIRY_WARN_DAYS ? 'warned' : ''];
  }

  // --- Exit node: the preferred one stays in the TV card also while off ---

  // Each account has its own: { id, name } or null.
  function exitPrefKey() { return 'exit.' + ((state.profiles && state.profiles.currentId) || ''); }
  function exitPref() {
    try { return JSON.parse(loadPref(exitPrefKey(), 'null')); } catch (e) { return null; }
  }
  function saveExitPref(p) { savePref(exitPrefKey(), JSON.stringify({ id: p.id, name: p.hostName })); }

  // The one in use (chosen here, in a device's panel or elsewhere) becomes the preferred one.
  function rememberExitNode() {
    var p = state.status && !state.statusError && state.profiles && findPeer(state.status.exitNodeId);
    var pref = exitPref();
    if (p && !state.exitTarget && !(pref && pref.id === p.id && pref.name === p.hostName)) saveExitPref(p);
  }

  function exitNodes() {
    var list = (state.status ? state.status.peers : []).filter(function (p) { return p.exitNodeOption; });
    // The user's own devices first, then Mullvad's by location.
    return list.filter(function (p) { return !p.mullvad; }).concat(list.filter(function (p) { return p.mullvad; }).sort(byLocation));
  }

  function byLocation(a, b) { return (a.location || a.hostName) < (b.location || b.hostName) ? -1 : 1; }

  // What the row shows: { id, name, peer (null: not in the tailnet), on }, or
  // null when no device of the tailnet can be an exit node.
  function exitChoice() {
    var st = state.status;
    if (!st || !st.self || state.statusError || notInstalled() || !loggedIn()) return null;
    var pref = exitPref();
    var id = state.exitTarget || st.exitNodeId || (pref && pref.id) || '';
    var on = !!st.exitNodeId;
    var peer = findPeer(id);
    // Disconnected, the devices may be unknown: the preferred one is enough.
    if (!on && !exitNodes().length && !(backend() !== 'Running' && pref)) return null;
    if (!on && backend() === 'Running' && !(peer && peer.exitNodeOption)) return { id: '', name: '', peer: null, on: false };
    return { id: id, name: peer ? peer.hostName : pref && pref.id === id ? pref.name : t('Unknown device'), peer: peer, on: on };
  }

  function renderExit() {
    var c = exitChoice();
    var pending = isPending('exit-toggle');
    var w = canWrite() && backend() === 'Running';
    if (!c || !(w || pending) || state.overlay) state.exitMenu = false;
    $('self-exit').hidden = !c;
    $('exit-menu').hidden = !state.exitMenu;
    if (!c) return;
    var on = pending ? state.pending.on : c.on;
    var online = !!(c.peer && c.peer.online);
    var label = c.id ? c.name : t('Choose…');
    setHtml($('exit-row'), '<span class="exit-label">' + esc(t('Exit node')) + '</span>' +
      '<button class="exit-select focusable" data-key="exit-menu" data-action="exit-menu" aria-haspopup="true"' + (w && !pending ? '' : ' disabled') + '>' +
      (c.id ? '<span class="dot' + (online ? ' on' : '') + '"></span>' : '') + '<span class="exit-name">' + esc(label) + '</span>' + icon('down') + '</button>' +
      '<button class="mini-switch focusable" role="switch" aria-checked="' + on + '" aria-label="' + esc(t('Exit node')) + '" data-key="exit-toggle" data-action="exit-toggle"' +
      (pending || (w && c.id && (online || c.on)) ? '' : ' disabled') + '><span class="switch' + (on ? ' on' : '') + '"><span class="knob">' +
      (pending ? spinner() : '') + '</span></span></button>');
    if (!state.exitMenu) return;
    var menu = $('exit-menu');
    setHtml(menu, exitNodes().map(function (p) {
      return '<button class="menu-item focusable" data-key="exit-' + esc(p.id) + '" data-action="exit-pick" data-id="' + esc(p.id) + '"' +
        (p.online ? '' : ' disabled') + '>' + checkSlot(p.id === c.id) + '<span class="exit-name">' + esc(p.hostName) + '</span>' +
        '<span class="menu-note">' + esc(p.online ? p.location || '' : t('Offline')) + '</span></button>';
    }).join(''));
    // Upwards when there is no room below.
    menu.className = 'menu';
    if (menu.getBoundingClientRect().bottom > 1050) menu.className = 'menu up';
  }

  function renderSelf() {
    var st = state.status;
    var title, html;
    if (notInstalled()) {
      title = '<h2>Tailscale</h2>';
      html = kvList([[t('Available'), state.update.latest || '—']]);
    } else if (state.statusError) {
      title = '<h2>Tailscale</h2>';
      html = kvList([[t('Version'), versionText()]]);
    } else if (!st || !st.self) {
      title = '<h2>Tailscale</h2>';
      html = '';
    } else {
      var self = st.self;
      title = '<h2>' + esc(self.hostName) + '</h2><div class="subtitle">' + esc(t('This TV')) + '</div>';
      html = kvList([
        ['IPv4', ipv4(self) || '—', true],
        ['IPv6', ipv6(self) || '—', true],
        [t('DNS name'), self.dnsName || '—'],
        [t('Tailnet'), st.tailnet.name || '—'],
        [t('Version'), versionText()],
        loggedIn() || self.keyExpiry ? keyRow(self.keyExpiry) : null
      ]);
    }
    setHtml($('self-title'), title);
    setHtml($('self-body'), html);

    // At most two at a time, the known vulnerabilities first (in red).
    var warnings = [];
    var danger = '';
    var sec = state.update && state.update.security;
    if (vulnerable(sec) && !notInstalled()) {
      danger = t('Tailscale {v} has known security vulnerabilities. Update to {latest}.', { v: versionText(), latest: state.update.latest || sec.fixed });
    }
    if (st && st.self && !state.statusError && !notInstalled()) {
      var exit = exitChoice();
      var exitOffline = exit && exit.on && !(exit.peer && exit.peer.online) && backend() === 'Running' && !state.exitTarget;
      if (exitOffline) {
        warnings.push(t('{name} is offline: as long as it is the exit node, this TV may have no internet.', { name: exit.name }));
      }
      if (st.self.keyExpiry) {
        var days = daysUntil(st.self.keyExpiry);
        if (days < 0) warnings.push(t('The key of this TV has expired: log in again to reconnect.'));
        else if (days < 1) warnings.push(t('The key of this TV expires today. Renew it, or turn off key expiry for this TV in the Tailscale admin console.'));
        else if (days < KEY_EXPIRY_WARN_DAYS) {
          warnings.push(t('The key of this TV expires in {n} days. Renew it, or turn off key expiry for this TV in the Tailscale admin console.', { n: Math.ceil(days) }));
        }
      }
      // While disconnected Tailscale complains about what it is not connected to.
      (backend() === 'Stopped' ? [] : st.health || []).filter(function (h) {
        return !WEBOS_HEALTH.test(h) && !(exitOffline && /selected exit node/i.test(h)) && !(vulnerable(sec) && /security update/i.test(h));
      }).forEach(function (h) { warnings.push(h); });
    }
    warnings = warnings.slice(0, danger ? 1 : 2);
    $('self-danger').hidden = !danger;
    $('self-danger').textContent = danger;
    var warn = $('self-warn');
    warn.hidden = !warnings.length;
    setHtml(warn, warnings.map(function (w) { return '<p>' + esc(w) + '</p>'; }).join(''));
  }

  function toggle(key, label, desc, on, disabled, alert) {
    return '<button class="toggle focusable" role="switch" aria-checked="' + !!on + '" data-key="' + key +
      '" data-action="' + key + '"' + (disabled ? ' disabled' : '') + '><span class="toggle-text">' +
      '<span class="toggle-label">' + esc(label) + '</span>' +
      '<span class="toggle-desc' + (alert ? ' alert' : '') + '">' + esc(desc) + '</span></span>' +
      '<span class="switch' + (on ? ' on' : '') + '"><span class="knob"></span></span></button>';
  }

  // A settings row that opens another panel. `label` and `desc` are HTML.
  function linkRow(key, action, label, desc, extra) {
    return '<button class="toggle focusable" data-key="' + key + '" data-action="' + action + '"' + (extra || '') +
      '><span class="toggle-text"><span class="toggle-label">' + label + '</span><span class="toggle-desc">' + desc +
      '</span></span>' + icon('chevron', 'chevron') + '</button>';
  }

  function currentProfile() {
    var p = state.profiles;
    return p ? p.profiles.filter(function (x) { return x.current; })[0] || null : null;
  }

  function accountCount() { return state.profiles ? state.profiles.profiles.length : 0; }

  // Selected row: a check on the left; the others keep the same empty space.
  function checkSlot(on) {
    return '<span class="check-slot">' + (on ? icon('check', 'check') : '') + '</span>';
  }

  function accountRow(p, w, isDefault) {
    var letter = (p.displayName || p.name || '?').charAt(0).toUpperCase();
    var pending = isPending('profile-' + p.id);
    var desc = pending ? state.pending.label : (p.tailnet && p.tailnet !== p.name ? p.tailnet : '');
    return '<button class="toggle account focusable" data-key="profile-' + esc(p.id) + '" data-action="profile" data-id="' +
      esc(p.id) + '"' + (w || p.current || pending ? '' : ' disabled') + (isDefault ? ' data-default' : '') + '>' +
      (pending ? '<span class="check-slot">' + spinner('check') + '</span>' : checkSlot(p.current)) + '<span class="avatar' +
      (p.current ? ' current' : '') + '">' + esc(letter) +
      '</span><span class="toggle-text"><span class="toggle-label">' + esc(p.name) + '</span>' +
      (desc ? '<span class="toggle-desc">' + esc(desc) + '</span>' : '') +
      '</span></button>';
  }

  // After a logout, when other accounts are on the TV.
  function renderSwitch() {
    if (state.overlay !== 'switch-account') return;
    var w = canWrite() || backend() === 'NeedsLogin';
    var others = state.profiles ? state.profiles.profiles.filter(function (p) {
      return !p.current && p.id !== state.loggedOutId;
    }) : [];
    $('switch-text').textContent = state.loggedOutName
      ? t('You logged out of {name}. Use another account on this TV, or log in later.', { name: state.loggedOutName })
      : t('You logged out. Use another account on this TV, or log in later.');
    setHtml($('switch-list'), others.map(function (p, i) { return accountRow(p, w, i === 0); }).join(''));
  }

  function renderAccounts() {
    if (state.overlay !== 'accounts') return;
    var w = canWrite();
    var list = state.profiles ? state.profiles.profiles : [];
    setHtml($('accounts-list'), list.length ? list.map(function (p, i) {
      return accountRow(p, w, p.current || (!currentProfile() && i === 0));
    }).join('') : '<p class="note">' + esc(t('No account on this TV yet.')) + '</p>');

    var buttons = button('add-account', t('Add another account'), '', !w);
    if (loggedIn()) buttons += button('reauth', t('Reauthenticate'), '', !w) + button('logout', t('Log out'), 'btn-danger', !w);
    setHtml($('accounts-buttons'), buttons);
    $('accounts-note').textContent = state.actionError ||
      (list.length > 1 ? t('Switching takes a few seconds; each account keeps its own settings, exit node included.') : '');
  }

  function renderVersions() {
    if (state.overlay !== 'versions') return;
    var v = state.versions;
    var root = isRoot() && !state.busy;
    var html = '';
    if (!v || v.loading) html = '<p class="note">' + spinner() + esc(t('Loading the versions…')) + '</p>';
    else if (v.error) html = '<p class="note">' + esc(t('Cannot load the versions: {e}', { e: v.error })) + '</p>';
    else {
      var installed = (state.update && state.update.installed) || v.installed;
      html = v.versions.map(function (x, i) {
        var cur = x.version === installed;
        var tags = (x.latest ? '<span class="tag tag-strong version-tag">' + esc(t('Latest')) + '</span>' : '') +
          (vulnerable(x.security) ? '<span class="tag tag-bad version-tag">' + esc(t('Known vulnerability')) + '</span>' : '');
        return '<button class="toggle account focusable" data-key="version-' + esc(x.version) + '" data-action="pick-version" data-version="' +
          esc(x.version) + '"' + (root ? '' : ' disabled') + (cur || (!installed && i === 0) ? ' data-default' : '') +
          '>' + checkSlot(cur) + '<span class="toggle-text"><span class="toggle-label">Tailscale ' + esc(x.version) + tags + '</span>' +
          (x.date ? '<span class="toggle-desc">' + esc(t('Released {date}', { date: formatDate(x.date) })) + '</span>' : '') +
          '</span></button>';
      }).join('');
    }
    setHtml($('versions-list'), html);
    $('versions-note').textContent = state.actionError || t('The latest patch of each recent stable version, from pkgs.tailscale.com.');
  }

  function renderLanguage() {
    if (state.overlay !== 'language') return;
    var choice = languageChoice();
    var rows = ['auto'].concat(I18N.codes()).map(function (c) {
      var on = c === choice;
      var label = c === 'auto' ? I18N.t('Same as the TV') : I18N.NAMES[c];
      var desc = c === 'auto' ? I18N.NAMES[I18N.pick(tvLanguage())] : '';
      return '<button class="toggle account focusable" data-key="lang-' + c + '" data-action="pick-language" data-lang="' + c + '"' +
        (on ? ' data-default' : '') + '>' + checkSlot(on) + '<span class="toggle-text"><span class="toggle-label">' + esc(label) +
        '</span>' + (desc ? '<span class="toggle-desc">' + esc(desc) + '</span>' : '') + '</span></button>';
    });
    setHtml($('language-list'), rows.join(''));
  }

  // `security` from the service: { known, vulnerable, ids, fixed }.
  function vulnerable(security) { return !!(security && security.vulnerable); }

  function bulletinList(ids) {
    return ids.slice(0, 3).join(', ') + (ids.length > 3 ? ' +' + (ids.length - 3) : '');
  }

  function renderVersionConfirm() {
    if (state.overlay !== 'version-confirm') return;
    var v = state.pickVersion;
    var latest = state.versions && state.versions.latest;
    var older = latest && v !== latest;
    $('version-confirm-title').textContent = t('Install Tailscale {v}?', { v: v });
    $('version-confirm-text').textContent = older
      ? t('Are you sure you want to install an older version? You will get a notification at the next Tailscale update.')
      : t('Tailscale is offline for a few seconds while it restarts.');
    var chosen = ((state.versions && state.versions.versions) || []).filter(function (x) { return x.version === v; })[0];
    var sec = chosen && chosen.security;
    $('version-confirm-security').hidden = !vulnerable(sec);
    $('version-confirm-security').textContent = vulnerable(sec)
      ? t('Tailscale {v} has known security vulnerabilities ({ids}), fixed in {fixed}.', { v: v, ids: bulletinList(sec.ids), fixed: sec.fixed }) : '';
    setHtml($('version-confirm-buttons'),
      button('close-overlay', t('Cancel'), '', false, ' data-default') +
      button('install-version', t('Install {v}', { v: v }), older ? 'btn-danger' : 'btn-primary'));
  }

  function renderSettings() {
    if (state.overlay !== 'settings') return;
    var root = isRoot() && !state.busy;
    var w = canWrite();
    var s = state.settings || {};
    var html = '';
    if (!notInstalled() && !state.statusError) {
      var cur = currentProfile();
      html += linkRow('accounts', 'accounts', esc(t('Accounts')),
        esc(cur ? (accountCount() > 1 ? t('{name} · {n} accounts on this TV', { name: cur.name, n: accountCount() }) : cur.name) : t('Not logged in')), ' data-default');
    }
    if (state.status && state.status.self && !state.statusError && loggedIn()) {
      html += linkRow('device-name', 'rename', esc(t('Device name')),
        esc(t('{name} · the name of this TV in the tailnet', { name: state.status.self.hostName })));
    }
    html += linkRow('language', 'language', esc(t('Language')),
      esc(languageChoice() === 'auto' ? t('Same as the TV ({lang})', { lang: I18N.NAMES[I18N.lang] }) : I18N.NAMES[I18N.lang]));
    html += linkRow('news', 'news', esc(t("What's new")), esc(t('What changed in the latest versions of this app.')));
    if (!notInstalled() && state.update && state.update.installed) {
      html += linkRow('versions', 'versions', esc(t('Tailscale version')) +
        (vulnerable(state.update.security) ? '<span class="tag tag-bad version-tag">' + esc(t('Known vulnerability')) + '</span>' : ''),
        esc(t('{v} installed · choose another version', { v: state.update.installed })));
    }
    if (s.bootStart !== null && s.bootStart !== undefined) {
      html += toggle('toggle-boot', t('Start with the TV'), t('Tailscale starts by itself when the TV turns on.'), s.bootStart, !root);
    }
    html += toggle('toggle-notify', t('Update notifications'),
      t('A TV notification when Tailscale or this app has a new version.'), s.notify, !root);
    if (exitChoice()) {
      html += toggle('toggle-exit-off', t('Turn off the exit node if it goes offline'),
        t('Otherwise a message on the TV asks what to do.'), s.exitAutoOff, !root);
    }
    setHtml($('settings-toggles'), html);

    var buttons = '';
    if (state.update && state.update.installed) buttons += button('uninstall', t('Uninstall Tailscale'), 'btn-danger', !root);
    setHtml($('settings-buttons'), buttons);

    setHtml($('settings-info'), (state.actionError ? '<p class="error">' + esc(state.actionError) + '</p>' : '') + '<p class="legal">' + esc(t('Unofficial app, not affiliated with Tailscale Inc. Tailscale is a registered trademark of Tailscale Inc.')) + '</p>');
  }

  // --- What's new ---

  // The Markdown of the release notes: headings, lists, bold, code and links (as text).
  function notesHtml(md) {
    var html = '', list = false;
    function inline(x) {
      return esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<span class="mono">$1</span>')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
    }
    String(md).split('\n').forEach(function (line) {
      var item = /^\s*[-*] +(.*)/.exec(line);
      if (!!item !== list && (item || line.trim())) { html += item ? '<ul>' : '</ul>'; list = !!item; }
      if (item) html += '<li>' + inline(item[1]) + '</li>';
      else if (/^#+ /.test(line)) html += '<h3>' + inline(line.replace(/^#+ /, '')) + '</h3>';
      else if (line.trim()) html += '<p>' + inline(line) + '</p>';
    });
    return html + (list ? '</ul>' : '');
  }

  function newsToggle(desc) {
    var s = state.settings || {};
    return toggle('toggle-news', t("Show what's new after an update"), desc, s.showNews, !isRoot() || state.busy);
  }

  function renderNews() {
    var n = state.news;
    if (state.overlay === 'news') {
      var list = n && n.releases || [];
      setHtml($('news-list'), newsToggle(t('A message the first time a new version of the app is opened.')) +
        (!n || n.loading ? '<p class="note">' + spinner() + esc(t('Loading the versions…')) + '</p>' : '') + list.map(function (x) {
          return linkRow('news-' + esc(x.version), 'notes', esc(t('Version {v}', { v: x.version })) +
            (x.version === n.installed ? '<span class="tag tag-strong version-tag">' + esc(t('Installed')) + '</span>' : ''),
            esc(formatDate(x.date)), ' data-version="' + esc(x.version) + '"' + (x === list[0] ? ' data-default' : ''));
        }).join(''));
    }
    if (state.overlay !== 'notes') return;
    var rel = ((n && n.releases) || []).filter(function (x) { return x.version === state.notesVersion; })[0];
    if (!rel) return;
    // By itself after an update: no way back, and the switch not to see it again.
    var alone = !state.stack.length;
    $('notes-back').hidden = alone;
    $('notes-title').textContent = alone ? t("What's new in version {v}", { v: rel.version }) : t('Version {v}', { v: rel.version });
    setHtml($('notes-text'), (alone || !rel.date ? '' : '<p class="muted">' + esc(formatDate(rel.date)) + '</p>') + notesHtml(rel.notes));
    $('notes-toggle').hidden = !alone;
    if (alone) setHtml($('notes-toggle'), newsToggle(t('Turn this off to stop showing messages like this one at launch.')));
  }

  function loadNews() {
    if (state.news && !state.news.loading) return Promise.resolve();
    state.news = { loading: true };
    return Luna.service('releaseNotes').then(function (res) { state.news = res; })
      .catch(function () { state.news = null; });
  }

  // The first launch of a new version shows its notes, once.
  function showNewsOnce() {
    var s = state.settings;
    var v = state.info && state.info.serviceVersion;
    if (!s || !v || !isRoot() || s.newsSeen === v || state.overlay) return;
    // No version seen yet: 1.3.0 is the first to remember it, so an earlier
    // update check tells an update from a new installation.
    var updated = s.newsSeen || s.lastCheck;
    function seen() { return Luna.service('setSettings', { newsSeen: v }).then(function (res) { state.settings = res; }).catch(function () {}); }
    if (!updated || !s.showNews) return seen();
    return loadNews().then(function () {
      var there = state.news && (state.news.releases || []).some(function (x) { return x.version === v; });
      // Another panel was opened meanwhile: at the next launch.
      if (!there || state.overlay || state.exitMenu) return;
      openOverlay('notes', { notesVersion: v });
      return seen();
    });
  }

  // `ok` null: the last check failed.
  function checkRow(key, ok, failed) {
    var checking = isPending(key);
    return '<div class="actions-row uptodate"><span class="uptodate-text">' +
      (checking ? spinner() + esc(state.pending.label) : ok ? icon('check') + esc(ok) : icon('close', 'failed') + esc(failed)) + '</span>' +
      '<button class="btn square-btn focusable" data-key="' + key + '" data-action="' + key + '" aria-label="' + esc(t('Check for updates')) + '"' +
      (state.busy && !checking ? ' disabled' : '') + '>' + icon('refresh') + '</button></div>';
  }

  // An update: the text, and a small button to get it. `bad`: the installed
  // version has known vulnerabilities.
  function updateRow(key, text, label, ic, disabled, bad) {
    return '<div class="actions-row uptodate"><span class="uptodate-text news' + (bad ? ' bad' : '') + '">' + icon('warning') + esc(text) + '</span>' +
      '<button class="btn btn-primary square-btn focusable" data-key="' + key + '" data-action="' + key + '" aria-label="' + esc(label) + '"' +
      (disabled ? ' disabled' : '') + '>' + icon(ic) + '</button></div>';
  }

  // One row for Tailscale, one for this app: the update, or "up to date" with
  // a small button to check again (also after a check that failed).
  function renderActions() {
    var html = '';
    var u = state.update;
    if (u && u.updateAvailable) {
      html += updateRow('update', t('Tailscale {v} available', { v: u.latest }), t('Update to {v}', { v: u.latest }), 'download',
        !isRoot() || state.busy, vulnerable(u.security));
    } else if (u && !notInstalled() && (u.installed || (u.error && state.status && !state.statusError))) {
      html += checkRow('recheck', !u.error && u.latest ? t('Tailscale is up to date') : null, t('Tailscale: check failed'));
    }
    var a = state.app;
    if (a && a.updateAvailable) html += updateRow('open-hbc', t('App {v} available', { v: a.latest }), t('Update app to {v}', { v: a.latest }), 'external');
    else if (a) html += checkRow('recheck-app', a.latest ? t('App is up to date') : null, t('App: check failed'));
    setHtml($('actions'), html);

    var err = $('error');
    // The middle of the screen already says it (but not why, when there is a reason).
    // While root access is being requested the error is expected.
    var said = state.elevating || peersMode() === 'noroot' || (peersMode() === 'service' && state.serviceSilent);
    var text = state.actionError || (said ? '' : state.serviceError);
    err.hidden = !text;
    err.textContent = text || '';
  }

  function peerTags(p) {
    var tags = [];
    if (p.exitNode) tags.push([t('Exit node · in use'), true]);
    else if (p.exitNodeOption) tags.push([t('Exit node'), false]);
    // Connection type, known only while traffic flows.
    if (p.online && p.active) tags.push([p.curAddr ? t('Direct') : t('Relay') + (p.relay ? ' · ' + p.relay.toUpperCase() : ''), false]);
    (p.tags || []).forEach(function (t) { tags.push([t.replace(/^tag:/, ''), false]); });
    return tags;
  }

  function renderTags(tags) {
    if (!tags.length) return '';
    return '<span class="tags">' + tags.map(function (t) {
      return '<span class="tag' + (t[1] ? ' tag-strong' : '') + '">' + esc(t[0]) + '</span>';
    }).join('') + '</span>';
  }

  // What takes the place of the devices, or null when they are shown.
  function peersMode() {
    if (notInstalled()) return 'missing';
    if (state.statusError) {
      if (state.elevating) return state.info && !state.info.elevated ? 'elevating' : 'loading';
      if (state.serviceError) return 'service';
      if (!isRoot()) return 'noroot';
      if (state.update && state.update.installed && !(state.job && state.job.state === 'running')) return 'down';
      return state.update && state.update.error ? 'service' : 'loading';
    }
    var b = backend();
    if (!b) return 'loading';
    if (b === 'NoState') return 'loading';
    return b === 'Running' ? null : b;
  }

  // No icon: a spinner. `text` is HTML.
  function bigMessage(ic, title, text, btn) {
    return (ic ? icon(ic, 'big-icon') : spinner('big-spinner')) + '<h2>' + esc(title) + '</h2>' + (text ? '<p>' + text + '</p>' : '') + (btn || '');
  }

  // Nothing to list: the devices make way for the one thing to do.
  function renderPeersOff() {
    var mode = peersMode();
    $('peers-off').hidden = !mode;
    $('peer-grid').hidden = !!mode;
    if (!mode) return false;
    $('peer-count').textContent = '';
    setHtml($('peer-filter'), '');
    var w = canWrite();
    var root = isRoot() && !state.busy;
    var tailnet = state.status && state.status.tailnet ? state.status.tailnet.name : '';
    var retry = button('retry', t('Try again'), 'btn-primary', state.busy);
    var html;
    if (mode === 'loading') html = bigMessage('', t('Loading…'));
    else if (mode === 'elevating') html = bigMessage('', t('Getting root access…'));
    else if (mode === 'Starting') html = bigMessage('', t('Connecting…'), esc(t('The devices show up here once connected.')));
    else if (mode === 'service') {
      html = bigMessage('warning', t('The app service does not answer'), esc(t('Try again in a few seconds. If it stays like this, restart the TV.')), retry);
    } else if (mode === 'noroot') {
      html = bigMessage('warning', t('Root access needed'), esc(t('Without it the app cannot install, start or control Tailscale.')),
        button('elevate', t('Grant root access'), 'btn-primary', state.busy));
    } else if (mode === 'missing') {
      html = state.update.latest
        ? bigMessage('download', t('Tailscale is not installed'), esc(t('Install the latest stable version of Tailscale from pkgs.tailscale.com. It starts automatically with the TV.')),
          button('install', t('Install Tailscale'), 'btn-primary', !root))
        : bigMessage('download', t('Tailscale is not installed'), esc(t('No connection to pkgs.tailscale.com. Check the network of the TV, then try again.')), retry);
    } else if (mode === 'down') {
      html = bigMessage('play', t('Tailscale is not running'), esc(state.settings && state.settings.bootStart === false
        ? t('It does not start with the TV: you can change this in the settings.')
        : t('Start it to talk to the other devices in your tailnet.')), button('start-daemon', t('Start Tailscale'), 'btn-primary', !root));
    } else if (mode === 'NeedsMachineAuth') {
      html = bigMessage('login', t('Waiting for approval'), esc(t('Approve this TV in the Tailscale admin console (Machines page). It connects by itself once approved.')));
    } else if (mode === 'Stopped') {
      html = bigMessage('power', t('Not connected'), tailnet
        ? th('Connect again to talk to the other devices in the {tailnet} tailnet.', { tailnet: '<b>' + esc(tailnet) + '</b>' })
        : esc(t('Connect again to talk to the other devices in your tailnet.')), button('connect', t('Connect'), 'btn-primary', !w));
    } else {
      html = bigMessage('login', t('Log in to Tailscale'), esc(t('Log in with your phone to add this TV to your tailnet.')),
        button('login', t('Log in'), 'btn-primary', !w));
    }
    setHtml($('peers-off'), html);
    return true;
  }

  function renderPeers() {
    if (renderPeersOff()) return;
    var st = state.status;
    var everyone = st && !state.statusError ? st.peers : [];
    // Mullvad exit nodes (hundreds) get their own filter, by location.
    var mullvad = everyone.filter(function (p) { return p.mullvad; }).sort(byLocation);
    var peers = everyone.filter(function (p) { return !p.mullvad; });
    var online = peers.filter(function (p) { return p.online; }).length;
    $('peer-count').textContent = peers.length ? '· ' + t('{online} of {total} online', { online: online, total: peers.length }) : '';

    var f = state.peerFilter;
    if (f === 'mullvad' && !mullvad.length) f = 'all';
    var chips = [['all', t('All')], ['online', t('Online')], ['exit', t('Exit nodes')]];
    if (mullvad.length) chips.push(['mullvad', 'Mullvad · ' + mullvad.length]);
    setHtml($('peer-filter'), everyone.length ? chips.map(function (c) {
      return '<button class="chip focusable' + (f === c[0] ? ' selected' : '') + '" data-key="filter-' + c[0] +
        '" data-action="filter" data-filter="' + c[0] + '">' + esc(c[1]) + '</button>';
    }).join('') : '');
    var shown = f === 'mullvad' ? mullvad : peers.filter(function (p) {
      return f === 'online' ? p.online : f === 'exit' ? p.exitNodeOption : true;
    });

    var html;
    if (!everyone.length) {
      html = '<p class="empty">' + (st ? esc(t('No other devices in this tailnet.')) : '') + '</p>';
    } else if (!shown.length) {
      html = '<p class="empty">' + esc(f === 'online' ? t('No device is online.') : t('No device offers itself as exit node.')) + '</p>';
    } else {
      html = shown.map(function (p) {
        return '<button class="peer focusable' + (p.online ? '' : ' offline') + '" data-key="peer-' + esc(p.id) +
          '" data-action="peer" data-id="' + esc(p.id) + '">' +
          '<span class="peer-head"><span class="dot' + (p.online ? ' on' : '') + '"></span>' +
          '<span class="peer-name">' + esc(p.hostName) + '</span></span>' +
          '<span class="peer-meta"><span class="mono">' + esc(ipv4(p)) + '</span><br>' + esc((p.mullvad && p.location) || p.os || '?') + ' · ' +
          esc(p.online ? t('Online') : p.noAnswer ? t('Not responding') : t('Last seen {when}', { when: timeAgo(p.lastSeen) || t('never') })) + '</span>' +
          renderTags(peerTags(p)) +
          '</button>';
      }).join('');
    }
    setHtml($('peer-grid'), html);
  }

  function renderPeerDetail() {
    var p = state.overlay === 'peer' ? findPeer(state.detailId) : null;
    if (state.overlay === 'peer' && !p) { state.overlay = null; return; } // device left the tailnet

    if (!p) return;
    var routes = (p.routes || []).filter(function (r) { return r !== '0.0.0.0/0' && r !== '::/0'; });
    var expiry = p.keyExpiry ? formatDate(p.keyExpiry) : t('Never');
    setHtml($('peer-head'), '<span class="dot' + (p.online ? ' on' : '') + '"></span><h2>' + esc(p.hostName) + '</h2>' +
      (p.exitNode ? '<span class="tag tag-strong">' + esc(t('Exit node · in use')) + '</span>' : ''));
    setHtml($('peer-detail'),
      kvList([
        [t('Status'), p.online ? t('Online') : p.noAnswer ? t('Not responding') : t('Offline · last seen {when}', { when: timeAgo(p.lastSeen) || t('never') })],
        ['IPv4', ipv4(p) || '—', true],
        ['IPv6', ipv6(p) || '—', true],
        [t('DNS name'), p.dnsName || '—'],
        p.location ? [t('Location'), p.location] : null,
        [t('OS'), p.os || '—'],
        [t('Connection'), connectionText(p)],
        (p.rxBytes || p.txBytes) ? [t('Traffic'), '↓ ' + formatBytes(p.rxBytes) + ' · ↑ ' + formatBytes(p.txBytes)] : null,
        routes.length ? [t('Subnet routes'), routes.join(', '), true] : null,
        p.tags && p.tags.length ? [t('Tags'), p.tags.join(', ')] : null,
        [t('Key expiry'), expiry],
        p.created ? [t('Added'), formatDate(p.created)] : null
      ]) +
      (p.exitNodeOption && !p.exitNode
        ? '<p class="note">' + esc(t('As exit node, all internet traffic from this TV goes through {name}. Devices on your home network can still reach the TV.', { name: p.hostName })) + '</p>'
        : '') + pingLine(p));

    var ip = ipv4(p) || ipv6(p);
    $('peer-qr-box').hidden = !(state.showQr && ip);
    // Room for the QR code only while it is there.
    $('peer-overlay').className = 'overlay' + (state.showQr && ip ? ' with-qr' : '');
    if (state.showQr && ip) {
      renderQr($('peer-qr'), ip);
      $('peer-qr-text').textContent = ip;
    }

    var w = canWrite();
    var pinging = state.ping && state.ping.id === p.id && state.ping.pending;
    var buttons = '';
    if (p.exitNode) buttons += button('exit-stop', t('Stop using as exit node'), 'btn-primary', !w, ' data-default');
    else if (p.exitNodeOption) buttons += button('exit-use', t('Use as exit node'), 'btn-primary', !w || !p.online, ' data-default');
    if (pinging) state.pending = { key: 'ping', label: t('Pinging…') };
    buttons += button('ping', t('Ping'), '', !p.online || !!state.statusError || pinging, p.exitNodeOption ? '' : ' data-default');
    if (pinging) state.pending = null;
    buttons += button('ping-test', t('Ping test'), '', !p.online || !!state.statusError || pinging);
    buttons += button('qr', state.showQr ? t('Hide QR code') : t('QR code'), '', !ip);
    setHtml($('peer-buttons'), buttons);
  }

  function pingLine(p) {
    var pg = state.ping;
    if (!pg || pg.id !== p.id || pg.pending) return '';
    if (pg.error) return '<p class="ping error">' + esc(t('Ping failed: {e}', { e: pg.error })) + '</p>';
    var r = pg.result;
    return '<p class="ping">' + esc(t('Ping: {ms} ms · {how}', { ms: r.latencyMs, how: pathText(r) })) + '</p>';
  }

  function pathText(r) {
    return r.endpoint ? t('direct ({addr})', { addr: r.endpoint })
      : r.derp ? t('relayed via DERP {r}', { r: r.derp.toUpperCase() }) : t('relayed via DERP');
  }

  // --- Ping test: PING_COUNT pings, one a second, with chart and statistics ---

  function pingStats(results) {
    var ms = results.filter(function (r) { return !r.lost; }).map(function (r) { return r.ms; });
    var jitter = 0;
    for (var i = 1; i < ms.length; i++) jitter += Math.abs(ms[i] - ms[i - 1]);
    return {
      sent: results.length,
      lost: results.length - ms.length,
      min: Math.min.apply(null, ms),
      max: Math.max.apply(null, ms),
      avg: ms.reduce(function (a, b) { return a + b; }, 0) / ms.length,
      // Average change from one ping to the next.
      jitter: ms.length > 1 ? jitter / (ms.length - 1) : null,
      any: ms.length > 0
    };
  }

  function msText(v) {
    return v === null ? '—' : (Math.round(v * 10) / 10).toLocaleString(I18N.lang) + ' ms';
  }

  // From zero, so that a few ms of difference look like a few ms.
  function pingChart(results) {
    var W = 1000, H = 330, left = 100, right = 24, top = 20, bottom = 44;
    var s = pingStats(results);
    var steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
    var step = steps.filter(function (x) { return x * 4 >= (s.any ? s.max : 0) * 1.05; })[0] || 5000;
    var x = function (i) { return left + 30 + i * (W - left - right - 60) / (PING_COUNT - 1); };
    var y = function (v) { return H - bottom - Math.min(v / (step * 4), 1) * (H - top - bottom); };
    var svg = '';
    for (var g = 0; g <= 4; g++) {
      svg += '<path class="grid" d="M' + left + ' ' + y(g * step) + ' H' + (W - right) + '"/>' +
        '<text x="' + (left - 14) + '" y="' + (y(g * step) + 7) + '" text-anchor="end">' + g * step + ' ms</text>';
    }
    for (var n = 0; n < PING_COUNT; n++) svg += '<text x="' + x(n) + '" y="' + (H - 10) + '" text-anchor="middle">' + (n + 1) + '</text>';
    var line = '', dots = '';
    results.forEach(function (r, i) {
      if (r.lost) {
        var b = y(0) - 14;
        dots += '<path class="lost" d="M' + (x(i) - 8) + ' ' + (b - 8) + ' l16 16 m0 -16 l-16 16"/>';
        return;
      }
      line += (line && !results[i - 1].lost ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(r.ms).toFixed(1) + ' ';
      dots += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(r.ms).toFixed(1) + '" r="6"/>';
    });
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '">' + svg + (line ? '<path class="line" d="' + line + '"/>' : '') + dots + '</svg>';
  }

  function renderPingTest() {
    if (state.overlay !== 'ping-test' || !state.pingTest) return;
    var pt = state.pingTest;
    var s = pingStats(pt.results);
    $('pingtest-title').textContent = t('Ping test') + ' · ' + pt.name;
    // The last answer's path, and whether it changed during the test.
    var hows = [];
    pt.results.forEach(function (r) { if (r.how && hows[hows.length - 1] !== r.how) hows.push(r.how); });
    var direct = pt.results.length && pt.results[pt.results.length - 1].direct;
    setHtml($('pingtest-how'), pt.running
      ? spinner() + esc(t('Ping {n} of {total}', { n: Math.min(pt.results.length + 1, PING_COUNT), total: PING_COUNT }))
      : hows.length ? '<span class="dot' + (direct ? ' on' : ' relay') + '"></span>' + esc(hows.slice(-2).join(' → ')) : esc(t('No answer from this device.')));
    setHtml($('pingtest-chart'), pingChart(pt.results));
    var v = function (x) { return s.any ? msText(x) : '—'; };
    setHtml($('pingtest-stats'), [
      [t('Average'), v(s.avg)], [t('Minimum'), v(s.min)], [t('Maximum'), v(s.max)],
      [t('Jitter'), v(s.jitter)], [t('Lost'), s.lost + ' / ' + s.sent, s.lost > 0]
    ].map(function (c) {
      return '<div class="stat"><span class="stat-value' + (c[2] ? ' bad' : '') + '">' + esc(c[1]) + '</span><span class="stat-label">' + esc(c[0]) + '</span></div>';
    }).join(''));
    setHtml($('pingtest-buttons'), button('ping-again', t('Run again'), '', pt.running));
  }

  function runPingTest(p) {
    var pt = state.pingTest = { id: p.id, name: p.hostName, results: [], running: true };
    var ip = ipv4(p) || ipv6(p);
    var current = function () { return state.pingTest === pt && state.overlay === 'ping-test'; };
    function next() {
      // Closed, or started again: this run is over.
      if (!current()) { pt.running = false; return; }
      var at = Date.now();
      return Luna.service('ping', { ip: ip }).then(function (r) {
        pt.results.push({ ms: r.latencyMs, how: pathText(r), direct: !!r.endpoint });
      }, function () { pt.results.push({ lost: true }); }).then(function () {
        if (pt.results.length >= PING_COUNT) {
          pt.running = false;
          if (current()) render();
          return;
        }
        if (current()) render();
        return delay(Math.max(0, 1000 - (Date.now() - at))).then(next);
      });
    }
    return next();
  }

  // QR code as an SVG path, regenerated only when the URL changes.
  function renderQr(box, url) {
    if (box.__url === url) return;
    box.__url = url;
    box.hidden = !url;
    if (!url) { box.innerHTML = ''; return; }
    var qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    var n = qr.getModuleCount();
    var d = '';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (qr.isDark(r, c)) d += 'M' + c + ' ' + r + 'h1v1h-1z';
      }
    }
    box.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + ' ' + n +
      '" shape-rendering="crispEdges"><path fill="#000" d="' + d + '"/></svg>';
  }

  function renderJob() {
    var job = state.job || { state: 'running', stepT: ['Starting…', {}] };
    var running = job.state === 'running';
    var installing = job.installing;
    var removing = job.kind === 'uninstall';
    $('update-title').textContent = removing
      ? (job.state === 'error' ? t('Uninstall failed') : job.state === 'done' ? t('Tailscale uninstalled') : t('Uninstalling Tailscale'))
      : job.state === 'error'
      ? (installing ? t('Installation failed') : t('Update failed'))
      : (installing ? t('Installing Tailscale') : t('Updating Tailscale')) + (job.version ? ' ' + job.version : '');
    // The service sends English texts with their key (stepT, errorT).
    $('update-step').textContent = job.state === 'error'
      ? (job.errorT ? t(job.errorT[0], job.errorT[1]) : job.error)
      : (job.stepT ? t(job.stepT[0], job.stepT[1]) : (job.step || ''));
    $('update-step').className = job.state === 'error' ? 'error' : 'muted';
    var hasBar = running && typeof job.progress === 'number';
    $('update-progress').hidden = !hasBar;
    if (hasBar) $('update-bar').style.width = Math.round(job.progress * 100) + '%';
    $('update-note').hidden = !running || removing;
    setHtml($('update-buttons'), running ? '' : button('close-overlay', t('Close'), 'btn-primary', false, ' data-default'));
  }

  function renderOverlays() {
    renderPeerDetail();
    if (state.overlay === 'login') {
      var url = state.status && state.status.authURL;
      setHtml($('login-url'), url ? esc(url) : spinner() + esc(t('Waiting for the login address…')));
      renderQr($('login-qr'), url || '');
    }
    if (state.overlay === 'update') renderJob();
    renderSettings();
    renderAccounts();
    renderSwitch();
    renderNews();
    $('news-overlay').hidden = state.overlay !== 'news';
    $('notes-overlay').hidden = state.overlay !== 'notes';
    renderVersions();
    $('name-overlay').hidden = state.overlay !== 'name';
    renderVersionConfirm();
    renderLanguage();
    $('language-overlay').hidden = state.overlay !== 'language';
    renderPingTest();
    $('pingtest-overlay').hidden = state.overlay !== 'ping-test';
    $('uninstall-overlay').hidden = state.overlay !== 'uninstall';
    $('versions-overlay').hidden = state.overlay !== 'versions';
    $('version-confirm-overlay').hidden = state.overlay !== 'version-confirm';
    $('switch-overlay').hidden = state.overlay !== 'switch-account';
    $('settings-overlay').hidden = state.overlay !== 'settings';
    $('accounts-overlay').hidden = state.overlay !== 'accounts';
    $('update-overlay').hidden = state.overlay !== 'update';
    $('peer-overlay').hidden = state.overlay !== 'peer';
    $('login-overlay').hidden = state.overlay !== 'login';
    $('logout-overlay').hidden = state.overlay !== 'logout';
  }

  var isVisible = Nav.isVisible;

  // The one thing to do, when there is one: the big button instead of the devices, or root access.
  function nextStep() {
    return Array.prototype.filter.call(
      document.querySelectorAll('#peers-off .focusable, #banner .focusable'), isVisible)[0];
  }

  // Nobody chose where the focus is (launch, or the focused control went away):
  // it may move to nextStep() when that shows up, even some seconds later.
  var focusIsFree = true;
  ['keydown', 'mousemove', 'mousedown'].forEach(function (type) {
    document.addEventListener(type, function () { focusIsFree = false; }, true);
  });

  // Keeps the focus on the same logical element across re-renders, and
  // inside the open overlay (if any).
  function restoreFocus(preferredKey) {
    var scope = Nav.scope();
    var overlay = scope !== document && scope; // or the exit node menu
    var next = !overlay && focusIsFree && nextStep();
    if (next) { next.focus({ preventScroll: true }); return; }
    if (preferredKey) {
      var el = scope.querySelector('.focusable[data-key="' + preferredKey + '"]');
      if (el && isVisible(el)) { el.focus({ preventScroll: true }); return; }
    }
    var active = document.activeElement;
    if (active && active !== document.body && scope.contains(active) && isVisible(active)) return;
    if (overlay) {
      var def = overlay.querySelector('.focusable[data-default]');
      if (def && isVisible(def)) { def.focus({ preventScroll: true }); return; }
    } else {
      focusIsFree = true;
      next = nextStep();
      if (next) { next.focus({ preventScroll: true }); return; }
    }
    Nav.focusFirst();
  }

  function render(preferredKey) {
    var focusedKey = preferredKey ||
      (document.activeElement && document.activeElement.getAttribute('data-key'));
    renderState();
    renderBanner();
    renderExit();
    renderSelf();
    renderActions();
    renderPeers();
    renderOverlays();
    restoreFocus(focusedKey);
  }

  // --- Overlays ---

  function openOverlay(name, extra) {
    var key = document.activeElement && document.activeElement.getAttribute('data-key');
    // Settings and accounts stay underneath what they open.
    if (/^(settings|accounts|versions|language|peer|news)$/.test(state.overlay || '')) state.stack.push({ overlay: state.overlay, focusKey: key });
    else { state.stack = []; state.returnFocusKey = key; }
    state.overlay = name;
    if (name === 'login') state.loginSawUrl = false;
    for (var k in extra) state[k] = extra[k];
    render('__none__'); // let restoreFocus pick the overlay's default button
  }

  // The login of "Add another account" was abandoned: the TV sits on a new,
  // empty account. Go back to the one it was using.
  function abandonedLogin() {
    var id = state.addFromId;
    state.addFromId = null;
    var b = backend();
    if (!id || b === 'Running' || b === 'Starting' || b === 'NeedsMachineAuth') return;
    return runPending({ key: 'login', label: t('Back to your account…') }, function () {
      return Luna.service('switchProfile', { id: id }).then(function () {
        return waitFor(function () {
          return state.profiles && state.profiles.currentId === id && backend() !== 'Starting' && backend() !== 'NoState';
        }, 15000);
      });
    });
  }

  function closeOverlay() {
    if (state.overlay === 'login') { state.overlay = null; state.stack = []; render(state.returnFocusKey); return abandonedLogin(); }
    var prev = state.stack.pop();
    if (prev) {
      state.overlay = prev.overlay;
      render(prev.focusKey || '__none__');
      return;
    }
    state.overlay = null;
    state.detailId = null;
    render(state.returnFocusKey);
  }

  // --- Data ---

  function loadInfo() {
    return Luna.service('getInfo').then(function (res) { state.info = res; state.serviceError = null; })
      .catch(function (err) { state.info = null; state.serviceSilent = !!err.silent; state.serviceError = t('Service error: {e}', { e: err.message }); });
  }

  function loadSettings() {
    return Luna.service('getSettings').then(function (res) { state.settings = res; })
      .catch(function () { state.settings = null; });
  }

  function loadStatus() {
    return Luna.service('status').then(function (res) {
      state.status = res;
      state.statusError = null;
      // Done once the login address went away and the TV is connected
      // (a re-authentication starts while already connected).
      if (state.overlay === 'login') {
        if (res.authURL) state.loginSawUrl = true;
        // Logged in: connected, or waiting for an admin to approve the TV.
        else if (state.loginSawUrl && (res.backendState === 'Running' || res.backendState === 'NeedsMachineAuth')) {
          state.overlay = null; state.stack = []; state.addFromId = null;
        }
      }
    }).catch(function (err) {
      state.statusError = err.message;
    });
  }

  // Installed vs latest version. Cheap for the service (it caches the
  // release index), but it runs the tailscale binary: not on every poll.
  var updateTurn = 0;
  var checkingUpdates = false;

  function loadUpdate(force) {
    state.updateAt = Date.now();
    checkingUpdates = false;
    var turn = ++updateTurn; // an older answer that comes later is dropped
    return Luna.service('checkUpdate', { force: !!force })
      .then(function (res) { if (turn === updateTurn) state.update = res; })
      .catch(function (err) {
        if (turn === updateTurn) state.update = { error: err.message, installed: state.update && state.update.installed };
      });
  }

  function loadProfiles() {
    return Luna.service('profiles').then(function (res) { state.profiles = res; })
      .catch(function () { /* tailscaled not running: keep the last list */ });
  }

  function loadAppUpdate(force) {
    return Luna.service('checkAppUpdate', { force: !!force })
      .then(function (res) { state.app = res; })
      .catch(function (err) { state.app = { error: err.message }; });
  }

  function updateDue() {
    return !state.updateAt || (!checkingUpdates && (!state.update || Date.now() - state.updateAt > UPDATE_RECHECK_MS));
  }

  // Needs the internet: the rest of the screen does not wait for it (with an
  // exit node offline each check takes seconds to give up).
  function checkInBackground() {
    loadAppUpdate(false).then(function () { render(); });
    var check = loadUpdate(false);
    checkingUpdates = true;
    var turn = updateTurn;
    check.then(function () {
      if (turn !== updateTurn) return;
      checkingUpdates = false;
      render();
    });
  }

  function refresh(forceUpdateCheck) {
    clearTimeout(pollTimer);
    var tasks = [loadInfo(), loadStatus(), loadSettings(), loadProfiles()];
    if (forceUpdateCheck === true) tasks.push(loadUpdate(true), loadAppUpdate(true));
    else if (updateDue()) checkInBackground();
    return Promise.all(tasks).then(function () {
      syncLanguage();
      applyLanguage();
      rememberExitNode();
      render();
      var fast = state.overlay === 'login' || state.overlay === 'peer' || state.overlay === 'accounts';
      if (!document.hidden) pollTimer = setTimeout(refresh, fast ? POLL_FAST_MS : POLL_MS);
    });
  }

  // --- Install / update job ---

  function pollJob() {
    clearTimeout(jobTimer);
    return Luna.service('updateStatus').then(function (res) {
      var installing = state.job && state.job.installing;
      state.job = res.job;
      state.job.installing = installing;
      if (res.job.state === 'running') {
        if (state.overlay !== 'update') openOverlay('update');
        else render();
        jobTimer = setTimeout(pollJob, 1000);
      } else if (state.overlay === 'update') {
        // Finished: the installed version and the daemon state changed.
        return refresh(true);
      }
    }).catch(function (err) {
      state.job = { state: 'error', error: err.message };
      render();
    });
  }

  // --- Name of the TV in the tailnet: asked before a login, changeable later ---

  var NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

  function showNameError() {
    $('name-error').hidden = false;
    $('name-error').textContent = state.actionError;
    state.actionError = null;
    render('name-input');
  }

  function openName(mode) {
    state.nameMode = mode;
    var rename = mode === 'rename';
    $('name-title').textContent = rename ? t('Device name') : t('Name this TV');
    $('name-text').textContent = rename
      ? t('The name of this TV in your tailnet. The address (MagicDNS name) follows it, unless you renamed the TV in the Tailscale admin console.')
      : t('This is how the TV shows up in your tailnet. You can change it later in the settings.');
    $('name-save').textContent = rename ? t('Save') : t('Continue');
    $('name-error').hidden = true;
    var input = $('name-input');
    input.value = '';
    input.placeholder = t('Loading…');
    openOverlay('name');
    return Luna.service('getName').then(function (res) {
      if (state.overlay !== 'name' || input.value) return;
      input.value = rename ? (res.name || res.current || res.suggested) : res.suggested;
    }).catch(function () { /* the field stays empty: the user types a name */ })
      .then(function () { input.placeholder = 'living-room-tv'; });
  }

  function startJob(installing, version) {
    state.job = { state: 'running', stepT: ['Starting…', {}], installing: installing, version: version };
    // The progress screen replaces whatever panel led here.
    state.overlay = null;
    state.stack = [];
    openOverlay('update');
    return Luna.service('startUpdate', version ? { version: version } : {}).then(pollJob).catch(function (err) {
      state.job = { state: 'error', error: err.message, installing: installing };
      render();
    });
  }

  // --- Actions ---

  // The small button of an "up to date" row; the focus ends on what `next` says
  // (the update button, if it took the row's place).
  function checkNow(key, load, next) {
    if (state.pending) return;
    state.pending = { key: key, label: t('Checking…') };
    state.busy = true;
    state.actionError = null;
    render();
    return load(true).then(function () {
      state.busy = false;
      state.pending = null;
      render(next());
    });
  }

  function runAction(fn) {
    state.busy = true;
    state.actionError = null;
    render();
    return Promise.resolve().then(fn)
      .catch(function (err) { state.actionError = err.message; })
      .then(function () { state.busy = false; return refresh(); });
  }

  // While busy the buttons are disabled and lose focus: afterwards focus
  // the button that replaced the one pressed.
  // runAction with a spinner on the control that started it.
  function runPending(pending, fn) {
    if (state.pending) return Promise.resolve();
    state.pending = pending;
    return runAction(fn).then(function () { state.pending = null; render(); });
  }

  // Refresh about every second until cond() holds (the change is visible), or ms.
  function waitFor(cond, ms) {
    var end = Date.now() + ms;
    function step() {
      return refresh().then(function () {
        if (cond() || Date.now() > end) return;
        return new Promise(function (r) { setTimeout(r, 1000); }).then(step);
      });
    }
    return new Promise(function (r) { setTimeout(r, 500); }).then(step);
  }

  function setExitNode(id) {
    var inOverlay = state.overlay === 'peer';
    var nextKey = inOverlay ? (id ? 'exit-stop' : 'exit-use') : 'settings';
    return runPending({ key: id ? 'exit-use' : 'exit-stop', label: id ? t('Connecting…') : t('Stopping…') }, function () {
      return Luna.service('setExitNode', { id: id }).then(function () {
        return waitFor(function () { return state.status && (state.status.exitNodeId || '') === (id || ''); }, 10000);
      });
    }).then(function () { render(nextKey); });
  }

  // From the TV card: '' turns the exit node off.
  function switchExit(id) {
    state.exitTarget = id;
    return runPending({ key: 'exit-toggle', label: '', on: !!id }, function () {
      return Luna.service('setExitNode', { id: id }).then(function () {
        return waitFor(function () { return state.status && state.status.exitNodeId === id; }, 10000);
      });
    }).then(function () {
      state.exitTarget = null;
      rememberExitNode();
      // The way to the internet changed: checks that failed are worth a retry.
      if (checkingUpdates || !state.update || !state.update.latest || !state.app || state.app.error) {
        state.updateAt = 0;
        refresh();
      }
      // An offline node cannot be turned on again: its switch is disabled.
      render(exitChoice() && exitChoice().peer && exitChoice().peer.online ? 'exit-toggle' : 'exit-menu');
    });
  }

  function setRunning(key, on) {
    return runPending({ key: key, label: on ? t('Connecting…') : t('Disconnecting…'), on: on }, function () {
      return Luna.service('setRunning', { running: on }).then(function () {
        return waitFor(function () {
          var b = backend();
          return on ? b !== 'Starting' && b !== 'Stopped' : b === 'Stopped';
        }, 15000);
      });
    });
  }

  function toggleSetting(key, name) {
    var change = {};
    change[name] = !(state.settings && state.settings[name]);
    return runAction(function () { return Luna.service('setSettings', change); })
      .then(function () { render(key); });
  }

  var ACTIONS = {
    connect: function () {
      return setRunning('connect', true).then(function () { render('conn-toggle'); });
    },
    'conn-toggle': function () {
      if (state.pending) return;
      var on = backend() === 'Stopped';
      return setRunning('conn-toggle', on)
        // Turned off: the big Connect button is the obvious next step.
        .then(function () { render(on ? 'conn-toggle' : 'connect'); });
    },
    'exit-menu': function () {
      state.exitMenu = !state.exitMenu;
      var c = exitChoice();
      render(!state.exitMenu ? 'exit-menu' : c && c.peer && c.peer.online ? 'exit-' + c.id : '__none__');
    },
    'exit-pick': function (el) {
      var p = findPeer(el.getAttribute('data-id'));
      var c = exitChoice();
      state.exitMenu = false;
      if (p && c && c.on && c.id !== p.id && !state.pending) return switchExit(p.id);
      if (p) saveExitPref(p);
      // Off: chosen only, and the switch is the next step.
      render(c && c.on ? 'exit-menu' : 'exit-toggle');
    },
    'exit-toggle': function () {
      var c = exitChoice();
      if (state.pending || !c || !c.id) return;
      return switchExit(c.on ? '' : c.id);
    },
    news: function () {
      openOverlay('news');
      return loadNews().then(function () { 
        if (state.overlay !== 'news') return;
        // The list arrived after the panel opened: focus the latest version.
        var first = state.news && (state.news.releases || [])[0];
        var key = document.activeElement && document.activeElement.getAttribute('data-key');
        render(first && key === 'news-back' ? 'news-' + first.version : undefined);
      });
    },
    notes: function (el) { openOverlay('notes', { notesVersion: el.getAttribute('data-version') }); $('notes-text').scrollTop = 0; },
    'toggle-news': function () { return toggleSetting('toggle-news', 'showNews'); },
    'toggle-exit-off': function () { return toggleSetting('toggle-exit-off', 'exitAutoOff'); },
    retry: function () {
      if (!state.info) return elevate();
      return runPending({ key: 'retry', label: t('Checking…') }, function () {
        return Promise.all([loadUpdate(true), loadAppUpdate(true)]);
      });
    },
    accounts: function () { openOverlay('accounts'); },
    versions: function () {
      openOverlay('versions');
      if (state.versions && !state.versions.error && !state.versions.loading) return;
      state.versions = { loading: true };
      render('__none__');
      return Luna.service('listVersions')
        .then(function (res) { state.versions = res; })
        .catch(function (err) { state.versions = { error: err.message }; })
        // The list arrived after the panel opened: focus the installed version.
        .then(function () { render(state.update && state.update.installed ? 'version-' + state.update.installed : '__none__'); });
    },
    'pick-version': function (el) {
      var v = el.getAttribute('data-version');
      if (state.update && state.update.installed === v) return;
      state.pickVersion = v;
      openOverlay('version-confirm');
    },
    'install-version': function () { return startJob(true, state.pickVersion); },
    language: function () { openOverlay('language'); },
    'pick-language': function (el) {
      var c = el.getAttribute('data-lang');
      savePref('lang', c);
      languageSynced = false;
      applyLanguage();
      render('lang-' + c);
      if (isRoot()) {
        languageSynced = true;
        return Luna.service('setSettings', { language: c }).then(function (res) { state.settings = res; })
          .catch(function () { languageSynced = false; });
      }
    },
    profile: function (el) {
      var id = el.getAttribute('data-id');
      if (state.profiles && state.profiles.currentId === id) return;
      var fromSwitch = state.overlay === 'switch-account';
      return runPending({ key: 'profile-' + id, label: t('Switching…') }, function () {
        return Luna.service('switchProfile', { id: id }).then(function () {
          return waitFor(function () {
            var b = backend();
            return state.profiles && state.profiles.currentId === id && b !== 'Starting' && b !== 'NoState';
          }, 15000);
        });
      })
        .then(function () {
          if (fromSwitch) { state.overlay = null; state.stack = []; render('conn-toggle'); }
          else render('profile-' + id);
        });
    },
    'add-account': function () { openName('add'); },
    rename: function () { openName('rename'); },
    'name-save': function () {
      var name = $('name-input').value.trim();
      var err = !name ? t('Enter a name.') : !NAME_RE.test(name)
        ? t('Use letters, digits and hyphens (up to 63), not starting or ending with a hyphen.') : '';
      $('name-error').hidden = !err;
      $('name-error').textContent = err;
      if (err) { render('name-input'); return; }
      if (state.nameSaving) return;
      var mode = state.nameMode;
      var btn = $('name-save'), btnLabel = btn.textContent;
      state.nameSaving = true;
      btn.innerHTML = spinner() + esc(mode === 'rename' ? t('Saving…') : t('Please wait…'));
      function done() { state.nameSaving = false; btn.textContent = btnLabel; }
      if (mode === 'rename') {
        // Close only once the new name is in the TV card (it goes through Tailscale's servers).
        return runAction(function () {
          return Luna.service('setName', { name: name }).then(function () {
            return waitFor(function () {
              var me = state.status && state.status.self;
              return !!me && me.hostName.toLowerCase() === name.toLowerCase();
            }, 15000);
          });
        }).then(function () { done(); if (!state.actionError) closeOverlay(); else showNameError(); });
      }
      var cur = currentProfile();
      state.addFromId = mode === 'add' && cur ? cur.id : null;
      return runAction(function () {
        return Luna.service(mode === 'add' ? 'addProfile' : 'login', { name: name })
          .then(function () { openOverlay('login'); });
      }).then(function () { done(); if (state.overlay === 'name' && state.actionError) showNameError(); });
    },
    reauth: function () {
      return runAction(function () {
        return Luna.service('login').then(function () { openOverlay('login'); });
      });
    },
    login: function () { openName('login'); },
    recheck: function () {
      return checkNow('recheck', loadUpdate, function () { return state.update && state.update.updateAvailable ? 'update' : 'recheck'; });
    },
    'recheck-app': function () {
      return checkNow('recheck-app', loadAppUpdate, function () { return state.app && state.app.updateAvailable ? 'open-hbc' : 'recheck-app'; });
    },
    settings: function () { openOverlay('settings'); },
    'open-hbc': function () {
      return Luna.call(APP_MANAGER_LAUNCH, { id: HBCHANNEL_ID })
        .catch(function (err) { state.actionError = t('Cannot open Homebrew Channel: {e}', { e: err.message }); render(); });
    },
    filter: function (el) {
      state.peerFilter = el.getAttribute('data-filter');
      savePref('peerFilter', state.peerFilter);
      render('filter-' + state.peerFilter);
    },
    ping: function () {
      var p = findPeer(state.detailId);
      if (!p) return;
      var id = p.id;
      state.ping = { id: id, pending: true };
      render('ping');
      return Luna.service('ping', { ip: ipv4(p) || ipv6(p) })
        .then(function (res) { state.ping = { id: id, result: res }; })
        .catch(function (err) { state.ping = { id: id, error: err.message }; })
        .then(function () { render('ping'); });
    },
    'ping-test': function () {
      var p = findPeer(state.detailId);
      if (!p) return;
      openOverlay('ping-test', { pingTest: { id: p.id, name: p.hostName, results: [], running: true } });
      return runPingTest(p);
    },
    'ping-again': function () {
      var p = findPeer(state.pingTest.id);
      if (!p) return;
      var run = runPingTest(p);
      render('pingtest-back');
      return run;
    },
    uninstall: function () { openOverlay('uninstall'); },
    'uninstall-confirm': function () {
      state.job = { state: 'running', kind: 'uninstall', stepT: ['Starting…', {}] };
      state.overlay = null;
      state.stack = [];
      openOverlay('update');
      return Luna.service('uninstall').then(pollJob).catch(function (err) {
        state.job = { state: 'error', kind: 'uninstall', error: err.message };
        render();
      });
    },
    qr: function () { state.showQr = !state.showQr; render('qr'); },
    install: function () { return startJob(true); },
    'toggle-notify': function () { return toggleSetting('toggle-notify', 'notify'); },
    'toggle-boot': function () { return toggleSetting('toggle-boot', 'bootStart'); },
    update: function () { return startJob(false); },
    'start-daemon': function () {
      return runPending({ key: 'start-daemon', label: t('Starting…') }, function () { return Luna.service('startDaemon'); })
        .then(function () { render('conn-toggle'); });
    },
    peer: function (el) { openOverlay('peer', { detailId: el.getAttribute('data-id'), ping: null, showQr: false }); },
    'exit-use': function () { return setExitNode(state.detailId); },
    'exit-stop': function () { return setExitNode(''); },
    logout: function () { openOverlay('logout'); },
    'logout-confirm': function () {
      var cur = currentProfile();
      state.loggedOutId = cur ? cur.id : null;
      state.loggedOutName = cur ? cur.name : '';
      state.overlay = null;
      state.stack = [];
      state.returnFocusKey = 'login';
      return runAction(function () { return Luna.service('logout'); })
        .then(function () {
          var others = state.profiles ? state.profiles.profiles.filter(function (p) {
            return !p.current && p.id !== state.loggedOutId;
          }) : [];
          if (others.length) {
            state.overlay = 'switch-account';
            render('__none__');
          } else {
            render('login');
          }
        });
    },
    'close-overlay': closeOverlay,
    // Straight back to the main screen, whatever opened this overlay.
    'close-all': function () {
      var wasLogin = state.overlay === 'login';
      state.stack = [];
      state.overlay = null;
      state.detailId = null;
      render(state.returnFocusKey);
      if (wasLogin) return abandonedLogin();
    },
    elevate: function () { return elevate(); }
  };

  // Root access through Homebrew Channel's elevate-service. Every install or
  // update of the app resets it, so the app also asks for it by itself.
  function elevate() {
    state.elevating = true;
    return runAction(function () {
      // Homebrew Channel may not answer either: never wait forever.
      return Luna.inTime(Luna.call(HBCHANNEL_EXEC, { command: ELEVATE_CMD }), 30000, t('Could not get root access automatically.'))
        // The new permissions only apply to a fresh service process.
        .then(function () { return Luna.service('restart').catch(function () {}); })
        .then(function () {
          // Re-check what is installed, now that the service can see it.
          state.update = null;
          state.updateAt = 0;
          return delay(1500);
        });
    }).then(function () {
      state.elevating = false;
      render();
    });
  }

  // Once per launch: if it fails (e.g. no Homebrew Channel), the banner stays
  // with its manual button and the error.
  function autoElevate() {
    // No answer from getInfo: root may be what is missing, so ask anyway.
    if (isRoot()) {
      state.elevating = false;
      render();
      return Promise.resolve();
    }
    return elevate().then(function () {
      if (state.info && !state.info.elevated && !state.actionError) {
        state.actionError = t('Could not get root access automatically.');
        render();
      }
    });
  }

  // A click outside an open panel closes it, like its X. Both ends of the
  // click must be there, not the end of a drag that started inside.
  var pressedOn = null;
  document.addEventListener('mousedown', function (e) { pressedOn = e.target; }, true);

  function clickedOutside(e) {
    if (state.exitMenu) {
      if (e.target.closest('#exit-menu') || e.target.closest('[data-key="exit-menu"]')) return false;
      state.exitMenu = false;
      render('exit-menu');
      return true;
    }
    if (!e.target.classList.contains('overlay') || pressedOn !== e.target) return false;
    if (!state.nameSaving && !jobOnScreen()) ACTIONS[e.target.querySelector('.head-close') ? 'close-all' : 'close-overlay']();
    return true;
  }

  document.addEventListener('click', function (e) {
    if (clickedOutside(e)) return;
    var el = e.target.closest && e.target.closest('[data-action]');
    if (el && !el.disabled && ACTIONS[el.getAttribute('data-action')]) {
      ACTIONS[el.getAttribute('data-action')](el);
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) refresh();
    else clearTimeout(pollTimer);
  });

  function jobOnScreen() { return state.overlay === 'update' && !!state.job && state.job.state === 'running'; }

  window.App = {
    // Back key: close the open overlay first; otherwise nav.js exits the app.
    onBack: function () {
      // An install/update cannot be cancelled: keep its screen until it ends.
      if (jobOnScreen()) return true;
      if (state.exitMenu) { state.exitMenu = false; render('exit-menu'); return true; }
      if (state.overlay) { closeOverlay(); return true; }
      return false;
    }
  };

  // The app's own version, from appinfo.json (XHR: fetch() cannot read
  // file:// URLs on the TV). Falls back to the service's version.
  function showAppVersion() {
    var xhr = new XMLHttpRequest();
    xhr.onload = function () {
      try {
        var v = JSON.parse(xhr.responseText).version;
        if (v) $('app-version').textContent = 'v' + v;
      } catch (e) { /* keep the fallback */ }
    };
    xhr.open('GET', 'appinfo.json');
    xhr.send();
  }

  // Opened from a notification. 'update': re-check and focus Update.
  // 'exit-off' (the exit node is offline): turn it off, on its switch.
  function handleLaunch(params) {
    if (!params || (params.action !== 'update' && params.action !== 'exit-off')) return;
    focusIsFree = false; // it goes to the update or to the switch
    state.exitMenu = false;
    if (state.overlay && !(state.overlay === 'update' && state.job && state.job.state === 'running')) {
      state.overlay = null;
      state.stack = [];
    }
    if (params.action === 'exit-off') { switchExit(''); return; }
    refresh(true).then(function () { render('update'); });
  }

  function parseLaunchParams() {
    try { return JSON.parse((window.PalmSystem && PalmSystem.launchParams) || '{}'); } catch (e) { return {}; }
  }

  // The app was already running and got launched again (e.g. from a notification).
  document.addEventListener('webOSRelaunch', function (e) { handleLaunch(e.detail || parseLaunchParams()); });

  // A job may still be running if the app was closed and reopened.
  applyLanguage();
  I18N.applyStatic();
  $('settings-btn').innerHTML = icon('settings');
  Array.prototype.forEach.call(document.querySelectorAll('[data-icon]'), function (el) {
    el.innerHTML = icon(el.getAttribute('data-icon'));
  });
  showAppVersion();
  render();
  refresh().then(autoElevate).then(function () {
    var params = parseLaunchParams();
    handleLaunch(params);
    return Luna.service('updateStatus').then(function (res) {
      if (res.job && res.job.state === 'running') return pollJob();
      if (!params || !params.action) return showNewsOnce();
    }).catch(function () {});
  });
})();
