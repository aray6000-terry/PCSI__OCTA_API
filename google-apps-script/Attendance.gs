/**
 * 線上打卡 API：打卡、外勤照片、個人月出勤、出勤總覽、出勤匯出、每日自動判定
 * (判定規則見 AttendanceRules.gs，打卡地點見 Locations.gs)
 */

function loadAttendanceLogs_(ss) {
  return readObjects_(ss, ATT.SHEETS.LOGS);
}

// 判定時需要的共用資料 (請假單、假日)
function attendanceContext_(ss) {
  return { requests: readObjects_(ss, CONFIG.SHEETS.LEAVE_REQUESTS), holidays: loadHolidayMap_(ss) };
}

function hireDateOf_(u) {
  return dateKey_(u.hire_date);
}

function userSummary_(u) {
  return { id: u.id, name: u.name, department_name: u.department_name };
}

// ======================== 打卡 ========================

/**
 * params: { type: "IN"|"OUT", lat, lng, accuracy, siteName, note, photo (data URL), deviceId }
 * 時間一律以伺服器時間為準；打卡人一律為登入者本人 (params.userId 由 token 決定)
 */
function punch(params) {
  const me = params._me;
  const type = params.type === "OUT" ? "OUT" : (params.type === "IN" ? "IN" : null);
  if (!type) return { success: false, message: "請選擇上班或下班打卡。" };

  return withScriptLock_(20000, "系統忙碌中，請再按一次。", () => {
    const ss = ensureAttendanceSheets_();
    const now = nowStr_(), today = now.slice(0, 10), nowMin = minOfDay_(now);
    const logs = loadAttendanceLogs_(ss);

    // 1 分鐘內重複按同一種卡：回傳原本那筆，不重複記錄
    const dup = logs.find(l => l.user_id === me.id && l.date === today && l.type === type &&
      Math.abs(minOfDay_(l.punched_at) - nowMin) * 60 <= ATT.DUPLICATE_WINDOW_SEC);
    if (dup) return { success: true, duplicate: true, message: "剛剛已經打過卡了。", record: dup, today: todaySummary_(ss, me) };

    // 定位比對
    const lat = parseFloat(params.lat), lng = parseFloat(params.lng);
    const hasGps = isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const accuracy = isFinite(parseFloat(params.accuracy)) ? Math.round(parseFloat(params.accuracy)) : "";
    const locations = loadLocations_(ss).filter(l => isLocationActive_(l, today));
    const nearest = hasGps ? nearestLocation_(locations, lat, lng) : null;
    const inRange = !!(nearest && nearest.distance <= (parseFloat(nearest.loc.radius_m) || ATT.DEFAULT_RADIUS_M));

    const flags = [];
    if (!hasGps) flags.push("無定位");
    const siteName = String(params.siteName || "").trim().slice(0, 80);
    const note = String(params.note || "").trim().slice(0, 200);
    let photoUrl = "";

    // 範圍外 = 外勤打卡：必須有工地名稱與現場照片
    if (!inRange) {
      if (!siteName) return { success: false, needOffsite: true, message: "您不在公司或已登錄工地的範圍內，請選擇或填寫工地名稱，並拍一張現場照片。" };
      if (!params.photo) return { success: false, needOffsite: true, message: "外勤打卡需要拍一張現場照片。" };
      const saved = saveAttendancePhoto_(params.photo, me, type, now);
      if (!saved.success) return saved;
      photoUrl = saved.url;
      // 選的是已登錄工地、但實際位置離很遠 → 地點不符
      const chosen = locations.find(l => l.name === siteName);
      if (chosen && hasGps && distanceToLocation_(lat, lng, chosen) > ATT.OFFSITE_MISMATCH_M) flags.push("地點不符");
    }

    // 同一裝置短時間內替不同人打卡
    const deviceId = String(params.deviceId || "").slice(0, 40);
    if (deviceId && logs.some(l => l.device_id === deviceId && l.user_id !== me.id && l.date === today &&
      Math.abs(minOfDay_(l.punched_at) - nowMin) <= ATT.SAME_DEVICE_WINDOW_MIN)) {
      flags.push("同裝置多人打卡");
    }

    const record = {
      id: "ATT-" + formatTaipei_(new Date(), "yyyyMMdd-HHmmss") + "-" + Math.floor(Math.random() * 9000 + 1000),
      user_id: me.id, punched_at: now, date: today, type: type,
      location_id: inRange ? nearest.loc.id : "", location_name: inRange ? nearest.loc.name : "外勤",
      distance_m: nearest ? nearest.distance : "", in_range: inRange ? "TRUE" : "FALSE",
      // 隱私：只有外勤打卡才保留座標，範圍內只留距離
      lat: inRange ? "" : (hasGps ? lat : ""), lng: inRange ? "" : (hasGps ? lng : ""),
      accuracy_m: accuracy, site_name: inRange ? "" : siteName, note: note, photo_url: photoUrl,
      device_id: deviceId, flags: flags.join("、"), created_at: now
    };
    appendRecord_(ss.getSheetByName(ATT.SHEETS.LOGS), ATT_HEADERS.LOGS, record, true);

    const label = type === "IN" ? "上班" : "下班";
    return {
      success: true,
      message: `${label}打卡成功：${now.slice(11, 16)}，${inRange ? record.location_name : "外勤（" + siteName + "）"}` + (flags.length ? `（${flags.join("、")}）` : ""),
      record: record,
      today: todaySummary_(ss, me)
    };
  });
}

