/**
 * 本機 Google Apps Script 模擬環境 (只供測試用)
 * 模擬 SpreadsheetApp / Utilities / PropertiesService 等服務，讓 .gs 後端能在 Node 裡執行。
 * 寫入儲存格時仿照 Google 試算表的自動轉型：日期字串 → Date、數字字串 → Number、TRUE/FALSE → Boolean，
 * 欄位設成純文字 (@) 時則一律存成字串。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

function createEnv(opts) {
  opts = opts || {};
  const TZ = "Asia/Taipei";
  const clock = { now: opts.startTime || Date.parse("2026-11-30T09:15:00+08:00") };

  // ---------- 決定性的亂數 ----------
  let seed = opts.seed || 12345;
  const random = () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // ---------- 可控制的時鐘 ----------
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(clock.now);
      else super(...args);
    }
    static now() { return clock.now; }
  }
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;

  const isDate = v => v instanceof RealDate;

  // ---------- Utilities ----------
  const toBuf = v => {
    if (Buffer.isBuffer(v)) return v;
    if (Array.isArray(v)) return Buffer.from(v.map(b => b & 0xff));
    return Buffer.from(String(v), "utf8");
  };
  const toSigned = buf => Array.from(buf).map(b => (b > 127 ? b - 256 : b));

  function formatDate(date, tz, fmt) {
    const d = new RealDate(date.getTime());
    const parts = {};
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz === "UTC" ? "UTC" : (tz || TZ), year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(d).forEach(p => { parts[p.type] = p.value; });
    return fmt.replace(/yyyy|MM|dd|HH|mm|ss/g, t => ({
      yyyy: parts.year, MM: parts.month, dd: parts.day, HH: parts.hour, mm: parts.minute, ss: parts.second
    }[t]));
  }

  function newBlob(data, contentType, name) {
    let bytes = toBuf(data == null ? "" : data);
    const blob = {
      getBytes: () => toSigned(bytes),
      getDataAsString: () => bytes.toString("utf8"),
      setName: n => { name = n; return blob; },
      getName: () => name,
      setContentType: t => { contentType = t; return blob; },
      getContentType: () => contentType,
      copyBlob: () => newBlob(Buffer.from(bytes), contentType, name)
    };
    return blob;
  }

  const Utilities = {
    DigestAlgorithm: { SHA_256: "sha256" },
    Charset: { UTF_8: "utf8" },
    formatDate,
    getUuid: () => {
      const h = () => Math.floor(random() * 16).toString(16);
      let s = "";
      for (let i = 0; i < 32; i++) s += h();
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    },
    computeDigest: (alg, value) => toSigned(crypto.createHash(alg).update(toBuf(value)).digest()),
    computeHmacSha256Signature: (value, key) => toSigned(crypto.createHmac("sha256", toBuf(key)).update(toBuf(value)).digest()),
    base64EncodeWebSafe: v => toBuf(v).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
    base64DecodeWebSafe: s => toSigned(Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64")),
    base64Decode: s => toSigned(Buffer.from(String(s), "base64")),
    newBlob,
    sleep: () => {}
  };

  // ---------- 試算表 ----------
  const DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
  const TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
  function coerce(v, asText) {
    if (v === undefined || v === null) return "";
    if (asText) return isDate(v) ? formatDate(v, TZ, "yyyy-MM-dd HH:mm:ss") : String(v);
    if (typeof v !== "string") return v;
    const s = v.trim();
    if (s === "") return v;
    let m = s.match(DATE_RE);
    if (m) return new FakeDate(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    m = s.match(TIME_RE);
    if (m && +m[1] < 24) return new FakeDate(1899, 11, 30, +m[1], +m[2], +(m[3] || 0));
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if (/^(true|false)$/i.test(s)) return s.toLowerCase() === "true";
    return v;
  }

  const spreadsheets = {};
  let ssCounter = 0;
  function makeSpreadsheet(name) {
    const id = "SS" + (++ssCounter);
    const sheets = [];
    const ss = {
      _sheets: sheets,
      getId: () => id,
      getName: () => name,
      getSheets: () => sheets.slice(),
      getSheetByName: n => sheets.find(s => s.getName() === n) || null,
      insertSheet: n => { const s = makeSheet(n); sheets.push(s); return s; }
    };
    ss.insertSheet("工作表1");
    spreadsheets[id] = ss;
    return ss;
  }

  function makeSheet(name) {
    const rows = [];          // rows[r][c]，0 起算
    const textCols = new Set();
    const width = () => rows.reduce((m, r) => Math.max(m, r.length), 0);
    const lastRow = () => {
      for (let r = rows.length - 1; r >= 0; r--) if (rows[r].some(v => v !== "")) return r + 1;
      return 0;
    };
    const lastCol = () => {
      let m = 0;
      rows.forEach(r => { for (let c = r.length - 1; c >= 0; c--) if (r[c] !== "") { m = Math.max(m, c + 1); break; } });
      return m;
    };
    const put = (r, c, v) => {
      while (rows.length <= r) rows.push([]);
      while (rows[r].length <= c) rows[r].push("");
      rows[r][c] = coerce(v, textCols.has(c));
    };
    const get = (r, c) => (rows[r] && rows[r][c] !== undefined ? rows[r][c] : "");

    function range(r, c, nr, nc) {
      const rg = {
        getValues: () => {
          const out = [];
          for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(get(r + i - 1, c + j - 1)); out.push(row); }
          return out;
        },
        getValue: () => get(r - 1, c - 1),
        setValues: vals => {
          if (vals.length !== nr || vals.some(v => v.length !== nc)) throw new Error(`setValues 維度不符：需要 ${nr}x${nc}`);
          vals.forEach((row, i) => row.forEach((v, j) => put(r + i - 1, c + j - 1, v)));
          return rg;
        },
        setValue: v => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) put(r + i - 1, c + j - 1, v); return rg; },
        setNumberFormat: f => { if (f === "@") for (let j = 0; j < nc; j++) textCols.add(c + j - 1); return rg; },
        setFontWeight: () => rg, setBackground: () => rg, setFontColor: () => rg, setHorizontalAlignment: () => rg
      };
      return rg;
    }

    const sheet = {
      _rows: rows,
      getName: () => name,
      getLastRow: lastRow,
      getLastColumn: lastCol,
      getMaxRows: () => Math.max(1000, rows.length),
      getDataRange: () => range(1, 1, Math.max(lastRow(), 1), Math.max(lastCol(), 1)),
      getRange: (r, c, nr, nc) => {
        if (typeof r === "string") throw new Error("A1 表示法未支援：" + r);
        return range(r, c, nr || 1, nc || 1);
      },
      appendRow: vals => { const r = lastRow(); vals.forEach((v, j) => put(r, j, v)); if (!vals.length) put(r, 0, ""); return sheet; },
      deleteRow: r => { if (r - 1 < rows.length) rows.splice(r - 1, 1); },
      clear: () => { rows.length = 0; return sheet; },
      setFrozenRows: () => {}, autoResizeColumn: () => {}
    };
    return sheet;
  }

  const active = makeSpreadsheet("PCSI_請假系統");
  const SpreadsheetApp = {
    getActiveSpreadsheet: () => active,
    openById: id => spreadsheets[id] || null,
    open: file => spreadsheets[file.getId()] || null,
    create: n => makeSpreadsheet(n)
  };

  // ---------- 其他服務 ----------
  const props = {};
  const PropertiesService = {
    getScriptProperties: () => ({
      getProperty: k => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: k => { delete props[k]; },
      getProperties: () => Object.assign({}, props)
    })
  };
  const cache = {};
  const CacheService = {
    getScriptCache: () => ({
      get: k => (k in cache ? cache[k] : null),
      put: (k, v) => { cache[k] = String(v); },
      remove: k => { delete cache[k]; }
    })
  };
  const LockService = { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) };
  const ContentService = {
    MimeType: { JSON: "JSON" },
    createTextOutput: initial => {
      let content = initial === undefined ? "" : String(initial), mime = null;
      const out = { setMimeType: m => { mime = m; return out; }, setContent: c => { content = c; return out; }, getContent: () => content, getMimeType: () => mime };
      return out;
    }
  };

  const fetchLog = [];
  const idTokens = {};
  const UrlFetchApp = {
    fetch: (url, o) => {
      fetchLog.push(url);
      const m = String(url).match(/tokeninfo\?id_token=(.*)$/);
      if (m) {
        const info = idTokens[decodeURIComponent(m[1])];
        return { getResponseCode: () => (info ? 200 : 400), getContentText: () => JSON.stringify(info || { error: "invalid_token" }) };
      }
      throw new Error("模擬環境不允許連線：" + url);
    }
  };

  const mails = [];
  const MailApp = { sendEmail: (to, subject, body, o) => mails.push({ to, subject, body, cc: o && o.cc, html: o && o.htmlBody }) };

  const driveFiles = [];
  let folderCounter = 0;
  const folders = {};
  function makeFolder(fname) {
    const id = "FOLDER" + (++folderCounter);
    const children = [];
    const folder = {
      getId: () => id, getName: () => fname,
      createFolder: n => { const f = makeFolder(n); children.push(f); return f; },
      getFoldersByName: n => { const list = children.filter(c => c.getName() === n); let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; },
      createFile: blob => {
        const fid = "FILE" + (driveFiles.length + 1);
        driveFiles.push({ id: fid, folder: fname, name: blob.getName(), type: blob.getContentType(), bytes: blob.getBytes().length });
        return { getId: () => fid, getUrl: () => "https://drive.example/" + fid };
      }
    };
    folders[id] = folder;
    return folder;
  }
  const DriveApp = {
    createFolder: n => makeFolder(n),
    getFolderById: id => { if (!folders[id]) throw new Error("找不到資料夾"); return folders[id]; }
  };

  const geocodes = opts.geocodes || {};
  const Maps = {
    newGeocoder: () => {
      const g = {
        setRegion: () => g, setLanguage: () => g,
        geocode: addr => geocodes[addr]
          ? { status: "OK", results: [{ geometry: { location: geocodes[addr] }, formatted_address: addr }] }
          : { status: "ZERO_RESULTS", results: [] }
      };
      return g;
    }
  };

  const triggers = [];
  const ScriptApp = {
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: t => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
    newTrigger: fn => {
      const spec = { fn };
      const b = { timeBased: () => b, everyDays: n => { spec.days = n; return b; }, atHour: h => { spec.hour = h; return b; },
        inTimezone: z => { spec.tz = z; return b; },
        create: () => { const t = { getHandlerFunction: () => fn, spec }; triggers.push(t); return t; } };
      return b;
    }
  };

  const logs = [];
  const Logger = { log: m => logs.push(String(m)) };
  const quietConsole = { log: () => {}, info: () => {}, warn: () => {}, error: m => logs.push("ERROR " + String(m).split("\n")[0]) };

  const MathR = Object.create(Math);
  MathR.random = random;

  const context = vm.createContext({
    Date: FakeDate, Math: MathR, console: quietConsole,
    SpreadsheetApp, Utilities, PropertiesService, CacheService, LockService, ContentService,
    UrlFetchApp, MailApp, DriveApp, Maps, ScriptApp, Logger
  });

  return {
    context, clock, props, cache, mails, driveFiles, triggers, logs, fetchLog, idTokens, active, RealDate,
    load(dir, files) {
      files.forEach(f => vm.runInContext(fs.readFileSync(path.join(dir, f), "utf8"), context, { filename: f }));
    },
    call(fnName, ...args) { return context[fnName] ? context[fnName](...args) : vm.runInContext(fnName, context)(...args); },
    eval(code) { return vm.runInContext(code, context); },
    snapshot() {
      const sheets = {};
      active._sheets.forEach(s => {
        sheets[s.getName()] = s._rows.map(r => r.map(v => (isDate(v) ? "D:" + formatDate(v, TZ, "yyyy-MM-dd HH:mm:ss") : v)));
      });
      return { sheets, props: Object.assign({}, props), cache: Object.assign({}, cache), mails, driveFiles,
        triggers: triggers.map(t => t.spec), logs };
    }
  };
}

module.exports = { createEnv };
