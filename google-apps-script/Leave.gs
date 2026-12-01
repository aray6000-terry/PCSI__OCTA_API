/**
 * 請假：工作日曆、工時計算、請假申請 (各項規則檢查 + 額度鎖定)、撤銷 / 銷假
 */

// ======================== 工作日曆 ========================

/** holidays 表 → { "yyyy-MM-dd": { name, isWorkday } } (isWorkday 為 true 表示補班日) */
function loadHolidayMap_(ss) {
  const map = {};
  readObjects_(ss, CONFIG.SHEETS.HOLIDAYS).forEach(h => {
    const d = dateKey_(h.date);
    if (d) map[d] = { name: h.name, isWorkday: isTrue_(h.is_workday) };
  });
  return map;
}

function isWorkday_(dateStr, holidays) {
  const h = holidays[dateStr];
  if (h) return h.isWorkday;
  const p = dateStr.split("-").map(Number);
  const dow = new Date(p[0], p[1] - 1, p[2]).getDay();
  return dow !== 0 && dow !== 6;
}

// ======================== 智慧工時計算引擎 ========================

// 某天 [fromHour, toHour] 之間的工時 (扣除午休)
function workHoursBetween_(fromHour, toHour) {
  const W = WORK_HOURS;
  const morning = Math.min(W.LUNCH_START, toHour) - Math.max(W.DAY_START, fromHour);
  const afternoon = Math.min(W.DAY_END, toHour) - Math.max(W.LUNCH_END, fromHour);
  return Math.max(0, morning) + Math.max(0, afternoon);
}

/**
 * 每日標準時間：08:30 - 18:00 (共 8.0 小時工時)，午休 12:00 - 13:30 不計
 * 上半天：08:30 - 12:00 (3.5 小時)；下半天：13:30 - 18:00 (4.5 小時)
 * 自動排除週六日與國定假日 (補班日照算)
 */
function calculateLeaveHours(startStr, endStr) {
  if (!startStr || !endStr) return 0;
  const holidays = loadHolidayMap_(getSpreadsheet());

  const startDate = new Date(startStr);
  const endDate = new Date(endStr);
  if (endDate <= startDate) return 0;

  const startKey = formatDateOnly(startDate), endKey = formatDateOnly(endDate);
  const hourOf = d => d.getHours() + d.getMinutes() / 60;
  let totalHours = 0;
  const curr = new Date(startDate.getTime());
  while (curr <= endDate) {
    const dateKey = formatDateOnly(curr);
    if (isWorkday_(dateKey, holidays)) {
      const from = dateKey === startKey ? Math.max(WORK_HOURS.DAY_START, hourOf(startDate)) : WORK_HOURS.DAY_START;
      const to = dateKey === endKey ? Math.min(WORK_HOURS.DAY_END, hourOf(endDate)) : WORK_HOURS.DAY_END;
      if (to > from) totalHours += workHoursBetween_(from, to);
    }
    // 推進至隔日 00:00
    curr.setDate(curr.getDate() + 1);
    curr.setHours(0, 0, 0, 0);
  }
  return Math.round(totalHours * 10) / 10;
}

// ======================== 請假規則 ========================

function isActiveLeave_(r) {
  return ACTIVE_LEAVE_STATUSES.indexOf(r.status) !== -1;
}

// 某人某假別仍有效 (審核中 / 已核准 / 銷假審核中) 的假單
function activeLeavesOf_(requests, userId, leaveTypeId) {
  return requests.filter(r => r.user_id === userId && (!leaveTypeId || r.leave_type_id === leaveTypeId) && isActiveLeave_(r));
}

function sumHours_(requests) {
  return requests.reduce((sum, r) => sum + (parseFloat(r.total_hours) || 0), 0);
}

// 某人某年度已申請的某假別時數
function yearlyRequestedHours_(requests, userId, leaveTypeId, year) {
  return sumHours_(activeLeavesOf_(requests, userId, leaveTypeId)
    .filter(r => new Date(String(r.start_time).replace(/-/g, "/")).getFullYear() === year));
}

// 病假年度累計 = 病假 + 生理假超過 3 日併入病假的部分
function yearlySickEquivalentHours_(requests, userId, year) {
  const sick = yearlyRequestedHours_(requests, userId, "SICK", year);
  const menstrual = yearlyRequestedHours_(requests, userId, "MENSTRUAL", year);
  return sick + Math.max(0, menstrual - MENSTRUAL_SEPARATE_HOURS);
}

