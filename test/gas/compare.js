/**
 * 比對重構前後的後端行為紀錄。
 * 用法：node compare.js <基準 gs 目錄> <檔案清單> <新 gs 目錄> <檔案清單>
 * 兩邊每一步的回應、最後的試算表內容、指令碼屬性、寄出的信、雲端檔案都必須完全相同。
 */
"use strict";
const { run } = require("./scenario");

const [baseDir, baseFiles, newDir, newFiles] = process.argv.slice(2);
const a = run(baseDir, baseFiles.split(","));
const b = run(newDir, newFiles.split(","));

let diffs = 0;
const show = (where, x, y) => {
  if (diffs++ < 15) console.log(`✗ ${where}\n   舊：${JSON.stringify(x).slice(0, 300)}\n   新：${JSON.stringify(y).slice(0, 300)}`);
};
function deep(where, x, y) {
  if (JSON.stringify(x) === JSON.stringify(y)) return;
  if (x && y && typeof x === "object" && typeof y === "object") {
    const keys = new Set(Object.keys(x).concat(Object.keys(y)));
    keys.forEach(k => deep(`${where}.${k}`, x[k], y[k]));
    if (Array.isArray(x) || Array.isArray(y)) return;
    // 物件鍵順序不同也算不同 (前端不受影響，但仍提出來看)
    if (JSON.stringify(Object.keys(x)) !== JSON.stringify(Object.keys(y)) && keys.size === Object.keys(x).length && keys.size === Object.keys(y).length) {
      const sx = JSON.stringify(x, Object.keys(x).sort()), sy = JSON.stringify(y, Object.keys(y).sort());
      if (sx === sy) show(where + " (僅鍵順序不同)", Object.keys(x), Object.keys(y));
    }
    return;
  }
  show(where, x, y);
}

if (a.transcript.length !== b.transcript.length) console.log(`步驟數不同：${a.transcript.length} vs ${b.transcript.length}`);
a.transcript.forEach(([label, res], i) => {
  const other = b.transcript[i] || [];
  if (other[0] !== label) { show(`步驟 ${i} 名稱`, label, other[0]); return; }
  deep(`[${label}]`, res, other[1]);
});
deep("最終狀態", a.final, b.final);

console.log(diffs ? `\n共 ${diffs} 處不同` : `✓ 完全一致：${a.transcript.length} 個步驟、${Object.keys(a.final.sheets).length} 張工作表、${a.final.mails.length} 封信、${a.final.driveFiles.length} 個雲端檔案`);
process.exit(diffs ? 1 : 0);
