/**
 * 出勤規則與每日判定 (純計算：輸入打卡紀錄、請假單、假日，輸出判定結果；不讀寫試算表)
 *
 * 規則 (2026-11-19 決定)：
 *  - 彈性上班 08:30～09:00 到班；應下班 = 到班 + 9.5 小時 (含午休 12:00～13:30)，即 18:00～18:30
 *  - 08:30 前到班以 08:30 計；09:00 後到班算遲到 (不另給寬限)
 *  - 在登錄地點範圍外打卡 = 外勤打卡：必須選 / 填工地並拍現場照片
 *  - 最高主管 (老闆) 免打卡
 *  - 原始打卡紀錄只新增、不修改 (勞基法第 30 條：逐日記載至分鐘、保存 5 年)
 */

const ATT = {
  SHEETS: { LOGS: "attendance_logs", DAILY: "attendance_daily", LOCATIONS: "work_locations" },
  COMPANY_ADDRESS: "桃園市中壢區民權路二段147號",
  COMPANY_LOCATION_NAME: "百成系統整合（民權路二段147號）",
  DEFAULT_RADIUS_M: 200,
  ARRIVE_FROM: 8 * 60 + 30,     // 08:30
  ARRIVE_UNTIL: 9 * 60,         // 09:00
  DAY_END: 18 * 60,             // 18:00
  DAY_SPAN_MIN: 9 * 60 + 30,    // 9.5 小時 (含午休)
  HALF_DAY_MIN: 210,            // 上午做滿 3.5 小時
  LUNCH_START: 12 * 60,
  LUNCH_END: 13 * 60 + 30,
  STAY_AFTER_ALERT_MIN: 30,     // 超過應下班 30 分鐘才標示
  OFFSITE_MISMATCH_M: 1000,     // 外勤打卡離所選工地超過 1 公里 → 地點不符
  SAME_DEVICE_WINDOW_MIN: 10,   // 同一裝置 10 分鐘內替不同人打卡 → 標示
  DUPLICATE_WINDOW_SEC: 60,     // 1 分鐘內重複按同一種卡 → 視為同一筆
  PHOTO_FOLDER_PROP: "ATT_PHOTO_FOLDER_ID",
  PHOTO_MAX_BYTES: 3 * 1024 * 1024,
  EXPORT_MAX_DAYS: 366
};

const ATT_HEADERS = {
  LOGS: ["id", "user_id", "punched_at", "date", "type", "location_id", "location_name", "distance_m", "in_range",
         "lat", "lng", "accuracy_m", "site_name", "note", "photo_url", "device_id", "flags", "created_at"],
  DAILY: ["date", "user_id", "status", "first_in", "last_out", "expected_in", "expected_out",
          "late_min", "early_min", "stay_after_min", "offsite", "leave_ids", "flags", "judged_at"],
  LOCATIONS: ["id", "name", "type", "address", "lat", "lng", "radius_m", "start_date", "end_date", "created_by", "created_at"]
};

function isInRangeLog_(l) {
  return String(l.in_range).toUpperCase() === "TRUE";
}

function uniqueJoin_(list) {
  return Array.from(new Set(list)).join("、");
}

