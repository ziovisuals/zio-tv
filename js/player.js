// Lecteur robuste :
//  - une seule file d'actions autour du lecteur (jamais deux chargements en même temps)
//  - un chien de garde qui relance si l'image se fige
//  - des relances à délais croissants (1, 2, 4, 8 s…)
//  - buffer court au démarrage, plus long après une coupure
//  - le .ts en secours si le HLS lâche
//  - un écran de debug caché (touche D ou bouton jaune)
var Player = (function () {
  var P = {}, $ = function (id) { return document.getElementById(id); };
  var video, engine = null, engineName = '', session = 0, chain = Promise.resolve();
  var item = null, list = [], idx = 0, cand = 0, tries = 0, recovered = false;
  var retrying = false, userPaused = false, lastT = -1, stallSince = 0, startedAt = 0, playingOnce = false;
  var osdTimer = 0, zapTimer = 0, watchdog = 0, saveTimer = 0, logLines = [], seekAcc = 0, seekTimer = 0;
  var MAX_TRIES = 3, START_TIMEOUT = 20000, STALL_LIMIT = 9000;

  function log(msg) {
    var t = new Date().toLocaleTimeString('fr-FR');
    logLines.push(t + '  ' + msg); if (logLines.length > 14) logLines.shift();
    console.log('[lecteur]', msg);
  }
  // File unique : chaque action attend la fin de la précédente.
  function queue(fn) { chain = chain.then(fn).catch(function (e) { log('erreur file : ' + e.message); }); return chain; }

  P.init = function () {
    video = $('video');
    $('p-back').addEventListener('click', function (e) { e.stopPropagation(); P.close(); });
    $('player').addEventListener('mousemove', function () { if (P.isOpen()) showOSD(); });
    // Souris / pointeur de la télécommande Samsung
    video.addEventListener('click', function () { if (P.isOpen()) showOSD(); });
    $('p-pp').addEventListener('click', function (e) { e.stopPropagation(); togglePause(); showOSD(); });
    $('p-rw').addEventListener('click', function (e) { e.stopPropagation(); seek(-10); showOSD(); });
    $('p-ff').addEventListener('click', function (e) { e.stopPropagation(); seek(10); showOSD(); });
    paintPP();
    $('p-list').addEventListener('click', function (e) { e.stopPropagation(); if (listOpen) closeList(); else openList(); });
    $('p-zap').addEventListener('click', function (e) {
      e.stopPropagation();
      var row = e.target.closest('[data-i]'); if (!row) return;
      closeList(); jump(+row.getAttribute('data-i'));
    });
    document.querySelector('.osd-progress').addEventListener('click', function (e) {
      e.stopPropagation();
      if (!item || item.type === 'live' || !isFinite(video.duration)) return;
      var r = this.getBoundingClientRect();
      video.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * video.duration;
    });
    $('p-osd').addEventListener('click', function (e) {
      if (!P.isOpen() || e.target.closest('button, .osd-bar')) return;
      if (!$('p-message').classList.contains('hidden')) { tries = 0; cand = 0; recovered = false; start(); return; }
      if (item.type === 'live') showOSD(); else togglePause();
    });
    ['playing', 'waiting', 'pause', 'play', 'ended', 'error', 'loadedmetadata', 'timeupdate', 'progress'].forEach(function (ev) {
      video.addEventListener(ev, function () { onVideo(ev); });
    });
  };

  P.isOpen = function () { return !$('player').classList.contains('hidden'); };

  // Ouvre un élément. `items` = la liste pour zapper (chaînes) ou enchaîner (épisodes).
  P.open = function (it, items) {
    list = items && items.length ? items : [it];
    idx = Math.max(0, list.findIndex(function (x) { return x.key === it.key; }));
    $('player').classList.remove('hidden');
    $('tabbar').classList.add('tucked');
    Nav.push(onKey);
    if (!watchdog) watchdog = setInterval(tick, 1000);
    if (!saveTimer) saveTimer = setInterval(saveProgress, 10000);
    load(list[idx]);
  };

  P.close = function () {
    saveProgress();
    session++; retrying = false;
    queue(destroy);
    $('player').classList.add('hidden');
    $('p-debug').classList.add('hidden');
    closeList();
    Nav.pop(onKey);
    clearInterval(watchdog); watchdog = 0; clearInterval(saveTimer); saveTimer = 0;
    if (P.onClose) P.onClose(item);
  };

  function load(it) {
    item = it; cand = 0; tries = 0; recovered = false; userPaused = false;
    if (it.type === 'live') Store.setPref('lastChannel', it.key);
    paintInfo();
    showOSD(true);
    start();
  }

  function start() {
    var my = ++session;
    retrying = false; hideMessage(); spinner(true);
    playingOnce = false; startedAt = Date.now(); lastT = -1; stallSince = 0;
    var url = item.urls[cand];
    log('chargement [' + (cand + 1) + '/' + item.urls.length + '] essai ' + (tries + 1) + ' : ' + short(url));
    queue(function () {
      if (my !== session) return;
      return destroy().then(function () { if (my === session) attach(url, my); });
    });
  }

  function destroy() {
    return new Promise(function (res) {
      try {
        if (engine && engineName === 'hls.js') engine.destroy();
        if (engine && engineName === 'mpegts') { engine.pause(); engine.unload(); engine.detachMediaElement(); engine.destroy(); }
      } catch (e) {}
      engine = null; engineName = '';
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) {}
      setTimeout(res, 50);
    });
  }

  function attach(url, my) {
    var isHls = /\.m3u8(\?|$)|mpegurl|\/\.m3u8/i.test(url), isTs = /\.ts(\?|$)/i.test(url);
    var pref = Store.prefs().engine, resume = resumePos();
    var buf = recovered ? 30 : 8;
    if (isHls && pref !== 'native' && window.Hls && Hls.isSupported()) {
      engineName = 'hls.js';
      engine = new Hls({ maxBufferLength: buf, maxMaxBufferLength: recovered ? 90 : 30, backBufferLength: 30, liveSyncDurationCount: 3,
        enableWorker: true, startPosition: resume || -1, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 3, fragLoadingMaxRetry: 4 });
      engine.on(Hls.Events.ERROR, function (_, d) {
        if (my !== session || !d.fatal) return;
        log('hls fatal : ' + d.type + ' / ' + d.details);
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !engine._recovered) { engine._recovered = true; engine.recoverMediaError(); return; }
        fail(d.details, my);
      });
      engine.loadSource(Sources.wrap(url, item.headers));
      engine.attachMedia(video);
    } else if (isTs && window.mpegts && mpegts.getFeatureList().mseLivePlayback && pref !== 'native') {
      engineName = 'mpegts';
      engine = mpegts.createPlayer({ type: 'mpegts', isLive: item.type === 'live', url: Sources.wrap(url, item.headers) },
        { enableStashBuffer: recovered, stashInitialSize: recovered ? 1024 * 1024 : 128 * 1024, liveBufferLatencyChasing: !recovered, lazyLoad: false });
      engine.on(mpegts.Events.ERROR, function (t, d) { if (my === session) { log('mpegts : ' + t + ' / ' + d); fail(d, my); } });
      engine.attachMediaElement(video);
      engine.load();
    } else {
      engineName = 'natif';
      video.src = item.headers ? Sources.wrap(url, item.headers) : url;
      if (resume) video.addEventListener('loadedmetadata', function once() { video.removeEventListener('loadedmetadata', once); video.currentTime = resume; });
    }
    log('moteur : ' + engineName + ' · buffer ' + buf + ' s');
    var p = video.play(); if (p && p.catch) p.catch(function (e) { if (e.name === 'NotAllowedError') { video.muted = true; video.play().catch(function () {}); } });
  }

  // Relance à délai croissant ; après 3 échecs on passe à l'URL de secours (.ts), puis on abandonne.
  function fail(reason, my) {
    if (my !== undefined && my !== session) return;
    if (retrying) return;
    var failed = session; session++;
    retrying = true;
    tries++; recovered = true;
    if (tries >= MAX_TRIES && cand < item.urls.length - 1) { cand++; tries = 0; log('passage au flux de secours'); }
    else if (tries >= MAX_TRIES) {
      spinner(false);
      log('abandon : ' + reason);
      queue(destroy);
      return message('<b>Flux indisponible</b>' + esc(humanReason(reason)) + '<br><small>OK pour réessayer · Retour pour quitter</small>');
    }
    var delay = Math.min(1000 * Math.pow(2, tries - 1), 16000);
    log('relance dans ' + delay / 1000 + ' s (' + reason + ')');
    spinner(true);
    setTimeout(function () { if (session === failed + 1 && P.isOpen()) start(); }, delay);
  }
  function humanReason(r) {
    r = String(r || '');
    if (/manifestLoad|NetworkError|HTTP|network|IOError/i.test(r)) return 'Le serveur ne répond pas pour cette chaîne.';
    if (/figée|stall/i.test(r)) return 'L’image s’est figée plusieurs fois.';
    if (/démarrage/i.test(r)) return 'Le flux ne démarre pas.';
    return 'Format non pris en charge ou flux coupé.';
  }

  function onVideo(ev) {
    if (ev === 'playing') { spinner(false); hideMessage(); if (!playingOnce) { playingOnce = true; log('lecture en ' + ((Date.now() - startedAt) / 1000).toFixed(1) + ' s'); } tries = 0; showOSD(); }
    if (ev === 'waiting') spinner(true);
    if (ev === 'pause' || ev === 'play' || ev === 'playing') paintPP();
    if (ev === 'pause' || ev === 'play') showOSD(true);
    if (ev === 'error' && engineName === 'natif') fail('erreur média ' + (video.error && video.error.code));
    if (ev === 'ended') {
      if (item.type === 'live') return fail('fin de flux inattendue');
      Store.saveProgress(item, 0, video.duration || 0);
      if (item.type === 'episode' && idx < list.length - 1) { idx++; load(list[idx]); } else P.close();
    }
    if (ev === 'timeupdate' || ev === 'progress') paintBar();
  }

  // Chien de garde : image figée ou démarrage trop long -> relance.
  function tick() {
    if (!P.isOpen() || !item) return;
    if (retrying) { paintDebug(); return; }
    var now = Date.now();
    if (!playingOnce && !userPaused && now - startedAt > START_TIMEOUT && $('p-message').classList.contains('hidden')) { fail('démarrage trop long'); return; }
    if (playingOnce && !userPaused && !video.paused) {
      if (video.currentTime === lastT) { if (!stallSince) stallSince = now; else if (now - stallSince > STALL_LIMIT) { stallSince = 0; fail('image figée'); return; } }
      else stallSince = 0;
    }
    lastT = video.currentTime;
    paintBar(); paintDebug();
  }

  // ---------- Télécommande ----------
  function onKey(a) {
    var live = item && item.type === 'live';
    if (listOpen) return listKey(a);
    if (!$('p-message').classList.contains('hidden') && a === 'ok') { tries = 0; cand = 0; recovered = false; start(); return true; }
    showOSD();
    if (/^n\d$/.test(a)) {
      var n = +a[1];
      if (!live) { if (isFinite(video.duration)) video.currentTime = video.duration * n / 10; return true; }
      if (n === 0 && !numBuf) { if (prevIdx >= 0 && prevIdx < list.length) jump(prevIdx); return true; }
      numBuf += n; showPanel('<div class="cur">Chaîne ' + numBuf + '_</div>');
      clearTimeout(numTimer);
      numTimer = setTimeout(function () { var k = +numBuf - 1; numBuf = ''; if (k >= 0 && k < list.length) jump(k); else UI.toast('Pas de chaîne n° ' + (k + 1)); }, 1400);
      return true;
    }
    if (live && a === 'left') { openList(); return true; }
    switch (a) {
      case 'back': P.close(); return true;
      case 'ok': if (live) { toggleOSD(); } else togglePause(); return true;
      case 'playpause': case 'play': case 'pause': togglePause(); return true;
      case 'stop': P.close(); return true;
      case 'left': case 'rw': if (!live) seek(a === 'rw' ? -30 : -10); return true;
      case 'right': case 'ff': if (!live) seek(a === 'ff' ? 30 : 10); return true;
      case 'up': case 'chup': if (live || a === 'chup') zap(-1); return true;
      case 'down': case 'chdown': if (live || a === 'chdown') zap(1); return true;
      case 'debug': case 'yellow': $('p-debug').classList.toggle('hidden'); paintDebug(); return true;
      case 'fav': case 'red': var on = Store.toggleFav(item); UI.toast(on ? 'Ajouté à Ma liste' : 'Retiré de Ma liste'); return true;
      case 'info': toggleOSD(); return true;
    }
    return true;
  }

  function paintPP() {
    $('p-pp').innerHTML = video.paused
      ? '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 4.5v15l13-7.5z"/></svg>'
      : '<svg viewBox="0 0 24 24"><rect x="6" y="4.5" width="4" height="15" rx="1.2" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1.2" fill="currentColor"/></svg>';
  }
  function togglePause() {
    if (video.paused) { userPaused = false; video.play().catch(function () {}); }
    else { userPaused = true; video.pause(); }
  }
  // Les appuis répétés s'additionnent (10 s, 20 s, 30 s…) avant d'être appliqués.
  function seek(s) {
    if (!isFinite(video.duration)) return;
    seekAcc += s;
    clearTimeout(seekTimer);
    paintBar(Math.max(0, Math.min(video.duration - 1, video.currentTime + seekAcc)));
    seekTimer = setTimeout(function () {
      video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + seekAcc)); seekAcc = 0;
    }, 450);
  }
  function zap(d) {
    if (list.length < 2) return;
    jump((idx + d + list.length) % list.length);
  }
  function jump(k) {
    if (k === idx) return;
    prevIdx = idx; idx = k;
    saveProgress();
    load(list[idx]);
    showPanel(around(idx, 2));
  }
  function around(center, span) {
    var html = '';
    for (var k = -span; k <= span; k++) {
      var i = center + k; if (list.length <= span * 2) { if (i < 0 || i >= list.length) continue; } else i = (i + list.length) % list.length;
      var c = list[i];
      html += '<div data-i="' + i + '" class="' + (k === 0 ? 'cur' : '') + '"><span style="opacity:.5;min-width:2.2rem">' + (i + 1) + '</span>' +
        (c.logo ? '<img src="' + esc(c.logo) + '" onerror="this.remove()">' : '') + esc(c.name) + '</div>';
    }
    return html;
  }
  function showPanel(html, stay) {
    $('p-zap').innerHTML = html; $('p-zap').classList.remove('hidden');
    clearTimeout(zapTimer);
    if (!stay) zapTimer = setTimeout(function () { $('p-zap').classList.add('hidden'); }, 2500);
  }
  // ◀ en direct : liste des chaînes à parcourir sans couper l'image.
  var listOpen = false, listSel = 0, prevIdx = -1, numBuf = '', numTimer = 0;
  function openList() { listOpen = true; listSel = idx; showPanel(around(listSel, 4), true); }
  function closeList() { listOpen = false; $('p-zap').classList.add('hidden'); }
  function listKey(a) {
    if (a === 'up' || a === 'down') { listSel = (listSel + (a === 'up' ? -1 : 1) + list.length) % list.length; showPanel(around(listSel, 4), true); }
    else if (a === 'ok') { closeList(); jump(listSel); }
    else if (a === 'back' || a === 'left' || a === 'right') closeList();
    return true;
  }

  // ---------- Affichage ----------
  function showOSD(stay) {
    $('p-osd').classList.remove('off');
    clearTimeout(osdTimer);
    if (!stay || !video.paused) osdTimer = setTimeout(function () { if (!video.paused) $('p-osd').classList.add('off'); }, 4000);
  }
  function toggleOSD() { var o = $('p-osd'); if (o.classList.contains('off')) showOSD(); else o.classList.add('off'); }

  function paintInfo() {
    var live = item.type === 'live';
    $('p-title').textContent = item.name;
    $('p-sub').textContent = live ? (item.group || 'Direct') : item.type === 'episode' ? (item.seriesName || 'Série') : 'Film';
    $('p-logo').innerHTML = ''; $('p-logo').style.backgroundImage = '';
    if (item.logo) { $('p-logo').style.backgroundImage = 'url("' + item.logo.replace(/"/g, '%22') + '")'; $('p-logo').innerHTML = '&nbsp;'; }
    $('p-live').classList.toggle('hidden', !live);
    $('p-list').classList.toggle('hidden', !live || list.length < 2);
    $('p-rw').classList.toggle('hidden', live); $('p-ff').classList.toggle('hidden', live);
    $('p-hint').textContent = live ? '▲ ▼ zapper · ◀ liste des chaînes · 0 chaîne précédente · chiffres = n° de chaîne · D debug' : '◀ ▶ reculer / avancer · OK pause · 0–9 aller à 0–90 % · D debug';
    $('p-epg').textContent = '';
    if (live) {
      var it = item;
      Sources.nowNext(item).then(function (ep) {
        if (it !== item || !ep.length) return;
        var f = function (d) { return new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); };
        $('p-epg').textContent = 'Maintenant : ' + ep[0].title + ' (' + f(ep[0].start) + '–' + f(ep[0].end) + ')' + (ep[1] ? '   ·   Ensuite : ' + ep[1].title : '');
      });
    }
  }

  function paintBar(preview) {
    var live = item && item.type === 'live', d = video.duration, t = preview != null ? preview : video.currentTime;
    var b = 0; try { if (video.buffered.length) b = video.buffered.end(video.buffered.length - 1); } catch (e) {}
    if (live || !isFinite(d) || !d) {
      $('p-progress').style.width = '100%'; $('p-buffer').style.width = '100%'; $('p-knob').style.left = '100%';
      $('p-cur').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); $('p-dur').textContent = '';
      return;
    }
    $('p-progress').style.width = (t / d * 100) + '%'; $('p-knob').style.left = (t / d * 100) + '%';
    $('p-buffer').style.width = Math.min(100, b / d * 100) + '%';
    $('p-cur').textContent = fmt(t); $('p-dur').textContent = '-' + fmt(d - t);
  }

  function paintDebug() {
    var el = $('p-debug'); if (el.classList.contains('hidden') || !item) return;
    var ahead = 0; try { for (var i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= video.currentTime && video.buffered.end(i) >= video.currentTime) ahead = video.buffered.end(i) - video.currentTime; } catch (e) {}
    var q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : {};
    var lvl = engine && engineName === 'hls.js' && engine.levels && engine.levels[engine.currentLevel];
    el.textContent = [
      'ZIO TV · DEBUG', '',
      'élément   ' + item.name + ' (' + item.type + ')',
      'url       ' + short(item.urls[cand]) + '  [' + (cand + 1) + '/' + item.urls.length + ']',
      'proxy     ' + (Sources.useProxy ? 'oui' : 'non') + '   moteur ' + (engineName || '-'),
      'image     ' + (video.videoWidth ? video.videoWidth + '×' + video.videoHeight : '-') + (lvl ? '   ' + Math.round(lvl.bitrate / 1000) + ' kb/s' : ''),
      'buffer    ' + ahead.toFixed(1) + ' s   état ' + video.readyState + (video.paused ? ' (pause)' : ''),
      'relances  ' + tries + '   mode ' + (recovered ? 'buffer long' : 'buffer court'),
      'images perdues ' + (q.droppedVideoFrames || 0) + ' / ' + (q.totalVideoFrames || 0),
      '', 'journal'
    ].concat(logLines).join('\n');
  }

  function resumePos() {
    if (item.type === 'live') return 0;
    var h = Store.progress(item.key);
    return h && h.pos > 15 ? h.pos : 0;
  }
  function saveProgress() {
    if (!item || item.type === 'live' || !playingOnce) return;
    if (isFinite(video.duration) && video.currentTime > 5) Store.saveProgress(item, video.currentTime, video.duration);
  }

  function spinner(on) { $('p-spinner').classList.toggle('hidden', !on); }
  function message(html) { $('p-message').innerHTML = html; $('p-message').classList.remove('hidden'); showOSD(true); }
  function hideMessage() { $('p-message').classList.add('hidden'); }
  function fmt(s) { s = Math.max(0, Math.floor(s)); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); }
  function short(u) { return String(u || '').replace(/\/\/([^/]+)\/(live|movie|series)\/[^/]+\/[^/]+\//, '//$1/$2/•••/•••/').slice(0, 110); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  return P;
})();
