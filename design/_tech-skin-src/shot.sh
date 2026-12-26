#!/usr/bin/env bash
# shot.sh <html文件名> <hash> <输出png(相对本目录)> [宽] [高]
f="$1"; h="$2"; o="$3"; w="${4:-1440}"; hh="${5:-900}"
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu --hide-scrollbars --no-first-run \
  --user-data-dir="$(cygpath -w /tmp/xd-shot-profile)" --force-device-scale-factor=1 --window-size="$w,$hh" \
  --virtual-time-budget=2600 --screenshot="$(cygpath -w "$PWD/$o")" \
  "file:///E:/Code/AIProject/x-dir/design/$f#$h" >/dev/null 2>&1
ls -la --time-style=+%H:%M:%S "$o" | awk '{print $6, $5, $7}'
