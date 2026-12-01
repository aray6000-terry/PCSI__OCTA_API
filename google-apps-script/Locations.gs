/**
 * 打卡地點 (公司 / 工地)：工作表建立、地址定位、距離計算、查詢與維護
 */

// ======================== 工作表 ========================

/**
 * 第一次有人打卡時自動建立 attendance_logs、attendance_daily、work_locations (全部以文字儲存)，
 * 並以公司地址自動建立「公司」打卡地點。
 */
function ensureAttendanceSheets_(ss) {
  ss = ss || getSpreadsheet();
  Object.keys(ATT.SHEETS).forEach(key => {
    const name = ATT.SHEETS[key];
    if (ss.getSheetByName(name)) return;
    const sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, ATT_HEADERS[key].length).setValues([ATT_HEADERS[key]]).setFontWeight("bold");
    sh.setFrozenRows(1);
    // 一律存成文字，避免試算表把日期時間自動轉成其他格式
    sh.getRange(1, 1, sh.getMaxRows(), ATT_HEADERS[key].length).setNumberFormat("@");
  });
  const locSheet = ss.getSheetByName(ATT.SHEETS.LOCATIONS);
  if (locSheet.getLastRow() <= 1) seedCompanyLocation_(locSheet);
  return ss;
}

function seedCompanyLocation_(locSheet) {
  let geo = null;
  try {
    geo = geocodeAddress_(ATT.COMPANY_ADDRESS);
  } catch (e) {
    console.error("公司地址定位失敗：" + e);
  }
  appendRecord_(locSheet, ATT_HEADERS.LOCATIONS, {
    id: "LOC-COMPANY", name: ATT.COMPANY_LOCATION_NAME, type: "公司", address: ATT.COMPANY_ADDRESS,
    lat: geo ? geo.lat : "", lng: geo ? geo.lng : "", radius_m: ATT.DEFAULT_RADIUS_M,
    start_date: "", end_date: "", created_by: "SYSTEM", created_at: nowStr_()
  });
}

function geocodeAddress_(address) {
  const res = Maps.newGeocoder().setRegion("tw").setLanguage("zh-TW").geocode(address);
  if (res && res.status === "OK" && res.results && res.results.length) {
    const loc = res.results[0].geometry.location;
    return { lat: Math.round(loc.lat * 1e6) / 1e6, lng: Math.round(loc.lng * 1e6) / 1e6, formatted: res.results[0].formatted_address };
  }
  return null;
}

function distanceM_(lat1, lng1, lat2, lng2) {
  const R = 6371000, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

function distanceToLocation_(lat, lng, loc) {
  return distanceM_(lat, lng, parseFloat(loc.lat), parseFloat(loc.lng));
}

function isLocationActive_(loc, dateStr) {
  const s = String(loc.start_date || "").slice(0, 10), e = String(loc.end_date || "").slice(0, 10);
  return (!s || s <= dateStr) && (!e || e >= dateStr) && loc.lat !== "" && loc.lng !== "";
}

function loadLocations_(ss) {
  return readObjects_(ss, ATT.SHEETS.LOCATIONS);
}

/** 最近的有效地點 { loc, distance }；沒有定位或沒有地點時回傳 null */
function nearestLocation_(locations, lat, lng) {
  let nearest = null;
  locations.forEach(l => {
    const d = distanceToLocation_(lat, lng, l);
    if (!nearest || d < nearest.distance) nearest = { loc: l, distance: d };
  });
  return nearest;
}

// ======================== API ========================

function listLocations(params) {
  const ss = ensureAttendanceSheets_();
  const today = todayStr_();
  // 最近 30 天外勤打卡用過的工地名稱 (給外勤打卡下拉選單)
  const since = formatTaipei_(new Date(Date.now() - 30 * 86400000), "yyyy-MM-dd");
  const recentSites = Array.from(new Set(
    readObjects_(ss, ATT.SHEETS.LOGS).filter(l => l.site_name && l.date >= since).map(l => l.site_name)
  )).slice(-30);
  return {
    success: true,
    locations: loadLocations_(ss).map(l => ({ id: l.id, name: l.name, type: l.type, address: l.address, lat: l.lat, lng: l.lng,
      radius_m: l.radius_m, start_date: l.start_date, end_date: l.end_date, active: isLocationActive_(l, today) })),
    recentSites: recentSites,
    canManage: canManageLocations_(params._me)
  };
}

/** 驗證並整理地點欄位；沒給座標時以地址自動定位。回傳 { error } 或 { values } */
function parseLocationInput_(params) {
  const name = String(params.name || "").trim().slice(0, 60);
  if (!name) return { error: "請輸入地點名稱。" };
  const type = params.type === "公司" ? "公司" : "工地";
  let lat = parseFloat(params.lat), lng = parseFloat(params.lng);
  const address = String(params.address || "").trim().slice(0, 120);
  if (!(isFinite(lat) && isFinite(lng))) {
    if (!address) return { error: "請輸入地址，或在現場按「使用目前位置」。" };
    const geo = geocodeAddress_(address);
    if (!geo) return { error: "找不到這個地址的位置，請確認地址，或在現場按「使用目前位置」。" };
    lat = geo.lat; lng = geo.lng;
  }
  const radius = Math.min(1000, Math.max(50, parseInt(params.radius_m, 10) || ATT.DEFAULT_RADIUS_M));
  const dateOk = v => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!dateOk(params.start_date) || !dateOk(params.end_date)) return { error: "日期格式不正確。" };
  if (params.start_date && params.end_date && params.end_date < params.start_date) return { error: "結束日期不能早於開始日期。" };
  return {
    values: { name, type, address, lat: String(lat), lng: String(lng), radius_m: String(radius),
      start_date: params.start_date || "", end_date: params.end_date || "" }
  };
}

/**
 * 新增 / 修改打卡地點。params: { id?, name, type, address?, lat?, lng?, radius_m, start_date, end_date }
 */
function saveLocation(params) {
  const me = params._me;
  if (!canManageLocations_(me)) return { success: false, message: "只有主管、人資或管理者可以設定打卡地點。" };
  const input = parseLocationInput_(params);
  if (input.error) return { success: false, message: input.error };
  const values = input.values;

  const ss = ensureAttendanceSheets_();
  if (params.id) {
    const table = openTable_(ss, ATT.SHEETS.LOCATIONS);
    const i = table.findIndex(r => table.values[r][0] === params.id);
    if (i === -1) return { success: false, message: "找不到這個打卡地點。" };
    table.update(i, values);
    return { success: true, message: `已更新打卡地點「${values.name}」。` };
  }
  const id = "LOC-" + formatTaipei_(new Date(), "yyyyMMddHHmmss");
  appendRecord_(ss.getSheetByName(ATT.SHEETS.LOCATIONS), ATT_HEADERS.LOCATIONS,
    Object.assign({ id, created_by: me.id, created_at: nowStr_() }, values));
  return { success: true, message: `已新增打卡地點「${values.name}」，半徑 ${values.radius_m} 公尺。` };
}
