# Zio TV

Lecteur IPTV à l'interface inspirée de tvOS, fait pour la télécommande : grandes vignettes qui se soulèvent quand on les sélectionne, fond d'ambiance flouté, Top Shelf, barre d'onglets en verre dépoli.

Zio TV **ne fournit aucun contenu**. C'est seulement un lecteur pour ta propre source : compte Xtream Codes, lien M3U ou fichier M3U. Le mode Démo utilise des flux de test publics.

## Lancer sur l'ordi

```bash
node server.js
```

Puis ouvre http://localhost:8080. Il faut Node 18 ou plus récent, et aucune dépendance n'est à installer.

Le petit serveur relaie les requêtes vers ton fournisseur. Sans lui, le navigateur bloque la plupart des sources (CORS, http/https). Pour l'ouvrir depuis la TV ou un autre appareil du réseau :

```bash
HOST=0.0.0.0 node server.js
```

## Fire TV Stick (1.18)

Une app Android (`firetv/`, publiée en `tv.apk`) affiche la même interface que sur la Samsung et confie la vidéo au lecteur d'Android (ExoPlayer), qui lit aussi le `.mkv` et le `.ts`. Installation : `firetv/INSTALLER-SUR-FIRE-TV.md`. Tests : `tests/firetv.sh` sur la télé virtuelle du MacBook Air.

## Tester sans abonnement

`tests/playlist-test.m3u` contient seulement des flux gratuits publiés par les chaînes elles-mêmes (TV5Monde Info, DW, Red Bull TV), une mire, une chaîne volontairement en panne, et deux films libres de la Blender Foundation (aussi en série). Dans **Réglages > Lien M3U**, appuie sur « Remplir avec la playlist de test », puis sur « Charger la source ». Ces flux ont été vérifiés le 05/12/2026 et peuvent changer.

## Ce que l'app comprend dans une M3U

- `tvg-logo`, `group-title`, `tvg-id`, `#EXTGRP`
- `#EXTVLCOPT:http-user-agent=` / `http-referrer=` (ou les mêmes en attributs) : envoyés par le proxy
- `tvg-type="movie"` ou `"series"`, sinon les chemins `/movie/` et `/series/` des comptes Xtream
- Séries : les épisodes « Nom S01 E02 » sont regroupés en saisons
- Lien Xtream en `.ts` : l'app essaie aussi le `.m3u8` (et inversement) en secours

La bibliothèque est gardée en cache (IndexedDB) : l'app s'ouvre tout de suite et rafraîchit la playlist en arrière-plan. Dans **Réglages > Au démarrage**, tu peux choisir d'ouvrir directement la dernière chaîne regardée.

## Télécommande / clavier

| Touche | Dans les menus | Direct | Film / épisode |
|---|---|---|---|
| Flèches | se déplacer | ▲▼ zapper · ◀ liste des chaînes | ◀▶ -10 s / +10 s (cumulables) |
| OK / Entrée | ouvrir | infos | pause |
| Retour / Échap | revenir, puis onglets | quitter | quitter (la position est gardée) |
| 0 | — | chaîne précédente | aller au début |
| 1–9 | — | taper un n° de chaîne | aller à 10–90 % |
| F / rouge | ajouter à Ma liste | idem | idem |
| Vert, ou OK maintenu sur Fire TV et téléphone | épingler une catégorie en haut | | |
| D / jaune | — | écran de debug | écran de debug |
| / | recherche | — | — |

## Comment le lecteur tient le coup

- **Une seule file d'actions** autour du lecteur : on ne lance jamais deux chargements en même temps.
- **Chien de garde** : si l'image reste figée plus de 9 s, ou si le flux ne démarre pas en 20 s, il relance.
- **Relances à délais croissants** (1 s, 2 s, 4 s…). Après 3 échecs, il passe au **.ts de secours** (Xtream), puis affiche « Flux indisponible » (OK pour réessayer).
- **Buffer court au démarrage** (8 s), pour que ça démarre vite, et **plus long après une coupure** (30 s).
- Moteurs : hls.js pour le HLS, mpegts.js pour le .ts, et le lecteur natif pour le reste (mp4, mkv selon la TV).

