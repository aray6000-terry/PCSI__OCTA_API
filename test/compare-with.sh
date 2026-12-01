#!/usr/bin/env bash
# =============================================================================
# 行為比對測試：拿「目前的程式」和「指定的舊版本」跑同一組操作，確認結果完全相同。
# 適合在重構、整理程式碼之後執行 (功能有刻意修改時，差異處就是修改的效果，請逐一確認)。
#
# 用法：  test/compare-with.sh <舊版 git ref>      例：test/compare-with.sh HEAD~1
# 需要：  Node.js、Playwright、Google Chrome (/usr/bin/google-chrome)
#
# 三組測試：
#   1. 後端：在 Node 模擬 Google 試算表，跑 200 多個 API 步驟，比對回應與最後的試算表內容
#   2. 前端 (本機展示模式)：無頭瀏覽器操作各畫面，比對畫面、表單、提示訊息與本機資料
#   3. 前後端整合 (雲端模式)：前端連到模擬後端，涵蓋登入、打卡、簽核、出勤總覽、匯出
# =============================================================================
set -euo pipefail
REF="${1:?請指定舊版 git ref，例如 HEAD~1}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OLD="$(mktemp -d)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OLD" "$OUT"' EXIT
export TZ=Asia/Taipei
export NODE_PATH="${NODE_PATH:-$(npm root -g)}"

git -C "$ROOT" archive "$REF" | tar -x -C "$OLD"

# 後端檔案清單 (GoogleSheet_Client.gs 是程式庫模式的橋接檔，不載入)
gs_list() { (cd "$1" && ls *.gs | grep -v '^GoogleSheet_Client.gs$' | paste -sd, -); }
OLD_GS="$(gs_list "$OLD/google-apps-script")"
NEW_GS="$(gs_list "$ROOT/google-apps-script")"

echo "▶ 1/3 後端 API 行為比對 ($REF → 目前)"
(cd "$ROOT/test/gas" && node compare.js "$OLD/google-apps-script" "$OLD_GS" "$ROOT/google-apps-script" "$NEW_GS")

echo "▶ 2/3 前端畫面比對 (本機展示模式)"
(cd "$ROOT/test/ui" && node snapshot.js "$OLD" "$OUT/ui-old.json" && node snapshot.js "$ROOT" "$OUT/ui-new.json" \
  && node compare.js "$OUT/ui-old.json" "$OUT/ui-new.json")

echo "▶ 3/3 前後端整合比對 (雲端模式)"
(cd "$ROOT/test/ui" && node e2e.js "$OLD" "$OLD/google-apps-script" "$OLD_GS" "$OUT/e2e-old.json" \
  && node e2e.js "$ROOT" "$ROOT/google-apps-script" "$NEW_GS" "$OUT/e2e-new.json" \
  && node compare.js "$OUT/e2e-old.json" "$OUT/e2e-new.json")

echo "✓ 全部一致"