// 外勤照片存到雲端硬碟「請假系統_外勤打卡照片/yyyy-MM/」
function saveAttendancePhoto_(dataUrl, me, type, now) {
  const m = String(dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return { success: false, message: "照片格式不正確，請重新拍照。" };
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > ATT.PHOTO_MAX_BYTES) return { success: false, message: "照片太大，請重新拍照。" };

  const month = now.slice(0, 7);
  const root = attendancePhotoRoot_();
  const it = root.getFoldersByName(month);
  const folder = it.hasNext() ? it.next() : root.createFolder(month);
  const ext = m[1] === "image/png" ? "png" : (m[1] === "image/webp" ? "webp" : "jpg");
  const name = `${now.slice(0, 10)}_${now.slice(11, 19).replace(/:/g, "")}_${me.id}_${type}.${ext}`;
  const file = folder.createFile(Utilities.newBlob(bytes, m[1], name));
  return { success: true, url: file.getUrl() };
}

function attendancePhotoRoot_() {
  const props = PropertiesService.getScriptProperties();
  const rootId = props.getProperty(ATT.PHOTO_FOLDER_PROP);
  if (rootId) {
    try { return DriveApp.getFolderById(rootId); } catch (e) { /* 資料夾被刪除：重新建立 */ }
  }
  const root = DriveApp.createFolder("請假系統_外勤打卡照片");
  props.setProperty(ATT.PHOTO_FOLDER_PROP, root.getId());
  return root;
}

function todaySummary_(ss, me) {
  const today = todayStr_();
  const logs = loadAttendanceLogs_(ss).filter(l => l.user_id === me.id && l.date === today);
  const ctx = attendanceContext_(ss);
  const judged = judgeDay_(me, today, logs, ctx.requests, ctx.holidays, true);
  return { date: today, logs: logs.map(stripLog_), judged: judged };
}

// ======================== 個人月出勤 ========================

/**
 * 查詢某人某月的出勤：每天的判定 + 打卡明細 + 月統計
 * params: { month: "yyyy-MM", targetUserId? }
 */