function resolveLeaveType_(ss, leaveTypeId) {
  const found = readObjects_(ss, CONFIG.SHEETS.LEAVE_TYPES).find(t => t.id === leaveTypeId);
  if (found) return found;
  const def = ALL_LEAVE_TYPE_DEFAULTS.find(d => d[0] === leaveTypeId);
  return def ? { id: def[0], name: def[1], min_unit: def[2], requires_attachment: def[3], is_paid: def[4] } : null;
}

// 年度、最小單位、證明文件
function checkLeaveBasics_(leaveType, leaveTypeId, startTime, endTime, totalHours, attachmentUrl) {
  // 不允許跨年度申請：請拆成兩張 (各年度額度分開計算)
  const sY = new Date(startTime).getFullYear(), eY = new Date(endTime).getFullYear();
  if (sY !== eY) return `請假期間跨越 ${sY}/${eY} 兩個年度，請以 12/31 為界拆成兩張假單分別申請。`;
  const thisYear = currentYear_();
  if (sY > thisYear + 1) return `目前最多只能預先申請到 ${thisYear + 1} 年度的假。`;

  const minUnit = MIN_UNIT_OVERRIDE[leaveTypeId] || parseFloat(leaveType.min_unit) || 0.5;
  if ((totalHours % minUnit) > 0.01 && (minUnit - (totalHours % minUnit)) > 0.01) {
    return `此假別最小申請單位為 ${minUnit} 小時。`;
  }
  // 病假依最新規定不強制檢附證明文件
  const requiresAtt = (leaveTypeId === "SICK") ? false : Boolean(leaveType.requires_attachment);
  if (requiresAtt && !attachmentUrl) return `申請「${leaveType.name}」必須檢附證明文件。`;
  return null;
}

function hasOverlappingLeave_(requests, userId, startTime, endTime) {
  const newStart = new Date(startTime).getTime();
  const newEnd = new Date(endTime).getTime();
  return activeLeavesOf_(requests, userId).some(r =>
    Math.max(newStart, new Date(r.start_time).getTime()) < Math.min(newEnd, new Date(r.end_time).getTime()));
}

// 事件型假別：單次上限、每月上限
function checkEventLeaveRule_(requests, userId, leaveTypeId, startTime, totalHours) {
  const rule = EVENT_LEAVE_RULES[leaveTypeId];
  if (!rule) return null;
  if (totalHours > rule.maxPerRequest) {
    return `「${rule.name}」單次最多 ${rule.maxPerRequest} 小時，本次為 ${totalHours} 小時。`;
  }
  if (rule.maxPerMonth) {
    const ym = formatTaipei_(new Date(startTime), "yyyy-MM");
    const usedThisMonth = sumHours_(activeLeavesOf_(requests, userId, leaveTypeId)
      .filter(r => String(r.start_time).substring(0, 7).replace("/", "-") === ym));
    if (usedThisMonth + totalHours > rule.maxPerMonth) {
      return `「${rule.name}」每月最多 ${rule.maxPerMonth} 小時，本月已申請 ${usedThisMonth} 小時。`;
    }
  }
  return null;
}

// 事假 / 病假 / 生理假：年度法定上限 (警告但可送出) 與生理假併入病假的時數
function leaveLimitNotes_(requests, userId, leaveTypeId, year, totalHours) {
  const warnings = [];
  const warnIfOver = (rule, after) => {
    if (after > rule.hours) {
      warnings.push(`⚠️ ${rule.name}年度累計將達 ${after} 小時，超過法定上限 ${rule.hours} 小時 (${rule.basis})。超過部分需經主管 / 人資同意。`);
    }
  };
  if (leaveTypeId === "PERSONAL") {
    warnIfOver(ANNUAL_SOFT_LIMITS.PERSONAL, yearlyRequestedHours_(requests, userId, "PERSONAL", year) + totalHours);
  }
  let menstrualMergedHours = 0;
  if (leaveTypeId === "MENSTRUAL") {
    const prevM = yearlyRequestedHours_(requests, userId, "MENSTRUAL", year);
    menstrualMergedHours = Math.max(0, prevM + totalHours - MENSTRUAL_SEPARATE_HOURS) - Math.max(0, prevM - MENSTRUAL_SEPARATE_HOURS);
  }
  if (leaveTypeId === "SICK" || menstrualMergedHours > 0) {
    const before = yearlySickEquivalentHours_(requests, userId, year);
    warnIfOver(ANNUAL_SOFT_LIMITS.SICK, before + (leaveTypeId === "SICK" ? totalHours : menstrualMergedHours));
  }
  return { warnings, menstrualMergedHours };
}

