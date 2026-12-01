/**
 * 假別額度：勞基法特休計算、每年額度建立、補休結轉、額度增減
 */

// ======================== 勞動基準法第38條特休 ========================

// 滿 n 年 (n>=1) 之該年度特休日數
function statutoryDaysForServiceYear_(n) {
  if (n < 1) return 0;
  if (n === 1) return 7;
  if (n === 2) return 10;
  if (n <= 4) return 14;
  if (n <= 9) return 15;
  return Math.min(30, 15 + (n - 9));
}

/**
 * 勞基法第38條【歷年制】特休時數 (前後端共用同一套算法，engine.js 有相同實作)
 *  - 滿 6 個月的 3 日：於滿 6 個月當日所在年度一次給足
 *  - 滿 n 週年 (n>=1) 的特休：依「n 週年 ~ n+1 週年」期間落在該曆年的天數比例分配
 *  - 換算小時 (1 日 = 8 小時) 後無條件進位到 0.5 小時，避免少給
 */
function calculateStatutoryAnnualLeaveHours(hireDate, targetYear) {
  const year = parseInt(targetYear, 10) || currentYear_();
  const h = parseLocalDate_(hireDate);
  if (!h) return 0.0;

  const yStart = new Date(year, 0, 1).getTime();
  const yEnd = new Date(year + 1, 0, 1).getTime();
  const DAY = 24 * 60 * 60 * 1000;
  let days = 0;

  const sixMonth = addMonthsClamp_(h, 6);
  if (sixMonth.getFullYear() === year) days += 3;

  for (let n = 1; n <= 60; n++) {
    const pStart = addMonthsClamp_(h, 12 * n).getTime();
    const pEnd = addMonthsClamp_(h, 12 * (n + 1)).getTime();
    if (pStart >= yEnd) break;
    const overlap = Math.min(pEnd, yEnd) - Math.max(pStart, yStart);
    if (overlap > 0) {
      days += statutoryDaysForServiceYear_(n) * (Math.round(overlap / DAY) / Math.round((pEnd - pStart) / DAY));
    }
  }
  return Math.ceil(days * 8 * 2 - 1e-9) / 2;
}

// ======================== 額度列 ========================

function balanceId_(userId, leaveTypeId, year) {
  return `BAL_${userId}_${leaveTypeId}_${year}`;
}

function balanceRow_(userId, leaveTypeId, year, totalHours) {
  return [balanceId_(userId, leaveTypeId, year), userId, leaveTypeId, year, totalHours, 0.0, 0.0];
}

function openBalances_(ss) {
  return openTable_(ss, CONFIG.SHEETS.LEAVE_BALANCES);
}

function isBalanceOf_(table, i, userId, leaveTypeId, year) {
  return String(table.get(i, "user_id")) === String(userId) && table.get(i, "leave_type_id") === leaveTypeId &&
    parseInt(table.get(i, "year"), 10) === year;
}

function findBalanceIndex_(table, userId, leaveTypeId, year) {
  return table.findIndex(i => isBalanceOf_(table, i, userId, leaveTypeId, year));
}

/** 讀取某人某假別某年度的額度；不存在時回傳 null */
function getBalance_(ss, userId, leaveTypeId, year) {
  const table = openBalances_(ss);
  const i = findBalanceIndex_(table, userId, leaveTypeId, year);
  if (i === -1) return null;
  return { index: i, total: table.num(i, "total_hours"), used: table.num(i, "used_hours"), pending: table.num(i, "pending_hours") };
}

/**
 * 確保某員工某年度的基本額度列存在 (特休 / 補休 / 事假 / 病假)，回傳新建的假別。
 */
function ensureYearBalances_(ss, userId, year, hireDate) {
  const balSheet = ss.getSheetByName(CONFIG.SHEETS.LEAVE_BALANCES);
  const rows = sheetToObjects(balSheet);
  const has = t => rows.some(b => String(b.user_id) === String(userId) && b.leave_type_id === t && parseInt(b.year, 10) === year);

  if (hireDate === undefined) {
    const u = findUserById_(ss, userId);
    hireDate = u ? u.hire_date : null;
  }

  const created = [];
  YEARLY_BALANCE_TYPES.forEach(t => {
    if (has(t)) return;
    const total = t === "ANNUAL" ? calculateStatutoryAnnualLeaveHours(hireDate, year) : DEFAULT_YEARLY_HOURS[t];
    balSheet.appendRow(balanceRow_(userId, t, year, total));
    created.push(t);
  });
  return created;
}

/**
 * 增減額度：delta = { used, pending, total } (小時，可為負；已使用 / 審核鎖定不會小於 0)。
 * 找不到額度列時：createIfMissing 為真就新增一列 (total = delta.total)，否則不動。
 */
function adjustBalance_(ss, userId, leaveTypeId, year, delta, createIfMissing) {
  const table = openBalances_(ss);
  const i = findBalanceIndex_(table, userId, leaveTypeId, year);
  if (i === -1) {
    if (createIfMissing) table.sheet.appendRow(balanceRow_(userId, leaveTypeId, year, delta.total || 0));
    return;
  }
  if (delta.pending) table.set(i, "pending_hours", Math.max(0, table.num(i, "pending_hours") + delta.pending));
  if (delta.used) table.set(i, "used_hours", Math.max(0, table.num(i, "used_hours") + delta.used));
  if (delta.total) table.set(i, "total_hours", table.num(i, "total_hours") + delta.total);
}