## Sur une TV Samsung (Tizen)

Le dossier `tizen/` contient un `config.xml` de base. Copie les fichiers de l'app dans un projet « Web Application » de Tizen Studio, remplace le `config.xml`, signe le projet avec ton certificat Samsung, puis installe-le sur la TV en mode développeur. Dans l'app Tizen packagée, le CORS ne bloque plus : laisse le réglage « Proxy local » sur Auto (il se désactive tout seul).

## Fichiers

- `index.html`, `css/app.css` : l'interface
- `js/nav.js` : navigation spatiale à la télécommande
- `js/index.js` : index léger du catalogue gardé sur l'appareil (nom, image, catégorie), recherche instantanée dans un worker
- `js/sources.js` : M3U, Xtream (chaînes, films, séries, programme en cours), démo
- `js/player.js` : lecteur robuste et écran de debug
- `js/app.js` : pages, fiche détail, réglages
- `server.js` : serveur local et proxy (réécrit les playlists HLS)

Les identifiants, les favoris et l'historique restent dans le navigateur (localStorage) de l'appareil.

## Lecteur (1.4)

- **Options** (▼ sur un film, ▶ sur une chaîne, touche bleue ou bouton ⚙ de la barre) : langue audio,
  sous-titres, qualité, format d'image (ajusté / remplir / étiré) et arrêt automatique.
- La langue audio, les sous-titres et le format choisis sont retenus pour les vidéos suivantes.
- **Épisode suivant** : 15 s avant la fin, une carte propose l'épisode d'après (OK pour lancer, Retour pour ignorer).

## 1.5

- **Programme en cours** sous la chaîne sélectionnée (sources Xtream), avec le temps restant.

## 1.6 — Pas de saisie à la télécommande

- **À l'installation** : `install-tv.sh` demande de coller le lien de l'abonnement (get.php?username=…&password=… ou lien M3U).
  Il est mis uniquement dans le paquet installé sur la TV (dossier `build/`, jamais publié) et configure l'app au premier lancement.
- **Dans l'app** : Réglages → Xtream Codes → « Lien complet » remplit serveur, utilisateur et mot de passe d'un coup.

## 1.7 — Date d'expiration de l'abonnement
- *Réglages → Xtream Codes* affiche un bloc « Abonnement » : date d'expiration, jours restants,
  connexions max (et en cours), essai éventuel. Il passe en orange à 7 jours ou moins.
- Un message s'affiche au démarrage quand l'abonnement expire dans 7 jours ou moins, ou a expiré.
- L'info vient du serveur Xtream (`player_api.php`) à chaque chargement des chaînes.

## 1.8 — Fluide sur la TV
- **Mode léger**, automatique dans l'app TV : pas de flou « verre », pas de fond d'ambiance animé,
  pas de grosses ombres ; défilement direct. *Réglages → Affichage* : Auto / Léger / Complet.
- Navigation à la télécommande plus rapide : le voisin est cherché d'abord dans la même rangée ou grille.

## 1.9 — Gros catalogues : chargement par catégorie
- **Xtream** : au démarrage, l'app ne charge plus que la liste des catégories (quelques secondes, même
  avec des centaines de milliers de titres). Une catégorie est demandée au serveur quand on l'ouvre,
  puis gardée 1 h (mémoire + appareil) : le catalogue reste à jour sans tout télécharger.
- L'accueil montre quelques catégories de ta langue ; la recherche charge le catalogue complet à la
  première recherche (une fois par heure).
- Top Shelf immersif : la grande image du film, son résumé, son genre, son année et sa durée sont
  récupérés automatiquement ; un film sans grande image est présenté avec son affiche en jaquette.
- Apparition douce au changement d'onglet ; plus de cassure sous le Top Shelf en mode léger.

## 1.10 — Ouverture animée, rendu plus léger
- Écran d'ouverture « Bienvenue sur Zio TV » : halo, titre qui monte, « Zio » qui glisse, pastille
  « TV » qui arrive en rebond puis un reflet qui la traverse (2,3 s, animations légères).
- Mode léger : moins de vignettes dessinées à la fois, rangées hors écran non dessinées,
  le stockage n'est plus relu pour chaque vignette.

