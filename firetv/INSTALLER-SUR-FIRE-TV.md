# Installer Zio TV sur ton Fire TV Stick

Il faut un Fire TV Stick sous **Fire OS 6 ou plus récent** (Paramètres > Ma Fire TV > À propos). Les modèles sous **Vega OS** n'acceptent pas cette app.

## 1. Autoriser l'installation

1. Dans **Paramètres > Ma Fire TV > À propos**, appuie **7 fois** sur OK sur le nom de ton Fire TV. Les « Options pour les développeurs » apparaissent.
2. Depuis l'App Store du Fire TV, installe **Downloader** (de AFTVnews, gratuit).
3. Dans **Paramètres > Ma Fire TV > Options pour les développeurs > Installer des apps inconnues**, active **Downloader**.

## 2. Installer Zio TV

1. Ouvre Downloader et tape cette adresse :

   `ziovisuals.github.io/zio-tv/tv.apk`

2. Le fichier (moins de 5 Mo) se télécharge. Choisis **Installer**, puis **Ouvrir**.
3. Dans Zio TV, va dans **Réglages** et entre ton abonnement. OK sur un champ ouvre un formulaire avec le clavier du Fire TV ; **Suivant** passe au champ d'après. L'abonnement reste sur ce Fire TV.
4. De retour sur l'accueil, Zio TV propose **Mises à jour faciles** : choisis **Autoriser**, active **Zio TV**, puis Retour. À faire une seule fois.

Zio TV se trouve ensuite dans **Mes applications**. Pour la mettre sur l'accueil : touche ☰ sur son icône, puis « Déplacer ».

## Télécommande

| Touche | Dans les menus | Direct | Film / épisode |
|---|---|---|---|
| OK | ouvrir | afficher les infos | pause |
| OK maintenu ou ☰ | actions : Ma liste, rappel de match, masquer une catégorie, retirer de l'historique | options | options |
| ▲ ▼ | se déplacer | changer de chaîne | ▼ : options |
| ◀ ▶ | se déplacer | ◀ liste des chaînes, ▶ options | reculer / avancer de 10 s |
| ⏪ ⏩ | | | reculer / avancer de 30 s |
| Retour | revenir, puis quitter | fermer | fermer |

## Bon à savoir

- Les nouveautés de Zio TV arrivent toutes seules : l'app charge la dernière version en ligne au démarrage. Si la partie Android change, « Mise à jour de Zio TV » s'affiche sur l'accueil : OK, puis confirmer. Plus besoin de Downloader (à partir de l'app 1.2).
- Le lecteur Android lit le `.ts`, le `.m3u8`, le `.mp4` et le `.mkv`. La 4K et le HEVC dépendent du modèle.

## Pour refabriquer l'app

`firetv/construire.sh` la compile sur le MacBook Air et écrit `tv.apk` et `tv.json` (à publier ensemble). Pour que les apps déjà installées proposent la mise à jour, augmente `versionCode` et `versionName` dans `app/build.gradle`. **Garde le dossier `firetv/cle/`** (il n'est pas publié) : sans cette clé, une nouvelle version ne pourra pas remplacer l'ancienne.
