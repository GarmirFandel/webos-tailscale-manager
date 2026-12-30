/*
 * Minimal Luna bus client using the PalmServiceBridge built into the
 * webOS web engine (no webOSTV.js dependency). One-shot calls only.
 * Outside the TV (desktop browser) it falls back to window.MockLuna.
 */
(function () {
  'use strict';

  var SERVICE = 'luna://com.github.garmirfandel.tailscale.service/';
  // Bridges must stay referenced until they answer, or they get collected.
  var inFlight = [];

  function call(uri, params) {
    return new Promise(function (resolve, reject) {
      if (typeof PalmServiceBridge === 'undefined') {
        if (window.MockLuna) {
          window.MockLuna(uri, params || {}).then(function (res) {
            if (res.returnValue === false) reject(new Error(res.errorText || ('Call failed: ' + uri)));
            else resolve(res);
          }, reject);
          return;
        }
        reject(new Error('Luna bus not available'));
        return;
      }
      var bridge = new PalmServiceBridge();
      inFlight.push(bridge);
      bridge.onservicecallback = function (raw) {
        var i = inFlight.indexOf(bridge);
        if (i >= 0) inFlight.splice(i, 1);
        var res;
        try { res = JSON.parse(raw); } catch (e) { reject(new Error('Invalid response from ' + uri)); return; }
        if (res.returnValue === false) {
          reject(new Error(res.errorText || ('Call failed: ' + uri)));
        } else {
          resolve(res);
        }
      };
      bridge.call(uri, JSON.stringify(params || {}));
    });
  }

  // These only ask the TV itself (the service gives up on tailscaled after 10
  // seconds). Without an answer something is stuck: say so, instead of a
  // spinner that never ends.
  var LOCAL = /^(getInfo|status|getSettings|setSettings|profiles|updateStatus|setExitNode|setRunning|restart)$/;
  var LOCAL_TIMEOUT_MS = 15000;

  function service(method, params) {
    var answer = call(SERVICE + method, params);
    return LOCAL.test(method) ? inTime(answer, LOCAL_TIMEOUT_MS) : answer;
  }

  // `text`: what to say when no answer comes within `ms`.
  function inTime(answer, ms, text) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        var err = new Error(text || I18N.t('The app service does not answer'));
        err.silent = true;
        reject(err);
      }, ms);
      answer.then(function (res) { clearTimeout(timer); resolve(res); }, function (err) { clearTimeout(timer); reject(err); });
    });
  }

  window.Luna = {
    call: call,
    inTime: inTime,
    service: service
  };
})();