function getAttendance(params) {
  const me = params._me;
  const ss = ensureAttendanceSheets_();
  const users = loadUsers_(ss);
  const target = users.find(u => u.id === (params.targetUserId || me.id));
  if (!target) return { success: false, message: "找不到這位同仁。" };
  if (!canViewAttendanceOf_(me, target)) return { success: false, message: "您沒有權限查看這位同仁的出勤。" };

  const today = todayStr_();
  const month = /^\d{4}-\d{2}$/.test(String(params.month || "")) ? params.month : today.slice(0, 7);
  const [y, mo] = month.split("-").map(Number);
  const lastDay = new Date(y, mo, 0).getDate();

  const logs = loadAttendanceLogs_(ss).filter(l => l.user_id === target.id && String(l.date).slice(0, 7) === month);
  const ctx = attendanceContext_(ss);

  const days = [];
  const stats = newAttendanceStats_(false);
  for (let d = 1; d <= lastDay; d++) {
    const ds = month + "-" + ("0" + d).slice(-2);
    if (ds > today) break;
    const dayLogs = logs.filter(l => l.date === ds);
    const j = judgeDay_(target, ds, dayLogs, ctx.requests, ctx.holidays, ds === today);
    j.holiday = holidayNameOf_(ctx.holidays, ds);
    j.logs = dayLogs.map(stripLog_);
    days.push(j);
    addToAttendanceStats_(stats, j, isWorkday_(ds, ctx.holidays));
  }

  const canExport = canExportAttendance_(me);
  return {
    success: true,
    month: month,
    user: userSummary_(target),
    days: days.reverse(),
    stats: stats,
    // 可查看的同仁清單 (給主管 / 人資切換)
    viewable: users.filter(u => canViewAttendanceOf_(me, u) && !isUserDisabled_(u)).map(userSummary_),
    // 照片連結只給可管理出勤的人看 (人資 / 管理者)；一般同仁看到「已拍照」
    canSeePhotos: isAdminOrHR_(me),
    // 人資部 / 管理部：匯出用的同仁清單
    canExport: canExport,
    exportUsers: canExport ? users.filter(u => !isUserDisabled_(u) && !isTopAdmin_(u)).map(userSummary_) : []
  };
}

// ======================== 出勤總覽 (一次看全部同仁) ========================

// 有狀況的排前面：未到班 / 缺卡 → 遲到早退 → 還沒到 09:00 → 正常 → 請假 → 休息
function boardStatusOrder_(s) {
  if (/未到班|未打卡|缺/.test(s)) return 0;
  if (/遲到|早退/.test(s)) return 1;
  if (/尚未打卡/.test(s)) return 2;
  if (/請假/.test(s)) return 4;
  if (/休息|免打卡|到職/.test(s)) return 5;
  return 3;
}

function byDepartmentThenId_(deptOf, idOf) {
  return (a, b) => String(deptOf(a)).localeCompare(String(deptOf(b))) || String(idOf(a)).localeCompare(String(idOf(b)));
}

/**
 * 某一天所有同仁的打卡狀態。超級使用者 / 人資 / 管理者看全部；主管看直屬部屬。
 * params: { date?: "yyyy-MM-dd" (預設今天) }。不列已停用帳號與免打卡的最高主管。
 */
