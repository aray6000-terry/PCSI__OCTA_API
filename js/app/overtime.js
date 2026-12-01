/**
 * 主應用程式 — 加班申報與補休存摺
 */

Object.assign(App, {
  /**
   * 3. 渲染加班申報與補休專區 (Overtime View)
   */
  renderOvertimeView() {
    const user = this.state.currentUser;
    const year = SYSTEM_CONFIG.CURRENT_YEAR;

    const compBal = this.state.balances.find(b => 
      String(b.user_id || "").trim().toUpperCase() === String(user.id || "").trim().toUpperCase() && 
      (b.leave_type_id === "COMP" || b.leave_type_id === "補休" || b.leave_type_id === "補休假") && 
      parseInt(b.year, 10) === parseInt(year, 10)
    ) || {
      total_hours: 0, used_hours: 0, pending_hours: 0
    };
    const compRemaining = Math.max(0, compBal.total_hours - compBal.used_hours - compBal.pending_hours);

    document.getElementById("otCompRemainingHours").textContent = compRemaining.toFixed(1);
    document.getElementById("otCompTotalHours").textContent = compBal.total_hours.toFixed(1);
    document.getElementById("otCompUsedHours").textContent = compBal.used_hours.toFixed(1);
    document.getElementById("otCompPendingHours").textContent = compBal.pending_hours.toFixed(1);

    // 渲染個人加班申報紀錄
    const myOts = this.state.overtimes.filter(o => o.user_id === user.id);
    const tableBody = document.getElementById("myOvertimeTableBody");
    tableBody.innerHTML = "";

    if (myOts.length === 0) {
      tableBody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--text-muted); padding: 24px;">尚無加班申報紀錄</td></tr>`;
    } else {
      myOts.forEach(ot => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td><strong>${esc(ot.id)}</strong></td>
          <td>${esc(ot.date)}</td>
          <td>${esc(LeaveEngine.formatTimeOnly(ot.start_time))} ~ ${esc(LeaveEngine.formatTimeOnly(ot.end_time))}</td>
          <td><strong>${esc(ot.hours)}</strong> h</td>
          <td><strong style="color: var(--success); font-family: 'JetBrains Mono';">+${esc(ot.comp_hours)}</strong> h (${esc(ot.comp_rate)}x)</td>
          <td>${esc(ot.reason)}</td>
          <td style="font-size: 0.8rem; color: var(--text-muted);">${esc(ot.expiry_date || '--')}</td>
          <td>${this.getStatusBadgeHtml(ot.status, "COMPLETED")}</td>
        `;
        tableBody.appendChild(tr);
      });
    }
  },

  /**
   * 開啟加班申報彈窗
   */
  showOvertimeModal() {
    const todayStr = LeaveEngine.formatDateOnly(new Date());
    document.getElementById("otDate").value = todayStr;
    this.calcOtHours();
    document.getElementById("overtimeModal").classList.add("active");
  },

  /**
   * 計算加班可換算補休時數
   */
  calcOtHours() {
    // 與後端相同：依起訖時間計算 (支援跨午夜)，以 0.5 小時為單位；補休依勞基法第 32-1 條 1:1
    const toMin = t => { const m = String(t || "").match(/(\d{1,2}):(\d{2})/); return m ? (+m[1]) * 60 + (+m[2]) : NaN; };
    let s = toMin(document.getElementById("otStart").value), e = toMin(document.getElementById("otEnd").value);
    let hours = 0;
    if (!isNaN(s) && !isNaN(e)) {
      if (e <= s) e += 24 * 60;
      hours = Math.round(((e - s) / 60) * 2) / 2;
    }
    document.getElementById("otHours").value = hours.toFixed(1);
    document.getElementById("otCalculatedCompHours").textContent = hours > 12 ? "超過 12 小時，無法申報" : `${hours.toFixed(1)} 小時`;
  },

  /**
   * 送出加班申報 (支援按鍵防連點)
   */
  async handleOvertimeSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (this.state.isSubmitting) return;

    const user = this.state.currentUser;
    const date = document.getElementById("otDate").value;
    const startTime = document.getElementById("otStart").value;
    const endTime = document.getElementById("otEnd").value;
    const hours = parseFloat(document.getElementById("otHours").value) || 0;
    const compRate = 1.0;
    const reason = document.getElementById("otReason").value;
    const submitBtn = document.getElementById("btnSubmitOvertime");

    const overtimeId = makeRequestId("OT");

    const payload = {
      overtimeId,
      userId: user.id,
      date,
      startTime,
      endTime,
      hours,
      compRate,
      reason
    };

    this.state.isSubmitting = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.classList.add("btn-loading");
      submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 加班申報處理中...`;
    }

    try {
      const res = await ApiService.applyOvertime(payload);
      if (res.success) {
        this.showToast(res.message, "success");
        this.closeModal("overtimeModal");
        await this.loadData(user.id);
        this.renderOvertimeView();
      } else {
        this.showToast(res.message, "error");
      }
    } catch (err) {
      console.error("送出加班申報發生例外:", err);
      this.showToast("送出加班申報失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.classList.remove("btn-loading");
        submitBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> 送出加班申報`;
      }
    }
  },
});
