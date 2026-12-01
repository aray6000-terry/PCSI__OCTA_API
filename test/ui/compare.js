/**
 * 比對兩份前端錄製結果。用法：node compare.js <舊.json> <新.json> [--summary]
 */
"use strict";
const fs = require("fs");
const [aFile, bFile, flag] = process.argv.slice(2);
const a = JSON.parse(fs.readFileSync(aFile, "utf8"));
const b = JSON.parse(fs.readFileSync(bFile, "utf8"));

if (flag === "--summary") {
  a.forEach(([label, s]) => console.log(label.padEnd(22).slice(0, 22), "|", (s.title || "").slice(0, 14).padEnd(14), "|", s.visible.join(","), "|", s.toasts.join(" / ").slice(0, 90)));
  process.exit(0);
}

function firstDiff(x, y) {
  const n = Math.min(x.length, y.length);
  let i = 0;
  while (i < n && x[i] === y[i]) i++;
  return i;
}

let diffs = 0;
a.forEach(([label, s], idx) => {
  const t = (b[idx] || [])[1];
  if (!t || b[idx][0] !== label) { console.log(`✗ 步驟 ${idx} 名稱不同`); diffs++; return; }
  ["title", "visible", "toasts", "values", "state", "db", "html", "errors", "stepError"].forEach(k => {
    const x = JSON.stringify(s[k]), y = JSON.stringify(t[k]);
    if (x === y) return;
    diffs++;
    if (diffs > 12) return;
    const i = firstDiff(x, y);
    console.log(`✗ [${label}] ${k} 不同\n   舊：…${x.slice(Math.max(0, i - 80), i + 160)}\n   新：…${y.slice(Math.max(0, i - 80), i + 160)}`);
  });
});
console.log(diffs ? `\n共 ${diffs} 處不同` : `✓ 完全一致：${a.length} 個步驟的畫面、表單、提示訊息、狀態與本機資料庫`);
process.exit(diffs ? 1 : 0);
