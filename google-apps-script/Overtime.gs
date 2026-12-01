/**
 * 加班申報 (核准後依勞基法第 32-1 條 1:1 換算補休，見 Approvals.gs)
 */

const OVERTIME_ID_PATTERN = /^OT-\d{8}-\d{6}-\d{3,4}(-\d{1,3})?$/;

/** 依起訖時間 (HH:mm) 計算加班時數，以 0.5 小時為單位，跨午夜自動 +24h；格式錯誤回傳 null */
function overtimeHours_(startTime, endTime) {
  const startMin = minOfDay_(startTime);
  let endMin = minOfDay_(endTime);
  if (startMin === null || endMin === null) return null;
  if (endMin <= startMin) endMin += 24 * 60;
  return Math.round(((endMin - startMin) / 60) * 2) / 2;
}

function applyOvertime(params) {
  const { userId, date, startTime, endTime, reason } = params;
  if (!userId || !date || !startTime || !endTime) {
    return { success: false, message: "請完整填寫加班資料。" };
  }

  // 加班時數一律由伺服器依起訖時間計算，不採信前端傳入的 hours
  const otHours = overtimeHours_(startTime, endTime);
  if (otHours === null) return { success: false, message: "加班起訖時間格式錯誤 (需為 HH:mm)。" };
  if (otHours <= 0 || otHours > 12) return { success: false, message: "單次加班時數需介於 0.5 ~ 12 小時。" };
  if (isNaN(new Date(date).getTime())) return { success: false, message: "加班日期格式錯誤。" };

  // 勞基法第 32-1 條：補休依「加班工作時數」1:1 計算 (加班費倍率與補休無關)
  const compHours = otHours;

  const ss = getSpreadsheet();
  const table = openTable_(ss, CONFIG.SHEETS.OVERTIME_REQUESTS);
  const otId = generateRequestId_("OT", table.idSet("id"), params.overtimeId, OVERTIME_ID_PATTERN);

  // 補休有效期限預設 1 年
  const expiryDate = new Date(date);
  expiryDate.setFullYear(expiryDate.getFullYear() + 1);

  table.append({
    id: otId, user_id: userId, date: date, start_time: startTime, end_time: endTime, hours: otHours,
    comp_rate: 1.0, comp_hours: compHours, reason: reason || "", status: STATUS.PENDING,
    expiry_date: formatTaipei_(expiryDate, "yyyy-MM-dd"), applied_at: nowStr_()
  });
  logApproval(ss, otId, "OVERTIME", userId, "Applicant", STATUS.PENDING, reason || "送出加班申報");

  return {
    success: true,
    message: `加班申報已送出！單號：${otId}，核准後可換算 ${compHours} 小時補休額度。`,
    overtimeId: otId
  };
}
