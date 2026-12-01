/**
 * 試算表存取層：所有「讀整張表 → 依標題找欄位 → 找到那一列 → 寫回」都經過這裡。
 * 支援 Google Sheet 容器綁定與 Library 程式庫模式，並相容舊版中文欄位標題。
 */

function getSpreadsheet() {
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    try {
      const sheetId = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
      if (sheetId) {
        ss = SpreadsheetApp.openById(sheetId);
      }
    } catch (e) {
      Logger.log("getSpreadsheet openById fallback failed: " + e.message);
    }
  }
  return ss;
}

// ======================== 欄位標題別名 (舊版中文標題) ========================

// 寫入 / 找欄位用：英文欄位 → 可接受的中文標題 (依序比對，先符合者優先)
const TABLE_ALIASES = {
  leave_requests: {
    id: ["申請單號", "單號"], user_id: ["員工編號", "申請人"], leave_type_id: ["假別代碼", "假別"],
    start_time: ["起始時間"], end_time: ["結束時間"], total_hours: ["請假時數", "工時"],
    reason: ["事由", "請假事由"], attachment_url: ["附件", "證明文件"], status: ["狀態", "審核狀態"],
    current_step: ["審核階層"], applied_at: ["申請時間"]
  },
  overtime_requests: {
    id: ["申請單號", "單號"], user_id: ["員工編號", "申請人"], date: ["加班日期"], start_time: ["開始時間"],
    end_time: ["結束時間"], hours: ["加班工時"], comp_rate: ["補休倍率"], comp_hours: ["補休時數"],
    reason: ["加班事由"], status: ["審核狀態"], expiry_date: ["到期日"], applied_at: ["申請時間"]
  },
  approval_logs: {
    id: ["歷程編號"], request_id: ["申請單號", "關聯單號", "單號"], request_type: ["項目類型", "類型"],
    approver_id: ["簽核人員", "操作人員"], approver_role: ["簽核身分", "身分"], status: ["簽核決策", "狀態"],
    comment: ["簽核意見", "意見"], acted_at: ["操作時間", "簽核時間"]
  }
};

// 讀取用：leave_balances 舊版中文標題 → 英文欄位
const BALANCE_READ_ALIASES = {
  user_id: ["員工編號", "工號", "申請人"],
  leave_type_id: ["假別代碼", "假別", "請假類別"],
  year: ["年度", "年份"],
  total_hours: ["總額度", "總時數", "額度", "特休時數"],
  used_hours: ["已使用", "已休時數", "已用時數", "已休"],
  pending_hours: ["審核鎖定", "審核中時數", "鎖定時數", "待審"]
};

const DATE_ONLY_HEADERS = ["hire_date", "date"];

// 標題 → 欄位名稱 (有別名設定時用別名對應，否則就是標題本身)
function fieldOfHeader_(header, aliases) {
  if (aliases) {
    const lower = String(header).trim().toLowerCase();
    const fields = Object.keys(aliases);
    for (let i = 0; i < fields.length; i++) {
      if (lower === fields[i] || aliases[fields[i]].indexOf(header) !== -1) return fields[i];
    }
  }
  return header;
}

// ======================== 讀取：整張表 → 物件陣列 ========================

function sheetToObjects(sheet) {
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  const headers = data[0];
  return data.slice(1).map(row => {
    const obj = {};
    headers.forEach((header, j) => {
      const val = cellToValue_(header, row[j]);
      obj[header] = val;
      applyReadAliases_(obj, header, val);
    });
    return obj;
  });
}

function cellToValue_(header, val) {
  const dateOnly = DATE_ONLY_HEADERS.indexOf(header) !== -1;
  if (val instanceof Date) return formatTaipei_(val, dateOnly ? "yyyy-MM-dd" : "yyyy-MM-dd HH:mm:ss");
  if (typeof val === "string" && dateOnly) return val.substring(0, 10);
  return val;
}

