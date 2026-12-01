/**
 * 主應用程式 — 請假申請、撤銷與銷假
 */

Object.assign(App, {
  /**
   * 2. 渲染請假表單 (Leave Application Form)
   */
  renderLeaveForm() {
    const leaveTypeSelect = document.getElementById("formLeaveType");
    leaveTypeSelect.innerHTML = "";

    this.state.leaveTypes.forEach(t => {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = `${t.name} (最小單位: ${t.min_unit}h)`;
      leaveTypeSelect.appendChild(opt);
    });

    // 設定預設時間 (今日 08:30 ~ 今日 18:00)
    const today = new Date();
    const todayStr = LeaveEngine.formatDateOnly(today);
    document.getElementById("formStartTime").value = `${todayStr}T08:30`;
    document.getElementById("formEndTime").value = `${todayStr}T18:00`;

    this.onFormChange();
  },

  /**
   * 表單欄位變更時觸發即時試算與檢核
   */
  onFormChange() {
    this.calcLiveHours();
  },

  /**
   * 即時工時與額度扣抵試算
   */
  calcLiveHours() {
    const user = this.state.currentUser;
    const leaveTypeId = document.getElementById("formLeaveType").value;
    const startTime = document.getElementById("formStartTime").value.replace("T", " ");
    const endTime = document.getElementById("formEndTime").value.replace("T", " ");

    if (!user) return;

    const typeDef = SYSTEM_CONFIG.LEAVE_TYPES.find(t => t.id === leaveTypeId);
    if (typeDef) {
      document.getElementById("formLeaveTypeDesc").textContent = typeDef.description;
      const attReq = document.getElementById("attachmentReqBadge");
      const attInput = document.getElementById("formAttachment");
      const isReq = (leaveTypeId === "SICK") ? false : Boolean(typeDef.requiresAttachment);
      if (isReq) {
        if (attReq) attReq.style.display = "inline";
        if (attInput) attInput.required = true;
      } else {
        if (attReq) attReq.style.display = "none";
        if (attInput) attInput.required = false;
      }
    }

    // 計算可用餘額
    const year = new Date(startTime || new Date()).getFullYear();
    const bal = this.state.balances.find(b => 
      String(b.user_id || "").trim().toUpperCase() === String(user.id || "").trim().toUpperCase() && 
      (b.leave_type_id === leaveTypeId || (typeDef && b.leave_type_id === typeDef.name) ||
        (leaveTypeId === "ANNUAL" && (b.leave_type_id === "特休" || b.leave_type_id === "特休假")) ||
        (leaveTypeId === "COMP" && (b.leave_type_id === "補休" || b.leave_type_id === "補休假")) ||
        (leaveTypeId === "PERSONAL" && (b.leave_type_id === "事假")) ||
        (leaveTypeId === "SICK" && (b.leave_type_id === "病假"))) && 
      parseInt(b.year, 10) === parseInt(year, 10)
    );
    const total = bal ? Number(bal.total_hours) || 0 : 0;
    const used = bal ? Number(bal.used_hours) || 0 : 0;
    const pending = bal ? Number(bal.pending_hours) || 0 : 0;
    const available = Math.max(0, total - used - pending);
    const isQuotaExempt = (total === 0 && (leaveTypeId === "PERSONAL" || leaveTypeId === "SICK")) || ["MARRIAGE","BEREAVEMENT","MATERNITY","PATERNITY","MENSTRUAL"].indexOf(leaveTypeId) !== -1;

    // 試算工時 (08:30-18:00, 午休 12:00-13:30 扣 1.5h, 扣除假日)
    const hours = LeaveEngine.calculateHours(startTime, endTime, this.state.holidays);
    document.getElementById("previewCalculatedHours").textContent = hours.toFixed(1);

    const postRemElem = document.getElementById("previewPostRemaining");

    // 事假 14 日 / 病假 30 日 法定年度上限：超過仍可送出，但顯示警告
    const SOFT_LIMITS = { PERSONAL: 112, SICK: 240 };
    if (SOFT_LIMITS[leaveTypeId]) {
      const limit = SOFT_LIMITS[leaveTypeId];
      const after = used + pending + hours;
      document.getElementById("formAvailableBalance").textContent = `法定年度上限 ${limit} 小時（${limit / 8} 日），已請 ${used}h、審核中 ${pending}h`;
      if (after > limit) {
        postRemElem.textContent = `⚠️ 送出後累計 ${after.toFixed(1)} 小時，超過法定上限 ${limit} 小時；仍可送出，需主管 / 人資同意`;
        postRemElem.style.color = "var(--warning, #d97706)";
      } else {
        postRemElem.textContent = `送出後累計 ${after.toFixed(1)} / ${limit} 小時`;
        postRemElem.style.color = "var(--text-main)";
      }
    } else if (isQuotaExempt) {
      document.getElementById("formAvailableBalance").textContent = `依事件給假（${typeDef ? typeDef.name : leaveTypeId}不需預先核發額度，送出時由系統檢查單次 / 每月上限）`;
      postRemElem.textContent = `本次 ${hours.toFixed(1)} 小時`;
      postRemElem.style.color = "var(--primary)";
    } else {
      document.getElementById("formAvailableBalance").textContent = `${available} 小時 (總額 ${total}h - 已用 ${used}h - 鎖定 ${pending}h)`;
      const postRemaining = available - hours;
      if (postRemaining < 0) {
        postRemElem.textContent = `${postRemaining.toFixed(1)} 小時 (額度不足！)`;
        postRemElem.style.color = "var(--danger)";
      } else {
        postRemElem.textContent = `${postRemaining.toFixed(1)} 小時`;
        postRemElem.style.color = "var(--text-main)";
      }
    }

    // 重疊衝突檢核
    const overlap = LeaveEngine.checkOverlapping(startTime, endTime, this.state.requests, user.id);
    const alertBox = document.getElementById("overlapAlertBox");
    const submitBtn = document.getElementById("btnSubmitLeave");

    if (overlap.hasOverlap) {
      alertBox.style.display = "flex";
      document.getElementById("overlapAlertMsg").textContent = `申請時段與現有請假單 (${overlap.conflictedRequest.id}: ${overlap.conflictedRequest.start_time} ~ ${overlap.conflictedRequest.end_time}) 發生重疊衝突！`;
      submitBtn.disabled = true;
      submitBtn.style.opacity = "0.5";
    } else {
      alertBox.style.display = "none";
      submitBtn.disabled = false;
      submitBtn.style.opacity = "1";
    }

    // 審核路線預覽
    const route = LeaveEngine.getApprovalRoute(hours, user, this.state.users);
    document.getElementById("routeSummaryText").textContent = route.summary;
    const stepper = document.getElementById("routeStepsStepper");
    stepper.innerHTML = "";

    route.steps.forEach((step, idx) => {
      const stepElem = document.createElement("div");
      stepElem.className = "step-node";
      stepElem.innerHTML = `
        <div class="step-circle">${idx + 1}</div>
        <span>${esc(step.title)} (<strong>${esc(step.approver)}</strong>)</span>
      `;
      stepper.appendChild(stepElem);

      if (idx < route.steps.length - 1) {
        const arrow = document.createElement("div");
        arrow.className = "step-arrow";
        arrow.innerHTML = `<i class="fa-solid fa-arrow-right"></i>`;
        stepper.appendChild(arrow);
      }
    });
  },

  /**
   * 快捷時段填入
   */
  applyPresetTime(preset) {
    const today = new Date();
    const todayStr = LeaveEngine.formatDateOnly(today);

    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = LeaveEngine.formatDateOnly(tomorrow);

    const startElem = document.getElementById("formStartTime");
    const endElem = document.getElementById("formEndTime");

    // 樣式切換
    document.querySelectorAll(".preset-chip").forEach(c => c.classList.remove("active"));
    if (event && event.target) {
      event.target.closest(".preset-chip")?.classList.add("active");
    }

    switch (preset) {
      case "full":
        startElem.value = `${todayStr}T08:30`;
        endElem.value = `${todayStr}T18:00`;
        break;
      case "morning":
        startElem.value = `${todayStr}T08:30`;
        endElem.value = `${todayStr}T12:00`;
        break;
      case "afternoon":
        startElem.value = `${todayStr}T13:30`;
        endElem.value = `${todayStr}T18:00`;
        break;
      case "tomorrow":
        startElem.value = `${tomorrowStr}T08:30`;
        endElem.value = `${tomorrowStr}T18:00`;
        break;
      case "multidays": {
        // 4 個工作天 (例如今天到 4 天後)
        const multiEnd = new Date(today);
        multiEnd.setDate(multiEnd.getDate() + 5);
        startElem.value = `${todayStr}T08:30`;
        endElem.value = `${LeaveEngine.formatDateOnly(multiEnd)}T18:00`;
        break;
      }
    }

    this.onFormChange();
  },

  /**
   * 送出請假申請 (支援按鍵防連點與單號傳遞)
   */
  async handleLeaveSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (this.state.isSubmitting) return;

    const user = this.state.currentUser;
    const leaveTypeId = document.getElementById("formLeaveType").value;
    const startTime = document.getElementById("formStartTime").value.replace("T", " ");
    const endTime = document.getElementById("formEndTime").value.replace("T", " ");
    const reason = document.getElementById("formReason").value;
    let attachmentUrl = document.getElementById("formAttachment").value.trim();
    // 病假免強制提供證明文件：若為病假且同仁未填附件，主動填入（免附證明）以完全相容各版本雲端資料庫檢核
    if (leaveTypeId === "SICK" && !attachmentUrl) {
      attachmentUrl = "（免附證明）";
    }
    const submitBtn = document.getElementById("btnSubmitLeave");

    const requestId = makeRequestId("REQ");

    const payload = {
      requestId,
      userId: user.id,
      leaveTypeId,
      startTime,
      endTime,
      reason,
      attachmentUrl
    };

    this.state.isSubmitting = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.classList.add("btn-loading");
      submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 請假申請處理中...`;
    }

    try {
      const res = await ApiService.applyLeave(payload);
      if (res.success) {
        this.showToast(res.message, "success");
        await this.loadData(user.id);
        this.navigate("dashboard");
      } else {
        this.showToast(res.message, "error");
      }
    } catch (err) {
      console.error("送出請假申請發生例外:", err);
      this.showToast("送出請假申請失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.classList.remove("btn-loading");
        submitBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> 確認送出請假申請`;
      }
    }
  },

  /**
   * 5. 撤銷 / 銷假彈窗觸發
   */
  handleCancelClick(requestId, currentStatus) {
    this.state.activeActionItem = { requestId, currentStatus };
    const modalPrompt = document.getElementById("cancelModalPrompt");
    const modalTitle = document.getElementById("cancelModalTitle");
    const reasonInput = document.getElementById("cancelReasonInput");
    reasonInput.value = "";

    if (currentStatus === "PENDING") {
      modalTitle.textContent = "撤銷請假申請";
      modalPrompt.innerHTML = `確定要撤銷請假單 <strong>${esc(requestId)}</strong> 嗎？<br>撤銷後系統將<strong>立即釋放鎖定之額度</strong>。`;
    } else if (currentStatus === "APPROVED") {
      const targetReq = (this.state.requests || []).find(r => r.id === requestId);
      if (targetReq) {
        const expiryInfo = LeaveEngine.checkCancelLeaveExpiry(targetReq);
        if (expiryInfo.isExpired) {
          this.showToast(`⚠️ 請假單 ${requestId} 已超過請假日期後 7 天銷假時限 (時限至 ${expiryInfo.expiryDateStr} 截止)，無法進行銷假。`, "error");
          return;
        }
      }
      modalTitle.textContent = "送出銷假申請";
      const expDateText = targetReq ? LeaveEngine.checkCancelLeaveExpiry(targetReq).expiryDateStr : "";
      modalPrompt.innerHTML = `請假單 <strong>${esc(requestId)}</strong> 已核准。<br>送出銷假申請後需經主管/人資審核，審核通過將<strong>全數退還已扣除之假別額度</strong>。<br><span style="font-size: 0.8rem; color: var(--text-muted);"><i class="fa-solid fa-circle-info"></i> 銷假時效說明：請假日期後 7 天即失效${expDateText ? ` (本單時限至 <strong>${esc(expDateText)}</strong>)` : ""}。</span>`;
    }

    document.getElementById("cancelModal").classList.add("active");
  },

  async executeCancelLeave() {
    if (this.state.isSubmitting) return;
    if (!this.state.activeActionItem) return;
    const { requestId } = this.state.activeActionItem;
    const user = this.state.currentUser;

    const targetReq = (this.state.requests || []).find(r => r.id === requestId);
    if (targetReq && targetReq.status === "APPROVED") {
      const expiryInfo = LeaveEngine.checkCancelLeaveExpiry(targetReq);
      if (expiryInfo.isExpired) {
        this.showToast(`⚠️ 請假單 ${requestId} 已超過請假日期後 7 天銷假時限，無法銷假！`, "error");
        return;
      }
    }

    const reason = document.getElementById("cancelReasonInput").value.trim();

    if (!reason) {
      this.showToast("請填寫撤銷/銷假事由說明！", "error");
      return;
    }

    const btn = document.getElementById("btnConfirmCancel");
    this.state.isSubmitting = true;
    if (btn) {
      btn.disabled = true;
      btn.classList.add("btn-loading");
      btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 處理中...`;
    }

    try {
      const res = await ApiService.cancelLeave({
        requestId,
        userId: user.id,
        cancelReason: reason
      });

      if (res.success) {
        this.showToast(res.message, "success");
        this.closeModal("cancelModal");
        await this.loadData(user.id);
        this.renderDashboard();
      } else {
        this.showToast(res.message, "error");
      }
    } catch (err) {
      console.error("執行撤銷銷假例外:", err);
      this.showToast("撤銷銷假失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("btn-loading");
        btn.innerHTML = `確認執行`;
      }
    }
  },
});
