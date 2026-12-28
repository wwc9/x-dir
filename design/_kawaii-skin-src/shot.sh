#!/usr/bin/env bash
# shot.sh — 生成 + 审计 + 自检截图（自检产物不入库）
# 用法（工作区根起）：bash design/_kawaii-skin-src/shot.sh [v1|v2] [输出目录]
# 缺省 v2，输出到系统临时目录 xd-kawaii-skin-shots-<ver>/。每个截图用独立 user-data-dir：
# 同一 profile 连续启动会被上一进程的残留锁挡住而静默不出图。
set -u
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
ver="${1:-v2}"
out="${2:-/tmp/xd-kawaii-skin-shots-$ver}"
chrome="/c/Program Files/Google/Chrome/Application/chrome.exe"
case "$ver" in
  v1) keys="strawberry lavender peach mint"; page_name="kawaii-skin-proposals.html" ;;
  *)  keys="sticker dessert lace pop";      page_name="kawaii-skin-proposals-v2.html" ;;
esac
mkdir -p "$out"
node "$here/check.mjs" "$ver" || exit 1
node "$here/build.mjs" "$ver" || exit 1
page="file:///$(cygpath -m "$root")/design/$page_name"

shot() { # shot <hash> <输出文件名> <宽> <高>
  local prof; prof="$(mktemp -d)"
  "$chrome" --headless=new --disable-gpu --hide-scrollbars --no-first-run \
    --user-data-dir="$(cygpath -w "$prof")" --force-device-scale-factor=1 \
    --window-size="$3,$4" --virtual-time-budget=2600 \
    --screenshot="$(cygpath -w "$out/$2")" "$page#$1" >/dev/null 2>&1
  rm -rf "$prof"
  [ -f "$out/$2" ] && echo "✓ $2 $(wc -c < "$out/$2") bytes" || echo "✗ $2"
}

for t in $keys; do
  shot "card=$t" "$t-card.png" 1520 940                       # 整卡（浅 / 深并列 + 控件条 + 说明）
  shot "card=$t&only=light" "$t-light-big.png" 1520 640       # 单列放大：浅色
  shot "card=$t&only=dark" "$t-dark-big.png" 1520 640         # 单列放大：深色
  shot "zoom=$t&mode=light" "$t-light.png" 1360 860           # 1:1 整窗
  shot "zoom=$t&mode=dark" "$t-dark.png" 1360 860
  shot "zoom=$t&mode=light&strip=1" "$t-strip-light.png" 920 200   # 1:1 控件条
  shot "zoom=$t&mode=dark&strip=1" "$t-strip-dark.png" 920 200
done
shot "" "gallery.png" 1520 3800                              # 整页
