// Zio TV sur Fire TV Stick : lecteur vidéo d'Android derrière l'interface, et touches de la télécommande Amazon.
// Ailleurs (Samsung, ordi, téléphone), ce fichier ne change rien.
var FireTV = (function () {
  var F = { on: window.ZIOTV_APP === 'firetv' && !!window.ZioNative };
  if (!F.on) return F;
  var N = window.ZioNative, root = document.documentElement;
  root.classList.add('firetv');

  // ---------- Faux élément <video> : même mode d'emploi, mais c'est le lecteur Android qui lit ----------
  F.video = (function () {
    var on = {}, src = '', sig = '', gen = 0, t = 0, d = NaN, b = 0, at = 0, playing = false, paused = true, loaded = false;
    var info = { w: 0, h: 0, drop: 0, total: 0 }, fit = 'contain';
    var V = { isNative: true, headers: null, live: false, error: null, muted: false, playbackRate: 1, readyState: 0, audioTracks: [], textTracks: [] };
    function emit(ev) { (on[ev] || []).slice().forEach(function (f) { f.call(V, { type: ev }); }); }
    function clock() { return playing ? Math.min(t + (Date.now() - at) / 1000, isFinite(d) ? d : Infinity) : t; }
    function reset() { sig = ''; t = 0; d = NaN; b = 0; playing = false; paused = true; loaded = false; V.error = null; V.readyState = 0; V.audioTracks = []; V.textTracks = []; info = { w: 0, h: 0, drop: 0, total: 0 }; }
    V.addEventListener = function (ev, f) { (on[ev] = on[ev] || []).push(f); };
    V.removeEventListener = function (ev, f) { on[ev] = (on[ev] || []).filter(function (x) { return x !== f; }); };
    V.play = function () { paused = false; N.play(); emit('play'); return Promise.resolve(); };
    V.pause = function () { t = clock(); at = Date.now(); playing = false; if (!paused) { paused = true; N.pause(); emit('pause'); } };
    V.load = function () {};
    V.removeAttribute = function (a) { if (a === 'src' && src) { src = ''; gen++; reset(); N.stop(); } };
    V.getVideoPlaybackQuality = function () { return { droppedVideoFrames: info.drop, totalVideoFrames: info.total }; };
    V.style = {};
    Object.defineProperty(V.style, 'objectFit', { get: function () { return fit; }, set: function (x) { fit = x; N.setFit(x); } });
    Object.defineProperties(V, {
      src: { get: function () { return src; }, set: function (u) {
        reset(); src = u; gen++;
        var h = V.headers || {};
        N.load(gen, u, h.ua || '', h.ref || '', !!V.live);
      } },
      currentTime: { get: clock, set: function (x) { t = Math.max(0, x); at = Date.now(); N.seek(t); emit('timeupdate'); } },
      duration: { get: function () { return d; } },
      paused: { get: function () { return paused; } },
      videoWidth: { get: function () { return info.w; } },
      videoHeight: { get: function () { return info.h; } },
      buffered: { get: function () { return { length: b > 0 ? 1 : 0, start: function () { return 0; }, end: function () { return b; } }; } }
    });
    function tracks(m) {
      V.audioTracks = m.audio.map(function (a, i) {
        var x = { language: a.lang, label: a.label, _on: a.on };
        Object.defineProperty(x, 'enabled', { get: function () { return x._on; }, set: function (v) { if (v && !x._on) { V.audioTracks.forEach(function (o) { o._on = false; }); x._on = true; N.setAudio(i); } } });
        return x;
      });
      V.textTracks = m.subs.map(function (s, i) {
        var x = { kind: 'subtitles', language: s.lang, label: s.label, _on: s.on };
        Object.defineProperty(x, 'mode', { get: function () { return x._on ? 'showing' : 'disabled'; }, set: function (v) {
          if (v === 'showing' && !x._on) { V.textTracks.forEach(function (o) { o._on = false; }); x._on = true; N.setSub(i); }
          else if (v !== 'showing' && x._on) { x._on = false; N.setSub(-1); }
        } });
        return x;
      });
    }
    // Nouvelles du lecteur Android. `g` = numéro du chargement : ce qui vient d'une chaîne déjà quittée est ignoré.
    F.fromPlayer = function (g, ev, m) {
      if (g !== gen || !src) return;
      m = m || {};
      if (ev === 'state') {
        t = m.t; at = Date.now(); b = m.b; if (m.d > 0) d = m.d; playing = !!m.playing; info.drop = m.drop || 0; info.total = m.total || 0;
        emit('timeupdate'); return;
      }
      if (ev === 'size') { info.w = m.w; info.h = m.h; return; }
      if (ev === 'tracks') {
        // Seulement si la liste change : un simple changement de piste ne doit pas relancer le choix automatique.
        var k = JSON.stringify([m.audio.map(function (x) { return x.lang + x.label; }), m.subs.map(function (x) { return x.lang + x.label; })]), same = k === sig;
        if (m.mute && !same) UI.toast('Son non lu par cet appareil (' + ({ 'audio/mpeg-L2': 'MP2', 'audio/ac3': 'Dolby AC3', 'audio/eac3': 'Dolby E-AC3', 'audio/vnd.dts': 'DTS', 'audio/vnd.dts.hd': 'DTS-HD', 'audio/true-hd': 'TrueHD' }[m.mute] || m.mute.replace('audio/', '')) + ')');
        sig = k; tracks(m); if (loaded && !same) emit('loadedmetadata'); return;
      }
      if (ev === 'ready') { if (m.d > 0) d = m.d; V.readyState = 4; if (!loaded) { loaded = true; emit('loadedmetadata'); } return; }
      if (ev === 'playing') { playing = true; paused = false; at = Date.now(); emit('playing'); return; }
      if (ev === 'waiting') { t = clock(); playing = false; at = Date.now(); emit('waiting'); return; }
      if (ev === 'ended') { t = isFinite(d) ? d : t; playing = false; paused = true; emit('ended'); return; }
      if (ev === 'error') { playing = false; V.error = { code: m.code, message: m.message }; emit('error'); }
    };
    return V;
  })();

  // ---------- Télécommande ----------
  // Appelé par l'app Android. « menu » = touche ☰, ou OK maintenu.
  F.key = function (a) {
    if (!window.App || !document.getElementById('player')) return;
    var s = document.activeElement;
    if (s && /^(INPUT|SELECT|TEXTAREA)$/.test(s.tagName)) { s.blur(); if (a === 'back' || a === 'ok') return; }
    if (a === 'menu') { if (Player.isOpen()) Nav.press('options'); else if (!sheet) openSheet(Nav.current); return; }
    Nav.press(a);
  };
  // Touche Accueil de la télécommande : on arrête la lecture (la position est gardée).
  F.background = function () { if (window.Player && Player.isOpen()) Player.close(); };
  F.exit = function () { N.exit(); };

  // ---------- Menu d'actions (remplace les boutons de couleur, absents de la télécommande) ----------
  var sheet = null, sel = 0;
  function openSheet(el) {
    var acts = el ? Mobile.actionsFor(el) : [];
    if (!acts.length) { UI.toast('Pas d’action ici'); return; }
    var it = UI.items.get(el);
    sheet = document.createElement('div'); sheet.id = 'f-sheet'; sel = 0;
    sheet.innerHTML = '<div><h4></h4></div>';
    sheet.querySelector('h4').textContent = el._m ? (el._m.away ? el._m.home + ' – ' + el._m.away : el._m.title) : el._hide ? el._hide.name : it ? UI.name(it) : '';
    acts.forEach(function (a, i) {
      var b = document.createElement('button'); b.textContent = a.label; if (!i) b.className = 'cur';
      sheet.firstChild.appendChild(b);
    });
    sheet._acts = acts;
    document.body.appendChild(sheet);
    Nav.push(sheetKey);
  }
  function closeSheet() { if (sheet) sheet.remove(); sheet = null; Nav.pop(sheetKey); }
  function sheetKey(a) {
    var n = sheet._acts.length;
    if (a === 'up' || a === 'down') {
      sel = (sel + (a === 'up' ? -1 : 1) + n) % n;
      Array.prototype.forEach.call(sheet.querySelectorAll('button'), function (b, i) { b.classList.toggle('cur', i === sel); });
    } else if (a === 'ok') { var run = sheet._acts[sel].run; closeSheet(); run(); }
    else if (a === 'back') closeSheet();
    return true;
  }

  F.setup = function () {
    // L'interface devient transparente seulement pendant la lecture, pour laisser voir la vidéo derrière.
    var p = document.getElementById('player');
    var sync = function () { var open = !p.classList.contains('hidden'); root.classList.toggle('playing', open); N.setPlaying(open); };
    new MutationObserver(sync).observe(p, { attributes: true, attributeFilter: ['class'] });
    var field = function (e) { return e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName); };
    document.addEventListener('focusin', function (e) { if (field(e)) N.typing(true); });
    document.addEventListener('focusout', function (e) { if (field(e)) N.typing(false); });
  };
  return F;
})();