// 送出請假：鎖定時數；退回 / 撤銷：釋放鎖定
function lockPendingHours_(ss, userId, leaveTypeId, year, hours) {
  adjustBalance_(ss, userId, leaveTypeId, year, { pending: hours });
}
// 核准：鎖定時數轉為已使用
function transferPendingToUsed(ss, userId, leaveTypeId, year, hours) {
  adjustBalance_(ss, userId, leaveTypeId, year, { pending: -hours, used: hours });
}
// 銷假核准：退還已使用時數
function refundUsedHours_(ss, userId, leaveTypeId, year, hours) {
  adjustBalance_(ss, userId, leaveTypeId, year, { used: -hours });
}
// 加班核准：發放補休額度
function addCompLeaveQuota(ss, userId, year, hours) {
  adjustBalance_(ss, userId, "COMP", year, { total: hours }, true);
}

/**
 * 補休跨年結轉：到了新年度 (year <= 今年) 才把上一年度未使用的補休移到新年度，每人每年只做一次。
 * (補休有效期為加班日起 1 年；到期未休完依法應折發工資，請由人資另行處理)
 */
function carryOverComp_(ss, userId, year) {
  if (year > currentYear_()) return 0;
  const props = PropertiesService.getScriptProperties();
  const flag = `COMP_CARRY_${userId}_${year}`;
  if (props.getProperty(flag)) return 0;

  const table = openBalances_(ss);
  const prev = table.findLastIndex(i => isBalanceOf_(table, i, userId, "COMP", year - 1));
  const cur = table.findLastIndex(i => isBalanceOf_(table, i, userId, "COMP", year));
  if (prev === -1 || cur === -1) return 0;
  const prevTotal = table.num(prev, "total_hours");
  const carry = Math.max(0, prevTotal - table.num(prev, "used_hours") - table.num(prev, "pending_hours"));
  if (carry > 0) {
    table.set(prev, "total_hours", prevTotal - carry);
    table.set(cur, "total_hours", table.num(cur, "total_hours") + carry);
  }
  props.setProperty(flag, String(carry));
  return carry;
}

/**
 * 讀取 users 表的到職日 (hire_date)，建立今年 / 明年額度、結轉補休，並同步 ANNUAL 額度
 */
function syncStatutoryAnnualLeaves(ss) {
  if (!ss) ss = getSpreadsheet();
  const userSheet = ss.getSheetByName(CONFIG.SHEETS.USERS);
  const balSheet = ss.getSheetByName(CONFIG.SHEETS.LEAVE_BALANCES);
  if (!userSheet || !balSheet) return { success: false, message: "資料表不存在" };

  const users = sheetToObjects(userSheet);
  const thisYear = currentYear_();
  const years = [thisYear, thisYear + 1]; // 今年與明年都建好，年底就能先請明年的假
  let updated = 0;
  const kept = [];

  users.forEach(u => {
    if (!u.id) return;
    years.forEach(y => ensureYearBalances_(ss, u.id, y, u.hire_date));
    carryOverComp_(ss, u.id, thisYear);
  });

  const userById = {};
  users.forEach(u => { userById[String(u.id)] = u; });
  const table = openBalances_(ss);
  for (let r = 1; r < table.values.length; r++) {
    if (String(table.get(r, "leave_type_id")) !== "ANNUAL") continue;
    const y = parseInt(table.get(r, "year"), 10);
    const u = userById[String(table.get(r, "user_id"))];
    if (!u || years.indexOf(y) === -1 || !u.hire_date) continue;
    const statutory = calculateStatutoryAnnualLeaveHours(u.hire_date, y);
    const existing = table.num(r, "total_hours");
    if (Math.abs(existing - statutory) < 0.01) continue;
    if (y === thisYear && statutory < existing) {
      // 今年已發放的額度不自動調降，留給人資判斷
      kept.push(`${u.name || u.id}(${existing}h→法定${statutory}h)`);
      continue;
    }
    table.set(r, "total_hours", statutory);
    updated++;
  }

  return {
    success: true,
    message: `已同步 ${years.join("、")} 年度特休額度，更新 ${updated} 筆。` +
      (kept.length ? ` 以下員工今年已發放額度高於法定計算，未自動調降，請人資確認：${kept.join("、")}` : "")
  };
}

function adminUpdateBalance(params) {
  const { balanceId, totalHours } = params;
  const table = openBalances_(getSpreadsheet());
  const i = table.findById(balanceId);
  if (i === -1) return { success: false, message: "找不到該額度紀錄。" };
  const v = parseFloat(totalHours);
  if (isNaN(v) || v < 0 || v > 2000) return { success: false, message: "額度數值不合理 (需介於 0 ~ 2000 小時)。" };
  table.set(i, "total_hours", v);
  return { success: true, message: "額度已成功更新。" };
}
