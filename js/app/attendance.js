/**
 * 主應用程式 — 出勤查詢：我的出勤、今日出勤總覽、出勤匯出
 */

Object.assign(App, {
  /** 打卡明細 (每筆一行)：上/下、時間、地點或外勤工地、照片 (有權限才給連結)、異常標記 */
  punchLogsHtml(logs, canSeePhotos) {
    return (logs || []).map(l => {
      const place = l.in_range ? l.location_name : "外勤：" + (l.site_name || "");
      const photo = l.photo_url && canSeePhotos
        ? ` <a href="${esc(safeHttpUrl(l.photo_url) || "#")}" target="_blank" rel="noopener noreferrer">照片</a>`
        : (l.has_photo ? " · 已拍照" : "");
      return `${l.type === "IN" ? "上" : "下"} ${esc(String(l.punched_at).slice(11, 16))} ${esc(place)}${photo}${l.flags ? ` <span class="att-flag">${esc(l.flags)}</span>` : ""}`;
    }).join("<br>");
  },

  /** 遲到 / 早退 / 晚下班 的文字說明 */
  attendanceIssuesText(day) {
    return [day.late_min > 0 ? `遲到 ${day.late_min} 分` : "", day.early_min > 0 ? `早退 ${day.early_min} 分` : "",
      day.stay_after_min >= 30 ? `晚 ${day.stay_after_min} 分下班` : ""].filter(Boolean).join("、");
  },
  renderMyAttendanceView() {
    const boardBtn = document.getElementById("attBoardBtn");
    if (boardBtn) boardBtn.hidden = !this.canManageLocations(this.state.currentUser);
    const m = document.getElementById("attMonth");
    if (m && !m.value) {
      const d = new Date();
      m.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    }
    this.loadMyAttendance();
  },

  async loadMyAttendance() {
    const tbody = document.getElementById("attTableBody");
    if (!tbody) return;
    if (!ApiService.isUsingRemoteGas()) {
      tbody.innerHTML = `<tr><td colspan="6" class="att-empty">出勤紀錄需連線雲端資料庫，展示模式無法使用。</td></tr>`;
      return;
    }
    tbody.innerHTML = `<tr><td colspan="6" class="att-empty">載入中...</td></tr>`;
    const sel = document.getElementById("attUserSelect");
    const month = (document.getElementById("attMonth") || {}).value;
    const params = { month };
    if (sel && !sel.hidden && sel.value) params.targetUserId = sel.value;
    // 從「今日出勤總覽」點同仁進來
    if (this._attJumpUserId) { params.targetUserId = this._attJumpUserId; this._attJumpUserId = null; }
    const res = await ApiService.callApi("getAttendance", params);
    if (!res || !res.success) {
      tbody.innerHTML = `<tr><td colspan="6" class="att-empty">${esc(res ? res.message : "讀取失敗")}</td></tr>`;
      return;
    }
    // 主管 / 人資：可切換同仁
    if (sel && res.viewable && res.viewable.length > 1) {
      if (!sel.dataset.filled) {
        sel.innerHTML = res.viewable.map(u => `<option value="${esc(u.id)}">${esc(u.name)}（${esc(u.department_name || "")}）</option>`).join("");
        sel.dataset.filled = "1";
      }
      sel.value = res.user.id;
      sel.hidden = false;
    }

    this.setupAttendanceExport(res);

    const s = res.stats;
    const stat = (n, label, cls) => `<div class="att-stat ${n > 0 ? cls : ""}"><b>${n}</b><span>${label}</span></div>`;
    document.getElementById("attStats").innerHTML =
      stat(s.attended, "出勤天數", "") +
      stat(s.late, `遲到（共 ${s.lateMin} 分）`, "warn") +
      stat(s.early, `早退（共 ${s.earlyMin} 分）`, "warn") +
      stat(s.missing, "缺卡", "warn") +
      stat(s.absent, "未打卡", "bad") +
      stat(s.offsite, "外勤天數", "") +
      stat(s.stayAfter, "晚下班", "warn");

    tbody.innerHTML = res.days.map(d => {
      const wd = "日一二三四五六"[new Date(d.date.replace(/-/g, "/")).getDay()];
      const where = this.punchLogsHtml(d.logs, res.canSeePhotos);
      const extra = this.attendanceIssuesText(d);
      return `<tr>
        <td>${esc(d.date.slice(5))}（${wd}）${d.holiday ? `<br><span class="punch-hint">${esc(d.holiday)}</span>` : ""}</td>
        <td>${esc(d.first_in || "—")}</td>
        <td>${esc(d.last_out || "—")}</td>
        <td>${esc(d.expected_out || "—")}</td>
        <td><span class="att-badge ${this.attBadgeClass(d.status)}">${esc(d.status)}</span>${extra ? `<br><span class="punch-hint">${esc(extra)}</span>` : ""}</td>
        <td class="att-where">${where || "—"}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="6" class="att-empty">這個月還沒有資料。</td></tr>`;
  },

  // ---------- 今日出勤總覽 (主管 / 人資 / 管理者) ----------
  todayDateStr() {
    const d = new Date(), p = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },

  renderAttendanceBoardView() {
    const el = document.getElementById("boardDate");
    if (el) {
      el.max = this.todayDateStr();
      if (!el.value) el.value = el.max;
    }
    this.loadAttendanceBoard();
  },

  setBoardToday() {
    const el = document.getElementById("boardDate");
    if (el) el.value = this.todayDateStr();
    this.loadAttendanceBoard();
  },

  async loadAttendanceBoard() {
    const tbody = document.getElementById("boardTableBody");
    if (!tbody) return;
    if (!ApiService.isUsingRemoteGas()) {
      tbody.innerHTML = `<tr><td colspan="6" class="att-empty">出勤總覽需連線雲端資料庫，展示模式無法使用。</td></tr>`;
      return;
    }
    tbody.innerHTML = `<tr><td colspan="6" class="att-empty">載入中...</td></tr>`;
    const date = (document.getElementById("boardDate") || {}).value || "";
    const res = await ApiService.callApi("getAttendanceBoard", { date });
    if (!res || !res.success) {
      const msg = res && /not supported|Unknown|不支援/i.test(String(res.message || ""))
        ? "後端尚未更新：請把最新的後端程式 (google-apps-script 資料夾) 貼到 Apps Script 並部署新版本。"
        : (res ? res.message : "讀取失敗");
      tbody.innerHTML = `<tr><td colspan="6" class="att-empty">${esc(msg)}</td></tr>`;
      return;
    }
    this._board = res;
    if (!this._boardFilter) this._boardFilter = "all";
    this.renderAttendanceBoard();
  },

  boardFilters() {
    return {
      all: { label: "全部同仁", test: () => true, n: s => s.total, cls: "" },
      arrived: { label: "已到班", test: r => !!r.first_in, n: s => s.arrived, cls: "ok" },
      notIn: { label: "未到班", test: r => /未到班|未打卡|尚未打卡/.test(r.status), n: s => s.notIn, cls: "bad" },
      late: { label: "遲到", test: r => r.late_min > 0, n: s => s.late, cls: "warn" },
      missing: { label: "缺卡", test: r => /缺上班卡|缺下班卡/.test(r.status), n: s => s.missing, cls: "warn" },
      leave: { label: "請假", test: r => /請假/.test(r.status), n: s => s.leave, cls: "" },
      offsite: { label: "外勤", test: r => !!r.offsite, n: s => s.offsite, cls: "" },
      out: { label: "已下班", test: r => !!r.last_out, n: s => s.out, cls: "" }
    };
  },

  setBoardFilter(key) {
    this._boardFilter = this._boardFilter === key ? "all" : key;
    this.renderAttendanceBoard();
  },

  renderAttendanceBoard() {
    const res = this._board;
    if (!res) return;
    const filters = this.boardFilters();
    const cur = filters[this._boardFilter] ? this._boardFilter : "all";
    const s = res.summary;

    const wd = "日一二三四五六"[new Date(res.date.replace(/-/g, "/")).getDay()];
    const meta = [`${res.date}（${wd}）`, res.scope, res.isToday ? `更新於 ${res.now}` : ""];
    if (!res.workday) meta.push(res.holiday ? `${res.holiday}（休假日）` : "休息日");
    document.getElementById("boardMeta").textContent = meta.filter(Boolean).join(" · ");

    // notIn 在今天 09:00 前是「尚未打卡」，顯示為一般顏色
    document.getElementById("boardStats").innerHTML = Object.keys(filters).map(k => {
      const f = filters[k], n = f.n(s);
      const cls = n > 0 ? f.cls : "";
      return `<button type="button" class="att-stat ${cls} ${cur === k ? "active" : ""}" onclick="App.setBoardFilter('${k}')"><b>${n}</b><span>${esc(f.label)}</span></button>`;
    }).join("");

    const tbody = document.getElementById("boardTableBody");
    const rows = res.rows.filter(filters[cur].test);
    if (!res.rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="att-empty">沒有可查看的同仁。</td></tr>`;
      return;
    }
    tbody.innerHTML = rows.map(r => {
      const where = this.punchLogsHtml(r.logs, res.canSeePhotos);
      const extra = this.attendanceIssuesText(r);
      const badge = r.status === "未到班" ? "bad" : this.attBadgeClass(r.status);
      return `<tr>
        <td data-k="name"><button type="button" class="board-name" title="查看本月出勤" onclick="App.openAttendanceOf(${jsArg(r.user_id)})">${esc(r.name)}</button><span class="board-dept">${esc(r.department_name)}</span></td>
        <td data-k="in">${esc(r.first_in || "—")}</td>
        <td data-k="out">${esc(r.last_out || "—")}</td>
        <td data-k="exp">${esc(r.expected_out || "—")}</td>
        <td data-k="status"><span class="att-badge ${badge}">${esc(r.status)}</span>${extra ? `<br><span class="punch-hint">${esc(extra)}</span>` : ""}</td>
        <td data-k="where" class="att-where${where ? "" : " board-nowhere"}">${where || "—"}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="6" class="att-empty">沒有符合「${esc(filters[cur].label)}」的同仁。</td></tr>`;
  },

  openAttendanceOf(userId) {
    this._attJumpUserId = userId;
    const m = document.getElementById("attMonth");
    const date = (document.getElementById("boardDate") || {}).value;
    if (m && date) m.value = date.slice(0, 7);
    this.navigate("my-attendance");
  },

  // ---------- 出勤匯出 (人資部 / 管理部) ----------
  setupAttendanceExport(res) {
    const card = document.getElementById("attExportCard");
    if (!card) return;
    card.hidden = !res.canExport;
    if (!res.canExport) return;
    const sel = document.getElementById("attExportUser");
    if (!sel.dataset.filled) {
      sel.innerHTML = `<option value="ALL">全部同仁</option>` +
        (res.exportUsers || []).map(u => `<option value="${esc(u.id)}">${esc(u.name)}（${esc(u.department_name || "")}）</option>`).join("");
      sel.dataset.filled = "1";
    }
    const f = document.getElementById("attExportFrom"), t = document.getElementById("attExportTo");
    if (!f.value || !t.value) {
      const [y, m] = String(res.month).split("-").map(Number);
      const p = n => String(n).padStart(2, "0");
      f.value = `${y}-${p(m)}-01`;
      t.value = `${y}-${p(m)}-${p(new Date(y, m, 0).getDate())}`;
    }
  },

  async exportAttendanceXlsx() {
    const btn = document.getElementById("attExportBtn");
    const targetUserId = document.getElementById("attExportUser").value || "ALL";
    const from = document.getElementById("attExportFrom").value;
    const to = document.getElementById("attExportTo").value;
    if (!from || !to) { this.showToast("請選擇開始與結束日期", "warning"); return; }
    if (from > to) { this.showToast("開始日期不能晚於結束日期", "warning"); return; }

    btn.disabled = true;
    const label = btn.innerHTML;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 匯出中...`;
    try {
      const res = await ApiService.callApi("exportAttendance", { targetUserId, from, to });
      if (!res || !res.success) { this.showToast(res ? res.message : "匯出失敗", "error"); return; }
      if (!res.rows.length && !res.summary.length) { this.showToast("這段期間沒有出勤資料", "warning"); return; }

      const n = v => (v === "" || v === null || v === undefined ? "" : Number(v) || 0);
      const wd = d => "日一二三四五六"[new Date(d.replace(/-/g, "/")).getDay()];
      const detail = {
        name: "每日明細",
        header: ["日期", "星期", "員工編號", "姓名", "部門", "上班", "下班", "應上班", "應下班", "狀態",
                 "遲到(分)", "早退(分)", "晚下班(分)", "外勤工地", "打卡明細", "標示", "備註"],
        widths: [12, 6, 10, 10, 10, 8, 8, 12, 8, 18, 9, 9, 11, 18, 44, 16, 12],
        rows: res.rows.map(r => [r.date, wd(r.date), r.user_id, r.name, r.department_name, r.first_in, r.last_out,
          r.expected_in, r.expected_out, r.status, n(r.late_min), n(r.early_min), n(r.stay_after_min),
          r.offsite, r.punches, r.flags, r.holiday])
      };
      const summary = {
        name: "統計",
        header: ["員工編號", "姓名", "部門", "應出勤日", "出勤天數", "遲到次數", "遲到分鐘", "早退次數", "早退分鐘",
                 "缺卡", "未打卡", "請假天數", "外勤天數", "晚下班次數", "晚下班分鐘"],
        widths: [10, 10, 10, 9, 9, 9, 9, 9, 9, 7, 8, 9, 9, 11, 11],
        rows: res.summary.map(s => [s.user_id, s.name, s.department_name, s.workdays, s.attended, s.late, s.lateMin,
          s.early, s.earlyMin, s.missing, s.absent, s.leave, s.offsite, s.stayAfter, s.stayAfterMin])
      };
      const info = {
        name: "匯出資訊",
        header: ["項目", "內容"],
        widths: [12, 40],
        rows: [["期間", `${res.from} ～ ${res.to}`], ["範圍", res.scopeName], ["匯出人", res.exportedBy], ["匯出時間", res.exportedAt],
          ["說明", "每日明細只列工作日與假日出勤；休息日不列出。未來日期不計。"]]
      };
      const who = res.scope === "ALL" ? "全部同仁" : res.scopeName;
      XlsxLite.download(`出勤紀錄_${who}_${res.from.replace(/-/g, "")}-${res.to.replace(/-/g, "")}.xlsx`, [detail, summary, info]);
      this.showToast(`已匯出 ${res.summary.length} 人、${res.rows.length} 筆出勤紀錄`, "success");
    } catch (e) {
      this.showToast("匯出失敗：" + e.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  },
});
