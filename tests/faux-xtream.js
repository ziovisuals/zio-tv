// Faux serveur Xtream Codes pour tester Zio TV sans abonnement.
// node tests/faux-xtream.js   -> http://127.0.0.1:8090, identifiants U / P
// Options : GROS=20000 (ajoute autant de chaînes et de films) ; MEDIAS=dossier (direct.m3u8, direct.ts, film.mkv locaux).
// Pannes à la demande : /panne?complet=muet (listes complètes) &api=500&m3u8=404&ts=muet&film=coupe   (404, 500, muet = ne répond jamais, vide, html, coupe = s'arrête en route ; ok = fin)
// Tout est inventé ; les vidéos renvoient vers des flux de test publics (Mux, Apple).
var http = require('http'), url = require('url'), fs = require('fs'), path = require('path');
var MEDIAS = process.env.MEDIAS, GROS = +process.env.GROS || 0, panne = {}, journal = [];
var PORT = +process.env.PORT || 8090, HOST = process.env.HOST || '127.0.0.1';
var HLS = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
var MP4 = 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4';
var hits = 0;

var LIVE_CATS = [['1', 'FR| SPORTS'], ['2', 'FR| INFO'], ['3', 'FR| JEUNESSE'], ['4', 'FR| CINÉMA'], ['5', 'XXX | ADULTES'], ['6', 'UK| ENTERTAINMENT']];
var NAMES = {
  '1': ['FR| CANAL+ SPORT FHD', 'FR| BEIN SPORTS 1 FHD', 'FR| BEIN SPORTS 2 HD', 'FR| RMC SPORT 1 FHD', 'FR| EUROSPORT 1 HD', 'FR| L\'ÉQUIPE HD', 'FR| DAZN 1 FHD', 'FR| PRIME VIDEO LIGUE 1 4K'],
  '2': ['FR| BFM TV HD', 'FR| FRANCE INFO HD', 'FR| CNEWS HD', 'FR| LCI HD', 'FR| FRANCE 24 HD'],
  '3': ['FR| GULLI HD', 'FR| CANAL J', 'FR| DISNEY CHANNEL HD', 'FR| TIJI'],
  '4': ['FR| CANAL+ CINÉMA FHD', 'FR| OCS MAX HD', 'FR| TCM CINÉMA', 'FR| PARAMOUNT CHANNEL'],
  '5': ['XXX| CHAÎNE A', 'XXX| CHAÎNE B'],
  '6': ['UK| BBC ONE HD', 'UK| ITV 1 HD', 'UK| SKY ONE']
};
var live = [], id = 100;
Object.keys(NAMES).forEach(function (c) { NAMES[c].forEach(function (n, i) {
  live.push({ num: live.length + 1, name: n, stream_type: 'live', stream_id: ++id, stream_icon: '', epg_channel_id: 'ch' + id,
    category_id: c, tv_archive: i % 2 === 0 ? 1 : 0, tv_archive_duration: i % 2 === 0 ? 3 : 0 });
}); });

var VOD_CATS = [['10', 'FR| NOUVEAUTÉS'], ['11', 'FR| ACTION'], ['12', 'FR| ANIMATION']];
var TITLES = ['Le Dernier Rivage', 'Nuit Blanche à Marseille', 'Horizon Zéro', 'Les Gardiens du Phare', 'Vitesse Max', 'Opération Minuit',
  'La Grande Évasion du Lapin', 'Petit Robot', 'Le Royaume des Nuages', 'Dune Rouge', 'Duel au Soleil', 'Le Mystère de la Tour'];
var vod = TITLES.map(function (t, i) { return { num: i + 1, name: 'FR - ' + t + ' (20' + (10 + i) + ')', stream_id: 500 + i, stream_icon: '',
  rating: (6 + (i % 4) * .7).toFixed(1), added: String(1764900000 - i * 86400), category_id: VOD_CATS[i % 3][0], container_extension: 'mp4' }; });

var SER_CATS = [['20', 'FR| SÉRIES'], ['21', 'FR| ANIMÉS']];
var SNAMES = ['Les Voisins du Dessus', 'Brigade Nord', 'Station Alpha', 'Les Petits Génies', 'Ombres sur la Ville'];
var series = SNAMES.map(function (t, i) { return { num: i + 1, name: 'FR - ' + t, series_id: 800 + i, cover: '', plot: 'Une série inventée pour les tests de Zio TV.',
  rating: '7.' + i, releaseDate: '202' + i + '-03-01', last_modified: String(1764900000 - i * 3600), category_id: SER_CATS[i % 2][0], backdrop_path: [] }; });

