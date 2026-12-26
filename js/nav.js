// Navigation à la télécommande : flèches = déplacement spatial, OK = valider, Retour = revenir.
// Fonctionne au clavier sur PC (flèches, Entrée, Échap/Retour arrière) et sur Tizen / webOS.
var Nav = (function () {
  var N = { current: null, layers: [], memory: new WeakMap() };

  var KEYS = {
    37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 32: 'playpause',
    27: 'back', 8: 'back', 10009: 'back', 461: 'back',
    10252: 'playpause', 415: 'play', 19: 'pause', 413: 'stop', 417: 'ff', 412: 'rw',
    427: 'chup', 428: 'chdown', 33: 'chup', 34: 'chdown', 457: 'info',
    403: 'red', 404: 'green', 405: 'yellow', 406: 'blue'
  };
  var LETTERS = { d: 'debug', i: 'info', f: 'fav', o: 'options', '/': 'search', x: 'remove' };

  N.init = function () {
    if (window.tizen && tizen.tvinputdevice) {
      ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind', 'ChannelUp', 'ChannelDown', 'Info', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue']
        .forEach(function (k) { try { tizen.tvinputdevice.registerKey(k); } catch (e) {} });
    }
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mouseover', function (e) {
      var el = e.target.closest && e.target.closest('.focusable');
      if (el && el !== N.current && inScope(el)) N.focus(el, { noScroll: true });
    });
    document.addEventListener('mousemove', tilt);
  };

  function onKey(e) {
    var a = KEYS[e.keyCode];
    var t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');
    if (typing) {
      // Dans un champ : gauche/droite/espace/retour arrière servent au texte.
      if (a === 'left' || a === 'right' || a === 'playpause' || e.keyCode === 8) return;
      if (a === 'ok' && t.tagName !== 'SELECT') { t.blur(); a = 'down'; }
      else if (a === 'back') { t.blur(); e.preventDefault(); return; }
      else if (a === 'up' || a === 'down') { if (t.tagName === 'SELECT') return; t.blur(); }
      else return;
    } else if (!a && !e.ctrlKey && !e.metaKey) {
      var k = e.keyCode;
      if (k >= 48 && k <= 57) a = 'n' + (k - 48);
      else if (k >= 96 && k <= 105) a = 'n' + (k - 96);
      else a = LETTERS[(e.key || '').toLowerCase()];
    }
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    N.press(a, e);
  }
  // Une action de télécommande, d'où qu'elle vienne (clavier, ou app Fire TV).
  N.press = function (a, e) {
    for (var i = N.layers.length - 1; i >= 0; i--) if (N.layers[i](a, e) === true) return;
    defaultAction(a);
  };

  function defaultAction(a) {
    if (a === 'up' || a === 'down' || a === 'left' || a === 'right') return N.move(a);
    if (a === 'ok' && N.current) {
      var el = N.current;
      if (el.tagName === 'INPUT' && el.type !== 'file' && window.FireTV && FireTV.edit) return FireTV.edit(el);
      if (el.tagName === 'INPUT' || el.tagName === 'SELECT') { el.focus(); return; }
      el.click();
      return;
    }
    if (a === 'back' && N.onBack) return N.onBack();
    if (N.onAction) N.onAction(a);
  }

  N.push = function (fn) { N.layers.push(fn); };
  N.pop = function (fn) { N.layers = N.layers.filter(function (f) { return f !== fn; }); };

  function scopeRoot() {
    var d = document.getElementById('detail');
    return d && !d.classList.contains('hidden') ? d : document.body;
  }
  function inScope(el) {
    var root = scopeRoot();
    if (root === document.body) return !document.getElementById('detail').contains(el) && !document.getElementById('player').contains(el);
    return root.contains(el);
  }
  function visible(el) { return el.offsetParent !== null && !el.disabled; }
  N.all = function () { return Array.prototype.filter.call(scopeRoot().querySelectorAll('.focusable'), function (el) { return visible(el) && inScope(el); }); };

  N.focus = function (el, opt) {
    if (!el) return;
    opt = opt || {};
    if (N.current && N.current !== el) {
      N.current.classList.remove('focused');
      var a = N.current.querySelector && N.current.querySelector('.art');
      if (a) { a.style.removeProperty('--rx'); a.style.removeProperty('--ry'); }
      if (document.activeElement === N.current) N.current.blur();
    }
    N.current = el;
    el.classList.add('focused');
    var g = el.closest('[data-group]');
    if (g) N.memory.set(g, el);
    if (!opt.noScroll) ensureVisible(el);
    if (N.onFocus) N.onFocus(el);
  };

  // Sélection perdue (élément disparu) : on repart du contenu, sinon de l'onglet ouvert. Jamais de la Recherche, premier onglet de la barre.
  N.home = function () {
    var a = N.all(), main = document.getElementById('main');
    return a.filter(function (el) { return main.contains(el) && el.getBoundingClientRect().bottom > 0; })[0] || a.filter(function (el) { return el.matches('.tab.active'); })[0] || a[0];
  };

  // Choix géométrique du voisin le plus proche dans la direction demandée.
  N.move = function (dir) {
    var cur = N.current;
    if (!cur || !document.body.contains(cur) || !visible(cur)) { N.focus(N.home()); return; }
    var r = cur.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (dir === 'down' && cur.closest('.search-box')) r = cur.closest('.search-box').getBoundingClientRect(), cx = r.left;      // la barre fait toute la largeur : on descend sur le premier élément, pas au milieu
    var best = null, bestScore = Infinity, curGroup = cur.closest('[data-group]'), fromBar = !!cur.closest('#tabbar'), fromSide = cur.classList.contains('group');
    // D'abord dans la même rangée / grille (rapide), puis dans tout l'écran si on en sort.
    var pick = function (list) { list.forEach(function (el) {
      if (el === cur) return;
      var c = el.getBoundingClientRect(), ex = c.left + c.width / 2, ey = c.top + c.height / 2, major, minor;
      if (dir === 'right') { if (c.left < r.right - 4 && ex <= cx + 4) return; var ov = overlap(r.top, r.bottom, c.top, c.bottom); if (!ov && (fromBar || el.closest('#tabbar') || (fromSide && !el.closest('.grid')))) return; major = c.left - r.right; minor = ov ? 0 : Math.abs(ey - cy); }
      if (dir === 'left') { if (c.right > r.left + 4 && ex >= cx - 4) return; var ov = overlap(r.top, r.bottom, c.top, c.bottom); if (!ov && (fromBar || el.closest('#tabbar'))) return; major = r.left - c.right; minor = ov ? 0 : Math.abs(ey - cy); }
      if (dir === 'down') { if (c.top < r.bottom - 4 && ey <= cy + 4) return; major = c.top - r.bottom; minor = overlap(r.left, r.right, c.left, c.right) ? Math.abs(ex - cx) * 0.02 : Math.abs(ex - cx); }
      if (dir === 'up') { if (c.bottom > r.top + 4 && ey >= cy - 4) return; major = r.top - c.bottom; minor = overlap(r.left, r.right, c.left, c.right) ? Math.abs(ex - cx) * 0.02 : Math.abs(ex - cx); }
      var score = Math.max(major, 0) + minor * 2.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }); };
    if (curGroup) pick(Array.prototype.filter.call(curGroup.querySelectorAll('.focusable'), visible));
    if (!best) pick(N.all());
    if (!best) { if (N.onStuck) N.onStuck(dir, cur); return; }
    // En changeant de rangée, on retrouve la dernière vignette visitée (comme sur tvOS).
    var g = best.closest('[data-group]');
    if (g && g !== curGroup && (dir === 'up' || dir === 'down')) {
      var mem = N.memory.get(g);
      if (mem && g.contains(mem) && visible(mem)) best = mem;
    }
    N.focus(best);
  };
  function overlap(a1, a2, b1, b2) { return Math.min(a2, b2) - Math.max(a1, b1) > 4; }

  function ensureVisible(el) {
    var rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    var p = el.parentElement;
    while (p && p !== document.body) {
      var cs = getComputedStyle(p);
      var r = el.getBoundingClientRect(), pr = p.getBoundingClientRect();
      if (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth) {
        var padX = 5.5 * rem;
        if (r.left < pr.left + padX) p.scrollLeft -= (pr.left + padX - r.left);
        else if (r.right > pr.right - padX) p.scrollLeft += (r.right - pr.right + padX);
      }
      if (/(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight) {
        var top = (p.id === 'main' ? 4 : 1) * rem, bottom = 3 * rem;
        var row = (p.id === 'main' && el.closest('.row')) || el;
        var rr = row.getBoundingClientRect();
        if (el.closest('.hero') || el.closest('#tabbar')) p.scrollTop = 0;
        else if (rr.top < pr.top + top) p.scrollTop -= (pr.top + top - rr.top);
        else if (r.bottom > pr.bottom - bottom) p.scrollTop += (r.bottom - pr.bottom + bottom + 2 * rem);
      }
      p = p.parentElement;
    }
  }

  // Effet de parallaxe : la vignette penche vers la souris, le reflet suit.
  function tilt(e) {
    var el = N.current;
    if (!el || !el.classList.contains('card')) return;
    var art = el.querySelector('.art'); if (!art) return;
    var r = art.getBoundingClientRect();
    var x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (x < -0.2 || x > 1.2 || y < -0.2 || y > 1.2) return;
    art.style.setProperty('--ry', ((x - 0.5) * 10).toFixed(2) + 'deg');
    art.style.setProperty('--rx', ((0.5 - y) * 10).toFixed(2) + 'deg');
    art.querySelector('.sheen') && art.querySelector('.sheen').style.setProperty('--sx', (x * 100) + '%');
    art.querySelector('.sheen') && art.querySelector('.sheen').style.setProperty('--sy', (y * 100) + '%');
  }

  return N;
})();