function isQuotaExempt_(leaveTypeId) {
  return QUOTA_EXEMPT_TYPES.indexOf(leaveTypeId) !== -1 || !!EVENT_LEAVE_RULES[leaveTypeId];
}

/**
 * 檢查並鎖定額度 (pending_hours += totalHours)。回傳錯誤訊息或 null。
 *  - 特休 / 補休：該年度額度尚未建立時 (例如跨年後第一次請假) 先自動建立；補休先做跨年結轉
 *  - 事假 / 病假 / 事件型假別：不檢查剩餘額度，沒有額度列時自動補建以追蹤累計時數
 */
function reserveLeaveQuota_(ss, userId, leaveType, year, totalHours) {
  const leaveTypeId = leaveType.id;
  const exempt = isQuotaExempt_(leaveTypeId);
  let balance = getBalance_(ss, userId, leaveTypeId, year);

  if (leaveTypeId === "COMP" && carryOverComp_(ss, userId, year) > 0) balance = null; // 結轉後重新讀取
  if (!balance && (leaveTypeId === "ANNUAL" || leaveTypeId === "COMP")) {
    ensureYearBalances_(ss, userId, year);
    balance = getBalance_(ss, userId, leaveTypeId, year);
  }
  if (!balance) {
    if (!exempt) return `您在 ${year} 年度尚未有「${leaveType.name}」額度，無法申請。`;
    ss.getSheetByName(CONFIG.SHEETS.LEAVE_BALANCES).appendRow(balanceRow_(userId, leaveTypeId, year, 0.0));
  } else if (!exempt) {
    const remainingHours = balance.total - balance.used - balance.pending;
    if (totalHours > remainingHours) {
      return `額度不足！「${leaveType.name}」可用額度剩餘 ${remainingHours} 小時，本次申請需要 ${totalHours} 小時。`;
    }
  }
  lockPendingHours_(ss, userId, leaveTypeId, year, totalHours);
  return null;
}

// ======================== 請假申請 ========================

const LEAVE_ID_PATTERN = /^REQ-\d{8}-\d{6}-\d{3,4}(-\d{1,3})?$/;

function applyLeave(params) {
  const { userId, leaveTypeId, startTime, endTime, reason, attachmentUrl } = params;
  const ss = getSpreadsheet();
  const fail = message => ({ success: false, message });

  if (!userId || !leaveTypeId || !startTime || !endTime) return fail("請填寫所有必填欄位。");

  const totalHours = calculateLeaveHours(startTime, endTime);
  if (totalHours <= 0) return fail("請假區間內無工作時數（可能全為假日或非上班時段）。");

  const leaveType = resolveLeaveType_(ss, leaveTypeId);
  if (!leaveType) return fail("找不到指定的假別。");

  const basicErr = checkLeaveBasics_(leaveType, leaveTypeId, startTime, endTime, totalHours, attachmentUrl);
  if (basicErr) return fail(basicErr);

  const allRequests = readObjects_(ss, CONFIG.SHEETS.LEAVE_REQUESTS);
  if (hasOverlappingLeave_(allRequests, userId, startTime, endTime)) {
    return fail("所選請假時間與您已存在的申請單時段重疊，請確認！");
  }

  const year = new Date(startTime).getFullYear();
  const eventErr = checkEventLeaveRule_(allRequests, userId, leaveTypeId, startTime, totalHours);
  if (eventErr) return fail(eventErr);
  const limits = leaveLimitNotes_(allRequests, userId, leaveTypeId, year, totalHours);

  const quotaErr = reserveLeaveQuota_(ss, userId, leaveType, year, totalHours);
  if (quotaErr) return fail(quotaErr);

  // 產生單號並寫入 (初始審核階層皆為直屬主管)
  const table = openTable_(ss, CONFIG.SHEETS.LEAVE_REQUESTS);
  const reqId = generateRequestId_("REQ", table.idSet("id"), params.requestId, LEAVE_ID_PATTERN);
  table.append({
    id: reqId, user_id: userId, leave_type_id: leaveTypeId, start_time: startTime, end_time: endTime,
    total_hours: totalHours, reason: reason || "", attachment_url: attachmentUrl || "",
    status: STATUS.PENDING, current_step: STEP.MANAGER, applied_at: nowStr_()
  });

  // 簽核歷程：超過法定上限的警告一併記錄，主管簽核時看得到
  const notes = [];
  if (limits.menstrualMergedHours > 0) notes.push(`本次生理假其中 ${limits.menstrualMergedHours} 小時依性平法第 14 條併入病假計算`);
  logApproval(ss, reqId, "LEAVE", userId, "Applicant", STATUS.PENDING, [reason || "送出請假申請"].concat(notes, limits.warnings).join("｜"));

  return {
    success: true,
    message: `請假申請已成功送出！單號：${reqId}，已鎖定額度 ${totalHours} 小時，等待主管審核。` +
      (notes.length ? " " + notes.join("；") + "。" : "") +
      (limits.warnings.length ? " " + limits.warnings.join(" ") : ""),
    warnings: limits.warnings,
    requestId: reqId
  };
}

