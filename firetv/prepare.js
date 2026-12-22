// Prépare la page embarquée dans l'app Fire TV (même principe que tizen/ et iphone/) :
// la coquille charge la dernière version en ligne, sinon la copie intégrée.
// Usage : node prepare.js   (ZIOTV_URL=… pour viser une autre adresse, ZIOTV_URL=__ pour la copie intégrée seule)
var fs = require('fs'), path = require('path');
var ROOT = path.join(__dirname, '..'), WWW = path.join(__dirname, 'app/src/main/assets/www');
var URL = (process.env.ZIOTV_URL || fs.readFileSync(path.join(ROOT, 'tizen/online-url.txt'), 'utf8')).trim();
fs.rmSync(WWW, { recursive: true, force: true });
fs.mkdirSync(path.join(WWW, 'app'), { recursive: true });
['index.html', 'css', 'js'].forEach(function (f) { fs.cpSync(path.join(ROOT, f), path.join(WWW, 'app', f), { recursive: true }); });
var shell = fs.readFileSync(path.join(ROOT, 'tizen/shell.html'), 'utf8');
[
  ['window.ZIOTV_SHELL = true;', "window.ZIOTV_SHELL = true; window.ZIOTV_APP = 'firetv';"],
  ['__ZIOTV_URL__', URL],
  ['Coquille Zio TV pour Samsung', 'Coquille Zio TV pour Fire TV'],
  ['content="width=device-width, initial-scale=1"', 'content="width=1920"']
].forEach(function (s) {
  if (shell.indexOf(s[0]) < 0) throw new Error('coquille : texte introuvable « ' + s[0] + ' »');
  shell = shell.split(s[0]).join(s[1]);
});
fs.writeFileSync(path.join(WWW, 'index.html'), shell);
console.log('page prête · version en ligne : ' + URL);
