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
  var item = null, list = [], idx = 0, cand = 0, tries = 0, recovered = false, native = false;
  // Ce qui a marché pour chaque chaîne (flux n°, lecteur intégré ou non) : le zapping suivant part directement dessus.
  var WIN = {}; try { WIN = JSON.parse(localStorage.getItem('ziotv.win') || '{}'); } catch (e) {}
  function remember() { if (!item) return; WIN[item.key] = { c: cand, n: native ? 1 : 0 }; var k = Object.keys(WIN); if (k.length > 400) delete WIN[k[0]]; try { localStorage.setItem('ziotv.win', JSON.stringify(WIN)); } catch (e) {} }
  var retrying = false, userPaused = false, lastT = -1, stallSince = 0, startedAt = 0, playingOnce = false;
  var osdTimer = 0, zapTimer = 0, watchdog = 0, saveTimer = 0, logLines = [], seekAcc = 0, seekTimer = 0;
  var MAX_TRIES = 3, START_TIMEOUT = 20000, STALL_LIMIT = 9000, REVIVE = 10000;
  var hadPlayed = false, keepPos = 0, reviveTimer = 0, revives = 0;

  function log(msg) {
    var t = new Date().toLocaleTimeString('fr-FR');
    logLines.push(t + '  ' + msg); if (logLines.length > 14) logLines.shift();
    console.log('[lecteur]', msg);
  }
  // File unique : chaque action attend la fin de la précédente.
  function queue(fn) { chain = chain.then(fn).catch(function (e) { log('erreur file : ' + e.message); }); return chain; }

  P.init = function () {
    video = (window.FireTV && FireTV.video) || $('video');
    $('p-back').addEventListener('click', function (e) { e.stopPropagation(); P.close(); });
    $('player').addEventListener('mousemove', function () { if (P.isOpen()) showOSD(); });
    // Souris / pointeur de la télécommande Samsung
    video.addEventListener('click', function () { if (P.isOpen()) showOSD(); });
    $('p-pp').addEventListener('click', function (e) { e.stopPropagation(); togglePause(); showOSD(); });
    $('p-rw').addEventListener('click', function (e) { e.stopPropagation(); seek(-10); showOSD(); });
    $('p-ff').addEventListener('click', function (e) { e.stopPropagation(); seek(10); showOSD(); });
    paintPP();
    video.style.objectFit = Store.prefs().fit || 'contain';
    $('p-optsbtn').addEventListener('click', function (e) { e.stopPropagation(); if (optsOpen) closeOpts(); else openOpts(); });
    $('p-opts').addEventListener('click', function (e) {
      e.stopPropagation();
      var row = e.target.closest('[data-o]'); if (!row) return;
      optSel = +row.getAttribute('data-o'); change(e.target.closest('.prev') ? -1 : 1);
    });
    $('p-next').addEventListener('click', function (e) { e.stopPropagation(); goNext(); });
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
      if (!$('p-message').classList.contains('hidden')) { tries = 0; cand = 0; native = false; recovered = false; start(); return; }
      if (item.type === 'live') showOSD(); else togglePause();
    });
    // Le réseau revient : on relance tout de suite, sans attendre un appui sur OK.
    window.addEventListener('online', function () { if (P.isOpen() && failedNet) { revives = 0; revive(500); } });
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
    Nav.pop(onKey); Nav.push(onKey);
    if (!watchdog) watchdog = setInterval(tick, 1000);
    if (!saveTimer) saveTimer = setInterval(saveProgress, 10000);
    load(list[idx]);
  };

  // Liste arrivée après coup (épisodes de la saison chargés pendant que la lecture démarre).
  P.setList = function (items, key) {
    if (!items || !items.length || !item || item.key !== key) return;
    var k = items.findIndex(function (x) { return x.key === key; }); if (k < 0) return;
    list = items; idx = k;
  };

  P.close = function () {
    saveProgress();
    session++; retrying = false; calm();
    clearTimeout(numTimer); numBuf = ''; clearTimeout(seekTimer); seekAcc = 0;   // rien ne doit repartir une fois le lecteur fermé
    queue(destroy);
    $('player').classList.add('hidden');
    $('p-debug').classList.add('hidden');
    closeList(); closeOpts(); setSleep(0);
    $('p-next').classList.add('hidden');
    Nav.pop(onKey);
    clearInterval(watchdog); watchdog = 0; clearInterval(saveTimer); saveTimer = 0;
    if (P.onClose) P.onClose(item);
  };

  function load(it) {
    nextDismissed = false; $('p-next').classList.add('hidden');
    calm(); hadPlayed = false; keepPos = 0; revives = 0;
    it = Sources.current(it); clearTimeout(seekTimer); seekAcc = 0;
    item = it; cand = 0; tries = 0; recovered = false; userPaused = false; native = false;
    var w = WIN[it.key]; if (w && w.c < (it.urls || []).length) { cand = w.c; native = !!w.n; }
    if (it.type === 'live') Store.setPref('lastChannel', it.key);
    paintInfo();
    showOSD(true);
    start();
  }

  function start() {
    var my = ++session;
    calm();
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
    if (native || video.isNative) pref = 'native';
    if (isHls && pref !== 'native' && window.Hls && Hls.isSupported()) {
      engineName = 'hls.js';
      engine = new Hls({ maxBufferLength: buf, maxMaxBufferLength: recovered ? 90 : 30, backBufferLength: 30, liveSyncDurationCount: 3,
        enableWorker: true, startPosition: resume || -1, manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 3, fragLoadingMaxRetry: 4 });
      engine.on(Hls.Events.ERROR, function (_, d) {
        if (my !== session || !d.fatal) return;
        log('hls fatal : ' + d.type + ' / ' + d.details);
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !engine._recovered && !/fragParsing|Codec/i.test(d.details)) { engine._recovered = true; engine.recoverMediaError(); return; }
        fail(d.details, my);
      });
      engine.on(Hls.Events.AUDIO_TRACKS_UPDATED, function () { if (my === session) applyTrackPrefs(); });
      engine.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, function () { if (my === session) applyTrackPrefs(); });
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
      if (video.isNative) { video.headers = item.headers; video.live = item.type === 'live'; }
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
    var failed = session, wasPlaying = playingOnce; session++;
    // Position au moment de la coupure : la relance repart de là, pas de la dernière sauvegarde.
    if (wasPlaying && item.type !== 'live' && video.currentTime > 5) { keepPos = video.currentTime; saveProgress(); }
    retrying = true;
    tries++; recovered = true;
    // Format que le lecteur logiciel ne sait pas lire (souvent HEVC / 4K) : inutile d'insister,
    // on passe tout de suite au lecteur intégré de la TV, puis au flux suivant.
    var codec = /fragParsing|bufferAddCodec|bufferAppend|codec|demux|unsupported|Unsupported|MEDIA_ERR_SRC|erreur média 4/i.test(String(reason));
    if (codec && !native && !video.isNative) { native = true; tries = 0; log('format non lu par ' + engineName + ' : lecteur intégré'); return later(0); }
    if (codec && (native || video.isNative) && cand < item.urls.length - 1) { cand++; native = false; tries = 0; log('passage au flux de secours'); return later(0); }
    // Le lecteur Android a déjà réessayé de son côté : un seul échec suffit pour passer au lien de secours,
    // sauf si l'image marchait encore il y a un instant (petite coupure) : on redonne d'abord sa chance au même lien.
    if (tries >= (video.isNative && !wasPlaying ? 1 : MAX_TRIES) && cand < item.urls.length - 1) { cand++; tries = 0; native = false; log('passage au flux de secours'); }
    else if (tries >= MAX_TRIES) {
      spinner(false);
      log('abandon : ' + reason);
      queue(destroy);
      // Coupure de réseau ou de serveur pendant qu'on regardait : on réessaie tout seul, 5 min au plus.
      failedNet = !codec && (hadPlayed || navigator.onLine === false);
      var auto = failedNet && revives < 12; if (auto) revive(REVIVE);
      return message('<b>' + (failedNet ? 'Connexion perdue' : 'Flux indisponible') + '</b>' + esc(humanReason(reason)) + '<br><small>' + (auto ? 'Nouvel essai automatique · ' : '') + 'OK pour réessayer · Retour pour quitter</small>');
    }
    var delay = Math.min(1000 * Math.pow(2, tries - 1), 16000);
    log('relance dans ' + delay / 1000 + ' s (' + reason + ')');
    later(delay);
    function later(ms) { spinner(true); setTimeout(function () { if (session === failed + 1 && P.isOpen()) start(); }, ms); }
  }
  var failedNet = false;
  function calm() { clearTimeout(reviveTimer); failedNet = false; }
  function revive(ms) {
    var my = session; clearTimeout(reviveTimer);
    reviveTimer = setTimeout(function () { if (my !== session || !P.isOpen()) return; revives++; tries = 0; cand = 0; native = false; log('nouvel essai automatique ' + revives); start(); }, ms);
  }
  function humanReason(r) {
    if (navigator.onLine === false) return 'Pas de connexion internet.';
    r = String(r || '');
    // Lecteur Android : la raison exacte, avec son code (à lire sur une photo de l'écran).
    var c = (/ERROR_CODE_(\w+)/.exec(r) || [])[1];
    if (c) return (/BAD_HTTP_STATUS/.test(c) ? 'Le serveur refuse cette chaîne : abonnement déjà utilisé sur un autre appareil, ou chaîne coupée.' :
      /NETWORK_CONNECTION/.test(c) ? 'Le serveur des chaînes est injoignable depuis ce réseau.' : /^IO_/.test(c) ? 'Le serveur n’envoie pas la vidéo.' :
      /^(DECOD|PARSING)/.test(c) ? 'Cet appareil n’arrive pas à lire ce format.' : 'Le flux s’est arrêté.') + ' (' + c.toLowerCase().replace(/_/g, ' ') + ')';
    if (/manifestLoad|NetworkError|HTTP|network|IOError/i.test(r)) return 'Le serveur ne répond pas pour cette chaîne.';
    if (/figée|stall/i.test(r)) return 'L’image s’est figée plusieurs fois.';
    if (/démarrage/i.test(r)) return 'Le flux ne démarre pas.';
    return 'Format non pris en charge ou flux coupé.';
  }

  function onVideo(ev) {
    if (ev === 'playing') { spinner(false); hideMessage(); if (!playingOnce) { playingOnce = true; hadPlayed = true; revives = 0; remember(); if (item.type === 'live') Store.saveProgress(item, 0, 0); log('lecture en ' + ((Date.now() - startedAt) / 1000).toFixed(1) + ' s' + (native ? ' (lecteur intégré)' : '')); } tries = 0; showOSD(); }
    if (ev === 'waiting') spinner(true);
    if (ev === 'pause' || ev === 'play' || ev === 'playing') paintPP();
    if (ev === 'pause' || ev === 'play') showOSD(true);
    if (ev === 'error' && engineName === 'natif') fail('erreur média ' + (video.error && video.error.code) + (video.isNative ? ' ' + video.error.message : ''));
    if (ev === 'ended') {
      if (item.type === 'live') return fail('fin de flux inattendue');
      if (item.type !== 'replay') Store.saveProgress(item, 0, video.duration || 0);
      if (item.type === 'episode' && idx < list.length - 1) { idx++; load(list[idx]); } else P.close();
    }
    if (ev === 'loadedmetadata') applyTrackPrefs();
    if (ev === 'timeupdate' || ev === 'progress') { paintBar(); paintNext(); }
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
    if (optsOpen) return optsKey(a);
    if (nextVisible()) {
      if (a === 'ok') { goNext(); return true; }
      if (a === 'back') { nextDismissed = true; $('p-next').classList.add('hidden'); return true; }
    }
    if (a === 'blue' || a === 'options' || (live && a === 'right') || (!live && a === 'down')) { openOpts(); return true; }
    if (!$('p-message').classList.contains('hidden') && a === 'ok') { tries = 0; cand = 0; native = false; recovered = false; start(); return true; }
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


  // ---------- Options : audio, sous-titres, qualité, format, arrêt auto ----------
  var optsOpen = false, optSel = 0, sleepIdx = 0, sleepTimer = 0;
  var FITS = [['contain', 'Ajusté'], ['cover', 'Remplir l’écran'], ['fill', 'Étiré']];
  var SLEEP = [[0, 'Désactivé'], [30, '30 min'], [60, '1 h'], [90, '1 h 30'], [120, '2 h']];
  var LANGS = { fr: 'Français', fre: 'Français', fra: 'Français', en: 'Anglais', eng: 'Anglais', es: 'Espagnol', spa: 'Espagnol', de: 'Allemand', ger: 'Allemand', deu: 'Allemand',
    it: 'Italien', ita: 'Italien', ar: 'Arabe', ara: 'Arabe', pt: 'Portugais', por: 'Portugais', nl: 'Néerlandais', tr: 'Turc', tur: 'Turc', ja: 'Japonais', jpn: 'Japonais' };
  function langName(t, n) {
    var l = String(t.lang || t.language || '').toLowerCase(), name = t.name || t.label || '';
    var nice = LANGS[l] || LANGS[l.slice(0, 2)];
    var extra = /\b(sdh|forced|forcés?|cc|ad|audio ?desc\w*|comment\w*|5\.1|2\.0|st[ée]r[ée]o|vfq?|vff|vo(st)?|qu[ée]b\w*)\b/i.exec(name);
    if (nice && extra) return nice + ' · ' + extra[0].toUpperCase();
    return nice || name || l.toUpperCase() || 'Piste ' + (n + 1);
  }
  function nativeAudio() { return video.audioTracks && video.audioTracks.length ? video.audioTracks : null; }
  function nativeSubs() { return Array.prototype.filter.call(video.textTracks || [], function (t) { return t.kind === 'subtitles' || t.kind === 'captions'; }); }

  function audioInfo() {
    if (engineName === 'hls.js' && engine.audioTracks) return { list: engine.audioTracks.map(langName), raw: engine.audioTracks, cur: Math.max(0, engine.audioTrack) };
    var a = nativeAudio(); if (!a) return { list: [], cur: 0 };
    var raw = Array.prototype.slice.call(a), cur = Math.max(0, raw.findIndex(function (t) { return t.enabled; }));
    return { list: raw.map(langName), raw: raw, cur: cur };
  }
  function setAudio(i) {
    var info = audioInfo(); if (!info.raw || !info.raw[i]) return;
    if (engineName === 'hls.js') engine.audioTrack = i; else info.raw.forEach(function (t, j) { t.enabled = j === i; });
    Store.setPref('audioLang', String(info.raw[i].lang || info.raw[i].language || ''));
  }
  function subInfo() {
    if (engineName === 'hls.js' && engine.subtitleTracks) return { list: ['Désactivés'].concat(engine.subtitleTracks.map(langName)), raw: engine.subtitleTracks, cur: engine.subtitleDisplay === false ? 0 : engine.subtitleTrack + 1 };
    var s = nativeSubs(); if (!s.length) return { list: [], cur: 0 };
    return { list: ['Désactivés'].concat(s.map(langName)), raw: s, cur: s.findIndex(function (t) { return t.mode === 'showing'; }) + 1 };
  }
  function setSub(i) {
    var info = subInfo(); if (!info.raw) return;
    if (engineName === 'hls.js') { engine.subtitleTrack = i - 1; engine.subtitleDisplay = i > 0; }
    else info.raw.forEach(function (t, j) { t.mode = j === i - 1 ? 'showing' : 'disabled'; });
    Store.setPref('subLang', i > 0 ? String(info.raw[i - 1].lang || info.raw[i - 1].language || '') : 'off');
  }
  function qualityInfo() {
    if (engineName !== 'hls.js' || !engine.levels || engine.levels.length < 2) return { list: [], cur: 0 };
    var list = ['Auto'].concat(engine.levels.map(function (l) { return l.height ? l.height + 'p' + (l.bitrate ? ' · ' + (l.bitrate / 1e6).toFixed(1) + ' Mb/s' : '') : Math.round(l.bitrate / 1000) + ' kb/s'; }));
    return { list: list, cur: engine.autoLevelEnabled ? 0 : engine.currentLevel + 1 };
  }
  // Reprend la langue audio / sous-titres choisie la dernière fois.
  function applyTrackPrefs() {
    var p = Store.prefs(), same = function (t, l) { var x = String(t.lang || t.language || '').toLowerCase(); return l && x && (x === l.toLowerCase() || x.slice(0, 2) === l.toLowerCase().slice(0, 2)); };
    var a = audioInfo();
    if (p.audioLang && a.raw) { var i = a.raw.findIndex(function (t) { return same(t, p.audioLang); }); if (i >= 0 && i !== a.cur) { if (engineName === 'hls.js') engine.audioTrack = i; else a.raw.forEach(function (t, j) { t.enabled = j === i; }); } }
    var s = subInfo();
    if (p.subLang && s.raw && p.subLang !== 'off') { var k = s.raw.findIndex(function (t) { return same(t, p.subLang); }); if (k >= 0) { if (engineName === 'hls.js') { engine.subtitleTrack = k; engine.subtitleDisplay = true; } else s.raw.forEach(function (t, j) { t.mode = j === k ? 'showing' : 'disabled'; }); } }
    if (p.subLang === 'off' && s.raw && s.cur > 0) { if (engineName === 'hls.js') { engine.subtitleDisplay = false; engine.subtitleTrack = -1; } else s.raw.forEach(function (t) { t.mode = 'disabled'; }); }
    if (optsOpen) paintOpts();
  }

  function optRows() {
    var rows = [], a = audioInfo(), s = subInfo(), q = qualityInfo();
    if (a.list.length > 1) rows.push({ label: 'Langue audio', list: a.list, cur: a.cur, set: setAudio });
    if (s.list.length > 1) rows.push({ label: 'Sous-titres', list: s.list, cur: s.cur, set: setSub });
    if (q.list.length > 1) rows.push({ label: 'Qualité', list: q.list, cur: q.cur, set: function (i) { engine.currentLevel = i - 1; } });
    rows.push({ label: 'Format d’image', list: FITS.map(function (f) { return f[1]; }), cur: Math.max(0, FITS.findIndex(function (f) { return f[0] === (Store.prefs().fit || 'contain'); })),
      set: function (i) { video.style.objectFit = FITS[i][0]; Store.setPref('fit', FITS[i][0]); } });
    rows.push({ label: 'Arrêt automatique', list: SLEEP.map(function (x) { return x[1]; }), cur: sleepIdx, set: setSleep });
    if (item && item.type !== 'replay') rows.push({ label: 'Ma liste', list: ['Non', 'Oui'], cur: Store.isFav(item.key) ? 1 : 0, set: function () { Store.toggleFav(item); } });
    return rows;
  }
  function paintOpts() {
    var rows = optRows(); optSel = Math.min(optSel, rows.length - 1);
    var esc = UI.esc;
    $('p-opts').innerHTML = '<h4>Options</h4>' + rows.map(function (r, i) {
      return '<div data-o="' + i + '" class="' + (i === optSel ? 'cur' : '') + '"><span>' + esc(r.label) + '</span><b><i class="prev">‹</i>' + esc(r.list[r.cur] || '') + '<i>›</i></b></div>';
    }).join('') + '<p>' + (audioInfo().list.length < 2 && subInfo().list.length < 2 ? 'Pas d’autre piste audio ni de sous-titres sur ce flux.' : '◀ ▶ changer · ▲ ▼ choisir · Retour fermer') + '</p>';
  }
  function change(d) {
    var r = optRows()[optSel]; if (!r) return;
    r.set((r.cur + d + r.list.length) % r.list.length);
    paintOpts();
  }
  function openOpts() { closeList(); optsOpen = true; optSel = 0; paintOpts(); $('p-opts').classList.remove('hidden'); showOSD(true); }
  function closeOpts() { optsOpen = false; $('p-opts').classList.add('hidden'); }
  function optsKey(a) {
    var n = optRows().length;
    if (a === 'up') { optSel = (optSel - 1 + n) % n; paintOpts(); }
    else if (a === 'down') { optSel = (optSel + 1) % n; paintOpts(); }
    else if (a === 'left') change(-1);
    else if (a === 'right' || a === 'ok') change(1);
    else if (a === 'back' || a === 'blue' || a === 'options') closeOpts();
    else if (a === 'playpause' || a === 'play' || a === 'pause') togglePause();
    return true;
  }
  function setSleep(i) {
    sleepIdx = i; clearTimeout(sleepTimer); sleepTimer = 0;
    if (SLEEP[i][0]) { sleepTimer = setTimeout(function () { if (P.isOpen()) { P.close(); UI.toast('Arrêt automatique'); } }, SLEEP[i][0] * 60000); if (P.isOpen()) UI.toast('Arrêt dans ' + SLEEP[i][1]); }
  }

  // ---------- Épisode suivant ----------
  var nextDismissed = false;
  function nextVisible() { return !$('p-next').classList.contains('hidden'); }
  function nextItem() { return item && item.type === 'episode' && idx < list.length - 1 ? list[idx + 1] : null; }
  function paintNext() {
    var nx = nextItem(), d = video.duration, left = d - video.currentTime;
    var show = nx && !nextDismissed && isFinite(d) && d > 120 && left <= 15 && left > 0;
    $('p-next').classList.toggle('hidden', !show);
    if (show) $('p-next').innerHTML = '<small>Épisode suivant</small><b>' + UI.esc(nx.name) + '</b><span>Dans ' + Math.ceil(left) + ' s · OK pour lancer</span>';
  }
  function goNext() { var nx = nextItem(); if (!nx) return; saveProgress(); Store.saveProgress(item, 0, video.duration || 0); idx++; load(nx); }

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
  P.zap = function (d) { if (P.isOpen() && item && item.type === 'live') { zap(d); showOSD(); } };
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
    $('p-sub').textContent = live ? (item.group || 'Direct') : item.type === 'episode' ? (item.seriesName || 'Série') : item.type === 'replay' ? 'Replay · ' + (item.channel || '') : 'Film';
    $('p-logo').innerHTML = ''; $('p-logo').style.backgroundImage = '';
    if (item.logo) { $('p-logo').style.backgroundImage = 'url("' + item.logo.replace(/"/g, '%22') + '")'; $('p-logo').innerHTML = '&nbsp;'; }
    $('p-live').classList.toggle('hidden', !live);
    $('p-list').classList.toggle('hidden', !live || list.length < 2);
    $('p-rw').classList.toggle('hidden', live); $('p-ff').classList.toggle('hidden', live);
    var fire = window.FireTV && FireTV.on;
    $('p-hint').textContent = fire ? (live ? '▲ ▼ zapper · ◀ chaînes · ▶ ou ☰ options' : '◀ ▶ reculer / avancer · OK pause · ▼ ou ☰ options (audio, sous-titres…)') : live ? '▲ ▼ zapper · ◀ chaînes · ▶ options · 0 chaîne précédente · chiffres = n° de chaîne' : '◀ ▶ reculer / avancer · OK pause · ▼ options (audio, sous-titres…) · 0–9 aller à 0–90 %';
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
    $('p-cur').textContent = fmt(t);
    // « -1:12:04 · fin à 22:14 » : l'heure de fin, comme sur Apple TV.
    var end = new Date(Date.now() + (d - t) * 1000 / (video.playbackRate || 1)).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    $('p-dur').textContent = '-' + fmt(d - t) + ' · fin à ' + end;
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
    if (keepPos && item.type !== 'live') return keepPos;
    if (item.type === 'live' || item.type === 'replay') return 0;
    var h = Store.progress(item.key);
    return h && h.pos > 15 ? h.pos : 0;
  }
  function saveProgress() {
    if (!item || item.type === 'live' || item.type === 'replay' || !playingOnce) return;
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
