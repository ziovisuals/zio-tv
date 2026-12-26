// Sources : playlist M3U (URL ou fichier), compte Xtream Codes, ou démo.
// Tout est ramené au même modèle : { key, type: live|movie|series|episode, name, logo|poster, group, urls[] }.
var Sources = (function () {
  var S = { useProxy: false, lib: emptyLib(), xt: null };

  function emptyLib() { return { live: [], movies: [], series: [], liveGroups: [], movieGroups: [], seriesGroups: [] }; }

  // ---------- Réseau ----------
  S.detectProxy = function () {
    var pref = Store.prefs().proxy;
    if (pref === 'off') { S.useProxy = false; return Promise.resolve(false); }
    return fetch('/proxy/health', { cache: 'no-store' }).then(function (r) { S.useProxy = r.ok; return r.ok; })
      .catch(function () { S.useProxy = false; return false; });
  };
  S.wrap = function (url, hd) {
    if (!S.useProxy || !/^https?:/i.test(url)) return url;
    try { if (new URL(url).origin === location.origin) return url; } catch (e) { return url; }
    hd = hd || {};
    return '/proxy?url=' + encodeURIComponent(url) + (hd.ua ? '&ua=' + encodeURIComponent(hd.ua) : '') + (hd.ref ? '&ref=' + encodeURIComponent(hd.ref) : '');
  };
  function getText(url, timeoutMs) {
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = ctl && setTimeout(function () { ctl.abort(); }, timeoutMs || 45000);
    // `retry` : panne passagère du serveur ou du réseau, ça vaut le coup de réessayer plus tard.
    var soft = function (m) { var e = new Error(m); e.retry = true; return e; };
    var stop = function () { clearTimeout(timer); };
    return fetch(S.wrap(url), ctl ? { signal: ctl.signal } : {}).then(function (r) {
      if (!r.ok) { stop(); throw r.status >= 500 ? soft('Le serveur de ton abonnement est en panne (erreur ' + r.status + ').') : new Error('Le serveur a refusé la demande (erreur ' + r.status + ').'); }
      // Le délai couvre aussi le contenu : un serveur qui s'arrête en route ne bloque plus l'app.
      return r.text().then(function (t) { stop(); return t; }, function () { stop(); throw soft('Le serveur s’est arrêté en cours de route.'); });
    }, function (e) {
      clearTimeout(timer);
      if (S.useProxy || window.tizen || window.ZIOTV_SHELL) throw soft(navigator.onLine === false ? 'Pas de connexion internet.' : 'Le serveur de ton abonnement ne répond pas. Vérifie l’adresse et la connexion.');
      // Navigateur (site en ligne ou fichier local) : le serveur IPTV refuse les pages web.
      if (/^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname))
        throw new Error('Le navigateur bloque ton serveur IPTV (il n’autorise pas les sites web' + (location.protocol === 'https:' && /^http:/i.test(url) ? ', et il est en http' : '') + '). C’est normal : ça marche dans l’app installée sur la TV. Sur l’ordi, lance « node server.js » et ouvre http://localhost:8080.');
      throw new Error('Requête bloquée par le navigateur (CORS). Lance l’app avec « node server.js ».');
    });
  }
  S.getText = getText;
  function getJSON(url, ms) { return getText(url, ms).then(function (t) { try { return JSON.parse(t); } catch (e) { e = new Error('Le serveur de ton abonnement envoie une réponse illisible (sans doute une maintenance).'); e.retry = true; throw e; } }); }

  // ---------- M3U ----------
  function parseAttrs(s) {
    var o = {}, re = /([\w-]+)="([^"]*)"/g, m;
    while ((m = re.exec(s))) o[m[1].toLowerCase()] = m[2];
    return o;
  }
  function extinfName(line) {
    var q = false;
    for (var i = 0; i < line.length; i++) {
      if (line[i] === '"') q = !q;
      else if (line[i] === ',' && !q) return line.slice(i + 1).trim();
    }
    return '';
  }
  S.parseM3U = function (text) {
    var lib = emptyLib(), lines = text.split(/\r?\n/), cur = null, seriesMap = {}, epSeen = {};
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (!l) continue;
      if (l.indexOf('#EXTINF') === 0) { cur = parseAttrs(l); cur._name = extinfName(l); continue; }
      if (l.indexOf('#EXTGRP:') === 0 && cur) { cur['group-title'] = cur['group-title'] || l.slice(8).trim(); continue; }
      if (l.indexOf('#EXTVLCOPT:') === 0 && cur) {
        var opt = l.slice(11), eq = opt.indexOf('=');
        if (eq > 0) cur[opt.slice(0, eq).trim().toLowerCase()] = opt.slice(eq + 1).trim();
        continue;
      }
      if (l[0] === '#') continue;
      if (!cur) cur = { _name: l.split('/').pop() };
      var name = cur._name || cur['tvg-name'] || 'Sans nom', group = cur['group-title'] || 'Autres', logo = cur['tvg-logo'] || '';
      var path = l.split('?')[0], kind = (cur['tvg-type'] || cur['type'] || '').toLowerCase();
      var hd = (cur['http-user-agent'] || cur['http-referrer'] || cur['http-referer']) ? { ua: cur['http-user-agent'] || '', ref: cur['http-referrer'] || cur['http-referer'] || '' } : null;
      if (kind === 'series' || (!kind && /\/series\//i.test(path))) {
        var base = name.replace(/\s*[-|]?\s*S\d{1,2}\s*E\d{1,3}.*$/i, '').trim() || name;
        var sm = name.match(/S(\d{1,2})\s*E(\d{1,3})/i);
        var s = seriesMap[base];
        if (!s) { s = seriesMap[base] = { key: 's:m3u:' + base, type: 'series', name: base, poster: logo, group: group, episodesLocal: {} }; lib.series.push(s); }
        var season = sm ? String(+sm[1]) : '1';
        // Clé tirée du titre, pas de la position : la reprise survit à une mise à jour de la playlist.
        var ek = 'e:m3u:' + base + ':' + (sm ? 'S' + +sm[1] + 'E' + +sm[2] : name); if (epSeen[ek]) ek += ':' + (++epSeen[ek]); else epSeen[ek] = 1;
        (s.episodesLocal[season] = s.episodesLocal[season] || []).push({
          key: ek, type: 'episode', name: name, seriesName: base, seriesKey: 's:m3u:' + base, season: season, poster: logo, urls: [l], headers: hd, num: sm ? +sm[2] : s.episodesLocal[season].length + 1
        });
      } else if (kind === 'movie' || kind === 'vod' || (!kind && (/\/movie\//i.test(path) || /\.(mp4|mkv|avi|mov)$/i.test(path)))) {
        lib.movies.push({ key: 'm:m3u:' + name, type: 'movie', name: name, poster: logo, group: group, urls: [l], headers: hd,
          year: (name.match(/\((19|20)\d\d\)/) || [''])[0].replace(/[()]/g, '') });
      } else {
        lib.live.push({ key: 'l:m3u:' + (cur['tvg-id'] || '') + ':' + name, type: 'live', name: name, logo: logo, group: group, epgId: cur['tvg-id'] || '', urls: altUrls(l), headers: hd });
      }
      cur = null;
    }
    return finish(lib);
  };

  // Lien d'un compte Xtream dans une M3U : on garde l'autre format (.m3u8 / .ts) en secours.
  function altUrls(u) {
    var m = u.match(/^(.*\/live\/[^/]+\/[^/]+\/\d+)(\.ts|\.m3u8)?(\?.*)?$/i) || u.match(/^(https?:\/\/[^/]+\/[^/]+\/[^/]+\/\d+)(\.ts|\.m3u8)?(\?.*)?$/i);
    if (!m || /\.m3u8/i.test(m[2] || '') && !/\/live\//i.test(u)) return [u];
    var q = m[3] || '', ext = (m[2] || '').toLowerCase();
    if (ext === '.m3u8') return [u, m[1] + '.ts' + q];
    if (ext === '.ts') return [u, m[1] + '.m3u8' + q];
    return [u, m[1] + '.m3u8' + q, m[1] + '.ts' + q];
  }
  S.altUrls = altUrls;

  function groupsOf(list) {
    var m = {}, order = [];
    list.forEach(function (it) { if (!(it.group in m)) { m[it.group] = 0; order.push(it.group); } m[it.group]++; });
    return order.map(function (g) { return { name: g, count: m[g] }; });
  }
  function finish(lib) {
    lib.liveGroups = groupsOf(lib.live); lib.movieGroups = groupsOf(lib.movies); lib.seriesGroups = groupsOf(lib.series);
    lib.langs = { live: langsOf(lib.liveGroups), movies: langsOf(lib.movieGroups), series: langsOf(lib.seriesGroups) };
    return lib;
  }

  // ---------- Langues ----------
  // Les fournisseurs préfixent leurs catégories : « FR| SPORTS », « UK| NEWS », « ASIA | INDIA »…
  var LANG = {
    FR: 'France', BE: 'Belgique', CH: 'Suisse', CA: 'Canada', US: 'États-Unis', UK: 'Royaume-Uni', GB: 'Royaume-Uni', IR: 'Irlande / Iran',
    ES: 'Espagne', PT: 'Portugal', BR: 'Brésil', IT: 'Italie', DE: 'Allemagne', AT: 'Autriche', NL: 'Pays-Bas', EU: 'Europe',
    AR: 'Arabe', TR: 'Turquie', KU: 'Kurde', AFG: 'Afghanistan', AZ: 'Azerbaïdjan', PL: 'Pologne', GR: 'Grèce', CY: 'Chypre',
    RU: 'Russie', UKR: 'Ukraine', BY: 'Biélorussie', RO: 'Roumanie', BG: 'Bulgarie', HU: 'Hongrie', CZ: 'Tchéquie', AL: 'Albanie',
    KO: 'Kosovo', RS: 'Serbie', HR: 'Croatie', BH: 'Bosnie', MK: 'Macédoine', SL: 'Slovénie', CG: 'Monténégro', EXYU: 'Ex-Yougoslavie',
    LT: 'Lituanie', LA: 'Lettonie', EST: 'Estonie', GE: 'Géorgie', AM: 'Arménie', MT: 'Malte', KA: 'Kazakhstan', UZ: 'Ouzbékistan', TJ: 'Tadjikistan',
    SE: 'Suède', DK: 'Danemark', NO: 'Norvège', FI: 'Finlande', IS: 'Islande / Israël', ASIA: 'Asie (Inde, Pakistan…)', BAN: 'Bangladesh', NP: 'Népal',
    LAT: 'Amérique latine', CRB: 'Caraïbes', AFR: 'Afrique', AU: 'Australie', NZ: 'Nouvelle-Zélande', NA: 'Amérique du Nord',
    SG: 'Singapour', HK: 'Hong Kong', SK: 'Corée du Sud', ID: 'Indonésie', TH: 'Thaïlande', TAI: 'Taïwan', VT: 'Vietnam', MY: 'Malaisie',
    JP: 'Japon', PH: 'Philippines', SU: 'Suriname', CN: 'Chine', IN: 'Inde', PK: 'Pakistan', MA: 'Maroc', DZ: 'Algérie', TN: 'Tunisie'
  };
  var WORDS = { SWEDEN: 'SE', DENMARK: 'DK', NORWAY: 'NO', FINLAND: 'FI', ICELAND: 'IS', FRANCE: 'FR', ITALY: 'IT', SPAIN: 'ES', GERMANY: 'DE', ARABIC: 'AR' };
  var langMemo = {};
  S.langOf = function (group) {
    if (group in langMemo) return langMemo[group];
    return (langMemo[group] = langOfRaw(group));
  };
  function langOfRaw(group) {
    var g = String(group || ''), m = g.match(/^\s*([A-Za-z0-9+]{2,6})\s*\|/);
    var code = m ? m[1].toUpperCase() : (WORDS[(g.match(/^\s*([A-Za-z]+)/) || [])[1] ? g.match(/^\s*([A-Za-z]+)/)[1].toUpperCase() : ''] || '');
    if (!code) { var w = g.match(/\b(FR|UK|US|DE|IT|ES|AR|TR|PT|NL|PL)\b/); code = w ? w[1] : '*'; }
    return code;
  };
  S.langLabel = function (code) { return code === '*' ? 'International / autres' : (LANG[code] || code); };
  // Nom de catégorie sans son préfixe de langue (« FR| SPORTS HD » -> « SPORTS HD »).
  S.shortGroup = function (g) { return String(g || '').replace(/^\s*\|?\s*[A-Za-z0-9+]{2,6}\s*\|\s*/, '') || g; };
  function langsOf(groups) {
    var m = {};
    groups.forEach(function (g) { var c = S.langOf(g.name); m[c] = (m[c] || 0) + (g.count == null ? 1 : g.count); });
    return Object.keys(m).map(function (c) { return { code: c, label: S.langLabel(c), count: m[c] }; })
      .sort(function (a, b) { return a.code === '*' ? 1 : b.code === '*' ? -1 : b.count - a.count; });
  }

  // ---------- Xtream Codes ----------
  function xtBase(server) {
    var s = server.trim().replace(/\/+$/, '').replace(/\/player_api\.php.*$/, '');
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    return s;
  }
  function xtApi(action, extra, ms, acc) {
    var x = acc || S.xt, u = x.base + '/player_api.php?username=' + encodeURIComponent(x.user) + '&password=' + encodeURIComponent(x.pass);
    if (action) u += '&action=' + action;
    if (extra) Object.keys(extra).forEach(function (k) { u += '&' + k + '=' + encodeURIComponent(extra[k]); });
    return getJSON(u, ms);
  }
  // Infos d'abonnement renvoyées par le serveur Xtream (date d'expiration, connexions…).
  S.account = function (u) {
    if (!u) return null;
    var exp = +u.exp_date > 0 ? +u.exp_date * 1000 : null;
    return { status: String(u.status || ''), exp: exp, max: +u.max_connections || 0, active: +u.active_cons || 0,
      trial: String(u.is_trial) === '1', created: +u.created_at > 0 ? +u.created_at * 1000 : null, at: Date.now() };
  };
  // Phrase courte : « Expire le 12 mars 2027 · dans 97 jours »
  S.accountText = function (a) {
    if (!a) return '';
    var parts = [];
    if (a.exp) {
      var days = Math.ceil((a.exp - Date.now()) / 86400000);
      var d = new Date(a.exp).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
      parts.push(days < 0 ? 'Expiré depuis le ' + d : 'Expire le ' + d + ' · ' + (days === 0 ? 'aujourd’hui' : days === 1 ? 'demain' : 'dans ' + days + ' jours'));
    } else parts.push('Sans date d’expiration');
    if (a.max) parts.push(a.max + ' connexion' + (a.max > 1 ? 's' : '') + ' max' + (a.active ? ' (' + a.active + ' en cours)' : ''));
    if (a.trial) parts.push('essai');
    if (a.status && !/^active$/i.test(a.status)) parts.push('statut : ' + a.status);
    return parts.join(' · ');
  };
  // « 01:58:00 » ou « 118 » -> « 1 h 58 »
  S.dur = function (d) {
    if (!d) return '';
    var m = /^(\d+):(\d{2})(?::\d{2})?$/.exec(String(d)), min = m ? +m[1] * 60 + +m[2] : /^\d+$/.test(String(d)) ? +d : null;
    if (min == null) return String(d);
    if (!min) return '';
    return min >= 60 ? Math.floor(min / 60) + ' h ' + ('0' + min % 60).slice(-2) : min + ' min';
  };
  // « FR - Englouti (2026) (DE) » -> « Englouti » (l'année et la langue restent dans le nom d'origine pour la recherche).
  // « FR - », « 4K-FR - », « [FR] », « FR| », « EN: » ; surtout pas « Spider-Man », « Avatar: … » ni « 1917 ».
  var PREFIX = /^\s*(\[[^\]]{1,8}\]\s*[-|:]?|[A-Za-z0-9+]{2,6}\s*\||(?=[A-Z0-9+-]*[A-Z])[A-Z0-9+]{2,6}(-[A-Z0-9+]{2,6})?\s+-\s|[A-Z]{2}-|[A-Z0-9]{2,3}\s*:\s)\s*/;
  // Ce qui distingue deux versions d'un même titre : langue et qualité écrites dans le nom, puis la catégorie.
  S.version = function (it) {
    var n = String(it.name || ''), p = PREFIX.exec(n), tags = p ? [p[1].replace(/[\[\]|:]/g, '').replace(/\s*-\s*$/, '').trim()] : [];
    (n.match(/[(\[][A-Za-z0-9+ -]{2,12}[)\]]/g) || []).forEach(function (t) { t = t.slice(1, -1).trim(); if (!/^(19|20)\d{2}$/.test(t) && tags.indexOf(t) < 0) tags.push(t); });
    // « FR » puis « FR| SÉRIES » : la catégorie le dit déjà.
    if (it.group) { tags = tags.filter(function (t) { return it.group.toUpperCase().indexOf(t.toUpperCase()) !== 0; }); tags.push(it.group); }
    return tags.filter(Boolean).join(' · ');
  };
  S.title = function (name) {
    var t = String(name || '').replace(PREFIX, '');
    t = t.replace(/(\s*\((19|20)\d{2}\))?(\s*\([A-Z]{2,4}\))*\s*$/, '');
    return t.trim() || String(name || '');
  };
  S.yearOf = function (name) { var m = /\(((?:19|20)\d{2})\)/.exec(name || ''); return m ? m[1] : ''; };
  // Fausses chaînes qui servent de titres de section (« ##### FRANCE 4K ##### »).
  S.isHeader = function (it) { return /^\s*[#=*~\-_.]{3,}/.test(it.name || '') || /[#=*~]{3,}\s*$/.test(it.name || ''); };
  S.daysLeft = function (a) { return a && a.exp ? Math.ceil((a.exp - Date.now()) / 86400000) : null; };
  function xtUrl(kind, id, ext) { var x = S.xt; return x.base + '/' + kind + '/' + encodeURIComponent(x.user) + '/' + encodeURIComponent(x.pass) + '/' + id + '.' + ext; }
  function catMap(arr) { var m = {}; (arr || []).forEach(function (c) { m[c.category_id] = c.category_name; }); return m; }
  function asArr(v) { return Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []); }

  // Fiches Xtream -> éléments de l'app.
  var MAP = {
    live: function (c, g) { return { key: 'l:' + c.stream_id, type: 'live', name: c.name, logo: c.stream_icon || '', group: g,
      xid: c.stream_id, epgId: c.epg_channel_id || '', archive: +c.tv_archive ? (+c.tv_archive_duration || 1) : 0,
      urls: [xtUrl('live', c.stream_id, 'm3u8'), xtUrl('live', c.stream_id, 'ts')] }; },
    movies: function (m, g) { return { key: 'm:' + m.stream_id, type: 'movie', name: m.name, poster: m.stream_icon || '', group: g,
      xid: m.stream_id, ext: m.container_extension || 'mp4', rating: m.rating, added: +m.added || 0,
      urls: [xtUrl('movie', m.stream_id, m.container_extension || 'mp4')] }; },
    series: function (x, g) { return { key: 's:' + x.series_id, type: 'series', name: x.name, poster: x.cover || '', group: g,
      xid: x.series_id, plot: x.plot, rating: x.rating, year: (x.releaseDate || '').slice(0, 4),
      backdrop: asArr(x.backdrop_path)[0] || '', added: +x.last_modified || 0 }; }
  };
  var ACT = { live: 'get_live_streams', movies: 'get_vod_streams', series: 'get_series' };
  var CATS = { live: 'get_live_categories', movies: 'get_vod_categories', series: 'get_series_categories' };
  var GKEY = { live: 'liveGroups', movies: 'movieGroups', series: 'seriesGroups' };

  // Xtream : au démarrage, seulement les catégories (léger). Le contenu d'une catégorie est
  // demandé au serveur quand on l'ouvre, puis gardé 1 h : le catalogue reste à jour sans tout charger.
  function loadXtream(src, progress) {
    var x = { base: xtBase(src.server), user: src.user, pass: src.pass };
    progress('Connexion au serveur…');
    return xtApi('', null, 20000, x).then(function (info) {
      if (!info || !info.user_info || String(info.user_info.auth) !== '1') throw new Error('Identifiants refusés par le serveur');
      x.info = info.user_info;
      progress('Chargement des catégories…');
      return Promise.all([xtApi(CATS.live, null, 0, x), xtApi(CATS.movies, null, 0, x).catch(function () { return []; }), xtApi(CATS.series, null, 0, x).catch(function () { return []; })]);
    }).then(function (r) {
      var lib = emptyLib(); lib.lazy = true;
      ['live', 'movies', 'series'].forEach(function (k, i) {
        lib[GKEY[k]] = asArr(r[i]).map(function (c) { return { name: c.category_name || 'Autres', id: String(c.category_id), count: null }; });
      });
      if (!lib.liveGroups.length && !lib.movieGroups.length && !lib.seriesGroups.length) throw new Error('Aucune catégorie sur ce compte');
      lib.langs = { live: langsOf(lib.liveGroups), movies: langsOf(lib.movieGroups), series: langsOf(lib.seriesGroups) };
      return { lib: lib, xt: x };
    });
  }

  // Contenu d'une catégorie (mémoire -> cache de l'appareil -> serveur).
  var catMem = {}, TTL = 3600000;
  S.group = function (kind, name) {
    var L = S.lib;
    if (!L.lazy) return Promise.resolve(L[kind].filter(function (x) { return x.group === name; }));
    var g = L[GKEY[kind]].find(function (x) { return x.name === name; });
    if (!g) return Promise.resolve([]);
    // La mémoire est propre à chaque compte : deux abonnements ont souvent les mêmes numéros de catégories.
    var me = S.xt, id = kind + ':' + g.id, ck = 'cat:' + JSON.stringify([me.base, me.user]) + ':' + id, mk = account() + id, m = catMem[mk];
    var keep = function (items) { if (S.lib === L) { g.count = items.length; merge(kind, items); } return items; };
    if (m && Date.now() - m.t < TTL) return m.p.then(keep);
    var fetchIt = function () {
      return xtApi(ACT[kind], { category_id: g.id }, 0, me).then(function (arr) {
        var items = asArr(arr).map(function (x) { return MAP[kind](x, g.name); }).filter(function (x) { return !S.isHeader(x); });
        Store.cacheSet(ck, items); return items;
      });
    };
    var p = Store.cacheGet(ck).then(function (c) {
      if (c && c.lib && Date.now() - c.t < TTL) return c.lib.filter(function (x) { return !S.isHeader(x); });
      if (!c || !c.lib) return fetchIt();
      // Contenu gardé mais ancien : on laisse 2,5 s au serveur, puis on l'affiche. La réponse, si elle vient, servira la fois suivante.
      var old = c.lib.filter(function (x) { return !S.isHeader(x); });
      return new Promise(function (res) {
        var t = setTimeout(function () { res(old); }, 2500);
        fetchIt().then(function (items) { clearTimeout(t); if (catMem[mk]) catMem[mk] = { t: Date.now(), p: Promise.resolve(items) }; res(items); }, function () { clearTimeout(t); res(old); });
      });
    });
    catMem[mk] = { t: Date.now(), p: p };
    p.catch(function () { delete catMem[mk]; });
    return p.then(keep);
  };
  function account() { return S.xt ? S.xt.base + '|' + S.xt.user + '|' + S.xt.pass + '|' : ''; }
  // Favori, historique ou liste gardée : le lien porte les identifiants du jour où il a été enregistré. On remet ceux d'aujourd'hui.
  S.current = function (it) {
    var x = S.xt; if (!x || !it || !it.urls || it.type === 'replay') return it;
    var re = /^(https?:\/\/[^\/]+(?:\/.*)?)\/(live|movie|series)\/[^\/]+\/[^\/]+\/([^\/]+)$/i, first = re.exec(it.urls[0] || '');
    if (!first) return it;
    if (first[1] === x.base) return Object.assign({}, it, { urls: it.urls.map(function (u) { var m = re.exec(u); return m ? x.base + '/' + m[2] + '/' + encodeURIComponent(x.user) + '/' + encodeURIComponent(x.pass) + '/' + m[3] : u; }) });
    // Autre serveur : seulement si le même titre, avec le même numéro, existe dans l'abonnement actuel.
    var l = S.lib[it.type === 'live' ? 'live' : it.type === 'movie' ? 'movies' : ''] || [];
    return l.find(function (c) { return c.key === it.key && c.name === it.name; }) || it;
  };
  // Ce qui a déjà été ouvert reste disponible (reprise, favoris, chaîne précédente…).
  var seen = { live: {}, movies: {}, series: {} };
  function merge(kind, items) {
    var L = S.lib, s = seen[kind];
    if (s.__lib !== L) { s = seen[kind] = { __lib: L }; L[kind].forEach(function (x) { s[x.key] = 1; }); }
    items.forEach(function (x) { if (!s[x.key]) { s[x.key] = 1; L[kind].push(x); } });
  }

  // Catalogue complet d'un type, pour la recherche (chargé une fois, gardé 1 h).
  var fullMem = {};
  S.full = function (kind) {
    var L = S.lib;
    if (!L.lazy) return Promise.resolve(L[kind]);
    var f = fullMem[kind];
    if (f && f.lib === L && Date.now() - f.t < TTL) return f.p;
    var gm = {}; L[GKEY[kind]].forEach(function (g) { gm[g.id] = g.name; });
    var p = xtApi(ACT[kind]).then(function (arr) { return asArr(arr).map(function (x) { return MAP[kind](x, gm[x.category_id] || 'Autres'); }).filter(function (x) { return !S.isHeader(x); }); });
    fullMem[kind] = { t: Date.now(), lib: L, p: p };
    p.catch(function () { delete fullMem[kind]; });
    return p;
  };
  // Recherche : complète le catalogue en arrière-plan. La liste entière de chaque type est demandée d'un coup ; si elle est refusée
  // ou n'est pas là au bout de 4 s (gros abonnement, Fire Stick), on parcourt aussi les catégories une par une.
  //   o.groups(type) : noms des catégories à parcourir, dans l'ordre ; o.alive() : faux = arrêter, 'pause' = attendre ; o.step() : il y a du nouveau
  var KINDS = ['live', 'movies', 'series'], sweepTk = null, walk = {}, fullFail = {};
  function hasFull(k) { var f = fullMem[k]; return !!f && f.lib === S.lib && !!f.list && Date.now() - f.t < TTL; }
  function walked(k) { var w = walk[k]; return !!w && w.lib === S.lib && w.end && Date.now() - w.end < TTL; }
  function failed(k) { var f = fullFail[k]; return !!f && f.lib === S.lib && Date.now() - f.t < 600000; }
  // Certains serveurs coupent la liste entière, ou la renvoient vide. Catégories absentes de cette liste : à demander une par une.
  function holes(k, names) {
    var has = {}, miss; fullMem[k].list.forEach(function (x) { has[x.group] = 1; });
    miss = names.filter(function (n) { return !has[n]; });
    return miss.length > Math.max(3, names.length / 10) ? names : miss;       // beaucoup d'absentes : liste coupée, on vérifie tout
  }
  // Liste où chercher : la liste entière, plus ce que les catégories ont donné en plus.
  var pools = {};
  function pool(k) {
    var L = S.lib, own = L[k]; if (!L.lazy || !hasFull(k)) return own;
    var full = fullMem[k].list, p = pools[k];
    if (!p || p.full !== full) { p = pools[k] = { full: full, list: full.slice(), seen: {}, at: 0 }; full.forEach(function (x) { p.seen[x.key] = 1; }); }
    for (; p.at < own.length; p.at++) if (!p.seen[own[p.at].key]) { p.seen[own[p.at].key] = 1; p.list.push(own[p.at]); }
    return p.list;
  }
  S.searchReady = function () { return !S.lib.lazy || KINDS.every(walked); };
  // Des catégories n'ont pas répondu : la recherche est incomplète.
  S.searchHoles = function () { return !!S.lib.lazy && KINDS.some(function (k) { return walked(k) && walk[k].bad; }); };
  S.searchProgress = function () {
    var n = 0, all = 0;
    KINDS.forEach(function (k) { var w = walk[k]; if (w && w.lib === S.lib && !w.end) { n += w.n; all += w.all; } });
    return all ? n + ' / ' + all + ' catégories' : '';
  };
  // App en arrière-plan : on rend la mémoire de la recherche, sinon Android ferme l'app. `trims` : à refaire si on cherche de nouveau.
  S.trims = 0;
  S.trim = function () { fullMem = {}; pools = {}; plains = {}; walk = {}; sweepTk = null; S.trims++; };
  S.sweep = function (o) {
    var L = S.lib, tk = sweepTk = {};
    if (!L.lazy) return;
    var ok = function () { return tk === sweepTk && S.lib === L && o.alive(); };
    KINDS.forEach(function (k) {
      if (walked(k)) return;
      var started = false, start = function () { if (!started) { started = true; browse(o.groups(k)); } };
      if (failed(k)) return start();
      setTimeout(start, 4000);
      S.full(k).then(function (l) { if (fullMem[k] && fullMem[k].lib === L) fullMem[k].list = l; if (!ok()) return; o.step(); if (!started) { started = true; browse(holes(k, o.groups(k))); } }, function () { fullFail[k] = { lib: L, t: Date.now() }; start(); });
      function browse(names) {
        if (!ok()) return;
        var w = walk[k] = { lib: L, n: 0, all: names.length, bad: 0, end: 0 };
        (function next() {
          var a = ok(); if (!a || walk[k] !== w) return;
          if (a === 'pause') return setTimeout(next, 3000);
          // La liste entière est arrivée pendant le parcours : ne restent que les catégories qui y manquent.
          if (hasFull(k) && !w.cut) { w.cut = true; var h = holes(k, names); if (h !== names) { names = h.filter(function (n) { return names.indexOf(n) >= w.n; }); w.n = 0; w.all = names.length; } }
          if (w.n >= names.length) { w.end = Date.now(); return o.step(); }
          S.group(k, names[w.n]).catch(function () { w.bad++; }).then(function () { w.n++; if (ok()) o.step(); setTimeout(next, 30); });
        })();
      }
    });
  };

  // Détails d'un film (Xtream) : résumé, casting, fond.
  S.movieInfo = function (item) {
    if (!S.xt || !item.xid) return Promise.resolve(item);
    return xtApi('get_vod_info', { vod_id: item.xid }).then(function (r) {
      var i = (r && r.info) || {};
      return Object.assign({}, item, {
        plot: i.plot || i.description, cast: i.cast || i.actors, director: i.director, genre: i.genre,
        year: (i.releasedate || i.release_date || '').slice(0, 4), duration: S.dur(i.duration || i.episode_run_time), rating: i.rating || item.rating,
        backdrop: asArr(i.backdrop_path)[0] || item.backdrop || '', poster: item.poster || i.movie_image || i.cover_big
      });
    }).catch(function () { return item; });
  };

  // Saisons et épisodes d'une série.
  S.seriesInfo = function (item) {
    if (item.episodesLocal) return Promise.resolve(Object.assign({}, item, { seasons: item.episodesLocal }));
    if (!S.xt) return Promise.resolve(Object.assign({}, item, { seasons: {} }));
    return xtApi('get_series_info', { series_id: item.xid }).then(function (r) {
      var info = (r && r.info) || {}, seasons = {};
      Object.keys(r.episodes || {}).forEach(function (sn) {
        seasons[sn] = asArr(r.episodes[sn]).map(function (e) {
          var ei = e.info || {};
          return { key: 'e:' + e.id, type: 'episode', name: e.title, seriesName: item.name, seriesKey: item.key, seriesXid: item.xid, season: sn, num: +e.episode_num,
            poster: ei.movie_image || item.poster, plot: ei.plot, duration: ei.duration, ext: e.container_extension,
            urls: [xtUrl('series', e.id, e.container_extension || 'mp4')] };
        });
      });
      return Object.assign({}, item, { seasons: seasons, plot: info.plot || item.plot, cast: info.cast, genre: info.genre,
        backdrop: asArr(info.backdrop_path)[0] || item.backdrop, year: (info.releaseDate || '').slice(0, 4) || item.year });
    });
  };

  // Programme en cours / suivant (Xtream uniquement).
  function b64(s) { try { return decodeURIComponent(escape(atob(s || ''))); } catch (e) { return s || ''; } }
  S.nowNext = function (item) {
    if (!S.xt || !item.xid || item.type !== 'live') return Promise.resolve([]);
    return xtApi('get_short_epg', { stream_id: item.xid, limit: 2 }).then(function (r) {
      return asArr(r && r.epg_listings).map(function (e) {
        return { title: b64(e.title), desc: b64(e.description), start: +e.start_timestamp * 1000, end: +e.stop_timestamp * 1000 };
      });
    }).catch(function () { return []; });
  };

  // Programme de la journée d'une chaîne (Xtream), avec ce qui est disponible en replay. Gardé 15 min.
  var epgMem = {};
  S.epgDay = function (item) {
    if (!S.xt || !item.xid || item.type !== 'live') return Promise.resolve([]);
    var ek = account() + item.xid, m = epgMem[ek];
    if (m && Date.now() - m.t < 900000) return m.p;
    var p = xtApi('get_simple_data_table', { stream_id: item.xid }).then(function (r) {
      return asArr(r && r.epg_listings).map(function (e) {
        return { title: b64(e.title), desc: b64(e.description), start: +e.start_timestamp * 1000, end: +e.stop_timestamp * 1000,
          at: String(e.start || ''), archive: String(e.has_archive) === '1' };
      }).filter(function (e) { return e.end > e.start; }).sort(function (a, b) { return a.start - b.start; });
    }).catch(function () { return []; });
    epgMem[ek] = { t: Date.now(), p: p };
    return p;
  };
  // Replay d'une émission passée : lien « timeshift » du serveur (heure de début telle que le serveur l'écrit).
  S.replay = function (ch, prog) {
    var x = S.xt, mins = Math.max(1, Math.ceil((prog.end - prog.start) / 60000));
    var at = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(prog.at);
    var pad = function (n) { return ('0' + n).slice(-2); }, d = new Date(prog.start);
    var stamp = at ? at[1] + ':' + at[2] + '-' + at[3] : d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ':' + pad(d.getHours()) + '-' + pad(d.getMinutes());
    var u = encodeURIComponent(x.user), pw = encodeURIComponent(x.pass);
    return { key: 'r:' + ch.xid + ':' + prog.start, type: 'replay', name: prog.title, channel: ch.name, logo: ch.logo, group: ch.group, plot: prog.desc,
      urls: [x.base + '/timeshift/' + u + '/' + pw + '/' + mins + '/' + stamp + '/' + ch.xid + '.ts',
        x.base + '/streaming/timeshift.php?username=' + u + '&password=' + pw + '&stream=' + ch.xid + '&start=' + stamp + '&duration=' + mins] };
  };

  // ---------- Démo (flux de test publics) ----------
  function demo() {
    var lib = emptyLib();
    lib.live = [
      { key: 'l:demo:1', type: 'live', name: 'Zio Direct', group: 'Démo', urls: ['https://demo.unified-streaming.com/k8s/live/stable/live.isml/.m3u8'] },
      { key: 'l:demo:2', type: 'live', name: 'Mire HLS', group: 'Démo', urls: ['https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8'] },
      { key: 'l:demo:3', type: 'live', name: 'Ciné Bunny', group: 'Cinéma', urls: ['https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'] },
      { key: 'l:demo:4', type: 'live', name: 'Ciné Steel', group: 'Cinéma', urls: ['https://test-streams.mux.dev/tos_ismc/main.m3u8'] },
      { key: 'l:demo:5', type: 'live', name: 'Chaîne en panne', group: 'Tests', urls: ['https://example.invalid/live.m3u8'] }
    ];
    lib.movies = [
      { key: 'm:demo:1', type: 'movie', name: 'Big Buck Bunny', group: 'Animation', year: '2008', plot: 'Un lapin géant et paisible se venge de trois rongeurs qui le harcèlent. Court métrage libre de la Blender Foundation.', urls: ['https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'] },
      { key: 'm:demo:2', type: 'movie', name: 'Tears of Steel', group: 'Science-fiction', year: '2012', plot: 'À Amsterdam, des scientifiques tentent de sauver le monde de robots destructeurs. Court métrage libre de la Blender Foundation.', urls: ['https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8'] },
      { key: 'm:demo:3', type: 'movie', name: 'Mire Apple fMP4', group: 'Tests', year: '2017', plot: 'Flux de test multi-débits, utile pour vérifier le changement de qualité.', urls: ['https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8'] }
    ];
    lib.series = [{ key: 's:demo:1', type: 'series', name: 'Open Movies', group: 'Animation', year: '2012',
      plot: 'Les courts métrages libres de la Blender Foundation, en série.',
      episodesLocal: { '1': [
        { key: 'e:demo:1', type: 'episode', name: 'Big Buck Bunny', seriesName: 'Open Movies', num: 1, urls: ['https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'] },
        { key: 'e:demo:2', type: 'episode', name: 'Tears of Steel', seriesName: 'Open Movies', num: 2, urls: ['https://test-streams.mux.dev/tos_ismc/main.m3u8'] }
      ] } }];
    return finish(lib);
  }

  // Lien Xtream complet -> serveur, utilisateur, mot de passe.
  // Accepte get.php?username=…&password=…, player_api.php?…, ou …/live/utilisateur/motdepasse/123.ts
  S.parseXtreamLink = function (link) {
    link = String(link || '').trim();
    var m = /^(https?:\/\/[^\/?#\s]+)(\/[^?#\s]*)?(\?[^#\s]*)?/i.exec(link); if (!m) return null;
    var q = {}; (m[3] || '').replace(/^\?/, '').split('&').forEach(function (kv) { var p = kv.split('='); if (p[0]) { try { q[decodeURIComponent(p[0])] = decodeURIComponent((p[1] || '').replace(/\+/g, ' ')); } catch (e) { q[p[0]] = p[1] || ''; } } });
    if (q.username && q.password) return { server: m[1], user: q.username, pass: q.password };
    var path = /^\/(?:live|movie|series)\/([^\/]+)\/([^\/]+)\//.exec(m[2] || '') || /^\/([^\/]+)\/([^\/]+)\/\d+(\.\w+)?$/.exec(m[2] || '');
    if (path) return { server: m[1], user: decodeURIComponent(path[1]), pass: decodeURIComponent(path[2]) };
    return null;
  };

  // ---------- Chargement ----------
  // La source en cours n'est remplacée qu'une fois la nouvelle chargée : un mauvais mot de passe ne casse rien.
  // `wanted` : dit si ce chargement est toujours d'actualité quand il se termine.
  S.load = function (src, progress, wanted) {
    progress = progress || function () {};
    var p;
    if (!src || src.type === 'demo') p = Promise.resolve(demo());
    else if (src.type === 'xtream') p = loadXtream(src, progress);
    else if (src.type === 'm3u') { progress('Téléchargement de la playlist…'); p = getText(src.url, 90000).then(function (t) { progress('Lecture de la playlist…'); return S.parseM3U(t); }); }
    else if (src.type === 'file') p = Promise.resolve(S.parseM3U(src.text || ''));
    else p = Promise.resolve(demo());
    return p.then(function (r) {
      var lib = r.lib || r, xt = r.xt || null;
      if (!lib.lazy && !lib.live.length && !lib.movies.length && !lib.series.length) throw new Error('Aucune chaîne trouvée dans cette source');
      if (wanted && !wanted()) { var e = new Error('Chargement remplacé par un autre'); e.stale = true; throw e; }
      S.lib = lib; S.xt = xt; if (xt) Store.set('account', S.account(xt.info));
      return lib;
    });
  };



  // Clé de cache d'une source (le contenu d'un fichier n'en fait pas partie, seulement son nom).
  S.cacheKey = function (src) {
    if (!src || src.type === 'demo') return null;
    return JSON.stringify([src.type, src.server || '', src.user || '', src.url || '', src.fileName || '', src.text ? src.text.length : src.len || 0]);
  };
  // Reprend une bibliothèque en cache ; pour Xtream, on remet le compte pour les fiches et le programme.
  S.restore = function (src, lib) {
    S.xt = src.type === 'xtream' ? { base: xtBase(src.server), user: src.user, pass: src.pass } : null;
    S.lib = lib.langs ? lib : finish(lib);
  };

  // Texte comparable : sans accents ni ponctuation, « + » lu « plus ». Gardé par liste, elles peuvent être énormes.
  function plain(s) { return ' ' + norm(s).replace(/\+/g, ' plus ').replace(/[^a-z0-9\u0100-\uffff]+/g, ' ').trim(); }
  var plains = {};
  function plainsOf(kind, list) {
    var c = plains[kind]; if (!c || c.list !== list) c = plains[kind] = { list: list, t: [] };
    for (var i = c.t.length; i < list.length; i++) c.t.push(plain(list[i].name));
    return c.t;
  }
  // Tous les mots tapés doivent être dans le titre, dans n'importe quel ordre : « bein 1 » trouve « BEIN SPORTS 1 ».
  // `keep(type, élément)` : écarte les catégories masquées.
  S.search = function (q, keep) {
    var p = plain(q), words = p.split(' ').filter(Boolean);
    if (norm(q).trim().length < 2 || !words.length) return { live: [], movies: [], series: [] };
    var has = function (n) { return words.every(function (w) { return n.indexOf(w.length < 3 ? ' ' + w : w) >= 0; }); };
    // Les titres qui commencent par la recherche d'abord (« FR - » et autres préfixes ignorés), puis ceux qui la contiennent telle quelle.
    function f(kind) {
      var list = pool(kind), t = plainsOf(kind, list), first = [], exact = [], other = [];
      for (var i = 0; i < list.length && first.length < 120; i++) {
        if (!has(t[i]) || (keep && !keep(kind, list[i]))) continue;
        (t[i].indexOf(p) === 0 || plain(S.title(list[i].name)).indexOf(p) === 0 || plain(S.shortGroup(list[i].name)).indexOf(p) === 0 ? first : t[i].indexOf(p) >= 0 ? exact : other).push(list[i]);
      }
      return first.concat(exact, other).slice(0, 120);
    }
    return { live: f('live'), movies: f('movies'), series: f('series') };
  };
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  S.norm = norm;

  return S;
})();
