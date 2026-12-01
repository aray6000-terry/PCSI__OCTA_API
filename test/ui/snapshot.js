/**
 * 前端行為錄製：在無頭瀏覽器以「本機展示模式」操作各畫面，每一步記錄畫面 HTML、表單值、提示訊息、
 * App 狀態與本機資料庫。重構前後各跑一次比對，確認畫面與資料完全相同。
 *
 * 用法：node snapshot.js <網站根目錄> <輸出 JSON>
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const BASE_TIME = Date.parse("2026-11-30T10:00:00+08:00");
const PW = "demo-only-not-a-real-password";

function serve(root) {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
  const server = http.createServer((req, res) => {
    const p = path.join(root, decodeURIComponent(req.url.split("?")[0]).replace(/^\/$/, "/index.html"));
    fs.readFile(p, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": types[path.extname(p)] || "application/octet-stream" });
      res.end(data);
    });
  });
  return new Promise(r => server.listen(0, () => r(server)));
}

// 固定時間與亂數，讓兩次執行完全可重現
const makeInit = (useMock, baseTime) => `
(() => {
  window.__now = ${baseTime || BASE_TIME};
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(window.__now); else super(...a); }
    static now() { return window.__now; }
  }
  FakeDate.parse = RealDate.parse; FakeDate.UTC = RealDate.UTC;
  window.Date = FakeDate;
  let seed = 4242;
  Math.random = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  crypto.getRandomValues = a => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; };
  try {
    if (!sessionStorage.getItem("__init")) {
      localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem("__init", "1");
      ${useMock ? 'localStorage.setItem("LEAVE_SYS_USE_REMOTE_GAS_V1", "false");' : ""}
    }
  } catch (e) {}
  window.__errors = [];
  window.addEventListener("error", e => window.__errors.push(String(e.message)));
  window.addEventListener("unhandledrejection", e => window.__errors.push("rejection: " + String(e.reason && e.reason.message || e.reason)));
})();`;

const SNAP = () => {
  const clone = document.body.cloneNode(true);
  clone.querySelectorAll("script").forEach(s => s.remove());
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach(c => c.remove());
  clone.querySelectorAll("[data-last-click]").forEach(e => e.removeAttribute("data-last-click"));
  ["footerFrontendVersion", "footerBackendVersion"].forEach(id => { const el = clone.querySelector("#" + id); if (el) el.textContent = ""; }); // 版本號不列入比對
  const gsi = clone.querySelector("#gsiBtn");      // Google 登入元件：載入失敗提示依真實等待時間出現，不列入比對
  if (gsi) gsi.innerHTML = "";
  const toast = clone.querySelector("#toastContainer");
  if (toast) toast.innerHTML = "";
  const values = {};
  document.querySelectorAll("input, select, textarea").forEach((el, i) => {
    const key = el.id || el.name || "#" + i;
    values[key] = el.type === "checkbox" || el.type === "radio" ? el.checked : el.value;
  });
  const visible = Array.from(document.querySelectorAll(".view-section.active, .modal.active, .modal-overlay.active")).map(e => e.id);
  return {
    html: clone.innerHTML.replace(/\s+/g, " "),
    values,
    visible,
    toasts: Array.from(document.querySelectorAll("#toastContainer > *")).map(t => t.textContent.trim()),
    title: (document.getElementById("pageTitle") || {}).textContent,
    state: JSON.stringify(window.App && App.state),
    db: localStorage.getItem("LEAVE_SYS_STATE_V1"),
    errors: window.__errors.splice(0)
  };
};

// 每一步：在頁面中執行的程式碼
const VIEWS = ["dashboard", "apply-leave", "overtime", "history", "approvals", "calendar", "hr-management",
  "my-attendance", "attendance-board", "work-locations", "accounts", "system-settings", "settings", "punch", "dashboard"];
const set = (id, v) => `{ const el = document.getElementById(${JSON.stringify(id)}); if (el) { el.value = ${JSON.stringify(v)}; } }`;
const ev = `{ preventDefault() {} }`;
const login = email => `await App.quickLogin(${JSON.stringify(email)}, ${JSON.stringify(PW)});`;
const firstId = (list, cond) => `(App.state.${list}.find(x => ${cond}) || {}).id`;

const STEPS = [
  ["初始畫面", ``],
  ["密碼顯示切換", `App.togglePasswordVisibility("loginPassword", document.querySelector("#loginScreen button") || document.body);`],
  ["登入失敗", `${set("loginEmail", "emp005@example.com")}${set("loginPassword", "wrong")} await App.handleLogin(${ev});`],
  ["快速填入", `App.quickFillLogin("emp005@example.com", ${JSON.stringify(PW)});`],
  ["員工登入", login("emp005@example.com")],
  ...VIEWS.map(v => [`員工畫面 ${v}`, `App.navigate(${JSON.stringify(v)});`]),
  ["請假：預設上午", `App.navigate("apply-leave"); App.applyPresetTime("morning");`],
  ["請假：預設全天", `App.applyPresetTime("full");`],
  ["請假：預設明天", `App.applyPresetTime("tomorrow");`],
  ["請假：預設多天", `App.applyPresetTime("multidays");`],
  ["請假：特休 12/3", `${set("formLeaveType", "ANNUAL")} App.onFormChange(); ${set("formStartTime", "2026-12-03T08:30")}${set("formEndTime", "2026-12-03T18:00")}${set("formReason", "家庭旅遊")} App.onFormChange(); App.calcLiveHours(); await App.handleLeaveSubmit(${ev});`],
  ["請假：重疊", `App.navigate("apply-leave"); ${set("formLeaveType", "SICK")} App.onFormChange(); ${set("formStartTime", "2026-12-03T13:30")}${set("formEndTime", "2026-12-03T18:00")} App.onFormChange(); await App.handleLeaveSubmit(${ev});`],
  ["請假：事假 5 天", `App.navigate("apply-leave"); ${set("formLeaveType", "PERSONAL")} App.onFormChange(); ${set("formStartTime", "2026-12-07T08:30")}${set("formEndTime", "2026-12-11T18:00")}${set("formReason", "出國")} App.onFormChange(); await App.handleLeaveSubmit(${ev});`],
  ["請假：病假半天", `App.navigate("apply-leave"); ${set("formLeaveType", "SICK")} App.onFormChange(); ${set("formStartTime", "2026-12-14T08:30")}${set("formEndTime", "2026-12-14T12:00")} App.onFormChange(); await App.handleLeaveSubmit(${ev});`],
  ["請假：婚假缺附件", `App.navigate("apply-leave"); ${set("formLeaveType", "MARRIAGE")} App.onFormChange(); ${set("formStartTime", "2026-12-16T08:30")}${set("formEndTime", "2026-12-16T18:00")} App.onFormChange(); await App.handleLeaveSubmit(${ev});`],
  ["加班：開啟", `App.navigate("overtime"); App.showOvertimeModal();`],
  ["加班：送出", `${set("otDate", "2026-11-27")}${set("otStart", "18:30")}${set("otEnd", "21:30")}${set("otReason", "上線")} App.calcOtHours(); await App.handleOvertimeSubmit(${ev});`],
  ["加班：跨午夜", `App.showOvertimeModal(); ${set("otDate", "2026-11-28")}${set("otStart", "22:00")}${set("otEnd", "01:00")} App.calcOtHours(); await App.handleOvertimeSubmit(${ev});`],
  ["撤銷待審病假", `App.navigate("dashboard"); App.handleCancelClick(${firstId("requests", `x.user_id === "EMP005" && x.leave_type_id === "SICK" && x.status === "PENDING"`)}, "PENDING"); ${set("cancelReasonInput", "不請了")} await App.executeCancelLeave();`],
  ["歷史：本月", `App.navigate("history"); App.setHistoryPresetRange("this_month");`],
  ["歷史：今年", `App.setHistoryPresetRange("this_year");`],
  ["歷史：近三月", `App.setHistoryPresetRange("last_3_months");`],
  ["歷史：關鍵字", `${set("historyFilterKeyword", "旅遊")} App.applyHistoryFilter();`],
  ["歷史：全部假別切換", `App.toggleAllHistoryTypeCheckboxes(false); App.toggleAllHistoryTypeCheckboxes(true); App.resetHistoryFilter();`],
  ["行事曆：下月", `App.navigate("calendar"); App.changeCalendarMonth(1);`],
  ["行事曆：上上月", `App.changeCalendarMonth(-2);`],
  ["行事曆：今天", `App.resetCalendarToday();`],
  ["員工登出", `App.handleLogout();`],

  ["管理者登入", login("emp001@example.com")],
  ...VIEWS.map(v => [`管理者畫面 ${v}`, `App.navigate(${JSON.stringify(v)});`]),
  ["簽核：頁籤", `App.navigate("approvals"); App.switchApprovalTab("cancels", document.querySelectorAll(".tab-btn")[1]); App.switchApprovalTab("overtimes", document.querySelectorAll(".tab-btn")[2]); App.switchApprovalTab("history", document.querySelectorAll(".tab-btn")[3]); App.switchApprovalTab("leaves", document.querySelectorAll(".tab-btn")[0]);`],
  ["簽核：核准特休", `App.openApprovalModal("LEAVE", ${firstId("requests", `x.user_id === "EMP005" && x.leave_type_id === "ANNUAL" && x.status === "PENDING"`)}); ${set("approvalModalComment", "OK")} await App.submitApprovalAction(true);`],
  ["簽核：初審事假", `App.openApprovalModal("LEAVE", ${firstId("requests", `x.user_id === "EMP005" && x.leave_type_id === "PERSONAL" && x.status === "PENDING"`)}); await App.submitApprovalAction(true);`],
  ["簽核：加班退回無理由", `App.openApprovalModal("OVERTIME", ${firstId("overtimes", `x.user_id === "EMP005" && x.status === "PENDING"`)}); ${set("approvalModalComment", "")} await App.submitApprovalAction(false);`],
  ["簽核：加班核准", `App.openApprovalModal("OVERTIME", ${firstId("overtimes", `x.user_id === "EMP005" && x.status === "PENDING"`)}); await App.submitApprovalAction(true);`],
  ["簽核：批次全選", `App.navigate("approvals"); App.switchApprovalTab("overtimes", document.querySelectorAll(".tab-btn")[2]); App.toggleBulkSelectAll(true); App.onBulkRowToggle();`],
  ["簽核：批次退回缺理由", `await App.submitBulkApproval(false);`],
  ["簽核：清除選取", `App.clearBulkSelection();`],
  ["人資：同步特休", `App.navigate("hr-management"); await App.syncAllAnnualLeaves();`],
  ["人資：同步假日", `await App.syncHolidays();`],
  ["人資：新增同仁視窗", `App.openAddUserModal(); ${set("newUserName", "新同仁")}${set("newUserEmail", "new.person@example.com")}${set("newUserHireDate", "2026-05-04")} App.previewNewUserAnnualLeave();`],
  ["人資：新增同仁送出", `await App.handleAddUserSubmit(${ev});`],
  ["帳號：開通", `App.navigate("accounts"); ${set("grantName", "工地主任")}${set("grantEmail", "site.lead@example.com")}${set("grantHireDate", "2025-01-02")} await App.handleGrantAccess(${ev});`],
  ["打卡地點：表單", `App.navigate("work-locations"); App.resetLocationForm();`],
  ["系統設定", `App.navigate("system-settings"); App.renderSystemSettings();`],
  ["管理者登出", `App.handleLogout();`],

  ["人資登入", login("emp004@example.com")],
  ["人資：簽核清單", `App.navigate("approvals");`],
  ["人資：複核事假", `App.openApprovalModal("LEAVE", ${firstId("requests", `x.user_id === "EMP005" && x.leave_type_id === "PERSONAL" && x.status === "PENDING"`)}); await App.submitApprovalAction(true);`],
  ["人資：系統設定被擋", `App.navigate("system-settings");`],
  ["人資：帳號被擋", `App.navigate("accounts");`],
  ["人資登出", `App.handleLogout();`],

  ["員工再登入", login("emp005@example.com")],
  ["銷假：已核准特休", `App.navigate("dashboard"); App.handleCancelClick(${firstId("requests", `x.user_id === "EMP005" && x.leave_type_id === "ANNUAL" && x.status === "APPROVED"`)}, "APPROVED"); ${set("cancelReasonInput", "提早回來")} await App.executeCancelLeave();`],
  ["員工：被擋的畫面", `App.navigate("hr-management"); App.navigate("accounts"); App.navigate("attendance-board");`],
  ["員工：歷史", `App.navigate("history"); App.setHistoryPresetRange("all");`],
  ["員工：重新整理 (快取秒開)", `RELOAD`],
  ["員工：重新整理後儀表板", `App.navigate("dashboard");`],
  ["員工最後登出", `App.handleLogout();`],
  ["管理者核准銷假", `${login("emp001@example.com")} App.navigate("approvals"); App.openApprovalModal("CANCEL_LEAVE", ${firstId("requests", `x.status === "CANCEL_PENDING"`)}); await App.submitApprovalAction(true);`]
];

async function main() {
  const [root, outFile] = process.argv.slice(2);
  const server = await serve(path.resolve(root));
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "zh-TW", timezoneId: "Asia/Taipei" });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
  await ctx.addInitScript(makeInit(true));
  const page = await ctx.newPage();
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  await page.goto(url);
  await page.waitForTimeout(600);

  const out = [];
  for (const [label, code] of STEPS) {
    await page.evaluate(() => { window.__now += 5000; const t = document.getElementById("toastContainer"); if (t) t.innerHTML = ""; });
    let err = null;
    try {
      if (code === "RELOAD") { await page.reload(); await page.waitForTimeout(600); }
      else await page.evaluate(`(async () => { ${code} })()`);
    } catch (e) { err = String(e.message).split("\n")[0]; }
    await page.waitForTimeout(250);
    const snap = await page.evaluate(SNAP);
    snap.stepError = err;
    out.push([label, snap]);
  }
  fs.writeFileSync(outFile, JSON.stringify(out));
  const errs = out.filter(([, s]) => s.stepError || s.errors.length).map(([l, s]) => `${l}: ${s.stepError || ""} ${s.errors.join(" | ")}`);
  console.log(`步驟 ${out.length}，有錯誤的步驟 ${errs.length}${errs.length ? "\n  " + errs.join("\n  ") : ""}`);
  await browser.close();
  server.close();
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { serve, makeInit, SNAP };