// 當天被請假涵蓋的時段 (分鐘)，只看已核准 (含銷假審核中) 與審核中
function leaveCoverage_(requests, userId, dateStr) {
  const out = { approved: [], pending: [], ids: [] };
  requests.forEach(r => {
    if (r.user_id !== userId) return;
    const st = String(r.status || "");
    if (ACTIVE_LEAVE_STATUSES.indexOf(st) === -1) return;
    const s = String(r.start_time || "").replace(/\//g, "-"), e = String(r.end_time || "").replace(/\//g, "-");
    const sd = s.slice(0, 10), ed = e.slice(0, 10);
    if (!sd || dateStr < sd || dateStr > ed) return;
    const from = dateStr === sd ? minOfDay_(s) : 0;
    const to = dateStr === ed ? minOfDay_(e) : 24 * 60;
    (st === STATUS.PENDING ? out.pending : out.approved).push([from, to]);
    out.ids.push(r.id);
  });
  return out;
}

/**
 * 判定某人某天的出勤。回傳 attendance_daily 的一列 (物件)。
 * isToday：當天尚未結束時，不判缺下班卡 / 早退。
 */
function judgeDay_(user, dateStr, dayLogs, requests, holidays, isToday) {
  const row = { date: dateStr, user_id: user.id, status: "", first_in: "", last_out: "", expected_in: "", expected_out: "",
    late_min: 0, early_min: 0, stay_after_min: 0, offsite: "", leave_ids: "", flags: "", judged_at: nowStr_() };

  const minutesOf = type => dayLogs.filter(l => l.type === type).map(l => minOfDay_(l.punched_at)).sort((a, b) => a - b);
  const ins = minutesOf("IN"), outs = minutesOf("OUT");
  const firstIn = ins.length ? ins[0] : null;
  const lastOut = outs.length ? outs[outs.length - 1] : null;
  row.first_in = hhmm_(firstIn);
  row.last_out = hhmm_(lastOut);
  row.offsite = uniqueJoin_(dayLogs.filter(l => !isInRangeLog_(l)).map(l => l.site_name).filter(Boolean));
  row.flags = uniqueJoin_(dayLogs.map(l => l.flags).filter(Boolean).join("、").split("、").filter(Boolean));

  if (isTopAdmin_(user)) { row.status = "免打卡"; return row; }
  if (!isWorkday_(dateStr, holidays)) {
    row.status = dayLogs.length ? "假日出勤" : "休息日";
    return row;
  }

  const cov = leaveCoverage_(requests, user.id, dateStr);
  row.leave_ids = cov.ids.join(",");
  if (cov.pending.length) { row.status = "請假審核中"; return row; }

  const shift = expectedShift_(cov.approved, firstIn);
  if (shift.onLeave) { row.status = "請假"; return row; }
  row.expected_in = shift.expectedInText;
  row.expected_out = hhmm_(shift.expectedOut);

  if (firstIn === null && lastOut === null) {
    row.status = isToday ? "尚未打卡" : "未打卡";
    return row;
  }
  const issues = [];
  if (firstIn === null) issues.push("缺上班卡");
  if (shift.late > 0) { row.late_min = shift.late; issues.push("遲到"); }
  if (lastOut === null) {
    if (!isToday) issues.push("缺下班卡");
  } else if (lastOut < shift.expectedOut) {
    if (!isToday) { row.early_min = shift.expectedOut - lastOut; issues.push("早退"); }
  } else {
    row.stay_after_min = lastOut - shift.expectedOut;
    if (row.stay_after_min >= ATT.STAY_AFTER_ALERT_MIN) issues.push("晚下班");
  }

  row.status = issues.length ? issues.join("、") : (isToday && lastOut === null ? "上班中" : "正常");
  if (cov.approved.length && row.status === "正常") row.status = "正常（部分請假）";
  return row;
}

/**
 * 依已核准的請假時段與實際到班時間，算出應上 / 應下班時間與遲到分鐘。
 * 從早上開始的假 (例如上午假、08:30～10:00) 與一直請到下班的假 (例如下午假、16:00～18:00) 會調整上下班時間。
 */
function expectedShift_(approved, firstIn) {
  const startLeaves = approved.filter(([f, t]) => f <= ATT.ARRIVE_FROM && t > ATT.ARRIVE_FROM);
  const endLeaves = approved.filter(([f, t]) => t >= ATT.DAY_END && f < ATT.DAY_END);
  const coversStart = startLeaves.length > 0;
  const coversEnd = endLeaves.length > 0;
  let leaveEnd = coversStart ? Math.max.apply(null, startLeaves.map(([, t]) => t)) : null;
  const leaveStart = coversEnd ? Math.min.apply(null, endLeaves.map(([f]) => f)) : null;
  if (coversStart && leaveEnd >= ATT.LUNCH_START && leaveEnd < ATT.LUNCH_END) leaveEnd = ATT.LUNCH_END;
  if (coversStart && coversEnd && leaveEnd >= leaveStart) return { onLeave: true };
  if (coversStart && leaveEnd >= ATT.DAY_END) return { onLeave: true };

  // 應上班時間
  let expectedIn, effArrival, late = 0;
  if (coversStart) {
    // 早上請假：請假結束就要到 (不適用彈性)
    expectedIn = leaveEnd;
    effArrival = expectedIn;
    if (firstIn !== null && firstIn > expectedIn) late = firstIn - expectedIn;
  } else {
    expectedIn = ATT.ARRIVE_UNTIL;
    if (firstIn === null) effArrival = ATT.ARRIVE_UNTIL;
    else if (firstIn <= ATT.ARRIVE_FROM) effArrival = ATT.ARRIVE_FROM;
    else if (firstIn <= ATT.ARRIVE_UNTIL) effArrival = firstIn;
    else { effArrival = ATT.ARRIVE_UNTIL; late = firstIn - ATT.ARRIVE_UNTIL; }
  }

  // 應下班時間
  let expectedOut;
  if (coversEnd) {
    // 下午假 (13:30 起)：上午做滿 3.5 小時 (12:00～12:30，依到班時間)；其他時間開始的假：請假開始就可下班
    expectedOut = (leaveStart <= ATT.LUNCH_END && !coversStart)
      ? Math.min(effArrival + ATT.HALF_DAY_MIN, ATT.ARRIVE_UNTIL + ATT.HALF_DAY_MIN)
      : Math.min(leaveStart, ATT.LUNCH_START <= leaveStart && leaveStart < ATT.LUNCH_END ? ATT.LUNCH_START : leaveStart);
  } else if (coversStart) {
    expectedOut = ATT.DAY_END;
  } else {
    expectedOut = Math.min(effArrival + ATT.DAY_SPAN_MIN, ATT.ARRIVE_UNTIL + ATT.DAY_SPAN_MIN);
  }
  return {
    onLeave: false, late: late, expectedOut: expectedOut,
    expectedInText: coversStart ? hhmm_(expectedIn) : "08:30~09:00"
  };
}

// ======================== 統計 ========================

function newAttendanceStats_(withStayAfterMin) {
  const st = { workdays: 0, attended: 0, late: 0, lateMin: 0, early: 0, earlyMin: 0, missing: 0, absent: 0, offsite: 0, leave: 0, stayAfter: 0 };
  if (withStayAfterMin) st.stayAfterMin = 0;
  return st;
}

function addToAttendanceStats_(st, judged, workday) {
  const s = judged.status;
  if (workday && s !== "免打卡") st.workdays++;
  if (judged.first_in || judged.last_out) st.attended++;
  if (judged.late_min > 0) { st.late++; st.lateMin += judged.late_min; }
  if (judged.early_min > 0) { st.early++; st.earlyMin += judged.early_min; }
  if (/缺上班卡|缺下班卡/.test(s)) st.missing++;
  if (s === "未打卡") st.absent++;
  if (judged.offsite) st.offsite++;
  if (/請假/.test(s)) st.leave++;
  if (/晚下班/.test(s)) {
    st.stayAfter++;
    if ("stayAfterMin" in st) st.stayAfterMin += judged.stay_after_min;
  }
}

// 打卡紀錄給前端看的欄位
function stripLog_(l) {
  return {
    id: l.id, punched_at: l.punched_at, date: l.date, type: l.type, location_name: l.location_name,
    distance_m: l.distance_m, in_range: isInRangeLog_(l), site_name: l.site_name,
    note: l.note, has_photo: !!l.photo_url, photo_url: l.photo_url, flags: l.flags
  };
}

function holidayNameOf_(holidays, dateStr) {
  return holidays[dateStr] && !holidays[dateStr].isWorkday ? holidays[dateStr].name : "";
}
