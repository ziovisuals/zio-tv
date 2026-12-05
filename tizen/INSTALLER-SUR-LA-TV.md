# Installer Zio TV sur la Samsung QLED 55" (Q60D, Tizen)

L'app installée sur la TV est une « coquille » : à chaque démarrage, elle charge la dernière
version publiée sur https://ziovisuals.github.io/zio-tv/ . Sans internet, elle utilise la copie
embarquée. **Tu n'installes qu'une fois ; les mises à jour se font en ligne.**

## 1. Sur le Mac : Tizen Studio (une seule fois)

1. Télécharge **Tizen Studio** (version « with IDE installer ») sur developer.tizen.org et installe-le
   dans `~/tizen-studio`.
2. Ouvre le **Package Manager** :
   - onglet *Main SDK* : installe **Tizen SDK tools** ;
   - onglet *Extension SDK* : installe **Samsung TV Extensions** et **Samsung Certificate Extension**.

## 2. Sur la TV : le mode développeur (une seule fois)

1. Note l'adresse IP du Mac : *Réglages Système → Wi-Fi → Détails* (ex. `192.168.1.40`).
2. Sur la TV, ouvre **Apps**, puis tape **1 2 3 4 5** à la télécommande (pavé numérique virtuel).
3. Mets **Developer mode** sur **On**, entre l'IP du Mac, valide.
4. **Éteins et rallume la TV** (redémarrage complet : maintiens le bouton Power jusqu'au logo).
5. Note l'IP de la TV : *Paramètres → Général → Réseau → État du réseau → Paramètres IP*.

## 3. Le certificat Samsung (une seule fois)

1. Dans Tizen Studio : *Tools → Certificate Manager → +*.
2. Choisis **Samsung**, puis **TV**, crée un profil (ex. `ZioTV`).
3. Connecte-toi avec un compte Samsung quand on te le demande.
4. Pour le certificat « distributeur », ajoute l'identifiant de la TV (DUID) : avec la TV connectée
   (étape 4 ci-dessous), Tizen Studio le propose automatiquement.

## 4. Installer

Le Mac et la TV sur le même Wi-Fi, dans le Terminal :

```bash
cd ~/Documents/zio-livrables/2026-12/zio-tv
bash tizen/install-tv.sh 192.168.1.XX
```

(remplace `192.168.1.XX` par l'IP de la TV). Le script construit le paquet, le signe, l'installe et
lance **Zio TV**. Elle apparaît ensuite dans *Apps*.

Ensuite : *Réglages → Xtream Codes* (ou M3U) dans l'app pour entrer ton abonnement.

## Mettre à jour l'app

1. Modifie les fichiers (ou demande à Claude), et change `VERSION` dans `js/app.js`.
2. Publie :
   ```bash
   cd ~/Documents/zio-livrables/2026-12/zio-tv && git commit -am "maj" && git push
   ```
3. Attends ~1 minute (GitHub Pages republie), puis **ferme et relance Zio TV** sur la TV.
   La version affichée dans *Réglages* confirme la mise à jour, avec « en ligne ».

Réinstaller n'est nécessaire que si on change la coquille elle-même (rare) ou le certificat
(il expire au bout de quelques années).

## En cas de souci

- **« TV introuvable »** : même Wi-Fi ? mode développeur avec la bonne IP du Mac ? TV redémarrée ?
- **Erreur de signature** : le certificat doit être de type *Samsung / TV* et contenir le DUID de la TV.
- **L'app affiche « intégrée » au lieu de « en ligne »** dans Réglages : la TV n'a pas joint le site
  au démarrage (internet coupé) ; elle tourne sur la copie embarquée, relance-la plus tard.
