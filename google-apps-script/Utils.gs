/**
 * 純工具函式：日期時間格式、時間換算、ID 產生、HTML 跳脫。不碰試算表。
 */

// ======================== 日期時間 (一律以台北時間為準) ========================

function formatTaipei_(date, pattern) {
  return Utilities.formatDate(date, TZ, pattern);
}
function nowStr_() { return formatTaipei_(new Date(), "yyyy-MM-dd HH:mm:ss"); }
function todayStr_() { return formatTaipei_(new Date(), "yyyy-MM-dd"); }
function currentYear_() { return parseInt(formatTaipei_(new Date(), "yyyy"), 10); }

// 解析 YYYY-MM-DD / YYYY/MM/DD / Date 為本地日期 (避免 UTC 解析造成差一天)
function parseLocalDate_(v) {
  if (v instanceof Date) return new Date(v.getFullYear(), v.getMonth(), v.getDate());
  const m = String(v || "").match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (!m) return null;
  return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
}

// 加月份並夾在月底 (例：8/31 + 6 個月 = 2/28 或 2/29)
function addMonthsClamp_(d, months) {
  const y = d.getFullYear(), m = d.getMonth() + months;
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(d.getDate(), last));
}

function formatDateOnly(d) {
  if (!d) return "";
  if (typeof d === "string") return d.substring(0, 10);
  const year = d.getFullYear();
  const month = ("0" + (d.getMonth() + 1)).slice(-2);
  const day = ("0" + d.getDate()).slice(-2);
  return `${year}-${month}-${day}`;
}

// 試算表中的日期 (字串 "yyyy/MM/dd..." 或 "yyyy-MM-dd...") → "yyyy-MM-dd"
function dateKey_(v) {
  return String(v || "").slice(0, 10).replace(/\//g, "-");
}

// 試算表中的日期時間 (Date 或字串) → "yyyy-MM-dd"
function datePartOf_(v) {
  return v instanceof Date ? formatTaipei_(v, "yyyy-MM-dd") : String(v).split(" ")[0].replace(/\//g, "-");
}

// "yyyy-MM-dd HH:mm(:ss)" 或 "HH:mm" → 當天第幾分鐘 (不經過 Date 解析，避免時區誤差)；無法解析時回傳 null
function minOfDay_(s) {
  const m = String(s || "").match(/(\d{1,2}):(\d{2})/);
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}
function hhmm_(min) {
  if (min === null || min === undefined || min === "") return "";
  const h = Math.floor(min / 60), m = min % 60;
  return ("0" + h).slice(-2) + ":" + ("0" + m).slice(-2);
}

// 試算表的 TRUE / "true" / "TRUE" 都視為真
function isTrue_(v) {
  return v === true || String(v).toUpperCase() === "TRUE";
}

function sameId_(a, b) {
  return String(a).trim() === String(b).trim();
}

// ======================== 單號 ========================

/**
 * 產生不重複的單號：前綴 + 台北時間 yyyyMMdd-HHmmss + 4 位亂數 (碰撞時再加 -n)
 * preferredId 符合 pattern 且未被使用時直接採用 (前端可預先產生單號，重送時不會重複建立)
 */
function generateRequestId_(prefix, existingIds, preferredId, pattern) {
  if (pattern.test(String(preferredId || "")) && !existingIds[preferredId]) return preferredId;
  const datePrefix = prefix + "-" + formatTaipei_(new Date(), "yyyyMMdd-HHmmss");
  let id, counter = 0;
  do {
    const rand = Math.floor(1000 + Math.random() * 9000);
    id = `${datePrefix}-${rand}${counter > 0 ? "-" + counter : ""}`;
    counter++;
  } while (existingIds[id]);
  return id;
}

// ======================== HTML ========================

function escapeHtml_(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
