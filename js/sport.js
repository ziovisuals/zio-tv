// Matchs à la TV : programme lu sur footao.tv (heure, équipes, compétition, chaîne),
// puis chaque chaîne est retrouvée dans l'abonnement pour lancer le match en un clic.
var Sport = (function () {
  var S = {}, URL_FOOTAO = 'https://www.footao.tv/', TTL = 30 * 60000;
  var mem = null;

  // ---------- Programme ----------
  S.load = function (force) {
    if (!force && mem && Date.now() - mem.t < TTL) return mem.p;
    var p = Sources.getText(URL_FOOTAO, 30000).then(function (html) {
      var list = parse(html);
      if (!list.length) throw new Error('programme illisible');
      Store.cacheSet('footao', list);
      return list;
    }).catch(function (e) {
      // Hors ligne ou site indisponible : dernier programme connu.
      return Store.cacheGet('footao').then(function (c) { if (c && c.lib) return c.lib; throw e; });
    });
    mem = { t: Date.now(), p: p };
    p.catch(function () { mem = null; });
    return p;
  };

  function parse(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html'), out = [], now = new Date();
    Array.prototype.forEach.call(doc.querySelectorAll('section[id]'), function (sec) {
      var day = dayOf(sec, now); if (!day) return;
      Array.prototype.forEach.call(sec.children, function (div) {
        var tm = div.querySelector('time'), a = div.querySelector('a.rc');
        if (!tm || !a) return;
        var hm = /(\d{1,2})[:h](\d{2})/.exec(tm.getAttribute('content') || tm.textContent || '');
        if (!hm) return;
        var start = new Date(day.y, day.m - 1, day.d, +hm[1], +hm[2]).getTime();
        var nameEl = a.querySelector('[itemprop="name"]') || a;
        var title = clean(nameEl.textContent);
        var teams = title.split(/\s*[·•]\s*/);
        var chans = Array.prototype.map.call(div.querySelectorAll('img.im'), function (im) {
          return clean((im.getAttribute('alt') || '').replace(/^match\s+/i, '').replace(/\s+foot\s+programme.*$/i, ''));
        }).filter(Boolean);
        var comp = div.querySelector('.ap a');
        out.push({ key: 'match:' + start + ':' + title, start: start, title: title, home: teams[0] || title, away: teams[1] || '',
          comp: comp ? clean(comp.textContent) : '', channels: dedupe(chans), done: div.classList.contains('fin') });
      });
    });
    return out.sort(function (a, b) { return a.start - b.start; });
  }
  // Sections « jDDMMYY » ; celle du jour (« pjr ») porte la date dans son titre « 05/12 ».
  function dayOf(sec, now) {
    var m = /^j(\d{2})(\d{2})(\d{2})$/.exec(sec.id);
    if (m) return { d: +m[1], m: +m[2], y: 2000 + +m[3] };
    var h = sec.querySelector('h2'), t = h && /(\d{2})\/(\d{2})/.exec(h.textContent);
    if (!t) return null;
    var y = now.getFullYear(); if (+t[2] === 1 && now.getMonth() === 11) y++;
    return { d: +t[1], m: +t[2], y: y };
  }
  function clean(s) { return String(s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim(); }
  function dedupe(a) { var s = {}; return a.filter(function (x) { if (s[x]) return false; s[x] = 1; return true; }); }

  S.isLive = function (m, now) { now = now || Date.now(); return !m.done && now >= m.start - 5 * 60000 && now < m.start + 115 * 60000; };
  S.upcoming = function (list, hours) {
    var now = Date.now(), lim = now + (hours || 30) * 3600000;
    return list.filter(function (m) { return !m.done && m.start + 115 * 60000 > now && m.start < lim; });
  };

  // ---------- Chaînes de l'abonnement ----------
  // « Canal+ Live 7 » et « FR| CANAL+ LIVE 7 FHD » -> « canal plus live 7 »
  function norm(n) {
    return Sources.norm(Sources.shortGroup(String(n || '')))
      .replace(/[’'`]/g, ' ').replace(/\+/g, ' plus ').replace(/\b(add|additionnel)\b\.?/g, ' ')
      .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
      .replace(/\b(fhd|uhd|hd|sd|4k|8k|hevc|h265|h264|50fps|60fps|raw|backup|vip|direct|live tv)\b/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function quality(n) { n = String(n).toUpperCase(); return /\bFHD\b/.test(n) ? 6 : /\b(UHD|4K)\b/.test(n) ? 4 : /\bHD\b/.test(n) ? 5 : /\bSD\b/.test(n) ? 1 : 3; }

  var idx = null;
  // Catégories sport de l'abonnement (chargées une fois), pour ne pas tout télécharger.
  S.index = function () {
    if (idx && idx.lib === Sources.lib && Date.now() < idx.until) return idx.p;
    var L = Sources.lib, p, me = idx = { lib: L, until: Infinity };
    if (!L.lazy) p = Promise.resolve(L.live);
    else {
      var re = /sport|bein|canal|dazn|foot|ligue|equipe|eurosport|rmc|prime|disney|apple|match|tnt|amazon|eleven|premier|liga|serie a|bundes|champions/i;
      var gs = L.liveGroups.filter(function (g) { return re.test(g.name); });
      var fr = gs.filter(function (g) { return Sources.langOf(g.name) === 'FR'; });
      gs = (fr.length ? fr : gs).slice(0, 30);
      p = Promise.all(gs.map(function (g) { return Sources.group('live', g.name).catch(function () { me.until = Date.now() + 30000; return []; }); }))   // catégorie en panne : on redemande 30 s plus tard
        .then(function (r) { return [].concat.apply([], r); });
    }
    p = p.then(function (live) {
      var by = {};
      live.forEach(function (c) { var k = norm(c.name); if (k) (by[k] = by[k] || []).push(c); });
      return by;
    });
    me.p = p;
    return p;
  };
  // Meilleure chaîne de l'abonnement pour un nom de footao (null si absente).
  S.find = function (name) {
    return S.index().then(function (by) {
      var k = norm(name), c = by[k] || by[k + ' 1'] || [];
      if (!c.length) {
        // « DAZN » -> « DAZN 1 », « Ligue 1+ » -> « Ligue 1+ 1 » : premier numéro disponible
        var keys = Object.keys(by).filter(function (x) { return x.indexOf(k + ' ') === 0 && /^\d+$/.test(x.slice(k.length + 1)); })
          .sort(function (a, b) { return +a.slice(k.length + 1) - +b.slice(k.length + 1); });
        if (keys.length) c = by[keys[0]];
      }
      if (!c.length) return null;
      return c.slice().sort(function (a, b) {
        var fa = Sources.langOf(a.group) === 'FR' ? 10 : 0, fb = Sources.langOf(b.group) === 'FR' ? 10 : 0;
        return (fb + quality(b.name)) - (fa + quality(a.name));
      })[0];
    });
  };
  S.norm = norm;
  return S;
})();