## 1.11 — Finitions
- Titres propres : « FR - Englouti (2026) » s'affiche « Englouti » (l'année passe dans les infos) ;
  catégories sans le préfixe « |FR| » ; fausses chaînes « ##### FRANCE 4K ##### » masquées.
- Images TMDB chargées à la taille d'affichage (affiches en 342 px au lieu de 600×900).
- Logo Zio TV en haut à gauche.

## 1.12 / 1.13 — Images nettes, 4K qui démarre
- Top Shelf en pleine résolution ; une image verticale n'est plus jamais étirée en fond (présentée
  en jaquette) ; logos de chaînes affichés à leur taille réelle (nets).
- Lecteur : un format que hls.js ne sait pas lire (souvent HEVC / 4K) bascule tout de suite sur le
  lecteur intégré de la TV au lieu de réessayer 3 fois (~15 s perdues). Le lecteur qui a marché est
  retenu pour chaque chaîne : la fois suivante, elle démarre directement avec.

## 1.14 — Onglet Matchs

- Nouvel onglet **Matchs** : le programme foot de footao.tv (heure, équipes, compétition, chaînes) sur 4 jours, rafraîchi toutes les 30 min et gardé hors ligne.
- Chaque chaîne est cherchée dans l'abonnement (« Canal+ Foot » → « FR| CANAL+ FOOT FHD ») : pastille blanche = trouvée, grisée = absente. OK sur un match lance la meilleure chaîne trouvée.

## 1.15 — Audit (voir AUDIT.md)

- Chaînes récentes enfin retenues (et « dernière chaîne au démarrage » qui marche avec Xtream).
- Épisode relancé depuis Reprendre : la suite s'enchaîne. Fiche série : « Épisode suivant » quand le dernier est fini.
- Fiche film : « Se termine à … » et rangée « Dans la même catégorie ». Lecteur : heure de fin.
- Recherche mieux classée, badges « EN DIRECT » des Matchs mis à jour chaque minute.

## 1.16 — Guide TV, replay, matchs sur l'accueil

- Onglet **Guide** : grille des programmes (2 h avant, 6 h après) par catégorie ou favoris, ligne rouge = maintenant. OK sur une émission en cours = la chaîne ; sur une émission passée marquée ⟲ = le **replay** (chaînes avec archive Xtream).
- Accueil : rangée **Matchs en direct** (ou à venir dans les 3 h), seulement ceux dont la chaîne est dans l'abonnement.
- Matchs : bouton rouge (ou F) = **rappel**. Au coup d'envoi, un bandeau « OK pour y aller » apparaît, même pendant un film.

## 1.17 — iPhone, catégories masquées, historique effaçable

- **Sur téléphone** :
  - onglets en bas (Accueil, Direct, Matchs, Films, Séries) ; Guide, Ma liste, Recherche et Réglages en haut ;
  - catégories en bande horizontale qui défile au doigt ;
  - appui long sur une vignette pour ses actions ;
  - glisser depuis le bord gauche pour fermer une fiche, glisser vers le haut ou le bas pour zapper.
  - Sur la TV et l'ordi, rien ne change. Pour essayer sur l'ordi : http://localhost:8080/?mobile
- **App iPhone** (dossier `iphone/`) : elle lit les abonnements en http et passe les vidéos au lecteur d'iOS (AirPlay, plein écran). Installation : `iphone/INSTALLER-SUR-IPHONE.md`.
- **Masquer une catégorie** :
  - bouton rouge (ou F) sur la catégorie, ou appui long sur téléphone ;
  - pour la réafficher : Réglages > Catégories ;
  - les catégories adultes sont masquées d'office.
- **Retirer de l'historique** : bouton jaune (ou X) sur une vignette de « Reprendre ».
- Tests : `node tests/faux-xtream.js` lance un faux abonnement (identifiants U / P), et `node tests/capture-mobile.js <dossier>` prend des captures d'écran en taille iPhone. `node tests/anciens-bugs.js` rejoue dans Chrome les bugs corrigés en 1.22.0 (environ 1 minute) : à lancer avant de publier.
