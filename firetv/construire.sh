#!/bin/bash
# Fabrique l'app Fire TV sur le MacBook Air (outils dans ~/zio-android-tools) et la rapporte ici.
#   ./construire.sh          version finale signée  -> ../tv.apk
#   ./construire.sh test     version de test (copie intégrée, inspectable) -> build/test.apk
set -e
cd "$(dirname "$0")"; AIR=ziostudioschool@100.82.8.75; D=zio-android-tools/projet
if [ "$1" = test ]; then ZIOTV_URL=__ node prepare.js; V=Debug; v=debug; else node prepare.js; V=Release; v=release; fi
ssh $AIR "mkdir -p $D"
if [ ! -f cle/ziotv.jks ]; then
  mkdir -p cle; P=$(openssl rand -hex 16); echo "pass=$P" > cle/cle.properties; chmod 600 cle/cle.properties
  ssh $AIR "rm -f $D/k.jks; read P; ~/zio-android-tools/jdk/Contents/Home/bin/keytool -genkeypair -keystore $D/k.jks -alias ziotv -keyalg RSA -keysize 2048 -validity 20000 -dname 'CN=Zio TV' -storepass \$P -keypass \$P 2>/dev/null" <<< "$P"
  scp -q $AIR:$D/k.jks cle/ziotv.jks; ssh $AIR "rm $D/k.jks"
fi
rsync -a --delete --exclude build --exclude .gradle ./ $AIR:$D/
ssh $AIR "cd $D && export JAVA_HOME=~/zio-android-tools/jdk/Contents/Home ANDROID_HOME=~/zio-android-tools/sdk && ~/zio-android-tools/gradle-8.14.3/bin/gradle -q assemble$V ${CODE:+-Pcode=$CODE} 2>&1 | grep -v '^Note:'; test -f app/build/outputs/apk/$v/app-$v.apk"
mkdir -p build
if [ $v = debug ]; then scp -q $AIR:$D/app/build/outputs/apk/debug/app-debug.apk build/test.apk; ls -lh build/test.apk; else scp -q $AIR:$D/app/build/outputs/apk/release/app-release.apk ../tv.apk; ls -lh ../tv.apk
  # tv.json annonce la version aux apps déjà installées : il doit toujours partir avec tv.apk.
  C=$(sed -n "s/.*?: \([0-9]*\)) as int.*/\1/p" app/build.gradle); N=$(sed -n "s/.*versionName '\([^']*\)'.*/\1/p" app/build.gradle)
  test -n "$C" -a -n "$N"
  echo "{\"code\":$C,\"name\":\"$N\",\"sha\":\"$(shasum -a 256 ../tv.apk | cut -d' ' -f1)\"}" > ../tv.json; cat ../tv.json
fi
