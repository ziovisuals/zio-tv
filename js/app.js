// Zio TV — pages, fiche détail, réglages et démarrage.
var App = (function () {
  // Version : à changer à chaque mise en ligne pour voir sur la TV que la mise à jour est arrivée.
  var VERSION = '1.15.0';
  var A = { tab: 'home', sel: { live: '__all', movies: '__all', series: '__all' } };
  var main, tabTimer, searchQ = '';
  var $ = function (id) { return document.getElementById(id); };
  var esc = UI.esc;

  // ---------- Démarrage ----------
  // Mode léger : sans flou ni grosses animations. Automatique sur TV (processeur bien plus lent qu'un ordi).
  A.isTV = !!window.ZIOTV_SHELL || /Tizen|Web0S|SMART-TV/i.test(navigator.userAgent);
  A.applyFx = function () {
    var fx = Store.prefs().fx || 'auto', lite = fx === 'lite' || (fx === 'auto' && A.isTV);
    document.documentElement.classList.toggle('lite', lite);
    if (lite) $('ambient').style.background = 'none';
  };
  A.boot = function () {
    main = $('main');
    A.applyFx();
    Nav.init(); Player.init();
    Nav.onFocus = onFocus; Nav.onBack = onBack; Nav.onAction = onAction;
    Player.onClose = function () { A.render(true); };
    document.querySelectorAll('.tab').forEach(function (t) { t.addEventListener('click', function () { A.go(t.dataset.tab, true); }); });
    main.addEventListener('scroll', function () { tuck(); if (A.moreCheck) A.moreCheck(); });
    clock(); setInterval(clock, 15000);
    var introDone = new Promise(function (r) { setTimeout(r, 2300); });
    Sources.detectProxy().then(function () { return loadSource(Store.source(), splashStatus); })
      .then(function () {
        A.go('home');
        var pr = Store.prefs(), last = pr.autoplay && (Sources.lib.live.find(function (c) { return c.key === pr.lastChannel; }) ||
          (Store.history().find(function (h) { return h.item.key === pr.lastChannel; }) || {}).item);
        if (last) Sources.group('live', last.group).then(function (l) { Player.open(last, l.length ? l : [last]); }, function () { Player.open(last, [last]); });
        return A.pending;
      }, function (e) { A.go('settings'); setStatus(e.message, 'err'); })
      .then(function () {
        var src = Store.source(), acc = src && src.type === 'xtream' && Store.get('account', null), left = Sources.daysLeft(acc);
        if (left !== null && left <= 7) setTimeout(function () { UI.toast(left < 0 ? 'Ton abonnement a expiré' : left === 0 ? 'Ton abonnement expire aujourd’hui' : 'Ton abonnement expire dans ' + left + ' jour' + (left > 1 ? 's' : '')); }, 1200);
      })
      .then(function () { return introDone; })
      .then(function () { $('splash').classList.add('gone'); setTimeout(function () { Nav.focus(Nav.all().filter(function (el) { return !el.closest('#tabbar'); })[0] || Nav.all()[0]); }, 50); });
  };
  function splashStatus(m) { $('splash-status').textContent = m; }
  // Avec un cache : on affiche tout de suite, puis on rafraîchit en arrière-plan.
  function loadSource(src, progress, fresh) {
    src = src || { type: 'demo' };
    var key = Sources.cacheKey(src);
    var network = function () { return Sources.load(src, progress).then(function (lib) { if (key) Store.cacheSet(key, lib); return lib; }); };
    if (!key || fresh) return network();
    return Store.cacheGet(key).then(function (c) {
      if (!c || !c.lib) return network();
      Sources.restore(src, c.lib);
      var xt = Sources.xt;
      var kept = Sources.lib;
      Sources.load(src, function () {}).then(function (lib) {
        Store.cacheSet(key, lib);
        if (Sources.cacheKey(Store.source()) !== key) return;
        var sig = function (l) { return ['liveGroups', 'movieGroups', 'seriesGroups'].map(function (k) { return l[k].map(function (g) { return g.name; }).join('|'); }).join('#'); };
        if (lib.lazy && kept.lazy && sig(lib) === sig(kept)) { Sources.lib = kept; if (!Sources.xt) Sources.xt = xt; else Sources.xt.info = Sources.xt.info || xt.info; return; }
        if (!Sources.xt) Sources.xt = xt;
        if (!Player.isOpen() && $('detail').classList.contains('hidden') && A.tab !== 'settings' && A.tab !== 'search') A.render(true);
      }, function (e) { Sources.restore(src, c.lib); Sources.xt = xt; console.warn('rafraîchissement impossible', e); });
      return c.lib;
    });
  }
  function clock() { $('clock').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }

  // ---------- Onglets ----------
  A.go = function (tab, focusContent) {
    A.tab = tab;
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.tab === tab); });
    A.render();
    if (focusContent) { var first = Nav.all().filter(function (el) { return main.contains(el); })[0]; if (first) Nav.focus(first); }
  };

  A.render = function (keepFocus) {
    var key = keepFocus && Nav.current && Nav.current.getAttribute('data-key');
    var y = main.scrollTop;
    main.innerHTML = ''; A.moreCheck = null;
    if (!keepFocus) { main.classList.remove('enter'); void main.offsetWidth; main.classList.add('enter'); }
    ({ home: home, live: live, sport: sport, movies: function () { catalog('movies'); }, series: function () { catalog('series'); }, mylist: mylist, search: search, settings: settings }[A.tab] || home)();
    if (keepFocus) {
      main.scrollTop = y;
      var el = key && main.querySelector('[data-key="' + CSS.escape(key) + '"]');
      if (el) Nav.focus(el, { noScroll: true });
    }
  };

  // Programme en cours sous la chaîne sélectionnée (Xtream), gardé 5 min.
  var epgCache = {}, epgTimer;
  function nowOnCard(el, it) {
    clearTimeout(epgTimer);
    if (!Sources.xt || !it.xid) return;
    var paint = function (ep) {
      var now = Date.now(), cur = ep.filter(function (e) { return e.start <= now && e.end > now; })[0] || ep[0];
      if (!cur || !document.body.contains(el)) return;
      var lab = el.querySelector('.card-label'); if (!lab) return;
      var sm = lab.querySelector('small'); if (!sm) { sm = document.createElement('small'); lab.appendChild(sm); }
      var left = Math.round((cur.end - now) / 60000);
      sm.textContent = cur.title + (left > 0 && left < 600 ? ' · encore ' + left + ' min' : '');
    };
    var c = epgCache[it.key];
    if (c && Date.now() - c.at < 300000) return paint(c.ep);
    epgTimer = setTimeout(function () {
      Sources.nowNext(it).then(function (ep) { epgCache[it.key] = { at: Date.now(), ep: ep }; if (ep.length) paint(ep); });
    }, 450);
  }

  function onFocus(el) {
    var tab = el.closest('.tab');
    if (tab) {
      $('tabbar').classList.remove('tucked');
      clearTimeout(tabTimer);
      if (tab.dataset.tab !== A.tab) tabTimer = setTimeout(function () { A.go(tab.dataset.tab); }, 260);
      return;
    }
    tuck();
    var it = UI.items.get(el);
    if (it) UI.ambient(it);
    if (it && it.type === 'live') nowOnCard(el, it);
  }
  function tuck() { $('tabbar').classList.toggle('tucked', main.scrollTop > 40 && !(Nav.current && Nav.current.closest('#tabbar'))); }

  function onBack() {
    if (!$('detail').classList.contains('hidden')) return closeDetail();
    if (Nav.current && Nav.current.closest('#tabbar')) {
      if (A.tab !== 'home') { A.go('home'); Nav.focus(document.querySelector('.tab[data-tab="home"]')); return; }
      // Sur la TV, Retour depuis l'accueil quitte l'app.
      if (window.tizen && tizen.application) { try { tizen.application.getCurrentApplication().exit(); } catch (e) {} }
      return;
    }
    main.scrollTop = 0;
    Nav.focus(document.querySelector('.tab[data-tab="' + A.tab + '"]'));
  }

  function onAction(a) {
    if (a === 'search') { A.go('search'); var i = main.querySelector('input'); if (i) { Nav.focus(i); i.focus(); } return; }
    if (a === 'fav' || a === 'red') {
      var it = Nav.current && UI.items.get(Nav.current);
      if (!it) return;
      var on = Store.toggleFav(it);
      UI.toast(on ? '« ' + it.name + ' » ajouté à Ma liste' : 'Retiré de Ma liste');
      A.render(true);
    }
  }

  // Ouvrir un élément : chaîne -> lecteur ; film/série -> fiche.
  function open(list) {
    return function (it) {
      if (it.type === 'live') Player.open(it, list || Sources.lib.live);
      else if (it.type === 'episode') { if (list) Player.open(it, list); else playEpisode(it); }
      else showDetail(it);
    };
  }

  // Épisode lancé seul (Reprendre, Ma liste) : on charge sa saison pour enchaîner sur la suite.
  function playEpisode(ep) {
    Player.open(ep, [ep]);
    if (!ep.seriesKey) return;
    var s = Sources.lib.series.find(function (x) { return x.key === ep.seriesKey; }) || { key: ep.seriesKey, type: 'series', name: ep.seriesName, xid: ep.seriesXid };
    Sources.seriesInfo(s).then(function (full) {
      var seasons = full.seasons || {}, keys = Object.keys(seasons);
      for (var i = 0; i < keys.length; i++) {
        var l = seasons[keys[i]].slice().sort(function (a, b) { return a.num - b.num; });
        if (l.some(function (e) { return e.key === ep.key; })) return Player.setList(l, ep.key);
      }
    }).catch(function () {});
  }
  // « 1 h 58 » / « 52 min » -> heure de fin si on lance maintenant.
  function endsAt(dur, posSec) {
    var m = /(\d+) h (\d+)/.exec(dur || ''), min = m ? +m[1] * 60 + +m[2] : (/(\d+) min/.exec(dur || '') || [])[1];
    if (!min) return '';
    var t = new Date(Date.now() + (+min * 60 - (posSec || 0)) * 1000);
    return 'Se termine à ' + t.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  // ---------- Accueil ----------
  function home() {
    if (Sources.lib.lazy) return homeLazy();
    var L = Sources.lib, hist = Store.history(), favs = Store.favs();
    var resume = hist.filter(function (h) { return h.item.type !== 'live' && h.pos > 0; }).map(function (h) { return h.item; });
    var recentLive = hist.filter(function (h) { return h.item.type === 'live'; }).map(function (h) { return h.item; });
    var lastCh = Store.prefs().lastChannel, lastItem = lastCh && L.live.find(function (c) { return c.key === lastCh; });

    var withArt = L.movies.concat(L.series).filter(function (x) { return x.backdrop || x.poster; });
    var featured = (resume.slice(0, 2)).concat(withArt.sort(function (a, b) { return (b.added || 0) - (a.added || 0); }).slice(0, 5));
    if (lastItem) featured.unshift(lastItem);
    if (featured.length < 3) featured = featured.concat(L.movies.slice(0, 3)).concat(L.live.slice(0, 3));
    featured = dedupe(featured).slice(0, 6);
    if (featured.length) main.appendChild(UI.hero(featured, function (it) { (it.type === 'series' ? showDetail : open())(it); }, showDetail));

    if (resume.length) main.appendChild(UI.row('Reprendre', resume, 'wide', function (it) { open()(it); }, { sub: function (it) { var h = Store.progress(it.key); return h && h.dur ? Math.round((h.dur - h.pos) / 60) + ' min restantes' : ''; } }));
    if (recentLive.length) main.appendChild(UI.row('Chaînes récentes', resolveLive(recentLive), 'square', open(L.live)));
    if (favs.length) main.appendChild(UI.row('Ma liste', favs, 'poster', open()));
    var inL = function (kind) { var lg = A.lang(kind); return function (g) { return lg === '__all' || Sources.langOf(g.name) === lg; }; };
    var lbl = function (kind, name) { return A.lang(kind) === '__all' ? name : Sources.shortGroup(name); };
    L.liveGroups.filter(inL('live')).slice(0, 4).forEach(function (g) {
      var items = L.live.filter(function (c) { return c.group === g.name; });
      main.appendChild(UI.row(lbl('live', g.name), items, 'square', open(items), { count: g.count }));
    });
    if (L.movies.length) {
      var recent = L.movies.slice().sort(function (a, b) { return (b.added || 0) - (a.added || 0); });
      main.appendChild(UI.row('Films ajoutés récemment', recent, 'poster', open()));
    }
    if (L.series.length) main.appendChild(UI.row('Séries', L.series, 'poster', open()));
    L.movieGroups.filter(inL('movies')).slice(0, 3).forEach(function (g) { main.appendChild(UI.row(lbl('movies', g.name), L.movies.filter(function (m) { return m.group === g.name; }), 'poster', open(), { count: g.count })); });
  }
  // Accueil quand le catalogue se charge par catégorie : quelques catégories de la langue choisie.
  function homeLazy() {
    var L = Sources.lib, hist = Store.history(), favs = Store.favs(), token = {};
    A.homeToken = token;
    var resume = hist.filter(function (h) { return h.item.type !== 'live' && h.pos > 0; }).map(function (h) { return h.item; });
    var recentLive = hist.filter(function (h) { return h.item.type === 'live'; }).map(function (h) { return h.item; });
    var inL = function (kind) { var lg = A.lang(kind); return function (g) { return lg === '__all' || Sources.langOf(g.name) === lg; }; };
    var lbl = function (kind, name) { return A.lang(kind) === '__all' ? name : Sources.shortGroup(name); };
    var slot = function () { var d = UI.el('div', 'slot'); main.appendChild(d); return d; };
    var heroSlot = slot();
    if (resume.length) main.appendChild(UI.row('Reprendre', resume, 'wide', function (it) { open()(it); }, { sub: function (it) { var h = Store.progress(it.key); return h && h.dur ? Math.round((h.dur - h.pos) / 60) + ' min restantes' : ''; } }));
    if (recentLive.length) main.appendChild(UI.row('Chaînes récentes', recentLive, 'square', open(recentLive)));
    if (favs.length) main.appendChild(UI.row('Ma liste', favs, 'poster', open()));
    var jobs = [];
    var add = function (kind, g, variant, title) {
      var s = slot();
      jobs.push(Sources.group(kind, g.name).then(function (items) {
        if (A.homeToken !== token || !items.length) return [];
        var list = kind === 'live' ? items : items.slice().sort(function (a, b) { return (b.added || 0) - (a.added || 0); });
        s.replaceWith(UI.row(title || lbl(kind, g.name), list, variant, open(kind === 'live' ? items : null), { count: items.length }));
        return list;
      }, function () { s.remove(); return []; }));
    };
    var mg = L.movieGroups.filter(inL('movies')).slice(0, 3), sg = L.seriesGroups.filter(inL('series')).slice(0, 2), lg = L.liveGroups.filter(inL('live')).slice(0, 4);
    lg.slice(0, 2).forEach(function (g) { add('live', g, 'square'); });
    mg.forEach(function (g) { add('movies', g, 'poster'); });
    sg.forEach(function (g) { add('series', g, 'poster'); });
    lg.slice(2).forEach(function (g) { add('live', g, 'square'); });
    // Top Shelf : les films et séries les plus récents des catégories affichées (avec image).
    A.pending = Promise.all(jobs).then(function (lists) {
      if (A.homeToken !== token) return;
      var pool = [].concat.apply([], lists).filter(function (x) { return x.type !== 'live' && (x.backdrop || x.poster); })
        .sort(function (a, b) { return (b.added || 0) - (a.added || 0); });
      var cands = dedupe(resume.slice(0, 3).concat(pool.slice(0, 14)));
      // Le Top Shelf n'affiche que de vraies images horizontales (au plus 2,5 s d'attente).
      var timeout = new Promise(function (r) { setTimeout(function () { r(null); }, 2500); });
      return Promise.race([pickHero(cands, 6), timeout.then(function () { return heroPicked; })]).then(function (featured) {
        if (A.homeToken !== token) return;
        featured = featured || [];
        if (featured.length) heroSlot.replaceWith(UI.hero(featured, function (it) { (it.type === 'series' ? showDetail : open())(it); }, showDetail)); else heroSlot.remove();
        if (!main.querySelector('.card, .hero')) main.appendChild(UI.el('div', 'empty', 'Rien à afficher pour cette langue. Choisis-en une autre dans <b>Direct</b>, <b>Films</b> ou <b>Séries</b>.'));
      });
    });
    return A.pending;
  }

  // Garde les éléments dont l'image de fond est vraiment horizontale (fiche du film demandée si besoin).
  var wideMemo = {}, heroPicked = [];
  function isWide(url) {
    if (!url) return Promise.resolve(false);
    if (url in wideMemo) return wideMemo[url];
    return (wideMemo[url] = new Promise(function (res) {
      var im = new Image(); im.onload = function () { res(im.naturalWidth > im.naturalHeight * 1.3); }; im.onerror = function () { res(false); };
      im.src = UI.sized(url, 'w300');
    }));
  }
  function pickHero(cands, n) {
    heroPicked = [];
    var out = [];
    return Promise.all(cands.map(function (it, k) {
      var full = it.type === 'movie' && !it.backdrop ? Sources.movieInfo(it) : Promise.resolve(it);
      return full.then(function (f) { return isWide(f.backdrop).then(function (ok) { if (ok) { out[k] = f; heroPicked = out.filter(Boolean).slice(0, n); } }); });
    })).then(function () { return out.filter(Boolean).slice(0, n); });
  }

  function dedupe(a) { var s = {}; return a.filter(function (x) { if (s[x.key]) return false; s[x.key] = 1; return true; }); }
  function resolveLive(items) { var m = {}; Sources.lib.live.forEach(function (c) { m[c.key] = c; }); return items.map(function (i) { return m[i.key] || i; }); }

  // ---------- Direct / Films / Séries : catégories à gauche, grille à droite ----------
  function live() { browse('live', 'Direct', Sources.lib.live, Sources.lib.liveGroups, 'square'); }
  function catalog(kind) { browse(kind, kind === 'movies' ? 'Films' : 'Séries', Sources.lib[kind], Sources.lib[kind === 'movies' ? 'movieGroups' : 'seriesGroups'], 'poster'); }

  // Langue choisie (partagée entre Direct, Films et Séries). Par défaut : France si elle existe.
  A.lang = function (kind) {
    var langs = (Sources.lib.langs && Sources.lib.langs[kind]) || [], p = Store.prefs().lang;
    if (p === '__all' || langs.some(function (l) { return l.code === p; })) return p || '__all';
    return langs.some(function (l) { return l.code === 'FR'; }) ? 'FR' : '__all';
  };

  function browse(kind, title, all, groups, variant) {
    main.appendChild(UI.el('h1', 'page-title', title));
    if (!all.length) { main.appendChild(UI.el('div', 'empty', 'Rien ici pour cette source. Ajoute une playlist ou un compte Xtream dans <b>Réglages</b>.')); return; }
    var langs = (Sources.lib.langs && Sources.lib.langs[kind]) || [], lang = A.lang(kind);

    // Barre des langues (seulement s'il y en a plusieurs).
    if (langs.length > 1) {
      var bar = UI.el('div', 'langbar'); bar.setAttribute('data-group', 'langs:' + kind);
      // La langue choisie, puis la France, viennent en premier.
      var ordered = langs.slice().sort(function (a, b) { var r = function (l) { return l.code === lang ? 0 : l.code === 'FR' ? 1 : 2; }; return r(a) - r(b); });
      [{ code: '__all', label: 'Toutes les langues', count: Sources.lib.lazy ? groups.length : all.length }].concat(ordered).forEach(function (l) {
        var b = UI.el('button', 'chip focusable' + (l.code === lang ? ' on' : ''), esc(l.label) + ' <small>' + l.count + '</small>');
        b.onclick = function () {
          Store.setPref('lang', l.code); A.sel[kind] = '__all'; A.render();
          var on = main.querySelector('.langbar .chip.on'); if (on) Nav.focus(on);
        };
        bar.appendChild(b);
      });
      main.appendChild(bar);
    }

    var inLang = function (g) { return lang === '__all' || Sources.langOf(g) === lang; };
    var shownGroups = groups.filter(function (g) { return inLang(g.name); });
    var lazy = !!Sources.lib.lazy;
    var pool = lazy ? [] : lang === '__all' ? all : all.filter(function (x) { return inLang(x.group); });

    var lay = UI.el('div', 'live-layout'), side = UI.el('div', 'groups'), grid = UI.el('div', 'grid' + (variant === 'poster' ? ' posters' : ''));
    side.setAttribute('data-group', 'groups:' + kind); grid.setAttribute('data-group', 'grid:' + kind);
    var favKeys = {}; Store.favs().forEach(function (f) { favKeys[f.key] = 1; });
    var favList = Store.favs().filter(function (f) { return (f.type === 'live') === (kind === 'live') && (kind !== 'series' || f.type === 'series') && (kind !== 'movies' || f.type === 'movie'); });
    var entries = (lazy ? [] : [{ id: '__all', name: kind === 'live' ? 'Toutes les chaînes' : 'Tout', count: pool.length }])
      .concat([{ id: '__fav', name: '★ Favoris', count: lazy ? favList.length : pool.filter(function (x) { return favKeys[x.key]; }).length }])
      .concat(shownGroups.map(function (g) { return { id: g.name, name: lang === '__all' ? g.name : Sources.shortGroup(g.name), count: g.count }; }));
    if (!entries.some(function (e) { return e.id === A.sel[kind]; })) A.sel[kind] = lazy ? ((entries[1] || entries[0]).id) : '__all';
    entries.forEach(function (g) {
      var b = UI.el('button', 'group focusable' + (A.sel[kind] === g.id ? ' active' : ''), '<span>' + esc(g.name) + '</span><span>' + (g.count == null ? '' : g.count) + '</span>');
      b.onclick = function () { A.sel[kind] = g.id; side.querySelectorAll('.group').forEach(function (x) { x.classList.toggle('active', x === b); }); fill(); var f = grid.querySelector('.focusable'); if (f) Nav.focus(f); };
      side.appendChild(b);
    });

    // Grille chargée par paquets de 200 au fil du défilement : toutes les chaînes restent accessibles.
    var fillToken;
    function fill() {
      var sel = A.sel[kind];
      if (lazy) {
        if (sel === '__fav') return draw(favList);
        var tk = fillToken = {};
        grid.innerHTML = ''; A.moreCheck = null;
        grid.appendChild(UI.el('div', 'more', 'Chargement de la catégorie…'));
        Sources.group(kind, sel).then(function (items) {
          if (fillToken !== tk || !document.body.contains(grid)) return;
          var had = grid.contains(Nav.current);
          var b = side.querySelector('.group.active span:last-child'); if (b) b.textContent = items.length;
          draw(kind === 'live' ? items : items.slice().sort(function (a, b) { return (b.added || 0) - (a.added || 0); }));
          if (had || !Nav.current || !document.body.contains(Nav.current)) { var f = grid.querySelector('.focusable'); if (f) Nav.focus(f); }
        }, function (e) { if (fillToken === tk) grid.innerHTML = '<div class="more">Catégorie indisponible : ' + esc(e.message) + '</div>'; });
        return;
      }
      draw(sel === '__all' ? pool : sel === '__fav' ? pool.filter(function (x) { return favKeys[x.key]; }) : pool.filter(function (x) { return x.group === sel; }));
    }
    function draw(items) {
      var sel = A.sel[kind];
      grid.innerHTML = ''; A.moreCheck = null;
      var onOpen = open(items), shown = 0, STEP = document.documentElement.classList.contains('lite') ? 48 : 200;
      var sentinel = UI.el('div', 'more');
      function more() {
        var frag = document.createDocumentFragment();
        items.slice(shown, shown + STEP).forEach(function (it, i) { frag.appendChild(UI.card(it, variant, onOpen, kind === 'live' ? String(shown + i + 1) : it.year || '')); });
        shown = Math.min(items.length, shown + STEP);
        grid.insertBefore(frag, sentinel);
        sentinel.textContent = shown < items.length ? shown + ' / ' + items.length + ' — la suite se charge en descendant' : '';
        if (shown >= items.length) A.moreCheck = null;
      }
      grid.appendChild(sentinel);
      if (!items.length) { sentinel.textContent = sel === '__fav' ? 'Aucun favori. Appuie sur F (ou le bouton rouge) sur une vignette pour l’ajouter.' : 'Vide.'; return; }
      more();
      if (shown < items.length) A.moreCheck = function () {
        if (!document.body.contains(sentinel)) { A.moreCheck = null; return; }
        if (sentinel.getBoundingClientRect().top < main.clientHeight + 1500) more();
      };
    }
    fill();
    lay.appendChild(side); lay.appendChild(grid); main.appendChild(lay);
  }

  // ---------- Matchs à la TV (programme footao.tv) ----------
  function matchTime(m) { return new Date(m.start).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }
  function dayLabel(t) {
    var d = new Date(t), today = new Date(); today.setHours(0, 0, 0, 0);
    var diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - today) / 86400000);
    if (diff === 0) return 'Aujourd’hui'; if (diff === 1) return 'Demain';
    var s = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); return s.charAt(0).toUpperCase() + s.slice(1);
  }
  // Lance le match : première chaîne du programme trouvée dans l'abonnement.
  A.playMatch = function (m) {
    UI.toast('Recherche de la chaîne…');
    Promise.all(m.channels.map(function (c) { return Sport.find(c); })).then(function (found) {
      var ok = found.filter(Boolean);
      if (!ok.length) return UI.toast(m.channels.length ? 'Pas dans ton abonnement : ' + m.channels.join(', ') : 'Chaîne inconnue pour ce match');
      Sources.group('live', ok[0].group).then(function (l) { Player.open(ok[0], l.length ? l : ok); }, function () { Player.open(ok[0], ok); });
    }, function (e) { UI.toast('Chaînes indisponibles : ' + e.message); });
  };
  function sport() {
    main.appendChild(UI.el('h1', 'page-title', 'Matchs à la TV'));
    var box = UI.el('div', 'matches'); box.innerHTML = '<div class="empty">Chargement du programme…</div>'; main.appendChild(box);
    var token = A.sportToken = {};
    Sport.load().then(function (list) {
      if (A.sportToken !== token || !document.body.contains(box)) return;
      var now = Date.now(), lim = now + 4 * 86400000;
      var show = list.filter(function (m) { return !m.done && m.start + 115 * 60000 > now && m.start < lim; });
      box.innerHTML = '';
      if (!show.length) { box.innerHTML = '<div class="empty">Aucun match annoncé pour les prochains jours.</div>'; return; }
      var day = '', grp, chips = {};
      show.forEach(function (m) {
        var dl = dayLabel(m.start);
        if (dl !== day) { day = dl; box.appendChild(UI.el('h2', 'match-day', esc(dl))); grp = UI.el('div', 'match-list'); grp.setAttribute('data-group', 'matches:' + dl); box.appendChild(grp); }
        var live = Sport.isLive(m, now);
        var b = UI.el('button', 'match focusable' + (live ? ' live' : ''));
        b.innerHTML = '<span class="m-time">' + (live ? '<i>EN DIRECT</i>' : matchTime(m)) + '</span>' +
          '<span class="m-teams"><b>' + esc(m.home) + '</b>' + (m.away ? '<em>contre</em><b>' + esc(m.away) + '</b>' : '') + (m.comp ? '<small>' + esc(m.comp) + '</small>' : '') + '</span>' +
          '<span class="m-chans">' + m.channels.map(function (c) { return '<span class="m-ch" data-ch="' + esc(c) + '">' + esc(c) + '</span>'; }).join('') + '</span>';
        b.onclick = function () { A.playMatch(m); }; b._m = m;
        grp.appendChild(b);
        m.channels.forEach(function (c) { chips[c] = 1; });
      });
      if (!Nav.current || !document.body.contains(Nav.current)) { var f = box.querySelector('.match'); if (f) Nav.focus(f); }
      // Les badges « EN DIRECT » suivent l'heure tant que la page reste ouverte.
      var tick = setInterval(function () {
        if (A.sportToken !== token || !document.body.contains(box)) return clearInterval(tick);
        var t = Date.now();
        box.querySelectorAll('.match').forEach(function (b) {
          var m = b._m, on = Sport.isLive(m, t); if (b.classList.contains('live') === on) return;
          b.classList.toggle('live', on); b.querySelector('.m-time').innerHTML = on ? '<i>EN DIRECT</i>' : matchTime(m);
          if (!on && m.start + 115 * 60000 < t) b.classList.add('over');
        });
      }, 60000);
      // Chaînes présentes dans l'abonnement : en blanc ; absentes : barrées.
      Object.keys(chips).forEach(function (c) {
        Sport.find(c).then(function (it) {
          if (A.sportToken !== token) return;
          box.querySelectorAll('.m-ch').forEach(function (el) { if (el.getAttribute('data-ch') === c) el.classList.add(it ? 'ok' : 'ko'); });
        });
      });
    }, function (e) { if (document.body.contains(box)) box.innerHTML = '<div class="empty">Programme indisponible (' + esc(e.message) + ').</div>'; });
  }

  // ---------- Ma liste ----------
  function mylist() {
    main.appendChild(UI.el('h1', 'page-title', 'Ma liste'));
    var favs = Store.favs(), hist = Store.history().map(function (h) { return h.item; });
    if (!favs.length && !hist.length) { main.appendChild(UI.el('div', 'empty', 'Appuie sur <b>F</b> (ou le bouton rouge de la télécommande) sur une chaîne, un film ou une série pour l’ajouter ici.')); return; }
    var fl = favs.filter(function (f) { return f.type === 'live'; }), fo = favs.filter(function (f) { return f.type !== 'live'; });
    if (fl.length) main.appendChild(UI.row('Chaînes favorites', resolveLive(fl), 'square', open(resolveLive(fl))));
    if (fo.length) main.appendChild(UI.row('Films et séries', fo, 'poster', open()));
    if (hist.length) main.appendChild(UI.row('Historique', hist, 'wide', open()));
  }

  // ---------- Recherche ----------
  function search() {
    var box = UI.el('label', 'search-box glass');
    box.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
    var input = UI.el('input', 'focusable'); input.placeholder = 'Chaînes, films, séries…'; input.value = searchQ;
    box.appendChild(input); main.appendChild(UI.el('div', '', '')).style.height = '1rem'; main.appendChild(box);
    var res = UI.el('div'); main.appendChild(res);
    var t;
    function run() {
      searchQ = input.value; res.innerHTML = '';
      if (Sources.lib.lazy && searchQ.length >= 2 && !Sources.fullReady()) {
        res.appendChild(UI.el('div', 'empty', 'Préparation de la recherche dans tout le catalogue… (une fois par heure)'));
        Sources.loadFull().then(function () { if (document.body.contains(res)) run(); });
        return;
      }
      var r = Sources.search(searchQ);
      if (r.live.length) res.appendChild(UI.row('Chaînes', r.live, 'square', open(r.live)));
      if (r.movies.length) res.appendChild(UI.row('Films', r.movies, 'poster', open()));
      if (r.series.length) res.appendChild(UI.row('Séries', r.series, 'poster', open()));
      if (searchQ.length >= 2 && !r.live.length && !r.movies.length && !r.series.length) res.appendChild(UI.el('div', 'empty', 'Aucun résultat pour « ' + esc(searchQ) + ' ».'));
    }
    input.addEventListener('input', function () { clearTimeout(t); t = setTimeout(run, 220); });
    if (searchQ) run();
  }

  // ---------- Fiche film / série ----------
  function showDetail(it) {
    var d = $('detail');
    d.innerHTML = '<div class="d-backdrop"></div><div class="d-body"><div class="d-title">' + esc(UI.name(it)) + '</div><div class="d-meta"><span>Chargement…</span></div></div>';
    var back = UI.el('button', 'back-btn focusable', '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M15 5l-7 7 7 7"/></svg>Retour');
    back.onclick = closeDetail; d.appendChild(back);
    d.classList.remove('hidden'); d.scrollTop = 0;
    paintDetail(it);
    (it.type === 'series' ? Sources.seriesInfo(it) : Sources.movieInfo(it)).then(function (full) { if (!d.classList.contains('hidden')) paintDetail(full, true); })
      .catch(function (e) { UI.toast('Infos indisponibles : ' + e.message); });
  }

  function paintDetail(it, loaded) {
    var d = $('detail'), img = it.backdrop ? UI.sized(it.backdrop, 'original') : UI.sized(it.poster, 'w780');
    d.querySelector('.d-backdrop').style.background = (img ? 'center top / cover no-repeat url("' + String(img).replace(/"/g, '%22') + '"), ' : '') + UI.tint(it.name);
    var body = d.querySelector('.d-body');
    var prog = it.type !== 'series' && Store.progress(it.key);
    var meta = [it.type === 'series' ? 'Série' : 'Film', it.year || Sources.yearOf(it.name), it.genre, it.duration, it.rating && it.rating !== '0' ? '★ ' + it.rating : '',
      it.type !== 'series' ? endsAt(it.duration, prog && prog.pos) : ''].filter(Boolean);
    body.innerHTML = '<div class="d-title">' + esc(UI.name(it)) + '</div><div class="d-meta">' + meta.map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('') + '</div>' +
      (it.plot ? '<div class="d-plot">' + esc(it.plot) + '</div>' : '');
    var row = UI.el('div', 'btn-row'); row.setAttribute('data-group', 'detail-actions'); body.appendChild(row);
    var btn = function (html, fn) { var b = UI.el('button', 'btn focusable', html); b.onclick = fn; row.appendChild(b); return b; };
    var playIcon = UI.icon.play;
    var primary = function (b) { b.classList.add('primary'); return b; };
    var first;

    if (it.type !== 'series') {
      var h = Store.progress(it.key);
      if (h && h.pos > 15) {
        first = primary(btn(playIcon + 'Reprendre (' + Math.floor(h.pos / 60) + ' min)', function () { Player.open(it, [it]); }));
        btn('Depuis le début', function () { Store.saveProgress(it, 0, h.dur); Player.open(it, [it]); });
      } else first = primary(btn(playIcon + 'Lire', function () { Player.open(it, [it]); }));
    }
    var favB = btn(Store.isFav(it.key) ? UI.icon.check : UI.icon.plus, function () { var on = Store.toggleFav(it); favB.innerHTML = on ? UI.icon.check : UI.icon.plus; UI.toast(on ? 'Ajouté à Ma liste' : 'Retiré de Ma liste'); });
    favB.classList.add('round');
    if (it.cast) body.appendChild(UI.el('div', 'd-cast', 'Avec ' + esc(it.cast) + (it.director ? '<br>Réalisation ' + esc(it.director) : '')));

    if (it.type === 'series' && it.seasons) {
      var keys = Object.keys(it.seasons).sort(function (a, b) { return a - b; });
      if (!keys.length) body.appendChild(UI.el('div', 'd-plot', 'Aucun épisode disponible.'));
      var segs = UI.el('div', 'seasons'); segs.setAttribute('data-group', 'seasons');
      var eps = UI.el('div', 'episodes');
      body.appendChild(segs); body.appendChild(eps);
      // Saison à reprendre : celle du dernier épisode vu.
      var lastSeen = Store.history().find(function (x) { return x.item.type === 'episode' && x.item.seriesName === it.name; });
      var cur = keys[0];
      if (lastSeen) keys.forEach(function (k) { if (it.seasons[k].some(function (e) { return e.key === lastSeen.item.key; })) cur = k; });
      var showSeason = function (k) {
        cur = k; segs.querySelectorAll('.btn').forEach(function (b) { b.classList.toggle('on', b.dataset.s === k); });
        eps.innerHTML = '';
        var list = it.seasons[k].slice().sort(function (a, b) { return a.num - b.num; });
        eps.appendChild(UI.row('Saison ' + k, list, 'wide', function (ep) { Player.open(ep, list); }, { max: 200, sub: function (ep) { return 'Épisode ' + ep.num + (ep.duration ? ' · ' + ep.duration : ''); } }));
      };
      keys.forEach(function (k) {
        var b = UI.el('button', 'btn focusable', 'Saison ' + k); b.dataset.s = k;
        b.onclick = function () { showSeason(k); var f = eps.querySelector('.card'); if (f) Nav.focus(f); };
        segs.appendChild(b);
      });
      if (keys.length) showSeason(cur);
      if (lastSeen) {
        // Épisode terminé : on propose le suivant (même saison, sinon début de la saison d'après).
        var seasonList = function (k) { return it.seasons[k].slice().sort(function (a, b) { return a.num - b.num; }); };
        var curList = seasonList(cur), at = curList.findIndex(function (e) { return e.key === lastSeen.item.key; });
        var finished = lastSeen.done || (lastSeen.pos === 0 && lastSeen.dur > 0);
        var target = curList[at] || curList[0], tList = curList, label = 'Reprendre ';
        if (finished) {
          var ki = keys.indexOf(cur);
          if (at >= 0 && at < curList.length - 1) { target = curList[at + 1]; label = 'Épisode suivant : '; }
          else if (ki >= 0 && ki < keys.length - 1) { tList = seasonList(keys[ki + 1]); target = tList[0]; label = 'Saison ' + keys[ki + 1] + ' : '; }
          else label = 'Revoir ';
        }
        if (target) first = primary(btn(playIcon + esc(label + (target.name || 'Épisode ' + target.num)), function () { Player.open(target, tList); }));
      }
      if (!first && keys.length) first = primary(btn(playIcon + 'Lire S' + keys[0] + ' É1', function () { var list = it.seasons[keys[0]].slice().sort(function (a, b) { return a.num - b.num; }); Player.open(list[0], list); }));
      if (first) row.insertBefore(first, row.firstChild);
    }
    // Dans la même catégorie : pour rebondir sans repasser par la grille.
    if (loaded && it.group && it.type !== 'episode') {
      var kind = it.type === 'series' ? 'series' : 'movies';
      Sources.group(kind, it.group).then(function (items) {
        var o = items.filter(function (x) { return x.key !== it.key; }).slice(0, 18);
        if (!o.length || d.classList.contains('hidden') || !d.contains(body) || body.querySelector('.similar')) return;
        var r = UI.row('Dans la même catégorie · ' + Sources.shortGroup(it.group), o, 'poster', showDetail); r.classList.add('similar');
        body.appendChild(r);
      }).catch(function () {});
    }
    if (!loaded || !Nav.current || !d.contains(Nav.current)) Nav.focus(first || favB);
  }
  function closeDetail() {
    $('detail').classList.add('hidden'); $('detail').innerHTML = '';
    var el = Nav.all()[0]; var keep = main.querySelector('.focused') || el;
    Nav.current = null; Nav.focus(keep, { noScroll: true });
  }

  // ---------- Réglages ----------
  var form = { type: null };
  function settings() {
    var src = Store.source() || { type: 'demo' };
    if (!form.type) form = Object.assign({}, src);
    var s = UI.el('div', 'settings');
    s.innerHTML = '<h1 class="page-title" style="padding:0">Réglages</h1>';
    var p1 = UI.el('div', 'settings-panel'); p1.innerHTML = '<h3>Ma source</h3>';
    var seg = UI.el('div', 'seg'); seg.setAttribute('data-group', 'src-type');
    [['xtream', 'Xtream Codes'], ['m3u', 'Lien M3U'], ['file', 'Fichier M3U'], ['demo', 'Démo']].forEach(function (o) {
      var b = UI.el('button', 'btn focusable' + (form.type === o[0] ? ' on' : ''), o[1]);
      b.onclick = function () { form.type = o[0]; A.render(); Nav.focus(main.querySelector('.seg .btn.on')); };
      seg.appendChild(b);
    });
    p1.appendChild(seg);
    var go = UI.el('button', 'btn focusable', 'Charger la source'); go.style.marginTop = '1rem'; go.style.display = 'flex';
    var field = function (label, key, type, ph) {
      var f = UI.el('div', 'field'); f.innerHTML = '<label>' + label + '</label>';
      var i = UI.el('input', 'focusable'); i.type = type || 'text'; i.placeholder = ph || ''; i.value = form[key] || ''; i.autocomplete = 'off'; i.spellcheck = false;
      i.oninput = function () { form[key] = i.value; };
      f.appendChild(i); p1.appendChild(f);
    };
    if (form.type === 'xtream') {
      // Coller le lien complet remplit les trois champs d'un coup.
      var lf = UI.el('div', 'field'); lf.innerHTML = '<label>Lien complet (le plus simple : colle ici le lien de ton abonnement)</label>';
      var li = UI.el('input', 'focusable'); li.type = 'url'; li.placeholder = 'http://serveur:port/get.php?username=…&password=…'; li.autocomplete = 'off'; li.spellcheck = false;
      li.oninput = function () {
        var x = Sources.parseXtreamLink(li.value); if (!x) return;
        form.server = x.server; form.user = x.user; form.pass = x.pass;
        var ins = p1.querySelectorAll('.field input'); ins[1].value = x.server; ins[2].value = x.user; ins[3].value = x.pass;
        setStatus('Lien reconnu : serveur, utilisateur et mot de passe remplis.', 'ok');
      };
      lf.appendChild(li); p1.appendChild(lf);
      field('Serveur', 'server', 'url', 'http://exemple.com:8080'); field('Nom d’utilisateur', 'user'); field('Mot de passe', 'pass', 'password');
    }
    if (form.type === 'm3u') {
      field('Adresse de la playlist', 'url', 'url', 'http://…/get.php?username=…&type=m3u_plus');
      var tb = UI.el('button', 'btn focusable', 'Remplir avec la playlist de test');
      tb.onclick = function () { form.url = new URL('tests/playlist-test.m3u', location.href).href; p1.querySelector('input').value = form.url; Nav.focus(go); };
      p1.appendChild(tb);
    }
    if (form.type === 'file') {
      var f = UI.el('div', 'field'); f.innerHTML = '<label>Fichier .m3u / .m3u8</label>';
      var fi = UI.el('input', 'focusable'); fi.type = 'file'; fi.accept = '.m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl';
      fi.onchange = function () { var r = new FileReader(); r.onload = function () { form.text = r.result; form.fileName = fi.files[0].name; setStatus('Fichier prêt : ' + form.fileName); }; r.readAsText(fi.files[0]); };
      f.appendChild(fi); p1.appendChild(f);
      if (form.fileName) p1.appendChild(UI.el('div', 'status', 'Actuel : ' + esc(form.fileName)));
    }
    if (form.type === 'demo') p1.appendChild(UI.el('p', 'note', 'Quelques flux de test publics pour essayer l’interface et le lecteur, sans abonnement.'));

    go.onclick = function () {
      setStatus('Chargement…');
      var candidate = Object.assign({}, form);
      loadSource(candidate, setStatus, true).then(function (lib) {
        Store.setSource(candidate);
        var a = candidate.type === 'xtream' && Store.get('account', null);
        setStatus('OK : ' + lib.live.length + ' chaînes, ' + lib.movies.length + ' films, ' + lib.series.length + ' séries.' + (a ? ' ' + Sources.accountText(a) + '.' : ''), 'ok');
        UI.toast('Source chargée');
      }, function (e) { setStatus(e.message, 'err'); });
    };
    p1.appendChild(go);
    p1.appendChild(UI.el('div', 'status', '')).id = 'status';
    var acc = Store.get('account', null), cur = Store.source();
    if (acc && cur && cur.type === 'xtream' && form.type === 'xtream') {
      var left = Sources.daysLeft(acc);
      p1.appendChild(UI.el('div', 'account' + (left !== null && left <= 7 ? ' warn' : ''), '<b>Abonnement</b><span>' + esc(Sources.accountText(acc)) + '</span>'));
    }
    p1.appendChild(UI.el('p', 'note', 'Zio TV ne fournit aucun contenu : c’est un lecteur pour ta propre playlist. Les identifiants restent sur cet appareil.'));
    s.appendChild(p1);

    var p2 = UI.el('div', 'settings-panel'); p2.innerHTML = '<h3>Lecture</h3>';
    var prefs = Store.prefs();
    var toggle = function (label, key, values, names, after) {
      var b = UI.el('button', 'toggle-line focusable');
      var paint = function () { b.innerHTML = '<span>' + label + '</span><em>' + names[values.indexOf(Store.prefs()[key])] + '</em>'; };
      b.onclick = function () { var v = Store.prefs()[key]; Store.setPref(key, values[(values.indexOf(v) + 1) % values.length]); paint(); if (after) after(); };
      paint(); p2.appendChild(b);
    };
    toggle('Proxy local', 'proxy', ['auto', 'off'], ['Auto', 'Désactivé'], function () { Sources.detectProxy().then(function (ok) { UI.toast(ok ? 'Proxy actif' : 'Proxy inactif'); }); });
    toggle('Au démarrage', 'autoplay', [false, true], ['Accueil', 'Dernière chaîne regardée']);
    toggle('Affichage', 'fx', ['auto', 'lite', 'full'], ['Auto (' + (A.isTV ? 'léger sur TV' : 'complet') + ')', 'Léger (plus fluide)', 'Complet (effets de verre)'], A.applyFx);
    toggle('Moteur vidéo', 'engine', ['auto', 'native'], ['Auto (hls.js / mpegts)', 'Lecteur natif de la TV']);
    p2.appendChild(UI.el('p', 'note', 'Proxy : ' + (Sources.useProxy ? 'actif (serveur Zio TV détecté)' : (window.ZIOTV_SHELL ? 'inutile dans l’app TV.' : 'inactif — sur l’ordi, lance « node server.js » puis ouvre http://localhost:8080.')) +
      ' Pendant la lecture : touche D ou bouton jaune pour l’écran de debug.'));
    s.appendChild(p2);

    if (Sources.xt && Sources.xt.info) {
      var i = Sources.xt.info, p3 = UI.el('div', 'settings-panel');
      p3.innerHTML = '<h3>Abonnement</h3><p class="note">Statut : ' + esc(i.status) + ' · Expire le ' + (i.exp_date ? new Date(i.exp_date * 1000).toLocaleDateString('fr-FR') : '—') +
        ' · Connexions : ' + esc(i.active_cons) + ' / ' + esc(i.max_connections) + '</p>';
      s.appendChild(p3);
    }
    var p4 = UI.el('div', 'settings-panel'); p4.innerHTML = '<h3>Données</h3>';
    p4.appendChild(UI.el('p', 'note', 'Zio TV ' + VERSION + (window.ZIOTV_ORIGIN ? ' · version ' + window.ZIOTV_ORIGIN : '') + (window.ZIOTV_OFFLINE_REASON ? ' (' + esc(window.ZIOTV_OFFLINE_REASON) + ')' : '')));
    var clr = UI.el('button', 'btn focusable', 'Tout effacer (source, favoris, historique)');
    clr.onclick = function () { Store.clear(); form = { type: null }; UI.toast('Données effacées'); location.reload(); };
    p4.appendChild(clr); s.appendChild(p4);
    main.appendChild(s);
  }
  function setStatus(msg, cls) { var el = $('status'); if (el) { el.textContent = msg; el.className = 'status' + (cls ? ' ' + cls : ''); } }

  return A;
})();

// Dans la coquille TV, c'est la coquille qui appelle App.boot() une fois tout chargé.
if (!window.ZIOTV_SHELL) document.addEventListener('DOMContentLoaded', App.boot);
