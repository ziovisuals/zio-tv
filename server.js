#!/usr/bin/env node
// Zio TV — serveur local sans dépendance : sert l'app et relaie les requêtes
// vers le fournisseur IPTV (contourne le CORS et le contenu mixte http/https).
//   node server.js            -> http://localhost:8080 (seulement cet ordi)
//   HOST=0.0.0.0 node server.js -> accessible depuis la TV sur le réseau local
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const UA = process.env.IPTV_UA || 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) ZioTV/1.0';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.xml': 'application/xml',
};

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range');
}

// En-têtes demandés par certaines playlists (#EXTVLCOPT http-user-agent / http-referrer).
const proxied = (abs, hd = {}) => '/proxy?url=' + encodeURIComponent(abs) +
  (hd.ua ? '&ua=' + encodeURIComponent(hd.ua) : '') + (hd.ref ? '&ref=' + encodeURIComponent(hd.ref) : '');

// Réécrit une playlist HLS pour que segments, clés et sous-playlists repassent par le proxy.
function rewriteM3U8(text, base, hd) {
  return text.split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${proxied(new URL(u, base).href, hd)}"`);
    }
    try { return proxied(new URL(t, base).href, hd); } catch { return line; }
  }).join('\n');
}

function fetchUpstream(target, req, res, hd = {}, hops = 0) {
  let u;
  try { u = new URL(target); } catch { res.writeHead(400); return res.end('URL invalide'); }
  if (!/^https?:$/.test(u.protocol)) { res.writeHead(400); return res.end('Protocole refusé'); }
  const lib = u.protocol === 'https:' ? https : http;
  const headers = { 'User-Agent': hd.ua || UA, Accept: '*/*' };
  if (hd.ref) headers.Referer = hd.ref;
  if (req.headers.range) headers.Range = req.headers.range;

  const up = lib.get(u, { headers, timeout: 20000 }, (ur) => {
    if ([301, 302, 303, 307, 308].includes(ur.statusCode) && ur.headers.location && hops < 6) {
      ur.resume();
      return fetchUpstream(new URL(ur.headers.location, u).href, req, res, hd, hops + 1);
    }
    const ct = String(ur.headers['content-type'] || '');
    const isPlaylist = /mpegurl/i.test(ct) || /\.m3u8(\?|$)/i.test(u.pathname + u.search);
    cors(res);
    if (isPlaylist && ur.statusCode < 400) {
      const chunks = [];
      ur.on('data', (c) => chunks.push(c));
      ur.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        // Une "m3u8" qui n'est pas du HLS (ex. playlist de chaînes M3U) est renvoyée telle quelle.
        const out = /#EXT-X-/.test(body) ? rewriteM3U8(body, u.href, hd) : body;
        res.writeHead(ur.statusCode, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache' });
        res.end(out);
      });
      return;
    }
    const pass = {};
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control']) {
      if (ur.headers[h]) pass[h] = ur.headers[h];
    }
    res.writeHead(ur.statusCode, pass);
    ur.pipe(res);
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', (e) => {
    if (!res.headersSent) { cors(res); res.writeHead(502); }
    res.end('Erreur amont : ' + e.message);
  });
  req.on('close', () => up.destroy());
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end(); }
  if (u.pathname === '/proxy/health') { cors(res); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}'); }
  if (u.pathname === '/proxy') return fetchUpstream(u.searchParams.get('url') || '', req, res, { ua: u.searchParams.get('ua'), ref: u.searchParams.get('ref') });

  let file = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (u.pathname === '/') file = path.join(ROOT, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`Le port ${PORT} est déjà pris : Zio TV tourne sûrement déjà sur http://localhost:${PORT}`);
    console.log(`Pour en lancer un autre : PORT=${PORT + 1} node server.js`);
    process.exit(1);
  }
  throw e;
}).listen(PORT, HOST, () => {
  console.log(`Zio TV prêt : http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});
