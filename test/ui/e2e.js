/**
 * 端對端錄製：瀏覽器前端 (雲端後端模式) ↔ 本機模擬的 Apps Script 後端。
 * 涵蓋 Google 登入、請假 / 加班 / 簽核、線上打卡 (含定位)、出勤總覽、打卡地點、出勤匯出、帳號管理。
 *
 * 用法：node e2e.js <網站根目錄> <gs 目錄> <gs 檔案,逗號分隔> <輸出 JSON>
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { serve, makeInit, SNAP } = require("./snapshot");
const { createEnv } = require("../gas/gas-mock");

const START = Date.parse("2026-11-30T08:20:00+08:00");
const COMPANY = { latitude: 24.968731, longitude: 121.215658 };
const FAR = { latitude: 25.033964, longitude: 121.564468 };

async function main() {
  const [root, gsDir, gsFiles, outFile] = process.argv.slice(2);

  // ---------- 後端 ----------
  const env = createEnv({
    startTime: START,
    geocodes: { "桃園市中壢區民權路二段147號": { lat: COMPANY.latitude, lng: COMPANY.longitude },
      "桃園市中壢區中央西路二段30號": { lat: 24.9535, lng: 121.2160 } }
  });
  env.load(path.resolve(gsDir), gsFiles.split(","));
  const B = env.context;
  B.initDatabase();
  const boss = { id: "EMP001", role: "Admin", email: "aray6000@gmail.com" };
  B.adminUpdateUser({ id: "EMP002", role: "Manager", _me: boss });
  B.adminUpdateUser({ id: "EMP005", manager_id: "EMP002", _me: boss });
  B.adminUpdateUser({ id: "EMP006", manager_id: "EMP002", _me: boss });
  const emails = ["aray6000@gmail.com", "emp002@example.com", "emp004@example.com", "emp005@example.com", "emp006@example.com"];
  emails.forEach(e => {
    env.idTokens["id-" + e] = { aud: B.getGoogleClientId_(), iss: "accounts.google.com", exp: "9999999999", email_verified: true, email: e };
  });
  let calls = 0;

  // ---------- 前端 ----------
  const server = await serve(path.resolve(root));
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "zh-TW", timezoneId: "Asia/Taipei",
    permissions: ["geolocation"], geolocation: COMPANY, acceptDownloads: true });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
  await ctx.route(/script\.google\.com\/macros/, async route => {
    calls++;
    const body = route.request().postData() || "{}";
    let text;
    try { text = B.doPost({ postData: { contents: body } }).getContent(); }
    catch (e) { text = JSON.stringify({ success: false, message: "HARNESS " + e.message }); }
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: text });
  });
  await ctx.addInitScript(makeInit(false, START));
  const page = await ctx.newPage();
  page.on("dialog", d => d.accept());
  const downloads = [];
  page.on("download", d => downloads.push(d.suggestedFilename()));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.waitForTimeout(700);

  const set = (id, v) => `{ const el = document.getElementById(${JSON.stringify(id)}); if (el) el.value = ${JSON.stringify(v)}; }`;
  const ev = `{ preventDefault() {} }`;
  const login = email => `await App.completeGoogleLogin("id-${email}");`;
  const firstId = (list, cond) => `(App.state.${list}.find(x => ${cond}) || {}).id`;
  const views = ["dashboard", "approvals", "accounts", "hr-management", "attendance-board", "work-locations", "my-attendance", "punch", "history", "calendar", "overtime"];

  const STEPS = [
    ["登入畫面", ``],
    ["老闆 Google 登入", login("aray6000@gmail.com")],
    ...views.map(v => [`老闆 ${v}`, `App.navigate("${v}");`]),
    ["老闆登出", `App.handleLogout();`],

    ["員工登入 (8:25)", `${login("emp005@example.com")}`],
    ["員工打卡頁", `App.navigate("punch"); await App.refreshPunchLocation(true);`],
    ["員工上班打卡", `await App.submitPunch("IN");`],
    ["員工重複打卡", `await App.submitPunch("IN");`],
    ["員工請特休", `App.navigate("apply-leave"); ${set("formLeaveType", "ANNUAL")} App.onFormChange(); ${set("formStartTime", "2026-12-03T08:30")}${set("formEndTime", "2026-12-03T18:00")}${set("formReason", "家庭")} App.onFormChange(); await App.handleLeaveSubmit(${ev});`],
    ["員工請事假 5 天", `App.navigate("apply-leave"); ${set("formLeaveType", "PERSONAL")} App.onFormChange(); ${set("formStartTime", "2026-12-07T08:30")}${set("formEndTime", "2026-12-11T18:00")} App.onFormChange(); await App.handleLeaveSubmit(${ev});`],
    ["員工加班", `App.navigate("overtime"); App.showOvertimeModal(); ${set("otDate", "2026-11-27")}${set("otStart", "18:30")}${set("otEnd", "21:30")}${set("otReason", "上線")} App.calcOtHours(); await App.handleOvertimeSubmit(${ev});`],
    ["員工我的出勤", `App.navigate("my-attendance"); await App.loadMyAttendance();`],
    ["員工被擋出勤總覽", `App.navigate("attendance-board");`],
    ["員工登出", `App.handleLogout();`],

    ["同仁外勤登入", `${login("emp006@example.com")}`, FAR],
    ["同仁外勤打卡缺工地", `App.navigate("punch"); await App.refreshPunchLocation(true); await App.submitPunch("IN");`, FAR],
    ["同仁外勤打卡", `${set("punchSiteName", "台北工地")}${set("punchNote", "會勘")} App.state.punchPhoto = "data:image/png;base64,ZmFrZQ=="; await App.submitPunch("IN");`, FAR],
    ["同仁登出", `App.handleLogout();`],

    ["主管登入", login("emp002@example.com")],
    ["主管簽核清單", `App.navigate("approvals");`],
    ["主管核准特休", `App.openApprovalModal("LEAVE", ${firstId("requests", `x.user_id === "EMP005" && x.leave_type_id === "ANNUAL" && x.status === "PENDING"`)}); ${set("approvalModalComment", "OK")} await App.submitApprovalAction(true);`],
    ["主管初審事假", `App.openApprovalModal("LEAVE", ${firstId("requests", `x.user_id === "EMP005" && x.leave_type_id === "PERSONAL" && x.status === "PENDING"`)}); await App.submitApprovalAction(true);`],
    ["主管核准加班", `App.openApprovalModal("OVERTIME", ${firstId("overtimes", `x.user_id === "EMP005" && x.status === "PENDING"`)}); await App.submitApprovalAction(true);`],
    ["主管出勤總覽", `App.navigate("attendance-board"); await App.loadAttendanceBoard();`],
    ["主管總覽篩選", `App.setBoardFilter("late"); App.setBoardFilter("all");`],
    ["主管看部屬出勤", `App.openAttendanceOf("EMP005");`],
    ["主管打卡地點", `App.navigate("work-locations");`],
    ["主管新增工地", `App.resetLocationForm(); ${set("locName", "中央西路工地")}${set("locType", "工地")}${set("locAddress", "桃園市中壢區中央西路二段30號")}${set("locRadius", "300")}${set("locStart", "2026-11-01")} await App.handleSaveLocation(${ev});`],
    ["主管停用工地", `await App.endLocation((App._locEditList.find(x => x.name === "中央西路工地") || {}).id);`],
    ["主管登出", `App.handleLogout();`],

    ["人資登入 (下班時間)", login("emp004@example.com"), null, Date.parse("2026-11-30T18:30:00+08:00")],
    ["人資複核事假", `App.navigate("approvals"); App.openApprovalModal("LEAVE", ${firstId("requests", `x.user_id === "EMP005" && x.leave_type_id === "PERSONAL" && x.status === "PENDING"`)}); await App.submitApprovalAction(true);`],
    ["人資出勤總覽", `App.navigate("attendance-board"); await App.loadAttendanceBoard();`],
    ["人資我的出勤 + 匯出區", `App.navigate("my-attendance"); await App.loadMyAttendance();`],
    ["人資匯出出勤", `${set("attExportFrom", "2026-11-01")}${set("attExportTo", "2026-11-30")}${set("attExportUser", "ALL")} await App.exportAttendanceXlsx();`],
    ["人資人事管理", `App.navigate("hr-management");`],
    ["人資同步特休", `await App.syncAllAnnualLeaves();`],
    ["人資新增同仁", `App.openAddUserModal(); ${set("newUserName", "新同仁")}${set("newUserEmail", "new.person@example.com")}${set("newUserHireDate", "2026-05-04")} await App.handleAddUserSubmit(${ev});`],
    ["人資帳號頁被擋", `App.navigate("accounts");`],
    ["人資登出", `App.handleLogout();`],

    ["老闆再登入", login("aray6000@gmail.com")],
    ["老闆帳號管理", `App.navigate("accounts");`],
    ["老闆停用同仁", `await App.toggleAccountStatus("EMP012", "蔡倢羚", false);`],
    ["老闆開通帳號", `${set("grantName", "工地主任")}${set("grantEmail", "site.lead@example.com")}${set("grantHireDate", "2025-01-02")} await App.handleGrantAccess(${ev});`],
    ["老闆出勤總覽", `App.navigate("attendance-board"); await App.loadAttendanceBoard();`],
    ["老闆重新整理", `RELOAD`],
    ["老闆重新整理後", `App.navigate("dashboard");`]
  ];

  const out = [];
  let now = START;
  for (const [label, code, geo, at] of STEPS) {
    now = at || now + 5 * 60 * 1000;
    env.clock.now = now;
    await ctx.setGeolocation(geo || COMPANY);
    await page.evaluate(t => { window.__now = t; const c = document.getElementById("toastContainer"); if (c) c.innerHTML = ""; }, now);
    let err = null;
    try {
      if (code === "RELOAD") { await page.reload(); await page.waitForTimeout(800); }
      else await page.evaluate(`(async () => { ${code} })()`);
    } catch (e) { err = String(e.message).split("\n")[0]; }
    await page.waitForTimeout(300);
    const snap = await page.evaluate(SNAP);
    snap.stepError = err;
    snap.backend = env.snapshot().sheets;
    out.push([label, snap]);
  }
  fs.writeFileSync(outFile, JSON.stringify(out));
  const errs = out.filter(([, s]) => s.stepError || s.errors.length).map(([l, s]) => `${l}: ${s.stepError || ""} ${s.errors.join(" | ")}`);
  console.log(`步驟 ${out.length}，後端呼叫 ${calls} 次，下載 ${downloads.join(", ") || "無"}，有錯誤的步驟 ${errs.length}${errs.length ? "\n  " + errs.join("\n  ") : ""}`);
  await browser.close();
  server.close();
}
main().catch(e => { console.error(e); process.exit(1); });
