// Zio TV sur téléphone : onglets en bas, gestes tactiles, et lecteur natif d'iOS dans l'app iPhone.
// Sur la TV et l'ordi, ce fichier ne change rien.
var Mobile = (function () {
  var M = {};
  var ua = navigator.userAgent;
  M.app = window.ZIOTV_APP || '';                       // 'ios' dans l'app iPhone
  M.native = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
  var touch = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  var small = Math.min(screen.width, screen.height) < 1000;
  var forced = /[?&]mobile\b/.test(location.search);
  M.on = window.ZIOTV_APP !== 'firetv' && (forced || M.native || M.app === 'ios' || (touch && small && !/Tizen|Web0S|SMART-TV/i.test(ua)));
  if (M.on) document.documentElement.classList.add('mobile');
  if (M.on && /iPhone|iPad|iPod/.test(ua)) document.documentElement.classList.add('ios');

  var ICON = {
    home: '<path d="M4 11.2 12 4.5l8 6.7V20a1 1 0 0 1-1 1h-4.6v-6h-4.8v6H5a1 1 0 0 1-1-1z" fill="currentColor"/>',
    live: '<rect x="3" y="6" width="18" height="13" rx="2.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 2.8 12 6l3.5-3.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    sport: '<circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="m12 7.6 4.1 3-1.6 4.8h-5l-1.6-4.8z" fill="currentColor"/>',
    movies: '<rect x="3.5" y="4" width="17" height="16" rx="2.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7.5 4v16M16.5 4v16M3.5 9h4M3.5 15h4M16.5 9h4M16.5 15h4" stroke="currentColor" stroke-width="1.8"/>',
    series: '<rect x="3" y="7" width="18" height="13" rx="2.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 4h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="m10 10.5 4.5 3-4.5 3z" fill="currentColor"/>',
    guide: '<rect x="3" y="4" width="18" height="16" rx="2.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 9.5h18M9 9.5V20M3 14.8h18" stroke="currentColor" stroke-width="1.8"/>',
    mylist: '<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>'
  };
  var LABEL = { home: 'Accueil', live: 'Direct', sport: 'Matchs', movies: 'Films', series: 'Séries' };
  function svg(name) { return '<svg viewBox="0 0 24 24" width="24" height="24">' + ICON[name] + '</svg>'; }

  // ---------- Mise en place (appelée au démarrage de l'app) ----------
  M.setup = function () {
    if (!M.on) return;
    var bar = document.getElementById('tabbar'), tabs = bar.querySelector('.tabs');
    // En haut : le logo et les petits boutons (guide, ma liste, recherche, réglages).
    var head = document.createElement('header'); head.id = 'm-head';
    head.innerHTML = '<div class="brand">Zio<span>TV</span></div><div class="m-icons"></div>';
    var icons = head.querySelector('.m-icons');
    ['guide', 'mylist', 'search', 'settings'].forEach(function (k) {
      var t = tabs.querySelector('.tab[data-tab="' + k + '"]'); if (!t) return;
      if (ICON[k]) { t.setAttribute('aria-label', t.textContent.trim()); t.innerHTML = svg(k); }
      icons.appendChild(t);
    });
    document.body.insertBefore(head, document.getElementById('main'));
    // En bas : les cinq onglets principaux, avec une icône.
    ['home', 'live', 'sport', 'movies', 'series'].forEach(function (k) {
      var t = tabs.querySelector('.tab[data-tab="' + k + '"]'); if (!t) return;
      t.innerHTML = svg(k) + '<span>' + LABEL[k] + '</span>';
      tabs.appendChild(t);
    });
    touchFocus();
    longPress();
    edgeSwipe();
    playerGestures();
    if (M.native) nativePlayer();
    // Défilement : la barre du haut se fond quand on descend.
    var main = document.getElementById('main');
    main.addEventListener('scroll', function () { head.classList.toggle('solid', main.scrollTop > 30); }, { passive: true });
  };

  // ---------- Toucher plutôt que télécommande ----------
  // Un appui ne « sélectionne » pas la vignette (pas d'effet de survol figé) ; le clavier garde la sélection visible.
  var lastTouch = 0, keyboard = false;
  function touchFocus() {
    document.addEventListener('touchstart', function () { lastTouch = Date.now(); keyboard = false; document.documentElement.classList.remove('kbd'); }, { capture: true, passive: true });
    document.addEventListener('keydown', function () { keyboard = true; document.documentElement.classList.add('kbd'); }, true);
    window.addEventListener('mouseover', function (e) { if (Date.now() - lastTouch < 1200) e.stopPropagation(); }, true);
    window.addEventListener('mousemove', function (e) { if (Date.now() - lastTouch < 1200) e.stopPropagation(); }, true);
  }

  // ---------- Appui long : actions sur la vignette ----------
  var swallowClick = false;
  function longPress() {
    var timer = 0, sx = 0, sy = 0, target = null;
    document.addEventListener('touchstart', function (e) {
      var el = e.target.closest && e.target.closest('.focusable');
      if (!el || e.touches.length > 1 || el.closest('#player') || el.closest('#m-sheet')) return;
      target = el; sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      clearTimeout(timer);
      timer = setTimeout(function () { var t = target; target = null; if (t && document.body.contains(t)) openSheet(t); }, 520);
    }, { passive: true });
    var cancel = function () { clearTimeout(timer); target = null; };
    document.addEventListener('touchmove', function (e) {
      if (!target) return;
      var t = e.touches[0]; if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) cancel();
    }, { passive: true });
    document.addEventListener('touchend', cancel, { passive: true });
    document.addEventListener('touchcancel', cancel, { passive: true });
    document.addEventListener('scroll', cancel, { capture: true, passive: true });
    document.addEventListener('contextmenu', function (e) { if (e.target.closest && e.target.closest('.focusable')) e.preventDefault(); });
    document.addEventListener('click', function (e) { if (swallowClick) { swallowClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
  }

  function openSheet(el) {
    var acts = actionsFor(el);
    if (!acts.length) return;
    swallowClick = true; setTimeout(function () { swallowClick = false; }, 700);
    if (navigator.vibrate) try { navigator.vibrate(12); } catch (e) {}
    closeSheet();
    var it = UI.items.get(el), title = el._m ? (el._m.away ? el._m.home + ' – ' + el._m.away : el._m.title) : el._hide ? el._hide.name : it ? UI.name(it) : '';
    var s = document.createElement('div'); s.id = 'm-sheet';
    s.innerHTML = '<div class="m-sheet-bg"></div><div class="m-sheet-box"><div class="m-sheet-title"></div><div class="m-sheet-list"></div><button class="m-sheet-cancel">Annuler</button></div>';
    s.querySelector('.m-sheet-title').textContent = title;
    var list = s.querySelector('.m-sheet-list');
    acts.forEach(function (a) {
      var b = document.createElement('button'); b.textContent = a.label; if (a.danger) b.className = 'danger';
      b.addEventListener('click', function () { closeSheet(); setTimeout(function () { a.run(); }, 30); });
      list.appendChild(b);
    });
    s.querySelector('.m-sheet-bg').addEventListener('click', closeSheet);
    s.querySelector('.m-sheet-cancel').addEventListener('click', closeSheet);
    document.body.appendChild(s);
    requestAnimationFrame(function () { s.classList.add('in'); });
  }
  function closeSheet() { var s = document.getElementById('m-sheet'); if (s) s.remove(); }

  function act(el, a) { Nav.focus(el, { noScroll: true }); if (M.on) el.classList.remove('focused'); if (Nav.onAction) Nav.onAction(a); }
  M.actionsFor = actionsFor;
  function actionsFor(el) {
    var out = [];
    if (el._m) {
      var on = !!(Store.prefs().reminders || {})[el._m.key];
      out.push({ label: 'Regarder', run: function () { el.click(); } });
      if (el._m.start > Date.now()) out.push({ label: on ? 'Annuler le rappel' : 'Me prévenir au coup d’envoi', run: function () { act(el, 'fav'); } });
      return out;
    }
    if (el._hide) {
      out.push({ label: 'Ouvrir', run: function () { el.click(); } });
      out.push({ label: App.isPinned(el._hide.kind, el._hide.name) ? 'Ne plus épingler' : 'Épingler en haut', run: function () { act(el, 'pin'); } });
      out.push({ label: 'Masquer cette catégorie', danger: true, run: function () { act(el, 'fav'); } });
      return out;
    }
    var it = UI.items.get(el);
    if (!it) return out;
    out.push({ label: it.type === 'live' ? 'Regarder' : it.type === 'series' ? 'Voir la série' : 'Ouvrir', run: function () { el.click(); } });
    out.push({ label: Store.isFav(it.key) ? 'Retirer de Ma liste' : 'Ajouter à Ma liste', run: function () { act(el, 'fav'); } });
    if (Store.progress(it.key)) out.push({ label: 'Retirer de l’historique', danger: true, run: function () { act(el, 'remove'); } });
    return out;
  }

  // ---------- Glisser depuis le bord gauche = Retour (fiche film, série) ----------
  function edgeSwipe() {
    var sx = -1, sy = 0;
    document.addEventListener('touchstart', function (e) { var t = e.touches[0]; sx = t.clientX < 28 ? t.clientX : -1; sy = t.clientY; }, { passive: true });
    document.addEventListener('touchend', function (e) {
      if (sx < 0) return;
      var t = e.changedTouches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy); sx = -1;
      if (dx > 80 && dy < 60 && !document.getElementById('detail').classList.contains('hidden') && Nav.onBack) Nav.onBack();
    }, { passive: true });
  }

  // ---------- Lecteur web sur téléphone : glisser pour zapper ----------
  function playerGestures() {
    var p = document.getElementById('player'), sx = 0, sy = 0, t0 = 0;
    p.addEventListener('touchstart', function (e) { var t = e.touches[0]; sx = t.clientX; sy = t.clientY; t0 = Date.now(); }, { passive: true });
    p.addEventListener('touchend', function (e) {
      if (e.target.closest('button, .osd-bar, #p-zap, #p-opts')) return;
      var t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (Date.now() - t0 > 700 || Math.abs(dy) < 60 || Math.abs(dx) > Math.abs(dy)) return;
      if (Player.zap) Player.zap(dy < 0 ? 1 : -1);
    }, { passive: true });
  }

  // ---------- App iPhone : lecture par le lecteur d'iOS (AirPlay, plein écran, rotation) ----------
  function nativePlayer() {
    var ZP = Capacitor.registerPlugin ? Capacitor.registerPlugin('ZioPlayer') : (Capacitor.Plugins || {}).ZioPlayer;
    if (!ZP) return;
    var st = null, web = { open: Player.open, isOpen: Player.isOpen, close: Player.close };
    function cur() { return st && st.list[st.idx]; }
    function resumeAt(it) {
      if (it.type === 'live' || it.type === 'replay') return 0;
      var h = Store.progress(it.key);
      return h && h.pos > 15 && !(h.dur && h.pos > h.dur - 30) ? h.pos : 0;
    }
    function sub(it) {
      if (it.type === 'live') return Sources.shortGroup(it.group || '') || 'En direct';
      if (it.type === 'replay') return 'Replay · ' + (it.channel || '');
      if (it.type === 'episode') return (it.seriesName ? Sources.title(it.seriesName) + ' · ' : '') + (it.season ? 'S' + it.season + ' ' : '') + 'É' + (it.num || '');
      return it.year || '';
    }
    // Lien lisible par iOS : le .m3u8 d'abord (iOS ne lit pas le .ts brut).
    function urls(it) {
      var u = (Sources.current(it).urls || []).slice();
      u.sort(function (a, b) { return (/\.m3u8/i.test(b) ? 1 : 0) - (/\.m3u8/i.test(a) ? 1 : 0); });
      return u;
    }
    function payload(it) {
      return { url: urls(it)[st.cand], title: UI.name(it), subtitle: sub(it), live: it.type === 'live', startAt: resumeAt(it),
        canZap: it.type === 'live' && st.list.length > 1, headers: it.headers ? { 'User-Agent': it.headers.ua || '', Referer: it.headers.ref || '' } : {} };
    }
    function start(first) {
      var it = cur();
      if (it.type === 'live') { Store.setPref('lastChannel', it.key); Store.saveProgress(it, 0, 0); }
      (first ? ZP.play : ZP.replace).call(ZP, payload(it)).catch(function (e) { UI.toast('Lecture impossible : ' + (e && e.message || e)); });
    }
    Player.open = function (it, items) {
      if (it.type === 'replay' && !(it.urls || []).length) return web.open(it, items);
      var list = items && items.length ? items : [it];
      st = { list: list, idx: Math.max(0, list.findIndex(function (x) { return x.key === it.key; })), cand: 0 };
      start(true);
    };
    Player.isOpen = function () { return !!st || web.isOpen(); };
    Player.close = function () { if (st) ZP.close(); else web.close(); };
    function keep(d) { var it = cur(); if (it && it.type !== 'live' && it.type !== 'replay' && d.position > 5 && d.duration > 0) Store.saveProgress(it, d.position, d.duration); }
    ZP.addListener('progress', keep);
    ZP.addListener('closed', function (d) { var it = cur(); keep(d); st = null; if (Player.onClose) Player.onClose(it); });
    ZP.addListener('ended', function (d) {
      var it = cur(); if (!it) return;
      if (it.type !== 'live') Store.saveProgress(it, 0, d.duration || 0);
      if (it.type === 'episode' && st.idx < st.list.length - 1) { st.idx++; st.cand = 0; start(false); }
    });
    ZP.addListener('zap', function (d) {
      if (!st || st.list.length < 2) return;
      st.idx = (st.idx + (d.dir > 0 ? 1 : -1) + st.list.length) % st.list.length; st.cand = 0; start(false);
    });
    ZP.addListener('failed', function (d) {
      var it = cur(); if (!it) return;
      if (st.cand < urls(it).length - 1) { st.cand++; start(false); return; }
      ZP.showError({ message: (it.type === 'live' ? 'Cette chaîne ne répond pas.' : 'Cette vidéo ne peut pas être lue sur iPhone') + (d && d.message ? '\n' + d.message : '') });
    });
  }

  return M;
})();
