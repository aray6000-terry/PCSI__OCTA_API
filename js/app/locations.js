/**
 * 主應用程式 — 打卡地點 (公司 / 工地) 維護
 */

Object.assign(App, {
  // ---------- 打卡地點 ----------
  async renderWorkLocationsView() {
    const tbody = document.getElementById("locTableBody");
    if (!tbody) return;
    if (!ApiService.isUsingRemoteGas()) {
      tbody.innerHTML = `<tr><td colspan="7" class="att-empty">需連線雲端資料庫。</td></tr>`;
      return;
    }
    tbody.innerHTML = `<tr><td colspan="7" class="att-empty">載入中...</td></tr>`;
    const res = await this.loadPunchLocations(true);
    if (!res) { tbody.innerHTML = `<tr><td colspan="7" class="att-empty">讀取失敗</td></tr>`; return; }
    this._locEditList = res.locations;
    tbody.innerHTML = res.locations.map(l => `<tr>
        <td><strong>${esc(l.name)}</strong></td>
        <td>${esc(l.type)}</td>
        <td style="font-size: 0.82rem;">${esc(l.address || "")}${l.lat !== "" ? `<br><span class="punch-hint">${esc(l.lat)}, ${esc(l.lng)}</span>` : `<br><span style="color: var(--danger);">尚未定位</span>`}</td>
        <td>${esc(l.radius_m)} 公尺</td>
        <td style="font-size: 0.82rem; white-space: nowrap;">${esc(l.start_date || "—")} ～ ${esc(l.end_date || "—")}</td>
        <td><span class="att-badge ${l.active ? "ok" : "off"}">${l.active ? "使用中" : "停用"}</span></td>
        <td style="white-space: nowrap;">
          <button class="btn btn-sm btn-secondary" onclick="App.editLocation(${jsArg(l.id)})"><i class="fa-solid fa-pen"></i> 編輯</button>
          ${l.active && l.type !== "公司" ? `<button class="btn btn-sm btn-secondary" style="color: var(--danger);" onclick="App.endLocation(${jsArg(l.id)})">完工</button>` : ""}
        </td>
      </tr>`).join("") || `<tr><td colspan="7" class="att-empty">尚無打卡地點</td></tr>`;
  },

  resetLocationForm() {
    ["locId", "locName", "locAddress", "locLat", "locLng", "locStart", "locEnd"].forEach(id => { const e = document.getElementById(id); if (e) e.value = ""; });
    document.getElementById("locType").value = "工地";
    document.getElementById("locRadius").value = 200;
    document.getElementById("locCoordsHint").textContent = "";
    document.getElementById("locFormTitle").textContent = "新增工地";
  },

  editLocation(id) {
    const l = (this._locEditList || []).find(x => x.id === id);
    if (!l) return;
    document.getElementById("locId").value = l.id;
    document.getElementById("locName").value = l.name;
    document.getElementById("locType").value = l.type === "公司" ? "公司" : "工地";
    document.getElementById("locRadius").value = l.radius_m || 200;
    document.getElementById("locAddress").value = l.address || "";
    document.getElementById("locLat").value = l.lat;
    document.getElementById("locLng").value = l.lng;
    document.getElementById("locStart").value = l.start_date || "";
    document.getElementById("locEnd").value = l.end_date || "";
    document.getElementById("locCoordsHint").textContent = l.lat !== "" ? `目前座標：${l.lat}, ${l.lng}` : "";
    document.getElementById("locFormTitle").textContent = `編輯：${l.name}`;
    window.scrollTo({ top: 0, behavior: "smooth" });
  },

  async useCurrentPositionForLocation() {
    const hint = document.getElementById("locCoordsHint");
    hint.textContent = "定位中...";
    const pos = await this.getCurrentPosition(true);
    if (pos.error) { hint.textContent = pos.error; return; }
    document.getElementById("locLat").value = pos.lat.toFixed(6);
    document.getElementById("locLng").value = pos.lng.toFixed(6);
    hint.textContent = `已取得目前位置（誤差 ±${Math.round(pos.accuracy)} 公尺）`;
  },

  async handleSaveLocation(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (this.state.isSubmitting) return;
    const btn = document.getElementById("btnSaveLocation");
    this.state.isSubmitting = true;
    if (btn) btn.disabled = true;
    try {
      const v = id => document.getElementById(id).value;
      // 地址有改、又沒有重新按「使用目前位置」時，以地址重新定位
      const edited = (this._locEditList || []).find(x => x.id === v("locId"));
      const addressChanged = edited && v("locAddress").trim() !== String(edited.address || "").trim();
      const params = { id: v("locId") || undefined, name: v("locName"), type: v("locType"), address: v("locAddress"),
        radius_m: v("locRadius"), start_date: v("locStart"), end_date: v("locEnd") };
      if (v("locLat") && v("locLng") && !(addressChanged && document.getElementById("locCoordsHint").textContent.indexOf("已取得") === -1)) {
        params.lat = v("locLat"); params.lng = v("locLng");
      }
      const res = await ApiService.callApi("saveLocation", params);
      if (res.success) {
        this.showToast(res.message, "success");
        this.resetLocationForm();
        this.renderWorkLocationsView();
      } else {
        this.showToast(res.message, "error");
      }
    } finally {
      this.state.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  async endLocation(id) {
    const l = (this._locEditList || []).find(x => x.id === id);
    if (!l || !confirm(`確定「${l.name}」已完工、停用這個打卡地點嗎？之後在這裡打卡會改為外勤打卡。`)) return;
    const d = new Date(Date.now() - 86400000);
    const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const res = await ApiService.callApi("saveLocation", Object.assign({}, l, {
      end_date: yesterday, start_date: l.start_date && l.start_date > yesterday ? yesterday : l.start_date
    }));
    if (res.success) { this.showToast(`已停用「${l.name}」。`, "success"); this.renderWorkLocationsView(); }
    else this.showToast(res.message, "error");
  },
});
