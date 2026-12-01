/**
 * 角色與權限判斷 (純函式：只看傳入的使用者物件，不讀寫試算表；canReview_ 例外，需要查主管關係與簽核紀錄)
 */

function superAdminEmails_() {
  const extra = PropertiesService.getScriptProperties().getProperty("SUPER_ADMIN_EMAILS") || "";
  return SUPER_ADMIN_EMAILS.concat(extra.split(",")).map(e => String(e).trim().toLowerCase()).filter(Boolean);
}

function isSuperAdmin_(user) {
  if (!user || !user.email) return false;
  return superAdminEmails_().indexOf(String(user.email).trim().toLowerCase()) !== -1;
}

function isAdminOrHR_(user) {
  return !!user && (user.role === "Admin" || user.role === "HR" || isSuperAdmin_(user));
}

// 可管理角色與帳號 (指派 Admin/HR、停用、刪除、改 Email)
function canManageAccounts_(user) {
  return !!user && (user.role === "Admin" || isSuperAdmin_(user));
}

function isUserDisabled_(user) {
  return !!user && String(user.status || "").trim().toLowerCase() === "disabled";
}

// 最高主管 (老闆)：Admin 且沒有上層主管 (或主管是自己)
function isTopAdmin_(user) {
  if (!user || user.role !== "Admin") return false;
  const mgr = String(user.manager_id || "").trim();
  return !mgr || mgr === String(user.id).trim();
}

function isManagerOf_(manager, user) {
  return !!manager && manager.role === "Manager" && String(user.manager_id || "") === manager.id;
}

/**
 * 簽核權限檢查 (回傳錯誤訊息；可簽時回傳 null)：
 *  - 任何人都不能簽自己的單 (最高主管例外)
 *  - MANAGER 階段：申請人的直屬主管；若申請人沒有主管或主管是自己，改由 HR/Admin 簽；Admin 可代簽
 *  - HR 階段：HR 或 Admin，且不能與第一階主管為同一人
 */
function canReview_(ss, approverId, applicantId, step, requestId) {
  const users = readObjects_(ss, CONFIG.SHEETS.USERS);
  const approver = users.find(u => u.id === approverId);
  const applicant = users.find(u => u.id === applicantId);
  if (!approver) return "找不到簽核人資料。";
  if (approverId === applicantId) {
    if (isTopAdmin_(approver)) return null;
    return "不能簽核自己的申請單，請由其他主管或人資簽核。";
  }

  if (step === STEP.HR) {
    if (!isAdminOrHR_(approver)) return "此單已進入人資複核階段，僅限人資或管理員簽核。";
    if (isTopAdmin_(approver)) return null; // 老闆可直接完成第二階 (含自己簽過第一階的單)
    const logs = readObjects_(ss, CONFIG.SHEETS.APPROVAL_LOGS);
    const firstTier = logs.find(l => l.request_id === requestId && l.status === STATUS.APPROVED && l.approver_role === "Direct Manager");
    if (firstTier && firstTier.approver_id === approverId) return "雙階簽核需由不同人員完成，您已簽過第一階。";
    return null;
  }

  const mgrId = applicant ? String(applicant.manager_id || "").trim() : "";
  const mgrExists = mgrId && mgrId !== applicantId && users.some(u => u.id === mgrId);
  if (mgrExists && approverId === mgrId) return null;
  if (approver.role === "Admin") return null;
  if (!mgrExists && isAdminOrHR_(approver)) return null;
  return "您不是此申請人的直屬主管，無權簽核。";
}

// ======================== 出勤 ========================

function canManageLocations_(user) {
  return !!user && (user.role === "Manager" || isAdminOrHR_(user));
}

// 主管可看直屬部屬；人資、管理者、超級使用者可看全部
function canViewAttendanceOf_(me, target) {
  if (!me || !target) return false;
  if (me.id === target.id || isAdminOrHR_(me)) return true;
  return isManagerOf_(me, target);
}

// 人資部、管理部的同仁 (不論角色)，以及人資 / 管理者角色、超級使用者，可以匯出出勤
const ATT_EXPORT_DEPTS = ["DEPT_HR", "DEPT_MGMT"];
const ATT_EXPORT_DEPT_NAMES = ["人資部", "人力資源部", "管理部"];

function canExportAttendance_(user) {
  if (!user) return false;
  if (isAdminOrHR_(user)) return true;
  return ATT_EXPORT_DEPTS.indexOf(String(user.department_id || "").trim()) !== -1 ||
    ATT_EXPORT_DEPT_NAMES.indexOf(String(user.department_name || "").trim()) !== -1;
}
