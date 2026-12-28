/*
 * MagicDNS names for the TV's apps (experimental, off by default).
 *
 * webOS keeps /etc read-only, so tailscaled cannot set the TV's DNS. All
 * apps, jailed ones included, ask the DNS proxy webOS runs on 127.0.0.1:53;
 * while this feature is on, magicdns.sh redirects those requests here:
 * *.ts.net names go to Tailscale (100.100.100.100), everything else goes on
 * to the TV's own proxy, which also gets the names Tailscale does not know.
 *
 * magicdns.sh starts and watches this process: `beat` changes only while
 * requests are really answered, and without it the redirect is removed.
 *
 * Usage: node magicdns-proxy.js <run dir> <supervisor pid>
 * Node 8 on the TV: keep the syntax ES2017-safe.
 */
'use strict';

var dgram = require('dgram');
var crypto = require('crypto');
var childProcess = require('child_process');
var fs = require('fs');
var path = require('path');

var RUN = process.argv[2];
var SUPERVISOR = Number(process.argv[3]);
var PORT = 53530;      // requests redirected here (see magicdns.sh)
var UP_PORT = 53531;   // requests to the TV's proxy leave from here, not redirected
var TAILSCALE_DNS = '100.100.100.100';
var TV_DNS = '127.0.0.1';
var TAILSCALE_WAIT_MS = 2000;
var PENDING_MS = 10000;
var MAX_PENDING = 2000;
var BEAT_NAME = 'beat.tailscale-manager.invalid';

var server = dgram.createSocket('udp4');
var tv = dgram.createSocket('udp4');
var ts = dgram.createSocket('udp4');
var probe = dgram.createSocket('udp4');
var pending = {}; // id sent upstream -> { id, query, port, address, at, tailscale }
var count = 0;
var beats = 0;

function questionName(m) {
  var at = 12, labels = [];
  while (at < m.length && m[at]) {
    if (m[at] > 63) return '';
    labels.push(m.toString('latin1', at + 1, at + 1 + m[at]));
    at += m[at] + 1;
  }
  return labels.join('.').toLowerCase();
}

// Forwards the query with a new random id.
function ask(entry, tailscale) {
  if (count >= MAX_PENDING) return;
  var id;
  do { id = crypto.randomBytes(2).readUInt16BE(0); } while (pending[id]);
  var q = Buffer.from(entry.query);
  q.writeUInt16BE(id, 0);
  entry.at = Date.now();
  entry.tailscale = tailscale;
  pending[id] = entry;
  count++;
  if (tailscale) ts.send(q, 53, TAILSCALE_DNS, ignore);
  else tv.send(q, 53, TV_DNS, ignore);
}

function take(id) {
  var e = pending[id];
  delete pending[id];
  count--;
  return e;
}

function ignore() { /* unreachable: the pending sweep takes over */ }

server.on('message', function (m, from) {
  if (m.length < 17) return;
  var name = questionName(m);
  if (name === BEAT_NAME) { server.send(m, from.port, from.address, ignore); return; }
  ask({ id: m.readUInt16BE(0), query: m, port: from.port, address: from.address }, /\.ts\.net$/.test(name));
});

function onAnswer(m, fromTailscale) {
  if (m.length < 12) return;
  var id = m.readUInt16BE(0);
  if (!pending[id] || pending[id].tailscale !== fromTailscale) return;
  var e = take(id);
  // Not a name of this tailnet (e.g. somebody's Funnel): the TV's own DNS.
  if (fromTailscale && (m[3] & 15) !== 0) { ask(e, false); return; }
  var out = Buffer.from(m);
  out.writeUInt16BE(e.id, 0);
  server.send(out, e.port, e.address, ignore);
}

ts.on('message', function (m, from) { if (from.address === TAILSCALE_DNS && from.port === 53) onAnswer(m, true); });
tv.on('message', function (m, from) { if (from.address === TV_DNS && from.port === 53) onAnswer(m, false); });

// Tailscale off or slow: ask the TV's proxy. Its unanswered requests are dropped.
setInterval(function () {
  var now = Date.now();
  Object.keys(pending).forEach(function (id) {
    var e = pending[id];
    if (e.tailscale && now - e.at > TAILSCALE_WAIT_MS) ask(take(id), false);
    else if (now - e.at > PENDING_MS) take(id);
  });
}, 500);

// Heartbeat: a request to ourselves, answered above.
function beatQuery() {
  var parts = [Buffer.from([0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0])];
  BEAT_NAME.split('.').forEach(function (l) { parts.push(Buffer.from([l.length]), Buffer.from(l)); });
  parts.push(Buffer.from([0, 0, 1, 0, 1]));
  return Buffer.concat(parts);
}
probe.on('message', function () {
  try { fs.writeFileSync(path.join(RUN, 'beat'), String(++beats)); } catch (e) { fail(e); }
});
setInterval(function () {
  // Without its supervisor nobody would remove the redirect: do it here.
  try { process.kill(SUPERVISOR, 0); } catch (e) { fail(new Error('supervisor gone')); }
  probe.send(beatQuery(), PORT, '127.0.0.1', ignore);
}, 2000);

function fail(err) {
  console.error('magicdns: ' + err.message);
  try { childProcess.execFileSync('/bin/sh', [path.join(RUN, 'magicdns.sh'), 'unhook'], { timeout: 10000 }); } catch (e) { /* the supervisor does it too */ }
  process.exit(1);
}
[server, tv, ts, probe].forEach(function (s) { s.on('error', fail); });
process.on('uncaughtException', fail);

ts.bind(0);
probe.bind(0, '127.0.0.1');
tv.bind(UP_PORT, '127.0.0.1', function () {
  server.bind(PORT, '127.0.0.1', function () { probe.send(beatQuery(), PORT, '127.0.0.1', ignore); });
});
