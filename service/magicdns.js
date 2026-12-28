/*
 * Turns the MagicDNS names on and off (see magicdns.sh and
 * magicdns-proxy.js), checking that names and internet really work.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');
var pkg = require('./package.json');

var SCRIPT = path.join(__dirname, 'magicdns.sh');
var RUN = '/tmp/tailscale-manager-magicdns';
var STATE = '/var/lib/tailscale-manager/magicdns';
var ERROR = '/var/lib/tailscale-manager/magicdns-error';
var INTERNET_NAME = 'pkgs.tailscale.com';

var UNSUPPORTED = 'This TV handles DNS in a different way: MagicDNS cannot be turned on.';
var FAILED = 'MagicDNS did not work on this TV, so it was turned off again.';

function read(file) { try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { return ''; } }
function remove(file) { try { fs.unlinkSync(file); } catch (e) { /* not there */ } }
function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function supervisorPid() {
  var pid = read(RUN + '/pid');
  return pid && /magicdns/.test(read('/proc/' + pid + '/cmdline')) ? Number(pid) : 0;
}

function waitFor(check, ms) {
  var until = Date.now() + ms;
  function loop() {
    if (check()) return Promise.resolve(true);
    if (Date.now() > until) return Promise.resolve(false);
    return delay(300).then(loop);
  }
  return loop();
}

function start() {
  childProcess.spawn('/bin/sh', [SCRIPT], { detached: true, stdio: 'ignore' }).unref();
}

function stop() {
  var pid = supervisorPid();
  if (pid) { try { process.kill(pid, 'SIGTERM'); } catch (e) { /* gone */ } }
  return waitFor(function () { return !supervisorPid(); }, 6000).then(function (ok) {
    if (!ok) { try { process.kill(pid, 'SIGKILL'); } catch (e) { /* gone */ } }
    // Whatever happened, the redirect must go.
    return new Promise(function (resolve) {
      childProcess.execFile('/bin/sh', [SCRIPT, 'unhook'], { timeout: 15000 }, function () { resolve(); });
    });
  });
}

// The system's resolver, in a new process (it reads resolv.conf once).
function lookup(name) {
  return new Promise(function (resolve) {
    childProcess.execFile(process.execPath, ['-e',
      'require("dns").lookup(process.argv[1],{all:true},function(e,a){console.log(e?"":a.map(function(x){return x.address}).join(" "))})', name],
    { timeout: 8000 }, function (err, out) { resolve(err ? [] : String(out).trim().split(' ').filter(Boolean)); });
  });
}

// Only the setup seen on webOS so far: every request goes to 127.0.0.1.
function supported() {
  var servers = read('/etc/resolv.conf').split('\n').map(function (l) { return (/^nameserver\s+(\S+)/.exec(l) || [])[1]; }).filter(Boolean);
  return servers.indexOf('127.0.0.1') >= 0 &&
    servers.every(function (s) { return s === '127.0.0.1' || s === '::1'; }) &&
    fs.existsSync('/sys/class/net/tailscale0');
}

function getState() {
  return { on: fs.existsSync(STATE), error: read(ERROR) };
}

// `status`: tailscaled's own (not summarized) status.
function enable(status) {
  var self = status.Self || {};
  var name = String(self.DNSName || '').replace(/\.$/, '');
  if (status.BackendState !== 'Running' || !name) throw new Error('Connect Tailscale before turning on MagicDNS.');
  if (!status.CurrentTailnet || !status.CurrentTailnet.MagicDNSEnabled) throw new Error('MagicDNS is turned off in the Tailscale admin console.');
  if (!supported()) throw new Error(UNSUPPORTED);
  var hadInternet;
  return stop().then(function () { return lookup(INTERNET_NAME); }).then(function (a) {
    hadInternet = a.length > 0;
    if (!fs.existsSync(path.dirname(STATE))) fs.mkdirSync(path.dirname(STATE));
    if (!fs.existsSync(RUN)) fs.mkdirSync(RUN);
    remove(ERROR);
    remove(RUN + '/log');
    fs.writeFileSync(RUN + '/trial', '');
    fs.writeFileSync(STATE, 'trial\n');
    start();
    return waitFor(function () { return fs.existsSync(RUN + '/hooked') || !fs.existsSync(STATE); }, 15000);
  }).then(function () {
    if (!fs.existsSync(RUN + '/hooked')) return false;
    return Promise.all([lookup(name), lookup(INTERNET_NAME)]).then(function (r) {
      return r[0].some(function (ip) { return (self.TailscaleIPs || []).indexOf(ip) >= 0; }) && (r[1].length > 0 || !hadInternet);
    });
  }).then(function (ok) {
    if (ok) return getState();
    var unsupported = read(ERROR) === 'unsupported';
    return disable().then(function () { throw new Error(unsupported ? UNSUPPORTED : FAILED); });
  });
}

function disable() {
  remove(STATE);
  remove(ERROR);
  return stop().then(getState);
}

// At service start: takes over after an app update, or if it is not running.
function ensureRunning() {
  if (process.getuid() !== 0 || !fs.existsSync(STATE)) return;
  if (!supervisorPid()) { start(); return; }
  var running = '';
  try { running = JSON.parse(read(RUN + '/package.json')).version; } catch (e) { return; /* just starting */ }
  if (running !== pkg.version) stop().then(start);
}

module.exports = { enable: enable, disable: disable, getState: getState, ensureRunning: ensureRunning };