function cats(a) { return a.map(function (c) { return { category_id: c[0], category_name: c[1], parent_id: 0 }; }); }
function b64(s) { return Buffer.from(s, 'utf8').toString('base64'); }
function pad(n) { return ('0' + n).slice(-2); }
function stamp(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':00'; }
var SHOWS = ['Le Journal', 'Match en direct', 'Le Magazine', 'Documentaire', 'Film du soir', 'Débat', 'Dessins animés', 'Météo'];
function epg(sid, archive) {
  var out = [], t = new Date(); t.setMinutes(0, 0, 0); t = new Date(t.getTime() - 6 * 3600000);
  for (var k = 0; k < 20; k++) {
    var len = (k + sid) % 3 === 0 ? 90 : 60, s = t, e = new Date(t.getTime() + len * 60000);
    out.push({ id: String(sid * 100 + k), epg_id: 'ch' + sid, title: b64(SHOWS[(k + sid) % SHOWS.length]), lang: 'fr',
      start: stamp(s), end: stamp(e), description: b64('Programme inventé n°' + (k + 1) + ' pour tester le guide.'),
      channel_id: 'ch' + sid, start_timestamp: String(Math.floor(s / 1000)), stop_timestamp: String(Math.floor(e / 1000)),
      now_playing: s <= Date.now() && e > Date.now() ? 1 : 0, has_archive: archive && e < Date.now() ? 1 : 0 });
    t = e;
  }
  return out;
}

// Gros abonnement : une énorme catégorie de chaînes et une de films.
if (GROS) {
  LIVE_CATS.push(['90', 'FR| GÉANTE']); VOD_CATS.push(['91', 'FR| TOUS LES FILMS']);
  for (var g = 0; g < GROS; g++) {
    live.push({ num: live.length + 1, name: 'FR| CHAÎNE N° ' + g, stream_type: 'live', stream_id: 1e6 + g, stream_icon: 'http://' + HOST + ':' + PORT + '/logo/' + g + '.png', epg_channel_id: '', category_id: '90', tv_archive: 0 });
    vod.push(Object.assign({}, vod[g % 12], { num: vod.length + 1, name: 'FR - Film inventé ' + g + ' (20' + pad(g % 27) + ')', stream_id: 2e6 + g, category_id: '91' }));
  }
}
function fichier(req, res, f, coupe) {
  fs.stat(f, function (e, st) {
    if (e) { res.writeHead(404); return res.end(); }
    var m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || ''), a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : st.size - 1;
    res.writeHead(m ? 206 : 200, Object.assign({ 'Content-Length': b - a + 1, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*',
      'Content-Type': /m3u8$/.test(f) ? 'application/vnd.apple.mpegurl' : /ts$/.test(f) ? 'video/mp2t' : 'video/x-matroska' }, m ? { 'Content-Range': 'bytes ' + a + '-' + b + '/' + st.size } : {}));
    var r = fs.createReadStream(f, { start: a, end: b }), n = 0;
    if (coupe) r.on('data', function (d) { n += d.length; if (n > 400000) { r.destroy(); res.destroy(); } });
    r.on('error', function () { res.destroy(); }); r.pipe(res);
  });
}
// Renvoie true si une panne est en cours pour ce type de demande.
function enPanne(k, res) {
  var m = panne[k]; if (!m || m === 'ok' || m === 'coupe') return false;
  if (m === 'muet') return true;
  if (m === 'vide') { res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); res.end(); return true; }
  if (m === 'html') { res.writeHead(200, { 'Content-Type': 'text/html', 'Access-Control-Allow-Origin': '*' }); res.end('<html><body>Maintenance</body></html>'); return true; }
  res.writeHead(+m, { 'Access-Control-Allow-Origin': '*' }); res.end('panne'); return true;
}

