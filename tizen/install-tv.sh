#!/usr/bin/env bash
# Construit Zio TV pour une TV Samsung (Tizen) et l'installe.
#
#   bash tizen/install-tv.sh 192.168.1.50            -> construit, signe, installe et lance sur la TV
#   bash tizen/install-tv.sh 192.168.1.50 MonProfil  -> idem avec un profil de certificat précis
#   bash tizen/install-tv.sh --prepare               -> prépare seulement le dossier build/tizen
#
# L'adresse du site en ligne est lue dans tizen/online-url.txt (ou la variable ZIOTV_URL).
# Une fois l'app installée, une mise à jour = republier le site : rien à réinstaller.
#
# Prérequis : Tizen Studio (avec « Samsung TV Extensions » et « Samsung Certificate Extension »),
# la TV en mode développeur, et un certificat Samsung créé pour cette TV. Voir tizen/INSTALLER-SUR-LA-TV.md
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$ROOT/build/tizen"
TIZEN_HOME="${TIZEN_HOME:-$HOME/tizen-studio}"
TIZEN="$TIZEN_HOME/tools/ide/bin/tizen"
SDB="$TIZEN_HOME/tools/sdb"
APP_ID="ZioTV00001.ZioTV"

etape() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; }
stop() { printf '\n\033[31m✗ %s\033[0m\n' "$1" >&2; exit 1; }