// ======================== 請假單存取 ========================

/** 讀取一張請假單 (可限定申請人)；回傳 { table, i, req } 或 null */
function findLeaveRequest_(ss, requestId, userId) {
  const table = openTable_(ss, CONFIG.SHEETS.LEAVE_REQUESTS);
  const i = table.findIndex(r => table.get(r, "id") === requestId && (userId === undefined || table.get(r, "user_id") === userId));
  if (i === -1) return null;
  const start = table.get(i, "start_time");
  return {
    table, i,
    req: {
      id: table.get(i, "id"),
      userId: table.get(i, "user_id"),
      leaveTypeId: table.get(i, "leave_type_id"),
      totalHours: table.num(i, "total_hours"),
      status: table.get(i, "status"),
      currentStep: table.get(i, "current_step"),
      startTime: start,
      endTime: table.col("end_time") !== -1 ? table.get(i, "end_time") : start,
      year: new Date(start).getFullYear()
    }
  };
}

function setRequestState_(found, status, step) {
  const fields = {};
  if (status) fields.status = status;
  if (step) fields.current_step = step;
  found.table.update(found.i, fields);
}

// ======================== 撤銷與銷假 ========================

// 銷假期限：請假末日 23:59:59 之後 N 天；回傳期限的時間戳 (無法解析日期時回傳 null)
function cancelDeadline_(leaveTime) {
  const parts = datePartOf_(leaveTime).split("-").map(Number);
  if (parts.length < 3 || isNaN(parts[0]) || isNaN(parts[1]) || isNaN(parts[2])) return null;
  const leaveEndDay = new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999);
  return leaveEndDay.getTime() + (CONFIG.CANCEL_LEAVE_EXPIRY_DAYS || 7) * 24 * 60 * 60 * 1000;
}

function cancelLeave(params) {
  const { requestId, userId, cancelReason } = params;
  const ss = getSpreadsheet();
  const found = findLeaveRequest_(ss, requestId, userId);
  if (!found) return { success: false, message: "找不到該筆請假申請單或無權限操作。" };
  const req = found.req;

  // 情況一：未審核 → 直接取消並釋放鎖定時數
  if (req.status === STATUS.PENDING) {
    setRequestState_(found, STATUS.CANCELLED, STEP.COMPLETED);
    lockPendingHours_(ss, req.userId, req.leaveTypeId, req.year, -req.totalHours);
    logApproval(ss, requestId, "LEAVE", userId, "Employee", STATUS.CANCELLED, cancelReason || "員工自行撤銷申請");
    return { success: true, message: "申請單已成功撤銷，鎖定額度已全數釋放！" };
  }

  // 情況二：已核准 → 檢核銷假期限 (請假日期後 7 天失效) 後送銷假審核
  if (req.status === STATUS.APPROVED) {
    const leaveTime = req.endTime || req.startTime;
    const deadline = leaveTime ? cancelDeadline_(leaveTime) : null;
    if (deadline !== null && Date.now() > deadline) {
      const limitDays = CONFIG.CANCEL_LEAVE_EXPIRY_DAYS || 7;
      return {
        success: false,
        message: `此請假單已超過請假日期後 ${limitDays} 天之銷假期限 (銷假期限至 ${formatTaipei_(new Date(deadline), "yyyy-MM-dd")} 截止)，無法送出銷假申請。`
      };
    }
    setRequestState_(found, STATUS.CANCEL_PENDING, STEP.MANAGER);
    logApproval(ss, requestId, "CANCEL_LEAVE", userId, "Employee", STATUS.CANCEL_PENDING, cancelReason || "員工送出銷假申請");
    return { success: true, message: "已送出銷假申請，待主管審核通過後將退還已扣除之假別額度。" };
  }

  return { success: false, message: `目前狀態 (${req.status}) 無法進行撤銷或銷假。` };
}
