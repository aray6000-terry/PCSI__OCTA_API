/**
 * =========================================================================
 * 企業級智慧請假與補休管理系統 (Leave & Comp-Time Management System)
 * Google Apps Script 後端 API 與 Google Sheet 資料庫引擎
 * =========================================================================
 *
 * 檔案分工 (各檔案共用同一個全域範圍，頂層只放常數，不在頂層呼叫其他檔案的函式)：
 *   Config.gs        系統常數、假別規則
 *   Utils.gs         日期時間、ID 產生等純工具
 *   Db.gs            試算表存取層 (讀表、找列、寫欄位、依標題新增列)
 *   Auth.gs          登入、token、密碼
 *   Permissions.gs   角色與權限判斷
 *   Router.gs        Web App 入口與 action 路由
 *   Users.gs         帳號管理
 *   Balances.gs      假別額度與勞基法特休
 *   Leave.gs         工時計算、請假申請、撤銷 / 銷假
 *   Overtime.gs      加班申報
 *   Approvals.gs     簽核 (請假、銷假、加班、批次) 與簽核紀錄
 *   Bootstrap.gs     前端初始資料 (依角色過濾)
 *   Setup.gs         建表、種子資料、每日同步維護
 *   Attendance*.gs   線上打卡、出勤判定、打卡地點
 *   Notifier.gs      每日待簽核通知信
 *   DriveBackup.gs   GitHub → Google Drive 版本備份
 */

const TZ = "Asia/Taipei";

// 後端版本 (所有回應共用同一個值；前端頁尾與連線燈號會顯示)
const API_VERSION = "20261201_V15";

const CONFIG = {
  WORK_START: "08:30",
  WORK_END: "18:00",
  LUNCH_START: "12:00",
  LUNCH_END: "13:30",
  DAILY_WORK_HOURS: 8.0,
  MULTI_TIER_THRESHOLD_HOURS: 24.0, // 超過 24 小時 (3天) 需 HR 雙簽
  CANCEL_LEAVE_EXPIRY_DAYS: 7, // 銷假時效：請假日期後 7 天即失效
  SHEETS: {
    USERS: "users",
    LEAVE_TYPES: "leave_types",
    LEAVE_BALANCES: "leave_balances",
    LEAVE_REQUESTS: "leave_requests",
    OVERTIME_REQUESTS: "overtime_requests",
    APPROVAL_LOGS: "approval_logs",
    HOLIDAYS: "holidays"
  }
};

// 工時計算用 (以小時表示)
const WORK_HOURS = { DAY_START: 8.5, LUNCH_START: 12.0, LUNCH_END: 13.5, DAY_END: 18.0 };

// 單據狀態
const STATUS = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  CANCELLED: "CANCELLED",
  CANCEL_PENDING: "CANCEL_PENDING",
  CANCEL_APPROVED: "CANCEL_APPROVED"
};
// 仍佔用時段 / 額度的請假單狀態
const ACTIVE_LEAVE_STATUSES = [STATUS.PENDING, STATUS.APPROVED, STATUS.CANCEL_PENDING];

// 審核階段
const STEP = { MANAGER: "MANAGER", HR: "HR", COMPLETED: "COMPLETED" };

const VALID_ROLES = ["Employee", "Manager", "HR", "Admin"];

// ======================== 登入與帳號 ========================

// 登入有效 30 天，每天使用時自動續期 (滑動期限)：天天用的人不必重新登入；連續 30 天沒用才要重新登入。
// 停用帳號、改角色時會立即失效 (token version)。
const SESSION_DAYS = 30;
const SESSION_RENEW_AFTER_MS = 24 * 60 * 60 * 1000; // 距上次簽發超過 1 天就換發新的

// 登入失敗鎖定：同一帳號 15 分鐘內錯 5 次即鎖 15 分鐘
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_SECONDS = 15 * 60;

// 超級使用者：可開通 / 停用任何人的權限、指派任何角色。可在「指令碼屬性 SUPER_ADMIN_EMAILS」以逗號追加。
const SUPER_ADMIN_EMAILS = ["aray6000@gmail.com"];

