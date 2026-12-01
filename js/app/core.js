/**
 * 主應用程式 — 核心：全域狀態、載入畫面、初始化、事件、頁面切換、頁首、提示訊息、對話框
 * 其他功能模組以 Object.assign(App, ...) 擴充，模組檔請在本檔之後載入。
 */

/**
 * 各頁面的標題與渲染函式 (navigate 依此切換)
 */
const APP_VIEWS = {
  "dashboard": { title: "差勤儀表板", sub: "每日工時 08:30 - 18:00 (午休 12:00 - 13:30 扣 1.5h)", render: "renderDashboard" },
  "apply-leave": { title: "線上請假申請單", sub: "自動計算工時、避開假日與午休、防呆檢核與額度鎖定", render: "renderLeaveForm" },
  "overtime": { title: "加班申報與補休存摺", sub: "申報加班工時，核准後自動轉換補休額度入帳", render: "renderOvertimeView" },
  "history": { title: "個人差勤歷史紀錄", sub: "依假別、時間區間自訂多條件查詢，並支援一鍵匯出 CSV / Excel 報表", render: "renderHistory" },
  "approvals": { title: "審核簽核中心", sub: "支援主管與人資進行請假、銷假與加班換補休之審核", render: "renderApprovalsView" },
  "calendar": { title: "團隊差勤行事曆", sub: "檢視部門差勤分佈與 2026 國定假日排程", render: "renderCalendar" },
  "hr-management": { title: "人事差勤與特休額度管理", sub: "全員到職日維護、勞基法歷年制特休額度核算與法定特休同步", render: "renderHrManagement" },
  "punch": { title: "線上打卡", sub: "彈性上班 08:30～09:00，應下班 = 到班 + 9.5 小時", render: "renderPunchView" },
  "my-attendance": { title: "我的出勤", sub: "每日上下班時間、遲到早退與外勤紀錄", render: "renderMyAttendanceView" },
  "attendance-board": { title: "今日出勤總覽", sub: "一次查看所有同仁當天的打卡狀態", render: "renderAttendanceBoardView" },
  "work-locations": { title: "打卡地點", sub: "公司與工地的打卡範圍；完工後自動停用", render: "renderWorkLocationsView" },
  "accounts": { title: "帳號權限管理", sub: "以 Google 帳號 Email 開通、停用同仁的登入權限與角色", render: "renderAccountsView" },
  "system-settings": { title: "系統後端與資料庫串接設定", sub: "管理 Google Apps Script Web App 雲端連線與資料庫路徑", render: "renderSystemSettings" }
};

