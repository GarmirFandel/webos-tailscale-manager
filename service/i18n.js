/*
 * Languages of the texts the service shows itself: the TV notifications.
 * The app translates everything else (app/js/i18n.js); the service sends it
 * English texts with their key (stepT/errorT in the install job).
 */
'use strict';

var childProcess = require('child_process');

var LANGS = ['en', 'it', 'es', 'fr', 'de', 'pt', 'nl', 'pl'];

var NOTIFY = {
  en: {
    secTitle: 'Tailscale security update',
    secText: 'Tailscale {installed} on this TV has known security vulnerabilities. Open Tailscale Manager to update to {latest}.',
    tsTitle: 'Tailscale update available',
    tsText: 'Tailscale {latest} is available (this TV has {installed}). Open Tailscale Manager to install it.',
    appTitle: 'Tailscale Manager update available',
    appText: 'Version {latest} is available (this TV has {installed}). Open Homebrew Channel to install it.',
    open: 'Open', later: 'Later',
    exitTitle: 'Exit node offline',
    exitText: '{name} is offline: as long as it is the exit node, this TV may have no internet.',
    exitOffText: '{name} is offline, so the exit node was turned off. The TV uses your home connection again.',
    exitStop: 'Turn it off', exitKeep: 'Keep it on', ok: 'OK'
  },
  it: {
    secTitle: 'Aggiornamento di sicurezza di Tailscale',
    secText: 'Tailscale {installed} su questa TV ha vulnerabilità di sicurezza note. Apri Tailscale Manager per aggiornare alla {latest}.',
    tsTitle: 'Aggiornamento di Tailscale disponibile',
    tsText: 'È disponibile Tailscale {latest} (su questa TV c\'è la {installed}). Apri Tailscale Manager per installarlo.',
    appTitle: 'Aggiornamento di Tailscale Manager disponibile',
    appText: 'È disponibile la versione {latest} (su questa TV c\'è la {installed}). Apri Homebrew Channel per installarla.',
    open: 'Apri', later: 'Più tardi',
    exitTitle: 'Exit node offline',
    exitText: '{name} è offline: finché resta attivo come exit node, la TV può restare senza internet.',
    exitOffText: '{name} è offline, quindi l\'exit node è stato spento. La TV usa di nuovo la connessione di casa.',
    exitStop: 'Spegni nodo', exitKeep: 'Lascia acceso', ok: 'OK'
  },
  es: {
    secTitle: 'Actualización de seguridad de Tailscale',
    secText: 'Tailscale {installed} en este televisor tiene vulnerabilidades de seguridad conocidas. Abre Tailscale Manager para actualizar a la {latest}.',
    tsTitle: 'Actualización de Tailscale disponible',
    tsText: 'Tailscale {latest} está disponible (este televisor tiene la {installed}). Abre Tailscale Manager para instalarla.',
    appTitle: 'Actualización de Tailscale Manager disponible',
    appText: 'La versión {latest} está disponible (este televisor tiene la {installed}). Abre Homebrew Channel para instalarla.',
    open: 'Abrir', later: 'Más tarde',
    exitTitle: 'Nodo de salida sin conexión',
    exitText: '{name} está sin conexión: mientras sea el nodo de salida, este televisor puede quedarse sin internet.',
    exitOffText: '{name} está sin conexión, así que se ha desactivado el nodo de salida. El televisor vuelve a usar la conexión de casa.',
    exitStop: 'Desactivar', exitKeep: 'Mantener', ok: 'OK'
  },
  fr: {
    secTitle: 'Mise à jour de sécurité de Tailscale',
    secText: 'Tailscale {installed} sur ce téléviseur présente des failles de sécurité connues. Ouvrez Tailscale Manager pour passer à la {latest}.',
    tsTitle: 'Mise à jour de Tailscale disponible',
    tsText: 'Tailscale {latest} est disponible (ce téléviseur a la {installed}). Ouvrez Tailscale Manager pour l\'installer.',
    appTitle: 'Mise à jour de Tailscale Manager disponible',
    appText: 'La version {latest} est disponible (ce téléviseur a la {installed}). Ouvrez Homebrew Channel pour l\'installer.',
    open: 'Ouvrir', later: 'Plus tard',
    exitTitle: 'Nœud de sortie hors ligne',
    exitText: '{name} est hors ligne : tant qu\'il sert de nœud de sortie, ce téléviseur peut être privé d\'internet.',
    exitOffText: '{name} est hors ligne, le nœud de sortie a donc été désactivé. Le téléviseur utilise de nouveau votre connexion.',
    exitStop: 'Désactiver', exitKeep: 'Garder', ok: 'OK'
  },
  de: {
    secTitle: 'Tailscale-Sicherheitsupdate',
    secText: 'Tailscale {installed} auf diesem Fernseher hat bekannte Sicherheitslücken. Öffne Tailscale Manager, um auf {latest} zu aktualisieren.',
    tsTitle: 'Tailscale-Update verfügbar',
    tsText: 'Tailscale {latest} ist verfügbar (auf diesem Fernseher: {installed}). Öffne Tailscale Manager, um es zu installieren.',
    appTitle: 'Tailscale Manager-Update verfügbar',
    appText: 'Version {latest} ist verfügbar (auf diesem Fernseher: {installed}). Öffne Homebrew Channel, um sie zu installieren.',
    open: 'Öffnen', later: 'Später',
    exitTitle: 'Exit-Node offline',
    exitText: '{name} ist offline: Solange er der Exit-Node ist, hat dieser Fernseher eventuell kein Internet.',
    exitOffText: '{name} ist offline, daher wurde der Exit-Node ausgeschaltet. Der Fernseher nutzt wieder deine eigene Verbindung.',
    exitStop: 'Ausschalten', exitKeep: 'Anlassen', ok: 'OK'
  },
  pt: {
    secTitle: 'Atualização de segurança do Tailscale',
    secText: 'O Tailscale {installed} nesta TV tem vulnerabilidades de segurança conhecidas. Abra o Tailscale Manager para atualizar para a {latest}.',
    tsTitle: 'Atualização do Tailscale disponível',
    tsText: 'O Tailscale {latest} está disponível (esta TV tem a {installed}). Abra o Tailscale Manager para instalá-lo.',
    appTitle: 'Atualização do Tailscale Manager disponível',
    appText: 'A versão {latest} está disponível (esta TV tem a {installed}). Abra o Homebrew Channel para instalá-la.',
    open: 'Abrir', later: 'Mais tarde',
    exitTitle: 'Nó de saída offline',
    exitText: '{name} está offline: enquanto for o nó de saída, esta TV pode ficar sem internet.',
    exitOffText: '{name} está offline, por isso o nó de saída foi desativado. A TV volta a usar a sua ligação.',
    exitStop: 'Desativar', exitKeep: 'Manter', ok: 'OK'
  },
  nl: {
    secTitle: 'Beveiligingsupdate voor Tailscale',
    secText: 'Tailscale {installed} op deze tv heeft bekende beveiligingslekken. Open Tailscale Manager om bij te werken naar {latest}.',
    tsTitle: 'Tailscale-update beschikbaar',
    tsText: 'Tailscale {latest} is beschikbaar (deze tv heeft {installed}). Open Tailscale Manager om het te installeren.',
    appTitle: 'Tailscale Manager-update beschikbaar',
    appText: 'Versie {latest} is beschikbaar (deze tv heeft {installed}). Open Homebrew Channel om die te installeren.',
    open: 'Openen', later: 'Later',
    exitTitle: 'Exit-node offline',
    exitText: '{name} is offline: zolang dit de exit-node is, heeft deze tv mogelijk geen internet.',
    exitOffText: '{name} is offline, dus de exit-node is uitgezet. De tv gebruikt weer je eigen verbinding.',
    exitStop: 'Uitzetten', exitKeep: 'Aan laten', ok: 'OK'
  },
  pl: {
    secTitle: 'Aktualizacja zabezpieczeń Tailscale',
    secText: 'Tailscale {installed} na tym telewizorze ma znane luki w zabezpieczeniach. Otwórz Tailscale Manager, aby zaktualizować do {latest}.',
    tsTitle: 'Dostępna aktualizacja Tailscale',
    tsText: 'Dostępny jest Tailscale {latest} (ten telewizor ma {installed}). Otwórz Tailscale Manager, aby go zainstalować.',
    appTitle: 'Dostępna aktualizacja Tailscale Manager',
    appText: 'Dostępna jest wersja {latest} (ten telewizor ma {installed}). Otwórz Homebrew Channel, aby ją zainstalować.',
    open: 'Otwórz', later: 'Później',
    exitTitle: 'Węzeł wyjściowy offline',
    exitText: '{name} jest offline: dopóki jest węzłem wyjściowym, ten telewizor może nie mieć internetu.',
    exitOffText: '{name} jest offline, więc węzeł wyjściowy został wyłączony. Telewizor znów używa domowego połączenia.',
    exitStop: 'Wyłącz', exitKeep: 'Zostaw', ok: 'OK'
  }
};

