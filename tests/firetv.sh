#!/bin/bash
# Raccourcis de test sur la télé Android virtuelle du MacBook Air (à lancer sur l'Air).
#   firetv.sh cle UP DOWN CENTER …   touches ; firetv.sh longok ; firetv.sh photo nom ; firetv.sh js "code"
export PATH=~/zio-android-tools/sdk/platform-tools:$PATH
case $1 in
  cle) shift; for k in "$@"; do case $k in [0-9]*.*|w*) sleep ${k#w};; *) adb shell input keyevent KEYCODE_$k; sleep .25;; esac; done;;
  longok) adb shell input keyevent --longpress KEYCODE_DPAD_CENTER;;
  photo) adb exec-out screencap -p > /tmp/zio-$2.png; sips -s format jpeg -Z 1100 /tmp/zio-$2.png --out /tmp/zio-$2.jpg >/dev/null;;
esac
