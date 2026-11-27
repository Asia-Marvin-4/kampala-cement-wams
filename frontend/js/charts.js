// Reusable dashboard components: charts (Chart.js), KPI cards, progress bars, filter bar, loading / empty / error states.
// Charts only ever show data returned by the authorised /api/analytics endpoints.
(function () {
  const A = window.App;
  A._charts = []; A._csv = {};
  const PALETTE = ['#1C3052', '#28A745', '#F0A500', '#2F6DB5', '#8E44AD', '#17A2B8', '#C0392B', '#6C757D', '#6B8E23', '#D2691E'];
  const STATUS = {
    Approved: '#28A745', Completed: '#28A745', Paid: '#28A745', active: '#28A745', completed: '#28A745', Closed: '#28A745',
    'Pending Approval': '#F0A500', 'In Progress': '#F0A500', Unpaid: '#F0A500', pending: '#F0A500', 'Not yet paid': '#F0A500', 'In an approved payroll (unpaid)': '#F0A500',
    Rejected: '#C0392B', Absent: '#C0392B', 'Missed Clock-out': '#C0392B', cancelled: '#C0392B',
    'Correction Requested': '#2F6DB5', 'In a draft payroll': '#2F6DB5', Draft: '#2F6DB5',
    ended: '#6C757D', inactive: '#6C757D', 'Not in a payroll yet': '#6C757D',
  };
  const NAMES = { admin: 'Administrator', supervisor: 'Supervisor', finance: 'Finance', worker: 'Worker', cash: 'Cash', mobile_money: 'Mobile money', bank_transfer: 'Bank transfer', active: 'Active', inactive: 'Inactive', pending: 'Pending activation', completed: 'Completed', cancelled: 'Cancelled', ended: 'Ended' };
  const pretty = (s) => NAMES[s] || String(s).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const color = (label, i) => STATUS[label] || PALETTE[i % PALETTE.length];
  const money = (n) => 'UGX ' + Math.round(Number(n || 0)).toLocaleString('en-US');
  const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  A.fmtBucket = (b, interval) => { const [y, m, d] = String(b).split('-'); return interval === 'month' ? `${MON[+m - 1]} ${y}` : interval === 'week' ? `Wk ${+d} ${MON[+m - 1]}` : `${+d} ${MON[+m - 1]}`; };
  A.pretty = pretty; A.fmtNum = fmt;
  A.qparams = () => new URLSearchParams(location.hash.split('?')[1] || '');
  A.destroyCharts = () => { A._charts.forEach((c) => { try { c.destroy(); } catch (e) { /* ignore */ } }); A._charts = []; A._csv = {}; };

  if (window.Chart) {
    Chart.defaults.font.family = "'Roboto', system-ui, sans-serif";
    Chart.defaults.color = '#263445';
    Chart.defaults.plugins.legend.position = 'bottom';
    Chart.defaults.plugins.legend.labels.boxWidth = 12;
    Chart.defaults.plugins.tooltip.padding = 10;
  }

  // ---------- states ----------
  const empty = (msg) => `<div class="chart-state"><i class="bi bi-inbox big"></i><div>${A.esc(msg || 'No records match the selected filters.')}</div><small>Try a wider date range or reset the filters.</small></div>`;
  A.chartEmptyHtml = empty;
  A.errorPanel = (msg) => `<div class="alert alert-danger d-flex justify-content-between align-items-center flex-wrap gap-2"><span><i class="bi bi-exclamation-triangle me-2"></i>${A.esc(msg || 'The dashboard data could not be loaded.')}</span><button class="btn btn-sm btn-outline-danger" data-act="retry">Try again</button></div>`;
  A.dashSkeleton = () => `<div class="skeleton mb-3" style="height:56px"></div><div class="row g-3 mb-3">${'<div class="col-6 col-xl-3"><div class="skeleton" style="height:84px"></div></div>'.repeat(8)}</div><div class="row g-3">${'<div class="col-md-6 col-xl-4"><div class="skeleton" style="height:300px"></div></div>'.repeat(6)}</div>`;

  // ---------- cards ----------
  A.kpi = ({ icon, label, value, sub, tone, href }) => {
    const inner = `<div class="ico"><i class="bi ${icon || 'bi-graph-up'}"></i></div><div><div class="val">${A.esc(value)}</div><div class="lab">${A.esc(label)}</div>${sub ? `<div class="sub">${A.esc(sub)}</div>` : ''}</div>`;
    return `<div class="col-6 col-md-4 col-xl-3">${href ? `<a class="kpi ${tone || ''}" href="${A.esc(href)}">${inner}</a>` : `<div class="kpi ${tone || ''}">${inner}</div>`}</div>`;
  };
  A.progress = (label, done, total, opts = {}) => {
    if (!(total > 0)) return `<div class="prog na"><div class="pl"><span>${A.esc(label)}</span><span>Not enough data yet</span></div><div class="progress"><div class="progress-bar" style="width:0%"></div></div></div>`;
    const pct = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
    const txt = opts.money ? `${money(done)} of ${money(total)}` : `${fmt(done)} of ${fmt(total)}`;
    return `<div class="prog"><div class="pl"><span>${A.esc(label)}</span><span>${pct}% &middot; ${txt}</span></div><div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${A.esc(label)}"><div class="progress-bar" style="width:${pct}%"></div></div></div>`;
  };
  A.chartCard = (key, title, hint, cols = 'col-md-6 col-xl-4') =>
    `<div class="${cols}"><div class="chart-card"><div class="ct"><div><h6>${A.esc(title)}</h6>${hint ? `<div class="hint">${A.esc(hint)}</div>` : ''}</div><div class="tools"><button class="btn btn-outline-secondary" data-csv="${key}" title="Download this chart's data as CSV"><i class="bi bi-download"></i> CSV</button></div></div><div class="chart-box" id="cb_${key}"><div class="skeleton" style="height:100%"></div></div></div></div>`;

  function box(key) { return document.getElementById('cb_' + key); }
  function setCsv(key, title, headers, rows) { A._csv[key] = { title, headers, rows }; }
  A.bindCsv = (root) => {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-csv]'); if (!b) return;
      const d = A._csv[b.dataset.csv]; if (!d || !d.rows.length) { A.toast('There is no data in this chart to download.', 'warning'); return; }
      const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      const csv = '\ufeff' + [d.headers, ...d.rows].map((r) => r.map(esc).join(',')).join('\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = d.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
  };
  function canvasIn(el, label) { el.innerHTML = `<canvas role="img" aria-label="${A.esc(label)}"></canvas>`; return el.firstChild.getContext('2d'); }
  const hoverPointer = (drill) => (evt, els) => { const c = evt.native && evt.native.target; if (c) c.style.cursor = drill && els.length ? 'pointer' : 'default'; };
  const intTicks = (series) => (series.every((s) => s.data.every((v) => Number.isInteger(v))) ? 0 : undefined);
  const trunc = (s, n = 22) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : s);

  const centerText = { id: 'centerText', afterDraw(chart, args, o) {
    if (!o || !o.text) return; const { ctx, chartArea: ca } = chart; ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const x = (ca.left + ca.right) / 2, y = (ca.top + ca.bottom) / 2; ctx.fillStyle = '#1C3052'; ctx.font = "700 22px 'Roboto'"; ctx.fillText(o.text, x, y - 4); ctx.fillStyle = '#6B7785'; ctx.font = "400 11px 'Roboto'"; ctx.fillText(o.sub || '', x, y + 14); ctx.restore(); } };

  // ---------- chart mounts ----------
  A.mountDoughnut = (key, title, items, o = {}) => {
    const el = box(key); if (!el) return;
    const total = items.reduce((s, x) => s + x.value, 0);
    setCsv(key, title, ['Category', o.money ? 'Amount (UGX)' : 'Count', 'Share (%)'], items.map((x) => [pretty(x.label), x.value, total ? Math.round((x.value / total) * 1000) / 10 : 0]));
    if (!(total > 0)) { el.innerHTML = empty(o.empty); return; }
    if (!window.Chart) { el.innerHTML = `<div class="chart-state error">The chart library could not be loaded.</div>`; return; }
    const ctx = canvasIn(el, `${title}. ${items.map((x) => `${pretty(x.label)} ${o.money ? money(x.value) : x.value}`).join(', ')}`);
    const chart = new Chart(ctx, { type: 'doughnut', plugins: [centerText],
      data: { labels: items.map((x) => pretty(x.label)), datasets: [{ data: items.map((x) => x.value), backgroundColor: items.map((x, i) => color(x.label, i)), borderColor: '#fff', borderWidth: 2 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '58%', onHover: hoverPointer(o.drill),
        onClick: (evt, els) => { if (o.drill && els.length) o.drill(items[els[0].index].label); },
        plugins: { centerText: { text: o.money ? 'UGX ' + (total >= 1e6 ? (total / 1e6).toFixed(1) + 'M' : fmt(total)) : fmt(total), sub: o.money ? 'total' : 'records' },
          tooltip: { callbacks: { label: (c) => ` ${c.label}: ${o.money ? money(c.parsed) : fmt(c.parsed)} (${Math.round((c.parsed / total) * 100)}%)` } } } } });
    A._charts.push(chart);
  };
  A.mountBar = (key, title, data, o = {}) => {
    const el = box(key); if (!el) return;
    const labels = Array.isArray(data) ? data.map((x) => pretty(x.label)) : data.labels;
    const series = Array.isArray(data) ? [{ name: o.seriesName || (o.money ? 'Amount (UGX)' : 'Count'), data: data.map((x) => x.value) }] : data.series;
    const any = series.some((s) => s.data.some((v) => v > 0));
    setCsv(key, title, ['Category', ...series.map((s) => s.name)], labels.map((l, i) => [l, ...series.map((s) => s.data[i])]));
    if (!any) { el.innerHTML = empty(o.empty); return; }
    if (!window.Chart) { el.innerHTML = `<div class="chart-state error">The chart library could not be loaded.</div>`; return; }
    const ctx = canvasIn(el, `${title}. ${labels.map((l, i) => `${l} ${series.map((s) => (o.money ? money(s.data[i]) : s.data[i])).join(' / ')}`).join(', ')}`);
    const h = !!o.horizontal;
    const chart = new Chart(ctx, { type: 'bar',
      data: { labels, datasets: series.map((s, i) => ({ label: s.name, data: s.data, backgroundColor: i === 0 ? '#1C3052' : '#28A745', borderRadius: 4, maxBarThickness: 38 })) },
      options: { indexAxis: h ? 'y' : 'x', responsive: true, maintainAspectRatio: false, onHover: hoverPointer(o.drill),
        onClick: (evt, els) => { if (o.drill && els.length) o.drill(labels[els[0].index], els[0].datasetIndex); },
        scales: { [h ? 'x' : 'y']: { beginAtZero: true, ticks: { precision: o.money ? undefined : intTicks(series), callback: (v) => (o.money ? (v >= 1e6 ? v / 1e6 + 'M' : v >= 1e3 ? v / 1e3 + 'k' : v) : v) }, grid: { color: '#EEF1F5' } },
          [h ? 'y' : 'x']: { grid: { display: false }, ticks: { callback(v) { return trunc(this.getLabelForValue(v), h ? 24 : 14); } } } },
        plugins: { legend: { display: series.length > 1 }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${o.money ? money(c.parsed[h ? 'x' : 'y']) : fmt(c.parsed[h ? 'x' : 'y'])}` } } } } });
    A._charts.push(chart);
  };
  A.mountLine = (key, title, ts, o = {}) => {
    const el = box(key); if (!el) return;
    const labels = ts.labels.map((b) => A.fmtBucket(b, o.interval));
    setCsv(key, title, ['Period start', ...ts.series.map((s) => s.name)], ts.labels.map((b, i) => [b, ...ts.series.map((s) => s.data[i])]));
    if (!ts.series.some((s) => s.data.some((v) => v > 0))) { el.innerHTML = empty(o.empty); return; }
    if (!window.Chart) { el.innerHTML = `<div class="chart-state error">The chart library could not be loaded.</div>`; return; }
    const ctx = canvasIn(el, `${title}. Trend from ${labels[0]} to ${labels[labels.length - 1]}.`);
    const cols = ['#1C3052', '#28A745', '#F0A500'];
    const chart = new Chart(ctx, { type: 'line',
      data: { labels, datasets: ts.series.map((s, i) => ({ label: s.name, data: s.data, borderColor: cols[i % 3], backgroundColor: i === 0 && ts.series.length === 1 ? 'rgba(28,48,82,.10)' : 'transparent', fill: i === 0 && ts.series.length === 1, tension: .3, pointRadius: ts.labels.length > 45 ? 0 : 3, pointHoverRadius: 5, borderWidth: 2 })) },
      options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        scales: { y: { beginAtZero: true, grid: { color: '#EEF1F5' }, ticks: { precision: o.money ? undefined : intTicks(ts.series), callback: (v) => (o.money ? (v >= 1e6 ? v / 1e6 + 'M' : v >= 1e3 ? v / 1e3 + 'k' : v) : v) } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } } },
        plugins: { legend: { display: ts.series.length > 1 }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${o.money ? money(c.parsed.y) : fmt(c.parsed.y)}` } } } } });
    A._charts.push(chart);
  };

  // ---------- filter bar ----------
  A.filterBar = ({ from, to, interval, jobs, jobId }) => `<div class="filter-bar no-print"><div class="row g-2 align-items-end">
    <div class="col-12 col-lg-auto"><label>Quick range</label><div class="btn-group btn-group-sm" role="group">${[['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['m', 'This month']].map(([k, t]) => `<button type="button" class="btn btn-outline-primary" data-preset="${k}">${t}</button>`).join('')}</div></div>
    <div class="col-6 col-md-3 col-lg-2"><label for="fFrom">From</label><input class="form-control form-control-sm" type="date" id="fFrom" value="${from}"></div>
    <div class="col-6 col-md-3 col-lg-2"><label for="fTo">To</label><input class="form-control form-control-sm" type="date" id="fTo" value="${to}"></div>
    <div class="col-6 col-md-3 col-lg-2"><label for="fInt">View by</label><select class="form-select form-select-sm" id="fInt">${[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([v, t]) => `<option value="${v}" ${v === interval ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    ${jobs ? `<div class="col-6 col-md-3 col-lg-2"><label for="fJob">Job</label><select class="form-select form-select-sm" id="fJob"><option value="">All my jobs</option>${jobs.map((j) => `<option value="${j.id}" ${String(j.id) === String(jobId || '') ? 'selected' : ''}>${A.esc(j.title)}</option>`).join('')}</select></div>` : ''}
    <div class="col-auto"><button type="button" class="btn btn-sm btn-outline-secondary" id="fReset"><i class="bi bi-arrow-counterclockwise"></i> Reset filters</button></div></div></div>`;
  A.bindFilters = (root, extra) => {
    const go = () => {
      const from = root.querySelector('#fFrom').value, to = root.querySelector('#fTo').value;
      if (!from || !to) return; if (from > to) { A.toast('The start date cannot be after the end date.', 'danger'); return; }
      const q = { from, to, interval: root.querySelector('#fInt').value }; const job = root.querySelector('#fJob'); if (job && job.value) q.job_id = job.value;
      location.hash = '#/dashboard' + A.qs(q);
    };
    root.querySelectorAll('#fFrom,#fTo,#fInt,#fJob').forEach((e) => e.addEventListener('change', go));
    root.querySelector('#fReset').addEventListener('click', () => { if (location.hash === '#/dashboard') A.refresh(); else location.hash = '#/dashboard'; });
    root.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
      const t = A.today(); const p = b.dataset.preset;
      root.querySelector('#fTo').value = t; root.querySelector('#fFrom').value = p === 'm' ? t.slice(0, 8) + '01' : A.addDays(t, -(Number(p) - 1)); go();
    }));
  };
  A.dashRange = () => { const q = A.qparams(); const to = q.get('to') || A.today(); return { from: q.get('from') || A.addDays(to, -29), to, interval: q.get('interval') || '', job_id: q.get('job_id') || '' }; };
  A.head = (name, role, meta, demo) => `<div class="dash-head"><div><h1 class="welcome">Welcome, ${A.esc(name)}</h1><div class="sub">${A.esc(role)} &middot; showing ${A.esc(meta.from)} to ${A.esc(meta.to)} (by ${meta.interval}) &middot; all amounts in UGX</div></div></div>`
    + (demo ? '<div class="demo-note"><i class="bi bi-info-circle me-1"></i><strong>Demonstration data is loaded.</strong> The figures below come from the TEST/DEMO DATA created by the setup. Real records appear here as soon as they are entered.</div>' : '');
  A.unavailableCard = (list) => (list && list.length ? `<div class="card mt-3"><div class="card-header"><i class="bi bi-info-circle me-1"></i> Metrics not available in Version 1</div><div class="card-body"><ul class="unavail mb-0">${list.map((u) => `<li><strong>${A.esc(u.metric)}:</strong> ${A.esc(u.reason)}</li>`).join('')}</ul></div></div>` : '');
})();
