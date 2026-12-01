/**
 * 啟動：所有模組載入後才初始化
 */
// 導出至 window 以利主控台除錯與自動化測試
window.App = App;

// 視窗載入完成後啟動
window.addEventListener("DOMContentLoaded", () => {
  App.init();
});
