function getLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      return resolve({ ok: false, error: 'Geolocation is not supported by this browser.' });
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ ok: true, lat: p.coords.latitude, lng: p.coords.longitude }),
      (err) => {
        const msg = err && err.code === 1
          ? 'Location permission was denied. Please allow location access in your browser.'
          : 'Unable to retrieve your current location. Please try again.';
        resolve({ ok: false, error: msg });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
  });
}

App.views['worker.dashboard'] = async (box) => {
  const [dash, today] = await Promise.all([App.get('/dashboard'), App.get('/attendance/today')]);
  const open = today.clocked_in;
  const free = today.shifts.filter((s) => !s.attendance_id);
  const clockBlock = open
    ? `<div class="mb-2">You clocked in at <strong>${App.t5(open.clock_in.slice(11))}</strong>. Time worked so far: <strong id="elapsed">-</strong></div>
       <button class="btn btn-danger btn-clock" data-act="out">Clock out</button>`
    : free.length
      ? `<div class="mb-2">Next shift: <strong>${App.esc(free[0].job_title)}</strong>, ${App.t5(free[0].start_time)} to ${App.t5(free[0].end_time)}</div>
         <button class="btn btn-success btn-clock" data-act="in">Clock in</button>`
      : `<div class="mb-1">${today.shifts.length ? 'Your shift(s) for today are already recorded.' : 'You have no shift scheduled today.'}</div><div class="small opacity-75">Ask your supervisor if you think this is wrong.</div>`;
  box.innerHTML = App.title(`Welcome, ${App.user.full_name.split(' ')[0]}`) + `
    <div class="card clock-card mb-3"><div class="card-body text-center py-4">
      <div class="small opacity-75">${today.today} (Kampala time)</div><div class="clock-time" id="clockNow">${today.now.slice(11, 19)}</div>
      <div class="my-3">${clockBlock}</div>
      <div class="form-check d-inline-block text-start small"><input class="form-check-input" type="checkbox" id="shareLoc" required><label class="form-check-label" for="shareLoc">Share my location with this clock-in (required)</label></div>
    </div></div>
    <div class="row g-3 mb-3">${App.stat('Wage not yet paid', App.money(dash.current_wage), 'approved attendance')}${App.stat('Hours (last 7 days)', App.num(dash.hours_last_7_days), 'approved')}
      ${App.stat('Active jobs', dash.assignments.length)}${App.stat('Unread alerts', dash.unread)}</div>
    <div class="row g-3"><div class="col-lg-6">${App.card('Current assignment(s)', App.table([
      { label: 'Job', key: 'title' }, { label: 'Location', key: 'location' }, { label: 'Rate', render: (a) => App.rateLabel(a.rate_type, a.rate) }], dash.assignments, 'No active assignment.'))}</div>
    <div class="col-lg-6">${App.card('Recent payments', App.table([
      { label: 'Date', key: 'payment_date' }, { label: 'Payroll', key: 'period_name' }, { label: 'Amount', render: (p) => App.money(p.amount) },
      { label: '', render: (p) => (p.payslip_id ? `<button class="btn btn-sm btn-outline-primary" data-act="slip" data-id="${p.payslip_id}">Payslip</button>` : '') }], dash.recent_payments, 'No payments yet.'))}</div></div>`;

  const tick = () => {
    const p = App.nowParts(); const el = box.querySelector('#clockNow'); if (el) el.textContent = `${p.hour}:${p.minute}:${new Date().toTimeString().slice(6, 8)}`;
    const e = box.querySelector('#elapsed');
    if (e && open) { const [h, m] = [+p.hour, +p.minute]; const [ih, im] = [+open.clock_in.slice(11, 13), +open.clock_in.slice(14, 16)]; let mins = h * 60 + m - (ih * 60 + im); if (mins < 0) mins += 1440; e.textContent = `${Math.floor(mins / 60)} h ${mins % 60} min`; }
  };
  tick(); App._timer = setInterval(tick, 1000);

  const requireLocation = async () => {
    const chk = box.querySelector('#shareLoc');
    if (!chk || !chk.checked) {
      App.toast('Please tick "Share my location with this clock-in (required)" first.');
      return null;
    }
    const loc = await getLocation();
    if (!loc.ok) {
      App.toast(loc.error);
      return null;
    }
    return { lat: loc.lat, lng: loc.lng };
  };

  App.on(box, {
    in: async () => { const coords = await requireLocation(); if (!coords) return; const r = await App.post('/attendance/clock-in', coords); App.toast(`Clocked in at ${r.clock_in.slice(11, 16)}${r.is_late ? ' (late)' : ''}.`); App.refresh(); },
    out: async () => { const coords = await requireLocation(); if (!coords) return; const r = await App.post('/attendance/clock-out', coords); App.toast(`Clocked out. Hours worked: ${r.total_hours}.`); App.refresh(); },
    slip: async (d) => App.download(`/payslips/${d.id}/download`, `payslip-${d.id}.pdf`),
  });
};
function getLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      return resolve({ ok: false, error: 'Geolocation is not supported by this browser.' });
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ ok: true, lat: p.coords.latitude, lng: p.coords.longitude }),
      (err) => {
        const msg = err && err.code === 1
          ? 'Location permission was denied. Please allow location access in your browser.'
          : err && err.code === 3
            ? 'Location request timed out. Please check your location settings and try again.'
            : 'Unable to retrieve your current location. Please try again.';
        resolve({ ok: false, error: msg });
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 }
    );
  });
}