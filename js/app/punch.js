/**
 * 主應用程式 — 線上打卡：定位、外勤照片、今日打卡狀態
 */

Object.assign(App, {
  // ======================== 線上打卡 ========================
  canManageLocations(user) {
    if (!user) return false;
    const role = String(user.role || "").trim().toLowerCase();
    return !!user.isSuperAdmin || ["admin", "hr", "manager"].indexOf(role) !== -1;
  },

  getDeviceId() {
    const KEY = "LEAVE_SYS_DEVICE_ID";
    let id = null;
    try { id = localStorage.getItem(KEY); } catch (e) {}
    if (!id) {
      id = "D-" + this.randomToken().slice(0, 16);
      try { localStorage.setItem(KEY, id); } catch (e) {}
    }
    return id;
  },

  stopPunchClock() {
    if (this._punchClockTimer) { clearInterval(this._punchClockTimer); this._punchClockTimer = null; }
  },

  async renderPunchView() {
    const tick = () => {
      const d = new Date();
      const p = n => String(n).padStart(2, "0");
      const wd = "日一二三四五六"[d.getDay()];
      const c = document.getElementById("punchClock");
      const dt = document.getElementById("punchDate");
      if (c) c.textContent = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
      if (dt) dt.textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${wd}）`;
    };
    tick();
    this.stopPunchClock();
    this._punchClockTimer = setInterval(tick, 1000);

    if (!ApiService.isUsingRemoteGas()) {
      document.getElementById("punchTodayStatus").textContent = "線上打卡需連線雲端資料庫，展示模式無法使用。";
      return;
    }
    await this.loadPunchLocations();
    this.refreshPunchLocation();
    this.loadPunchToday();
  },

  async loadPunchLocations(force) {
    if (!force && this._punchLocs && Date.now() - this._punchLocs.at < 5 * 60 * 1000) return this._punchLocs.data;
    try {
      const res = await ApiService.callApi("listLocations");
      if (res && res.success) {
        this._punchLocs = { at: Date.now(), data: res };
        const dl = document.getElementById("punchSiteList");
        if (dl) {
          const names = Array.from(new Set(res.locations.filter(l => l.active && l.type !== "公司").map(l => l.name).concat(res.recentSites || [])));
          dl.innerHTML = names.map(n => `<option value="${esc(n)}"></option>`).join("");
        }
        return res;
      }
    } catch (e) { console.warn("讀取打卡地點失敗", e); }
    return null;
  },

  distanceM(lat1, lng1, lat2, lng2) {
    const R = 6371000, r = d => d * Math.PI / 180;
    const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(a)));
  },

  getCurrentPosition(fresh) {
    return new Promise(resolve => {
      if (!navigator.geolocation) return resolve({ error: "這台裝置不支援定位。" });
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() }),
        err => resolve({ error: err.code === 1
          ? "您拒絕了定位權限。請到手機的「設定 → Safari / Chrome → 位置」允許，再按「重新定位」。"
          : "暫時抓不到位置，請到室外或窗邊後按「重新定位」。" }),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: fresh ? 0 : 30000 }
      );
    });
  },

  async refreshPunchLocation(fresh) {
    const box = document.getElementById("punchLocation");
    const title = document.getElementById("punchLocTitle");
    const sub = document.getElementById("punchLocSub");
    if (!box) return;
    box.className = "punch-location";
    title.textContent = "定位中...";
    sub.textContent = "請允許瀏覽器取得您的位置";
    const pos = await this.getCurrentPosition(fresh);
    this.state.punchPos = pos;

    const locs = (this._punchLocs && this._punchLocs.data && this._punchLocs.data.locations || [])
      .filter(l => l.active && l.lat !== "" && l.lng !== "");
    let inRange = false;
    if (pos.error) {
      title.textContent = "無法取得位置";
      sub.textContent = pos.error + " 仍可用外勤打卡（需拍照）。";
      box.className = "punch-location out-range";
    } else {
      let best = null;
      locs.forEach(l => {
        const d = this.distanceM(pos.lat, pos.lng, parseFloat(l.lat), parseFloat(l.lng));
        if (!best || d < best.d) best = { l, d };
      });
      inRange = !!(best && best.d <= (parseFloat(best.l.radius_m) || 200));
      if (inRange) {
        title.textContent = `在「${best.l.name}」範圍內`;
        sub.textContent = `距離約 ${best.d} 公尺（定位誤差 ±${Math.round(pos.accuracy)} 公尺）`;
        box.className = "punch-location in-range";
      } else {
        title.textContent = "不在公司或已登錄工地範圍內";
        sub.textContent = best ? `最近的是「${best.l.name}」，約 ${best.d >= 1000 ? (best.d / 1000).toFixed(1) + " 公里" : best.d + " 公尺"}。將以外勤打卡。` : "將以外勤打卡。";
        box.className = "punch-location out-range";
      }
    }
    const off = document.getElementById("punchOffsite");
    if (off) off.hidden = inRange;
  },

  handlePunchPhoto(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const label = document.getElementById("punchPhotoLabel");
    if (label) label.textContent = "處理照片中...";
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      // 壓縮：長邊最多 1280px、JPEG 品質 0.7，通常 150～300KB
      const max = 1280, scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      this.state.punchPhoto = canvas.toDataURL("image/jpeg", 0.7);
      URL.revokeObjectURL(url);
      const prev = document.getElementById("punchPhotoPreview");
      if (prev) { prev.src = this.state.punchPhoto; prev.hidden = false; }
      if (label) label.textContent = "重拍";
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      this.state.punchPhoto = null;
      if (label) label.textContent = "拍現場照片";
      this.showToast("照片讀取失敗，請重新拍照。", "error");
    };
    img.src = url;
  },

  resetPunchOffsite() {
    this.state.punchPhoto = null;
    const prev = document.getElementById("punchPhotoPreview");
    if (prev) { prev.hidden = true; prev.removeAttribute("src"); }
    const input = document.getElementById("punchPhotoInput");
    if (input) input.value = "";
    const label = document.getElementById("punchPhotoLabel");
    if (label) label.textContent = "拍現場照片";
    const note = document.getElementById("punchNote");
    if (note) note.value = "";
  },

  async submitPunch(type) {
    if (this.state.isSubmitting) return;
    const btns = [document.getElementById("btnPunchIn"), document.getElementById("btnPunchOut")];
    const active = type === "IN" ? btns[0] : btns[1];
    const label = active ? active.querySelector("span").textContent : "";
    this.state.isSubmitting = true;
    btns.forEach(b => b && (b.disabled = true));
    if (active) active.querySelector("span").textContent = "打卡中...";
    try {
      // 位置超過 1 分鐘就重新抓一次
      let pos = this.state.punchPos;
      if (!pos || pos.error || Date.now() - (pos.at || 0) > 60000) {
        await this.refreshPunchLocation();
        pos = this.state.punchPos;
      }
      const params = {
        type,
        deviceId: this.getDeviceId(),
        siteName: (document.getElementById("punchSiteName") || {}).value || "",
        note: (document.getElementById("punchNote") || {}).value || "",
        photo: this.state.punchPhoto || ""
      };
      if (pos && !pos.error) Object.assign(params, { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy });

      const res = await ApiService.callApi("punch", params);
      if (res && res.success) {
        this.showToast(res.message, "success");
        if (navigator.vibrate) navigator.vibrate(80);
        this.resetPunchOffsite();
        if (res.today) this.renderPunchToday(res.today);
      } else {
        if (res && res.needOffsite) {
          const off = document.getElementById("punchOffsite");
          if (off) { off.hidden = false; off.scrollIntoView({ behavior: "smooth", block: "center" }); }
        }
        this.showToast(res ? res.message : "打卡失敗，請再試一次。", "error");
      }
    } catch (err) {
      this.showToast("打卡失敗：" + (err.message || "網路異常，請再試一次"), "error");
    } finally {
      this.state.isSubmitting = false;
      btns.forEach(b => b && (b.disabled = false));
      if (active) active.querySelector("span").textContent = label;
    }
  },

  async loadPunchToday() {
    const p = n => String(n).padStart(2, "0");
    const d = new Date();
    try {
      const res = await ApiService.callApi("getAttendance", { month: `${d.getFullYear()}-${p(d.getMonth() + 1)}` });
      if (res && res.success && res.days && res.days.length) {
        const today = res.days[0];
        this.renderPunchToday({ date: today.date, logs: today.logs || [], judged: today });
      } else if (res && !res.success) {
        document.getElementById("punchTodayStatus").textContent = res.message || "無法讀取今日出勤";
      }
    } catch (e) {
      document.getElementById("punchTodayStatus").textContent = "無法讀取今日出勤，請檢查網路。";
    }
  },

  renderPunchToday(today) {
    const j = today.judged || {};
    const logs = today.logs || [];
    const st = document.getElementById("punchTodayStatus");
    if (st) {
      let text = `今天：${j.status || "--"}`;
      if (j.first_in && j.expected_out) text += `　應下班 ${j.expected_out}`;
      st.textContent = text;
    }
    const list = document.getElementById("punchTodayList");
    if (list) {
      list.innerHTML = logs.length ? logs.map(l => `
        <div class="punch-log-row">
          <span class="att-badge ${l.type === "IN" ? "ok" : "warn"}">${l.type === "IN" ? "上班" : "下班"}</span>
          <span class="t">${esc(String(l.punched_at).slice(11, 16))}</span>
          <span class="where">${l.in_range ? esc(l.location_name) : "外勤：" + esc(l.site_name || "")}${l.has_photo ? " · 已拍照" : ""}${l.flags ? ` <span class="att-flag">${esc(l.flags)}</span>` : ""}</span>
        </div>`).join("") : `<p class="punch-hint">今天還沒有打卡紀錄。</p>`;
    }
    const hasIn = logs.some(l => l.type === "IN");
    const bIn = document.getElementById("btnPunchIn"), bOut = document.getElementById("btnPunchOut");
    if (bIn) bIn.classList.toggle("suggested", !hasIn);
    if (bOut) bOut.classList.toggle("suggested", hasIn);
  },

  // ---------- 我的出勤 ----------
  attBadgeClass(status) {
    const s = String(status || "");
    if (/^正常/.test(s)) return "ok";
    if (/未打卡/.test(s)) return "bad";
    if (/遲到|早退|缺|晚下班/.test(s)) return "warn";
    if (/請假/.test(s)) return "leave";
    if (/休息日|免打卡/.test(s)) return "off";
    return "";
  },
});
