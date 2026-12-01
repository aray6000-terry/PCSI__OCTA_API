/**
 * 統一 API 服務層 (API Service Layer)
 * 支援無縫切換【Google Apps Script 線上後端】與【本機高效模擬引擎】
 */
const ApiService = {
  // 連線狀態追蹤
  _connectionStatus: "unknown", // "online" | "offline" | "error" | "connecting"
  _lastSyncTime: null,
  _lastError: null,
  _remoteApiVersion: null,

  getConnectionStatus() {
    return {
      status: this._connectionStatus,
      lastSyncTime: this._lastSyncTime,
      lastError: this._lastError,
      isRemote: this.isUsingRemoteGas(),
      url: this.getGasUrl(),
      apiVersion: this._remoteApiVersion,
      isCustomOverride: false // 自訂後端網址覆寫已停用 (一律使用 DEFAULT_GAS_URL)
    };
  },

  setConnectionStatus(status, err = null) {
    this._connectionStatus = status;
    if (status === "online") {
      this._lastSyncTime = new Date();
      this._lastError = null;
    } else if (status === "error") {
      this._lastError = err;
    }
    if (typeof App !== "undefined" && typeof App.updateConnectionIndicator === "function") {
      App.updateConnectionIndicator();
    }
    this.renderVersionFooter();
  },

  // 頁面最下方版本號：前端取自 config.js，後端取自 API 回傳的 apiVersion
  renderVersionFooter() {
    if (typeof document === "undefined") return;
    const fe = document.getElementById("footerFrontendVersion");
    const be = document.getElementById("footerBackendVersion");
    if (fe) fe.textContent = SYSTEM_CONFIG.APP_VERSION || "--";
    if (be) {
      if (!this.isUsingRemoteGas()) be.textContent = "本機展示模式";
      else if (this._remoteApiVersion && this._remoteApiVersion !== "legacy") be.textContent = this._remoteApiVersion;
      else if (this._connectionStatus === "error") be.textContent = "連線失敗";
      else be.textContent = "連線中...";
    }
  },

  getGasUrl() {
    // 【安全性】一律使用程式碼中配置之官方 DEFAULT_GAS_URL。
    // localStorage 內的自訂網址覆寫 (CUSTOM_GAS_OVERRIDE / GAS_URL) 可被任何人或 XSS 竄改，
    // 進而把登入帳密與 token 導向第三方伺服器，因此除非與官方網址完全相同，否則一律忽略並清除。
    const defaultUrl = SYSTEM_CONFIG.DEFAULT_GAS_URL || "";
    try {
      const stored = localStorage.getItem(SYSTEM_CONFIG.STORAGE_KEYS.GAS_URL);
      if (stored !== null && stored.trim() !== defaultUrl) {
        localStorage.removeItem(SYSTEM_CONFIG.STORAGE_KEYS.GAS_URL);
        localStorage.removeItem(SYSTEM_CONFIG.STORAGE_KEYS.CUSTOM_GAS_OVERRIDE);
      }
    } catch (e) {}
    return defaultUrl;
  },

  setGasUrl(url) {
    // 嚴格權限防護：非最高管理者 (Admin) 角色一律直接攔截，防止 HR 誤改資料庫路徑
    if (typeof App !== "undefined" && App.state && App.state.currentUser) {
      if (!LeaveEngine.isSystemAdmin(App.state.currentUser)) {
        console.error("【安全性拒絕】只有最高管理者 (Admin) 才能修改資料庫路徑！HR 無此權限。");
        return false;
      }
    }
    const trimmed = (url || "").trim();
    // 【安全性】不再允許自前端改寫後端網址；變更後端請修改 js/config.js 之 DEFAULT_GAS_URL 並重新部署
    if (trimmed && trimmed !== SYSTEM_CONFIG.DEFAULT_GAS_URL) {
      console.error("【安全性拒絕】前端不允許自訂後端網址，請於 js/config.js 修改 DEFAULT_GAS_URL。");
      this.resetToDefaultGasUrl();
      return false;
    }
    this.resetToDefaultGasUrl();
    return true;
  },

  isUsingRemoteGas() {
    const flag = localStorage.getItem(SYSTEM_CONFIG.STORAGE_KEYS.USE_REMOTE_GAS);
    const url = this.getGasUrl();
    if (flag === null) return !!url; // 預設如果有 GAS URL 則自動啟用
    return flag === "true" && !!url;
  },

  setUseRemoteGas(useRemote) {
    // 嚴格權限防護：非最高管理者 (Admin) 角色禁止切換資料庫模式
    if (typeof App !== "undefined" && App.state && App.state.currentUser) {
      if (!LeaveEngine.isSystemAdmin(App.state.currentUser)) {
        console.error("【安全性拒絕】只有最高管理者 (Admin) 才能切換資料庫模式！HR 無此權限。");
        return false;
      }
    }
    localStorage.setItem(SYSTEM_CONFIG.STORAGE_KEYS.USE_REMOTE_GAS, useRemote ? "true" : "false");
    this.setConnectionStatus(useRemote ? "connecting" : "offline");
    return true;
  },

  /**
   * 一鍵還原官方預設 Google Sheet 資料庫連線路徑 (清除所有自訂覆寫與舊網址快取)
   */
  resetToDefaultGasUrl() {
    localStorage.removeItem(SYSTEM_CONFIG.STORAGE_KEYS.CUSTOM_GAS_OVERRIDE);
    localStorage.removeItem(SYSTEM_CONFIG.STORAGE_KEYS.GAS_URL);
    localStorage.setItem(SYSTEM_CONFIG.STORAGE_KEYS.USE_REMOTE_GAS, "true");
    this.setConnectionStatus("connecting");
    return SYSTEM_CONFIG.DEFAULT_GAS_URL;
  },

  /**
   * 測試 GAS 伺服端連線
   */
  async testGasConnection(url) {
    const targetUrl = url || this.getGasUrl();
    if (!targetUrl) {
      return { success: false, message: "請先輸入 Google Apps Script 佈署網址 (Web App URL)。" };
    }

    try {
      this.setConnectionStatus("connecting");
      const response = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "ping" })
      });
      const data = await response.json();
      if (data && data.success) {
        this.setConnectionStatus("online");
      } else {
        this.setConnectionStatus("error", data ? data.message : "連線回應不正確");
      }
      return data;
    } catch (err) {
      this.setConnectionStatus("error", err.message);
      return {
        success: false,
        message: "連線至 Google Apps Script 失敗：" + err.message + " (請確認網址是否為 /exec 結尾，且存取權限設為所有人)。"
      };
    }
  },

  /**
   * 通用請求分派器 (防靜默降級機制)
   */
  async callApi(action, params = {}, retryCount = 1) {
    // 嚴格定義資料異動操作：禁止靜默降級至本機 LocalStorage
    const MUTATION_ACTIONS = [
      "applyLeave", "cancelLeave", "approveLeave", "rejectLeave",
      "applyOvertime", "approveOvertime", "rejectOvertime",
      "adminUpdateBalance", "adminUpdateUser", "adminCreateUser", "adminDeleteUser", "batchReview",
      "changePassword", "syncStatutoryAnnualLeaves", "syncHolidays", "punch", "saveLocation"
    ];
    const isMutation = MUTATION_ACTIONS.indexOf(action) !== -1;
    // 登入與異動操作在遠端模式下絕不可降級至本機 Mock (Mock 帳密為展示用，降級會造成假登入/假寫入)
    const noMockFallback = isMutation || action === "login" || action === "googleLogin" || action === "setSystemSetting" || action === "exportAttendance";

    // 若啟用線上 Google Apps Script
    if (this.isUsingRemoteGas()) {
      try {
        const gasUrl = this.getGasUrl();
        if (!gasUrl) {
          throw new Error("尚未配置 Google Apps Script 連線網址");
        }
        // 每個請求都附上登入 token，後端以 token 判定身分
        const authToken = AuthStore.getToken();
        const payload = Object.assign({ action: action }, params, authToken ? { token: authToken } : {});
        const response = await fetch(gasUrl, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload)
        });

        const textData = await response.text();
        let result = null;
        try {
          result = JSON.parse(textData);
        } catch (jsonErr) {
          if (textData.indexOf("<!DOCTYPE") !== -1 || textData.indexOf("<html") !== -1) {
            throw new Error("Google Apps Script 回傳網頁 (請確認 Web App 存取權限是否設為『所有人 Anyone』)");
          }
          throw new Error("無法解析伺服器回應 (" + jsonErr.message + ")");
        }

        // 只有 ping / 初始資料會帶版本號；其他回應沿用上次得知的版本，不要誤判為舊版後端
        if (result && result.apiVersion) {
          this._remoteApiVersion = result.apiVersion;
        } else if (!this._remoteApiVersion) {
          this._remoteApiVersion = "legacy";
        }

        this.setConnectionStatus("online");

        // token 失效：強制登出，不降級到本機資料
        // 後端自動續期：換上新的登入憑證 (登入有效 30 天，天天使用就不會過期)
        if (result && result.renewedToken) {
          try {
            AuthStore.setToken(result.renewedToken);
          } catch (e) {}
          delete result.renewedToken;
        }

        if (result && result.authError) {
          if (typeof App !== "undefined" && App.handleLogout) App.handleLogout();
          return result;
        }

        // 若遠端 GAS 回報不支援此 action：登入與異動操作直接回傳錯誤，僅唯讀查詢可降級至本機模組
        if (result && !result.success && typeof result.message === "string" && result.message.indexOf("Action not supported") !== -1) {
          if (noMockFallback) {
            console.error(`遠端 GAS 未支援 ${action}，此操作不允許降級至本機模組`);
            return {
              success: false,
              message: `雲端後端尚未支援此功能 (${action})，請聯絡系統管理員更新 Google Apps Script 部署版本。`
            };
          }
          console.warn(`遠端 GAS 未支援 ${action}，自動切換至本機相容模組處理`);
          return this.callMockApi(action, params);
        }
        return result;
      } catch (err) {
        console.error(`線上 GAS API [${action}] 呼叫失敗：`, err);

        // 自動重試一次 (針對 Google Apps Script 冷啟動與暫態延遲)
        if (retryCount > 0) {
          console.warn(`[${action}] 首次連線失敗，正在自動重試連線...`);
          await new Promise(r => setTimeout(r, 1200));
          return this.callApi(action, params, retryCount - 1);
        }

        this.setConnectionStatus("error", err.message);

        // 【關鍵防呆】：登入
        if (action === "login") {
          return {
            success: false,
            message: `【雲端連線失敗】無法連線至登入伺服器 (${err.message || "網路異常或 GAS 無回應"})，請檢查網路連線後再試。`
          };
        }
        // 【關鍵防呆】：異動操作絕不允許靜默降級到 LocalStorage！
        if (isMutation) {
          return {
            success: false,
            message: `【雲端同步失敗】無法寫入 Google Sheet 資料庫 (${err.message || "網路異常或 GAS 無回應"})。為維持全體資料一致性，此單據未建立，請檢查網路連線或稍後再試！`
          };
        }

        // 若為查詢操作 (如 getBootstrapData)，平滑降級展示快取並標註精準錯誤原因
        console.warn(`[${action}] 查詢暫時降級使用本機快取展示... 原因:`, err.message);
        const fallbackRes = await this.callMockApi(action, params);
        if (fallbackRes && fallbackRes.success) {
          fallbackRes.isOfflineFallback = true;
          fallbackRes.offlineReason = err.message || "網路異常或伺服器無回應";
        }
        return fallbackRes;
      }
    }

    // 預設/備援：使用本機 Mock 引擎
    this.setConnectionStatus("offline");
    return this.callMockApi(action, params);
  },

  /**
   * 本機 Mock API (實作見 mock-api.js)
   */
  async callMockApi(action, params) {
    return MockApi.handle(action, params);
  },

  // API 快捷方法包裝
  async getBootstrapData(userId, token) {
    const authToken = token || AuthStore.getToken();
    return this.callApi("getBootstrapData", { userId, token: authToken });
  },

  async login(email, password) {
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanPass = String(password || "").trim();

    return this.callApi("login", { email, password });
  },

  async calculateHours(startTime, endTime) {
    return this.callApi("calculateHours", { startTime, endTime });
  },

  async applyLeave(payload) {
    return this.callApi("applyLeave", payload);
  },

  async cancelLeave(payload) {
    return this.callApi("cancelLeave", payload);
  },

  async reviewLeave(payload, isApprove) {
    return this.callApi(isApprove ? "approveLeave" : "rejectLeave", payload);
  },

  async applyOvertime(payload) {
    return this.callApi("applyOvertime", payload);
  },

  async reviewOvertime(payload, isApprove) {
    return this.callApi(isApprove ? "approveOvertime" : "rejectOvertime", payload);
  },

  async adminUpdateBalance(payload) {
    return this.callApi("adminUpdateBalance", payload);
  },

  async adminUpdateUser(payload) {
    return this.callApi("adminUpdateUser", payload);
  },

  resetMockData() {
    MockDataEngine.reset();
  }
};
