/**
 * 身分驗證：登入 token、Google 帳號登入、舊版密碼 (僅建置期間)。
 * 金鑰存在「指令碼屬性」AUTH_SECRET (第一次執行自動產生；更換金鑰會讓所有人需要重新登入)。
 */

// ======================== Token ========================

function scriptProps_() {
  return PropertiesService.getScriptProperties();
}

function getAuthSecret_() {
  const props = scriptProps_();
  let secret = props.getProperty("AUTH_SECRET");
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
    props.setProperty("AUTH_SECRET", secret);
  }
  return secret;
}

// 每位使用者的 token 版本號：改密碼 / 停權 / 改角色時 +1，舊 token 立即失效
function getTokenVersion_(userId) {
  return scriptProps_().getProperty("TV_" + userId) || "0";
}
function bumpTokenVersion_(userId) {
  const v = parseInt(getTokenVersion_(userId), 10) + 1;
  scriptProps_().setProperty("TV_" + userId, String(v));
}

function signPayload_(payload) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, getAuthSecret_()));
}

function createAuthToken(userId, role) {
  const expireAt = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const payload = `${userId}:${expireAt}:${getTokenVersion_(userId)}`;
  return `${Utilities.base64EncodeWebSafe(payload)}.${signPayload_(payload)}`;
}

function verifyAuthToken(token) {
  if (!token || typeof token !== "string" || token.indexOf(".") === -1) return null;
  try {
    const [b64Payload, sig] = token.split(".");
    const payload = Utilities.newBlob(Utilities.base64DecodeWebSafe(b64Payload)).getDataAsString();
    if (!safeEquals_(sig, signPayload_(payload))) return null;
    const [userId, expireAt, tv] = payload.split(":");
    if (!userId || Date.now() > parseInt(expireAt, 10)) return null;
    if (tv !== getTokenVersion_(userId)) return null;
    return { userId, expireAt: parseInt(expireAt, 10) };
  } catch (e) {
    return null;
  }
}

// token 已簽發超過 1 天 → 需要換發 (滑動續期)
function shouldRenewToken_(tokenPayload) {
  return tokenPayload.expireAt - Date.now() < SESSION_DAYS * 24 * 60 * 60 * 1000 - SESSION_RENEW_AFTER_MS;
}