const App = {
  state: {
    currentUser: null,
    users: [],
    leaveTypes: [],
    balances: [],
    requests: [],
    overtimes: [],
    logs: [],
    holidays: [],
    config: {},
    currentView: "dashboard",
    approvalTab: "leaves",
    calendarYear: 2026,
    calendarMonth: 8, // 0-indexed, 8 代表 9月
    activeActionItem: null, // 當前正在審核或撤銷的單據
    isSubmitting: false // 防止連點全域狀態鎖
  },

  /**
   * 顯示全域讀取載入畫面 (轉圈圈)
   */
  showLoading(mainText = "系統資料讀取中...", subText = "正在同步差勤資料庫，請稍候") {
    const loadingScreen = document.getElementById("globalLoadingScreen");
    if (!loadingScreen) return;
    const mainEl = document.getElementById("loadingMainText");
    const subEl = document.getElementById("loadingSubText");
    if (mainEl) mainEl.textContent = mainText;
    if (subEl) subEl.textContent = subText;
    loadingScreen.classList.remove("hidden");
  },

  /**
   * 隱藏全域讀取載入畫面
   */
  hideLoading() {
    const loadingScreen = document.getElementById("globalLoadingScreen");
    if (loadingScreen) {
      loadingScreen.classList.add("hidden");
    }
  },

  /**
   * 初始化系統
   */
  async init() {
    this.setupEventListeners();
    // 自動檢測並清理各裝置 LocalStorage 殘留的過期舊 GAS 網址 (確保全裝置連線一致)
    const storedUrl = localStorage.getItem(SYSTEM_CONFIG.STORAGE_KEYS.GAS_URL);
    const isOverride = localStorage.getItem(SYSTEM_CONFIG.STORAGE_KEYS.CUSTOM_GAS_OVERRIDE) === "true";
    if (storedUrl && !isOverride && storedUrl !== SYSTEM_CONFIG.DEFAULT_GAS_URL) {
      console.log("偵測到本機殘留舊版資料庫網址，自動校正回全域官方 DEFAULT_GAS_URL！");
      localStorage.removeItem(SYSTEM_CONFIG.STORAGE_KEYS.GAS_URL);
    }
    ApiService.renderVersionFooter();
    // 手機整頁 Google 登入回來 (網址 # 後帶有 id_token)
    if (/(^#|&)(id_token|error)=/.test(location.hash)) {
      this.hideLoading();
      const overlay = document.getElementById("loginScreen");
      if (overlay) overlay.classList.remove("hidden");
      await this.getLoginConfig();
      await this.handleGoogleRedirectReturn();
      return;
    }
    await this.checkAuth();
    // 確保未登入時也能顯示後端版本
    if (!ApiService._remoteApiVersion && ApiService.isUsingRemoteGas()) {
      ApiService.callApi("ping").catch(() => {});
    }
  },

  /**
   * 套用啟動資料狀態 (供 SWR 快取即時套用)
   */
  applyBootstrapData(data) {
    if (!data) return;
    if (data.currentUser) this.state.currentUser = data.currentUser;
    if (data.users) this.state.users = data.users;
    if (data.leaveTypes) this.state.leaveTypes = data.leaveTypes;
    if (data.requests) this.state.requests = data.requests;
    if (data.overtimes) this.state.overtimes = data.overtimes;
    if (data.balances) this.state.balances = data.balances;
    if (data.logs) this.state.logs = data.logs;
    if (data.holidays) this.state.holidays = data.holidays;
    if (data.config) this.state.config = data.config;
    if (data.currentUser && data.currentUser.id) {
      localStorage.setItem(SYSTEM_CONFIG.STORAGE_KEYS.ACTIVE_USER_ID, data.currentUser.id);
    }
  },

  /**
   * 載入資料 (從 API 或 Local Mock，支援 SWR 背景無感同步)
   */
  async loadData(userId = null, isSilent = false) {
    const activeId = userId || localStorage.getItem(SYSTEM_CONFIG.STORAGE_KEYS.ACTIVE_USER_ID) || "EMP001";
    const token = AuthStore.getToken();
    const res = await ApiService.getBootstrapData(activeId, token);
    
    if (res && res.isOfflineFallback && !isSilent) {
      const reasonText = res.offlineReason ? ` (${res.offlineReason})` : "";
      this.showToast(`⚠️ 雲端資料庫連線失敗${reasonText}，目前顯示本機暫存！`, "warning");
    }
    
    if (res.success && res.data) {
      this.state.currentUser = res.data.currentUser;
      this.state.users = res.data.users;
      this.state.leaveTypes = res.data.leaveTypes;
      // 單號防重保護：若歷史資料存有碰撞重複單號，動態加上後綴標示區分 (如 REQ-20260904-939-2)
      this.state.requests = withUniqueIds(res.data.requests);
      this.state.overtimes = withUniqueIds(res.data.overtimes);
      // 假別額度載入與中英文/類型正規化相容 (leave_balances)
      this.state.balances = (res.data.balances || []).map(b => {
        return {
          ...b,
          id: b.id || b["額度編號"] || b["編號"] || "",
          user_id: String(b.user_id || b["員工編號"] || b["工號"] || b["申請人"] || "").trim(),
          leave_type_id: String(b.leave_type_id || b["假別代碼"] || b["假別"] || b["假別名稱"] || "").trim(),
          year: parseInt(b.year || b["年度"] || b["年份"] || 0, 10),
          total_hours: parseFloat(b.total_hours || b["總額度"] || b["總時數"] || b["額度"] || 0) || 0,
          used_hours: parseFloat(b.used_hours || b["已休時數"] || b["已用時數"] || b["已使用"] || b["已休"] || 0) || 0,
          pending_hours: parseFloat(b.pending_hours || b["審核中時數"] || b["鎖定時數"] || b["審核鎖定"] || b["待審"] || 0) || 0
        };
      });
      this.state.logs = res.data.logs;
      this.state.holidays = res.data.holidays;
      this.state.config = res.data.config;
      
      localStorage.setItem(SYSTEM_CONFIG.STORAGE_KEYS.ACTIVE_USER_ID, this.state.currentUser.id);

      // 儲存至本機 SWR 快取，下次開起直接 0.0 秒呈現
      try {
        sessionStorage.setItem(BOOTSTRAP_CACHE_KEY, JSON.stringify({
          currentUser: this.state.currentUser,
          users: this.state.users,
          leaveTypes: this.state.leaveTypes,
          requests: this.state.requests,
          overtimes: this.state.overtimes,
          balances: this.state.balances,
          logs: this.state.logs,
          holidays: this.state.holidays,
          config: this.state.config
        }));
      } catch (e) {}
    }
  },

  /**
   * 事件監聽綁定
   */
  setupEventListeners() {
    // 側邊欄與底部導航點擊切換
    document.querySelectorAll(".nav-item, .mobile-nav-item").forEach(item => {
      item.addEventListener("click", () => {
        const view = item.getAttribute("data-view");
        if (view) this.navigate(view);
      });
    });

    // 行動端選單展開
    const menuBtn = document.getElementById("mobileMenuBtn");
    const sidebar = document.getElementById("appSidebar");
    if (menuBtn && sidebar) {
      menuBtn.addEventListener("click", () => {
        sidebar.classList.toggle("open");
      });
    }

    // 全域防止按鈕連點 (Capture 階段精準防呆 Debounce 650ms)
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("button, .btn, input[type='submit'], .preset-chip, .tab-btn");
      if (!btn) return;

      // 若目前系統處於資料送出中，直接阻擋任何操作
      if (this.state && this.state.isSubmitting) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return false;
      }

      const now = Date.now();
      const lastClick = btn.dataset.lastClick ? parseInt(btn.dataset.lastClick, 10) : 0;
      if (now - lastClick < 650) {
        e.preventDefault();
        e.stopImmediatePropagation();
        console.warn("【防連點機制】偵測到短時間內重複點擊，已自動安全攔截！");
        return false;
      }
      btn.dataset.lastClick = String(now);
    }, true);
  },

  /**
   * 視圖切換
   */
  /**
   * 視圖切換 (嚴格角色職責分離：Admin 專屬後端設定、HR 專屬人事差勤)
   */
  navigate(viewName) {
    const user = this.state.currentUser;
    const isSysAdmin = LeaveEngine.isSystemAdmin(user);

    // 兼顧舊版 'settings' 請求轉發
    if (viewName === "settings") {
      viewName = isSysAdmin ? "system-settings" : "hr-management";
    }

    // 頁面權限：不符合就提示並回到儀表板
    for (const [view, allowed, deniedMsg] of this.viewGuards(user)) {
      if (viewName === view && !allowed) {
        this.showToast(deniedMsg, "error");
        viewName = "dashboard";
      }
    }
    if (viewName !== "punch") this.stopPunchClock();

    this.state.currentView = viewName;

    // 隱藏所有視圖，顯示目標視圖
    document.querySelectorAll(".view-section").forEach(sec => sec.classList.remove("active"));
    const targetView = document.getElementById(`view-${viewName}`);
    if (targetView) targetView.classList.add("active");

    // 更新導航選單高亮
    document.querySelectorAll(".nav-item, .mobile-nav-item").forEach(item => {
      item.classList.toggle("active", item.getAttribute("data-view") === viewName);
    });

    // 關閉行動端側欄
    const sidebar = document.getElementById("appSidebar");
    if (sidebar) sidebar.classList.remove("open");

    // 更新 Header 標題並渲染該頁
    const view = APP_VIEWS[viewName];
    if (view) {
      document.getElementById("pageTitle").textContent = view.title;
      document.getElementById("pageSubtitle").textContent = view.sub;
      this[view.render]();
    }

    this.updatePendingBadges();
  },

  /**
   * 頁面權限表 (依序檢查)：[頁面, 是否允許, 不允許時的提示]
   * 嚴格角色職責分離：Admin 專屬後端設定、HR 專屬人事差勤
   */
  viewGuards(user) {
    return [
      ["system-settings", LeaveEngine.isSystemAdmin(user), "權限不足：資料庫後端串接設定僅限最高管理者 (Admin) 配置！"],
      ["attendance-board", this.canManageLocations(user), "權限不足：出勤總覽僅限主管、人資與管理者查看。"],
      ["work-locations", this.canManageLocations(user), "權限不足：打卡地點僅限主管、人資與管理者設定。"],
      ["accounts", this.canManageAccounts(user), "權限不足：帳號權限僅限超級使用者與管理者。"],
      ["hr-management", LeaveEngine.isUserAdmin(user), "權限不足：人事差勤維護專區僅限人事 (HR) 與管理者存取！"]
    ];
  },

  /**
   * 快速切換測試身分
   */
  async switchUser(userId) {
    await this.loadData(userId);
    this.renderHeader();
    this.navigate(this.state.currentView);
    this.showToast(`已切換為：${this.state.currentUser.name} (${this.state.currentUser.role})`, "info");
  },

  /**
   * 渲染頂部 Header 使用者狀態
   */
  renderHeader() {
    const user = this.state.currentUser;
    if (!user) return;

    document.getElementById("userName").textContent = user.name;
    document.getElementById("heroUserName").textContent = user.name;
    document.getElementById("userRoleTag").textContent = `${user.department_name} · ${user.role}`;
    document.getElementById("userAvatar").textContent = user.name.charAt(0);

    const selector = document.getElementById("roleSelector");
    if (selector) selector.value = user.id;

    // Google Sheet 連線狀態指示
    this.updateConnectionIndicator();
  },

  /**
   * Google Sheet 連線狀態真實健康指示器 (消滅假綠燈，反映真實連線健康)
   */
  updateConnectionIndicator() {
    const dot = document.getElementById("sheetStatusDot");
    const text = document.getElementById("sheetStatusText");
    if (!dot || !text) return;

    const conn = ApiService.getConnectionStatus();
    dot.className = "status-dot";

    if (!conn.isRemote) {
      dot.classList.add("offline");
      text.textContent = "本機展示資料庫";
      dot.parentElement.title = "目前處於本機模擬資料庫模式，資料僅儲存於當前瀏覽器";
      return;
    }

    switch (conn.status) {
      case "online":
        if (conn.apiVersion && conn.apiVersion !== "legacy") {
          text.textContent = "Google Sheet 已連線";
          const timeStr = conn.lastSyncTime ? LeaveEngine.formatDateTime(conn.lastSyncTime) : "";
          dot.parentElement.title = `雲端連線正常 (最新後端 ${conn.apiVersion})！\n最後同步時間：${timeStr}\n端點：${conn.url}`;
        } else {
          text.textContent = "Google Sheet (舊版後端)";
          const timeStr = conn.lastSyncTime ? LeaveEngine.formatDateTime(conn.lastSyncTime) : "";
          dot.parentElement.title = `⚠️ 已連線，但雲端 GAS 目前執行舊版！\n請至 Google Apps Script 建立新版本部署即可生效極速模式。\n最後同步：${timeStr}`;
        }
        break;
      case "error":
        dot.classList.add("error");
        text.textContent = "Google Sheet 連線異常";
        dot.parentElement.title = `連線異常：${conn.lastError || "伺服器無回應"}\n請點擊檢查網路或資料庫設定`;
        break;
      case "connecting":
        dot.classList.add("loading");
        text.textContent = "雲端同步中...";
        dot.parentElement.title = "正在連線 Google Apps Script 後端伺服器...";
        break;
      default:
        dot.classList.add("loading");
        text.textContent = "資料庫連線中...";
        dot.parentElement.title = `準備連線雲端：${conn.url}`;
    }
  },

  openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add("active");
  },

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove("active");
  },

  /**
   * Toast 輕量提示
   */
  showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    const toast = document.createElement("div");
    const allowedTypes = ["info", "success", "error", "warning"];
    toast.className = `toast ${allowedTypes.indexOf(type) !== -1 ? type : "info"}`;

    let icon = "fa-circle-info";
    if (type === "success") icon = "fa-circle-check";
    if (type === "error") icon = "fa-circle-exclamation";

    // 圖示為固定標記；訊息一律以 textContent 呈現，避免伺服器/使用者內容被解析為 HTML
    const iconEl = document.createElement("i");
    iconEl.className = `fa-solid ${icon}`;
    const msgEl = document.createElement("span");
    msgEl.textContent = String(message ?? "");
    toast.appendChild(iconEl);
    toast.appendChild(document.createTextNode(" "));
    toast.appendChild(msgEl);
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateX(30px)";
      toast.style.transition = "all 0.3s ease";
      setTimeout(() => toast.remove(), 300);
    }, 3800);
  },
};
