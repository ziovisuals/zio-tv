// Zio TV — pages, fiche détail, réglages et démarrage.
var App = (function () {
  // Version : à changer à chaque mise en ligne pour voir sur la TV que la mise à jour est arrivée.
  var VERSION = '1.25.0';
  // Nom de la touche « favori » : la télécommande du Fire TV n'a pas de bouton rouge.
  var fire = !!(window.FireTV && FireTV.on), FAV = fire ? 'OK maintenu' : 'bouton rouge (ou F)';
  var A = { tab: 'home', sel: { live: '__all', movies: '__all', series: '__all' } };
  var main, tabTimer, searchQ = '';
  var $ = function (id) { return document.getElementById(id); };
  var esc = UI.esc;

  // ---------- Démarrage ----------
  // Mode léger : sans flou ni grosses animations. Automatique sur TV (processeur bien plus lent qu'un ordi).
  A.version = VERSION;
  A.isTV = !!window.ZIOTV_SHELL || /Tizen|Web0S|SMART-TV/i.test(navigator.userAgent);
  A.applyFx = function () {
    var fx = Store.prefs().fx || 'auto', lite = fx === 'lite' || (fx === 'auto' && A.isTV);
    document.documentElement.classList.toggle('lite', lite);
    if (lite) $('ambient').style.background = 'none';
  };
  A.boot = function () {
    main = $('main');
    if (window.Mobile) Mobile.setup();
    if (window.FireTV && FireTV.on) FireTV.setup();
    A.applyFx(); document.documentElement.classList.toggle('tv', A.isTV);
    // Version en bas à droite : on sait d'un coup d'œil (ou sur une photo) ce qui tourne sur la télé.
    var ver = UI.el('div', '', 'v' + VERSION + (fire ? ' · app ' + FireTV.appVersion : '')); ver.id = 'version'; document.body.appendChild(ver);
    Nav.init(); Player.init();
    var wait = function () { return true; }; Nav.push(wait);      // rien à commander derrière le logo : un Retour y fermait l'app
    Nav.onFocus = onFocus; Nav.onBack = onBack; Nav.onAction = onAction;
    // Au retour d'une chaîne, la sélection revient sur la dernière regardée, même après avoir zappé.
    Player.onClose = function (it) {
      // Lecture lancée depuis une fiche : on met la fiche à jour (Reprendre, épisode suivant), la page derrière le sera en sortant.
      if (detail && !$('detail').classList.contains('hidden')) { detail.stale = true; return paintDetail(detail.it, detail.loaded, true); }
      A.render(true, it && it.type === 'live' && A.tab === 'live' ? it.key : null);
    };
    Nav.onStuck = function (dir, el) { if (dir === 'right' && el._enter) el._enter(); };
    document.querySelectorAll('.tab').forEach(function (t) { t.addEventListener('click', function () { A.go(t.dataset.tab, true); }); });
    main.addEventListener('scroll', function () { tuck(); if (A.moreCheck) A.moreCheck(); });
    clock(); setInterval(clock, 15000);
    setInterval(checkReminders, 20000); setTimeout(checkReminders, 4000);
    var introDone = new Promise(function (r) { setTimeout(r, 2300); });
    Sources.detectProxy().then(function () { return loadSource(Store.source(), splashStatus); })
      .then(function () {
        if (!comeBack()) A.go('home');
        var pr = Store.prefs(), last = pr.autoplay && (Sources.lib.live.find(function (c) { return c.key === pr.lastChannel; }) ||
          (Store.history().find(function (h) { return h.item.key === pr.lastChannel; }) || {}).item);
        if (last) Sources.group('live', last.group).then(function (l) { Player.open(last, l.length ? l : [last]); }, function () { Player.open(last, [last]); });
        // Le logo n'attend jamais longtemps le serveur : l'accueil se remplit ensuite tout seul.
        return Promise.race([A.pending, new Promise(function (r) { setTimeout(r, 4500); })]);
      }, function (e) { A.go('settings'); setStatus(e.message + (e.retry ? RETRY_MSG : ''), 'err'); if (e.retry) retryBoot(Store.source()); })
      .then(function () {
        var src = Store.source(), acc = src && src.type === 'xtream' && Store.get('account', null), left = Sources.daysLeft(acc);
        if (left !== null && left <= 7) setTimeout(function () { UI.toast(left < 0 ? 'Ton abonnement a expiré' : left === 0 ? 'Ton abonnement expire aujourd’hui' : 'Ton abonnement expire dans ' + left + ' jour' + (left > 1 ? 's' : '')); }, 1200);
      })
      .then(function () { return introDone; })
      .then(function () { setTimeout(preload, 3000); $('splash').classList.add('gone'); Nav.pop(wait); setTimeout(function () { if (!Player.isOpen()) Nav.focus(main.querySelector('.group.active') || Nav.home()); }, 50); });
  };
  // Fire TV : Android a fermé l'app pour récupérer de la mémoire. Relancée dans la demi-heure, elle rouvre la même page.
  A.remember = function () { if (fire && $('splash').classList.contains('gone')) Store.set('where', { tab: A.tab, sel: A.sel, t: Date.now() }); };
  function comeBack() {
    var w = fire && Store.get('where', null); if (!w || Date.now() - w.t > 1800000 || ['live', 'movies', 'series', 'guide', 'sport', 'mylist'].indexOf(w.tab) < 0) return false;
    A.sel = Object.assign(A.sel, w.sel); A.go(w.tab, true); return true;
  }
  // Retour dans l'app après un long moment : on reprend les données sans repasser par le logo.
  A.refresh = function () {
    if (Player.isOpen() || !$('detail').classList.contains('hidden') || A.tab === 'settings' || A.tab === 'search') return;
    loadSource(Store.source(), function () {}).then(function () { A.render(true); preload(); }, function () {});
  };
  // Serveur en panne au démarrage : les identifiants sont bons, on réessaie seul tant que rien n'est touché.
  var RETRY_MSG = ' Tes identifiants sont gardés, nouvel essai automatique toutes les 15 s.';
  var userLoad = false;      // « Charger la source » en cours : l'essai automatique attend
  function retryBoot(src) {
    var key = Sources.cacheKey(src); if (!key) return;
    setTimeout(function () {
      if (A.tab !== 'settings' || Sources.cacheKey(Store.source()) !== key || Sources.lib.lazy || Sources.lib.live.length) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') || userLoad) return retryBoot(src);
      loadSource(src, function () {}, true).then(function () { if (A.tab === 'settings') { A.go('home', true); UI.toast('Le serveur répond de nouveau'); preload(); } },
        function (e) { if (A.tab === 'settings') setStatus(e.message + (e.retry ? RETRY_MSG : ''), 'err'); if (e.retry) retryBoot(src); });
    }, 15000);
  }
  function splashStatus(m) { $('splash-status').textContent = m; }
  // Avec un cache : on affiche tout de suite, puis on rafraîchit en arrière-plan.
  var loading = 0;
  function loadSource(src, progress, fresh) {
    src = src || { type: 'demo' };
    var my = ++loading, wanted = function () { return my === loading; };
    var key = Sources.cacheKey(src);
    var network = function () { return Sources.load(src, progress, wanted).then(function (lib) { if (key) Store.cacheSet(key, lib); return lib; }); };
    var kFile = src.type === 'file' && !src.text;     // fichier déjà lu : sa liste est dans le cache, le texte n'est pas gardé
    if (!key || (fresh && !kFile)) return network();
    return Store.cacheGet(key).then(function (c) {
      if (!c || !c.lib) { if (kFile) throw new Error('Ce fichier n’est plus en mémoire : choisis-le de nouveau.'); return network(); }
      if (!wanted()) { var old = new Error(''); old.stale = true; throw old; }
      Sources.restore(src, c.lib);
      if (kFile) return c.lib;
      var kept = Sources.lib;
      Sources.load(src, function () {}, wanted).then(function (lib) {
        Store.cacheSet(key, lib);
        var sig = function (l) { return ['liveGroups', 'movieGroups', 'seriesGroups'].map(function (k) { return l[k].map(function (g) { return g.name; }).join('|'); }).join('#'); };
        if (lib.lazy && kept.lazy && sig(lib) === sig(kept)) { Sources.lib = kept; return; }
        preload();       // catégories changées chez le fournisseur : le chargement d'avance repart sur la nouvelle liste
        if (!Player.isOpen() && $('detail').classList.contains('hidden') && A.tab !== 'settings' && A.tab !== 'search') A.render(true);
      }, function (e) { if (!e.stale) console.warn('rafraîchissement impossible', e); });
      return c.lib;
    });
  }
  function clock() { $('clock').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }

  // ---------- Onglets ----------
  A.go = function (tab, focusContent) {
    clearTimeout(tabTimer); aimed = null;
    A.tab = tab;
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.tab === tab); });
    A.render(); A.remember();
    if (focusContent) { var first = main.querySelector('.group.active') || Nav.all().filter(function (el) { return main.contains(el); })[0] || (tab === 'mylist' && document.querySelector('.tab.active')); if (first) Nav.focus(first); }
  };

  // Vignette à resélectionner quand la liste arrive après coup (catégorie chargée en différé).
  var wantKey = null;
  A.render = function (keepFocus, want) {
    var key = want || (keepFocus && Nav.current && Nav.current.getAttribute('data-key'));
    wantKey = keepFocus && key && $('detail').classList.contains('hidden') ? key : null;
    var y = main.scrollTop;
    main.innerHTML = ''; A.moreCheck = null;
    if (!keepFocus) { main.classList.remove('enter'); void main.offsetWidth; main.classList.add('enter'); }
    ({ home: home, live: live, guide: guide, sport: sport, movies: function () { catalog('movies'); }, series: function () { catalog('series'); }, mylist: mylist, search: search, settings: settings }[A.tab] || home)();
    if (keepFocus) {
      main.scrollTop = y;
      var el = key && main.querySelector('[data-key="' + CSS.escape(key) + '"]');
      if (el) { wantKey = null; Nav.focus(el, { noScroll: !want }); }
      else if (wantKey && A.tab === 'home' && A.pending) A.pending.then(function () {
        if (wantKey !== key || A.tab !== 'home') return; wantKey = null;
        if (Nav.current && document.body.contains(Nav.current)) return;   // une touche a déjà été appuyée
        var late = main.querySelector('[data-key="' + CSS.escape(key) + '"]');
        if (late) { main.scrollTop = y; Nav.focus(late); }
      });
      // Rien à attendre sur ces pages : la sélection ne reste jamais dans le vide.
      if ((A.tab === 'mylist' || (A.tab === 'search' && !wantKey)) && $('detail').classList.contains('hidden') && !(Nav.current && document.body.contains(Nav.current))) { wantKey = null; Nav.focus(Nav.home()); }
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
    var ek = Sources.xt.base + '|' + it.key, c = epgCache[ek];
    if (c && Date.now() - c.at < 300000) return paint(c.ep);
    epgTimer = setTimeout(function () {
      Sources.nowNext(it).then(function (ep) { epgCache[ek] = { at: Date.now(), ep: ep }; if (ep.length) paint(ep); });
    }, 450);
  }

  var peekTimer = 0, aimed = null;      // aimed : onglet survolé, pas encore ouvert
  function onFocus(el) {
    clearTimeout(peekTimer); if (el._peek) peekTimer = setTimeout(function () { if (Nav.current === el) el._peek(); }, 350);
    var tab = el.closest('.tab');
    if (tab) {
      $('tabbar').classList.remove('tucked');
      clearTimeout(tabTimer);
      if (tab.dataset.tab !== A.tab) { aimed = tab.dataset.tab; tabTimer = setTimeout(function () { A.go(tab.dataset.tab); }, 260); } else aimed = null;
      return;
    }
    // Descendu avant que l'onglet survolé soit ouvert : on l'ouvre et on y entre, au lieu de rester dans une page qui va disparaître.
    if (aimed) { var to = aimed; aimed = null; if (main.contains(el)) return A.go(to, true); clearTimeout(tabTimer); }
    tuck();
    if (el._g) return guideFocus(el);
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
      if (window.FireTV && FireTV.on) return FireTV.exit();
      if (window.tizen && tizen.application) { try { tizen.application.getCurrentApplication().exit(); } catch (e) {} }
      return;
    }
    // Au milieu d'une longue liste : Retour ramène d'abord à la colonne des catégories.
    var act = Nav.current && Nav.current.closest('.grid') && main.querySelector('.group.active');
    main.scrollTop = 0;
    Nav.focus(act || document.querySelector('.tab[data-tab="' + A.tab + '"]'));
  }

  function onAction(a) {
    if (a === 'search') { A.go('search'); var i = main.querySelector('input'); if (i) { Nav.focus(i); i.focus(); } return; }
    if ((a === 'fav' || a === 'red') && Nav.current && Nav.current._m) return toggleReminder(Nav.current._m, Nav.current);
    if ((a === 'pin' || a === 'green') && Nav.current && Nav.current._hide) return togglePin(Nav.current._hide.kind, Nav.current._hide.name);
    if ((a === 'fav' || a === 'red') && Nav.current && Nav.current._hide) {
      var hd = Nav.current._hide, next = Nav.current.nextElementSibling || Nav.current.previousElementSibling, nk = next && next._hide;
      toggleHidden(hd.kind, hd.name);
      UI.toast('Catégorie masquée · Réglages pour la réafficher');
      if (A.sel[hd.kind] === hd.name) A.sel[hd.kind] = nk ? nk.name : '__fav';
      A.render(true);
      var tgt = nk && Array.prototype.filter.call(main.querySelectorAll('.group'), function (x) { return x._hide && x._hide.name === nk.name; })[0];
      if (tgt) Nav.focus(tgt);
      return;
    }
    if ((a === 'yellow' || a === 'remove') && Nav.current && UI.items.get(Nav.current) && Store.progress(UI.items.get(Nav.current).key)) {
      var hi = UI.items.get(Nav.current); var nh = neighbours(); Store.forget(hi.key); UI.toast('« ' + UI.name(hi) + ' » retiré de l’historique'); A.render(true); refocus(nh); return;
    }
    if (a === 'fav' || a === 'red') {
      var it = Nav.current && UI.items.get(Nav.current);
      if (!it) return;
      var near = neighbours(), on = Store.toggleFav(it);
      UI.toast(on ? '« ' + it.name + ' » ajouté à Ma liste' : 'Retiré de Ma liste');
      // Dans une fiche (« Dans la même catégorie ») : la page derrière sera refaite en sortant.
      if (detail && $('detail').contains(Nav.current)) { detail.stale = true; var st = Nav.current.querySelector('.fav'); if (st) st.remove(); if (on) Nav.current.querySelector('.art').appendChild(UI.el('div', 'fav', '★')); return; }
      A.render(true); refocus(near);
    }
  }
  // La vignette retirée laisse la sélection à sa voisine, dans la même rangée si elle existe encore.
  function neighbours() {
    var el = Nav.current, g = el && el.closest('[data-group]'); if (!g) return null;
    var l = Array.prototype.slice.call(g.querySelectorAll('[data-key]')), i = l.indexOf(el);
    return { group: g.getAttribute('data-group'), keys: l.slice(i + 1).concat(l.slice(0, Math.max(0, i)).reverse()).slice(0, 4).map(function (x) { return x.getAttribute('data-key'); }) };
  }
  function refocus(n) {
    if ((Nav.current && document.body.contains(Nav.current)) || !n || wantKey && main.querySelector('.grid') && !main.querySelector('.grid .card')) return;
    var g = main.querySelector('[data-group="' + CSS.escape(n.group) + '"]'), el = null;
    if (g) n.keys.some(function (k) { return (el = g.querySelector('[data-key="' + CSS.escape(k) + '"]')); });
    Nav.focus(el || main.querySelector('.group.active') || Nav.home(), { noScroll: !!el });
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
    var mSlot = UI.el('div', 'slot'), mTok = A.homeToken = {}; main.appendChild(mSlot); setTimeout(function () { homeMatches(mSlot, mTok); }, 600);

    if (resume.length) main.appendChild(UI.row('Reprendre', resume, 'wide', function (it) { open()(it); }, { sub: function (it) { var h = Store.progress(it.key); return h && h.dur ? Math.round((h.dur - h.pos) / 60) + ' min restantes' : ''; } }));
    if (recentLive.length) main.appendChild(UI.row('Chaînes récentes', resolveLive(recentLive), 'square', open(L.live)));
    if (favs.length) main.appendChild(UI.row('Ma liste', favs, 'poster', open()));
    var inL = function (kind) { var lg = A.lang(kind); return function (g) { return (lg === '__all' || Sources.langOf(g.name) === lg) && !A.hidden(kind, g.name); }; };
    var lbl = function (kind, name) { return A.lang(kind) === '__all' ? name : Sources.shortGroup(name); };
    pinsFirst('live', L.liveGroups.filter(inL('live'))).slice(0, 4).forEach(function (g) {
      var items = L.live.filter(function (c) { return c.group === g.name; });
      main.appendChild(UI.row(lbl('live', g.name), items, 'square', open(items), { count: g.count }));
    });
    if (L.movies.length) {
      var recent = L.movies.slice().sort(function (a, b) { return (b.added || 0) - (a.added || 0); });
      main.appendChild(UI.row('Films ajoutés récemment', recent, 'poster', open()));
    }
    if (L.series.length) main.appendChild(UI.row('Séries', L.series, 'poster', open()));
    pinsFirst('movies', L.movieGroups.filter(inL('movies'))).slice(0, 3).forEach(function (g) { main.appendChild(UI.row(lbl('movies', g.name), L.movies.filter(function (m) { return m.group === g.name; }), 'poster', open(), { count: g.count })); });
  }
  // Accueil quand le catalogue se charge par catégorie : quelques catégories de la langue choisie.
  function homeLazy() {
    var L = Sources.lib, hist = Store.history(), favs = Store.favs(), token = {};
    A.homeToken = token;
    var resume = hist.filter(function (h) { return h.item.type !== 'live' && h.pos > 0; }).map(function (h) { return h.item; });
    var recentLive = hist.filter(function (h) { return h.item.type === 'live'; }).map(function (h) { return h.item; });
    var inL = function (kind) { var lg = A.lang(kind); return function (g) { return (lg === '__all' || Sources.langOf(g.name) === lg) && !A.hidden(kind, g.name); }; };
    var lbl = function (kind, name) { return A.lang(kind) === '__all' ? name : Sources.shortGroup(name); };
    var slot = function () { var d = UI.el('div', 'slot'); main.appendChild(d); return d; };
    var heroSlot = slot(), matchSlot = slot();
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
    var mg = pinsFirst('movies', L.movieGroups.filter(inL('movies'))).slice(0, 3), sg = pinsFirst('series', L.seriesGroups.filter(inL('series'))).slice(0, 2), lg = pinsFirst('live', L.liveGroups.filter(inL('live'))).slice(0, 4);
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
        setTimeout(function () { homeMatches(matchSlot, token); }, 600);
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
  function resolveLive(items) { var m = {}; Sources.lib.live.forEach(function (c) { m[c.key] = c; }); return items.map(function (i) { var c = m[i.key]; return c && c.name === i.name ? c : i; }); }

  // ---------- Direct / Films / Séries : catégories à gauche, grille à droite ----------
  // Catégories chargées d'avance, une par une, pour que Direct, Films et Séries s'ouvrent sans attente.
  // Doucement (une demande à la fois, en pause pendant la lecture) et avec une limite : la mémoire d'une télé est petite.
  var preToken;
  function preload() {
    Index.start({
      groups: function (kind) { return searchGroups(kind).map(function (g) { return g.id; }); },
      busy: function () { return Player.isOpen(); },
      counted: function (kind) { if (A.tab === kind) Sources.lib[Sources.gkey(kind)].forEach(function (g) { if (g.count != null) count(kind, g); }); }
    });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) setTimeout(Index.start, 1500); });
  // Catégories à parcourir : la langue choisie d'abord, les masquées jamais.
  function searchGroups(kind) {
    var lang = A.lang(kind), g = Sources.lib[Sources.gkey(kind)].filter(function (x) { return !A.hidden(kind, x.name); });
    var mine = function (x) { return lang === '__all' || Sources.langOf(x.name) === lang; };
    return pinsFirst(kind, g.filter(mine)).concat(g.filter(function (x) { return !mine(x); }));
  }
  function count(kind, g) {
    main.querySelectorAll('.group').forEach(function (b) { if (b._hide && b._hide.kind === kind && b._hide.name === g.name) b.lastChild.textContent = g.count; });
  }

  function live() { browse('live', 'Direct', Sources.lib.live, Sources.lib.liveGroups, 'square'); }
  function catalog(kind) { browse(kind, kind === 'movies' ? 'Films' : 'Séries', Sources.lib[kind], Sources.lib[kind === 'movies' ? 'movieGroups' : 'seriesGroups'], 'poster'); }

  // Catégories masquées (bouton rouge sur une catégorie) ; les catégories adultes le sont d'office.
  var ADULT = /\b(adult(e|s|es)?|xxx|porn\w*|hot)\b|(^|\D)18\s?\+|\+\s?18(?!\d)/i;
  A.hidden = function (kind, name) {
    var p = Store.prefs(), h = (p.hidden && p.hidden[kind]) || [];
    return h.indexOf(name) >= 0 || (p.adult !== 'show' && ADULT.test(name));
  };
  function toggleHidden(kind, name) {
    var p = Store.prefs(), h = Object.assign({ live: [], movies: [], series: [] }, p.hidden || {}), l = (h[kind] || []).slice(), i = l.indexOf(name);
    if (i >= 0) l.splice(i, 1); else l.push(name);
    h[kind] = l; Store.setPref('hidden', h);
    return i < 0;
  }

  // Catégories épinglées : en haut de la colonne, du Guide et de l'accueil. La dernière épinglée passe en premier.
  A.isPinned = function (kind, name) { var p = Store.prefs().pins; return ((p && p[kind]) || []).indexOf(name) >= 0; };
  function pinsFirst(kind, groups) {
    var pins = (Store.prefs().pins || {})[kind] || []; if (!pins.length) return groups;
    var top = pins.map(function (n) { return groups.filter(function (g) { return g.name === n; })[0]; }).filter(Boolean);
    return top.concat(groups.filter(function (g) { return top.indexOf(g) < 0; }));
  }
  function togglePin(kind, name) {
    var all = Object.assign({ live: [], movies: [], series: [] }, Store.prefs().pins || {}), l = (all[kind] || []).slice(), i = l.indexOf(name);
    if (i >= 0) l.splice(i, 1); else l.unshift(name);
    all[kind] = l; Store.setPref('pins', all);
    UI.toast(i < 0 ? 'Catégorie épinglée en haut' : 'Catégorie désépinglée');
    A.render(true);
    var b = Array.prototype.filter.call(main.querySelectorAll('.group'), function (x) { return x._hide && x._hide.name === name; })[0];
    if (b) Nav.focus(b);
  }

  // Langue choisie (partagée entre Direct, Films et Séries). Par défaut : France si elle existe.
  A.lang = function (kind) {
    var langs = (Sources.lib.langs && Sources.lib.langs[kind]) || [], p = Store.prefs().lang;
    if (p === '__all' || langs.some(function (l) { return l.code === p; })) return p || '__all';
    return langs.some(function (l) { return l.code === 'FR'; }) ? 'FR' : '__all';
  };

  function browse(kind, title, all, groups, variant) {
    main.appendChild(UI.el('h1', 'page-title', title));
    // Avec Xtream, `all` est vide tant qu'aucune catégorie n'a été ouverte : c'est la liste des catégories qui compte.
    if (!all.length && !groups.length) { main.appendChild(UI.el('div', 'empty', 'Rien ici pour cette source. Ajoute une playlist ou un compte Xtream dans <b>Réglages</b>.')); return; }
    var langs = (Sources.lib.langs && Sources.lib.langs[kind]) || [], lang = A.lang(kind);
    // Une langue dont toutes les catégories sont masquées (adultes…) disparaît de la barre.
    langs = langs.filter(function (l) { return l.code === lang || groups.some(function (g) { return Sources.langOf(g.name) === l.code && !A.hidden(kind, g.name); }); });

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

    var inLang = function (g) { return (lang === '__all' || Sources.langOf(g) === lang) && !A.hidden(kind, g); };
    var shownGroups = pinsFirst(kind, groups.filter(function (g) { return inLang(g.name); }));
    var lazy = !!Sources.lib.lazy;
    var pool = lazy ? [] : lang === '__all' ? all : all.filter(function (x) { return inLang(x.group); });

    var lay = UI.el('div', 'live-layout'), side = UI.el('div', 'groups'), grid = UI.el('div', 'grid' + (variant === 'poster' ? ' posters' : ''));
    side.setAttribute('data-group', 'groups:' + kind); grid.setAttribute('data-group', 'grid:' + kind);
    var favKeys = {}; Store.favs().forEach(function (f) { favKeys[f.key] = 1; });
    var favList = Store.favs().filter(function (f) { return (f.type === 'live') === (kind === 'live') && (kind !== 'series' || f.type === 'series') && (kind !== 'movies' || f.type === 'movie'); });
    var entries = (lazy ? [] : [{ id: '__all', name: kind === 'live' ? 'Toutes les chaînes' : 'Tout', count: pool.length }])
      .concat([{ id: '__fav', name: '★ Favoris', count: lazy ? favList.length : pool.filter(function (x) { return favKeys[x.key]; }).length }])
      .concat(shownGroups.map(function (g) { return { id: g.name, pin: A.isPinned(kind, g.name), name: lang === '__all' ? g.name : Sources.shortGroup(g.name), count: g.count }; }));
    if (!entries.some(function (e) { return e.id === A.sel[kind]; })) A.sel[kind] = lazy ? ((entries[1] || entries[0]).id) : '__all';
    entries.forEach(function (g) {
      var b = UI.el('button', 'group focusable' + (A.sel[kind] === g.id ? ' active' : ''), '<span>' + (g.pin ? '<i class="pin">★</i> ' : '') + esc(g.name) + '</span><span>' + (g.count == null ? '' : g.count) + '</span>');
      if (g.id !== '__all' && g.id !== '__fav') b._hide = { kind: kind, name: g.id };
      b.onclick = function () { A.sel[kind] = g.id; side.querySelectorAll('.group').forEach(function (x) { x.classList.toggle('active', x === b); }); fill(); var f = grid.querySelector('.focusable'); if (f) Nav.focus(f); else enter = b; };
      b._enter = function () { if (A.sel[kind] === g.id) enter = b; };      // → pendant le chargement : on entrera dans la grille dès qu'elle est là
      // Rester un instant sur une catégorie suffit à l'afficher, sans appuyer sur OK.
      b._peek = function () {
        if (A.sel[kind] === g.id || !document.body.contains(b) || (g.id === '__fav' && !favList.length)) return;
        A.sel[kind] = g.id; side.querySelectorAll('.group').forEach(function (x) { x.classList.toggle('active', x === b); }); fill();
      };
      side.appendChild(b);
    });

    // En arrivant dans la colonne, on tombe sur la catégorie affichée, pas sur « Favoris ».
    var act = side.querySelector('.group.active'); if (act) Nav.memory.set(side, act);

    // Grille chargée par paquets de 200 au fil du défilement : toutes les chaînes restent accessibles.
    var fillToken, enter = null;
    function fill() {
      var sel = A.sel[kind], tk = fillToken = {}; enter = null;
      if (lazy) {
        if (sel === '__fav') return draw(favList);
        grid.innerHTML = ''; A.moreCheck = null;
        grid.appendChild(UI.el('div', 'more', 'Chargement de la catégorie…'));
        Sources.group(kind, sel).then(function (items) {
          if (fillToken !== tk || !document.body.contains(grid)) return;
          var had = grid.contains(Nav.current), want = wantKey;
          var b = side.querySelector('.group.active span:last-child'); if (b) b.textContent = items.length;
          draw(kind === 'live' ? items : items.slice().sort(function (a, b) { return (b.added || 0) - (a.added || 0); }));
          if (had || (enter && enter === Nav.current) || !Nav.current || !document.body.contains(Nav.current)) { var f = (want && grid.querySelector('[data-key="' + CSS.escape(want) + '"]')) || grid.querySelector('.focusable'); if (f) Nav.focus(f); }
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
        items.slice(shown, shown + STEP).forEach(function (it, i) { frag.appendChild(UI.card(it, variant, onOpen, kind === 'live' ? String(shown + i + 1) : it.year || Sources.yearOf(it.name))); });
        shown = Math.min(items.length, shown + STEP);
        grid.insertBefore(frag, sentinel);
        sentinel.textContent = shown < items.length ? shown + ' / ' + items.length + ' — la suite se charge en descendant' : '';
        if (shown >= items.length) A.moreCheck = null;
      }
      grid.appendChild(sentinel);
      if (!items.length) { sentinel.textContent = sel === '__fav' ? 'Aucun favori. ' + (fire ? 'Maintiens OK' : 'Appuie sur F (ou le bouton rouge)') + ' sur une vignette pour l’ajouter.' : 'Vide.'; return; }
      more();
      var at = wantKey ? items.findIndex(function (x) { return x.key === wantKey; }) : -1; wantKey = null;
      if (at < 2000) while (shown <= at) more();
      if (shown < items.length) A.moreCheck = function () {
        if (!document.body.contains(sentinel)) { A.moreCheck = null; return; }
        if (sentinel.getBoundingClientRect().top < main.clientHeight + 1500) more();
      };
    }
    fill();
    lay.appendChild(side); lay.appendChild(grid); main.appendChild(lay);
  }

  // ---------- Guide TV et replay (Xtream) ----------
  var GPX = 0.45; // rem par minute : 30 min = 13,5 rem
  function hm(t) { return new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }
  function guide() {
    main.appendChild(UI.el('h1', 'page-title', 'Guide TV'));
    if (!Sources.xt) { main.appendChild(UI.el('div', 'empty', 'Le guide et le replay viennent d’un compte Xtream : ajoute-le dans <b>Réglages</b>.')); return; }
    var lang = A.lang('live');
    var groups = pinsFirst('live', Sources.lib.liveGroups.filter(function (g) { return (lang === '__all' || Sources.langOf(g.name) === lang) && !A.hidden('live', g.name); }));
    var favs = Store.favs().filter(function (f) { return f.type === 'live'; });
    var entries = (favs.length ? [{ id: '__fav', name: '★ Favoris' }] : []).concat(groups.slice(0, 120).map(function (g) { return { id: g.name, name: lang === '__all' ? g.name : Sources.shortGroup(g.name) }; }));
    if (!entries.length) { main.appendChild(UI.el('div', 'empty', 'Aucune catégorie de chaînes.')); return; }
    if (!entries.some(function (e) { return e.id === A.guideSel; })) A.guideSel = entries[0].id;
    var bar = UI.el('div', 'langbar g-cats'); bar.setAttribute('data-group', 'guide-cats');
    entries.forEach(function (e) {
      var b = UI.el('button', 'chip focusable' + (e.id === A.guideSel ? ' on' : ''), esc(e.name));
      b.onclick = function () { A.guideSel = e.id; bar.querySelectorAll('.chip').forEach(function (x) { x.classList.toggle('on', x === b); }); draw(); };
      bar.appendChild(b);
    });
    var info = UI.el('div', 'g-info', '<b>Choisis une émission</b><span>OK sur une émission en cours : la chaîne · passée avec ⟲ : le replay</span>');
    var box = UI.el('div', 'guide'); box.setAttribute('data-group', 'guide');
    main.appendChild(bar); main.appendChild(info); main.appendChild(box);
    A.guideInfo = info;
    var token;
    function draw() {
      var tk = token = {};
      box.innerHTML = '<div class="more">Chargement du programme…</div>';
      var chans = A.guideSel === '__fav' ? Promise.resolve(resolveLive(favs)) : Sources.group('live', A.guideSel);
      chans.then(function (list) {
        if (token !== tk || !document.body.contains(box)) return;
        list = list.slice(0, 40);
        var now = Date.now(), t0 = Math.floor((now - 2 * 3600000) / 1800000) * 1800000, t1 = t0 + 8 * 3600000, W = (t1 - t0) / 60000 * GPX;
        box.innerHTML = '';
        var head = UI.el('div', 'g-row g-head'), ruler = UI.el('div', 'g-line'); ruler.style.width = W + 'rem';
        head.appendChild(UI.el('div', 'g-ch', ''));
        for (var t = t0; t < t1; t += 1800000) { var lab = UI.el('span', '', hm(t)); lab.style.left = (t - t0) / 60000 * GPX + 'rem'; ruler.appendChild(lab); }
        head.appendChild(ruler); box.appendChild(head);
        var lines = list.map(function (ch, n) {
          var row = UI.el('div', 'g-row'), cell = UI.el('button', 'g-ch focusable', (ch.logo ? '<img src="' + esc(ch.logo) + '" onerror="this.remove()">' : '') + '<span>' + esc(UI.name(ch)) + '</span>' + (ch.archive ? '<i title="Replay">⟲</i>' : ''));
          cell._g = { ch: ch }; cell.onclick = function () { Player.open(ch, list); };
          var line = UI.el('div', 'g-line'); line.style.width = W + 'rem';
          var nowBar = UI.el('div', 'g-now'); nowBar.style.left = (now - t0) / 60000 * GPX + 'rem'; line.appendChild(nowBar);
          row.appendChild(cell); row.appendChild(line); box.appendChild(row);
          return { ch: ch, line: line };
        });
        var rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        box.scrollLeft = Math.max(0, ((now - t0) / 60000 - 40) * GPX * rem);
        if (!Nav.current || !document.body.contains(Nav.current)) { var c0 = box.querySelector('.g-ch.focusable'); if (c0) Nav.focus(c0); }
        // Programme chargé 4 chaînes à la fois, dans l'ordre d'affichage.
        var k = 0;
        function next() {
          if (token !== tk || k >= lines.length) return;
          var L = lines[k++];
          Sources.epgDay(L.ch).then(function (ep) { if (token === tk) paintLine(L, ep, t0, t1, list); next(); });
        }
        for (var c = 0; c < 4; c++) next();
      }, function (e) { if (token === tk) box.innerHTML = '<div class="more">Catégorie indisponible : ' + esc(e.message) + '</div>'; });
    }
    draw();
  }
  function paintLine(L, ep, t0, t1, list) {
    var now = Date.now(), shown = ep.filter(function (p) { return p.end > t0 && p.start < t1; });
    if (!shown.length) shown = [{ title: 'Pas de programme', start: Math.max(t0, now - 1800000), end: Math.min(t1, now + 7200000), none: true }];
    var frag = document.createDocumentFragment();
    shown.forEach(function (p) {
      var a = Math.max(p.start, t0), b = Math.min(p.end, t1);
      var cls = p.none ? 'none' : p.end <= now ? (p.archive && L.ch.archive ? 'past rp' : 'past') : p.start <= now ? 'cur' : 'fut';
      var el = UI.el('button', 'g-prog focusable ' + cls, '<b>' + esc(p.title) + '</b><small>' + hm(p.start) + '</small>');
      el.style.left = (a - t0) / 60000 * GPX + 'rem'; el.style.width = Math.max(1.2, (b - a) / 60000 * GPX - 0.25) + 'rem';
      el._g = { ch: L.ch, p: p };
      el.onclick = function () {
        if (p.none || (p.start <= Date.now() && p.end > Date.now())) return Player.open(L.ch, list);
        if (p.end <= Date.now()) {
          if (p.archive && L.ch.archive) return Player.open(Sources.replay(L.ch, p), [Sources.replay(L.ch, p)]);
          return UI.toast('Pas de replay pour cette émission');
        }
        UI.toast('« ' + p.title + ' » commence à ' + hm(p.start));
      };
      frag.appendChild(el);
    });
    L.line.appendChild(frag);
  }
  function guideFocus(el) {
    var g = el._g, info = A.guideInfo; if (!info || !document.body.contains(info)) return;
    // La colonne des chaînes reste collée à gauche : l'émission choisie ne doit pas passer dessous.
    var box = el.closest('.guide');
    if (box && el.classList.contains('g-prog')) {
      var cw = box.querySelector('.g-ch').getBoundingClientRect().width, br = box.getBoundingClientRect(), r = el.getBoundingClientRect();
      if (r.left < br.left + cw + 8) box.scrollLeft -= br.left + cw + 8 - r.left;
      else if (r.left > br.right - 200) box.scrollLeft += r.left - (br.right - 200) + 120;
    }
    if (!g.p) { info.innerHTML = '<b>' + esc(UI.name(g.ch)) + '</b><span>OK pour regarder la chaîne' + (g.ch.archive ? ' · replay sur ' + g.ch.archive + ' jour' + (g.ch.archive > 1 ? 's' : '') : '') + '</span>'; return; }
    var p = g.p, now = Date.now();
    var state = p.none ? '' : p.end <= now ? (p.archive && g.ch.archive ? '<em class="rp">⟲ Replay disponible · OK pour le lancer</em>' : '<em>Terminé</em>') : p.start <= now ? '<em class="cur">En cours · encore ' + Math.round((p.end - now) / 60000) + ' min</em>' : '<em>Dans ' + Math.round((p.start - now) / 60000) + ' min</em>';
    info.innerHTML = '<b>' + esc(p.title) + '</b><span>' + esc(UI.name(g.ch)) + (p.none ? '' : ' · ' + hm(p.start) + '–' + hm(p.end)) + '</span>' + state + (p.desc ? '<p>' + esc(p.desc) + '</p>' : '');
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
    main.appendChild(UI.el('p', 'page-hint', 'OK : lancer le match · ' + FAV + ' : rappel au coup d’envoi'));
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
        var b = UI.el('button', 'match focusable' + (live ? ' live' : '') + (reminders()[m.key] ? ' remind' : ''));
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

  // ---------- Matchs sur l'accueil et rappels ----------
  // Rangée « Matchs en direct » (sinon « Matchs à venir » dans les 3 h) : seulement ceux dont la chaîne est dans l'abonnement.
  function homeMatches(slot, token) {
    if (!document.body.contains(slot)) return;
    Sport.load().then(function (list) {
      var now = Date.now(), title = 'Matchs en direct';
      var pick = list.filter(function (m) { return m.channels.length && Sport.isLive(m, now); });
      if (!pick.length) { title = 'Matchs à venir'; pick = list.filter(function (m) { return m.channels.length && !m.done && m.start > now && m.start < now + 3 * 3600000; }); }
      return Promise.all(pick.slice(0, 40).map(function (m) {
        return Promise.all(m.channels.map(function (c) { return Sport.find(c); })).then(function (f) { return { m: m, ch: f.filter(Boolean)[0] }; });
      })).then(function (r) { return { title: title, r: r.filter(function (x) { return x.ch; }).slice(0, 14) }; });
    }).then(function (res) {
      if (A.homeToken !== token || !document.body.contains(slot)) return;
      if (!res.r.length) return slot.remove();
      var sec = UI.el('section', 'row'); sec.appendChild(UI.el('h2', 'row-title', esc(res.title) + ' <small>' + res.r.length + '</small>'));
      var shelf = UI.el('div', 'shelf'); shelf.setAttribute('data-group', 'row:matches');
      res.r.forEach(function (x) { shelf.appendChild(matchCard(x.m, x.ch)); });
      sec.appendChild(shelf); slot.replaceWith(sec);
    }).catch(function () { slot.remove(); });
  }
  function matchCard(m, ch) {
    var live = Sport.isLive(m);
    var b = UI.el('button', 'mcard focusable' + (live ? ' live' : '') + (reminders()[m.key] ? ' remind' : ''));
    b.innerHTML = '<span class="mc-top">' + (live ? '<i>EN DIRECT</i>' : matchTime(m)) + (m.comp ? '<small>' + esc(m.comp) + '</small>' : '') + '</span>' +
      '<b>' + esc(m.home) + '</b>' + (m.away ? '<b>' + esc(m.away) + '</b>' : '') +
      '<span class="mc-ch">' + (ch.logo ? '<img src="' + esc(ch.logo) + '" onerror="this.remove()">' : '') + esc(UI.name(ch)) + '</span>';
    b._m = m; b.onclick = function () { A.playMatch(m); };
    return b;
  }
  function reminders() { return Store.prefs().reminders || {}; }
  function toggleReminder(m, el) {
    if (m.start <= Date.now()) return A.playMatch(m);
    var r = Object.assign({}, reminders());
    if (r[m.key]) { delete r[m.key]; UI.toast('Rappel retiré'); }
    else { r[m.key] = { key: m.key, start: m.start, home: m.home, away: m.away, title: m.title, channels: m.channels }; UI.toast('Rappel : on te prévient au coup d’envoi (' + matchTime(m) + ')'); }
    Store.setPref('reminders', r);
    if (el) el.classList.toggle('remind', !!r[m.key]);
  }
  // Toutes les 20 s : un match avec rappel commence -> bandeau « OK pour y aller ».
  function checkReminders() {
    var r = reminders(), now = Date.now(), changed = false;
    Object.keys(r).forEach(function (k) {
      var m = r[k]; if (m.start - 60000 > now) return;
      delete r[k]; changed = true;
      if (now < m.start + 30 * 60000) remindBanner(m);
    });
    if (changed) Store.setPref('reminders', r);
  }
  // Un bandeau à la fois : le suivant attend que le premier soit traité.
  var remindQ = [], remindOn = false;
  function remindBanner(m) {
    if (remindOn) { remindQ.push(m); return; }
    remindOn = true;
    var el = $('remind'); if (!el) { el = UI.el('div', 'remind-banner hidden'); el.id = 'remind'; document.body.appendChild(el); }
    el.innerHTML = '<b>Ça commence</b><span>' + esc(m.home + (m.away ? ' – ' + m.away : '')) + '</span><small>OK pour y aller · Retour pour ignorer</small>';
    el.classList.remove('hidden');
    var done = function () { el.classList.add('hidden'); Nav.pop(layer); clearTimeout(t); setTimeout(function () { remindOn = false; var n = remindQ.shift(); if (n) remindBanner(n); }, 2500); };
    var layer = function (a) {
      if (a === 'ok') { done(); A.playMatch(m); return true; }
      if (a === 'back') { done(); return true; }
      return false;
    };
    Nav.push(layer);
    var t = setTimeout(done, 25000);
  }

  // ---------- Ma liste ----------
  function mylist() {
    main.appendChild(UI.el('h1', 'page-title', 'Ma liste'));
    var favs = Store.favs(), hist = Store.history().map(function (h) { return h.item; });
    if (!favs.length && !hist.length) { main.appendChild(UI.el('div', 'empty', (fire ? 'Maintiens <b>OK</b>' : 'Appuie sur <b>F</b> (ou le bouton rouge de la télécommande)') + ' sur une chaîne, un film ou une série pour l’ajouter ici.')); return; }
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
    var note = UI.el('div', 'more'); main.appendChild(note);
    // Dernières recherches (celles qui ont servi à ouvrir un titre) : taper à la télécommande est long.
    var past = UI.el('div', 's-past'); main.appendChild(past);
    function paintPast() {
      var l = Store.get('searches', []).filter(function (x) { return x !== searchQ.trim(); });
      past.innerHTML = l.length ? '<h2 class="row-title">Recherches récentes</h2>' : ''; if (!l.length) return;
      var bar = UI.el('div', 'langbar'); bar.setAttribute('data-group', 'past'); past.appendChild(bar);
      l.forEach(function (x) { var b = UI.el('button', 'chip focusable', esc(x)); b.onclick = function () { input.value = x; main.scrollTop = 0; Nav.focus(input); run(); }; bar.appendChild(b); });
      var c = UI.el('button', 'chip focusable', '✕ Effacer'); c.onclick = function () { Store.set('searches', []); paintPast(); Nav.focus(input); }; bar.appendChild(c);
    }
    function opener(list) { var go = open(list); return function (it) { var q = searchQ.trim(); Store.set('searches', [q].concat(Store.get('searches', []).filter(function (x) { return x !== q; })).slice(0, 8)); go(it); }; }
    var t, late, rows = {}, shownFor = null, asked = 0, here = function () { return document.body.contains(res); };
    // Pour chaque type : catégories masquées, et catégories de la langue choisie (elles passent devant).
    function view(kind) {
      var v = { hide: {}, mine: {} }, lang = A.lang(kind);
      Sources.lib[Sources.gkey(kind)].forEach(function (g) { if (A.hidden(kind, g.name)) v.hide[g.id] = 1; else if (lang === '__all' || Sources.langOf(g.name) === lang) v.mine[g.id] = 1; });
      return v;
    }
    function keep(kind, x) { return !A.hidden(kind, x.group); }
    function run() {
      clearTimeout(late); late = 0;
      if (searchQ !== input.value || !past.firstChild) { searchQ = input.value; paintPast(); }
      var q = searchQ, my = ++asked, long = Sources.norm(q).trim().length >= 2;
      if (!Sources.lib.lazy) return paint(q, long, Sources.search(q, keep));
      Index.search(q, view).then(function (r) {
        if (my !== asked || !here()) return;
        // Tout premier lancement, index pas fini : on ajoute ce qui a déjà été ouvert.
        if (!Index.ready()) { var seen = Sources.search(q, keep); ['live', 'movies', 'series'].forEach(function (k) { var h = {}; r[k].forEach(function (x) { h[x.key] = 1; }); r[k] = r[k].concat(seen[k].filter(function (x) { return !h[x.key]; })); r.total[k] = Math.max(r.total[k] || 0, r[k].length); }); }
        paint(q, long, r);
      }, function () {});
    }
    function paint(q, long, r) {
      // La liste se complète pendant qu'on s'y promène : on reste sur la même vignette.
      var lost = !Nav.current || !document.body.contains(Nav.current), cur = lost ? wantKey : res.contains(Nav.current) ? Nav.current.getAttribute('data-key') : null, moved = lost, prev = null;
      wantKey = null;
      [['live', 'Chaînes', 'square'], ['movies', 'Films', 'poster'], ['series', 'Séries', 'poster']].forEach(function (d) {
        var l = r[d[0]], old = rows[d[0]], n = r.total && r.total[d[0]] || l.length, el = null;
        if (l.length) {
          if (old && shownFor === q && old.update(l, n)) el = old;
          else el = UI.row(d[1], l, d[2], opener(d[0] === 'live' ? l : null), { grow: true, upto: cur ? l.findIndex(function (x) { return x.key === cur; }) : 0, count: n, sub: Sources.version });
        }
        if (el !== old) { moved = true; if (old) old.remove(); if (el) res.insertBefore(el, prev ? prev.nextSibling : res.firstChild); rows[d[0]] = el; }
        if (el) prev = el;
      });
      shownFor = q;
      if (cur && moved && !(document.body.contains(Nav.current))) { var again = res.querySelector('[data-key="' + CSS.escape(cur) + '"]'); if ($('detail').classList.contains('hidden')) Nav.focus(again || input, { noScroll: !!again }); else if (again) Nav.current = again; }
      var none = !r.live.length && !r.movies.length && !r.series.length, lazy = Sources.lib.lazy, ready = !lazy || Index.ready(), pr = Index.progress();
      note.textContent = !long ? '' : !ready ? (none ? 'Rien pour l’instant, le catalogue se prépare…' : 'Le catalogue se prépare, d’autres résultats peuvent arriver…') + (pr ? ' ' + pr : '')
        : (none ? 'Aucun résultat pour « ' + q + ' ».' : '') + (lazy && Index.holes() ? ' Une partie du catalogue ne répond pas : la recherche est peut-être incomplète.' : '');
    }
    function soon() { if (!late) late = setTimeout(function () { late = 0; if (here()) run(); }, 700); }
    Index.onchange = function () { if (here() && !Player.isOpen()) soon(); };
    if (Sources.lib.lazy && !Index.building() && !Index.ready()) preload();
    input.addEventListener('input', function () { clearTimeout(t); t = setTimeout(run, 120); });
    if (searchQ) run(); else paintPast();
  }

  // ---------- Fiche film / série ----------
  // Fiche ouverte : { it, loaded, from (vignette d'où l'on vient), stale (la page derrière est à refaire) }
  var detail = null;
  function showDetail(it) {
    var d = $('detail'), me = { it: it, loaded: false, from: detail ? detail.from : Nav.current, stale: !!(detail && detail.stale) };
    detail = me;
    d.innerHTML = '<div class="d-backdrop"></div><div class="d-body"><div class="d-title">' + esc(UI.name(it)) + '</div><div class="d-meta"><span>Chargement…</span></div></div>';
    var back = UI.el('button', 'back-btn focusable', '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M15 5l-7 7 7 7"/></svg>Retour');
    back.onclick = closeDetail; d.appendChild(back);
    d.classList.remove('hidden'); d.scrollTop = 0;
    paintDetail(it);
    (it.type === 'series' ? Sources.seriesInfo(it) : Sources.movieInfo(it)).then(function (full) { if (detail !== me) return; me.it = full; me.loaded = true; if (!Player.isOpen()) paintDetail(full, true); })
      .catch(function (e) { if (detail === me) UI.toast('Infos indisponibles : ' + e.message); });
  }

  function paintDetail(it, loaded, refocusFirst) {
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
    var favB = btn(Store.isFav(it.key) ? UI.icon.check : UI.icon.plus, function () { var on = Store.toggleFav(it); if (detail) detail.stale = true; favB.innerHTML = on ? UI.icon.check : UI.icon.plus; UI.toast(on ? 'Ajouté à Ma liste' : 'Retiré de Ma liste'); });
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
    if (!loaded || refocusFirst || !Nav.current || !d.contains(Nav.current)) Nav.focus(first || favB);
  }
  function closeDetail() {
    $('detail').classList.add('hidden'); $('detail').innerHTML = '';
    var me = detail || {}; detail = null;
    Nav.current = me.from || null;
    if (me.stale) A.render(true);
    if (Nav.current && document.body.contains(Nav.current)) Nav.focus(Nav.current, { noScroll: true });
    else if (!(wantKey && ((A.tab === 'home' && A.pending) || main.querySelector('.grid .more')))) Nav.focus(main.querySelector('.group.active') || Nav.home(), { noScroll: true });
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
      var candidate = Object.assign({}, form), at = Nav.current;
      userLoad = true;
      loadSource(candidate, setStatus, true).then(function (lib) {
        userLoad = false;
        var saved = Store.setSource(candidate);
        var a = candidate.type === 'xtream' && Store.get('account', null);
        // Avec Xtream, seules les catégories sont chargées à ce stade : annoncer « 0 chaînes » ferait croire à une panne.
        var n = lib.lazy ? [lib.liveGroups.length, lib.movieGroups.length, lib.seriesGroups.length] : null;
        setStatus((n ? 'Connecté : ' + n[0] + ' catégories de chaînes, ' + n[1] + ' de films, ' + n[2] + ' de séries.' : 'OK : ' + lib.live.length + ' chaînes, ' + lib.movies.length + ' films, ' + lib.series.length + ' séries.') + (a ? ' ' + Sources.accountText(a) + '.' : ''), 'ok');
        UI.toast(saved ? 'Source chargée' : 'Source chargée, mais mémoire pleine : elle ne sera pas gardée'); preload();
        // On passe à Direct tout seul, sauf si la personne a déjà bougé dans les réglages.
        setTimeout(function () { if (A.tab === 'settings' && Nav.current === at && !/^(INPUT|SELECT)$/.test((document.activeElement || {}).tagName || '') && Sources.cacheKey(Store.source()) === Sources.cacheKey(candidate)) A.go(n && !n[0] || !n && !lib.live.length ? 'home' : 'live', true); }, 2500);
      }, function (e) { if (e.stale) return; userLoad = false; setStatus(e.message, 'err'); });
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
    if (!window.ZIOTV_SHELL) toggle('Proxy local', 'proxy', ['auto', 'off'], ['Auto', 'Désactivé'], function () { Sources.detectProxy().then(function (ok) { UI.toast(ok ? 'Proxy actif' : 'Proxy inactif'); }); });
    toggle('Au démarrage', 'autoplay', [false, true], ['Accueil', 'Dernière chaîne regardée']);
    toggle('Affichage', 'fx', ['auto', 'lite', 'full'], ['Auto (' + (A.isTV ? 'léger sur TV' : 'complet') + ')', 'Léger (plus fluide)', 'Complet (effets de verre)'], A.applyFx);
    if (!fire) toggle('Moteur vidéo', 'engine', ['auto', 'native'], ['Auto (hls.js / mpegts)', 'Lecteur natif de la TV']);
    if (!fire) p2.appendChild(UI.el('p', 'note', (window.ZIOTV_SHELL ? '' : 'Proxy : ' + (Sources.useProxy ? 'actif (serveur Zio TV détecté)' : 'inactif — sur l’ordi, lance « node server.js » puis ouvre http://localhost:8080.')) +
      ' Pendant la lecture : touche D ou bouton jaune pour l’écran de debug.'));
    s.appendChild(p2);

    var pc = UI.el('div', 'settings-panel'); pc.innerHTML = '<h3>Catégories</h3>';
    var tl = UI.el('button', 'toggle-line focusable');
    var paintAdult = function () { tl.innerHTML = '<span>Catégories adultes</span><em>' + (Store.prefs().adult === 'show' ? 'Affichées' : 'Masquées') + '</em>'; };
    tl.onclick = function () { Store.setPref('adult', Store.prefs().adult === 'show' ? 'hide' : 'show'); paintAdult(); };
    paintAdult(); pc.appendChild(tl);
    var hid = Store.prefs().hidden || {}, names = { live: 'Direct', movies: 'Films', series: 'Séries' }, any = false;
    ['live', 'movies', 'series'].forEach(function (k) {
      (hid[k] || []).forEach(function (n) {
        any = true;
        var b = UI.el('button', 'toggle-line focusable', '<span>' + esc(names[k] + ' · ' + n) + '</span><em>Réafficher</em>');
        b.onclick = function () { toggleHidden(k, n); UI.toast('Catégorie réaffichée'); var nx = b.nextElementSibling || b.previousElementSibling; b.remove(); if (nx && nx.classList.contains('focusable')) Nav.focus(nx); };
        pc.appendChild(b);
      });
    });
    pc.appendChild(UI.el('p', 'note', any ? 'OK sur une catégorie pour la réafficher.' : 'Pour masquer une catégorie : dans Direct, Films ou Séries, ' + FAV + ' sur son nom dans la colonne de gauche.'));
    s.appendChild(pc);

    if (Sources.xt && Sources.xt.info) {
      var i = Sources.xt.info, p3 = UI.el('div', 'settings-panel');
      p3.innerHTML = '<h3>Abonnement</h3><p class="note">Statut : ' + esc(i.status) + ' · Expire le ' + (i.exp_date ? new Date(i.exp_date * 1000).toLocaleDateString('fr-FR') : '—') +
        ' · Connexions : ' + esc(i.active_cons) + ' / ' + esc(i.max_connections) + '</p>';
      s.appendChild(p3);
    }
    var p4 = UI.el('div', 'settings-panel'); p4.innerHTML = '<h3>Données</h3>';
    p4.appendChild(UI.el('p', 'note', 'Zio TV ' + VERSION + (window.ZIOTV_ORIGIN ? ' · version ' + window.ZIOTV_ORIGIN : '') + (window.ZIOTV_OFFLINE_REASON ? ' (' + esc(window.ZIOTV_OFFLINE_REASON) + ')' : '')));
    var ul = fire && FireTV.updateLine && FireTV.updateLine(); if (ul) p4.appendChild(ul);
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
