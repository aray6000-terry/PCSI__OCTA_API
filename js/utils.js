/**
 * 智慧請假與補休管理系統 - 主應用程式核心控制器 (Main Application Controller)
 */

// ======================== 安全輸出工具 (XSS 防護) ========================
// 任何使用者 / 伺服器提供的資料放入 innerHTML 或 HTML 模板前都必須經過 esc()
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// 放入 inline onclick="..." 的參數：先轉為 JS 字串常值，再做 HTML 屬性跳脫 (使用時不要再外包引號)
const jsArg = v => esc(JSON.stringify(String(v ?? "")));
// 僅允許 http: / https: 協定之附件網址，其餘一律回傳 null
const safeHttpUrl = u => {
  try {
    const parsed = new URL(String(u ?? "").trim());
    return (parsed.protocol === "http:" || parsed.protocol === "https:") ? parsed.href : null;
  } catch (e) {
    return null;
  }
};
// 附件顯示：合法 http(s) 網址才產生連結，否則以跳脫後純文字呈現
const renderAttachmentHtml = (url, linkInnerHtml, linkStyle, textStyle) => {
  if (!url) return "";
  const safe = safeHttpUrl(url);
  if (safe) {
    return `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer" style="${linkStyle}">${linkInnerHtml}</a>`;
  }
  return `<span style="${textStyle}">${esc(url)}</span>`;
};

const BOOTSTRAP_CACHE_KEY = "LEAVE_SYS_BOOTSTRAP_CACHE_V2";

// ======================== 登入憑證 (token) 存取 ========================
// 同時存在 sessionStorage 與 localStorage：分頁關閉後仍保持登入 (後端 30 天滑動續期)
const AuthStore = {
  key() { return SYSTEM_CONFIG.STORAGE_KEYS.AUTH_TOKEN; },
  getToken() { return sessionStorage.getItem(this.key()) || localStorage.getItem(this.key()); },
  setToken(token) {
    sessionStorage.setItem(this.key(), token);
    localStorage.setItem(this.key(), token);
  },
  clearToken() {
    sessionStorage.removeItem(this.key());
    localStorage.removeItem(this.key());
  }
};

// ======================== 單號 ========================
// 前端預先產生的高精度防重單號：前綴-年月日-時分秒-4位亂數 (例：REQ-20261201-093015-4821)
function makeRequestId(prefix) {
  const now = new Date();
  const dateStr = LeaveEngine.formatDateOnly(now).replace(/-/g, "");
  const timeStr = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n => ("0" + n).slice(-2)).join("");
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${dateStr}-${timeStr}-${rand}`;
}

// 單號防重：清單中重複的 id 從第 2 筆起加上 -2、-3 … (保留原單號於 _originalId)
function withUniqueIds(list) {
  const seen = {};
  return (list || []).map(r => {
    if (!r.id) return r;
    if (!seen[r.id]) {
      seen[r.id] = 1;
      return r;
    }
    seen[r.id]++;
    return { ...r, id: `${r.id}-${seen[r.id]}`, _originalId: r.id };
  });
}
