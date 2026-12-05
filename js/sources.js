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
    return fetch(S.wrap(url), ctl ? { signal: ctl.signal } : {}).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }, function (e) {
      clearTimeout(timer);
      if (S.useProxy || window.tizen) throw new Error('Serveur injoignable (' + e.message + '). Vérifie l’adresse et la connexion.');
      // Navigateur (site en ligne ou fichier local) : le serveur IPTV refuse les pages web.
      if (/^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname))
        throw new Error('Le navigateur bloque ton serveur IPTV (il n’autorise pas les sites web' + (location.protocol === 'https:' && /^http:/i.test(url) ? ', et il est en http' : '') + '). C’est normal : ça marche dans l’app installée sur la TV. Sur l’ordi, lance « node server.js » et ouvre http://localhost:8080.');
      throw new Error('Requête bloquée par le navigateur (CORS). Lance l’app avec « node server.js ».');
    });
  }
  function getJSON(url) { return getText(url).then(function (t) { try { return JSON.parse(t); } catch (e) { throw new Error('Réponse illisible du serveur'); } }); }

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
    var lib = emptyLib(), lines = text.split(/\r?\n/), cur = null, n = 0, seriesMap = {};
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
      n++;
      var name = cur._name || cur['tvg-name'] || 'Sans nom', group = cur['group-title'] || 'Autres', logo = cur['tvg-logo'] || '';
      var path = l.split('?')[0], kind = (cur['tvg-type'] || cur['type'] || '').toLowerCase();
      var hd = (cur['http-user-agent'] || cur['http-referrer'] || cur['http-referer']) ? { ua: cur['http-user-agent'] || '', ref: cur['http-referrer'] || cur['http-referer'] || '' } : null;
      if (kind === 'series' || (!kind && /\/series\//i.test(path))) {
        var base = name.replace(/\s*[-|]?\s*S\d{1,2}\s*E\d{1,3}.*$/i, '').trim() || name;
        var sm = name.match(/S(\d{1,2})\s*E(\d{1,3})/i);
        var s = seriesMap[base];
        if (!s) { s = seriesMap[base] = { key: 's:m3u:' + base, type: 'series', name: base, poster: logo, group: group, episodesLocal: {} }; lib.series.push(s); }
        var season = sm ? String(+sm[1]) : '1';
        (s.episodesLocal[season] = s.episodesLocal[season] || []).push({
          key: 'e:m3u:' + n, type: 'episode', name: name, seriesName: base, poster: logo, urls: [l], headers: hd, num: sm ? +sm[2] : s.episodesLocal[season].length + 1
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
  S.langOf = function (group) {
    var g = String(group || ''), m = g.match(/^\s*([A-Za-z0-9+]{2,6})\s*\|/);
    var code = m ? m[1].toUpperCase() : (WORDS[(g.match(/^\s*([A-Za-z]+)/) || [])[1] ? g.match(/^\s*([A-Za-z]+)/)[1].toUpperCase() : ''] || '');
    if (!code) { var w = g.match(/\b(FR|UK|US|DE|IT|ES|AR|TR|PT|NL|PL)\b/); code = w ? w[1] : '*'; }
    return code;
  };
  S.langLabel = function (code) { return code === '*' ? 'International / autres' : (LANG[code] || code); };
  // Nom de catégorie sans son préfixe de langue (« FR| SPORTS HD » -> « SPORTS HD »).
  S.shortGroup = function (g) { return String(g || '').replace(/^\s*[A-Za-z0-9+]{2,6}\s*\|\s*/, '') || g; };
  function langsOf(groups) {
    var m = {};
    groups.forEach(function (g) { var c = S.langOf(g.name); m[c] = (m[c] || 0) + g.count; });
    return Object.keys(m).map(function (c) { return { code: c, label: S.langLabel(c), count: m[c] }; })
      .sort(function (a, b) { return a.code === '*' ? 1 : b.code === '*' ? -1 : b.count - a.count; });
  }

  // ---------- Xtream Codes ----------
  function xtBase(server) {
    var s = server.trim().replace(/\/+$/, '').replace(/\/player_api\.php.*$/, '');
    if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
    return s;
  }
  function xtApi(action, extra) {
    var x = S.xt, u = x.base + '/player_api.php?username=' + encodeURIComponent(x.user) + '&password=' + encodeURIComponent(x.pass);
    if (action) u += '&action=' + action;
    if (extra) Object.keys(extra).forEach(function (k) { u += '&' + k + '=' + encodeURIComponent(extra[k]); });
    return getJSON(u);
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
  S.daysLeft = function (a) { return a && a.exp ? Math.ceil((a.exp - Date.now()) / 86400000) : null; };
  function xtUrl(kind, id, ext) { var x = S.xt; return x.base + '/' + kind + '/' + encodeURIComponent(x.user) + '/' + encodeURIComponent(x.pass) + '/' + id + '.' + ext; }
  function catMap(arr) { var m = {}; (arr || []).forEach(function (c) { m[c.category_id] = c.category_name; }); return m; }
  function asArr(v) { return Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []); }

  function loadXtream(src, progress) {
    S.xt = { base: xtBase(src.server), user: src.user, pass: src.pass };
    progress('Connexion au serveur…');
    return xtApi('').then(function (info) {
      if (!info || !info.user_info || String(info.user_info.auth) !== '1') throw new Error('Identifiants refusés par le serveur');
      S.xt.info = info.user_info;
      Store.set('account', S.account(info.user_info));
      progress('Chargement des chaînes, films et séries…');
      return Promise.all([
        xtApi('get_live_categories'), xtApi('get_live_streams'),
        xtApi('get_vod_categories').catch(function () { return []; }), xtApi('get_vod_streams').catch(function () { return []; }),
        xtApi('get_series_categories').catch(function () { return []; }), xtApi('get_series').catch(function () { return []; })
      ]);
    }).then(function (r) {
      var lc = catMap(r[0]), vc = catMap(r[2]), sc = catMap(r[4]), lib = emptyLib();
      asArr(r[1]).forEach(function (c) {
        lib.live.push({ key: 'l:' + c.stream_id, type: 'live', name: c.name, logo: c.stream_icon || '', group: lc[c.category_id] || 'Autres',
          xid: c.stream_id, epgId: c.epg_channel_id || '', urls: [xtUrl('live', c.stream_id, 'm3u8'), xtUrl('live', c.stream_id, 'ts')] });
      });
      asArr(r[3]).forEach(function (m) {
        lib.movies.push({ key: 'm:' + m.stream_id, type: 'movie', name: m.name, poster: m.stream_icon || '', group: vc[m.category_id] || 'Autres',
          xid: m.stream_id, ext: m.container_extension || 'mp4', rating: m.rating, added: +m.added || 0,
          urls: [xtUrl('movie', m.stream_id, m.container_extension || 'mp4')] });
      });
      asArr(r[5]).forEach(function (s) {
        lib.series.push({ key: 's:' + s.series_id, type: 'series', name: s.name, poster: s.cover || '', group: sc[s.category_id] || 'Autres',
          xid: s.series_id, plot: s.plot, rating: s.rating, year: (s.releaseDate || '').slice(0, 4),
          backdrop: asArr(s.backdrop_path)[0] || '', added: +s.last_modified || 0 });
      });
      return finish(lib);
    });
  }

  // Détails d'un film (Xtream) : résumé, casting, fond.
  S.movieInfo = function (item) {
    if (!S.xt || !item.xid) return Promise.resolve(item);
    return xtApi('get_vod_info', { vod_id: item.xid }).then(function (r) {
      var i = (r && r.info) || {};
      return Object.assign({}, item, {
        plot: i.plot || i.description, cast: i.cast || i.actors, director: i.director, genre: i.genre,
        year: (i.releasedate || i.release_date || '').slice(0, 4), duration: i.duration, rating: i.rating || item.rating,
        backdrop: asArr(i.backdrop_path)[0] || item.backdrop || i.cover_big || '', poster: item.poster || i.movie_image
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
          return { key: 'e:' + e.id, type: 'episode', name: e.title, seriesName: item.name, num: +e.episode_num,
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
  S.load = function (src, progress) {
    progress = progress || function () {};
    S.xt = null;
    var p;
    if (!src || src.type === 'demo') p = Promise.resolve(demo());
    else if (src.type === 'xtream') p = loadXtream(src, progress);
    else if (src.type === 'm3u') { progress('Téléchargement de la playlist…'); p = getText(src.url, 90000).then(function (t) { progress('Lecture de la playlist…'); return S.parseM3U(t); }); }
    else if (src.type === 'file') p = Promise.resolve(S.parseM3U(src.text || ''));
    else p = Promise.resolve(demo());
    return p.then(function (lib) {
      if (!lib.live.length && !lib.movies.length && !lib.series.length) throw new Error('Aucune chaîne trouvée dans cette source');
      S.lib = lib; return lib;
    });
  };



  // Clé de cache d'une source (le contenu d'un fichier n'en fait pas partie, seulement son nom).
  S.cacheKey = function (src) {
    if (!src || src.type === 'demo') return null;
    return JSON.stringify([src.type, src.server || '', src.user || '', src.url || '', src.fileName || '', (src.text || '').length]);
  };
  // Reprend une bibliothèque en cache ; pour Xtream, on remet le compte pour les fiches et le programme.
  S.restore = function (src, lib) {
    S.xt = src.type === 'xtream' ? { base: xtBase(src.server), user: src.user, pass: src.pass } : null;
    S.lib = lib.langs ? lib : finish(lib);
  };

  S.search = function (q) {
    q = norm(q); if (q.length < 2) return { live: [], movies: [], series: [] };
    function f(list) { var out = []; for (var i = 0; i < list.length && out.length < 60; i++) if (norm(list[i].name).indexOf(q) >= 0) out.push(list[i]); return out; }
    return { live: f(S.lib.live), movies: f(S.lib.movies), series: f(S.lib.series) };
  };
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  S.norm = norm;

  return S;
})();