# ---------- 1. Assemblage ----------
# Structure du paquet :
#   index.html   la coquille : charge la version en ligne (ZIOTV_URL), sinon app/
#   app/         copie complète de l'app, utilisée hors ligne
ZIOTV_URL="${ZIOTV_URL:-}"
[ -f "$ROOT/tizen/online-url.txt" ] && [ -z "$ZIOTV_URL" ] && ZIOTV_URL="$(tr -d ' \n' < "$ROOT/tizen/online-url.txt")"
etape "Assemblage de l'app dans build/tizen"
# Garde le lien collé lors d'un essai précédent (Entrée vide = on le réutilise).
KEEP=""; [ -f "$BUILD/ziotv-config.json" ] && KEEP="$(cat "$BUILD/ziotv-config.json")"
rm -rf "$BUILD"; mkdir -p "$BUILD/app/js/vendor"
cp "$ROOT/index.html" "$BUILD/app/"
cp -R "$ROOT/css" "$BUILD/app/css"
cp "$ROOT"/js/*.js "$BUILD/app/js/"
cp -R "$ROOT/tests" "$BUILD/tests"
cp "$ROOT/tizen/config.xml" "$ROOT/tizen/icon.png" "$BUILD/"
sed "s#__ZIOTV_URL__#${ZIOTV_URL}#" "$ROOT/tizen/shell.html" > "$BUILD/index.html"
if [ -n "$ZIOTV_URL" ]; then echo "  version en ligne : $ZIOTV_URL"; else echo "  (pas d'adresse en ligne : la TV utilisera toujours la copie intégrée)"; fi

# Les lecteurs vidéo sont embarqués dans la copie intégrée : elle marche sans CDN.
etape "Copie locale de hls.js et mpegts.js"
curl -fsSL --max-time 60 -o "$BUILD/app/js/vendor/hls.min.js" "https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js"
curl -fsSL --max-time 60 -o "$BUILD/app/js/vendor/mpegts.js" "https://cdn.jsdelivr.net/npm/mpegts.js@1.7.3/dist/mpegts.js"
sed -i.bak \
  -e 's#https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js#js/vendor/hls.min.js#' \
  -e 's#https://cdn.jsdelivr.net/npm/mpegts.js@1.7.3/dist/mpegts.js#js/vendor/mpegts.js#' \
  "$BUILD/app/index.html" && rm "$BUILD/app/index.html.bak"
grep -q 'js/vendor/hls.min.js' "$BUILD/app/index.html" || stop "app/index.html n'a pas été adapté"
echo "  ok : $(find "$BUILD" -type f | wc -l | tr -d ' ') fichiers"

[ "${1:-}" = "--prepare" ] && { echo; echo "Dossier prêt : $BUILD"; exit 0; }

# ---------- Abonnement (facultatif) ----------
# Le lien collé ici va seulement dans le paquet installé sur la TV : il n'est ni publié ni gardé ailleurs.
LINK="${ZIOTV_LINK:-}"
if [ -z "$LINK" ] && [ -t 0 ]; then
  etape "Ton abonnement (facultatif)"
  echo "  Colle le lien de ton abonnement (get.php?username=…&password=… ou lien M3U),"
  if [ -n "$KEEP" ]; then echo "  puis Entrée. Laisse vide pour garder le lien déjà collé la dernière fois."
  else echo "  puis Entrée. Laisse vide pour le saisir plus tard dans l'app."; fi
  printf "  Lien : "; read -rs LINK; echo
fi
if [ -n "$LINK" ]; then
  ZIOTV_LINK="$LINK" python3 -c 'import json,os,sys; json.dump({"link": os.environ["ZIOTV_LINK"].strip()}, open(sys.argv[1], "w"))' "$BUILD/ziotv-config.json"
  echo "  ok : l'app sera configurée au premier lancement"
elif [ -n "$KEEP" ]; then
  printf '%s' "$KEEP" > "$BUILD/ziotv-config.json"; echo "  ok : lien précédent réutilisé"
fi

TV_IP="${1:-}"; PROFILE="${2:-}"
[ -n "$TV_IP" ] || stop "Donne l'adresse IP de la TV : bash tizen/install-tv.sh 192.168.1.50"
[ -x "$TIZEN" ] || stop "Tizen Studio introuvable dans $TIZEN_HOME (installe-le, ou indique TIZEN_HOME=...)"
[ -x "$SDB" ] || stop "sdb introuvable dans $TIZEN_HOME/tools"

# ---------- 2. Signature ----------
if [ -z "$PROFILE" ]; then
  PROFILE="$("$TIZEN" security-profiles list 2>/dev/null | awk '$2 == "O" {print $1; exit}')"
fi
[ -n "$PROFILE" ] || stop "Aucun certificat actif. Crée un certificat Samsung (TV) dans le Certificate Manager de Tizen Studio."
etape "Création du paquet signé (certificat « $PROFILE »)"
rm -f "$BUILD"/*.wgt
"$TIZEN" package -t wgt -s "$PROFILE" -- "$BUILD"
WGT="$(ls "$BUILD"/*.wgt 2>/dev/null | head -1)"
[ -n "$WGT" ] || stop "Le paquet .wgt n'a pas été créé"
# Nom sans espace : la TV refuse d'installer un paquet dont le nom contient un espace.
mkdir -p "$ROOT/build/wgt"; rm -f "$ROOT/build/wgt"/*.wgt
cp "$WGT" "$ROOT/build/wgt/ZioTV.wgt"; cp "$WGT" "$ROOT/build/ZioTV.wgt"
echo "  ok : build/ZioTV.wgt"

# ---------- 3. Installation ----------
etape "Connexion à la TV ($TV_IP)"
"$SDB" disconnect "$TV_IP:26101" >/dev/null 2>&1 || true
"$SDB" connect "$TV_IP:26101" | grep -qi "connected to" || stop "La TV ($TV_IP) ne répond pas. Allume-la (pas en veille), même Wi-Fi que le Mac, mode développeur activé, puis relance."
SERIAL="$("$SDB" devices | awk -v ip="$TV_IP" 'index($1, ip) == 1 {print $1; exit}')"
[ -n "$SERIAL" ] || stop "TV introuvable. Vérifie : même Wi-Fi, mode développeur activé avec l'IP de ce Mac, TV redémarrée."

etape "Installation sur la TV"
OUT="$("$TIZEN" install -n ZioTV.wgt -s "$SERIAL" -- "$ROOT/build/wgt" 2>&1 || true)"; echo "$OUT"
case "$OUT" in *"successfully installed"*) ;; *) stop "L'installation a échoué (voir le message ci-dessus)." ;; esac

etape "Lancement de Zio TV"
"$TIZEN" run -p "$APP_ID" -s "$SERIAL" || echo "  (lance-la depuis le menu Apps de la TV)"
printf '\n\033[32m✓ Zio TV est installée sur la TV.\033[0m\n'
