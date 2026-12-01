/**
 * 建表與種子資料 (initDatabase)、每日同步維護 (假日、假別設定、重複單號修復)
 * initDatabase 只能由管理員在 Apps Script 編輯器中手動執行。
 */

const DB_SCHEMA = {
  users: ["id", "name", "email", "password_hash", "department_id", "department_name", "manager_id", "role", "hire_date", "created_at"],
  leave_types: ["id", "name", "min_unit", "requires_attachment", "is_paid", "description"],
  leave_balances: ["id", "user_id", "leave_type_id", "year", "total_hours", "used_hours", "pending_hours"],
  leave_requests: ["id", "user_id", "leave_type_id", "start_time", "end_time", "total_hours", "reason", "attachment_url", "status", "current_step", "applied_at"],
  overtime_requests: ["id", "user_id", "date", "start_time", "end_time", "hours", "comp_rate", "comp_hours", "reason", "status", "expiry_date", "applied_at"],
  approval_logs: ["id", "request_id", "request_type", "approver_id", "approver_role", "status", "comment", "acted_at"],
  holidays: ["date", "name", "is_workday"]
};

function initDatabase(forceReset) {
  const ss = getSpreadsheet();
  const S = CONFIG.SHEETS;
  const isForce = forceReset === true || forceReset === "true";
  const seeds = seedData_();

  setupSheet(ss, S.USERS, DB_SCHEMA.users, seeds.users, isForce);
  setupSheet(ss, S.LEAVE_TYPES, DB_SCHEMA.leave_types, seeds.leaveTypes, isForce);
  setupSheet(ss, S.LEAVE_BALANCES, DB_SCHEMA.leave_balances, seeds.balances, isForce);
  syncStatutoryAnnualLeaves(ss);
  setupSheet(ss, S.LEAVE_REQUESTS, DB_SCHEMA.leave_requests, seeds.requests, isForce);
  setupSheet(ss, S.OVERTIME_REQUESTS, DB_SCHEMA.overtime_requests, seeds.overtimes, isForce);
  setupSheet(ss, S.APPROVAL_LOGS, DB_SCHEMA.approval_logs, seeds.logs, isForce);
  setupSheet(ss, S.HOLIDAYS, DB_SCHEMA.holidays, get2026To2030HolidaySeeds(), isForce);

  return {
    success: true,
    message: isForce ? "Google Sheet 資料庫已強制重置為初始種子資料！" : "Google Sheet 資料庫結構檢查完成（已保留原有資料，未覆蓋）。"
  };
}

