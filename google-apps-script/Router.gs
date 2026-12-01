/**
 * Web App 入口：解析請求 → 統一身分驗證 → 依 action 路由到對應功能 → 回傳 JSON
 */

function doGet(e) {
  return handleRequest(e);
}

function doPost(e) {
  return handleRequest(e);
}

/**
 * action 路由表。public：不需登入；admin：僅限人資 / 管理者。
 * handler 收到的 params 已帶入伺服器驗證過的 userId / approverId / _me (忽略前端自行傳入的值)。
 * (以函式回傳，避免在頂層引用其他檔案的函式)
 */
function apiRoutes_() {
  const withParams = fn => params => fn(params);
  return {
    ping: { public: true, handle: () => ({
      success: true, apiVersion: "20261201_V15", message: "Leave System API is online.", timestamp: new Date().toISOString(),
      googleClientId: getGoogleClientId_(), passwordLoginEnabled: isPasswordLoginEnabled_()
    }) },
    login: { public: true, handle: params => isPasswordLoginEnabled_()
      ? loginUser(params.email, params.password)
      : { success: false, message: "已停用帳號密碼登入，請使用 Google 帳號登入。" } },
    googleLogin: { public: true, handle: params => googleLogin(params.idToken) },
    changePassword: { handle: () => ({ success: false, message: "本系統只用 Google 帳號登入，不使用密碼。" }) },
    setSystemSetting: { handle: withParams(setSystemSetting) },

    // initDatabase 不開放 Web API：只能由管理員在 Apps Script 編輯器中手動執行。
    getBootstrapData: { handle: (params, me) => getBootstrapData(me.id, null, isAdminOrHR_(me) ? params.shouldSync : false) },

    // 請假 / 加班 / 簽核
    calculateHours: { handle: params => ({ success: true, data: calculateLeaveHours(params.startTime, params.endTime) }) },
    applyLeave: { handle: withParams(applyLeave) },
    cancelLeave: { handle: withParams(cancelLeave) },
    approveLeave: { handle: params => reviewLeave(params, STATUS.APPROVED) },
    rejectLeave: { handle: params => reviewLeave(params, STATUS.REJECTED) },
    applyOvertime: { handle: withParams(applyOvertime) },
    approveOvertime: { handle: params => reviewOvertime(params, STATUS.APPROVED) },
    rejectOvertime: { handle: params => reviewOvertime(params, STATUS.REJECTED) },
    batchReview: { handle: withParams(batchReview) },

    // 線上打卡
    punch: { handle: withParams(punch) },
    getAttendance: { handle: withParams(getAttendance) },
    getAttendanceBoard: { handle: withParams(getAttendanceBoard) },
    exportAttendance: { handle: withParams(exportAttendance) },
    listLocations: { handle: withParams(listLocations) },
    saveLocation: { handle: withParams(saveLocation) },

    // 人資 / 管理者
    adminUpdateBalance: { admin: true, handle: withParams(adminUpdateBalance) },
    adminUpdateUser: { admin: true, handle: withParams(adminUpdateUser) },
    adminCreateUser: { admin: true, handle: withParams(adminCreateUser) },
    adminDeleteUser: { admin: true, handle: withParams(adminDeleteUser) },
    syncStatutoryAnnualLeaves: { admin: true, handle: () => syncStatutoryAnnualLeaves() },
    syncHolidays: { admin: true, handle: () => syncHolidays() }
  };
}

function jsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function parseRequestParams_(e) {
  if (e && e.postData && e.postData.contents) return JSON.parse(e.postData.contents);
  if (e && e.parameter) return e.parameter;
  return {};
}

/** 依 token 驗證身分；失敗時回傳要直接回給前端的錯誤物件 */
function authenticate_(params, route) {
  const tokenPayload = verifyAuthToken(params.token);
  const me = tokenPayload ? findUserById_(getSpreadsheet(), tokenPayload.userId) : null;
  if (!me || isUserDisabled_(me)) {
    return { error: { success: false, authError: true, message: me ? "此帳號已停用，請聯絡管理員。" : "登入已逾時或無效，請重新登入。" } };
  }
  if (route && route.admin && !isAdminOrHR_(me)) {
    return { error: { success: false, message: "權限不足：此功能僅限人資或系統管理員使用。" } };
  }
  return { me: me, renewedToken: shouldRenewToken_(tokenPayload) ? createAuthToken(me.id, me.role) : null };
}

function handleRequest(e) {
  try {
    const params = parseRequestParams_(e);
    const action = params.action || "ping";
    const route = apiRoutes_()[action];

    // 統一身分驗證閘道：身分一律以伺服器簽發的 token 為準
    let auth = null;
    if (!route || !route.public) {
      auth = authenticate_(params, route);
      if (auth.error) return jsonOutput_(auth.error);
      params.userId = auth.me.id;
      params.approverId = auth.me.id;
      params._me = auth.me;
    }

    const result = route ? route.handle(params, auth && auth.me) : { success: false, message: "Action not supported: " + action };
    if (auth && auth.renewedToken && result && typeof result === "object") result.renewedToken = auth.renewedToken;
    return jsonOutput_(result);
  } catch (err) {
    // 不回傳 stack trace，詳細錯誤只寫入伺服器記錄
    console.error(err && err.stack ? err.stack : err);
    return jsonOutput_({ success: false, message: "伺服器處理失敗，請稍後再試或聯絡管理員。" });
  }
}

/** 超級使用者：系統設定 (目前無可調整項目；登入固定只用 Google 帳號) */
function setSystemSetting(params) {
  if (!isSuperAdmin_(params._me)) return { success: false, message: "僅超級使用者可變更系統設定。" };
  return { success: false, message: "不支援的設定。" };
}
