/**
 * 主應用程式 — 登入 / 登出：Google 帳號登入、展示模式帳密登入、修改密碼
 */

Object.assign(App, {
  /**
   * 檢查登入狀態並於背景完成資料庫同步
   */
  async checkAuth() {
    const isLoggedIn = localStorage.getItem(SYSTEM_CONFIG.STORAGE_KEYS.SESSION_LOGGED_IN) === "true";
    const loginOverlay = document.getElementById("loginScreen");

    if (isLoggedIn) {
      if (loginOverlay) loginOverlay.classList.add("hidden");

      // SWR 極速秒開：若本機已有快取，0.0 秒直接渲染進主畫面，完全不需等待全螢幕轉圈！
      const cached = sessionStorage.getItem(BOOTSTRAP_CACHE_KEY);
      if (cached) {
        try {
          const cachedData = JSON.parse(cached);
          if (cachedData && cachedData.currentUser) {
            this.applyBootstrapData(cachedData);
            this.renderHeader();
            this.navigate(this.state.currentView || "dashboard");
            this.hideLoading();

            // 背景無感靜默向雲端 Google Sheet 取得最新資料
            this.loadData(null, true).then(() => {
              this.renderHeader();
              this.renderCurrentView();
            }).catch(e => console.warn("背景同步暫態延遲:", e));
            return;
          }
        } catch (e) {
          console.warn("解析本機快取失敗，改採標準雲端載入:", e);
        }
      }

      // 初次登入或無快取時，顯示載入遮罩
      this.showLoading("系統身分驗證中...", "正在載入個人差勤額度與差勤紀錄資料庫...");
      try {
        await this.loadData();
        this.renderHeader();
        this.navigate(this.state.currentView || "dashboard");
      } catch (err) {
        console.error("載入資料失敗:", err);
        this.showToast("資料讀取異常，請重新整理或重新登入。", "error");
      } finally {
        setTimeout(() => {
          this.hideLoading();
        }, 150);
      }
    } else {
      this.hideLoading();
      if (loginOverlay) loginOverlay.classList.remove("hidden");
      this.initGoogleLogin();
    }
  },

  /**
   * 執行登入程序
   */
  async handleLogin(e) {
    if (e && e.preventDefault) e.preventDefault();
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;
    const errorBanner = document.getElementById("loginErrorBanner");
    const submitBtn = document.getElementById("btnLoginSubmit");

    if (errorBanner) errorBanner.style.display = "none";
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 驗證登入中...`;
    }

    try {
      const res = await ApiService.login(email, password);

      if (res.success && res.user) {
        await this.completeLogin(res);
      } else {
        if (errorBanner) {
          errorBanner.style.display = "flex";
          document.getElementById("loginErrorMsg").textContent = res.message || "電子信箱或密碼錯誤，請重新確認。";
        }
        this.showToast(res.message || "登入失敗", "error");
      }
    } catch (err) {
      if (errorBanner) {
        errorBanner.style.display = "flex";
        document.getElementById("loginErrorMsg").textContent = "連線異常：" + err.message;
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<i class="fa-solid fa-right-to-bracket"></i> 登入系統`;
      }
    }
  },

  /**
   * 登入成功後的共同流程 (Google 登入與密碼登入共用)
   */
  async completeLogin(res) {
        localStorage.setItem(SYSTEM_CONFIG.STORAGE_KEYS.SESSION_LOGGED_IN, "true");
        localStorage.setItem(SYSTEM_CONFIG.STORAGE_KEYS.ACTIVE_USER_ID, res.user.id);
        if (res.token) {
          AuthStore.setToken(res.token);
        }

        const loginOverlay = document.getElementById("loginScreen");
        if (loginOverlay) loginOverlay.classList.add("hidden");

        this.showLoading(`歡迎回來，${res.user.name}`, "正在同步個人最新差勤額度與紀錄...");
        await this.loadData(res.user.id);
        this.renderHeader();
        this.navigate(this.isMobileDevice() ? "punch" : "dashboard"); // 手機登入後直接到打卡頁
        this.hideLoading();
        this.showToast(`歡迎回來，${res.user.name} (${res.user.department_name} ${res.user.role})！`, "success");
  },

  // ======================== Google 帳號登入 ========================
  isMobileDevice() {
    const ua = navigator.userAgent || "";
    return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  },

  isInAppBrowser() {
    return /\bLine\/|FBAN|FBAV|Instagram|MicroMessenger|KAKAOTALK/i.test(navigator.userAgent || "");
  },

  showLoginError(msg) {
    const banner = document.getElementById("loginErrorBanner");
    const text = document.getElementById("loginErrorMsg");
    if (text) text.textContent = msg || "";
    if (banner) banner.style.display = msg ? "flex" : "none";
  },

  async getLoginConfig() {
    if (this._loginCfg) return this._loginCfg;
    let res = null;
    if (ApiService.isUsingRemoteGas()) {
      try { res = await ApiService.callApi("ping"); } catch (e) { res = null; }
    }
    this._loginCfg = {
      clientId: SYSTEM_CONFIG.GOOGLE_CLIENT_ID || (res && res.googleClientId) || "",
      passwordLogin: !res || res.passwordLoginEnabled !== false
    };
    return this._loginCfg;
  },

  async initGoogleLogin() {
    const area = document.getElementById("googleLoginArea");
    if (!area) return;
    const cfg = await this.getLoginConfig();
    const pw = document.getElementById("passwordLoginSection");
    if (pw) pw.hidden = !cfg.passwordLogin;
    // Google 登入還不能用時 (未設定 / 展示模式)：直接顯示帳號密碼表單，不留空白
    const card = document.querySelector("#loginScreen .login-card");
    const googleReady = ApiService.isUsingRemoteGas() && !!cfg.clientId;
    if (card) card.classList.toggle("no-google", !googleReady);
    const sub = document.querySelector("#loginScreen .login-header p");
    if (sub) sub.textContent = googleReady ? "請使用公司開通的 Gmail 帳號登入" : "Google 登入設定中，暫用帳號密碼登入";
    if (!googleReady && pw) { pw.hidden = false; pw.open = true; }

    if (this.isInAppBrowser()) {
      this.showLoginError("您正在 App 內建的瀏覽器中（例如 LINE），Google 可能不允許在這裡登入。請按右上角「⋯」選「用瀏覽器開啟」（Safari 或 Chrome）。");
    }
    if (!ApiService.isUsingRemoteGas()) {
      area.innerHTML = `<p class="login-hint">目前為本機展示模式，請使用下方帳號密碼登入。</p>`;
      if (pw) { pw.hidden = false; pw.open = true; }
      return;
    }
    if (!cfg.clientId) {
      area.innerHTML = `<p class="login-hint">系統尚未設定 Google 登入，請聯絡管理員。</p>`;
      if (pw && cfg.passwordLogin) pw.open = true;
      return;
    }
    if (this.isMobileDevice()) {
      area.innerHTML = `<button type="button" class="btn btn-google" id="btnGoogleRedirect"><i class="fa-brands fa-google"></i> 使用 Google 帳號登入</button>`;
      document.getElementById("btnGoogleRedirect").onclick = () => this.startGoogleRedirect();
      return;
    }
    area.innerHTML = `<div id="gsiBtn"></div><p class="login-hint"><a href="#" id="lnkGoogleRedirect">按了沒反應？改用整頁登入</a></p>`;
    document.getElementById("lnkGoogleRedirect").onclick = (e) => { e.preventDefault(); this.startGoogleRedirect(); };
    const wait = (n) => {
      if (window.google && google.accounts && google.accounts.id) {
        google.accounts.id.initialize({
          client_id: cfg.clientId,
          callback: (r) => { if (r && r.credential) this.completeGoogleLogin(r.credential); },
          auto_select: false, cancel_on_tap_outside: false, itp_support: true, use_fedcm_for_prompt: true
        });
        google.accounts.id.renderButton(document.getElementById("gsiBtn"), {
          type: "standard", theme: "outline", size: "large", text: "signin_with", shape: "pill", locale: "zh-TW", width: 260
        });
        return;
      }
      if (n > 100) {
        const b = document.getElementById("gsiBtn");
        if (b) b.innerHTML = `<p class="login-hint">無法載入 Google 登入元件，請確認網路或關閉擋廣告外掛後重新整理。</p>`;
        return;
      }
      setTimeout(() => wait(n + 1), 100);
    };
    wait(0);
  },

  randomToken() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, b => ("0" + b.toString(16)).slice(-2)).join("");
  },

  decodeJwtPayload(t) {
    try {
      let s = String(t).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      while (s.length % 4) s += "=";
      return JSON.parse(decodeURIComponent(escape(atob(s))));
    } catch (e) { return null; }
  },

  // 手機：整頁導到 Google 登入，回來時網址 # 後帶 id_token
  startGoogleRedirect() {
    const cfg = this._loginCfg;
    if (!cfg || !cfg.clientId) return;
    const st = { state: this.randomToken(), nonce: this.randomToken() };
    try {
      sessionStorage.setItem("LEAVE_SYS_GOOGLE_AUTH", JSON.stringify(st));
    } catch (e) {
      this.showLoginError("瀏覽器封鎖了暫存空間，請關閉無痕模式後再試。");
      return;
    }
    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: location.origin + location.pathname.replace(/index\.html$/, ""), // 統一為資料夾網址，Google 只需登記一個
      response_type: "id_token",
      scope: "openid email profile",
      nonce: st.nonce,
      state: st.state,
      prompt: "select_account"
    });
    location.href = "https://accounts.google.com/o/oauth2/v2/auth?" + params.toString();
  },

  async handleGoogleRedirectReturn() {
    const h = location.hash.replace(/^#/, "");
    const q = {};
    h.split("&").forEach(kv => {
      const i = kv.indexOf("=");
      if (i > 0) q[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, " "));
    });
    let st = null;
    try {
      st = JSON.parse(sessionStorage.getItem("LEAVE_SYS_GOOGLE_AUTH") || "null");
      sessionStorage.removeItem("LEAVE_SYS_GOOGLE_AUTH");
    } catch (e) { st = null; }
    history.replaceState(null, "", location.pathname + location.search);

    if (q.error) {
      this.showLoginError(q.error === "access_denied" ? "已取消登入。" : `登入失敗（${q.error}），請再試一次。`);
      this.initGoogleLogin();
      return;
    }
    const p = this.decodeJwtPayload(q.id_token || "");
    if (!st || !p || q.state !== st.state || p.nonce !== st.nonce) {
      this.showLoginError("登入驗證失敗，請重新登入。");
      this.initGoogleLogin();
      return;
    }
    await this.completeGoogleLogin(q.id_token);
  },

  async completeGoogleLogin(idToken) {
    const area = document.getElementById("googleLoginArea");
    if (area) area.innerHTML = `<p class="google-login-loading"><i class="fa-solid fa-spinner fa-spin"></i> 登入中...</p>`;
    this.showLoginError("");
    let res;
    try {
      res = await ApiService.callApi("googleLogin", { idToken });
    } catch (e) {
      res = { success: false, message: "無法連線，請檢查網路後再試一次。" };
    }
    if (res && res.success && res.user) {
      await this.completeLogin(res);
    } else {
      this.showLoginError(res ? res.message : "登入失敗，請再試一次。");
      this.initGoogleLogin();
    }
  },

  /**
   * 快速體驗身分切換登入 (Demo Quick Login)
   */
  async quickLogin(email, password) {
    document.getElementById("loginEmail").value = email;
    document.getElementById("loginPassword").value = password;
    await this.handleLogin();
  },

  /**
   * 快速填入登入帳號密碼
   */
  quickFillLogin(email, password) {
    const emailInput = document.getElementById("loginEmail");
    const passInput = document.getElementById("loginPassword");
    if (emailInput) emailInput.value = email;
    if (passInput) passInput.value = password;
    this.showToast(`已填入帳號 ${email}，點擊「登入系統」即可登入！`, "info");
  },

  /**
   * 切換密碼明文/隱藏
   */
  togglePasswordVisibility(inputId, btnElem) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isPassword = (input.type === "password");
    input.type = isPassword ? "text" : "password";

    const icon = btnElem.querySelector("i");
    if (icon) {
      icon.className = isPassword ? "fa-solid fa-eye" : "fa-solid fa-eye-slash";
    }
  },

  /**
   * 登出系統
   */
  handleLogout() {
    localStorage.removeItem(SYSTEM_CONFIG.STORAGE_KEYS.SESSION_LOGGED_IN);
    localStorage.removeItem(SYSTEM_CONFIG.STORAGE_KEYS.ACTIVE_USER_ID);
    AuthStore.clearToken();
    localStorage.removeItem(BOOTSTRAP_CACHE_KEY); // 清除舊版遺留之 localStorage 快取
    sessionStorage.removeItem(BOOTSTRAP_CACHE_KEY);
    this.state.currentUser = null;

    // 清除 Header 與畫面上的個人資訊
    const userAvatar = document.getElementById("userAvatar");
    const userName = document.getElementById("userName");
    const userRoleTag = document.getElementById("userRoleTag");
    const heroUserName = document.getElementById("heroUserName");
    if (userAvatar) userAvatar.textContent = "--";
    if (userName) userName.textContent = "請登入";
    if (userRoleTag) userRoleTag.textContent = "--";
    if (heroUserName) heroUserName.textContent = "--";

    const loginOverlay = document.getElementById("loginScreen");
    if (loginOverlay) {
      loginOverlay.classList.remove("hidden");
    }
    const errorBanner = document.getElementById("loginErrorBanner");
    if (errorBanner) errorBanner.style.display = "none";
    try { if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect(); } catch (e) {}
    this.initGoogleLogin();
    this.showToast("您已安全登出系統。", "info");
  },

  openChangePasswordModal() {
    const modal = document.getElementById("changePasswordModal");
    if (!modal) return;
    document.getElementById("oldPasswordInput").value = "";
    document.getElementById("newPasswordInput").value = "";
    document.getElementById("confirmPasswordInput").value = "";
    const errEl = document.getElementById("passwordMismatchError");
    if (errEl) errEl.style.display = "none";
    modal.classList.add("active");
  },

  async handleChangePasswordSubmit(event) {
    if (event && event.preventDefault) event.preventDefault();
    if (this.state.isSubmitting) return;

    const user = this.state.currentUser;
    if (!user) {
      this.showToast("請先登入系統！", "error");
      return;
    }

    const oldPassword = document.getElementById("oldPasswordInput").value.trim();
    const newPassword = document.getElementById("newPasswordInput").value.trim();
    const confirmPassword = document.getElementById("confirmPasswordInput").value.trim();
    const errEl = document.getElementById("passwordMismatchError");
    const btn = document.getElementById("btnSubmitChangePassword");

    if (newPassword !== confirmPassword) {
      if (errEl) errEl.style.display = "block";
      return;
    }
    if (errEl) errEl.style.display = "none";

    if (oldPassword === newPassword) {
      this.showToast("新密碼不可與目前密碼相同！", "warning");
      return;
    }

    this.state.isSubmitting = true;
    if (btn) {
      btn.disabled = true;
      btn.classList.add("btn-loading");
      btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 儲存中...`;
    }

    this.showToast("正在更新個人密碼...", "info");
    try {
      const res = await ApiService.callApi("changePassword", {
        userId: user.id,
        oldPassword,
        newPassword
      });

      if (res.success) {
        this.showToast(res.message || "密碼修改成功！", "success");
        this.closeModal("changePasswordModal");
        if (res.reLogin) setTimeout(() => this.handleLogout(), 1200);
      } else {
        this.showToast(res.message || "密碼修改失敗", "error");
      }
    } catch (err) {
      console.error("修改密碼例外:", err);
      this.showToast("密碼修改失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("btn-loading");
        btn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> 儲存新密碼`;
      }
    }
  },
});
