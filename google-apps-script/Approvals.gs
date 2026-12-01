/**
 * 簽核：請假 (單階 / 雙階)、銷假、加班、批次簽核，以及簽核歷程紀錄
 */

const SELF_APPROVAL_ROLE = "Admin (本人自核)";

function approverRoleLabel_(approver) {
  return approver ? approver.role : "Manager";
}

// 本人自核 (只有最高主管能走到這裡) 時標註，否則用簽核人的角色
function decisionRoleLabel_(approverId, applicantId, approver) {
  return approverId === applicantId ? SELF_APPROVAL_ROLE : approverRoleLabel_(approver);
}

// ======================== 請假 / 銷假 ========================

function reviewLeave(params, action) {
  const { requestId, approverId, comment } = params;
  const ss = getSpreadsheet();
  const found = findLeaveRequest_(ss, requestId);
  if (!found) return { success: false, message: "找不到該筆請假申請單。" };
  const req = found.req;

  const step = req.status === STATUS.CANCEL_PENDING ? STEP.MANAGER : req.currentStep;
  const permErr = canReview_(ss, approverId, req.userId, step, requestId);
  if (permErr) return { success: false, message: permErr };

  const approver = loadUsers_(ss).find(u => u.id === approverId);
  const log = (type, role, status, text) => logApproval(ss, requestId, type, approverId, role, status, comment || text);

  // 1. 銷假審核
  if (req.status === STATUS.CANCEL_PENDING) {
    if (action === STATUS.APPROVED) {
      setRequestState_(found, STATUS.CANCEL_APPROVED, STEP.COMPLETED);
      refundUsedHours_(ss, req.userId, req.leaveTypeId, req.year, req.totalHours);
      log("CANCEL_LEAVE", decisionRoleLabel_(approverId, req.userId, approver), STATUS.APPROVED, "銷假核准，時數已退回");
      return { success: true, message: `銷假審核已核准，已成功將 ${req.totalHours} 小時退還給員工！` };
    }
    setRequestState_(found, STATUS.APPROVED, STEP.COMPLETED); // 恢復為原先核准狀態
    log("CANCEL_LEAVE", approverRoleLabel_(approver), STATUS.REJECTED, "銷假申請駁回");
    return { success: true, message: "銷假申請已退回，維持原假單核准狀態。" };
  }

  // 2. 標準請假審核
  if (req.status !== STATUS.PENDING) {
    return { success: false, message: `此假單目前狀態為 ${req.status}，無需再審核。` };
  }

  if (action === STATUS.REJECTED) {
    setRequestState_(found, STATUS.REJECTED, STEP.COMPLETED);
    lockPendingHours_(ss, req.userId, req.leaveTypeId, req.year, -req.totalHours);
    log("LEAVE", approverRoleLabel_(approver), STATUS.REJECTED, "審核退回");
    return { success: true, message: "已退回該請假申請，鎖定時數已釋放。" };
  }

  if (action !== STATUS.APPROVED) return { success: false, message: "無效的操作指令。" };

  const finalize = (role, text) => {
    setRequestState_(found, STATUS.APPROVED, STEP.COMPLETED);
    transferPendingToUsed(ss, req.userId, req.leaveTypeId, req.year, req.totalHours);
    log("LEAVE", role, STATUS.APPROVED, text);
  };

  // 最高主管自核：直接結案
  if (approverId === req.userId) {
    finalize(SELF_APPROVAL_ROLE, "最高主管本人自核");
    return { success: true, message: "已自行核准您的請假單（已記錄為本人自核）。" };
  }

  if (req.currentStep === STEP.MANAGER) {
    // 超過 3 天需轉人資複核；老闆 (最高 Admin) 核准即為最終決定
    const isMultiTier = req.totalHours > CONFIG.MULTI_TIER_THRESHOLD_HOURS && !isTopAdmin_(approver);
    if (isMultiTier) {
      setRequestState_(found, null, STEP.HR);
      logApproval(ss, requestId, "LEAVE", approverId, "Direct Manager", STATUS.APPROVED, (comment || "主管初審通過") + " (轉交人資簽核)");
      return { success: true, message: `主管初審已通過！因請假時數超過 3 天 (${req.totalHours} 小時)，已自動轉交人資/管理員進行第二階複核。` };
    }
    finalize("Direct Manager", "主管審核通過");
    return { success: true, message: "請假申請已核准！" };
  }

  if (req.currentStep === STEP.HR) {
    finalize("HR / Admin", "HR 複核通過");
    return { success: true, message: "人資複核已通過，請假單正式生效！" };
  }

  return { success: false, message: "無效的操作指令。" };
}

