/**
 * 後端行為錄製腳本：用同一組操作跑一遍 .gs 程式，輸出完整紀錄 (每次回應 + 最後的試算表 / 屬性 / 寄信 / 雲端檔案)。
 * 重構前後各跑一次、比對兩份紀錄完全相同，即代表對外行為沒有改變。
 *
 * 用法：node scenario.js <gs 目錄> <載入順序檔案,逗號分隔> [輸出檔]
 */
"use strict";
const fs = require("fs");
const { createEnv } = require("./gas-mock");

const COMPANY = { lat: 24.968731, lng: 121.215658 };
const FAR = { lat: 25.033964, lng: 121.564468 }; // 台北 101，離公司很遠
const PNG = "data:image/png;base64," + Buffer.from("fake-png-bytes").toString("base64");

function run(dir, files) {
  const env = createEnv({
    geocodes: {
      "桃園市中壢區民權路二段147號": COMPANY,
      "桃園市中壢區中央西路二段30號": { lat: 24.9535, lng: 121.2160 },
      "新北市板橋區縣民大道二段7號": { lat: 25.0141, lng: 121.4637 }
    }
  });
  env.load(dir, files);
  const out = [];
  const tokens = {};
  const ctx = env.context;
  const T = s => { env.clock.now = Date.parse(s + "+08:00"); };

  const rec = (label, fn) => {
    let res;
    try { res = fn(); } catch (e) { res = { THROWN: String(e && e.message || e) }; }
    const copy = res === undefined ? null : JSON.parse(JSON.stringify(res));
    if (copy && typeof copy === "object") delete copy.apiVersion; // 版本號不列入比對
    out.push([label, copy]);
    return res;
  };
  const post = (label, who, body) => rec(label, () => {
    const payload = Object.assign({}, body, who ? { token: tokens[who] } : {});
    const res = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent());
    if (res && res.renewedToken && who) tokens[who] = res.renewedToken;
    return res;
  });
  const login = (who, email) => {
    env.idTokens["id-" + email] = { aud: ctx.getGoogleClientId_ ? ctx.getGoogleClientId_() : "", iss: "https://accounts.google.com",
      exp: String(Math.floor(env.clock.now / 1000) + 3600), email_verified: "true", email };
    const r = post("googleLogin " + who, null, { action: "googleLogin", idToken: "id-" + email });
    if (r && r.token) tokens[who] = r.token;
    return r;
  };
  const sheet = name => env.active.getSheetByName(name);
  const setCell = (sheetName, id, col, value) => {
    const sh = sheet(sheetName), rows = sh._rows, c = rows[0].indexOf(col);
    const r = rows.findIndex(row => String(row[0]) === id);
    sh.getRange(r + 1, c + 1).setValue(value);
  };

  // ---------- 1. 建表 ----------
  T("2026-11-30T08:00:00");
  rec("initDatabase", () => ctx.initDatabase());
  rec("initDatabase again", () => ctx.initDatabase(false));
  post("ping", null, { action: "ping" });
  post("no token", null, { action: "getBootstrapData" });
  post("bad token", null, { action: "getBootstrapData", token: "abc.def" });

  // ---------- 2. 登入 ----------
  login("boss", "aray6000@gmail.com");              // 超級使用者第一次登入：綁定老闆帳號
  login("nobody", "nobody@example.com");
  login("emp002", "emp002@example.com");
  login("emp003", "emp003@example.com");
  login("hr", "emp004@example.com");
  login("emp005", "emp005@example.com");
  login("emp006", "emp006@example.com");
  rec("googleLogin bad", () => ctx.googleLogin("x".repeat(5000)));
  env.idTokens["id-wrongaud"] = { aud: "other", iss: "accounts.google.com", exp: "9999999999", email_verified: true, email: "emp002@example.com" };
  post("googleLogin wrong aud", null, { action: "googleLogin", idToken: "id-wrongaud" });
  post("googleLogin unknown token", null, { action: "googleLogin", idToken: "id-missing" });

  // ---------- 3. 帳號管理 ----------
  post("update emp002 → Manager", "boss", { action: "adminUpdateUser", id: "EMP002", role: "Manager" });
  login("emp002", "emp002@example.com");
  post("emp005 manager → EMP002", "boss", { action: "adminUpdateUser", id: "EMP005", manager_id: "EMP002", hire_date: "2024-10-21" });
  post("emp006 manager → EMP002", "hr", { action: "adminUpdateUser", id: "EMP006", manager_id: "EMP002" });
  post("hr cannot change role", "hr", { action: "adminUpdateUser", id: "EMP006", role: "HR" });
  post("invalid role", "boss", { action: "adminUpdateUser", id: "EMP006", role: "King" });
  post("self disable", "boss", { action: "adminUpdateUser", id: "EMP001", status: "disabled" });
  post("bad email", "boss", { action: "adminUpdateUser", id: "EMP003", email: "nope" });
  post("dup email", "boss", { action: "adminUpdateUser", id: "EMP003", email: "emp002@example.com" });
  post("email change", "boss", { action: "adminUpdateUser", id: "EMP003", email: "Emp003.New@Example.com" });
  post("manager self", "boss", { action: "adminUpdateUser", id: "EMP003", manager_id: "EMP003" });
  post("disable emp012", "boss", { action: "adminUpdateUser", id: "EMP012", status: "disabled" });
  post("bad status", "boss", { action: "adminUpdateUser", id: "EMP012", status: "sleeping" });
  post("unknown user", "boss", { action: "adminUpdateUser", id: "EMP999", name: "x" });
  login("emp012", "emp012@example.com");
  login("emp003", "emp003.new@example.com");
  post("employee admin action", "emp005", { action: "adminUpdateBalance", balanceId: "x", totalHours: 1 });
  post("create user", "hr", { action: "adminCreateUser", name: "新同仁", email: "New.Person@Example.com", department_name: "工程部", hire_date: "2026-05-04" });
  post("create dup", "hr", { action: "adminCreateUser", name: "重複", email: "new.person@example.com" });
  post("create bad email", "hr", { action: "adminCreateUser", name: "x", email: "bad" });
  post("hr create admin", "hr", { action: "adminCreateUser", name: "x", email: "x@example.com", role: "Admin" });
  post("create with id", "boss", { action: "adminCreateUser", id: "EMP050", name: "指定編號", email: "emp050@example.com", role: "Manager", department_id: "DEPT_X", department_name: "特別部" });
  login("emp013", "new.person@example.com");

  // ---------- 4. Bootstrap ----------
  ["boss", "hr", "emp002", "emp005"].forEach(w => post("bootstrap " + w, w, { action: "getBootstrapData", shouldSync: w === "boss" }));
  post("bootstrap sync by employee", "emp005", { action: "getBootstrapData", shouldSync: true });

  // ---------- 5. 請假 ----------
  post("calc hours", "emp005", { action: "calculateHours", startTime: "2026-12-03 08:30", endTime: "2026-12-04 12:00" });
  post("leave missing", "emp005", { action: "applyLeave", leaveTypeId: "ANNUAL" });
  post("leave A annual", "emp005", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2026-12-03 08:30", endTime: "2026-12-03 18:00", reason: "家庭" });
  post("leave overlap", "emp005", { action: "applyLeave", leaveTypeId: "SICK", startTime: "2026-12-03 13:30", endTime: "2026-12-03 18:00" });
  post("leave B sick", "emp005", { action: "applyLeave", leaveTypeId: "SICK", startTime: "2026-12-04 08:30", endTime: "2026-12-04 12:00", reason: "看醫生" });
  post("leave C personal long", "emp005", { action: "applyLeave", leaveTypeId: "PERSONAL", startTime: "2026-12-07 08:30", endTime: "2026-12-11 18:00", reason: "出國" });
  post("leave D menstrual", "emp005", { action: "applyLeave", leaveTypeId: "MENSTRUAL", startTime: "2026-12-14 08:30", endTime: "2026-12-14 18:00" });
  post("leave menstrual month cap", "emp005", { action: "applyLeave", leaveTypeId: "MENSTRUAL", startTime: "2026-12-15 08:30", endTime: "2026-12-15 12:00" });
  post("leave marriage no att", "emp005", { action: "applyLeave", leaveTypeId: "MARRIAGE", startTime: "2026-12-16 08:30", endTime: "2026-12-16 18:00" });
  post("leave E marriage", "emp005", { action: "applyLeave", leaveTypeId: "MARRIAGE", startTime: "2026-12-16 08:30", endTime: "2026-12-17 18:00", attachmentUrl: "https://x.example/a.jpg" });
  post("leave marriage too long", "emp005", { action: "applyLeave", leaveTypeId: "MARRIAGE", startTime: "2027-03-01 08:30", endTime: "2027-03-12 18:00", attachmentUrl: "https://x" });
  post("leave comp none", "emp005", { action: "applyLeave", leaveTypeId: "COMP", startTime: "2026-12-18 08:30", endTime: "2026-12-18 18:00" });
  post("leave cross year", "emp005", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2026-12-31 08:30", endTime: "2027-01-04 18:00" });
  post("leave far year", "emp005", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2028-03-01 08:30", endTime: "2028-03-01 18:00" });
  post("leave weekend", "emp005", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2026-12-05 08:30", endTime: "2026-12-06 18:00" });
  post("leave bereavement min unit", "emp005", { action: "applyLeave", leaveTypeId: "BEREAVEMENT", startTime: "2026-12-21 08:30", endTime: "2026-12-21 12:00", attachmentUrl: "https://x" });
  post("leave unknown type", "emp005", { action: "applyLeave", leaveTypeId: "NOPE", startTime: "2026-12-21 08:30", endTime: "2026-12-21 12:00" });
  post("leave maternity default", "emp006", { action: "applyLeave", leaveTypeId: "MATERNITY", startTime: "2027-02-01 08:30", endTime: "2027-02-02 18:00", attachmentUrl: "https://x" });
  post("leave annual over quota", "emp013", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2026-12-21 08:30", endTime: "2026-12-25 18:00" });
  post("leave F annual 2027", "emp005", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2027-01-05 08:30", endTime: "2027-01-05 12:00", requestId: "REQ-20261130-080000-1234" });
  post("leave G personal emp006", "emp006", { action: "applyLeave", leaveTypeId: "PERSONAL", startTime: "2026-12-22 13:30", endTime: "2026-12-22 18:00", reason: "辦事" });
  post("leave H boss annual", "boss", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2026-12-28 08:30", endTime: "2026-12-29 18:00" });
  post("leave I sick lots", "emp006", { action: "applyLeave", leaveTypeId: "SICK", startTime: "2026-01-05 08:30", endTime: "2026-02-13 18:00" });

  const reqs = () => ctx.sheetToObjects(sheet("leave_requests")).filter(r => !/^REQ-2026081/.test(r.id));
  const reqId = (user, start) => (reqs().find(r => r.user_id === user && String(r.start_time).indexOf(start) !== -1) || {}).id;

  // ---------- 6. 加班 ----------
  post("ot missing", "emp005", { action: "applyOvertime", date: "2026-12-01" });
  post("ot bad time", "emp005", { action: "applyOvertime", date: "2026-12-01", startTime: "abc", endTime: "21:00" });
  post("ot too long", "emp005", { action: "applyOvertime", date: "2026-12-01", startTime: "06:00", endTime: "20:00" });
  post("ot bad date", "emp005", { action: "applyOvertime", date: "not-a-date", startTime: "18:30", endTime: "21:30" });
  post("ot 1", "emp005", { action: "applyOvertime", date: "2026-11-27", startTime: "18:30", endTime: "21:30", hours: 99, reason: "上線" });
  post("ot 2 midnight", "emp005", { action: "applyOvertime", date: "2026-11-28", startTime: "22:00", endTime: "01:15" });
  post("ot 3 emp006", "emp006", { action: "applyOvertime", date: "2026-11-26", startTime: "18:00", endTime: "20:00", overtimeId: "OT-20261126-200000-5555" });
  const ots = () => ctx.sheetToObjects(sheet("overtime_requests")).filter(o => o.id !== "OT-20260810-001");

  // ---------- 7. 簽核 ----------
  T("2026-11-30T10:00:00");
  const A = reqId("EMP005", "2026-12-03"), B = reqId("EMP005", "2026-12-04"), C = reqId("EMP005", "2026-12-07"),
    D = reqId("EMP005", "2026-12-14"), E = reqId("EMP005", "2026-12-16"), G = reqId("EMP006", "2026-12-22"),
    H = reqId("EMP001", "2026-12-28"), F = reqId("EMP005", "2027-01-05");
  post("review unknown", "emp002", { action: "approveLeave", requestId: "REQ-NOPE" });
  post("review not manager", "emp003", { action: "approveLeave", requestId: A });
  post("review self", "emp005", { action: "approveLeave", requestId: A });
  post("approve A", "emp002", { action: "approveLeave", requestId: A, comment: "OK" });
  post("approve A again", "emp002", { action: "approveLeave", requestId: A });
  post("reject B", "emp002", { action: "rejectLeave", requestId: B, comment: "不行" });
  post("approve C step1", "emp002", { action: "approveLeave", requestId: C });
  post("approve C manager step2", "emp002", { action: "approveLeave", requestId: C });
  post("approve C emp step2", "emp003", { action: "approveLeave", requestId: C });
  post("approve C hr", "hr", { action: "approveLeave", requestId: C, comment: "HR OK" });
  post("boss self approve H", "boss", { action: "approveLeave", requestId: H });
  post("admin approve G", "boss", { action: "approveLeave", requestId: G });
  post("ot review unknown", "emp002", { action: "approveOvertime", overtimeId: "OT-NOPE" });
  post("ot approve 1", "emp002", { action: "approveOvertime", overtimeId: ots()[0].id });
  post("ot approve 1 again", "emp002", { action: "approveOvertime", overtimeId: ots()[0].id });
  post("ot reject 2", "emp002", { action: "rejectOvertime", overtimeId: ots()[1].id, comment: "不需要" });
  post("batch reject no comment", "boss", { action: "batchReview", decision: "REJECTED", items: [{ type: "LEAVE", id: E }] });
  post("batch empty", "boss", { action: "batchReview", items: [] });
  post("batch approve", "emp002", { action: "batchReview", decision: "APPROVED", items: [{ type: "LEAVE", id: E }, { type: "OVERTIME", id: ots()[2].id }, { type: "LEAVE", id: "REQ-NOPE" }, { type: "LEAVE", id: F }] });

  // ---------- 8. 撤銷 / 銷假 ----------
  post("cancel pending D", "emp005", { action: "cancelLeave", requestId: D, cancelReason: "不請了" });
  post("cancel someone else's", "emp006", { action: "cancelLeave", requestId: A });
  post("cancel approved A", "emp005", { action: "cancelLeave", requestId: A });
  post("approve cancel A", "emp002", { action: "approveLeave", requestId: A });
  post("cancel approved C", "emp005", { action: "cancelLeave", requestId: C });
  post("reject cancel C", "emp002", { action: "rejectLeave", requestId: C });
  post("cancel rejected B", "emp005", { action: "cancelLeave", requestId: B });
  post("boss cancel own H", "boss", { action: "cancelLeave", requestId: H });
  post("boss approve own cancel H", "boss", { action: "approveLeave", requestId: H });
  post("cancel expired seed", "boss", { action: "cancelLeave", requestId: "REQ-20260815-001" });

  // ---------- 9. 額度 / 同步 ----------
  const balId = ctx.sheetToObjects(sheet("leave_balances")).find(b => b.user_id === "EMP005" && b.leave_type_id === "ANNUAL").id;
  post("balance update", "hr", { action: "adminUpdateBalance", balanceId: balId, totalHours: 100 });
  post("balance bad", "hr", { action: "adminUpdateBalance", balanceId: balId, totalHours: -1 });
  post("balance missing", "hr", { action: "adminUpdateBalance", balanceId: "BAL_X", totalHours: 5 });
  post("sync annual", "hr", { action: "syncStatutoryAnnualLeaves" });
  post("sync holidays", "hr", { action: "syncHolidays" });
  post("update hire date", "hr", { action: "adminUpdateUser", id: "EMP006", hire_date: "2020-01-15", name: "何瑋恩2", department_name: "設計部" });

  // ---------- 10. 打卡 ----------
  T("2026-11-30T08:40:00");
  post("locations", "emp005", { action: "listLocations" });
  post("punch bad type", "emp005", { action: "punch", type: "X" });
  post("punch in", "emp005", Object.assign({ action: "punch", type: "IN", accuracy: 12.6, deviceId: "dev-A" }, COMPANY));
  post("punch in dup", "emp005", Object.assign({ action: "punch", type: "IN", deviceId: "dev-A" }, COMPANY));
  T("2026-11-30T08:45:00");
  post("punch other same device", "emp006", Object.assign({ action: "punch", type: "IN", deviceId: "dev-A" }, COMPANY));
  T("2026-11-30T09:20:00");
  post("punch far no site", "emp003", Object.assign({ action: "punch", type: "IN" }, FAR));
  post("punch far no photo", "emp003", Object.assign({ action: "punch", type: "IN", siteName: "台北工地" }, FAR));
  post("punch far bad photo", "emp003", Object.assign({ action: "punch", type: "IN", siteName: "台北工地", photo: "data:text/plain;base64,AAAA" }, FAR));
  post("punch far", "emp003", Object.assign({ action: "punch", type: "IN", siteName: "台北工地", photo: PNG, note: "現場會勘" }, FAR));
  post("punch no gps", "emp013", { action: "punch", type: "IN", siteName: "某工地", photo: PNG });
  post("save location perm", "emp005", { action: "saveLocation", name: "x" });
  post("save location no name", "emp002", { action: "saveLocation" });
  post("save location no addr", "emp002", { action: "saveLocation", name: "工地A" });
  post("save location bad addr", "emp002", { action: "saveLocation", name: "工地A", address: "火星" });
  post("save location bad date", "emp002", { action: "saveLocation", name: "工地A", address: "桃園市中壢區中央西路二段30號", start_date: "2026/12/01" });
  post("save location date order", "emp002", { action: "saveLocation", name: "工地A", address: "桃園市中壢區中央西路二段30號", start_date: "2026-12-10", end_date: "2026-12-01" });
  post("save location new", "emp002", { action: "saveLocation", name: "工地A", address: "桃園市中壢區中央西路二段30號", radius_m: 5000, start_date: "2026-11-01" });
  post("save location gps", "hr", { action: "saveLocation", name: "台北工地", type: "工地", lat: FAR.lat, lng: FAR.lng, radius_m: 10 });
  T("2026-11-30T09:25:00");
  post("punch site mismatch", "emp002", { action: "punch", type: "IN", siteName: "工地A", photo: PNG, lat: 22.6273, lng: 120.3014 });
  post("punch at new site", "emp006", { action: "punch", type: "OUT", lat: 24.9535, lng: 121.2160 });
  const locId = ctx.sheetToObjects(sheet("work_locations")).find(l => l.name === "工地A").id;
  post("save location update", "emp002", { action: "saveLocation", id: locId, name: "工地A改", address: "新北市板橋區縣民大道二段7號", end_date: "2026-12-31" });
  post("save location update missing", "emp002", { action: "saveLocation", id: "LOC-NONE", name: "x", lat: 1, lng: 1 });
  post("locations 2", "emp002", { action: "listLocations" });
  T("2026-11-30T18:05:00");
  post("punch out", "emp005", Object.assign({ action: "punch", type: "OUT" }, COMPANY));
  T("2026-11-30T19:10:00");
  post("punch out late", "emp006", Object.assign({ action: "punch", type: "OUT" }, COMPANY));
  post("attendance self", "emp005", { action: "getAttendance" });
  post("attendance manager→sub", "emp002", { action: "getAttendance", targetUserId: "EMP005", month: "2026-11" });
  post("attendance denied", "emp005", { action: "getAttendance", targetUserId: "EMP006" });
  post("attendance unknown", "hr", { action: "getAttendance", targetUserId: "EMP999" });
  post("attendance hr", "hr", { action: "getAttendance", targetUserId: "EMP003", month: "bad" });
  post("board employee", "emp005", { action: "getAttendanceBoard" });
  post("board manager", "emp002", { action: "getAttendanceBoard" });
  post("board admin", "boss", { action: "getAttendanceBoard", date: "2026-12-31" });
  post("board past", "hr", { action: "getAttendanceBoard", date: "2026-11-27" });
  post("export denied", "emp005", { action: "exportAttendance", from: "2026-11-01", to: "2026-11-30" });
  post("export bad", "hr", { action: "exportAttendance", from: "x", to: "2026-11-30" });
  post("export order", "hr", { action: "exportAttendance", from: "2026-11-30", to: "2026-11-01" });
  post("export future", "hr", { action: "exportAttendance", from: "2026-12-30", to: "2026-12-31" });
  post("export too long", "hr", { action: "exportAttendance", from: "2024-01-01", to: "2026-11-30" });
  post("export all", "hr", { action: "exportAttendance", from: "2026-11-20", to: "2026-12-05" });
  post("export one", "boss", { action: "exportAttendance", from: "2026-11-28", to: "2026-11-30", targetUserId: "EMP005" });
  post("export unknown", "boss", { action: "exportAttendance", from: "2026-11-28", to: "2026-11-30", targetUserId: "EMP999" });

  // ---------- 11. 每日排程 ----------
  T("2026-12-01T08:05:00");
  rec("install digest", () => ctx.installDailyDigestTrigger());
  rec("install digest again", () => ctx.installDailyDigestTrigger());
  rec("digest", () => ctx.sendDailyPendingDigest());
  post("leave J late", "emp006", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2026-12-08 08:30", endTime: "2026-12-08 12:00" });
  T("2026-12-02T08:05:00");
  rec("digest 2", () => ctx.sendDailyPendingDigest());
  rec("judge yesterday", () => ctx.judgeYesterdayAttendance());
  rec("judge yesterday again", () => ctx.judgeYesterdayAttendance());
  post("attendance after judge", "emp006", { action: "getAttendance", month: "2026-12" });

  // ---------- 12. 舊密碼登入 / 雜項 ----------
  setCell("users", "EMP003", "password_hash", "abc12345");
  rec("loginUser empty", () => ctx.loginUser("", ""));
  rec("loginUser wrong", () => ctx.loginUser("emp003.new@example.com", "zzz"));
  rec("loginUser plain ok", () => ctx.loginUser("emp003.new@example.com", "abc12345"));
  rec("loginUser hashed ok", () => ctx.loginUser("EMP003.new@example.com", "abc12345"));
  for (let i = 0; i < 5; i++) rec("loginUser lock " + i, () => ctx.loginUser("emp002@example.com", "bad"));
  rec("loginUser disabled", () => ctx.loginUser("emp012@example.com", "x"));
  rec("changePassword missing", () => ctx.changePassword({ userId: "EMP003" }));
  rec("changePassword weak", () => ctx.changePassword({ userId: "EMP003", oldPassword: "abc12345", newPassword: "short" }));
  rec("changePassword wrong old", () => ctx.changePassword({ userId: "EMP003", oldPassword: "nope", newPassword: "Better1234" }));
  rec("changePassword ok", () => ctx.changePassword({ userId: "EMP003", oldPassword: "abc12345", newPassword: "Better1234" }));
  rec("changePassword unknown", () => ctx.changePassword({ userId: "EMP777", oldPassword: "a", newPassword: "Better1234" }));
  post("old token after pw change", "emp003", { action: "listLocations" });
  rec("resetPw editor", () => ctx.adminResetPasswordFromEditor());
  post("password login api", null, { action: "login", email: "a", password: "b" });
  post("changePassword api", "emp005", { action: "changePassword" });
  post("setSystemSetting emp", "emp005", { action: "setSystemSetting" });
  post("setSystemSetting boss", "boss", { action: "setSystemSetting" });
  post("unknown action", "emp005", { action: "flyToMoon" });
  rec("bad json", () => JSON.parse(ctx.doPost({ postData: { contents: "{oops" } }).getContent()));
  rec("doGet ping", () => JSON.parse(ctx.doGet({ parameter: { action: "ping" } }).getContent()));
  rec("doGet empty", () => JSON.parse(ctx.doGet(undefined).getContent()));
  post("disabled user token", "emp012", { action: "getBootstrapData" });

  // ---------- 13. 刪除帳號 ----------
  post("delete self", "boss", { action: "adminDeleteUser", id: "EMP001" });
  post("delete no id", "boss", { action: "adminDeleteUser" });
  post("delete by hr", "hr", { action: "adminDeleteUser", id: "EMP013" });
  post("delete ok", "boss", { action: "adminDeleteUser", id: "EMP013" });
  post("delete missing", "boss", { action: "adminDeleteUser", id: "EMP013" });
  post("deleted user token", "emp013", { action: "listLocations" });

  // ---------- 14. 跨年：補休結轉 / 續期 ----------
  T("2027-01-04T09:00:00");
  login("boss", "aray6000@gmail.com");
  login("emp005", "emp005@example.com");
  login("emp006", "emp006@example.com");
  post("bootstrap 2027 sync", "boss", { action: "getBootstrapData", shouldSync: "true" });
  post("comp 2027", "emp005", { action: "applyLeave", leaveTypeId: "COMP", startTime: "2027-01-06 08:30", endTime: "2027-01-06 10:30" });
  post("annual 2027 emp006", "emp006", { action: "applyLeave", leaveTypeId: "ANNUAL", startTime: "2027-01-07 08:30", endTime: "2027-01-07 18:00" });
  rec("sync leave types", () => ctx.syncLeaveTypes());
  rec("dedupe", () => { ctx.syncDeduplicateRequests(); return null; });
  T("2027-02-20T09:00:00");
  post("expired token", "emp005", { action: "listLocations" });
  login("emp005", "emp005@example.com");
  T("2027-02-22T09:00:00");
  post("renew token", "emp005", { action: "listLocations" });
  rec("statutory hours", () => [["2024-10-21", 2026], ["2024-10-21", 2027], ["2016-08-31", 2027], ["2026-02-28", 2026], ["", 2026]]
    .map(([h, y]) => ctx.calculateStatutoryAnnualLeaveHours(h, y)));
  rec("init force reset", () => ctx.initDatabase(true));

  return { transcript: out, final: env.snapshot() };
}

if (require.main === module) {
  const [dir, list, outFile] = process.argv.slice(2);
  const result = run(dir, list.split(","));
  const json = JSON.stringify(result, null, 1);
  if (outFile) fs.writeFileSync(outFile, json); else process.stdout.write(json);
  const errs = result.transcript.filter(([, r]) => r && r.THROWN);
  console.error(`步驟 ${result.transcript.length}，例外 ${errs.length}：` + errs.map(([l, r]) => `${l} → ${r.THROWN}`).join(" | "));
}
module.exports = { run };