function safeEquals_(a, b) {
  a = String(a || ""); b = String(b || "");
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function loginSuccess_(user, message, extra) {
  return Object.assign({ success: true, message: message, token: createAuthToken(user.id, user.role) }, extra);
}

// ======================== Google 帳號登入 ========================

function getGoogleClientId_() {
  return scriptProps_().getProperty("GOOGLE_CLIENT_ID") || DEFAULT_GOOGLE_CLIENT_ID;
}

// 本系統只用 Google (Gmail) 帳號登入、不記錄密碼。
// 唯一例外：還沒設定 GOOGLE_CLIENT_ID 的建置期間，暫時允許舊密碼登入，避免所有人被鎖在外面。
function isPasswordLoginEnabled_() {
  return !getGoogleClientId_();
}

/** 向 Google tokeninfo 端點驗證 ID Token；回傳 { email } 或 { error } */
function verifyGoogleIdToken_(idToken, clientId) {
  let info;
  try {
    const res = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return { error: "Google 登入驗證失敗，請重新登入。" };
    info = JSON.parse(res.getContentText());
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
    return { error: "無法連線 Google 驗證服務，請稍後再試。" };
  }
  const issOk = info.iss === "accounts.google.com" || info.iss === "https://accounts.google.com";
  const notExpired = parseInt(info.exp, 10) * 1000 > Date.now();
  const verified = info.email_verified === true || info.email_verified === "true";
  if (info.aud !== clientId || !issOk || !notExpired || !verified || !info.email) {
    return { error: "Google 登入驗證失敗，請重新登入。" };
  }
  return { email: String(info.email).trim().toLowerCase() };
}

/**
 * 驗證 Google ID Token，再比對 users 表中已開通的 Email。未開通、停用者一律拒絕。
 */
function googleLogin(idToken) {
  const clientId = getGoogleClientId_();
  if (!clientId) return { success: false, message: "系統尚未設定 Google 登入，請聯絡管理員。" };
  if (!idToken || typeof idToken !== "string" || idToken.length > 4096) {
    return { success: false, message: "登入憑證無效，請重新登入。" };
  }
  const verified = verifyGoogleIdToken_(idToken, clientId);
  if (verified.error) return { success: false, message: verified.error };
  const email = verified.email;

  const ss = getSpreadsheet();
  ensureUserColumns_(ss);
  const users = loadUsers_(ss);
  let user = users.find(u => String(u.email || "").trim().toLowerCase() === email) || bindSuperAdminEmail_(ss, users, email);

  if (!user) {
    return { success: false, notProvisioned: true, message: `此 Google 帳號（${email}）尚未開通，請聯絡管理員。` };
  }
  if (isUserDisabled_(user)) {
    return { success: false, message: "此帳號已停用，請聯絡管理員。" };
  }

  setUserField_(ss, user.id, "last_login_at", nowStr_());
  purgePasswords_(ss);
  return loginSuccess_(user, "登入成功", { user: publicUser_(user) });
}

// 超級使用者第一次用 Google 登入：自動綁定到最高管理者 (老闆) 的帳號
function bindSuperAdminEmail_(ss, users, email) {
  if (superAdminEmails_().indexOf(email) === -1) return null;
  const tops = users.filter(u => isTopAdmin_(u));
  if (tops.length !== 1) return null;
  setUserField_(ss, tops[0].id, "email", email);
  logApproval(ss, "ACCOUNT-" + tops[0].id, "ACCOUNT", tops[0].id, "System", "UPDATED", "超級使用者綁定 Google 帳號 " + email);
  return Object.assign({}, tops[0], { email: email });
}

// Google 登入啟用後，清除 users 表所有舊密碼 (只做一次)
function purgePasswords_(ss) {
  const props = scriptProps_();
  if (props.getProperty("PASSWORDS_PURGED") === "true") return 0;
  const sheet = ss.getSheetByName(CONFIG.SHEETS.USERS);
  const data = sheet.getDataRange().getValues();
  const idx = data[0].indexOf("password_hash");
  let n = 0;
  if (idx !== -1 && data.length > 1) {
    const blank = [];
    for (let i = 1; i < data.length; i++) { if (String(data[i][idx]) !== "") n++; blank.push([""]); }
    sheet.getRange(2, idx + 1, data.length - 1, 1).setValues(blank);
  }
  props.setProperty("PASSWORDS_PURGED", "true");
  logApproval(ss, "ACCOUNT-ALL", "ACCOUNT", "SYSTEM", "System", "UPDATED", `已改用 Google 帳號登入，清除 ${n} 筆舊密碼`);
  return n;
}

// ======================== 舊版密碼 (僅建置期間) ========================

// 密碼雜湊：格式 sha256$<salt>$<hex>，迭代 10000 次
function hashPassword_(plain, salt) {
  salt = salt || Utilities.getUuid().replace(/-/g, "");
  let bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ":" + String(plain), Utilities.Charset.UTF_8);
  for (let i = 0; i < 10000; i++) {
    bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes.concat(Utilities.newBlob(salt).getBytes()));
  }
  const hex = bytes.map(b => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");
  return `sha256$${salt}$${hex}`;
}

function isHashedPassword_(stored) {
  return String(stored || "").trim().indexOf("sha256$") === 0;
}

function verifyPassword_(plain, stored) {
  stored = String(stored == null ? "" : stored).trim();
  if (!stored) return false;
  if (isHashedPassword_(stored)) {
    const salt = stored.split("$")[1];
    return safeEquals_(hashPassword_(plain, salt), stored);
  }
  // 舊版明文密碼：仍可比對，登入成功後會自動升級為雜湊
  return safeEquals_(String(plain).trim(), stored);
}

