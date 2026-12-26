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
    if (kb && a === 'menu') return;
    if (a === 'menu') { if (Player.isOpen()) Nav.press('options'); else if (!sheet) openSheet(Nav.current); return; }
    Nav.press(a);
  };
  // Touche Accueil de la télécommande : on arrête la lecture (la position est gardée).
  F.background = function () { if (window.Player && Player.isOpen()) Player.close(); App.remember(); Sources.trim(); };
  // Retour après plus de 2 h (app 1.4) : la page ne se recharge que si une version plus récente est en ligne.
  F.foreground = function () {
    var s = document.querySelector('script[src*="js/app.js"]');
    if (!s || window.ZIOTV_ORIGIN !== 'en ligne') return location.reload();
    var x = new XMLHttpRequest(); x.timeout = 8000;
    x.onload = function () { var m = /var VERSION = '([^']+)'/.exec(x.responseText); if (m && m[1] !== App.version) location.reload(); else App.refresh(); };
    x.onerror = x.ontimeout = function () { App.refresh(); };
    x.open('GET', s.src.split('?')[0] + '?t=' + Date.now()); x.send();
  };
  F.exit = function () { N.exit(); };

  // ---------- Menu d'actions (remplace les boutons de couleur, absents de la télécommande) ----------
  var sheet = null, sel = 0;
  function openSheet(el) {
    var acts = el ? Mobile.actionsFor(el) : [];
    if (!acts.length) { UI.toast('Pas d’action ici'); return; }
    var it = UI.items.get(el);
    showSheet(el._m ? (el._m.away ? el._m.home + ' – ' + el._m.away : el._m.title) : el._hide ? el._hide.name : it ? UI.name(it) : '', '', acts);
  }
  function showSheet(title, text, acts) {
    if (sheet) closeSheet();
    sheet = document.createElement('div'); sheet.id = 'f-sheet'; sel = 0;
    sheet.innerHTML = '<div><h4></h4><p></p></div>';
    sheet.querySelector('h4').textContent = title; sheet.querySelector('p').textContent = text;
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
    if (!n && a !== 'back') return true;
    if (a === 'up' || a === 'down') {
      sel = (sel + (a === 'up' ? -1 : 1) + n) % n;
      Array.prototype.forEach.call(sheet.querySelectorAll('button'), function (b, i) { b.classList.toggle('cur', i === sel); });
    } else if (a === 'ok') { var run = sheet._acts[sel].run; closeSheet(); run(); }
    else if (a === 'back') { if (sheet._back) sheet._back(); closeSheet(); }
    return true;
  }

  // ---------- Clavier à l'écran ----------
  // Seulement pour les apps 1.1 et 1.2, qui ne savent pas ouvrir correctement celui du Fire TV. Les suivantes : F.edit, plus bas.
  var ROWS = ['1234567890', 'azertyuiop', 'qsdfghjklm', 'wxcvbn.:/-', '_@?=&%+#!*'], ALT = { '_': '$', '@': '~', '?': ',', '=': ';', '&': "'", '%': '"', '+': '(', '#': ')', '!': '[', '*': ']' };
  var kb = null, kr = 1, kc = 0, maj = false;
  function keyboard(el) {
    if (kb) return;
    kb = document.createElement('div'); kb.id = 'f-kb'; kb._el = el; kr = 1; kc = 0; maj = false;
    var lab = el.closest('.field'), title = lab && lab.querySelector('label') ? lab.querySelector('label').textContent : el.placeholder || 'Texte';
    kb.innerHTML = '<div><h4></h4><p></p><div class="k"></div><small>⏪ effacer · Lecture/Pause valider · Retour fermer</small></div>';
    kb.querySelector('h4').textContent = title;
    var rows = ROWS.map(function (r) { return r.split('').map(function (c) { return { c: c }; }); });
    rows.push([{ t: 'Maj', f: 'maj' }, { t: 'Espace', c: ' ' }, { t: 'http://', c: 'http://' }, { t: '.com', c: '.com' }, { t: 'Effacer', f: 'del' }, { t: 'Tout effacer', f: 'clear' }]
      .concat([{ t: 'Valider', f: 'ok' }]));
    kb._rows = rows;
    rows.forEach(function (r) {
      var line = document.createElement('div');
      r.forEach(function (k) { k.el = document.createElement('b'); if (k.t) k.el.className = 'w'; line.appendChild(k.el); });
      kb.querySelector('.k').appendChild(line);
    });
    document.body.appendChild(kb); Nav.push(kbKey); paintKb();
  }
  function glyph(k) { return k.t ? k.c || '' : !maj ? k.c : ALT[k.c] || k.c.toUpperCase(); }
  function paintKb() {
    kb.querySelector('p').textContent = kb._el.value;      // en clair, même un mot de passe : à la télécommande, il faut voir ce qu'on tape
    var p = kb.querySelector('p'); p.scrollLeft = p.scrollWidth;
    kb._rows.forEach(function (r, i) { r.forEach(function (k, j) {
      k.el.textContent = k.t || glyph(k); k.el.classList.toggle('cur', i === kr && j === kc); k.el.classList.toggle('on', k.f === 'maj' && maj);
    }); });
  }
  function put(v) { kb._el.value = v; kb._el.dispatchEvent(new Event('input')); }
  function closeKb() { var el = kb._el; kb.remove(); kb = null; Nav.pop(kbKey); if (document.body.contains(el)) Nav.focus(el); }
  function kbKey(a) {
    var v = kb._el.value, n = kb._rows[kr].length;
    if (a === 'left') kc = (kc + n - 1) % n;
    else if (a === 'right') kc = (kc + 1) % n;
    else if (a === 'up' || a === 'down') {
      kr = (kr + (a === 'up' ? -1 : 1) + kb._rows.length) % kb._rows.length;
      var m = kb._rows[kr].length; if (m !== n) kc = Math.min(m - 1, Math.floor((kc + 0.5) * m / n));
    }
    else if (a === 'rw') put(v.slice(0, -1));
    else if (/^n\d$/.test(a)) put(v + a.slice(1));
    else if (a === 'back' || a === 'playpause' || a === 'play') { closeKb(); return true; }
    else if (a === 'ok') {
      var k = kb._rows[kr][kc];
      if (k.f === 'maj') maj = !maj;
      else if (k.f === 'del') put(v.slice(0, -1));
      else if (k.f === 'clear') put('');
      else if (k.f === 'ok') { closeKb(); return true; }
      else put(v + glyph(k));
    }
    paintKb(); return true;
  }
  // ---------- Saisie ----------
  // À partir de l'app 1.3 : formulaire Android avec le clavier du Fire TV. Dans les Réglages, tous les champs d'un coup.
  // La page ne donne jamais le focus à ses propres champs : elle garderait les touches pour elle.
  var editing = null;
  F.edit = function (el) {
    if (!N.form) return keyboard(el);
    var panel = el.closest('.settings-panel'), els = panel ? Array.prototype.filter.call(panel.querySelectorAll('.field input'), function (i) { return i.type !== 'file'; }) : [el];
    editing = els.map(function (i) { return { el: i, was: i.value }; });
    N.form(panel ? 'Ma source' : 'Recherche', JSON.stringify(els.map(function (i) {
      var l = i.closest('.field'); l = l && l.querySelector('label');
      return { label: l ? l.textContent : '', hint: i.placeholder, value: i.value, url: i.type === 'url' };
    })), els.indexOf(el));
  };
  F.formed = function (vals) {
    var list = editing || [], last = null; editing = null;
    // Seulement ce qui a changé : coller le lien complet remplit les autres champs, il ne faut pas les vider ensuite.
    list.forEach(function (f, i) { if (vals[i] !== f.was) { f.el.value = vals[i].trim(); f.el.dispatchEvent(new Event('input')); last = f.el; } });
    if (last && list.length > 1 && document.body.contains(last)) {
      var b = last.closest('.settings-panel').querySelectorAll('.btn'); if (b.length) Nav.focus(b[b.length - 1]);
    }
  };

  // ---------- Mise à jour de l'app Android (rare : la page, elle, est toujours la dernière en ligne) ----------
  var upd = null, busy = false, line = null, canUpdate = !!N.appCode;
  F.appVersion = canUpdate ? N.appName() : '1.1';   // la toute première app ne sait pas dire sa version
  function checkUpdate() {
    if (!canUpdate) return;
    var x = new XMLHttpRequest();
    x.onload = function () {
      try { var j = JSON.parse(x.responseText); upd = x.status === 200 && j.code > N.appCode() && /^[0-9a-f]{64}$/.test(j.sha) ? j : null; } catch (e) {}
      paintLine();
    };
    x.open('GET', N.updateUrl() + 'tv.json?t=' + Date.now(), true); x.timeout = 10000; x.send();
  }
  // On ne propose rien pendant un film, une saisie ou un autre menu.
  function calm() {
    var s = document.activeElement, sp = document.getElementById('splash');
    return !sheet && !kb && !busy && !Player.isOpen() && App.tab === 'home' && !(s && /^(INPUT|SELECT|TEXTAREA)$/.test(s.tagName)) && (!sp || sp.classList.contains('gone'));
  }
  function propose() {
    if (!canUpdate || !calm()) return;
    var later = Store.get('majPlusTard', null) || {};
    if (upd) { if (later.code !== upd.code || Date.now() > later.until) offer(); return; }
    var src = Store.source();
    if (!N.canInstall() && src && src.type !== 'demo' && !Store.get('majDroit', false)) {
      Store.set('majDroit', true);
      showSheet('Mises à jour faciles', 'Autorise Zio TV à installer ses mises à jour : active « Zio TV » sur l’écran suivant, puis appuie sur Retour. À faire une seule fois.',
        [{ label: 'Autoriser', run: function () { N.askInstall(); } }, { label: 'Plus tard', run: function () {} }]);
    }
  }
  function offer() {
    var u = upd, wait = function () { Store.set('majPlusTard', { code: u.code, until: Date.now() + 20 * 3600000 }); };
    showSheet('Mise à jour de Zio TV', 'Une nouvelle version est prête. Appuie sur OK, puis confirme sur l’écran suivant (« Installer » ou « Mettre à jour »). Tes réglages restent.',
      [{ label: 'Mettre à jour', run: function () { busy = true; showSheet('Mise à jour de Zio TV', 'Téléchargement…', []); N.update(u.sha); } }, { label: 'Plus tard', run: wait }]);
    sheet._back = wait;
  }
  F.fromUpdate = function (ev, v) {
    if (ev === 'progress') { if (sheet && busy) sheet.querySelector('p').textContent = 'Téléchargement… ' + v + ' %'; return; }
    if (ev === 'right') { paintLine(); if (v === '1') UI.toast('Mises à jour autorisées'); else UI.toast('Pas encore autorisé : Réglages > Application Fire TV'); if (v === '1' && busy) return; }
    if (ev === 'error') UI.toast(v === 'download' ? 'Téléchargement impossible, réessaie plus tard' : 'Installation impossible sur cet appareil');
    if (upd && ev !== 'right' || busy) Store.set('majPlusTard', { code: upd ? upd.code : 0, until: Date.now() + 3600000 });
    if (busy) { busy = false; closeSheet(); }
  };
  function paintLine() {
    if (line) line.innerHTML = '<span>Application Fire TV</span><em>' + (upd ? 'Mise à jour disponible' : !N.canInstall() ? 'Autoriser les mises à jour' : 'À jour (' + N.appName() + ')') + '</em>';
  }
  // Ligne des Réglages
  F.updateLine = function () {
    if (!canUpdate) return null;
    line = UI.el('button', 'toggle-line focusable'); paintLine(); checkUpdate();
    line.onclick = function () { if (upd) offer(); else if (!N.canInstall()) N.askInstall(); else { checkUpdate(); UI.toast('Zio TV est à jour'); } };
    return line;
  };

  F.setup = function () {
    setTimeout(checkUpdate, 3000); setInterval(checkUpdate, 6 * 3600000); setInterval(propose, 4000);
    // L'interface devient transparente seulement pendant la lecture, pour laisser voir la vidéo derrière.
    var p = document.getElementById('player');
    var sync = function () { var open = !p.classList.contains('hidden'); root.classList.toggle('playing', open); N.setPlaying(open); };
    new MutationObserver(sync).observe(p, { attributes: true, attributeFilter: ['class'] });
    var field = function (e) { return e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName); };
    document.addEventListener('focusin', function (e) {
      if (!field(e)) return;
      if (e.target.tagName === 'INPUT' && e.target.type !== 'file') { e.target.blur(); F.edit(e.target); } else N.typing(true);
    });
    document.addEventListener('focusout', function (e) { if (field(e)) N.typing(false); });
  };
  return F;
})();
