# Installer Zio TV sur ton iPhone

L'app iPhone est une coquille, comme sur la TV. Au démarrage, elle charge la dernière version publiée sur
https://ziovisuals.github.io/zio-tv/. Les nouveautés arrivent donc sans réinstaller. Sans internet, elle utilise la copie intégrée.

Ce qui change par rapport à un site web : l'app peut lire ton abonnement en http, et les vidéos passent par le
**lecteur d'iOS**. Tu as donc le plein écran, la rotation, **AirPlay** vers la TV et les sous-titres.

## Une seule fois : installer Xcode

1. Sur le Mac, ouvre l'**App Store**, cherche **Xcode**, puis clique sur « Obtenir ». C'est gratuit (environ 10 Go, compte 1 h).
2. Ouvre Xcode une fois. Accepte la licence, laisse-le installer ses composants et coche **iOS**.
3. Dans **Xcode > Réglages > Comptes**, ajoute ton identifiant Apple (le bouton « + »).

## Installer l'app sur l'iPhone

1. Branche l'iPhone au Mac en USB. Sur l'iPhone, touche « Se fier à cet ordinateur ».
2. Sur l'iPhone, active **Réglages > Confidentialité et sécurité > Mode développeur**. L'iPhone redémarre.
3. Dans le Terminal :

   ```bash
   cd ~/Documents/zio-livrables/2026-12/zio-tv/iphone && npm install && npm run sync && open ios/App/App.xcodeproj
   ```

4. Dans Xcode :
   - à gauche, clique sur **App** (l'icône bleue), puis sur l'onglet **Signing & Capabilities** ;
   - dans **Team**, choisis ton nom (« Personal Team ») ;
   - si Xcode dit que l'identifiant est déjà pris, remplace `fr.ziovisuals.ziotv` par `fr.ziovisuals.ziotv2` ;
   - en haut, choisis ton iPhone dans la liste des appareils, puis clique sur ▶.
5. La première fois, l'iPhone refuse d'ouvrir l'app. Va dans **Réglages > Général > VPN et gestion de l'appareil**, touche ton identifiant, puis « Faire confiance ».

## Bon à savoir

- **Compte Apple gratuit** : l'app s'arrête au bout de **7 jours**. Rebranche l'iPhone et refais ▶ dans Xcode : tes réglages et ton abonnement sont gardés. Avec le compte développeur (99 €/an), c'est un an.
- **Formats** : iOS lit le direct en `.m3u8` (l'app le choisit d'office pour les comptes Xtream), ainsi que les films `.mp4`. Les films `.mkv` ne passent pas sur iPhone.
- **Gestes** :
  - un appui long sur une vignette ouvre ses actions : Ma liste, retirer de l'historique, masquer une catégorie, rappel de match ;
  - glisser depuis le bord gauche referme une fiche ;
  - en direct, glisser vers le haut ou le bas change de chaîne.
- **Ton abonnement** : colle-le dans **Réglages** de l'app, comme sur la TV. Il reste sur le téléphone.