function getAttendanceBoard(params) {
  const me = params._me;
  const isAll = isAdminOrHR_(me);
  if (!isAll && me.role !== "Manager") return { success: false, message: "只有主管、人資或管理者可以查看出勤總覽。" };

  const today = todayStr_();
  let date = /^\d{4}-\d{2}-\d{2}$/.test(String(params.date || "")) ? params.date : today;
  if (date > today) date = today;
  const isToday = date === today;

  const ss = ensureAttendanceSheets_();
  const users = loadUsers_(ss).filter(u => u.id && !isUserDisabled_(u) && !isTopAdmin_(u) && canViewAttendanceOf_(me, u));
  const logs = loadAttendanceLogs_(ss).filter(l => String(l.date).slice(0, 10) === date);
  const ctx = attendanceContext_(ss);
  const nowMin = minOfDay_(nowStr_());
  const canSeePhotos = isAdminOrHR_(me);

  const rows = users.map(u => {
    const dayLogs = logs.filter(l => l.user_id === u.id).sort((a, b) => String(a.punched_at).localeCompare(String(b.punched_at)));
    const j = judgeDay_(u, date, dayLogs, ctx.requests, ctx.holidays, isToday);
    const hire = hireDateOf_(u);
    if (hire && date < hire) j.status = "尚未到職";
    // 今天過了 09:00 還沒打上班卡 → 標示「未到班」
    const overdue = isToday && j.status === "尚未打卡" && nowMin > ATT.ARRIVE_UNTIL;
    return {
      user_id: u.id, name: u.name, department_name: u.department_name || "",
      status: overdue ? "未到班" : j.status,
      first_in: j.first_in, last_out: j.last_out, expected_out: j.expected_out,
      late_min: j.late_min, early_min: j.early_min, stay_after_min: j.stay_after_min,
      offsite: j.offsite, flags: j.flags,
      logs: dayLogs.map(l => {
        const s = stripLog_(l);
        if (!canSeePhotos) s.photo_url = "";
        return s;
      })
    };
  });

  const byDept = byDepartmentThenId_(r => r.department_name, r => r.user_id);
  rows.sort((a, b) => boardStatusOrder_(a.status) - boardStatusOrder_(b.status) || byDept(a, b));

  const count = re => rows.filter(r => re.test(r.status)).length;
  return {
    success: true, date: date, isToday: isToday, now: isToday ? hhmm_(nowMin) : "",
    workday: isWorkday_(date, ctx.holidays),
    holiday: holidayNameOf_(ctx.holidays, date),
    scope: isAll ? "全部同仁" : "直屬部屬",
    canSeePhotos: canSeePhotos,
    rows: rows,
    summary: {
      total: rows.length,
      arrived: rows.filter(r => r.first_in).length,
      late: rows.filter(r => r.late_min > 0).length,
      notIn: count(/未到班|未打卡|尚未打卡/),
      missing: count(/缺上班卡|缺下班卡/),
      leave: count(/請假/),
      offsite: rows.filter(r => r.offsite).length,
      out: rows.filter(r => r.last_out).length
    }
  };
}

// ======================== 出勤匯出 (人資部 / 管理部) ========================

function validateExportRange_(from, to0, today) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(from) || !re.test(to0)) return "請選擇開始與結束日期。";
  if (from > to0) return "開始日期不能晚於結束日期。";
  if (from > today) return "開始日期不能晚於今天。";
  return null;
}

function dateRange_(from, dayCount) {
  const dates = [];
  for (let i = 0; i < dayCount; i++) {
    dates.push(Utilities.formatDate(new Date(Date.parse(from) + i * 86400000 + 12 * 3600000), "UTC", "yyyy-MM-dd"));
  }
  return dates;
}

function punchesText_(dayLogs) {
  return dayLogs.map(l => (l.type === "IN" ? "上 " : "下 ") + String(l.punched_at).slice(11, 16) + " " +
    (isInRangeLog_(l) ? l.location_name : "外勤：" + (l.site_name || ""))).join("；");
}

/**
 * 匯出出勤：每日明細 + 每人統計
 * params: { from: "yyyy-MM-dd", to: "yyyy-MM-dd", targetUserId: 員工編號 或 "ALL" }
 * 「全部」不含已停用帳號與免打卡的最高主管 (有打卡紀錄的已停用同仁仍會列入)
 */
