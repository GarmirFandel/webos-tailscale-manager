/*
 * Fake service responses, used ONLY when the page runs outside webOS
 * (desktop browser, for layout work). On the TV PalmServiceBridge exists
 * and this file does nothing.
 */
(function () {
  'use strict';
  if (typeof PalmServiceBridge !== 'undefined') return;

  var running = true;
  var loggedOut = false;
  var langSetting = 'auto';
  var exitNodeId = '';
  var loginStarted = false;
  // ?mock=missing in the URL simulates a TV without Tailscale.
  var installed = /mock=missing/.test(location.search) ? null : /mock=uptodate/.test(location.search) ? '1.108.0' : '1.106.6';
  var jobStart = 0;
  var selfName = 'living-room-tv';
  var jobTarget = '1.108.0';
  var removing = false;
  var pings = 0;
  var notifyOn = true;
  var bootOn = true;
  // ?mock=news: the first launch after an update of the app.
  var extra = { exitAutoOff: false, showNews: true, newsSeen: /mock=news/.test(location.search) ? '1.3.0' : '1.3.1' };
  var profiles = [
    { id: 'a1', name: 'alice@example.com', displayName: 'Alice', tailnet: 'example.github' },
    { id: 'b2', name: 'work@example.org', displayName: 'Work', tailnet: 'example.org' }
  ];
  var currentProfile = 'a1';
  // ?mock=warn: a health warning and a key about to expire.
  var warn = /mock=warn/.test(location.search);
  // ?mock=appupdate: a newer Tailscale Manager in the repository.
  var APP_VERSION = '1.3.1';
  var appLatest = /mock=appupdate/.test(location.search) ? '1.9.0' : APP_VERSION;
  // ?mock=noroot simulates the service without root (as after an app update).
  var rooted = !/mock=noroot/.test(location.search);
  // ?mock=noinfo: also getInfo fails until root is granted (a first install on
  // webOS 6); ?mock=silent: the service never answers.
  var noInfo = /mock=noinfo/.test(location.search);
  var silent = /mock=silent/.test(location.search);
  if (noInfo) rooted = false;
  var JOB_MS = 6000;

  function jobRunning() { return jobStart && Date.now() - jobStart < JOB_MS; }

  // Like the service: vulnerable before 1.104.4 (?mock=vuln: the installed one too).
  function secOf(v) {
    var old = !!v && (Number(v.split('.')[1]) < 104 || (/mock=vuln/.test(location.search) && v === '1.106.6'));
    return { known: true, vulnerable: old, ids: old ? ['TS-2026-014', 'TS-2026-015', 'TS-2026-016', 'TS-2026-017'] : [], fixed: old ? '1.108.0' : '' };
  }

  function mockJob() {
    if (!jobStart) return { state: 'idle' };
    var t = (Date.now() - jobStart) / JOB_MS;
    if (removing) {
      if (t >= 1) { installed = null; return { state: 'done', kind: 'uninstall', stepT: ['Tailscale was removed from this TV.', {}] }; }
      return { state: 'running', kind: 'uninstall', progress: null, stepT: [t < 0.5 ? 'Logging out the accounts…' : 'Removing Tailscale…', {}] };
    }
    var v = jobTarget;
    if (t >= 1) {
      // A new installation has no account yet.
      if (!installed) { loggedOut = true; profiles = []; currentProfile = ''; }
      installed = v;
      return { state: 'done', stepT: ['Tailscale {v} is installed', { v: v }], version: v };
    }
    if (t < 0.6) return { state: 'running', stepT: ['Downloading Tailscale {v}…', { v: v }], progress: t / 0.6, version: v };
    return { state: 'running', stepT: [t < 0.8 ? 'Verifying the download…' : 'Starting Tailscale…', {}], progress: null, version: v };
  }

  var ago = function (min) { return new Date(Date.now() - min * 60000).toISOString(); };
  var peer = function (name, os, ip, online, lastSeenMin, extra) {
    var p = {
      id: 'id-' + name, hostName: name, dnsName: name + '.example.ts.net', os: os,
      ips: [ip, 'fd7a:115c:a1e0::' + ip.split('.')[3]],
      online: online, active: online, lastSeen: online ? null : ago(lastSeenMin),
      exitNode: false, exitNodeOption: false, relay: 'fra', curAddr: '',
      rxBytes: online ? 1843200 : 0, txBytes: online ? 524288 : 0,
      created: '2025-06-25T21:05:55Z', keyExpiry: '2027-03-01T10:00:00Z', tags: [], routes: []
    };
    for (var k in extra) p[k] = extra[k];
    return p;
  };

  function peers() {
    var list = [
      peer('nas', 'linux', '100.64.0.2', true, 0, { exitNodeOption: true, curAddr: '192.168.1.20:41641', routes: ['0.0.0.0/0', '::/0', '192.168.1.0/24'] }),
      peer('vps', 'linux', '100.64.0.8', true, 0, { exitNodeOption: true, tags: ['tag:server'] }),
      peer('desktop-pc', 'windows', '100.64.0.3', true),
      peer('phone', 'android', '100.64.0.4', false, 60 * 48),
      peer('laptop', 'macOS', '100.64.0.5', false, 95),
      peer('raspberry', 'linux', '100.64.0.6', false, 60 * 24 * 71, { exitNodeOption: true })
    ];
    // ?mock=mullvad: a tailnet with the Mullvad add-on (many exit nodes).
    if (/mock=mullvad/.test(location.search)) {
      [['us-nyc', 'New York, USA'], ['us-lax', 'Los Angeles, USA'], ['de-fra', 'Frankfurt, Germany'],
       ['it-mil', 'Milan, Italy'], ['gb-lon', 'London, UK'], ['jp-tyo', 'Tokyo, Japan']].forEach(function (c, i) {
        for (var n = 1; n <= 8; n++) {
          var m = peer(c[0] + '-wg-' + (300 + n), 'linux', '100.70.' + i + '.' + n, true, 0, { exitNodeOption: true });
          m.dnsName = m.hostName + '.mullvad.ts.net';
          m.mullvad = true;
          m.location = c[1];
          list.push(m);
        }
      });
    }
    list.forEach(function (p) { p.exitNode = p.id === exitNodeId; });
    return list;
  }

  window.MockLuna = function (uri, params) {
    var method = uri.split('/').pop();
    return new Promise(function (resolve) {
      setTimeout(function () {
        if (silent && /tailscale\.service/.test(uri)) return;
        if (method === 'getInfo' && noInfo && !rooted) resolve({ returnValue: false, errorText: 'spawn EACCES' });
        else if (method === 'getInfo') resolve({ returnValue: true, serviceVersion: APP_VERSION, uid: rooted ? 0 : 1000, elevated: rooted, daemonSocket: true,
          // ?tv=de-DE: the TV's menu language.
          tvLocale: (/[?&]tv=([\w-]+)/.exec(location.search) || [])[1] || 'en-GB' });
        else if (method === 'logout') {
          running = false; loggedOut = true; exitNodeId = ''; loginStarted = false;
          // Like tailscaled: logging out removes that account from the TV.
          profiles = profiles.filter(function (p) { return p.id !== currentProfile; });
          currentProfile = '';
          resolve({ returnValue: true });
        }
        else if (method === 'setRunning') { running = params.running; resolve({ returnValue: true }); }
        else if (method === 'login') { loginStarted = true; resolve({ returnValue: true }); }
        else if (method === 'setExitNode') { setTimeout(function () { exitNodeId = params.id; }, 2000); resolve({ returnValue: true }); }
        else if (method === 'exec') { rooted = true; resolve({ returnValue: true }); }
        else if (method === 'getSettings') resolve(Object.assign({ returnValue: true, notify: notifyOn, lastCheck: null, scheduled: true, bootStart: installed ? bootOn : null, language: langSetting }, extra));
        else if (method === 'setSettings') {
          if (params.language) langSetting = params.language;
          if (typeof params.notify === 'boolean') notifyOn = params.notify;
          if (typeof params.bootStart === 'boolean') bootOn = params.bootStart;
          Object.keys(extra).forEach(function (k) { if (k in params) extra[k] = params[k]; });
          resolve(Object.assign({ returnValue: true, notify: notifyOn, bootStart: bootOn, language: langSetting }, extra));
        }
        else if (method === 'getName') resolve({ returnValue: true, name: selfName, current: selfName, suggested: selfName || 'lg-oled55c15la' });
        // Like the TV: the new name shows up a few seconds later.
        else if (method === 'setName') { setTimeout(function () { selfName = params.name; }, 3000); resolve({ returnValue: true, name: params.name }); }
        else if (method === 'profiles') resolve({
          returnValue: true, currentId: loggedOut ? '' : currentProfile,
          profiles: profiles.map(function (p) { return Object.assign({ current: !loggedOut && p.id === currentProfile }, p); })
        });
        else if (method === 'switchProfile') { currentProfile = params.id; loggedOut = false; running = true; resolve({ returnValue: true }); }
        else if (method === 'addProfile') { loggedOut = true; loginStarted = true; resolve({ returnValue: true }); }
        else if (method === 'ping') {
          setTimeout(function () {
            // The relayed one: uneven, and now and then lost.
            var i = pings++ % 10;
            if (params.ip === '100.64.0.8' && i === 5) { resolve({ returnValue: false, errorText: 'no answer from the device' }); return; }
            resolve(params.ip === '100.64.0.8'
              ? { returnValue: true, latencyMs: [38.4, 38.9, 43.2, 95.8, 37.6, 0, 91.4, 40.5, 37.2, 38.1][i], endpoint: '', derp: 'fra' }
              : { returnValue: true, latencyMs: 4.2, endpoint: '192.168.1.20:41641', derp: '' });
          }, 600);
          return;
        }
        else if (/mock=offline/.test(location.search) && /^check/.test(method)) resolve({ returnValue: false, errorText: 'Cannot reach pkgs.tailscale.com' });
        else if (method === 'checkAppUpdate') resolve({ returnValue: true, installed: APP_VERSION, latest: appLatest, updateAvailable: appLatest !== APP_VERSION });
        else if (method === 'checkUpdate') resolve({
          returnValue: true, root: rooted, installed: rooted ? installed : null, latest: '1.108.0', arch: 'arm64',
          updateAvailable: !!installed && installed !== '1.108.0',
          security: secOf(installed)
        });
        else if (method === 'startUpdate') { removing = false; jobTarget = params.version || '1.108.0'; jobStart = Date.now(); resolve({ returnValue: true, job: mockJob() }); }
        else if (method === 'uninstall') { removing = true; jobStart = Date.now(); resolve({ returnValue: true, job: mockJob() }); }
        else if (method === 'listVersions') resolve({
          returnValue: true, installed: installed, latest: '1.108.0',
          versions: [
            { version: '1.108.0', date: '2026-12-10T10:00:00Z', latest: true },
            { version: '1.106.6', date: '2026-11-20T10:00:00Z', latest: false },
            { version: '1.104.7', date: '2026-10-15T10:00:00Z', latest: false },
            { version: '1.102.3', date: '2026-09-02T10:00:00Z', latest: false },
            { version: '1.100.4', date: '2026-07-28T10:00:00Z', latest: false }
          ].map(function (v) { v.security = secOf(v.version); return v; })
        });
        else if (method === 'releaseNotes') resolve({
          returnValue: true, installed: APP_VERSION,
          releases: ['1.3.1', '1.3.0', '1.2.2', '1.2.1', '1.2.0', '1.1.1', '1.1.0', '1.0.1', '1.0.0'].map(function (v, i) {
            return { version: v, date: '2026-12-' + (29 - i) + 'T10:00:00Z', notes: '### New\n- **Something new:** what it does, in a line or two, long enough to wrap at the end of the panel on a TV screen.\n- Something else, with `code`.\n\n### Fixed\n- A [bug](https://example.com).' +
              (i ? '' : new Array(14).join('\n- One more fix, to make these notes longer than the panel.')) };
          })
        });
        else if (method === 'updateStatus') resolve({ returnValue: true, job: mockJob() });
        else if (method === 'status' && (!installed || jobRunning())) resolve({ returnValue: false, errorText: 'tailscaled is not running' });
        else if (method === 'status') resolve({
          returnValue: true,
          backendState: loggedOut ? 'NeedsLogin' : (running ? 'Running' : 'Stopped'),
          authURL: loggedOut && loginStarted ? 'https://login.tailscale.com/a/0123456789abcd' : '',
          version: '1.106.6-mock',
          tailnet: { name: (profiles.filter(function (p) { return p.id === currentProfile; })[0] || {}).tailnet || '', magicDNSSuffix: 'example.ts.net' },
          self: peer(selfName, 'linux', '100.101.102.103', true, 0,
            warn ? { keyExpiry: new Date(Date.now() + 5 * 86400000).toISOString() } : {}),
          peers: peers(),
          exitNodeId: exitNodeId,
          health: warn ? ['Tailscale could not connect to the Frankfurt relay server. Your connection might be slower.',
            'writing to "/etc/resolv.pre-tailscale-backup.conf": read-only file system'] : []

        });
        else resolve({ returnValue: true });
      }, 150);
    });
  };

  // Screenshots: ?shot=settings|peer|versions opens that panel after loading.
  var shot = (/[?&]shot=(\w+)/.exec(location.search) || [])[1];
  if (shot) {
    setTimeout(function () {
      if (shot === 'peer') {
        var peers = document.querySelectorAll('.peer');
        for (var i = 0; i < peers.length; i++) if (/vps/.test(peers[i].textContent)) peers[i].click();
        return;
      }
      document.getElementById('settings-btn').click();
      if (shot === 'versions') setTimeout(function () { document.querySelector('[data-action=versions]').click(); }, 300);
    }, 1200);
  }
})();