// ======================== 加班 ========================

function reviewOvertime(params, action) {
  const { overtimeId, approverId, comment } = params;
  const ss = getSpreadsheet();
  const table = openTable_(ss, CONFIG.SHEETS.OVERTIME_REQUESTS);
  const i = table.findIndex(r => table.get(r, "id") === overtimeId);
  if (i === -1) return { success: false, message: "找不到該筆加班申報單。" };

  const ot = { userId: table.get(i, "user_id"), date: table.get(i, "date"), compHours: table.num(i, "comp_hours"), status: table.get(i, "status") };
  if (ot.status !== STATUS.PENDING) {
    return { success: false, message: `此加班單狀態為 ${ot.status}，無法再審核。` };
  }

  const permErr = canReview_(ss, approverId, ot.userId, STEP.MANAGER, overtimeId);
  if (permErr) return { success: false, message: permErr };
  const approver = loadUsers_(ss).find(u => u.id === approverId);

  if (action === STATUS.REJECTED) {
    table.set(i, "status", STATUS.REJECTED);
    logApproval(ss, overtimeId, "OVERTIME", approverId, approverRoleLabel_(approver), STATUS.REJECTED, comment || "加班申報退回");
    return { success: true, message: "加班申報已退回。" };
  }

  if (action === STATUS.APPROVED) {
    table.set(i, "status", STATUS.APPROVED);
    addCompLeaveQuota(ss, ot.userId, new Date(ot.date).getFullYear(), ot.compHours);
    logApproval(ss, overtimeId, "OVERTIME", approverId, decisionRoleLabel_(approverId, ot.userId, approver), STATUS.APPROVED,
      comment || "加班申報核准，已發放補休額度");
    return { success: true, message: `加班申報已核准！已成功發放 ${ot.compHours} 小時補休額度至員工存摺。` };
  }

  return { success: false, message: "無效的操作指令。" };
}

// ======================== 批次簽核 ========================

/**
 * 一次核准 / 退回多張單 (每張仍逐一套用相同的權限與額度規則)
 * params.items = [{ type: "LEAVE" | "CANCEL_LEAVE" | "OVERTIME", id }]，params.decision = "APPROVED" | "REJECTED"
 */
function batchReview(params) {
  const items = Array.isArray(params.items) ? params.items.slice(0, 100) : [];
  const decision = params.decision === STATUS.REJECTED ? STATUS.REJECTED : STATUS.APPROVED;
  if (!items.length) return { success: false, message: "請至少勾選一張單據。" };
  if (decision === STATUS.REJECTED && !String(params.comment || "").trim()) {
    return { success: false, message: "批次退回時必須填寫退回原因。" };
  }

  return withScriptLock_(30000, "系統忙碌中，請稍後再試。", () => {
    const results = items.map(it => {
      const base = { approverId: params.approverId, comment: params.comment || "", _me: params._me };
      let r;
      try {
        r = it.type === "OVERTIME"
          ? reviewOvertime(Object.assign(base, { overtimeId: String(it.id) }), decision)
          : reviewLeave(Object.assign(base, { requestId: String(it.id) }), decision);
      } catch (e) {
        console.error(e && e.stack ? e.stack : e);
        r = { success: false, message: "處理失敗" };
      }
      return { id: it.id, success: !!(r && r.success), message: r ? r.message : "處理失敗" };
    });
    const ok = results.filter(r => r.success).length;
    return {
      success: ok > 0,
      message: `批次${decision === STATUS.APPROVED ? "核准" : "退回"}完成：成功 ${ok} 張` + (ok < results.length ? `，失敗 ${results.length - ok} 張` : "") + "。",
      results: results
    };
  });
}

/** 取得指令碼鎖後執行 fn；拿不到鎖時回傳忙碌訊息 */
function withScriptLock_(timeoutMs, busyMessage, fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(timeoutMs)) return { success: false, message: busyMessage };
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// ======================== 簽核歷程 ========================

function logApproval(ss, requestId, requestType, approverId, approverRole, status, comment) {
  const table = openTable_(ss, CONFIG.SHEETS.APPROVAL_LOGS);
  if (!table) return;
  const logId = "LOG-" + formatTaipei_(new Date(), "yyyyMMddHHmmss") + "-" + Math.floor(10 + Math.random() * 90);
  table.append({
    id: logId, request_id: requestId, request_type: requestType, approver_id: approverId,
    approver_role: approverRole, status: status, comment: comment || "", acted_at: nowStr_()
  });
}