// Google OAuth Client ID (Google Cloud 專案 Invoic-0921 的「請假系統網頁」用戶端，2026-11-19 建立)
// Client ID 不是機密，可以放在程式中；若要更換，在「指令碼屬性」新增 GOOGLE_CLIENT_ID 即可覆蓋。
const DEFAULT_GOOGLE_CLIENT_ID = "591687398041-9v2475s0g56rjvgbd06fp2viakg7e1qf.apps.googleusercontent.com";

// 新增同仁時，部門名稱 → 部門代碼
const DEPT_ID_BY_NAME = {
  "研發部": "DEPT_RD",
  "設計部": "DEPT_DESIGN",
  "管理部": "DEPT_MGMT",
  "業務部": "DEPT_SALES",
  "工程部": "DEPT_ENG",
  "財務部": "DEPT_FIN",
  "維修部": "DEPT_MAINT",
  "人資部": "DEPT_HR",
  "人力資源部": "DEPT_HR"
};

// ======================== 假別規則 ========================

// 每人每年自動建立的基本額度列 (順序即建立順序)；ANNUAL 依勞基法計算
const YEARLY_BALANCE_TYPES = ["ANNUAL", "COMP", "PERSONAL", "SICK"];
const DEFAULT_YEARLY_HOURS = { COMP: 0.0, PERSONAL: 112.0, SICK: 240.0 };
// 不受額度限制的假別 (事假 / 病假僅追蹤累計時數)
const QUOTA_EXEMPT_TYPES = ["PERSONAL", "SICK"];

// 事件型假別：不需事先核發額度，依單次 / 每月上限控管 (時數以工作時數計)
const EVENT_LEAVE_RULES = {
  MARRIAGE:    { name: "婚假",   maxPerRequest: 64 },   // 8 日
  BEREAVEMENT: { name: "喪假",   maxPerRequest: 64 },   // 最多 8 日 (依親等 3/6/8 日)
  MATERNITY:   { name: "產假",   maxPerRequest: 320 },  // 8 週 (約 40 個工作日)
  PATERNITY:   { name: "陪產檢及陪產假", maxPerRequest: 56 }, // 7 日
  MENSTRUAL:   { name: "生理假", maxPerRequest: 8, maxPerMonth: 8 } // 每月 1 日
};
// 法定年度上限：超過時「警告但可送出」，並在簽核紀錄標註，讓主管 / 人資知悉
const ANNUAL_SOFT_LIMITS = {
  PERSONAL: { name: "事假", hours: 112, basis: "勞工請假規則第 7 條：事假一年合計不超過 14 日" },
  SICK:     { name: "病假", hours: 240, basis: "勞工請假規則第 4 條：未住院普通傷病假一年合計不超過 30 日" }
};
// 性別平等工作法第 14 條：生理假全年前 3 日 (24h) 不併入病假，超過部分併入病假計算；薪資均減半發給
const MENSTRUAL_SEPARATE_HOURS = 24;

// 最小請假單位修正：生理假、陪產假允許以上午 (3.5h) / 下午 (4.5h) 請半天
const MIN_UNIT_OVERRIDE = { MENSTRUAL: 0.5, PATERNITY: 0.5 };
// leave_types 表缺少時自動補上的假別 [id, name, min_unit, requires_attachment, is_paid, description]
const LEAVE_TYPE_FIELDS = ["id", "name", "min_unit", "requires_attachment", "is_paid", "description"];
const ALL_LEAVE_TYPE_DEFAULTS = [
  ["MATERNITY", "產假", 8.0, true, true, "女性員工分娩給予產假8星期，工資照給，需附出生證明"],
  ["PATERNITY", "陪產假", 0.5, true, true, "陪伴配偶分娩給予7日陪產檢及陪產假，工資照給"]
];
// 依現行法規固定的假別說明 (覆蓋試算表中的舊設定)
const SICK_DESCRIPTION = "因病就醫休養，一年內三十日以內半薪，不強制檢附證明";
const MENSTRUAL_DESCRIPTION = "每月得請 1 日，可請半天；全年前 3 日不併入病假，超過部分併入病假；薪資減半發給 (性平法第 14 條)";
