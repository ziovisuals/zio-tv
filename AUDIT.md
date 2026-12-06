# Audit Zio TV — 5 décembre 2026 (version 1.15.0)

Code relu en entier, puis chaque écran testé dans le navigateur avec un faux abonnement Xtream.

## Corrigé dans la 1.15.0

| Problème trouvé | Effet pour toi | Correction |
|---|---|---|
| Les chaînes regardées n'étaient jamais enregistrées dans l'historique | La rangée **Chaînes récentes** n'apparaissait jamais, et « Au démarrage : dernière chaîne » ne marchait pas avec ton abonnement | Chaque chaîne qui démarre est retenue (20 au plus, pour ne pas chasser les films en cours) |
| Un épisode relancé depuis **Reprendre** ou **Ma liste** était lu seul | Pas d'« Épisode suivant » à la fin | La saison est chargée pendant que la lecture démarre : l'enchaînement marche |
| Fiche série : « Reprendre » proposait un épisode déjà fini | Il fallait chercher l'épisode suivant à la main | Le bouton propose **Épisode suivant**, ou le début de la saison d'après |
| Fiche film : grand vide sous le résumé | — | Rangée **Dans la même catégorie** + « Se termine à 22 h 14 » |
| Lecteur : seulement le temps restant | — | « -1:12:04 · fin à 22:14 » |
| Recherche : résultats dans le désordre | « Dune » noyé parmi les titres qui contiennent « dune » | Les titres qui **commencent** par la recherche passent devant |
| Onglet Matchs : badges « EN DIRECT » figés | Un match qui commence n'était pas signalé | Mis à jour chaque minute ; les matchs terminés s'estompent |
| Nom d'épisode inséré sans protection dans un bouton | Un titre avec `<` pouvait casser l'affichage | Texte protégé |

## À faire ensuite, par intérêt

### Gros apports
1. ✅ *Fait en 1.16* — **Guide TV (grille)** : toutes les chaînes d'une catégorie avec les programmes des prochaines heures. L'abonnement Xtream le fournit déjà (`get_short_epg` / `xmltv.php`).
2. ✅ *Fait en 1.16* — **Replay (catch-up)** : beaucoup de chaînes Xtream gardent 1 à 7 jours (`tv_archive`). Revoir un match ou un JT depuis le guide.
3. ✅ *Fait en 1.16* — **Matchs sur l'accueil** : une rangée « En direct maintenant » avec les matchs en cours dont la chaîne est dans l'abonnement, plus un **rappel** (« Le match commence dans 5 min — OK pour y aller »).
4. ✅ *Fait en 1.17 (sans code parental)* — **Masquer des catégories** et **code parental** : cacher les catégories inutiles (pays, adultes) dans Direct / Films / Séries et sur l'accueil.

### Confort
5. **Favoris réordonnables** et numérotés : la chaîne 1 = ta première favorite, pour zapper aux chiffres.
6. **Retour depuis le lecteur sans tout redessiner** : aujourd'hui l'accueil est reconstruit et le Top Shelf recharge ses images. Ne mettre à jour que « Reprendre » et « Chaînes récentes ».
7. **Zapping dans les favoris** : ▲ ▼ dans le lecteur parcourent tes favoris quand la chaîne vient de Ma liste (déjà le cas), à étendre aux Matchs.
8. ✅ *Fait en 1.17* — **Historique effaçable** : retirer un film de « Reprendre » (bouton rouge, ou appui long).
9. **Recherche plus légère** : la recherche télécharge tout le catalogue la première fois (lourd sur TV). Chercher d'abord dans les catégories déjà ouvertes, puis dans le reste.
10. **Bande-annonce** dans la fiche film quand le serveur la donne (`youtube_trailer`).

### Finitions visuelles
11. Badge de qualité réelle (« 1080p », « 4K ») mesuré pendant la lecture, et gardé sur la vignette de la chaîne.
12. Économiseur d'écran après 10 min sans touche sur les menus (images du Top Shelf en fondu).
13. Logo de chaîne manquant : afficher le nom sur un fond propre plutôt que les initiales.

### Fiabilité
14. Matchs : footao peut changer sa page ; garder le dernier programme connu (déjà fait) et prévenir discrètement s'il n'a pas pu être lu depuis plus d'un jour.
15. Abonnement : l'avertissement d'expiration n'apparaît qu'au démarrage ; l'ajouter dans Réglages en rouge à 7 jours (fait) et sur l'accueil à 3 jours.
