/**
 * 主應用程式 — 團隊差勤行事曆
 */

Object.assign(App, {
  /**
   * 6. 差勤行事曆 (Calendar View)
   */
  renderCalendar() {
    const year = this.state.calendarYear;
    const month = this.state.calendarMonth; // 0-indexed

    const monthNames = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
    document.getElementById("calendarMonthTitle").textContent = `${year} 年 ${monthNames[month]}`;

    const grid = document.getElementById("calendarDaysGrid");
    grid.innerHTML = "";

    // 取得當月第 1 天是星期幾、當月天數
    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 (Sun) - 6 (Sat)
    const totalDays = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();

    // 建立 2026 國定假日 Map
    const holidayMap = {};
    this.state.holidays.forEach(h => {
      holidayMap[h.date] = h;
    });

    // 建立請假單 Map (依權限嚴格過濾：管理者看全體、直屬主管看部屬與自己、一般員工僅看自己)
    const currentUser = this.state.currentUser;
    const isAdmin = LeaveEngine.isUserAdmin(currentUser);
    const isManager = LeaveEngine.isUserManager(currentUser);

    const activeLeaves = this.state.requests.filter(r => {
      if (r.status !== "APPROVED" && r.status !== "PENDING") return false;
      if (isAdmin) return true;
      if (r.user_id === currentUser.id) return true;
      if (isManager) {
        const applicant = this.state.users.find(u => u.id === r.user_id);
        return applicant && applicant.manager_id === currentUser.id;
      }
      return false;
    });

    // 1. 上個月尾巴天數
    for (let i = firstDayIndex - 1; i >= 0; i--) {
      const cell = document.createElement("div");
      cell.className = "calendar-day-cell other-month";
      cell.innerHTML = `<div class="day-number">${prevMonthDays - i}</div>`;
      grid.appendChild(cell);
    }

    // 2. 當月天數
    const todayStr = LeaveEngine.formatDateOnly(new Date());
    for (let day = 1; day <= totalDays; day++) {
      const dateStr = `${year}-${("0" + (month + 1)).slice(-2)}-${("0" + day).slice(-2)}`;
      const dayOfWeek = new Date(year, month, day).getDay();
      const isWeekend = (dayOfWeek === 0 || dayOfWeek === 6);
      const isToday = (dateStr === todayStr);

      const cell = document.createElement("div");
      let cellClasses = "calendar-day-cell";
      if (isWeekend) cellClasses += " weekend";
      if (isToday) cellClasses += " today";
      cell.className = cellClasses;

      // 國定假日標記
      let holidayTag = "";
      if (holidayMap[dateStr]) {
        holidayTag = `<span class="holiday-tag">${esc(holidayMap[dateStr].name)}</span>`;
      }

      let eventsHtml = "";
      // 搜尋當天請假的同仁
      activeLeaves.forEach(req => {
        const reqStart = req.start_time.substring(0, 10);
        const reqEnd = req.end_time.substring(0, 10);

        if (dateStr >= reqStart && dateStr <= reqEnd) {
          const emp = this.state.users.find(u => u.id === req.user_id) || { name: req.user_id };
          const typeDef = SYSTEM_CONFIG.LEAVE_TYPES.find(t => t.id === req.leave_type_id) || { name: req.leave_type_id };
          eventsHtml += `
            <div class="calendar-event-pill" title="${esc(emp.name)} - ${esc(typeDef.name)} (${esc(req.total_hours)}h)">
              ${esc(emp.name)}: ${esc(typeDef.name)}
            </div>
          `;
        }
      });

      cell.innerHTML = `
        <div class="day-number">
          <span>${day}</span>
          ${holidayTag}
        </div>
        <div style="display: flex; flex-direction: column; gap: 2px; overflow-y: auto;">
          ${eventsHtml}
        </div>
      `;
      grid.appendChild(cell);
    }
  },

  changeCalendarMonth(delta) {
    this.state.calendarMonth += delta;
    if (this.state.calendarMonth > 11) {
      this.state.calendarMonth = 0;
      this.state.calendarYear += 1;
    } else if (this.state.calendarMonth < 0) {
      this.state.calendarMonth = 11;
      this.state.calendarYear -= 1;
    }
    this.renderCalendar();
  },

  resetCalendarToday() {
    const now = new Date();
    this.state.calendarYear = now.getFullYear();
    this.state.calendarMonth = now.getMonth();
    this.renderCalendar();
  },
});