// 種子資料不含真實 Email 與密碼
function seedData_() {
  const created = "2026-01-01 09:00:00";
  const user = (id, name, dept, deptName, role, hire) =>
    [id, name, id.toLowerCase() + "@example.com", "", dept, deptName, "EMP001", role, hire, created];
  const bal = (userId, annual, annualUsed, comp, compUsed, sickUsed) => [
    ["BAL_" + userId + "_ANNUAL_2026", userId, "ANNUAL", 2026, annual, annualUsed, 0.0],
    ["BAL_" + userId + "_COMP_2026", userId, "COMP", 2026, comp, compUsed, 0.0],
    ["BAL_" + userId + "_PERSONAL_2026", userId, "PERSONAL", 2026, 112.0, 0.0, 0.0],
    ["BAL_" + userId + "_SICK_2026", userId, "SICK", 2026, 240.0, sickUsed, 0.0]
  ];
  return {
    users: [
      user("EMP001", "李泰叡", "DEPT_MGMT", "管理部", "Admin", "2018-04-16"),
      user("EMP002", "陳勃毅", "DEPT_RD", "研發部", "Employee", "2023-08-07"),
      user("EMP003", "何貫宇", "DEPT_SALES", "業務部", "Employee", "2024-02-26"),
      user("EMP004", "劉彩雲", "DEPT_HR", "人資部", "HR", "2024-03-18"),
      user("EMP005", "廖國寓", "DEPT_RD", "研發部", "Employee", "2024-10-21"),
      user("EMP006", "何瑋恩", "DEPT_RD", "研發部", "Employee", "2025-03-04"),
      user("EMP007", "簡昕儀", "DEPT_RD", "研發部", "Employee", "2025-05-05"),
      user("EMP008", "江嘉偉", "DEPT_RD", "研發部", "Employee", "2025-07-23"),
      user("EMP009", "徐堉桉", "DEPT_RD", "研發部", "Employee", "2025-08-01"),
      user("EMP010", "侯凱嚴", "DEPT_RD", "研發部", "Employee", "2026-01-12"),
      user("EMP011", "傅秉和", "DEPT_RD", "研發部", "Employee", "2026-01-12"),
      user("EMP012", "蔡倢羚", "DEPT_MGMT", "管理部", "Employee", "2026-03-16")
    ],
    leaveTypes: [
      ["ANNUAL", "特休假", 0.5, false, true, "年度法定特休假，半小時為最小單位，全薪"],
      ["COMP", "補休假", 0.5, false, true, "加班核准後所轉換之補休額度，全薪"],
      ["PERSONAL", "事假", 0.5, false, false, "因個人事務申請，不支薪"],
      ["SICK", "病假", 0.5, false, "半薪", SICK_DESCRIPTION],
      ["MARRIAGE", "婚假", 8.0, true, true, "結婚法定婚假，以天(8h)為單位，全薪，需附結婚證明"],
      ["BEREAVEMENT", "喪假", 8.0, true, true, "親屬喪葬事宜，以天(8h)為單位，全薪，需附證明"],
      ["MENSTRUAL", "生理假", 0.5, false, "半薪", "每月得請 1 日，可請半天；全年前 3 日不併入病假，超過部分併入病假；薪資減半發給"]
    ],
    balances: [].concat(
      bal("EMP001", 80.0, 8.0, 16.0, 0.0, 4.0),
      bal("EMP002", 112.0, 16.0, 24.0, 8.0, 0.0),
      bal("EMP003", 120.0, 0.0, 0.0, 0.0, 0.0),
      bal("EMP004", 24.0, 0.0, 0.0, 0.0, 0.0),
      bal("EMP005", 56.0, 0.0, 0.0, 0.0, 0.0)
    ),
    requests: [
      ["REQ-20260815-001", "EMP001", "ANNUAL", "2026-08-15 08:30", "2026-08-15 18:00", 8.0, "家庭旅遊", "", "APPROVED", "COMPLETED", "2026-08-10 10:00:00"],
      ["REQ-20260820-002", "EMP001", "SICK", "2026-08-20 08:30", "2026-08-20 12:00", 3.5, "感冒就醫", "https://picsum.photos/400/300", "APPROVED", "COMPLETED", "2026-08-19 18:00:00"]
    ],
    overtimes: [
      ["OT-20260810-001", "EMP001", "2026-08-10", "18:30", "21:30", 3.0, 1.34, 4.0, "Q3 專案上線緊急支援", "APPROVED", "2027-08-10", "2026-08-10 21:30:00"]
    ],
    logs: [
      ["LOG-001", "REQ-20260815-001", "LEAVE", "EMP002", "Direct Manager", "APPROVED", "准假，請交接好事項", "2026-08-10 11:30:00"],
      ["LOG-002", "OT-20260810-001", "OVERTIME", "EMP002", "Direct Manager", "APPROVED", "專案表現優良，核准加班補休", "2026-08-11 09:00:00"]
    ]
  };
}

function setupSheet(ss, sheetName, headers, seedData, forceReset) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  } else {
    // 【防呆保護】：若非強制重置且工作表已存在資料列，則絕對不 clear，保護真實資料！
    if (!forceReset && sheet.getLastRow() > 1) return;
    sheet.clear();
  }

  sheet.appendRow(headers);
  sheet.getRange(1, 1, 1, headers.length)
    .setFontWeight("bold").setBackground("#2563eb").setFontColor("#ffffff").setHorizontalAlignment("center");
  if (seedData && seedData.length > 0) {
    sheet.getRange(2, 1, seedData.length, headers.length).setValues(seedData);
  }
  for (let col = 1; col <= headers.length; col++) sheet.autoResizeColumn(col);
}

/**
 * 僅限在 Apps Script 編輯器手動執行：重設某位員工的密碼。
 * 用法：修改下方 USER_ID / NEW_PASSWORD 後按「執行」，執行完請把 NEW_PASSWORD 清空。
 */
function adminResetPasswordFromEditor() {
  const USER_ID = "EMP001";
  const NEW_PASSWORD = "";
  if (!NEW_PASSWORD) throw new Error("請先在程式中填入 NEW_PASSWORD");
  const err = validateNewPassword_(NEW_PASSWORD);
  if (err) throw new Error(err);
  if (!setUserField_(getSpreadsheet(), USER_ID, "password_hash", hashPassword_(NEW_PASSWORD))) throw new Error("找不到 " + USER_ID);
  bumpTokenVersion_(USER_ID);
  Logger.log("已重設 " + USER_ID + " 的密碼");
}