function validateNewPassword_(pw) {
  pw = String(pw || "");
  if (pw.length < 8) return "新密碼長度至少需 8 碼。";
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return "新密碼需同時包含英文字母與數字。";
  if (/^(12345678|password|qwerty)/i.test(pw)) return "新密碼過於簡單，請更換。";
  return null;
}

function loginFailKey_(email) {
  return "LF_" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email)).slice(0, 40);
}

function loginUser(email, password) {
  const ss = getSpreadsheet();
  const inputEmail = String(email || "").trim().toLowerCase();
  const inputPass = String(password !== undefined ? password : "");
  if (!inputEmail || !inputPass) {
    return { success: false, message: "請輸入電子信箱與密碼。" };
  }

  // 失敗次數鎖定
  const cache = CacheService.getScriptCache();
  const failKey = loginFailKey_(inputEmail);
  const fails = parseInt(cache.get(failKey) || "0", 10);
  if (fails >= LOGIN_MAX_FAILS) {
    return { success: false, message: "登入失敗次數過多，帳號已暫時鎖定 15 分鐘，請稍後再試。" };
  }

  const users = openTable_(ss, CONFIG.SHEETS.USERS);
  const i = users.findIndex(r => String(users.get(r, "email") || "").trim().toLowerCase() === inputEmail);
  if (i !== -1 && users.col("status") !== -1 && String(users.get(i, "status")).trim().toLowerCase() === "disabled") {
    return { success: false, message: "此帳號已停用，請聯絡管理員。" };
  }
  const stored = i === -1 ? "" : users.get(i, "password_hash");
  if (i === -1 || !verifyPassword_(inputPass, stored)) {
    cache.put(failKey, String(fails + 1), LOGIN_LOCK_SECONDS);
    return { success: false, message: "帳號或密碼錯誤，請重新確認輸入。" };
  }
  cache.remove(failKey);

  // 舊版明文密碼：登入成功後自動升級為雜湊儲存
  if (!isHashedPassword_(stored)) users.set(i, "password_hash", hashPassword_(inputPass));

  const user = sheetToObjects(users.sheet)[i - 1];
  // 仍在使用預設密碼者，提示前端要求改密碼
  const mustChangePassword = (inputPass === "123456");
  return loginSuccess_(user, mustChangePassword ? "登入成功，您仍在使用預設密碼，請立即修改密碼。" : "登入成功", {
    mustChangePassword: mustChangePassword,
    user: {
      id: user.id, name: user.name, email: user.email,
      department_id: user.department_id, department_name: user.department_name,
      manager_id: user.manager_id, role: user.role, created_at: user.created_at
    }
  });
}

function changePassword(params) {
  const userId = params.userId; // 由 token 決定，無法替他人改密碼
  const { oldPassword, newPassword } = params;
  if (!userId || !oldPassword || !newPassword) {
    return { success: false, message: "請完整填寫原密碼與新密碼！" };
  }
  const pwErr = validateNewPassword_(newPassword);
  if (pwErr) return { success: false, message: pwErr };

  const users = openTable_(getSpreadsheet(), CONFIG.SHEETS.USERS);
  if (!users) return { success: false, message: "使用者資料表不存在" };
  if (users.col("id") === -1 || users.col("password_hash") === -1) {
    return { success: false, message: "使用者表結構欄位遺失" };
  }
  const i = users.findById(userId);
  if (i === -1) return { success: false, message: "找不到使用者資料。" };
  if (!verifyPassword_(oldPassword, users.get(i, "password_hash"))) {
    return { success: false, message: "目前密碼輸入錯誤，請重新確認！" };
  }
  users.set(i, "password_hash", hashPassword_(newPassword));
  bumpTokenVersion_(userId); // 其他裝置上的舊登入立即失效
  return { success: true, reLogin: true, message: "密碼修改成功！請使用新密碼重新登入。" };
}
