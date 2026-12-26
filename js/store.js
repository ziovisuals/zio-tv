// Stockage local : source, favoris, historique (reprise de lecture), préférences.
var Store = (function () {
  var P = 'ziotv.';
  var memo = {};
  function get(k, d) {
    try {
      var v = localStorage.getItem(P + k); if (v == null) return d;
      var m = memo[k]; if (m && m.raw === v) return m.val;
      var val = JSON.parse(v); memo[k] = { raw: v, val: val }; return val;
    } catch (e) { return d; }
  }
  function set(k, v) { try { delete memo[k]; localStorage.setItem(P + k, JSON.stringify(v)); return true; } catch (e) { console.warn('stockage plein', e); return false; } }

  return {
    get: get, set: set,
    source: function () { return get('source', null); },
    // Le texte d'un fichier M3U est trop gros pour ce stockage : la liste lue est dans le cache (IndexedDB), on n'en garde que la taille.
    setSource: function (s) { if (s && s.text) { s = Object.assign({}, s, { len: s.text.length }); delete s.text; } return set('source', s); },
    prefs: function () { return Object.assign({}, { proxy: 'auto', engine: 'auto', lastChannel: null, autoplay: false, fx: 'auto' }, get('prefs', {})); },
    setPref: function (k, v) { var p = this.prefs(); p[k] = v; set('prefs', p); },

    favs: function () { return get('favs', []); },
    isFav: function (key) { return this.favs().some(function (f) { return f.key === key; }); },
    toggleFav: function (item) {
      var f = this.favs().slice(), i = f.findIndex(function (x) { return x.key === item.key; });
      if (i >= 0) f.splice(i, 1); else f.unshift(slim(item));
      set('favs', f); return i < 0;
    },

    history: function () { return get('history', []); },
    progress: function (key) { var h = this.history().find(function (x) { return x.item.key === key; }); return h || null; },
    saveProgress: function (item, pos, dur) {
      var h = this.history().filter(function (x) { return x.item.key !== item.key; });
      var done = dur > 0 && pos / dur > 0.95;
      h.unshift({ item: slim(item), pos: done ? 0 : pos, dur: dur || 0, done: done || undefined, t: Date.now() });
      // Les chaînes (zapping) ne chassent pas les films et épisodes en cours : 20 chaînes au plus.
      var nLive = 0; h = h.filter(function (x) { return x.item.type !== 'live' || ++nLive <= 20; });
      set('history', h.slice(0, 80));
    },
    forget: function (key) { set('history', this.history().filter(function (x) { return x.item.key !== key; })); },
    // Cache de la bibliothèque (IndexedDB : tient des dizaines de milliers de chaînes).
    cacheGet: function (key) { return idb('readonly', function (st) { return st.get(key); }).catch(function () { return null; }); },
    cacheSet: function (key, lib) { return idb('readwrite', function (st) { return st.put({ lib: lib, t: Date.now() }, key); }).catch(function (e) { console.warn('cache', e); }); },
    cacheDel: function (keys) { return idb('readwrite', function (st) { var q = st.count(); keys.forEach(function (k) { st.delete(k); }); return q; }).catch(function () {}); },
    cacheClear: function () { return idb('readwrite', function (st) { return st.clear(); }).catch(function () {}); },
    clear: function () { this.cacheClear(); Object.keys(localStorage).filter(function (k) { return k.indexOf(P) === 0; }).forEach(function (k) { localStorage.removeItem(k); }); }
  };

  var dbp;
  function idb(mode, fn) {
    if (!window.indexedDB) return Promise.reject(new Error('pas d’IndexedDB'));
    dbp = dbp || new Promise(function (res, rej) {
      var r = indexedDB.open('ziotv', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('lib'); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
    return dbp.then(function (db) {
      return new Promise(function (res, rej) {
        var q = fn(db.transaction('lib', mode).objectStore('lib'));
        q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); };
      });
    });
  }

  // Ce qu'on garde d'un élément pour pouvoir le relancer sans recharger la playlist.
  function slim(it) {
    var o = {};
    ['key', 'type', 'name', 'logo', 'poster', 'backdrop', 'group', 'url', 'urls', 'xid', 'ext', 'epgId', 'seriesName', 'seriesKey', 'seriesXid', 'season', 'num', 'headers'].forEach(function (k) { if (it[k] != null) o[k] = it[k]; });
    return o;
  }
})();
