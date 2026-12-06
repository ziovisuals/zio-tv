// Prépare le dossier www/ de l'app iPhone :
//   www/index.html  la coquille (même principe que sur la TV) : charge la dernière version en ligne,
//                   sinon la copie intégrée ;
//   www/app/        la copie intégrée de Zio TV (index.html, css/, js/).
// Usage : node prepare.js   (puis npx cap sync ios)
var fs = require('fs'), path = require('path');
var ROOT = path.join(__dirname, '..'), WWW = path.join(__dirname, 'www');
var URL = (process.env.ZIOTV_URL || fs.readFileSync(path.join(ROOT, 'tizen/online-url.txt'), 'utf8')).trim();

fs.rmSync(WWW, { recursive: true, force: true });
fs.mkdirSync(path.join(WWW, 'app'), { recursive: true });
['index.html', 'css', 'js'].forEach(function (f) { fs.cpSync(path.join(ROOT, f), path.join(WWW, 'app', f), { recursive: true }); });

var shell = fs.readFileSync(path.join(ROOT, 'tizen/shell.html'), 'utf8');
var swaps = [
  ['window.ZIOTV_SHELL = true;', "window.ZIOTV_APP = 'ios';"],
  ['__ZIOTV_URL__', URL],
  ['Coquille Zio TV pour Samsung', 'Coquille Zio TV pour iPhone'],
  ['<meta name="viewport" content="width=device-width, initial-scale=1">', '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">'],
  ['#boot b { font-size: 6vw;', '#boot b { font-size: 12vw;'],
  ['#boot i { font-style: normal; color: rgba(235,235,245,.34); font-size: 1.1vw;', '#boot i { font-style: normal; color: rgba(235,235,245,.34); font-size: 13px;'],
  ['<div id="boot"><i id="boot-msg"></i></div>', '<div id="boot"><b>Zio<span>TV</span></b><i id="boot-msg"></i></div>']
];
swaps.forEach(function (s) {
  if (shell.indexOf(s[0]) < 0) throw new Error('coquille : texte introuvable « ' + s[0].slice(0, 50) + ' »');
  shell = shell.split(s[0]).join(s[1]);
});
fs.writeFileSync(path.join(WWW, 'index.html'), shell);
console.log('www/ prêt · version en ligne : ' + URL);