// ======================== 同步維護 ========================

/** 後台「重新同步」：特休額度、國定假日、假別設定、重複單號 */
function syncAll_(ss) {
  syncStatutoryAnnualLeaves(ss);
  syncHolidays(ss);
  syncLeaveTypes(ss);
  syncDeduplicateRequests(ss);
}

/**
 * 為 holidays 分頁補齊 2026-2030 年國定假日與連假補假
 */
function syncHolidays(ss) {
  if (!ss) ss = getSpreadsheet();
  const hSheet = ss.getSheetByName(CONFIG.SHEETS.HOLIDAYS);
  const allHolidaySeeds = get2026To2030HolidaySeeds();

  if (!hSheet) {
    setupSheet(ss, CONFIG.SHEETS.HOLIDAYS, DB_SCHEMA.holidays, allHolidaySeeds);
    return {
      success: true,
      message: `已成功建立 holidays 分頁並匯入 2026-2030 年共 ${allHolidaySeeds.length} 筆國定假日！`
    };
  }

  const existing = {};
  const data = hSheet.getDataRange().getValues();
  const dateIdx = data[0].indexOf("date");
  for (let i = 1; i < data.length; i++) {
    let d = data[i][dateIdx];
    if (d instanceof Date) d = formatTaipei_(d, "yyyy-MM-dd");
    else if (typeof d === "string") d = d.substring(0, 10);
    if (d) existing[d] = true;
  }

  const missingSeeds = allHolidaySeeds.filter(seed => !existing[seed[0]]);
  if (!missingSeeds.length) {
    return { success: true, message: "Google Sheet holidays 分頁已包含 2026-2030 年全數國定假日，資料均為最新！" };
  }
  missingSeeds.forEach(seed => hSheet.appendRow(seed));
  return {
    success: true,
    message: `已為 Google Sheet holidays 分頁成功同步補齊 2026-2030 年新增之 ${missingSeeds.length} 筆假日資料！`
  };
}

/**
 * 同步 leave_types：補上缺少的假別 (產假、陪產假)，並把病假 / 生理假設定改為現行法規
 */
function syncLeaveTypes(ss) {
  if (!ss) ss = getSpreadsheet();
  const table = openTable_(ss, CONFIG.SHEETS.LEAVE_TYPES);
  if (!table || table.values.length <= 1 || table.col("id") === -1) return;

  const existingIds = table.idSet("id");
  ALL_LEAVE_TYPE_DEFAULTS.forEach(def => {
    if (existingIds[def[0]]) return;
    const record = {};
    LEAVE_TYPE_FIELDS.forEach((f, k) => { record[f] = def[k]; });
    table.append(record);
  });

  const has = f => table.col(f) !== -1;
  for (let i = 1; i < table.values.length; i++) {
    const id = String(table.get(i, "id")).trim();
    if (id === "MENSTRUAL") {
      if (has("is_paid") && table.get(i, "is_paid") !== "半薪") table.set(i, "is_paid", "半薪");
      if (has("description")) table.set(i, "description", MENSTRUAL_DESCRIPTION);
    }
    if (MIN_UNIT_OVERRIDE[id] && has("min_unit") && parseFloat(table.get(i, "min_unit")) !== MIN_UNIT_OVERRIDE[id]) {
      table.set(i, "min_unit", MIN_UNIT_OVERRIDE[id]);
    }
    if (id === "SICK") {
      if (has("requires_attachment") && isTrue_(table.get(i, "requires_attachment"))) table.set(i, "requires_attachment", false);
      if (has("is_paid") && (table.get(i, "is_paid") === false || String(table.get(i, "is_paid")).toLowerCase() === "false")) table.set(i, "is_paid", "半薪");
      if (has("description") && String(table.get(i, "description")).indexOf("不支薪") !== -1) table.set(i, "description", SICK_DESCRIPTION);
    }
  }
}

/**
 * 修復請假單 / 加班單的重複單號 (第 2 筆起加上 -2、-3 …)
 */
