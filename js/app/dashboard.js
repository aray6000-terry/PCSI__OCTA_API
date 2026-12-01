/**
 * 主應用程式 — 差勤儀表板
 */

Object.assign(App, {
  /**
   * 1. 渲染儀表板 (Dashboard)
   */
  renderDashboard() {
    const user = this.state.currentUser;
    const year = SYSTEM_CONFIG.CURRENT_YEAR;

    // 超級使用者 / 管理者：帳號權限捷徑卡
    const shortcut = document.getElementById("superAdminShortcut");
    if (shortcut) {
      const show = this.canManageAccounts(user);
      shortcut.style.display = show ? "flex" : "none";
      if (show) {
        const all = this.state.users || [];
        const disabled = all.filter(u => u.status === "disabled").length;
        const neverLogin = all.filter(u => u.status !== "disabled" && !u.last_login_at).length;
        const sum = document.getElementById("superAdminShortcutSummary");
        if (sum) sum.textContent = `已開通 ${all.length - disabled} 人` + (disabled ? `、停用 ${disabled} 人` : "") + (neverLogin ? `、${neverLogin} 人尚未登入過` : "");
      }
    }
    
    // 渲染勞基法【歷年制】特休標準提示條 (每年 1/1 重新起算)
    const hireDate = user.hire_date ? LeaveEngine.formatDateOnly(user.hire_date) : "2024-03-01";
    const stat = LeaveEngine.calculateStatutoryAnnualLeave(hireDate, year);
    const hireEl = document.getElementById("dashboardHireDate");
    const statDaysEl = document.getElementById("dashboardStatutoryDays");
    const badgeEl = document.getElementById("seniorityBadge");
    const descEl = document.getElementById("statutoryDescText");

    if (hireEl) hireEl.textContent = hireDate;
    if (badgeEl) badgeEl.textContent = `年資：${stat.seniorityText || "計算中"}`;
    if (descEl) descEl.textContent = `【${year} 歷年制核算】${stat.description} · 年度未休畢特休將於結算時轉發薪資抵銷。`;

    // 假別額度卡片渲染 (相容 user_id / 年度型態與中英文假別代碼)
    const userBalances = this.state.balances.filter(b => 
      String(b.user_id || "").trim().toUpperCase() === String(user.id || "").trim().toUpperCase() && 
      parseInt(b.year, 10) === parseInt(year, 10)
    );
    const balanceGrid = document.getElementById("balanceCardsGrid");
    balanceGrid.innerHTML = "";

    // 同步更新上方橫幅特休法定時數 (若 leave_balances 有實際同步額度則優先對應)
    const annualBal = userBalances.find(b => {
      const bType = String(b.leave_type_id || "").trim().toUpperCase();
      return bType === "ANNUAL" || bType === "特休" || bType === "特休假";
    });
    if (statDaysEl) {
      if (annualBal && annualBal.total_hours > 0) {
        statDaysEl.textContent = `${(annualBal.total_hours / 8).toFixed(1).replace(/\.0$/, "")} 天 (${annualBal.total_hours}h)`;
      } else {
        statDaysEl.textContent = `${stat.days} 天 (${stat.hours}h)`;
      }
    }

    const priorityTypes = ["ANNUAL", "COMP", "PERSONAL", "SICK"];
    priorityTypes.forEach(typeId => {
      const typeDef = SYSTEM_CONFIG.LEAVE_TYPES.find(t => t.id === typeId) || { name: typeId, color: "#4f46e5" };
      let bal = userBalances.find(b => {
        const bType = String(b.leave_type_id || "").trim().toUpperCase();
        return bType === typeId || bType === String(typeDef.name).trim().toUpperCase() ||
          (typeId === "ANNUAL" && (bType === "特休" || bType === "特休假")) ||
          (typeId === "COMP" && (bType === "補休" || bType === "補休假")) ||
          (typeId === "PERSONAL" && (bType === "事假")) ||
          (typeId === "SICK" && (bType === "病假"));
      });
      if (!bal) {
        bal = { total_hours: 0, used_hours: 0, pending_hours: 0 };
      }

      const total = Number(bal.total_hours) || 0;
      const used = Number(bal.used_hours) || 0;
      const pending = Number(bal.pending_hours) || 0;
      // 若 leave_balances 有設定總額度 (例如事假 112h, 病假 240h)，如實對應呈現額度與剩餘；若總額度為 0 則顯示無限制
      const isExempt = (total === 0 && (typeId === "PERSONAL" || typeId === "SICK")) || ["MARRIAGE","BEREAVEMENT","MATERNITY","PATERNITY","MENSTRUAL"].indexOf(typeId) !== -1;
      const remaining = isExempt ? "不限" : Math.max(0, total - used - pending);
      const usedPercent = (!isExempt && total > 0) ? Math.min(100, Math.round(((used + pending) / total) * 100)) : (total === 0 ? 0 : 100);
      const strokeDash = isExempt ? "100, 100" : `${usedPercent}, 100`;

      const card = document.createElement("div");
      card.className = "balance-card";
      card.innerHTML = `
        <div class="balance-card-header">
          <span class="balance-card-title">
            <span class="type-indicator-pill" style="background-color: ${esc(typeDef.color)};"></span>
            ${esc(typeDef.name)}
          </span>
          <span class="badge ${esc(typeDef.badgeClass || 'badge-blue')}">${(typeDef.id === 'SICK' || typeDef.isPaid === 'HALF' || typeDef.payRate === 0.5) ? '支半薪' : (typeDef.isPaid ? '有薪假' : '不支薪')}</span>
        </div>
        <div class="balance-ring-wrap">
          <div class="balance-nums">
            <div>
              <span class="balance-rem-big" style="${isExempt ? 'font-size: 1.8rem;' : ''}">${esc(remaining)}</span>
              ${!isExempt ? '<span class="balance-unit">小時</span>' : ''}
            </div>
            <span class="balance-rem-label">${isExempt ? '依需求申請 (無上限)' : '剩餘可用額度'}</span>
          </div>
          <svg viewBox="0 0 36 36" class="circular-chart" style="color: ${esc(typeDef.color)};">
            <path class="circle-bg" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
            <path class="circle" stroke="${esc(typeDef.color)}" stroke-dasharray="${esc(strokeDash)}" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
          </svg>
        </div>
        <div class="balance-card-breakdown">
          <div class="breakdown-item">${isExempt ? '額度限制: <strong>無限制</strong>' : `總額度: <strong>${esc(total)}</strong>h`}</div>
          <div class="breakdown-item">已使用: <strong>${esc(used)}</strong>h</div>
          <div class="breakdown-item" style="color: #b45309;">審核鎖定: <strong>${esc(pending)}</strong>h</div>
        </div>
      `;
      balanceGrid.appendChild(card);
    });

    // 渲染我的差勤請假紀錄表
    const myRequests = this.state.requests.filter(r => r.user_id === user.id);
    const tableBody = document.getElementById("myRequestsTableBody");
    tableBody.innerHTML = "";

    if (myRequests.length === 0) {
      tableBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 24px;">尚無任何差勤申請紀錄</td></tr>`;
    } else {
      myRequests.forEach(req => {
        const typeDef = SYSTEM_CONFIG.LEAVE_TYPES.find(t => t.id === req.leave_type_id) || { name: req.leave_type_id };
        const statusBadge = this.getStatusBadgeHtml(req.status, req.current_step);

        let actionBtn = "";
        if (req.status === "PENDING") {
          actionBtn = `<button class="btn btn-sm btn-secondary" style="color: var(--danger);" onclick="App.handleCancelClick(${jsArg(req.id)}, 'PENDING')">
            <i class="fa-solid fa-xmark"></i> 撤銷
          </button>`;
        } else if (req.status === "APPROVED") {
          const expiryInfo = LeaveEngine.checkCancelLeaveExpiry(req);
          if (expiryInfo.isExpired) {
            actionBtn = `<button class="btn btn-sm btn-secondary" disabled title="已超過請假日期後 7 天銷假時限 (時限至 ${esc(expiryInfo.expiryDateStr)} 截止)" style="opacity: 0.5; cursor: not-allowed; font-size: 0.78rem;">
              <i class="fa-solid fa-clock-rotate-left"></i> 銷假逾期
            </button>`;
          } else {
            actionBtn = `<button class="btn btn-sm btn-secondary" style="color: var(--purple);" title="請假日期後 7 天內可銷假 (時限至 ${esc(expiryInfo.expiryDateStr)} 截止)" onclick="App.handleCancelClick(${jsArg(req.id)}, 'APPROVED')">
              <i class="fa-solid fa-arrow-rotate-left"></i> 銷假
            </button>`;
          }
        } else {
          actionBtn = `<span style="font-size: 0.8rem; color: var(--text-muted);">-</span>`;
        }

        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td><strong style="color: var(--primary); font-family: 'JetBrains Mono';">${esc(req.id)}</strong></td>
          <td><span class="badge ${esc(typeDef.badgeClass || 'badge-blue')}">${esc(typeDef.name)}</span></td>
          <td>
            <div style="font-weight: 500;">${esc(req.start_time)}</div>
            <div style="font-size: 0.8rem; color: var(--text-muted);">至 ${esc(req.end_time)}</div>
          </td>
          <td><strong style="color: var(--text-main);">${esc(req.total_hours)}</strong> 小時</td>
          <td>${statusBadge}</td>
          <td>${actionBtn}</td>
        `;
        tableBody.appendChild(tr);
      });
    }

    // 渲染補休存摺摘要
    const compBal = userBalances.find(b => {
      const bType = String(b.leave_type_id || "").trim().toUpperCase();
      return bType === "COMP" || bType === "補休" || bType === "補休假";
    }) || { total_hours: 0, used_hours: 0, pending_hours: 0 };
    const compRemaining = Math.max(0, compBal.total_hours - compBal.used_hours - compBal.pending_hours);
    const compSummaryBox = document.getElementById("compWalletSummaryBox");
    compSummaryBox.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <span style="color: var(--text-muted);">目前可用補休時數：</span>
        <strong style="font-size: 1.35rem; color: var(--success); font-family: 'JetBrains Mono';">${esc(compRemaining)} 小時</strong>
      </div>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 0.8rem; background: #fafafa; padding: 10px; border-radius: var(--radius-sm);">
        <div>累積取得：<strong>${esc(compBal.total_hours)}</strong> h</div>
        <div>已請休：<strong>${esc(compBal.used_hours)}</strong> h</div>
      </div>
    `;

    // 檢查主管待審核警示
    this.checkManagerAlert();
  },
});
