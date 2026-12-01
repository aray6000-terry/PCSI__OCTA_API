/**
 * 使用者資料存取與帳號管理 (新增 / 修改 / 停用 / 刪除)
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function loadUsers_(ss) {
  return readObjects_(ss, CONFIG.SHEETS.USERS);
}

function findUserById_(ss, userId) {
  return loadUsers_(ss).find(u => sameId_(u.id, userId)) || null;
}

function normalizeEmail_(email) {
  return String(email || "").trim().toLowerCase();
}

// users 表補上 status / last_login_at 欄位 (舊表沒有時自動新增)
function ensureUserColumns_(ss) {
  const sheet = ss.getSheetByName(CONFIG.SHEETS.USERS);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  ["status", "last_login_at"].forEach(col => {
    if (headers.indexOf(col) === -1) {
      headers.push(col);
      sheet.getRange(1, headers.length).setValue(col);
    }
  });
  return headers;
}

// 舊表沒有 hire_date 欄位時補上 (回傳是否新增)
function ensureHireDateColumn_(table) {
  if (table.headers.indexOf("hire_date") !== -1) return false;
  table.sheet.getRange(1, table.headers.length + 1).setValue("hire_date");
  table.headers.push("hire_date");
  return true;
}

function setUserField_(ss, userId, field, value) {
  const users = openTable_(ss, CONFIG.SHEETS.USERS);
  const i = users.findById(userId);
  return i !== -1 && users.set(i, field, value);
}

function publicUser_(u) {
  return {
    id: u.id, name: u.name, email: u.email,
    department_id: u.department_id, department_name: u.department_name,
    manager_id: u.manager_id, role: u.role, created_at: u.created_at,
    isSuperAdmin: isSuperAdmin_(u)
  };
}

// ======================== 修改 ========================

function validateUserUpdate_(params, me) {
  const { id, manager_id, role, email, status } = params;
  if (role && VALID_ROLES.indexOf(role) === -1) return "無效的角色。";
  if ((role || email !== undefined || status !== undefined) && !canManageAccounts_(me)) {
    return "僅超級使用者或系統管理員可變更角色、Email 與帳號狀態。";
  }
  if (me && String(id).trim() === me.id && (status === "disabled" || (role && role !== me.role))) {
    return "不能停用自己或變更自己的角色。";
  }
  if (status !== undefined && ["active", "disabled"].indexOf(status) === -1) return "無效的帳號狀態。";
  if (email !== undefined && !EMAIL_RE.test(normalizeEmail_(email))) return "Email 格式不正確。";
  if (manager_id && manager_id === id) return "員工的直屬主管不能是自己。";
  return null;
}

function adminUpdateUser(params) {
  const { id, name, department_name, manager_id, role, hire_date, email, status } = params;
  const me = params._me;
  const err = validateUserUpdate_(params, me);
  if (err) return { success: false, message: err };
  const newEmail = email !== undefined ? normalizeEmail_(email) : null;

  const ss = getSpreadsheet();
  const users = openTable_(ss, CONFIG.SHEETS.USERS);
  ensureHireDateColumn_(users);
  ensureUserColumns_(ss);
  const usersNow = openTable_(ss, CONFIG.SHEETS.USERS);

  if (newEmail) {
    const dup = usersNow.findIndex(r => normalizeEmail_(usersNow.get(r, "email")) === newEmail && usersNow.get(r, "id") !== id);
    if (dup !== -1) return { success: false, message: `Email ${newEmail} 已被 ${usersNow.get(dup, "name")} 使用。` };
  }

  const i = usersNow.findIndex(r => usersNow.get(r, "id") === id);
  if (i === -1) return { success: false, message: "找不到該使用者。" };

  // 1. 帳號權限 (Email / 狀態 / 角色)
  if (newEmail) usersNow.set(i, "email", newEmail);
  if (status !== undefined) {
    usersNow.set(i, "status", status);
    if (status === "disabled") bumpTokenVersion_(id); // 停用後立即踢出所有裝置
  }
  if (role) {
    if (role !== usersNow.get(i, "role")) bumpTokenVersion_(id); // 角色變更後需重新登入
    usersNow.set(i, "role", role);
  }
  if (newEmail || status !== undefined || role) {
    logApproval(ss, "ACCOUNT-" + id, "ACCOUNT", me.id, isSuperAdmin_(me) ? "Super Admin" : "Admin", "UPDATED",
      [newEmail ? "Email→" + newEmail : "", status !== undefined ? "狀態→" + status : "", role ? "角色→" + role : ""].filter(Boolean).join("、"));
  }
  if (!name && !department_name && manager_id === undefined && !hire_date) {
    return { success: true, message: "帳號權限已更新。" };
  }

  // 2. 基本資料
  if (name) usersNow.set(i, "name", name);
  if (department_name) usersNow.set(i, "department_name", department_name);
  if (manager_id !== undefined) usersNow.set(i, "manager_id", manager_id);
  if (hire_date) usersNow.set(i, "hire_date", hire_date);

  // 自動依到職日重新同步全體特休額度
  syncStatutoryAnnualLeaves(ss);
  return { success: true, message: "使用者資料已更新，且已依到職日自動重新計算勞基法特休額度！" };
}

// ======================== 新增 ========================

function nextEmployeeId_(users) {
  const maxNum = users.values.slice(1).reduce((max, r) => {
    const match = String(r[0]).match(/\d+/);
    return match ? Math.max(max, parseInt(match[0], 10)) : max;
  }, 0);
  return "EMP" + ("00" + (maxNum + 1)).slice(-3);
}

function adminCreateUser(params) {
  const { id, name, email, department_id, department_name, manager_id, role, hire_date } = params;
  const me = params._me;
  if (role && role !== "Employee" && !canManageAccounts_(me)) {
    return { success: false, message: "僅超級使用者或系統管理員可開通主管、人資或管理者權限。" };
  }
  if (!EMAIL_RE.test(String(email || "").trim())) {
    return { success: false, message: "請輸入正確的 Email（需為可登入 Google 的帳號）。" };
  }
  if (!name || !email) {
    return { success: false, message: "請務必填寫員工姓名與電子信箱！" };
  }

  const ss = getSpreadsheet();
  const users = openTable_(ss, CONFIG.SHEETS.USERS);
  const newId = id || nextEmployeeId_(users);
  const emailNorm = normalizeEmail_(email);
  if (users.findIndex(r => normalizeEmail_(users.get(r, "email")) === emailNorm) !== -1) {
    return { success: false, message: `Email: ${email} 已存在於系統中，請勿重複新增！` };
  }

  const deptName = department_name || "研發部";
  const deptId = department_id || DEPT_ID_BY_NAME[deptName] || "DEPT_RD";
  const topAdmin = sheetToObjects(users.sheet).find(u => isTopAdmin_(u));
  const mgrId = manager_id || (topAdmin ? topAdmin.id : "");
  const userRole = role || "Employee";
  const hireDateVal = hire_date || todayStr_();

  ensureHireDateColumn_(users);
  // 只用 Google 帳號登入，不記錄任何密碼
  users.append({
    id: newId, name: name, email: emailNorm, status: "active", password_hash: "",
    department_id: deptId, department_name: deptName, manager_id: mgrId, role: userRole,
    hire_date: hireDateVal, created_at: nowStr_()
  });

  // 初始化今年與明年的額度 (特休依勞基法計算)
  const currentYear = currentYear_();
  const annualHours = calculateStatutoryAnnualLeaveHours(hireDateVal, currentYear);
  ensureYearBalances_(ss, newId, currentYear, hireDateVal);
  ensureYearBalances_(ss, newId, currentYear + 1, hireDateVal);

  return {
    success: true,
    message: `已開通 ${name} (${newId})，請本人用 ${emailNorm} 的 Google 帳號登入。特休已依勞基法核發 ${annualHours} 小時。`,
    tempPassword: null,
    user: {
      id: newId, name, email,
      department_id: deptId, department_name: deptName, manager_id: mgrId, role: userRole, hire_date: hireDateVal
    }
  };
}

// ======================== 刪除 ========================

function adminDeleteUser(params) {
  const { id } = params;
  if (!id) {
    return { success: false, message: "請指定要刪除的員工 ID！" };
  }
  if (params._me && String(id).trim() === params._me.id) {
    return { success: false, message: "不能刪除自己的帳號。" };
  }
  if (!canManageAccounts_(params._me)) {
    return { success: false, message: "僅超級使用者或系統管理員可刪除員工帳號。" };
  }
  bumpTokenVersion_(String(id).trim());

  const ss = getSpreadsheet();
  const users = openTable_(ss, CONFIG.SHEETS.USERS);
  const i = users.findLastIndex(r => sameId_(users.get(r, "id"), id));
  if (i === -1) return { success: false, message: `找不到員工編號: ${id}` };
  const deletedUserName = users.get(i, "name") || id;
  users.sheet.deleteRow(i + 1);

  // 一併清除該員工之額度紀錄
  const balSheet = ss.getSheetByName(CONFIG.SHEETS.LEAVE_BALANCES);
  if (balSheet) {
    deleteRowsWhere_(balSheet, (row, headers) => {
      const c = headers.indexOf("user_id");
      return c !== -1 && sameId_(row[c], id);
    });
  }

  return {
    success: true,
    message: `員工 ${deletedUserName} (${id}) 已成功刪除，相關假別額度紀錄亦已一併清除！`
  };
}