function syncDeduplicateRequests(ss) {
  if (!ss) ss = getSpreadsheet();
  [CONFIG.SHEETS.LEAVE_REQUESTS, CONFIG.SHEETS.OVERTIME_REQUESTS].forEach(name => {
    const table = openTable_(ss, name);
    if (!table || table.values.length <= 2) return;
    const c = table.col("id");
    if (c === -1) return;
    const seen = {};
    for (let i = 1; i < table.values.length; i++) {
      const rawId = String(table.values[i][c] || "").trim();
      if (!rawId) continue;
      seen[rawId] = (seen[rawId] || 0) + 1;
      if (seen[rawId] > 1) table.set(i, "id", `${rawId}-${seen[rawId]}`);
    }
  });
}

function get2026To2030HolidaySeeds() {
  const h = (date, name) => [date, name, false];
  return [
    // 2026
    h("2026-01-01", "中華民國開國紀念日"), h("2026-02-16", "農曆除夕"), h("2026-02-17", "春節初一"),
    h("2026-02-18", "春節初二"), h("2026-02-19", "春節初三"), h("2026-02-20", "春節初四 (補假)"),
    h("2026-02-27", "和平紀念日 (補假)"), h("2026-02-28", "和平紀念日"), h("2026-04-03", "兒童節 (補假)"),
    h("2026-04-04", "兒童節"), h("2026-04-05", "民族掃墓節(清明)"), h("2026-04-06", "清明節 (補假)"),
    h("2026-05-01", "勞動節"), h("2026-06-19", "端午節"), h("2026-09-25", "中秋節"),
    h("2026-10-09", "國慶日 (補假)"), h("2026-10-10", "國慶日"),
    // 2027
    h("2027-01-01", "中華民國開國紀念日"), h("2027-02-05", "小年夜 (彈性放假)"), h("2027-02-06", "農曆除夕"),
    h("2027-02-07", "春節初一"), h("2027-02-08", "春節初二"), h("2027-02-09", "春節初三"),
    h("2027-02-10", "春節初四 (補假)"), h("2027-02-11", "春節初五 (補假)"), h("2027-02-28", "和平紀念日"),
    h("2027-03-01", "和平紀念日 (補假)"), h("2027-04-04", "兒童節"), h("2027-04-05", "清明節"),
    h("2027-04-06", "清明節 (補假)"), h("2027-04-30", "勞動節 (補假)"), h("2027-05-01", "勞動節"),
    h("2027-06-09", "端午節"), h("2027-09-15", "中秋節"), h("2027-10-10", "國慶日"),
    h("2027-10-11", "國慶日 (補假)"),
    // 2028
    h("2028-01-01", "中華民國開國紀念日"), h("2028-01-03", "元旦 (補假)"), h("2028-01-25", "小年夜 (彈性放假)"),
    h("2028-01-26", "農曆除夕"), h("2028-01-27", "春節初一"), h("2028-01-28", "春節初二"),
    h("2028-01-29", "春節初三"), h("2028-01-30", "春節初四 (補假)"), h("2028-01-31", "春節初五 (補假)"),
    h("2028-02-28", "和平紀念日"), h("2028-04-04", "兒童節 / 清明節"), h("2028-04-05", "清明節 (補假)"),
    h("2028-05-01", "勞動節"), h("2028-05-28", "端午節"), h("2028-05-29", "端午節 (補假)"),
    h("2028-10-03", "中秋節"), h("2028-10-10", "國慶日"),
    // 2029
    h("2029-01-01", "中華民國開國紀念日"), h("2029-02-12", "小年夜 (彈性放假)"), h("2029-02-13", "農曆除夕"),
    h("2029-02-14", "春節初一"), h("2029-02-15", "春節初二"), h("2029-02-16", "春節初三"),
    h("2029-02-28", "和平紀念日"), h("2029-04-04", "兒童節"), h("2029-04-05", "清明節"),
    h("2029-04-06", "清明節 (補假)"), h("2029-05-01", "勞動節"), h("2029-06-16", "端午節"),
    h("2029-09-22", "中秋節"), h("2029-10-10", "國慶日"),
    // 2030
    h("2030-01-01", "中華民國開國紀念日"), h("2030-02-01", "小年夜 (彈性放假)"), h("2030-02-02", "農曆除夕"),
    h("2030-02-03", "春節初一"), h("2030-02-04", "春節初二"), h("2030-02-05", "春節初三"),
    h("2030-02-06", "春節初四 (補假)"), h("2030-02-07", "春節初五 (補假)"), h("2030-02-28", "和平紀念日"),
    h("2030-04-04", "兒童節"), h("2030-04-05", "清明節"), h("2030-05-01", "勞動節"),
    h("2030-06-05", "端午節"), h("2030-09-12", "中秋節"), h("2030-10-10", "國慶日")
  ];
}
