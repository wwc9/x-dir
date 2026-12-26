#!/usr/bin/env bash
# errs.sh <html文件名> [hash] — 打印页面加载期的控制台错误
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu --no-first-run \
  --user-data-dir="$(cygpath -w /tmp/xd-shot-profile)" --enable-logging=stderr --v=0 --virtual-time-budget=2200 \
  --dump-dom "file:///E:/Code/AIProject/x-dir/design/$1#$2" 2>&1 >/dev/null | grep -o 'CONSOLE.*' | head -5
