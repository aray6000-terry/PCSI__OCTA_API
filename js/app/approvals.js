/**
 * 主應用程式 — 簽核中心：待簽清單、單張 / 批次簽核、狀態標籤、待簽數量提示
 */

Object.assign(App, {
  /**
   * 4. 渲染審核中心 (Approval Center)
   */
  renderApprovalsView() {
    const user = this.state.currentUser;
    const isManager = LeaveEngine.isUserManager(user);
    const isAdmin = LeaveEngine.isUserAdmin(user);

    // 依權限過濾待審清單
    const { leaves: pendingLeaves, cancels: pendingCancels, overtimes: pendingOvertimes } = this.getPendingApprovals();

    // 更新各 Tab 數量徽章
    document.getElementById("countPendingLeaves").textContent = pendingLeaves.length;
    document.getElementById("countPendingCancels").textContent = pendingCancels.length;
    document.getElementById("countPendingOvertimes").textContent = pendingOvertimes.length;

    // 渲染當前 Tab 內容 (切換頁籤或重新整理時清除勾選)
    const thead = document.getElementById("approvalTableHead");
    const tbody = document.getElementById("approvalTableBody");
    tbody.innerHTML = "";
    this.onBulkRowToggle();

    if (this.state.approvalTab === "leaves") {
      thead.innerHTML = `
        <tr>
          <th class="bulk-col"><input type="checkbox" class="bulk-check" id="bulkSelectAll" title="全選" onchange="App.toggleBulkSelectAll(this.checked)"></th>
          <th>單號</th>
          <th>申請人</th>
          <th>假別</th>
          <th>請假區間</th>
          <th>工時</th>
          <th>事由</th>
          <th>審核階層</th>
          <th>動作</th>
        </tr>
      `;

      if (pendingLeaves.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--text-muted); padding: 32px;">目前無任何待審核之請假申請單 🎉</td></tr>`;
      } else {
        pendingLeaves.forEach(req => {
          const applicant = this.state.users.find(u => u.id === req.user_id) || { name: req.user_id, department_name: "" };
          const typeDef = SYSTEM_CONFIG.LEAVE_TYPES.find(t => t.id === req.leave_type_id) || { name: req.leave_type_id };
          const stepBadge = req.current_step === "HR" 
            ? `<span class="badge badge-purple"><i class="fa-solid fa-user-shield"></i> HR 複核 (第2階)</span>` 
            : `<span class="badge badge-blue"><i class="fa-solid fa-user-tie"></i> 主管初審 (第1階)</span>`;

          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td class="bulk-col"><input type="checkbox" class="bulk-check bulk-row" data-type="LEAVE" data-id="${esc(req.id)}" onchange="App.onBulkRowToggle()"></td>
            <td><strong>${esc(req.id)}</strong></td>
            <td>
              <strong>${esc(applicant.name)}</strong>
              <div style="font-size: 0.75rem; color: var(--text-muted);">${esc(applicant.department_name)}</div>
            </td>
            <td><span class="badge ${esc(typeDef.badgeClass || 'badge-blue')}">${esc(typeDef.name)}</span></td>
            <td style="font-size: 0.8rem;">
              <div>${esc(req.start_time)}</div>
              <div>至 ${esc(req.end_time)}</div>
            </td>
            <td><strong style="font-family: 'JetBrains Mono'; color: var(--primary);">${esc(req.total_hours)}</strong> h</td>
            <td style="max-width: 180px; font-size: 0.82rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${esc(req.reason)}">${esc(req.reason)}</td>
            <td>${stepBadge}</td>
            <td>
              <button class="btn btn-sm btn-primary" onclick="App.openApprovalModal('LEAVE', ${jsArg(req.id)})">
                <i class="fa-solid fa-pen-to-square"></i> 簽核
              </button>
            </td>
          `;
          tbody.appendChild(tr);
        });
      }
    } else if (this.state.approvalTab === "cancels") {
      thead.innerHTML = `
        <tr>
          <th class="bulk-col"><input type="checkbox" class="bulk-check" id="bulkSelectAll" title="全選" onchange="App.toggleBulkSelectAll(this.checked)"></th>
          <th>單號</th>
          <th>申請人</th>
          <th>假別</th>
          <th>原請假區間</th>
          <th>需退還時數</th>
          <th>銷假事由</th>
          <th>動作</th>
        </tr>
      `;

      if (pendingCancels.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--text-muted); padding: 32px;">目前無任何待審核之銷假申請單</td></tr>`;
      } else {
        pendingCancels.forEach(req => {
          const applicant = this.state.users.find(u => u.id === req.user_id) || { name: req.user_id, department_name: "" };
          const typeDef = SYSTEM_CONFIG.LEAVE_TYPES.find(t => t.id === req.leave_type_id) || { name: req.leave_type_id };

          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td class="bulk-col"><input type="checkbox" class="bulk-check bulk-row" data-type="CANCEL_LEAVE" data-id="${esc(req.id)}" onchange="App.onBulkRowToggle()"></td>
            <td><strong>${esc(req.id)}</strong></td>
            <td><strong>${esc(applicant.name)}</strong> (${esc(applicant.department_name)})</td>
            <td><span class="badge ${esc(typeDef.badgeClass || 'badge-blue')}">${esc(typeDef.name)}</span></td>
            <td style="font-size: 0.8rem;">${esc(req.start_time)} ~ ${esc(req.end_time)}</td>
            <td><strong style="color: var(--success); font-family: 'JetBrains Mono';">${esc(req.total_hours)}</strong> h</td>
            <td>${esc(req.reason)}</td>
            <td>
              <button class="btn btn-sm btn-primary" onclick="App.openApprovalModal('CANCEL_LEAVE', ${jsArg(req.id)})">
                <i class="fa-solid fa-rotate-left"></i> 審核銷假
              </button>
            </td>
          `;
          tbody.appendChild(tr);
        });
      }
    } else if (this.state.approvalTab === "overtimes") {
      thead.innerHTML = `
        <tr>
          <th class="bulk-col"><input type="checkbox" class="bulk-check" id="bulkSelectAll" title="全選" onchange="App.toggleBulkSelectAll(this.checked)"></th>
          <th>單號</th>
          <th>申報人</th>
          <th>加班日期</th>
          <th>時段</th>
          <th>工時</th>
          <th>換算補休</th>
          <th>事由</th>
          <th>動作</th>
        </tr>
      `;

      if (pendingOvertimes.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--text-muted); padding: 32px;">目前無任何待審核之加班申報單</td></tr>`;
      } else {
        pendingOvertimes.forEach(ot => {
          const applicant = this.state.users.find(u => u.id === ot.user_id) || { name: ot.user_id, department_name: "" };

          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td class="bulk-col"><input type="checkbox" class="bulk-check bulk-row" data-type="OVERTIME" data-id="${esc(ot.id)}" onchange="App.onBulkRowToggle()"></td>
            <td><strong>${esc(ot.id)}</strong></td>
            <td><strong>${esc(applicant.name)}</strong> (${esc(applicant.department_name)})</td>
            <td>${esc(ot.date)}</td>
            <td>${esc(LeaveEngine.formatTimeOnly(ot.start_time))} ~ ${esc(LeaveEngine.formatTimeOnly(ot.end_time))}</td>
            <td><strong>${esc(ot.hours)}</strong> h</td>
            <td><strong style="color: var(--success); font-family: 'JetBrains Mono';">+${esc(ot.comp_hours)}</strong> h</td>
            <td>${esc(ot.reason)}</td>
            <td>
              <button class="btn btn-sm btn-primary" onclick="App.openApprovalModal('OVERTIME', ${jsArg(ot.id)})">
                <i class="fa-solid fa-check"></i> 審核加班
              </button>
            </td>
          `;
          tbody.appendChild(tr);
        });
      }
    } else if (this.state.approvalTab === "history") {
      thead.innerHTML = `
        <tr>
          <th>歷程編號</th>
          <th>關聯單號</th>
          <th>申請人</th>
          <th>類型</th>
          <th>審核人</th>
          <th>審核身分</th>
          <th>決議</th>
          <th>簽核意見 / 退回理由</th>
          <th>簽核時間</th>
        </tr>
      `;

      // 依身分權限過濾歷程：一般員工只能看自己相關的，主管可看自己與下屬的，管理者可看全部
      const visibleLogs = this.state.logs.filter(log => {
        if (isAdmin) return true;

        // 找出關聯申請人 ID
        let applicantId = null;
        if (log.request_type === "OVERTIME") {
          const ot = this.state.overtimes.find(o => o.id === log.request_id);
          if (ot) applicantId = ot.user_id;
        } else {
          const req = this.state.requests.find(r => r.id === log.request_id);
          if (req) applicantId = req.user_id;
        }

        const isApplicantSelf = (applicantId === user.id);
        const isApproverSelf = (log.approver_id === user.id);

        if (isApplicantSelf || isApproverSelf) return true;

        if (user.role === "Manager") {
          const applicant = this.state.users.find(u => u.id === applicantId);
          if (applicant && applicant.manager_id === user.id) return true;
        }

        return false;
      });

      // 簽核歷史歷程排序：由最新的排在最上面 (新到舊降序排列)
      visibleLogs.sort((a, b) => {
        const timeA = new Date(a.acted_at || a.created_at || 0).getTime();
        const timeB = new Date(b.acted_at || b.created_at || 0).getTime();
        if (timeB !== timeA) return timeB - timeA;
        return String(b.id || "").localeCompare(String(a.id || ""));
      });

      if (visibleLogs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--text-muted); padding: 32px;">目前無符合權限之簽核歷史歷程</td></tr>`;
      } else {
        visibleLogs.forEach(log => {
          let applicant = null;
          if (log.request_type === "OVERTIME") {
            const ot = this.state.overtimes.find(o => o.id === log.request_id);
            if (ot) applicant = this.state.users.find(u => u.id === ot.user_id);
          } else {
            const req = this.state.requests.find(r => r.id === log.request_id);
            if (req) applicant = this.state.users.find(u => u.id === req.user_id);
          }
          const applicantName = applicant ? `${applicant.name} (${applicant.department_name})` : '--';

          const approver = this.state.users.find(u => u.id === log.approver_id) || { name: log.approver_id };
          let approverRoleText = log.approver_role || "--";
          if (log.approver_role === "Applicant" || log.status === "PENDING" || log.status === "APPLIED") {
            approverRoleText = "申請同仁 (本人)";
          }

          let statusBadge = "";
          if (log.status === "APPROVED") {
            statusBadge = `<span class="badge badge-approved">核准 APPROVED</span>`;
          } else if (log.status === "REJECTED") {
            statusBadge = `<span class="badge badge-rejected">退回 REJECTED</span>`;
          } else if (log.status === "PENDING" || log.status === "APPLIED") {
            statusBadge = `<span class="badge badge-pending">申請送出 PENDING</span>`;
          } else if (log.status === "CANCEL_PENDING") {
            statusBadge = `<span class="badge badge-cancel-pending">銷假申請 CANCEL</span>`;
          } else if (log.status === "CANCELLED") {
            statusBadge = `<span class="badge badge-cancelled">已撤銷 CANCELLED</span>`;
          } else {
            statusBadge = `<span class="badge badge-blue">${esc(log.status)}</span>`;
          }

          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td><span style="font-size: 0.78rem; color: var(--text-sub); font-family: 'JetBrains Mono', monospace;">${esc(log.id)}</span></td>
            <td><strong style="color: var(--primary); font-family: 'JetBrains Mono', monospace;">${esc(log.request_id)}</strong></td>
            <td><strong>${esc(applicantName)}</strong></td>
            <td><span class="badge badge-blue">${esc(log.request_type)}</span></td>
            <td><strong>${esc(approver.name)}</strong></td>
            <td><span style="font-size: 0.8rem; color: var(--text-muted);">${esc(approverRoleText)}</span></td>
            <td>${statusBadge}</td>
            <td style="font-size: 0.82rem;">${esc(log.comment || '--')}</td>
            <td style="font-size: 0.78rem; color: var(--text-muted); font-family: 'JetBrains Mono', monospace;">${esc(log.acted_at)}</td>
          `;
          tbody.appendChild(tr);
        });
      }
    }
  },

  /**
   * 批次簽核：勾選狀態
   */
  getBulkSelection() {
    return Array.from(document.querySelectorAll("#approvalTableBody .bulk-row:checked"))
      .map(cb => ({ type: cb.dataset.type, id: cb.dataset.id }));
  },

  onBulkRowToggle() {
    const rows = Array.from(document.querySelectorAll("#approvalTableBody .bulk-row"));
    const selected = rows.filter(cb => cb.checked);
    rows.forEach(cb => { const tr = cb.closest("tr"); if (tr) tr.classList.toggle("bulk-selected", cb.checked); });
    const bar = document.getElementById("bulkApprovalBar");
    const countEl = document.getElementById("bulkSelectedCount");
    if (countEl) countEl.textContent = selected.length;
    if (bar) bar.style.display = selected.length > 0 ? "flex" : "none";
    const all = document.getElementById("bulkSelectAll");
    if (all) {
      all.checked = rows.length > 0 && selected.length === rows.length;
      all.indeterminate = selected.length > 0 && selected.length < rows.length;
    }
  },

  toggleBulkSelectAll(checked) {
    document.querySelectorAll("#approvalTableBody .bulk-row").forEach(cb => { cb.checked = checked; });
    this.onBulkRowToggle();
  },

  clearBulkSelection() {
    this.toggleBulkSelectAll(false);
    const c = document.getElementById("bulkComment");
    if (c) c.value = "";
  },

  /**
   * 批次核准 / 退回：優先使用後端 batchReview 一次送出；舊版後端則自動改為逐張送出
   */
  async submitBulkApproval(isApprove) {
    if (this.state.isSubmitting) return;
    const items = this.getBulkSelection();
    if (!items.length) {
      this.showToast("請先勾選要簽核的單據。", "warning");
      return;
    }
    const commentEl = document.getElementById("bulkComment");
    const comment = commentEl ? commentEl.value.trim() : "";
    if (!isApprove && !comment) {
      this.showToast("批次退回時必須填寫退回原因！", "error");
      if (commentEl) commentEl.focus();
      return;
    }
    if (!confirm(`確定要${isApprove ? "核准" : "退回"}已勾選的 ${items.length} 張單據嗎？`)) return;

    const user = this.state.currentUser;
    const btnA = document.getElementById("btnBulkApprove");
    const btnR = document.getElementById("btnBulkReject");
    const activeBtn = isApprove ? btnA : btnR;
    const originalHtml = activeBtn ? activeBtn.innerHTML : "";
    this.state.isSubmitting = true;
    if (btnA) btnA.disabled = true;
    if (btnR) btnR.disabled = true;
    if (activeBtn) activeBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 處理中 (${items.length} 張)...`;

    let results = [];
    try {
      const res = await ApiService.callApi("batchReview", {
        items, decision: isApprove ? "APPROVED" : "REJECTED", approverId: user.id, comment
      });
      if (res && Array.isArray(res.results)) {
        results = res.results;
      } else if (res && typeof res.message === "string" && /Action not supported|Mock 不支援|尚未支援此功能/.test(res.message)) {
        // 後端尚未更新：逐張送出
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (activeBtn) activeBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 處理中 ${i + 1}/${items.length}...`;
          let r;
          if (it.type === "OVERTIME") {
            r = await ApiService.reviewOvertime({ overtimeId: it.id, approverId: user.id, comment }, isApprove);
          } else {
            r = await ApiService.reviewLeave({ requestId: it.id, approverId: user.id, comment }, isApprove);
          }
          results.push({ id: it.id, success: !!(r && r.success), message: r ? r.message : "處理失敗" });
        }
      } else {
        this.showToast(res ? res.message : "批次簽核失敗", "error");
        return;
      }

      const ok = results.filter(r => r.success).length;
      const failed = results.filter(r => !r.success);
      if (failed.length === 0) {
        this.showToast(`已${isApprove ? "核准" : "退回"} ${ok} 張單據。`, "success");
      } else {
        this.showToast(`成功 ${ok} 張，失敗 ${failed.length} 張：` + failed.slice(0, 3).map(f => `${f.id}（${f.message}）`).join("；") + (failed.length > 3 ? "…" : ""), ok ? "warning" : "error");
      }
      if (commentEl) commentEl.value = "";
      await this.loadData(user.id);
      this.renderApprovalsView();
      this.updatePendingBadges();
    } catch (err) {
      console.error("批次簽核發生例外:", err);
      this.showToast("批次簽核失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (btnA) btnA.disabled = false;
      if (btnR) btnR.disabled = false;
      if (activeBtn) activeBtn.innerHTML = originalHtml;
    }
  },

  /**
   * 切換審核 Tab
   */
  switchApprovalTab(tabName, btnElem) {
    this.state.approvalTab = tabName;
    document.querySelectorAll(".approval-tabs .tab-btn").forEach(b => b.classList.remove("active"));
    if (btnElem) btnElem.classList.add("active");
    this.renderApprovalsView();
  },

  /**
   * 開啟審核確認彈窗
   */
  openApprovalModal(type, id) {
    this.state.activeActionItem = { type, id };
    const modalBody = document.getElementById("approvalModalBody");
    const modalTitle = document.getElementById("approvalModalTitle");

    if (type === "LEAVE" || type === "CANCEL_LEAVE") {
      const req = this.state.requests.find(r => r.id === id);
      if (!req) return;
      const applicant = this.state.users.find(u => u.id === req.user_id) || { name: req.user_id, department_name: "" };
      const typeDef = SYSTEM_CONFIG.LEAVE_TYPES.find(t => t.id === req.leave_type_id) || { name: req.leave_type_id };

      modalTitle.textContent = type === "LEAVE" ? "請假申請單簽核" : "銷假退還額度審核";
      modalBody.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: 14px; font-size: 0.9rem;">
          <div style="padding: 12px; background: #f8fafc; border-radius: var(--radius-md); display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
            <div>申請人員：<strong>${esc(applicant.name)}</strong> (${esc(applicant.department_name)})</div>
            <div>申請假別：<span class="badge ${esc(typeDef.badgeClass || 'badge-blue')}">${esc(typeDef.name)}</span></div>
            <div>請假起訖：<strong>${esc(req.start_time)}</strong> 至 <strong>${esc(req.end_time)}</strong></div>
            <div>扣除工時：<strong style="color: var(--primary); font-family: 'JetBrains Mono';">${esc(req.total_hours)} 小時</strong></div>
          </div>
          <div>
            <strong>事由說明：</strong>
            <p style="color: var(--text-muted); margin-top: 4px; background: #fafafa; padding: 8px 12px; border-radius: 6px;">${esc(req.reason || '無')}</p>
          </div>
          ${req.attachment_url ? `
            <div>
              <strong>附件證明：</strong>
              ${renderAttachmentHtml(req.attachment_url,
                `<i class="fa-solid fa-paperclip"></i> 查看證明文件 / 圖片連結`,
                "color: var(--primary); text-decoration: underline; margin-left: 8px;",
                "color: var(--text-muted); font-size: 0.85rem; margin-left: 8px;")}
            </div>
          ` : ''}
          <div class="form-group">
            <label class="form-label">簽核意見 / 退回原因 <span style="color: var(--danger); font-size: 0.75rem;">(若退回則必填)</span></label>
            <textarea class="form-control" id="approvalModalComment" rows="3" placeholder="請輸入審核意見 (如：准假、同意銷假、或退回之具體理由)..."></textarea>
          </div>
        </div>
      `;
    } else if (type === "OVERTIME") {
      const ot = this.state.overtimes.find(o => o.id === id);
      if (!ot) return;
      const applicant = this.state.users.find(u => u.id === ot.user_id) || { name: ot.user_id, department_name: "" };

      modalTitle.textContent = "加班申報與補休換算審核";
      modalBody.innerHTML = `
        <div style="display: flex; flex-direction: column; gap: 14px; font-size: 0.9rem;">
          <div style="padding: 12px; background: #f8fafc; border-radius: var(--radius-md); display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
            <div>申報人員：<strong>${esc(applicant.name)}</strong> (${esc(applicant.department_name)})</div>
            <div>加班日期：<strong>${esc(ot.date)}</strong></div>
            <div>加班時段：<strong>${esc(LeaveEngine.formatTimeOnly(ot.start_time))} ~ ${esc(LeaveEngine.formatTimeOnly(ot.end_time))}</strong></div>
            <div>申報工時：<strong>${esc(ot.hours)} 小時</strong></div>
            <div>換算倍率：<strong>${esc(ot.comp_rate)}x</strong></div>
            <div>發放補休：<strong style="color: var(--success); font-family: 'JetBrains Mono';">+${esc(ot.comp_hours)} 小時</strong></div>
          </div>
          <div>
            <strong>加班工作內容：</strong>
            <p style="color: var(--text-muted); margin-top: 4px; background: #fafafa; padding: 8px 12px; border-radius: 6px;">${esc(ot.reason || '無')}</p>
          </div>
          <div class="form-group">
            <label class="form-label">簽核意見 / 退回原因</label>
            <textarea class="form-control" id="approvalModalComment" rows="3" placeholder="請輸入審核意見..."></textarea>
          </div>
        </div>
      `;
    }

    document.getElementById("approvalModal").classList.add("active");
  },

  /**
   * 執行審核動作 (同意 / 退回，支援按鍵防連點)
   */
  async submitApprovalAction(isApprove) {
    if (this.state.isSubmitting) return;
    if (!this.state.activeActionItem) return;
    const { type, id } = this.state.activeActionItem;
    const comment = document.getElementById("approvalModalComment").value.trim();
    const user = this.state.currentUser;

    if (!isApprove && !comment) {
      this.showToast("退回申請時必須填寫退回原因！", "error");
      return;
    }

    const btnApprove = document.getElementById("btnModalApprove");
    const btnReject = document.getElementById("btnModalReject");
    this.state.isSubmitting = true;
    if (btnApprove) btnApprove.disabled = true;
    if (btnReject) btnReject.disabled = true;

    const activeBtn = isApprove ? btnApprove : btnReject;
    const originalHtml = activeBtn ? activeBtn.innerHTML : "";
    if (activeBtn) {
      activeBtn.classList.add("btn-loading");
      activeBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 審核處理中...`;
    }

    try {
      let res = null;
      if (type === "LEAVE" || type === "CANCEL_LEAVE") {
        res = await ApiService.reviewLeave({ requestId: id, approverId: user.id, comment }, isApprove);
      } else if (type === "OVERTIME") {
        res = await ApiService.reviewOvertime({ overtimeId: id, approverId: user.id, comment }, isApprove);
      }

      if (res && res.success) {
        this.showToast(res.message, "success");
        this.closeModal("approvalModal");
        await this.loadData(user.id);
        this.renderApprovalsView();
        this.updatePendingBadges();
      } else {
        this.showToast(res ? res.message : "操作失敗", "error");
      }
    } catch (err) {
      console.error("審核操作發生例外:", err);
      this.showToast("審核處理失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (btnApprove) {
        btnApprove.disabled = false;
        btnApprove.classList.remove("btn-loading");
      }
      if (btnReject) {
        btnReject.disabled = false;
        btnReject.classList.remove("btn-loading");
      }
      if (activeBtn) {
        activeBtn.innerHTML = originalHtml;
      }
    }
  },

  /**
   * 工具：狀態標籤 HTML
   */
  getStatusBadgeHtml(status, step) {
    switch (status) {
      case "PENDING":
        return step === "HR" 
          ? `<span class="badge badge-pending"><i class="fa-solid fa-hourglass-half"></i> HR 複核中</span>` 
          : `<span class="badge badge-pending"><i class="fa-solid fa-hourglass-half"></i> 主管審核中</span>`;
      case "APPROVED":
        return `<span class="badge badge-approved"><i class="fa-solid fa-circle-check"></i> 已核准</span>`;
      case "REJECTED":
        return `<span class="badge badge-rejected"><i class="fa-solid fa-circle-xmark"></i> 已退回</span>`;
      case "CANCELLED":
        return `<span class="badge badge-cancelled"><i class="fa-solid fa-ban"></i> 已撤銷</span>`;
      case "CANCEL_PENDING":
        return `<span class="badge badge-cancel-pending"><i class="fa-solid fa-rotate-left"></i> 銷假審核中</span>`;
      case "CANCEL_APPROVED":
        return `<span class="badge badge-slate"><i class="fa-solid fa-check-double"></i> 銷假完成 (已退額)</span>`;
      default:
        return `<span class="badge badge-slate">${esc(status)}</span>`;
    }
  },

  /**
   * 目前登入者可以簽核的待簽單 (簽核中心清單、選單徽章、主管提醒橫幅共用同一套判斷)
   *  - 一般同仁不能簽自己的單；主管本人 (沒有上層主管或主管是自己) 可自核；Admin / HR 可簽全部
   *  - 請假單第二階 (HR) 僅限 Admin / HR
   */
  getPendingApprovals() {
    const user = this.state.currentUser;
    const isAdmin = LeaveEngine.isUserAdmin(user);
    const canReviewApplicant = applicantId => {
      const applicant = this.state.users.find(u => u.id === applicantId);
      const isSelf = (applicantId === user.id);
      const isSelfManager = (applicant && (applicant.manager_id === user.id || !applicant.manager_id));
      if (isSelf && !isSelfManager && !isAdmin) return false;
      return !!((applicant && (applicant.manager_id === user.id || (isSelf && isSelfManager))) || isAdmin);
    };
    return {
      leaves: this.state.requests.filter(r => r.status === "PENDING" &&
        (r.current_step === "MANAGER" ? canReviewApplicant(r.user_id) : r.current_step === "HR" && isAdmin)),
      cancels: this.state.requests.filter(r => r.status === "CANCEL_PENDING" && canReviewApplicant(r.user_id)),
      overtimes: this.state.overtimes.filter(o => o.status === "PENDING" && canReviewApplicant(o.user_id))
    };
  },

  pendingApprovalCount() {
    const p = this.getPendingApprovals();
    return p.leaves.length + p.cancels.length + p.overtimes.length;
  },

  /**
   * 工具：主管警示橫幅
   */
  checkManagerAlert() {
    const user = this.state.currentUser;
    const isManager = LeaveEngine.isUserManager(user);
    const isAdmin = LeaveEngine.isUserAdmin(user);
    const count = this.pendingApprovalCount();

    const banner = document.getElementById("managerAlertBanner");
    if ((isManager || isAdmin) && count > 0) {
      banner.style.display = "flex";
      document.getElementById("bannerPendingCount").textContent = count;
    } else {
      banner.style.display = "none";
    }
  },

  updatePendingBadges() {
    const user = this.state.currentUser;
    const isManager = LeaveEngine.isUserManager(user);
    const isAdmin = LeaveEngine.isUserAdmin(user);
    const count = this.pendingApprovalCount();

    const badge = document.getElementById("pendingApprovalBadge");
    if ((isManager || isAdmin) && count > 0) {
      badge.style.display = "inline-block";
      badge.textContent = count;
    } else {
      badge.style.display = "none";
    }

    // 依權限顯示選單：出勤總覽 / 打卡地點 (主管、人資、管理者)、帳號權限、人事差勤 (HR / Admin)、
    // 資料庫串接設定與側欄設定按鈕 (僅最高管理者)
    const showIf = (id, visible, display = "flex") => {
      const el = document.getElementById(id);
      if (el) el.style.display = visible ? display : "none";
    };
    showIf("navAttendanceBoard", this.canManageLocations(user));
    showIf("navWorkLocations", this.canManageLocations(user));
    showIf("navAccounts", this.canManageAccounts(user));
    showIf("navHrManagement", LeaveEngine.isUserAdmin(user));
    showIf("navSystemSettings", LeaveEngine.isSystemAdmin(user));
    showIf("sidebarSettingsBtn", LeaveEngine.isSystemAdmin(user), "inline-flex");
  },
});