// 雙向相容中英文單號與歷程欄位名稱 (精確區分 LOG- 歷程編號 與 REQ-/OT- 單號)，以及 leave_balances 舊欄位
function applyReadAliases_(obj, header, val) {
  const hTrim = String(header).trim().toLowerCase();
  const valStr = String(val || "").trim();
  const isReqOrOt = valStr.startsWith("REQ-") || valStr.startsWith("OT-");
  const isLog = valStr.startsWith("LOG-");

  if (hTrim === "id" || header === "歷程編號" || header === "單號" || (header === "申請單號" && !isReqOrOt)) {
    if (!obj.id || isLog) obj.id = val;
  }
  if (hTrim === "request_id" || header === "關聯單號" || (header === "申請單號" && isReqOrOt)) {
    if (!obj.request_id || isReqOrOt) {
      obj.request_id = val;
      obj["關聯單號"] = val;
    }
  }
  if (isReqOrOt) {
    if (!obj.id) obj.id = val;
    if (!obj.request_id) obj.request_id = val;
  }
  Object.keys(BALANCE_READ_ALIASES).forEach(field => {
    if (hTrim === field || BALANCE_READ_ALIASES[field].indexOf(header) !== -1) {
      if (!obj[field]) obj[field] = val;
    }
  });
}

function readObjects_(ss, sheetName) {
  return sheetToObjects(ss.getSheetByName(sheetName));
}

// ======================== 讀寫：Table ========================

/**
 * 讀入整張表，提供「依欄位名稱」存取，免去各處重複的 headers.indexOf 與迴圈。
 * 列索引 i 與 values 相同 (0 = 標題列，資料從 1 開始)；寫入時自動換算成試算表列號。
 */
function openTable_(ss, sheetName) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return null;
  const values = sheet.getDataRange().getValues();
  const headers = values[0] || [];
  const aliases = TABLE_ALIASES[sheetName] || null;

  const table = {
    sheet: sheet,
    values: values,
    headers: headers,

    /** 欄位索引 (0 起算，找不到為 -1)；相容中文別名標題 */
    col(field) {
      for (let j = 0; j < headers.length; j++) if (fieldOfHeader_(headers[j], aliases) === field) return j;
      return -1;
    },
    get(i, field) {
      const c = table.col(field);
      return c === -1 ? undefined : values[i][c];
    },
    num(i, field) {
      return parseFloat(table.get(i, field)) || 0;
    },
    /** 第一個符合條件的資料列索引；找不到為 -1 */
    findIndex(predicate) {
      for (let i = 1; i < values.length; i++) if (predicate(i)) return i;
      return -1;
    },
    /** 最後一個符合條件的資料列索引；找不到為 -1 */
    findLastIndex(predicate) {
      for (let i = values.length - 1; i >= 1; i--) if (predicate(i)) return i;
      return -1;
    },
    findById(id) {
      const c = table.col("id");
      return c === -1 ? -1 : table.findIndex(i => sameId_(values[i][c], id));
    },
    /** 寫入單一儲存格 (同時更新記憶體中的值) */
    set(i, field, value) {
      const c = table.col(field);
      if (c === -1) return false;
      sheet.getRange(i + 1, c + 1).setValue(value);
      values[i][c] = value;
      return true;
    },
    /** 依序寫入多個欄位 */
    update(i, fields) {
      Object.keys(fields).forEach(f => table.set(i, f, fields[f]));
    },
    /** 這一欄所有非空值 → { 值: true } */
    idSet(field) {
      const c = table.col(field || "id"), out = {};
      if (c !== -1) for (let i = 1; i < values.length; i++) {
        const v = String(values[i][c] || "").trim();
        if (v) out[v] = true;
      }
      return out;
    },
    /** 依標題順序把物件新增為一列 (沒對應到的欄位留空) */
    append(record) {
      sheet.appendRow(headers.map(h => {
        const v = record[fieldOfHeader_(h, aliases)];
        return v === undefined ? "" : v;
      }));
    }
  };
  return table;
}

/** 依固定欄位順序新增一列；asText 為 true 時一律轉成字串 (打卡相關表格全部以文字儲存) */
function appendRecord_(sheet, headers, record, asText) {
  sheet.appendRow(headers.map(h => {
    if (record[h] === undefined) return "";
    return asText ? String(record[h]) : record[h];
  }));
}

/** 由下往上刪除所有符合條件的列 (避免刪除後列號位移) */
function deleteRowsWhere_(sheet, predicate, onlyFirst) {
  const values = sheet.getDataRange().getValues();
  let n = 0;
  for (let i = values.length - 1; i >= 1; i--) {
    if (predicate(values[i], values[0])) {
      sheet.deleteRow(i + 1);
      n++;
      if (onlyFirst) break;
    }
  }
  return n;
}