function exportAttendance(params) {
  const me = params._me;
  if (!canExportAttendance_(me)) return { success: false, message: "只有人資部、管理部可以匯出出勤紀錄。" };

  const today = todayStr_();
  const from = String(params.from || ""), to0 = String(params.to || "");
  const rangeErr = validateExportRange_(from, to0, today);
  if (rangeErr) return { success: false, message: rangeErr };
  const to = to0 > today ? today : to0;
  const dayCount = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  if (dayCount > ATT.EXPORT_MAX_DAYS) return { success: false, message: "一次最多匯出 366 天，請縮小日期範圍。" };

  const ss = ensureAttendanceSheets_();
  const users = loadUsers_(ss).filter(u => u.id);
  const logs = loadAttendanceLogs_(ss).filter(l => {
    const d = String(l.date).slice(0, 10);
    return d >= from && d <= to;
  });

  const all = String(params.targetUserId || "ALL") === "ALL";
  let targets;
  if (all) {
    const hasLogs = {};
    logs.forEach(l => { hasLogs[l.user_id] = true; });
    targets = users.filter(u => !isTopAdmin_(u) && (!isUserDisabled_(u) || hasLogs[u.id]));
  } else {
    const t = users.find(u => u.id === params.targetUserId);
    if (!t) return { success: false, message: "找不到這位同仁。" };
    targets = [t];
  }
  targets.sort(byDepartmentThenId_(u => u.department_name, u => u.id));

  const ctx = attendanceContext_(ss);
  const dates = dateRange_(from, dayCount);
  const rows = [], summary = [];
  targets.forEach(u => {
    const myLogs = logs.filter(l => l.user_id === u.id);
    const hire = hireDateOf_(u);
    const st = newAttendanceStats_(true);
    dates.forEach(ds => {
      if (hire && ds < hire) return;
      const dayLogs = myLogs.filter(l => String(l.date).slice(0, 10) === ds);
      const j = judgeDay_(u, ds, dayLogs, ctx.requests, ctx.holidays, ds === today);
      const workday = isWorkday_(ds, ctx.holidays);
      addToAttendanceStats_(st, j, workday);
      // 只列工作日與有打卡的假日，休息日不佔列
      if (!workday && !dayLogs.length) return;
      rows.push({
        date: ds, user_id: u.id, name: u.name, department_name: u.department_name || "",
        holiday: holidayNameOf_(ctx.holidays, ds),
        status: j.status, first_in: j.first_in, last_out: j.last_out, expected_in: j.expected_in, expected_out: j.expected_out,
        late_min: j.late_min, early_min: j.early_min, stay_after_min: j.stay_after_min,
        offsite: j.offsite, flags: j.flags,
        punches: punchesText_(dayLogs)
      });
    });
    summary.push(Object.assign({ user_id: u.id, name: u.name, department_name: u.department_name || "" }, st));
  });

  return {
    success: true, from: from, to: to, scope: all ? "ALL" : targets[0].id,
    scopeName: all ? "全部同仁" : targets[0].name,
    rows: rows, summary: summary, exportedBy: me.name, exportedAt: nowStr_()
  };
}

// ======================== 每日自動判定 (由每日早上的通知排程呼叫) ========================

function judgeAttendanceForDate_(dateStr) {
  const ss = ensureAttendanceSheets_();
  const users = loadUsers_(ss).filter(u => u.id && !isUserDisabled_(u));
  const logs = loadAttendanceLogs_(ss).filter(l => l.date === dateStr);
  const ctx = attendanceContext_(ss);
  const dailySheet = ss.getSheetByName(ATT.SHEETS.DAILY);

  // 同一天重算：先刪掉舊的判定再寫入
  deleteRowsWhere_(dailySheet, row => String(row[0]) === dateStr);
  const rows = users.map(u => {
    const j = judgeDay_(u, dateStr, logs.filter(l => l.user_id === u.id), ctx.requests, ctx.holidays, false);
    return ATT_HEADERS.DAILY.map(h => String(j[h] === undefined ? "" : j[h]));
  });
  if (rows.length) dailySheet.getRange(dailySheet.getLastRow() + 1, 1, rows.length, ATT_HEADERS.DAILY.length).setValues(rows);
  return rows.length;
}

// 手動執行：重算昨天
function judgeYesterdayAttendance() {
  const y = formatTaipei_(new Date(Date.now() - 86400000), "yyyy-MM-dd");
  const n = judgeAttendanceForDate_(y);
  Logger.log(`已判定 ${y} 共 ${n} 人的出勤`);
  return n;
}