http.createServer(function (req, res) {
  hits++;
  var u = url.parse(req.url, true), q = u.query, p = u.pathname;
  journal.push(new Date().toISOString().slice(11, 23) + ' ' + p + (q.action ? ' ' + q.action : '')); if (journal.length > 60) journal.shift();
  if (p === '/panne') { panne = Object.assign({}, q); return res.end(JSON.stringify(panne)); }
  if (p === '/journal') return res.end(journal.join('\n'));
  if (/^\/logo\//.test(p)) { res.writeHead(404); return res.end(); }
  var sorte = /^\/seg\//.test(p) || /\.m3u8$/.test(p) ? 'm3u8' : /^\/live\//.test(p) ? 'ts' : /^\/(movie|series|timeshift|streaming)\//.test(p) ? 'film' : p === '/player_api.php' ? 'api' : '';
  if (sorte && enPanne(sorte, res)) return;
  // Listes complètes (sans numéro de catégorie), celles que demande la recherche : beaucoup de serveurs les refusent ou traînent.
  if (sorte === 'api' && /^get_(live_streams|vod_streams|series)$/.test(q.action || '') && !q.category_id && enPanne('complet', res)) return;
  if (MEDIAS && sorte === 'm3u8') {
    if (/^\/seg\//.test(p)) return fichier(req, res, path.join(MEDIAS, path.basename(p)));
    return fs.readFile(path.join(MEDIAS, 'direct.m3u8'), 'utf8', function (e, t) {
      if (e) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Access-Control-Allow-Origin': '*' }); res.end(t.replace(/^([^#\s].*)$/gm, '/seg/$1'));
    });
  }
  if (MEDIAS && sorte === 'ts') return fichier(req, res, path.join(MEDIAS, 'direct.ts'));
  if (MEDIAS && sorte === 'film') return fichier(req, res, path.join(MEDIAS, 'film.mkv'), panne.film === 'coupe');
  var send = function (o) { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
  if (p === '/hits') return send({ hits: hits });
  // Lecture : renvoie vers des vidéos de test publiques.
  if (/^\/(live|timeshift|streaming)\//.test(p) || /\.m3u8$/.test(p)) { res.writeHead(302, { Location: HLS }); return res.end(); }
  if (/^\/(movie|series)\//.test(p)) { res.writeHead(302, { Location: MP4 }); return res.end(); }
  if (p !== '/player_api.php') { res.writeHead(404); return res.end('introuvable'); }
  if (q.username !== 'U' || q.password !== 'P') return send({ user_info: { auth: 0 } });
  var cat = q.category_id, by = function (a) { return cat ? a.filter(function (x) { return x.category_id === cat; }) : a; };
  switch (q.action) {
    case undefined: case '':
      return send({ user_info: { username: 'U', auth: 1, status: 'Active', exp_date: String(Math.floor(Date.now() / 1000) + 40 * 86400),
        is_trial: '0', active_cons: '0', created_at: '1700000000', max_connections: '2' }, server_info: { url: HOST, port: String(PORT), timezone: 'Europe/Paris' } });
    case 'get_live_categories': return send(cats(LIVE_CATS));
    case 'get_vod_categories': return send(cats(VOD_CATS));
    case 'get_series_categories': return send(cats(SER_CATS));
    case 'get_live_streams': return send(by(live));
    case 'get_vod_streams': return send(by(vod));
    case 'get_series': return send(by(series));
    case 'get_vod_info':
      var v = vod.find(function (x) { return String(x.stream_id) === q.vod_id; }) || vod[0];
      return send({ info: { plot: 'Un film inventé pour tester la fiche de Zio TV.', cast: 'Acteur Un, Actrice Deux', director: 'Réalisateur Test',
        genre: 'Aventure', releasedate: '2020-01-01', duration: '01:52:00', rating: v.rating, backdrop_path: [] }, movie_data: v });
    case 'get_series_info':
      var s = series.find(function (x) { return String(x.series_id) === q.series_id; }) || series[0], eps = {};
      ['1', '2'].forEach(function (sn) { eps[sn] = [1, 2, 3, 4].map(function (n) { return { id: String(s.series_id * 100 + +sn * 10 + n), episode_num: n,
        title: s.name.replace(/^FR - /, '') + ' S0' + sn + 'E0' + n, container_extension: 'mp4', info: { plot: 'Épisode ' + n + ' de la saison ' + sn + '.', duration: '00:42:00' } }; }); });
      return send({ info: { name: s.name, plot: s.plot, cast: 'Distribution test', genre: 'Comédie', releaseDate: s.releaseDate, backdrop_path: [] }, episodes: eps });
    case 'get_short_epg': return send({ epg_listings: epg(+q.stream_id, false).filter(function (e) { return +e.stop_timestamp * 1000 > Date.now(); }).slice(0, +q.limit || 4) });
    case 'get_simple_data_table':
      var ch = live.find(function (x) { return String(x.stream_id) === q.stream_id; });
      return send({ epg_listings: epg(+q.stream_id, ch && ch.tv_archive) });
    default: return send([]);
  }
}).listen(PORT, HOST, function () { console.log('Faux Xtream sur http://' + HOST + ':' + PORT + ' (U / P)'); });
