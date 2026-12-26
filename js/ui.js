// Briques d'interface : vignettes, rangées, Top Shelf, notifications.
var UI = (function () {
  var U = { items: new WeakMap() };

  U.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  U.el = function (tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

  // Dégradé stable tiré du nom, pour les éléments sans image.
  U.tint = function (name) {
    var h = 0; name = String(name || ''); for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    var a = h % 360, b = (a + 40 + (h >> 8) % 60) % 360;
    return 'linear-gradient(135deg, hsl(' + a + ' 55% 38%), hsl(' + b + ' 60% 18%))';
  };

  // Images TMDB à la taille d'affichage (beaucoup plus légères à charger et décoder sur TV).
  U.sized = function (url, w) {
    var u = String(url || '').replace(/(image\.tmdb\.org\/t\/p\/)(w\d+(_and_h\d+_bestv2)?|original)\//, '$1' + w + '/');
    // Affiches IMDb/Amazon : « ..._V1_SL1024_.jpg » -> taille demandée
    var px = w === 'original' ? 1920 : parseInt(w.slice(1), 10) || 780;
    return u.replace(/(\/images\/M\/[^.]+\._V1_)[^.]*(\.jpg)$/i, '$1SX' + px + '$2');
  };
  U.name = function (it) { return it.type === 'live' ? Sources.shortGroup(it.name) : Sources.title(it.name); };
  U.image = function (it) { return it.backdrop || it.poster || it.logo || ''; };

  // variant : 'wide' (16/9), 'poster' (2/3), 'square' (logo de chaîne)
  U.card = function (it, variant, onOpen, sub) {
    variant = variant || 'wide';
    var c = U.el('div', 'card focusable ' + variant);
    var art = U.el('div', 'art');
    art.style.background = U.tint(it.name);
    var img = variant === 'square' ? it.logo : variant === 'poster' ? U.sized(it.poster || it.logo, 'w342') : U.sized(it.backdrop || it.poster || it.logo, 'w780');
    var nm = U.name(it);
    var fb = U.el('div', 'fallback', U.esc(variant === 'square' ? initials(nm) : nm));
    art.appendChild(fb);
    if (img) {
      var im = new Image(); im.loading = 'lazy'; im.decoding = 'async'; im.alt = '';
      im.onload = function () { fb.remove(); if (variant === 'square') art.style.background = 'rgba(255,255,255,.07)'; };
      im.onerror = function () { im.remove(); };
      im.src = img; art.insertBefore(im, fb);
    }
    if (it.type === 'live' && variant !== 'square') art.appendChild(U.el('div', 'badge', 'DIRECT'));
    if (Store.isFav(it.key)) art.appendChild(U.el('div', 'fav', '★'));
    var h = Store.progress(it.key);
    if (h && h.dur && h.pos > 0) { var bar = U.el('div', 'bar'); bar.innerHTML = '<i style="width:' + Math.min(100, h.pos / h.dur * 100) + '%"></i>'; art.appendChild(bar); art.classList.add('has-bar'); }
    // Vignette large : titre posé sur l'image, comme les épisodes sur Apple TV.
    if (variant === 'wide') art.appendChild(U.el('div', 'cap', '<small>' + U.esc(sub || kindLabel(it)) + '</small><b>' + U.esc(nm) + '</b>'));
    art.appendChild(U.el('div', 'sheen'));
    c.appendChild(art);
    c.appendChild(U.el('div', 'card-label', U.esc(nm) + (sub ? '<small>' + U.esc(sub) + '</small>' : '')));
    U.items.set(c, it); c.setAttribute('data-key', it.key);
    c.addEventListener('click', function () { onOpen(it); });
    return c;
  };
  function kindLabel(it) { return it.type === 'live' ? (Sources.shortGroup(it.group || '') || 'Direct') : it.type === 'episode' ? (it.seriesName || 'Épisode') : it.type === 'series' ? 'Série' : 'Film'; }
  function initials(n) { return String(n || '?').replace(/\b(HD|FHD|UHD|4K|SD|FR|\|.*?\|)\b/gi, '').trim().split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase(); }

  U.row = function (title, items, variant, onOpen, opts) {
    opts = opts || {};
    var r = U.el('section', 'row');
    r.appendChild(U.el('h2', 'row-title', U.esc(title) + (opts.count ? ' <small>' + opts.count + '</small>' : '')));
    var shelf = U.el('div', 'shelf'); shelf.setAttribute('data-group', 'row:' + title);
    var put = function (list) { list.forEach(function (it) { shelf.appendChild(U.card(it, variant, onOpen, opts.sub ? opts.sub(it) : '')); }); };
    if (!opts.grow) put(items.slice(0, opts.max || (document.documentElement.classList.contains('lite') ? 18 : 40)));
    else {
      // Longue rangée : une douzaine de vignettes, les suivantes à mesure qu'on avance.
      var n = 0, more = function (k) { put(items.slice(n, n + k)); n = Math.min(items.length, n + k); };
      more(Math.max(14, (opts.upto || 0) + 6));      // `upto` : vignette à retrouver, même loin dans la rangée
      shelf.addEventListener('scroll', function () { if (n < items.length && shelf.scrollLeft + shelf.clientWidth * 2 > shelf.scrollWidth) more(10); });
      // Liste mise à jour pendant qu'on la regarde : rien ne bouge si les vignettes affichées sont les mêmes. Faux = rangée à refaire.
      r.update = function (list, count) {
        for (var i = 0; i < n; i++) if (!list[i] || list[i].key !== items[i].key) return false;
        items = list; if (n < 14) more(14 - n);
        r.querySelector('.row-title small') ? r.querySelector('.row-title small').textContent = count : 0; return true;
      };
    }
    r.appendChild(shelf);
    return r;
  };

  // Top Shelf plein écran : image en fond, titre, infos, bouton Lire blanc et boutons ronds.
  var ICON = {
    play: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 4.5v15l13-7.5z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="1.6" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" d="M12 11v7"/></svg>'
  };
  U.icon = ICON;
  // Qualité devinée depuis le nom (« TF1 FHD », « Film 4K »…)
  U.quality = function (it) { var m = /\b(4K|UHD|FHD|HD|SD)\b/i.exec(it.name || ''); return m ? m[1].toUpperCase() : ''; };

  U.hero = function (items, onPlay, onInfo) {
    var h = U.el('section', 'hero'), i = 0, timer;
    var url = function (u) { return 'url("' + String(u).replace(/"/g, '%22') + '")'; };
    // Image de fond : la grande image du film si on l'a ; sinon l'affiche posée à droite ; sinon le logo.
    function paintSlide(s, it) {
      var old = s.querySelector('.hero-poster'); if (old) old.remove();
      s.classList.remove('poster');
      if (it.backdrop) {
        var big = U.sized(it.backdrop, 'original'), probe = new Image();
        probe.onload = function () {
          if (probe.naturalHeight > probe.naturalWidth * 0.8) paintSlide(s, Object.assign({}, it, { backdrop: '', poster: it.poster || it.backdrop }));
          else s.style.background = 'center 22% / cover no-repeat ' + url(big) + ', ' + U.tint(it.name);
        };
        probe.src = big; s.style.background = U.tint(it.name);
        return;
      }
      if (it.poster && it.type !== 'live') {
        s.classList.add('poster'); s.style.background = U.tint(it.name);
        var im = new Image(); im.className = 'hero-poster'; im.alt = ''; im.decoding = 'async'; im.onerror = function () { im.remove(); }; im.src = U.sized(it.poster, 'w780'); s.appendChild(im);
        return;
      }
      var img = it.logo || it.poster;
      s.style.background = img ? '74% 44% / 26rem no-repeat ' + url(img) + ', ' + U.tint(it.name) : U.tint(it.name);
    }
    var slides = items.map(function (it, k) {
      var s = U.el('div', 'hero-slide' + (k === 0 ? ' on' : ''));
      paintSlide(s, it); h.appendChild(s); return s;
    });
    // Les films n'ont souvent qu'une affiche dans la liste : on va chercher le fond, le résumé, l'année…
    var asked = {};
    function enrich(k) {
      var it = items[k];
      if (!it || asked[k] || it.type !== 'movie' || !Sources.movieInfo || (it.plot && it.backdrop)) return;
      asked[k] = 1;
      Sources.movieInfo(it).then(function (full) {
        if (!document.body.contains(h)) return;
        items[k] = full;
        if (full.backdrop !== it.backdrop) paintSlide(slides[k], full);
        if (i === k) paintInfo(k, true);
      });
    }
    var info = U.el('div', 'hero-info');
    info.innerHTML = '<div class="hero-kicker"></div><div class="hero-title"></div><div class="hero-meta"></div><div class="hero-text"></div>';
    var row = U.el('div', 'btn-row'); row.setAttribute('data-group', 'hero');
    var play = U.el('button', 'btn primary focusable', ICON.play + '<span>Lire</span>');
    var fav = U.el('button', 'btn round focusable');
    var more = U.el('button', 'btn round focusable', ICON.info);
    play.onclick = function () { onPlay(items[i]); };
    more.onclick = function () { onInfo(items[i]); };
    fav.onclick = function () { var on = Store.toggleFav(items[i]); paintFav(); U.toast(on ? 'Ajouté à Ma liste' : 'Retiré de Ma liste'); };
    row.appendChild(play); row.appendChild(fav); if (onInfo) row.appendChild(more);
    info.appendChild(row); h.appendChild(info);
    var dots = U.el('div', 'hero-dots'); if (items.length > 1) items.forEach(function () { dots.appendChild(U.el('i')); }); h.appendChild(dots);
    function paintFav() { var on = Store.isFav(items[i].key); fav.innerHTML = on ? ICON.check : ICON.plus; fav.title = on ? 'Dans Ma liste' : 'Ajouter à Ma liste'; }
    function show(k) {
      i = k;
      slides.forEach(function (s, n) { s.classList.toggle('on', n === k); });
      dots.querySelectorAll('i').forEach(function (d, n) { d.classList.toggle('on', n === k); });
      paintInfo(k);
      enrich(k); enrich((k + 1) % items.length);
    }
    function paintInfo(k, quiet) {
      var it = items[k], live = it.type === 'live';
      info.querySelector('.hero-kicker').innerHTML = live ? '<span class="dot"></span>En direct' : it.type === 'series' ? 'Série' : it.type === 'episode' ? 'Reprendre' : 'Film';
      info.querySelector('.hero-title').textContent = U.name(it);
      var meta = [live ? Sources.shortGroup(it.group || '') : '', it.genre, it.year || Sources.yearOf(it.name), it.duration].filter(Boolean).map(U.esc);
      var q = U.quality(it), tags = (live ? '<span class="tag live">DIRECT</span>' : '') + (q ? '<span class="tag">' + q + '</span>' : '');
      info.querySelector('.hero-meta').innerHTML = meta.join('<span class="sep">·</span>') + (tags ? ' ' + tags : '');
      info.querySelector('.hero-text').textContent = it.plot || (live ? 'Reprends la chaîne là où tu l’avais laissée.' : '');
      play.querySelector('span').textContent = live ? 'Regarder' : it.type === 'series' ? 'Voir la série' : 'Lire';
      more.style.display = live || it.type === 'episode' ? 'none' : '';
      paintFav();
      if (!quiet) { info.classList.remove('in'); void info.offsetWidth; info.classList.add('in'); }
    }
    show(0);
    if (items.length > 1) timer = setInterval(function () { if (!document.body.contains(h)) return clearInterval(timer); if (!h.contains(Nav.current)) show((i + 1) % items.length); }, 8000);
    return h;
  };

  var toastTimer;
  U.toast = function (msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 2400);
  };

  // Le fond d'ambiance prend la couleur de ce qui est sélectionné.
  var ambTimer;
  U.ambient = function (it) {
    clearTimeout(ambTimer);
    if (document.documentElement.classList.contains('lite')) return;
    ambTimer = setTimeout(function () {
      var a = document.getElementById('ambient'), img = it && U.image(it);
      a.style.background = img ? 'center / cover no-repeat url("' + String(img).replace(/"/g, '%22') + '"), ' + U.tint(it.name) : (it ? U.tint(it.name) : 'none');
    }, 180);
  };

  return U;
})();
