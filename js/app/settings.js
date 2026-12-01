/**
 * 主應用程式 — 系統後端與資料庫串接設定 (僅最高管理者)
 */

Object.assign(App, {
  /**
   * 8. 系統後端與資料庫串接設定 (System Settings) - 嚴格限制僅限最高管理者 Admin
   */
  renderSystemSettings() {
    const user = this.state.currentUser;
    const isSysAdmin = LeaveEngine.isSystemAdmin(user);

    if (!isSysAdmin) {
      this.showToast("權限不足：資料庫後端串接設定僅限最高管理者 (Admin) 配置！", "error");
      this.navigate("dashboard");
      return;
    }

    const gasInput = document.getElementById("settingsGasUrl");
    if (gasInput) {
      gasInput.value = ApiService.getGasUrl();
    }
  },

  /**
   * 相容舊版呼叫
   */
  renderSettings() {
    if (LeaveEngine.isSystemAdmin(this.state.currentUser)) {
      this.renderSystemSettings();
    } else {
      this.renderHrManagement();
    }
  },

  /**
   * 一鍵還原官方預設資料庫路徑 (修復被誤改的資料庫路徑)
   */
  async restoreDefaultGasUrl() {
    if (!LeaveEngine.isSystemAdmin(this.state.currentUser)) {
      this.showToast("權限不足：僅限最高管理者 (Admin) 可重設資料庫路徑！", "error");
      return;
    }
    const defaultUrl = ApiService.resetToDefaultGasUrl();
    const gasInput = document.getElementById("settingsGasUrl");
    if (gasInput) gasInput.value = defaultUrl;
    this.showToast("已成功重設為官方預設 Google Sheet 資料庫路徑！正在連線測試...", "info");
    
    const testRes = await ApiService.testGasConnection(defaultUrl);
    if (testRes.success) {
      this.showToast("Google Sheet 雲端連線測試成功！已還原預設資料庫！", "success");
      await this.loadData();
      this.renderHeader();
    } else {
      this.showToast(testRes.message, "error");
    }
  },

  async saveGasSettings() {
    if (!LeaveEngine.isSystemAdmin(this.state.currentUser)) {
      this.showToast("權限不足：Google Sheet 後端串接設定僅限最高管理者 (Admin) 配置！", "error");
      return;
    }

    const url = document.getElementById("settingsGasUrl").value.trim();
    if (!url) {
      this.showToast("請輸入 Google Apps Script 網址！", "error");
      return;
    }
    ApiService.setGasUrl(url);
    ApiService.setUseRemoteGas(true);
    this.showToast("設定已儲存！正在測試連線...", "info");

    const testRes = await ApiService.testGasConnection(url);
    if (testRes.success) {
      this.showToast("Google Sheet 雲端連線成功！", "success");
      await this.loadData();
      this.renderHeader();
      this.navigate("dashboard");
    } else {
      this.showToast(testRes.message, "error");
      ApiService.setUseRemoteGas(false);
      this.renderHeader();
    }
  },

  async testGasConnection() {
    if (!LeaveEngine.isSystemAdmin(this.state.currentUser)) {
      this.showToast("權限不足：Google Sheet 後端串接設定僅限最高管理者 (Admin) 配置！", "error");
      return;
    }

    const url = document.getElementById("settingsGasUrl").value.trim();
    this.showToast("連線測試中...", "info");
    const testRes = await ApiService.testGasConnection(url);
    if (testRes.success) {
      this.showToast("連線成功！Google Apps Script 後端回應正常。", "success");
    } else {
      this.showToast(testRes.message, "error");
    }
  },

  switchToMockMode() {
    if (!LeaveEngine.isSystemAdmin(this.state.currentUser)) {
      this.showToast("權限不足：Google Sheet 後端串接設定僅限最高管理者 (Admin) 配置！", "error");
      return;
    }

    ApiService.setUseRemoteGas(false);
    this.showToast("已切換為【本機展示資料庫模式】", "success");
    this.renderHeader();
    this.navigate("dashboard");
  },

  resetDatabase() {
    if (confirm("確定要重設本機資料庫嗎？所有自訂請假與加班單將還原至初始範例。")) {
      ApiService.resetMockData();
      this.showToast("本機資料庫已成功重設！", "success");
      this.loadData().then(() => this.navigate("dashboard"));
    }
  },
});