// 'it-IT' -> 'it'; English for anything else.
function pick(code) {
  var c = String(code || '').toLowerCase().split(/[-_]/)[0];
  return LANGS.indexOf(c) >= 0 ? c : 'en';
}

// The TV's menu language (e.g. 'it-IT'), cached for a minute. '' when it
// cannot be read: without root luna-send may not run, and Node 8 then throws.
var tvCache = null;
function tvLocale() {
  if (tvCache && Date.now() - tvCache.at < 60000) return Promise.resolve(tvCache.value);
  return new Promise(function (resolve) {
    childProcess.execFile('luna-send', ['-n', '1', '-f', 'luna://com.webos.settingsservice/getSystemSettings',
      '{"keys":["localeInfo"]}'], { timeout: 10000 }, function (err, out) {
      var value = '';
      try {
        var info = JSON.parse(out).settings.localeInfo;
        value = (info.locales && info.locales.UI) || '';
      } catch (e) { /* unknown: English */ }
      if (!err || value) tvCache = { at: Date.now(), value: value };
      resolve(value);
    });
  }).catch(function () { return ''; });
}

// The language chosen in the app ('auto': the TV's).
function resolve(setting) {
  if (setting && setting !== 'auto') return Promise.resolve(pick(setting));
  return tvLocale().then(pick);
}

function notifyTexts(lang) {
  var d = NOTIFY[lang] || NOTIFY.en;
  return function (key, vars) {
    return String(d[key] || NOTIFY.en[key]).replace(/\{(\w+)\}/g, function (m, k) {
      return vars && vars[k] != null ? vars[k] : m;
    });
  };
}

module.exports = { LANGS: LANGS, pick: pick, tvLocale: tvLocale, resolve: resolve, notifyTexts: notifyTexts };
