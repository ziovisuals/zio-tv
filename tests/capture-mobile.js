// Captures d'écran de Zio TV en taille iPhone (Chrome sans fenêtre, faux abonnement).
// node tests/capture-mobile.js <dossier> [étapes.json]
// Il faut : node server.js (8080) et node tests/faux-xtream.js (8090).
var cp = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
var OUT = process.argv[2] || 'captures';
var CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
var STEPS = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : [{ name: 'accueil' }];
fs.mkdirSync(OUT, { recursive: true });
var prof = fs.mkdtempSync(path.join(os.tmpdir(), 'ziocap-'));
var chrome = cp.spawn(CHROME, ['--headless=new', '--remote-debugging-port=9333', '--user-data-dir=' + prof, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

(async function () {
  var ws, id = 0, pending = {};
  for (var i = 0; i < 40; i++) {
    try { var l = await (await fetch('http://127.0.0.1:9333/json')).json(); var pg = l.find(function (t) { return t.type === 'page'; }); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch (e) {}
    await sleep(250);
  }
  await new Promise(function (r) { ws.onopen = r; });
  ws.onmessage = function (m) { var d = JSON.parse(m.data); if (d.id && pending[d.id]) { pending[d.id](d); delete pending[d.id]; } };
  var send = function (method, params) { return new Promise(function (r) { var k = ++id; pending[k] = r; ws.send(JSON.stringify({ id: k, method: method, params: params || {} })); }); };
  var ev = async function (expr) { var r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) console.log('erreur JS', JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result && r.result.result.value; };
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://localhost:8080/' }); await sleep(1500);
  await ev("localStorage.setItem('ziotv.source', JSON.stringify({type:'xtream',server:'http://127.0.0.1:8090',user:'U',pass:'P'})); 1");
  await send('Page.navigate', { url: 'http://localhost:8080/?mobile' }); await sleep(5500);
  for (var s of STEPS) {
    if (s.js) { var v = await ev('(async()=>{' + s.js + '})()'); if (v !== undefined) console.log(s.name, '→', JSON.stringify(v)); }
    await sleep(s.wait || 900);
    var shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
    fs.writeFileSync(path.join(OUT, s.name + '.jpg'), Buffer.from(shot.result.data, 'base64'));
  }
  var errs = await ev('JSON.stringify(window.__errs||[])'); if (errs && errs !== '[]') console.log('erreurs', errs);
  ws.close(); chrome.kill(); setTimeout(function () { try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {} process.exit(0); }, 800);
})().catch(function (e) { console.error(e); chrome.kill(); process.exit(1); });
