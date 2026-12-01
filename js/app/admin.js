/**
 * 主應用程式 — 人事差勤與帳號權限管理：同仁、到職日、特休同步、帳號開通 / 停用
 */

Object.assign(App, {
  /**
   * 7. 人事差勤與特休管理 (HR Management) - HR 與最高管理者可存取 (純人事，無任何資料庫設定)
   */
  renderHrManagement() {
    const user = this.state.currentUser;
    const isHrOrAdmin = LeaveEngine.isUserAdmin(user);

    if (!isHrOrAdmin) {
      this.showToast("權限不足：人事差勤專區僅限人事 (HR) 與最高管理者存取！", "error");
      this.navigate("dashboard");
      return;
    }

    // 渲染全員到職日與特休列表
    const tbody = document.getElementById("employeeSeniorityTableBody");
    if (!tbody) return;
    tbody.innerHTML = "";

    const year = SYSTEM_CONFIG.CURRENT_YEAR || 2026;
    const isAdmin = LeaveEngine.isUserAdmin(user);

    this.state.users.forEach(u => {
      const hireDate = u.hire_date ? LeaveEngine.formatDateOnly(u.hire_date) : "2024-03-01";
      const stat = LeaveEngine.calculateStatutoryAnnualLeave(hireDate, year);
      const bal = this.state.balances.find(b => 
        String(b.user_id || "").trim().toUpperCase() === String(u.id || "").trim().toUpperCase() && 
        (b.leave_type_id === "ANNUAL" || b.leave_type_id === "特休" || b.leave_type_id === "特休假") && 
        parseInt(b.year, 10) === parseInt(year, 10)
      );
      const currentBalHours = bal ? bal.total_hours : 0;
      const usedHours = bal ? bal.used_hours : 0;
      const pendingHours = bal ? bal.pending_hours : 0;
      const unusedHours = Math.max(0, currentBalHours - usedHours - pendingHours);
      const isSynced = (currentBalHours === stat.hours);

      const encashmentHtml = unusedHours > 0 
        ? `<span class="badge badge-purple" style="font-size: 0.78rem;" title="勞基法第38條第4項：每年度終結未休天數，雇主應發給工資"><i class="fa-solid fa-coins"></i> 結算抵銷 ${esc(unusedHours)}h (${(unusedHours/8).toFixed(1)}天)</span>` 
        : `<span style="color: var(--text-muted); font-size: 0.78rem;"><i class="fa-solid fa-check"></i> 全數休畢</span>`;

      const isSelf = (u.id === user.id);
      const actionHtml = isSelf
        ? `<span style="font-size: 0.78rem; color: var(--text-muted); font-style: italic;"><i class="fa-solid fa-user-shield"></i> 當前登入者</span>`
        : `<button class="btn btn-sm btn-secondary" style="color: var(--danger); padding: 3px 8px; font-size: 0.78rem;" onclick="App.confirmDeleteUser(${jsArg(u.id)}, ${jsArg(u.name)})" title="刪除員工資料與假別額度">
            <i class="fa-solid fa-trash-can"></i> 刪除
          </button>`;

      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><strong style="color: var(--primary); font-family: 'JetBrains Mono';">${esc(u.id)}</strong></td>
        <td><strong class="name-cell" style="display: inline-block; min-width: 5.5em; white-space: nowrap; font-size: 0.92rem;">${esc(u.name)}</strong></td>
        <td>${esc(u.department_name || u.department_id)} · <span class="badge badge-blue">${esc(u.role)}</span></td>
        <td>
          <input type="date" class="form-control" style="width: 145px; padding: 4px 8px; font-size: 0.85rem;" value="${esc(hireDate)}" onchange="App.handleUserHireDateChange(${jsArg(u.id)}, this.value)" ${isAdmin ? '' : 'disabled'}>
        </td>
        <td><span class="badge" style="background: #f1f5f9; color: var(--text-main); font-weight: 600;">${esc(stat.seniorityText || "未滿半年")}</span></td>
        <td><strong style="color: #15803d; font-size: 0.95rem;">${esc(stat.days)}</strong> 天</td>
        <td>
          <span class="badge ${isSynced ? 'badge-approved' : 'badge-pending'}" title="${isSynced ? '已完成法定特休同步' : '待同步'}">
            <i class="fa-solid ${isSynced ? 'fa-check' : 'fa-triangle-exclamation'}"></i> ${esc(stat.hours)}h
          </span>
        </td>
        <td>${encashmentHtml}</td>
        <td>${actionHtml}</td>
      `;
      tbody.appendChild(tr);
    });
  },

  // ======================== 帳號權限管理 ========================
  canManageAccounts(user) {
    if (!user) return false;
    return !!user.isSuperAdmin || String(user.role || "").trim().toLowerCase() === "admin";
  },

  roleLabel(role) {
    return ({ Employee: "一般同仁", Manager: "部門主管", HR: "人資", Admin: "管理者" })[role] || role || "--";
  },

  async renderAccountsView() {
    const me = this.state.currentUser;
    if (!this.canManageAccounts(me)) return;
    const users = this.state.users || [];

    // 後端還是舊版時，不會回傳 Email / 帳號狀態：直接提示，不要每列都顯示「未設定」
    const backendReady = users.some(u => Object.prototype.hasOwnProperty.call(u, "email"));
    let notice = document.getElementById("accountsBackendNotice");
    if (!notice) {
      notice = document.createElement("div");
      notice.id = "accountsBackendNotice";
      notice.className = "accounts-backend-notice";
      const wrap = document.querySelector("#view-accounts > div");
      if (wrap) wrap.prepend(notice);
    }
    notice.hidden = backendReady;
    notice.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> 後端尚未更新（目前 ${esc(ApiService._remoteApiVersion || "舊版")}），所以看不到 Email 與帳號狀態，也還不能開通權限。請在 Apps Script 貼上最新的後端程式 (google-apps-script 資料夾) 後，到「部署 → 管理部署作業 → 編輯 → 版本選『新版本』→ 部署」。`;
    document.querySelectorAll("#grantAccessForm input, #grantAccessForm select, #grantAccessForm button").forEach(el => { el.disabled = !backendReady; });

    // 新增表單：直屬主管選單、預設到職日
    const mgrSel = document.getElementById("grantManager");
    if (mgrSel && !mgrSel.dataset.filled) {
      mgrSel.innerHTML = users.filter(u => u.status !== "disabled")
        .map(u => `<option value="${esc(u.id)}" ${u.id === me.id ? "selected" : ""}>${esc(u.name)}（${esc(u.department_name || "")}）</option>`).join("");
      mgrSel.dataset.filled = "1";
    }
    const hd = document.getElementById("grantHireDate");
    if (hd && !hd.value) hd.value = LeaveEngine.formatDateOnly(new Date());

    const q = (document.getElementById("accountsSearch") || {}).value || "";
    const kw = q.trim().toLowerCase();
    const list = users.filter(u => !kw || String(u.name || "").toLowerCase().includes(kw) || String(u.email || "").toLowerCase().includes(kw));
    const countEl = document.getElementById("accountsCount");
    if (countEl) countEl.textContent = users.length;

    const tbody = document.getElementById("accountsTableBody");
    if (!tbody) return;
    const roles = ["Employee", "Manager", "HR", "Admin"];
    tbody.innerHTML = list.map(u => {
      const isSelf = u.id === me.id;
      const disabled = u.status === "disabled";
      const roleCell = (isSelf || u.isSuperAdmin)
        ? `<span class="badge badge-blue">${esc(this.roleLabel(u.role))}</span>`
        : `<select class="form-control account-role-select" onchange="App.changeAccountRole(${jsArg(u.id)}, this.value, this)">` +
          roles.map(r => `<option value="${r}" ${u.role === r ? "selected" : ""}>${esc(this.roleLabel(r))}</option>`).join("") + `</select>`;
      const statusCell = disabled
        ? `<span class="badge badge-rejected">已停用</span>`
        : `<span class="badge badge-approved">啟用中</span>`;
      const actions = (isSelf || u.isSuperAdmin)
        ? `<span style="font-size: 0.78rem; color: var(--text-muted);">${isSelf ? "本人" : "超級使用者"}</span>`
        : `<button class="btn btn-sm btn-secondary" onclick="App.editAccountEmail(${jsArg(u.id)}, ${jsArg(u.email || "")}, ${jsArg(u.name)})"><i class="fa-solid fa-pen"></i> Email</button>
           <button class="btn btn-sm btn-secondary" style="color: ${disabled ? "var(--success, #16a34a)" : "var(--danger)"};" onclick="App.toggleAccountStatus(${jsArg(u.id)}, ${jsArg(u.name)}, ${disabled ? "true" : "false"})">
             <i class="fa-solid ${disabled ? "fa-user-check" : "fa-user-slash"}"></i> ${disabled ? "啟用" : "停用"}
           </button>`;
      return `<tr class="${disabled ? "account-row-disabled" : ""}">
        <td><strong>${esc(u.name)}</strong> ${u.isSuperAdmin ? `<span class="badge badge-super">超級使用者</span>` : ""}<br><span style="font-size: 0.75rem; color: var(--text-muted);">${esc(u.id)}</span></td>
        <td>${u.email ? esc(u.email) : (backendReady ? `<span style="color: var(--danger);">未設定</span>` : `<span style="color: var(--text-muted);">—</span>`)}</td>
        <td>${esc(u.department_name || "")}</td>
        <td>${roleCell}</td>
        <td>${statusCell}</td>
        <td style="font-size: 0.8rem;">${u.last_login_at ? esc(String(u.last_login_at).slice(0, 16)) : `<span style="color: var(--text-muted);">尚未登入</span>`}</td>
        <td style="white-space: nowrap;">${actions}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="7" style="text-align: center; color: var(--text-muted); padding: 24px;">找不到符合的帳號</td></tr>`;

  },

  async refreshAccounts(message) {
    if (message) this.showToast(message, "success");
    const mgrSel = document.getElementById("grantManager");
    if (mgrSel) delete mgrSel.dataset.filled;
    await this.loadData();
    this.renderAccountsView();
  },

  async handleGrantAccess(event) {
    if (event && event.preventDefault) event.preventDefault();
    if (this.state.isSubmitting) return;
    const email = document.getElementById("grantEmail").value.trim().toLowerCase();
    const name = document.getElementById("grantName").value.trim();
    if (!email || !name) return;
    const btn = document.getElementById("btnGrantAccess");
    this.state.isSubmitting = true;
    if (btn) { btn.disabled = true; btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 開通中...`; }
    try {
      const res = await ApiService.callApi("adminCreateUser", {
        email, name,
        department_name: document.getElementById("grantDept").value,
        role: document.getElementById("grantRole").value,
        manager_id: document.getElementById("grantManager").value,
        hire_date: document.getElementById("grantHireDate").value
      });
      if (res.success) {
        document.getElementById("grantEmail").value = "";
        document.getElementById("grantName").value = "";
        await this.refreshAccounts(res.message);
      } else {
        this.showToast(res.message, "error");
      }
    } catch (err) {
      this.showToast("開通失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (btn) { btn.disabled = false; btn.innerHTML = `<i class="fa-solid fa-user-check"></i> 開通權限`; }
    }
  },

  async changeAccountRole(userId, role, selectEl) {
    const u = (this.state.users || []).find(x => x.id === userId);
    if (!u) return;
    if (!confirm(`確定把 ${u.name} 的角色改為「${this.roleLabel(role)}」嗎？對方需要重新登入才會生效。`)) {
      if (selectEl) selectEl.value = u.role;
      return;
    }
    const res = await ApiService.callApi("adminUpdateUser", { id: userId, role });
    if (res.success) await this.refreshAccounts(`${u.name} 的角色已改為「${this.roleLabel(role)}」。`);
    else { this.showToast(res.message, "error"); if (selectEl) selectEl.value = u.role; }
  },

  async toggleAccountStatus(userId, name, enable) {
    const msg = enable ? `確定重新啟用 ${name} 的帳號嗎？` : `確定停用 ${name} 的帳號嗎？停用後對方會立即被登出，資料與紀錄都會保留。`;
    if (!confirm(msg)) return;
    const res = await ApiService.callApi("adminUpdateUser", { id: userId, status: enable ? "active" : "disabled" });
    if (res.success) await this.refreshAccounts(enable ? `已重新啟用 ${name}。` : `已停用 ${name}。`);
    else this.showToast(res.message, "error");
  },

  async editAccountEmail(userId, currentEmail, name) {
    const next = prompt(`請輸入 ${name} 的 Google 帳號 Email：`, currentEmail || "");
    if (next === null) return;
    const email = next.trim().toLowerCase();
    if (!email || email === String(currentEmail).toLowerCase()) return;
    const res = await ApiService.callApi("adminUpdateUser", { id: userId, email });
    if (res.success) await this.refreshAccounts(`${name} 的登入 Email 已改為 ${email}。`);
    else this.showToast(res.message, "error");
  },

  confirmDeleteUser(userId, userName) {
    this.state.activeDeleteUserId = userId;
    const promptEl = document.getElementById("deleteUserPrompt");
    if (promptEl) {
      promptEl.innerHTML = `您確定要將員工 <strong>${esc(userName)} (${esc(userId)})</strong> 從系統與試算表中刪除嗎？<br>刪除後將一併清除該同仁之所有特休與假別額度紀錄。`;
    }
    const modal = document.getElementById("deleteUserModal");
    if (modal) modal.classList.add("active");
  },

  async executeDeleteUser() {
    if (this.state.isSubmitting) return;
    const userId = this.state.activeDeleteUserId;
    if (!userId) return;

    const btn = document.getElementById("btnConfirmDeleteUser");
    this.state.isSubmitting = true;
    if (btn) {
      btn.disabled = true;
      btn.classList.add("btn-loading");
      btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 刪除中...`;
    }

    this.showToast(`正在刪除員工 ${userId}...`, "info");
    try {
      const res = await ApiService.callApi("adminDeleteUser", { id: userId });
      if (res.success) {
        this.showToast(res.message, "success");
        this.closeModal("deleteUserModal");
        this.state.activeDeleteUserId = null;
        await this.loadData();
        this.renderSettings();
        this.renderDashboard();
      } else {
        this.showToast(res.message, "error");
      }
    } catch (err) {
      console.error("刪除員工例外:", err);
      this.showToast("刪除員工失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("btn-loading");
        btn.innerHTML = `<i class="fa-solid fa-trash-can"></i> 確認刪除`;
      }
    }
  },

  async handleUserHireDateChange(userId, newHireDate) {
    this.showToast(`正在更新員工 ${userId} 到職日並重算特休...`, "info");
    const res = await ApiService.callApi("adminUpdateUser", { id: userId, hire_date: newHireDate });
    if (res.success) {
      this.showToast(res.message, "success");
      await this.loadData();
      this.renderSettings();
      this.renderDashboard();
    } else {
      this.showToast(res.message, "error");
    }
  },

  openAddUserModal() {
    const modal = document.getElementById("addUserModal");
    if (!modal) return;
    document.getElementById("newUserName").value = "";
    document.getElementById("newUserId").value = "";
    document.getElementById("newUserEmail").value = "";
    document.getElementById("newUserHireDate").value = LeaveEngine.formatDateOnly(new Date());
    document.getElementById("newUserPassword").value = "";

    // 動態由 Google Sheet (this.state.users) 載入實際存在之同仁名冊，並 100% 呈現其在 Sheet 中的真實 role 角色
    const mgrSelect = document.getElementById("newUserManager");
    if (mgrSelect) {
      mgrSelect.innerHTML = `<option value="">-- 無直屬主管 (最高主管/自簽) --</option>`;
      if (this.state.users && this.state.users.length > 0) {
        this.state.users.forEach(u => {
          const deptName = u.department_name || u.department_id || "未設部門";
          const rawRole = (u.role || "Employee").toString().trim();
          const lowerRole = rawRole.toLowerCase();
          let roleDisplay = rawRole;
          if (lowerRole === "admin" || lowerRole === "管理者" || lowerRole === "管理員" || lowerRole === "超級管理員") {
            roleDisplay = "最高管理者 (Admin)";
          } else if (lowerRole === "hr" || lowerRole === "人資" || lowerRole === "人事") {
            roleDisplay = "人事管理 (HR)";
          } else if (lowerRole === "manager" || lowerRole === "主管" || lowerRole === "部門主管") {
            roleDisplay = "部門主管 (Manager)";
          } else if (lowerRole === "employee" || lowerRole === "一般同仁" || lowerRole === "員工") {
            roleDisplay = "一般同仁 (Employee)";
          }
          mgrSelect.innerHTML += `<option value="${esc(u.id)}">${esc(u.name)} (${esc(deptName)} · ${esc(u.id)}) [${esc(roleDisplay)}]</option>`;
        });
      }
    }

    this.previewNewUserAnnualLeave();
    modal.classList.add("active");
  },

  previewNewUserAnnualLeave() {
    const hireDate = document.getElementById("newUserHireDate").value;
    const previewEl = document.getElementById("newUserAnnualPreview");
    if (!hireDate) {
      if (previewEl) previewEl.textContent = "請選擇到職日，系統將依勞基法第38條施行細則第24條之1【歷年制】自動核算特休額度...";
      return;
    }
    const stat = LeaveEngine.calculateStatutoryAnnualLeave(hireDate, SYSTEM_CONFIG.CURRENT_YEAR);
    if (previewEl) {
      previewEl.innerHTML = `<strong>勞基法【歷年制】核算法定特休：</strong>年資 ${esc(stat.seniorityText || "0")}，${esc(stat.tierDesc)}，核發 <strong style="color: #15803d;">${esc(stat.days)} 天 (${esc(stat.hours)} 小時)</strong> 特別休假，將自動建立 ANNUAL 額度。`;
    }
  },

  async handleAddUserSubmit(event) {
    if (event && event.preventDefault) event.preventDefault();
    if (this.state.isSubmitting) return;

    const name = document.getElementById("newUserName").value.trim();
    const id = document.getElementById("newUserId").value.trim();
    const email = document.getElementById("newUserEmail").value.trim();
    const department_name = document.getElementById("newUserDept").value;
    const manager_id = document.getElementById("newUserManager").value;
    const role = document.getElementById("newUserRole").value;
    const hire_date = document.getElementById("newUserHireDate").value;
    const password = document.getElementById("newUserPassword").value.trim();
    const btn = document.getElementById("btnSubmitAddUser");

    this.state.isSubmitting = true;
    if (btn) {
      btn.disabled = true;
      btn.classList.add("btn-loading");
      btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> 建立中...`;
    }

    this.showToast(`正在建立員工 ${name} 並初始化假別額度...`, "info");

    try {
      const res = await ApiService.callApi("adminCreateUser", {
        id,
        name,
        email,
        department_name,
        manager_id,
        role,
        hire_date,
        password
      });

      if (res.success) {
        this.showToast(res.message, "success");
        this.closeModal("addUserModal");
        await this.loadData();
        this.renderSettings();
        this.renderDashboard();
      } else {
        this.showToast(res.message, "error");
      }
    } catch (err) {
      console.error("建立員工例外:", err);
      this.showToast("建立員工失敗：" + (err.message || "網路異常"), "error");
    } finally {
      this.state.isSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("btn-loading");
        btn.innerHTML = `<i class="fa-solid fa-check"></i> 確認建立員工與額度`;
      }
    }
  },

  async syncAllAnnualLeaves() {
    this.showToast("正在同步全體員工法定特休至 Google Sheet...", "info");
    const res = await ApiService.callApi("syncStatutoryAnnualLeaves");
    if (res.success) {
      this.showToast(res.message || "法定特休額度已全數同步至 leave_balances 表！", "success");
      await this.loadData();
      this.renderSettings();
      this.renderDashboard();
    } else {
      this.showToast(res.message || "同步失敗，請確認連線", "error");
    }
  },

  async syncHolidays() {
    this.showToast("正在同步 2026-2030 國定假日至 Google Sheet / 資料庫...", "info");
    const res = await ApiService.callApi("syncHolidays");
    if (res.success) {
      this.showToast(res.message || "2026-2030 國定假日已全數同步至 holidays 分頁！", "success");
      await this.loadData();
      this.renderCalendar();
    } else {
      this.showToast(res.message || "同步失敗，請確認連線", "error");
    }
  },
});
