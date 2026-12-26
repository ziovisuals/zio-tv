// Zio TV — index du catalogue : pour chaque titre, seulement son nom, son image, sa catégorie et son numéro.
// Il est gardé sur l'appareil et la recherche se fait dedans, sans internet. Le reste (résumé, épisodes, vidéo) n'est demandé qu'à l'ouverture.
// La lecture des listes du serveur et la recherche tournent dans un « worker », à côté de l'interface : elle ne se fige jamais.
var Index = (function () {
  var I = {}, KINDS = ['live', 'series', 'movies'], MAXAGE = 6 * 3600000;
  var ACT = { live: 'get_live_streams', movies: 'get_vod_streams', series: 'get_series' };

  // ---------- Moteur (dans le worker) ----------
  // Un bloc = quelques milliers de titres : P les noms simplifiés, R les fiches, une ligne chacun.
  // Une catégorie demandée seule (`cats`) remplace ce que la liste entière (`full`) en dit.
  function engine(send, plain, isHeader) {
    var K = {}, jobs = {}, dec = new TextDecoder(), enc = new TextEncoder(), LOT = 3000;
    var F = {
      live: function (c) { return [c.stream_id, c.name, c.stream_icon, c.category_id, c.epg_channel_id, +c.tv_archive ? +c.tv_archive_duration || 1 : '']; },
      movies: function (m) { return [m.stream_id, m.name, m.stream_icon, m.category_id, m.container_extension, m.rating, m.added]; },
      series: function (s) { var b = s.backdrop_path; return [s.series_id, s.name, s.cover, s.category_id, s.rating, s.last_modified, String(s.releaseDate || '').slice(0, 4), Array.isArray(b) ? b[0] : b && typeof b === 'object' ? b[Object.keys(b)[0]] : b]; }
    };
    function empty() { return { full: [], cats: {} }; }
    function kind(k) { return K[k] || (K[k] = { cur: empty(), next: null, first: false }); }
    function lines(s) { var a = [0], p = -1; while ((p = s.indexOf('\n', p + 1)) >= 0) a.push(p + 1); return Uint32Array.from(a); }
    function block(P, R) { return { P: P, R: R, p: lines(P), r: lines(R) }; }
    function line(s, at, i) { return s.slice(at[i], i + 1 < at.length ? at[i + 1] - 1 : s.length); }
    function rowCat(b, i) { return line(b.R, b.r, i).split('\t', 4)[3]; }

    // Lecture au fil de l'eau : chaque fiche est repérée par ses accolades et lue seule, la liste entière n'est jamais en mémoire.
    function Job(m) { this.m = m; this.dec = new TextDecoder(); this.buf = ''; this.i = 0; this.depth = 0; this.base = -1; this.str = false; this.esc = false; this.start = -1; this.closed = false; this.n = 0; this.cats = {}; this.P = []; this.R = []; this.out = []; }
    Job.prototype.feed = function (t) {
      var s = this.buf + t, i = this.i, c;
      for (; i < s.length; i++) {
        c = s.charCodeAt(i);
        if (this.str) { if (this.esc) this.esc = false; else if (c === 92) this.esc = true; else if (c === 34) this.str = false; continue; }
        if (c === 34) this.str = true;
        else if (c === 91 || c === 123) { if (this.base < 0) this.base = 1; if (c === 123 && this.depth === this.base) this.start = i; this.depth++; }
        else if (c === 93 || c === 125) {
          this.depth--;
          if (this.depth === this.base && this.start >= 0) { this.take(s.slice(this.start, i + 1)); this.start = -1; }
          if (!this.depth) this.closed = true;
        }
      }
      if (this.start < 0) { this.buf = ''; this.i = 0; } else { this.buf = s.slice(this.start); this.i = this.buf.length; this.start = 0; }
    };
    Job.prototype.take = function (t) {
      var o; try { o = JSON.parse(t); } catch (e) { return; }
      var f = F[this.m.kind](o); if (f[0] == null || !f[1] || isHeader({ name: f[1] })) return;
      if (this.m.cat != null) f[3] = this.m.cat;
      this.R.push(f.map(function (v) { return v == null ? '' : String(v).replace(/[\t\n\r]+/g, ' '); }).join('\t'));
      this.P.push(plain(f[1])); this.n++; this.cats[f[3]] = (this.cats[f[3]] || 0) + 1;
      if (this.P.length >= LOT) this.flush();
    };
    Job.prototype.flush = function () {
      if (!this.P.length) return;
      this.out.push(block(this.P.join('\n'), this.R.join('\n'))); this.P = []; this.R = [];
    };

    function pack(b) { return enc.encode(b.P + '\u0002' + b.R).buffer; }
    function unpack(buf) { var t = dec.decode(new Uint8Array(buf)), k = t.indexOf('\u0002'); return block(t.slice(0, k), t.slice(k + 1)); }
    // Première préparation : on cherche déjà dans ce qui est arrivé. Ensuite, l'ancien index sert jusqu'à ce que le nouveau soit complet.
    function shown(k) { var x = kind(k); return x.first && x.next ? x.next : x.cur; }
    function rowsOf(s, cat) {
      var own = s.cats[cat], r = [];
      (own || s.full).forEach(function (b) { for (var i = 0; i < b.r.length; i++) { var l = line(b.R, b.r, i); if (own || l.split('\t', 4)[3] === cat) r.push(l); } });
      return own || r.length ? r : null;
    }
    function each(s, fn) {
      Object.keys(s.cats).forEach(function (c) { s.cats[c].forEach(function (b) { fn(b, c); }); });
      s.full.forEach(function (b) { fn(b, null); });
    }

    function search(m) {
      var out = {}, p = m.p, words = p.split(' ').filter(Boolean).map(function (w) { return w.length < 3 ? ' ' + w : w; }).sort(function (a, b) { return b.length - a.length; });
      Object.keys(m.kinds).forEach(function (k) {
        var s = shown(k), hide = m.kinds[k].hide, mine = m.kinds[k].mine, lots = [[], [], [], [], [], []], total = 0, w = words[0];
        each(s, function (b, own) {
          if (own != null && hide[own]) return;
          var at = 0, i = 0, n = b.p.length;
          while ((at = b.P.indexOf(w, at)) >= 0) {
            var lo = i, hi = n - 1; while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (b.p[mid] <= at) lo = mid; else hi = mid - 1; }
            i = lo; var l = line(b.P, b.p, i), ok = true;
            for (var j = 1; j < words.length && ok; j++) ok = l.indexOf(words[j]) >= 0;
            if (ok) {
              var c = own != null ? own : rowCat(b, i);
              if (!hide[c] && (own != null || !s.cats[c])) {
                total++;
                // D'abord les titres qui commencent par la recherche (« FR », « 4K FR », « The » devant ne comptent pas), et la langue choisie.
                var q = l.indexOf(p), rank = q < 0 ? 4 : /^( \S{1,5}){0,3}$/.test(l.slice(0, q)) ? 0 : 2; if (mine && !mine[c]) rank++;
                if (lots[rank].length < m.max) lots[rank].push([b, i, c]);
              }
            }
            if (i + 1 >= n) break; at = b.p[i + 1]; i++;
          }
        });
        out[k] = { total: total, rows: [].concat.apply([], lots).slice(0, m.max).map(function (x) { return line(x[0].R, x[0].r, x[1]); }) };
      });
      return out;
    }

    return function (m) {
      var x = m.kind && kind(m.kind), j, r;
      if (m.op === 'load') { (m.cat == null ? x.cur.full : x.cur.cats[m.cat] || (x.cur.cats[m.cat] = [])).push(unpack(m.buf)); r = 1; }
      else if (m.op === 'hole') { x.cur.cats[m.cat] = []; r = 1; }
      else if (m.op === 'renew') { x.next = empty(); x.first = m.first; if (m.first) Object.assign(x.next.cats, x.cur.cats); r = 1; }
      else if (m.op === 'begin') { jobs[m.job] = new Job(m); return; }
      else if (m.op === 'chunk') {
        j = jobs[m.job]; if (j) { j.feed(j.dec.decode(new Uint8Array(m.buf), { stream: true })); if (m.cat == null && x.next) while (j.out.length) x.next.full.push(j.out.shift()); }
        r = 1;
      }
      else if (m.op === 'end') {
        j = jobs[m.job]; delete jobs[m.job]; j.flush();
        if (x.next) { if (m.cat == null) x.next.full = x.next.full.concat(j.out); else if (m.ok && j.closed) x.next.cats[m.cat] = j.out; }
        r = { n: j.n, closed: j.closed, cats: j.cats };
      }
      else if (m.op === 'commit') {
        // Catégorie qui n'a pas répondu : on garde ce qu'on en savait.
        if (m.last) m.bad.forEach(function (c) { var l = x.next.cats[c] ? null : rowsOf(x.cur, c); if (l && l.length) x.next.cats[c] = [block(l.map(function (y) { return plain(y.split('\t', 2)[1]); }).join('\n'), l.join('\n'))]; });
        x.cur = x.next; if (m.last) { x.next = null; x.first = false; } r = 1;
      }
      else if (m.op === 'drop') { if (!x.first) x.next = null; r = 1; }
      else if (m.op === 'list') { r = [x.cur.full.length].concat(Object.keys(x.cur.cats).map(function (c) { return [c, x.cur.cats[c].length]; })); }
      else if (m.op === 'export') { r = pack(m.cat == null ? x.cur.full[m.n] : x.cur.cats[m.cat][m.n]); }
      else if (m.op === 'counts') {
        r = {}; each(x.cur, function (b, own) { for (var i = 0; i < b.r.length; i++) { var c = own != null ? own : rowCat(b, i); if (own != null || !x.cur.cats[c]) r[c] = (r[c] || 0) + 1; } });
        Object.keys(x.cur.cats).forEach(function (c) { r[c] = r[c] || 0; });
      }
      else if (m.op === 'cat') r = rowsOf(x.cur, m.cat);
      else if (m.op === 'search') r = search(m);
      send({ id: m.id, r: r }, r instanceof ArrayBuffer ? [r] : []);
    };
  }

  // ---------- Côté page ----------
  var port = null, waits = {}, ids = 0;
  function boot() {
    if (port) return;
    var got = function (d) { var w = waits[d.id]; if (w) { delete waits[d.id]; w[0](d.r); } };
    try {
      var src = 'var norm=' + Sources.norm + ';var plain=' + Sources.plain + ';var isHeader=' + Sources.isHeader + ';var run=(' + engine + ')(function(m,t){postMessage(m,t)},plain,isHeader);onmessage=function(e){run(e.data)}';
      var u = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), w = new Worker(u); I.worker = true;
      w.onmessage = function (e) { got(e.data); };
      port = { post: function (m, t) { w.postMessage(m, t || []); }, stop: function () { w.terminate(); URL.revokeObjectURL(u); } };
    } catch (e) {      // pas de worker sur cet appareil : même moteur, dans la page
      I.worker = false; var live = true, run = engine(function (m) { if (live) got(m); }, Sources.plain, Sources.isHeader);
      port = { post: function (m) { setTimeout(function () { if (live) run(m); }, 0); }, stop: function () { live = false; } };
    }
  }
  function ask(m, t) { boot(); return new Promise(function (res, rej) { m.id = ++ids; waits[m.id] = [res, rej]; port.post(m, t); }); }

  // État : `acc` compte ouvert ; st[type] = { t, done, bad, noFull, keys } ; opening = lecture de l'index gardé
  var acc = null, st = {}, opening = null, run = null, opt = null;
  function blank() { return { t: 0, done: false, bad: 0, noFull: 0, keys: [] }; }
  function base(k) { return 'ix2:' + acc + ':' + k; }
  function close() {
    var w = waits; waits = {}; if (run) { run.off = true; run.ctls.forEach(function (c) { try { c.abort(); } catch (e) {} }); } run = null; if (port) port.stop(); port = null; opening = null; acc = null; st = {};
    Object.keys(w).forEach(function (k) { w[k][1](new Error('fermé')); });
  }
  function open() {
    var x = Sources.xt, a = x && Sources.lib.lazy ? JSON.stringify([x.base, x.user]) : null;
    if (!a) return Promise.reject(new Error('pas d’abonnement'));
    if (acc === a && opening) return opening;
    close(); acc = a; boot(); var my = port;
    KINDS.forEach(function (k) { st[k] = blank(); });
    return (opening = KINDS.reduce(function (p, k) {
      return p.then(function () { return Store.cacheGet(base(k)); }).then(function (c) {
        var m = c && c.lib; if (!m || my !== port) return;
        var bad = false;
        return m.keys.reduce(function (q, e) {
          return q.then(function () { return e.k ? Store.cacheGet(e.k) : null; }).then(function (b) {
            if (my !== port) return;
            if (!e.k) return ask({ op: 'hole', kind: k, cat: e.cat });
            if (!b || !b.lib) { bad = true; return; }
            return ask({ op: 'load', kind: k, cat: e.cat, buf: b.lib }, [b.lib]);
          });
        }, Promise.resolve()).then(function () { if (my === port) { st[k] = m; if (bad) { m.t = 0; m.done = false; } } });
      });
    }, Promise.resolve()).then(function () { if (my !== port) throw new Error('fermé'); counts(); }));
  }
  function counts(only) {
    var lib = Sources.lib;
    KINDS.forEach(function (k) {
      if ((!only || only === k) && st[k] && st[k].done) ask({ op: 'counts', kind: k }).then(function (c) {
        if (Sources.lib !== lib) return;
        lib[Sources.gkey(k)].forEach(function (g) { if (c[g.id] != null) g.count = c[g.id]; });
        if (opt && opt.counted) opt.counted(k);
      }, function () {});
    });
  }

  // Garde l'index sur l'appareil, bloc par bloc. Les anciens blocs ne sont effacés qu'une fois les nouveaux en place.
  function save(k, me) {
    var pre = base(k) + ':' + Date.now() + ':', keys = [], n = 0, old = st[k].keys;
    return ask({ op: 'list', kind: k }).then(function (l) {
      var todo = []; for (var i = 0; i < l[0]; i++) todo.push([null, i]);
      l.slice(1).forEach(function (c) { if (!c[1]) keys.push({ cat: c[0] }); for (var i = 0; i < c[1]; i++) todo.push([c[0], i]); });
      return todo.reduce(function (p, t) {
        return p.then(function () { if (me.off) throw new Error('arrêt'); return ask({ op: 'export', kind: k, cat: t[0], n: t[1] }); })
          .then(function (buf) { var key = pre + n++; keys.push({ k: key, cat: t[0] }); return Store.cacheSet(key, buf); });
      }, Promise.resolve());
    }).then(function () { if (me.off) return; st[k].keys = keys; return Store.cacheSet(base(k), st[k]); })
      .then(function () { if (!me.off) return Store.cacheDel(old.map(function (e) { return e.k; }).filter(Boolean)); });
  }

  // Une liste du serveur, envoyée au moteur au fur et à mesure. `first` : appelé au premier morceau reçu.
  function pull(k, cat, me, first) {
    var ctl = new AbortController(), job = ++ids, t, dead = false;
    me.ctls.push(ctl);
    var arm = function (ms) { clearTimeout(t); t = setTimeout(function () { dead = true; ctl.abort(); }, ms); };
    var fin = function (ok) { clearTimeout(t); me.ctls.splice(me.ctls.indexOf(ctl), 1); if (me.off) throw new Error('arrêt'); return ask({ op: 'end', job: job, kind: k, cat: cat, ok: ok }).then(function (r) { r.ok = ok; return r; }); };
    port.post({ op: 'begin', job: job, kind: k, cat: cat });
    arm(cat == null ? 45000 : 20000);
    return fetch(Sources.wrap(Sources.apiUrl(ACT[k], cat == null ? null : { category_id: cat })), { signal: ctl.signal }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var give = function (buf) { if (me.off) throw new Error('arrêt'); return ask({ op: 'chunk', job: job, kind: k, cat: cat, buf: buf }, [buf]); };
      if (!r.body || !r.body.getReader) return r.arrayBuffer().then(function (b) { if (first) first(); return give(b); });
      var rd = r.body.getReader();
      return (function next() {
        arm(20000);
        return rd.read().then(function (x) {
          if (x.done) return;
          if (first) { first(); first = null; }
          var b = x.value; b = b.byteOffset || b.byteLength !== b.buffer.byteLength ? b.slice().buffer : b.buffer;
          return give(b).then(function () { clearTimeout(t); return calm(me); }).then(function () { tell(); return next(); });
        });
      })();
    }).then(function () { return fin(true); }, function (e) { if (me.off) throw e; return fin(false).then(function (r) { r.dead = dead; return r; }); });
  }
  // Pendant un film ou une chaîne, la connexion est laissée à la vidéo.
  function calm(me) { return new Promise(function (res, rej) { (function w() { if (me.off) return rej(new Error('arrêt')); if (opt && opt.busy && opt.busy()) return setTimeout(w, 1500); res(); })(); }); }
  var telling = 0;
  function tell() { if (!telling) telling = setTimeout(function () { telling = 0; if (I.onchange) I.onchange(); }, 900); }

  // Prépare l'index d'un type. La liste entière d'abord ; si elle tarde, est refusée ou coupée, on parcourt les catégories.
  var slow = false;
  function build(k, me) {
    var s = st[k], first = !s.done, names = opt.groups(k), got = {}, bad = {}, w = me.walk = { n: 0, all: names.length }, fullOn = false, since = 0;
    s.keys.forEach(function (e) { if (first && e.cat != null) got[e.cat] = 1; });     // préparation interrompue : on continue
    function walk(list, stop) {
      var i = 0; list = list.filter(function (id) { return !got[id]; }); w.n = 0; w.all = list.length;
      function lane() {
        if (me.off) return Promise.reject(new Error('arrêt'));
        if ((stop && stop()) || i >= list.length) return Promise.resolve();
        var id = list[i++];
        return calm(me).then(function () { return pull(k, id, me); }).then(function (r) {
          w.n++; if (r.ok && r.closed) { got[id] = r.n + 1; delete bad[id]; } else bad[id] = 1;
          tell();
          if (first && ++since >= 40) { since = 0; return ask({ op: 'commit', kind: k }).then(function () { return save(k, me); }); }
        }).then(lane);
      }
      return Promise.all([lane(), lane()]);
    }
    return ask({ op: 'renew', kind: k, first: first }).then(function () {
      if (s.noFull && Date.now() - s.noFull < 86400000) return walk(names);
      var walking = null, ctls = me.ctls.length, full = pull(k, null, me, function () { fullOn = true; }), ctl = me.ctls[ctls];
      var early = new Promise(function (res, rej) {
        setTimeout(function () {
          if (fullOn || me.off || walking === false) return;
          slow = true; walking = walk(names, function () { return fullOn; }); walking.then(function () { if (!fullOn) res(null); }, rej);
        }, slow ? 0 : first ? 1500 : 4000);
      });
      return Promise.race([full, early]).then(function (r) {
        if (!r) { ctl.abort(); full.catch(function () {}); s.noFull = Date.now(); return; }      // tout parcouru avant que la liste entière n'arrive
        return Promise.resolve(walking || (walking = false)).then(function () {
          fullOn = false;
          if (!r.ok || !r.n) s.noFull = Date.now(); else s.full = 1;
          if (!r.ok || !r.n || !r.closed) return walk(names);
          Object.keys(r.cats).forEach(function (id) { delete bad[id]; });
          // Catégories absentes de la liste : on les demande. Si l'une n'est pas vide, la liste était coupée : on vérifie toutes les autres.
          var miss = names.filter(function (id) { return !r.cats[id]; });
          return walk(miss).then(function () { if (miss.some(function (id) { return got[id] > 1; })) return walk(names); });
        });
      });
    }).then(function () {
      if (me.off) throw new Error('arrêt');
      var lost = Object.keys(bad); s.bad = lost.length;
      if (lost.length && !s.full && !Object.keys(got).length) { s.fail = Date.now(); s.noFull = 0; return ask({ op: 'drop', kind: k }); }     // serveur en panne : l'ancien index reste
      s.t = lost.length ? Date.now() - MAXAGE + 600000 : Date.now(); s.done = true; s.fail = 0; delete s.full;
      return ask({ op: 'commit', kind: k, last: true, bad: lost }).then(function () { return save(k, me); }).then(function () { counts(k); });
    });
  }

  // Prépare ou rafraîchit l'index. o.groups(type) : numéros des catégories à parcourir, dans l'ordre ; o.busy() ; o.counted(type)
  var again = 0;
  I.start = function (o) {
    if (o) opt = o; if (!opt || !Sources.lib.lazy) return;
    open().then(function () {
      if (run) return;
      var me = run = { off: false, ctls: [], walk: null, left: {} };
      var todo = KINDS.filter(function (k) { return !st[k].done || Date.now() - st[k].t > MAXAGE; });
      todo.forEach(function (k) { me.left[k] = 1; });
      return todo.reduce(function (p, k) { return p.then(function () { return calm(me); }).then(function () { return build(k, me); }).then(function () { delete me.left[k]; me.walk = null; tell(); }); }, Promise.resolve())
        .then(function () {
          if (run === me) run = null; tell();
          if (KINDS.some(function (k) { return st[k].bad || st[k].fail; })) { clearTimeout(again); again = setTimeout(function () { if (!document.hidden) I.start(); }, 610000); }
        }, function (e) { if (run === me) run = null; if (!me.off) console.warn('index', e); tell(); });
    }).catch(function () {});
  };
  // App en arrière-plan : la mémoire est rendue ; l'index est relu de l'appareil au retour.
  I.sleep = function () { close(); };

  I.search = function (q, view, max) {
    var p = Sources.plain(q);
    if (p.trim().length < 2) return Promise.resolve({ live: [], movies: [], series: [], total: {} });
    var kinds = {}; KINDS.forEach(function (k) { kinds[k] = view(k); });
    return open().then(function () { return ask({ op: 'search', p: p, kinds: kinds, max: max || 120 }); }).then(function (r) {
      var out = { total: {} };
      KINDS.forEach(function (k) { out[k] = r[k].rows.map(function (l) { return Sources.fromRow(k, l.split('\t')); }); out.total[k] = r[k].total; });
      return out;
    });
  };
  // Contenu d'une catégorie, ou null si l'index ne la connaît pas assez bien pour s'en contenter.
  I.cat = function (k, id) {
    if (!acc || !opening) return Promise.resolve(null);
    return opening.then(function () { return st[k].done && Date.now() - st[k].t < 86400000 ? ask({ op: 'cat', kind: k, cat: String(id) }) : null; })
      .then(function (r) { return r && r.map(function (l) { return Sources.fromRow(k, l.split('\t')); }); }, function () { return null; });
  };
  I.building = function () { return !!run; };
  I.ready = function () { return KINDS.every(function (k) { return st[k] && (st[k].done || (st[k].fail && !run)); }); };
  I.holes = function () { return KINDS.some(function (k) { return st[k] && st[k].bad; }); };
  I.progress = function () { var w = run && run.walk; return w && w.all > 3 && w.n < w.all ? w.n + ' / ' + w.all + ' catégories' : ''; };
  return I;
})();
