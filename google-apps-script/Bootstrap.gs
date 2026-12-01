/**
 * 前端初始資料：一次回傳登入者需要的所有資料，並依角色範圍過濾 (RBAC)，
 * 防止一般員工透過 API 或 DevTools 窺探全公司差勤隱私。
 */

function getBootstrapData(currentUserId, authToken, shouldSync) {
  const ss = getSpreadsheet();

  // 僅在顯式指定或後台維護時執行重度全表同步，日常查詢高速唯讀，避免 GAS 執行逾時
  if (shouldSync === true || shouldSync === "true") syncAll_(ss);

  const users = loadUsers_(ss);
  const leaveTypes = normalizeLeaveTypes_(readObjects_(ss, CONFIG.SHEETS.LEAVE_TYPES));
  const all = {
    balances: readObjects_(ss, CONFIG.SHEETS.LEAVE_BALANCES),
    requests: readObjects_(ss, CONFIG.SHEETS.LEAVE_REQUESTS),
    overtimes: readObjects_(ss, CONFIG.SHEETS.OVERTIME_REQUESTS),
    // 簽核歷程：新到舊
    logs: readObjects_(ss, CONFIG.SHEETS.APPROVAL_LOGS).sort((a, b) => new Date(b.acted_at || 0) - new Date(a.acted_at || 0))
  };
  const holidays = readObjects_(ss, CONFIG.SHEETS.HOLIDAYS);

  // 身分已由 handleRequest 依 token 驗證；找不到就拒絕，不預設第一位員工
  const currentUser = users.find(u => u.id === currentUserId) || null;
  if (!currentUser) {
    return { success: false, authError: true, message: "找不到登入者資料，請重新登入。" };
  }

  const scoped = scopeRecordsFor_(currentUser, users, all);
  return {
    success: true,
    apiVersion: "20261008_V3",
    timestamp: new Date().toISOString(),
    data: {
      currentUser: Object.assign({}, currentUser, { password_hash: undefined, isSuperAdmin: isSuperAdmin_(currentUser) }),
      users: users.map(u => directoryEntry_(u, isAdminOrHR_(currentUser))),
      leaveTypes: leaveTypes,
      balances: scoped.balances,
      requests: scoped.requests,
      overtimes: scoped.overtimes,
      logs: scoped.logs,
      holidays: holidays,
      config: {
        workStart: CONFIG.WORK_START,
        workEnd: CONFIG.WORK_END,
        lunchStart: CONFIG.LUNCH_START,
        lunchEnd: CONFIG.LUNCH_END,
        dailyHours: CONFIG.DAILY_WORK_HOURS,
        multiTierThresholdHours: CONFIG.MULTI_TIER_THRESHOLD_HOURS
      }
    }
  };
}

// 病假、生理假一律以現行法規呈現 (半薪、病假不強制附件)
function normalizeLeaveTypes_(leaveTypes) {
  leaveTypes.forEach(t => {
    if (t.id === "MENSTRUAL") {
      Object.assign(t, { is_paid: "半薪", isPaid: "HALF", paidText: "支半薪", min_unit: 0.5 });
    }
    if (t.id === "SICK") {
      Object.assign(t, { requires_attachment: false, is_paid: "半薪", isPaid: "HALF", paidText: "支半薪", description: SICK_DESCRIPTION });
    }
  });
  return leaveTypes;
}

// 通訊錄：移除密碼、到職日等隱私欄位；人資 / 管理者另外看得到帳號管理需要的欄位
function directoryEntry_(u, seesAccounts) {
  const base = {
    id: u.id,
    name: u.name,
    department_id: u.department_id,
    department_name: u.department_name,
    manager_id: u.manager_id,
    role: u.role
  };
  if (seesAccounts) {
    Object.assign(base, {
      email: u.email, hire_date: u.hire_date,
      status: isUserDisabled_(u) ? "disabled" : "active",
      last_login_at: u.last_login_at || "", isSuperAdmin: isSuperAdmin_(u)
    });
  }
  return base;
}

/**
 * 依角色過濾差勤資料：
 *  - 人資 / 管理者 / 超級使用者：全公司
 *  - 主管：自己與直屬部屬；其他同仁的假單只留日期 (事由改為「公出/休假」)
 *  - 一般同仁：只有本人；其他同仁的假單只留日期 (事由改為「請假」)
 */
function scopeRecordsFor_(me, users, all) {
  if (isAdminOrHR_(me)) return all;

  const isManager = me.role === "Manager";
  const visibleIds = new Set([me.id]);
  if (isManager) users.filter(u => u.manager_id === me.id).forEach(u => visibleIds.add(u.id));
  const owns = r => visibleIds.has(r.user_id);
  // 一般同仁的簽核歷程也相容舊版中文「申請單號」欄位
  const matchesLog = (r, l) => r.id === l.request_id || (!isManager && r["申請單號"] === l.request_id);
  const maskedReason = isManager ? "公出/休假" : "請假";

  return {
    balances: all.balances.filter(owns),
    overtimes: all.overtimes.filter(owns),
    logs: all.logs.filter(l =>
      all.requests.some(r => matchesLog(r, l) && owns(r)) ||
      all.overtimes.some(o => matchesLog(o, l) && owns(o)) ||
      l.approver_id === me.id),
    requests: all.requests.map(r => owns(r) ? r : Object.assign({}, r, { reason: maskedReason, attachment_url: "" }))
  };
}
