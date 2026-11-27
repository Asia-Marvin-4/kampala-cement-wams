// Tests for the dashboard analytics endpoints: real data, correct totals, role scoping, filters, empty ranges.
process.env.DB_NAME = 'kc_wams_analytics_test';
process.env.NODE_ENV = 'test';
process.env.AUTOMATION_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupDatabase } = require('../scripts/setup-db');
const T = require('../src/utils/time');

let base, server, pool;
const tk = {}, id = {};
async function api(method, path, { token, body, raw } = {}) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (raw) return res;
  let data = null; try { data = await res.json(); } catch { /* none */ }
  return { status: res.status, data };
}
const login = async (email, password) => { const r = await api('POST', '/api/auth/login', { body: { email, password } }); assert.equal(r.status, 200, 'login ' + email); return r.data; };
const sum = (arr) => arr.reduce((s, x) => s + Number(x), 0);
const sumDist = (d) => sum(d.map((x) => x.value));
const today = T.todayStr();
const from = T.addDays(today, -29);
const q = (o = {}) => '?' + new URLSearchParams(o).toString();
async function one(sql, p = []) { const [r] = await pool.query(sql, p); return r[0]; }

test.before(async () => {
  await setupDatabase({ demo: true, reset: true, silent: true });
  pool = require('../src/config/db').pool;
  const app = require('../src/app');
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [k, e, p] of [['admin', 'admin@wams.test', 'Admin@12345'], ['sup', 'supervisor@wams.test', 'Super@12345'], ['fin', 'finance@wams.test', 'Finance@12345'], ['w1', 'worker1@wams.test', 'Worker@12345'], ['w2', 'worker2@wams.test', 'Worker@12345'], ['w3', 'worker3@wams.test', 'Worker@12345']]) {
    const l = await login(e, p); tk[k] = l.token; id[k] = l.user.id;
  }
});
test.after(async () => { server.close(); await pool.end(); });

test('static files for the charts are served locally (no internet needed)', async () => {
  for (const p of ['/vendor/chartjs/chart.umd.js', '/vendor/icons/bootstrap-icons.min.css', '/js/charts.js', '/js/dashboards.js', '/js/tables.js', '/css/style.css']) {
    const r = await api('GET', p, { raw: true }); assert.equal(r.status, 200, p);
  }
});

test('authorization: each analytics endpoint is limited to its own role, and needs a login', async () => {
  assert.equal((await api('GET', '/api/analytics/admin')).status, 401);
  assert.equal((await api('GET', '/api/analytics/admin', { token: tk.w1 })).status, 403);
  assert.equal((await api('GET', '/api/analytics/admin', { token: tk.sup })).status, 403);
  assert.equal((await api('GET', '/api/analytics/admin', { token: tk.fin })).status, 403);
  assert.equal((await api('GET', '/api/analytics/supervisor', { token: tk.fin })).status, 403);
  assert.equal((await api('GET', '/api/analytics/supervisor', { token: tk.w1 })).status, 403);
  assert.equal((await api('GET', '/api/analytics/finance', { token: tk.sup })).status, 403);
  assert.equal((await api('GET', '/api/analytics/finance', { token: tk.w1 })).status, 403);
  assert.equal((await api('GET', '/api/analytics/worker', { token: tk.admin })).status, 403);
  assert.equal((await api('GET', '/api/analytics/worker', { token: tk.fin })).status, 403);
});

test('input validation: bad dates, reversed dates, over-long ranges and bad intervals are refused', async () => {
  assert.equal((await api('GET', '/api/analytics/admin' + q({ from: 'nonsense' }), { token: tk.admin })).status, 400);
  assert.equal((await api('GET', '/api/analytics/admin' + q({ from: today, to: T.addDays(today, -3) }), { token: tk.admin })).status, 400);
  assert.equal((await api('GET', '/api/analytics/admin' + q({ from: '2020-01-01', to: today }), { token: tk.admin })).status, 400);
  assert.equal((await api('GET', '/api/analytics/admin' + q({ interval: 'hourly' }), { token: tk.admin })).status, 400);
  assert.equal((await api('GET', '/api/analytics/admin' + q({ from: "2026-01-01' OR '1'='1" }), { token: tk.admin })).status, 400);   // injection text is just an invalid date
});

test('administrator: cards, pie charts, bars and lines all agree with the database', async () => {
  const r = await api('GET', '/api/analytics/admin' + q({ from, to: today }), { token: tk.admin });
  assert.equal(r.status, 200);
  const d = r.data, k = d.kpis;
  const total = (await one('SELECT COUNT(*) AS n FROM users')).n;
  assert.equal(k.total_users, total);
  assert.equal(sumDist(d.distributions.users_by_role), total);          // pie values add up to the whole
  assert.equal(sumDist(d.distributions.users_by_status), total);
  assert.equal(k.workers, (await one("SELECT COUNT(*) AS n FROM users WHERE role='worker'")).n);
  const attN = (await one('SELECT COUNT(*) AS n FROM attendance WHERE work_date BETWEEN ? AND ?', [from, today])).n;
  assert.ok(attN > 0);
  assert.equal(sumDist(d.distributions.attendance_status), attN);
  const reviewable = (await one("SELECT COUNT(*) AS n FROM attendance WHERE work_date BETWEEN ? AND ? AND attendance_status IN ('Completed','Missed Clock-out')", [from, today])).n;
  assert.equal(sumDist(d.distributions.approval_status), reviewable);
  const wages = Number((await one('SELECT COALESCE(SUM(total_pay),0) AS n FROM wage_calculations WHERE work_date BETWEEN ? AND ?', [from, today])).n);
  assert.ok(wages > 0);
  assert.equal(k.total_wages, wages);                                    // card = line chart = bar chart
  assert.equal(sum(d.lines.wages.series[0].data), wages);
  assert.equal(sum(d.bars.wages_by_job.map((x) => x.value)), wages);
  assert.equal(d.lines.wages.labels.length, 30);                         // one bucket per day, real dates
  assert.equal(d.lines.wages.labels[0], from); assert.equal(d.lines.wages.labels[29], today);
  assert.equal(k.approved_wage_records, (await one('SELECT COUNT(*) AS n FROM wage_calculations WHERE work_date BETWEEN ? AND ?', [from, today])).n);
  const outstanding = Number((await one("SELECT (SELECT COALESCE(SUM(CASE WHEN status <> 'Paid' THEN total_pay END),0) FROM payroll_items) + (SELECT COALESCE(SUM(total_pay),0) FROM wage_calculations WHERE payroll_item_id IS NULL) AS n")).n);
  assert.equal(k.outstanding_wages, outstanding);
  assert.equal(d.progress.timesheet_approval.total, reviewable);
  assert.equal(d.progress.timesheet_approval.done, d.distributions.approval_status.find((x) => x.label === 'Approved').value);
  assert.equal(d.demo_data, true);
  assert.ok(d.unavailable.length >= 2);                                  // honest list of what Version 1 cannot show
});

test('interval switching: weekly and monthly views keep the same totals', async () => {
  const wk = (await api('GET', '/api/analytics/admin' + q({ from, to: today, interval: 'week' }), { token: tk.admin })).data;
  const mo = (await api('GET', '/api/analytics/admin' + q({ from, to: today, interval: 'month' }), { token: tk.admin })).data;
  const dy = (await api('GET', '/api/analytics/admin' + q({ from, to: today, interval: 'day' }), { token: tk.admin })).data;
  assert.equal(wk.meta.interval, 'week'); assert.equal(mo.meta.interval, 'month');
  assert.equal(sum(wk.lines.wages.series[0].data), dy.kpis.total_wages);
  assert.equal(sum(mo.lines.wages.series[0].data), dy.kpis.total_wages);
  assert.ok(wk.lines.wages.labels.length >= 5 && wk.lines.wages.labels.length <= 6);
  assert.ok(mo.lines.wages.labels.length >= 1 && mo.lines.wages.labels.length <= 2);
  assert.ok(wk.lines.wages.labels.every((b) => new Date(b + 'T00:00:00Z').getUTCDay() === 1));    // weeks start on Monday
  assert.ok(mo.lines.wages.labels.every((b) => b.endsWith('-01')));
});

test('empty ranges give zeros and empty lists (no errors, no invented data)', async () => {
  const d = (await api('GET', '/api/analytics/admin' + q({ from: '2024-01-01', to: '2024-01-31' }), { token: tk.admin })).data;
  assert.equal(d.kpis.total_wages, 0); assert.equal(d.kpis.approved_wage_records, 0);
  assert.equal(sumDist(d.distributions.attendance_status), 0);
  assert.equal(sum(d.lines.attendance.series[0].data), 0);
  assert.equal(d.bars.wages_by_job.length, 0);
  assert.equal(d.lines.wages.labels.length, 31);
  assert.equal(d.progress.timesheet_approval.total, 0);                  // the screen shows "not enough data", never a division error
  for (const role of ['supervisor', 'finance', 'worker']) {
    const r = await api('GET', `/api/analytics/${role}` + q({ from: '2024-01-01', to: '2024-01-31' }), { token: tk[role === 'supervisor' ? 'sup' : role === 'finance' ? 'fin' : 'w1'] });
    assert.equal(r.status, 200, role);
  }
});

test('supervisor: sees only the jobs they created; another supervisor\'s data never leaks', async () => {
  const mk = await api('POST', '/api/users', { token: tk.admin, body: { full_name: 'Second Supervisor', email: 'sup2@t.test', role: 'supervisor', password: 'Super@12345' } });
  assert.equal(mk.status, 201);
  tk.sup2 = (await login('sup2@t.test', 'Super@12345')).token;
  const job = await api('POST', '/api/jobs', { token: tk.sup2, body: { title: 'Second supervisor job', start_date: today } });
  const asg = await api('POST', '/api/assignments', { token: tk.sup2, body: { job_id: job.data.id, worker_id: id.w2, rate_type: 'hourly', rate: 7000 } });
  await api('POST', '/api/shifts', { token: tk.sup2, body: { assignment_id: asg.data.id, shift_date: today, start_time: '00:00', end_time: '23:59' } });
  assert.equal((await api('POST', '/api/attendance/clock-in', { token: tk.w2, body: {} })).status, 201);
  // worker2 also has a demo shift today, so the earliest-starting open shift is used first; make sure this one is the new job's
  const cur = (await api('GET', '/api/attendance', { token: tk.sup2 })).data;
  if (!cur.length) { await api('POST', '/api/attendance/clock-out', { token: tk.w2, body: {} }); await api('POST', '/api/attendance/clock-in', { token: tk.w2, body: {} }); }
  // clock out, then approve whatever belongs to supervisor 2
  await api('POST', '/api/attendance/clock-out', { token: tk.w2, body: {} });
  let mine = (await api('GET', '/api/attendance', { token: tk.sup2 })).data;
  if (!mine.length) { assert.equal((await api('POST', '/api/attendance/clock-in', { token: tk.w2, body: {} })).status, 201); await api('POST', '/api/attendance/clock-out', { token: tk.w2, body: {} }); mine = (await api('GET', '/api/attendance', { token: tk.sup2 })).data; }
  assert.ok(mine.length >= 1);
  for (const a of mine.filter((x) => x.approval_status === 'Pending Approval')) await api('PUT', `/api/attendance/${a.id}/approve`, { token: tk.sup2 });

  const s1 = (await api('GET', '/api/analytics/supervisor' + q({ from, to: today }), { token: tk.sup })).data;
  const s2 = (await api('GET', '/api/analytics/supervisor' + q({ from, to: today }), { token: tk.sup2 })).data;
  const own1 = Number((await one(`SELECT COALESCE(SUM(wc.total_pay),0) AS n FROM wage_calculations wc JOIN assignments a ON a.id = wc.assignment_id JOIN jobs j ON j.id = a.job_id WHERE j.created_by = ? AND wc.work_date BETWEEN ? AND ?`, [id.sup, from, today])).n);
  const own2 = Number((await one(`SELECT COALESCE(SUM(wc.total_pay),0) AS n FROM wage_calculations wc JOIN assignments a ON a.id = wc.assignment_id JOIN jobs j ON j.id = a.job_id WHERE j.created_by = (SELECT id FROM users WHERE email='sup2@t.test') AND wc.work_date BETWEEN ? AND ?`, [from, today])).n);
  assert.equal(s1.kpis.total_wages, own1);
  assert.equal(s2.kpis.total_wages, own2);
  assert.notEqual(own1, own2);
  assert.equal(sum(s1.bars.wages_by_job.map((x) => x.value)), own1);
  assert.ok(!JSON.stringify(s1).includes('Second supervisor job'));    // never shows the other supervisor's job
  assert.ok(!JSON.stringify(s2).includes('Bag Loading (Demo Job)'));
  assert.equal(s1.jobs.length, 1); assert.equal(s2.jobs.length, 1);
  // job filter
  assert.equal((await api('GET', '/api/analytics/supervisor' + q({ job_id: s2.jobs[0].id }), { token: tk.sup })).status, 403);
  const filtered = await api('GET', '/api/analytics/supervisor' + q({ from, to: today, job_id: s1.jobs[0].id }), { token: tk.sup });
  assert.equal(filtered.status, 200); assert.equal(filtered.data.kpis.total_wages, own1);
  // attendance cards agree with the pie chart
  assert.equal(sumDist(s1.distributions.attendance_status), (await one(`SELECT COUNT(*) AS n FROM attendance att JOIN assignments a ON a.id = att.assignment_id JOIN jobs j ON j.id = a.job_id WHERE j.created_by = ? AND att.work_date BETWEEN ? AND ?`, [id.sup, from, today])).n);
});

test('finance: payroll stages, payment totals and the "approved is not paid" rule', async () => {
  const before = (await api('GET', '/api/analytics/finance' + q({ from, to: today }), { token: tk.fin })).data;
  const approved = Number((await one('SELECT COALESCE(SUM(total_pay),0) AS n FROM wage_calculations WHERE work_date BETWEEN ? AND ?', [from, today])).n);
  assert.equal(before.kpis.approved_wages_total, approved);
  assert.equal(sumDist(before.distributions.wage_pipeline), approved);                 // every approved wage is in exactly one stage
  assert.equal(before.kpis.paid_total, 0);                                             // approved wages are NOT payments
  assert.equal(before.distributions.wage_pipeline.find((x) => x.label === 'Not in a payroll yet').value, approved);
  // create, approve and partly pay a payroll
  const p = await api('POST', '/api/payroll', { token: tk.fin, body: { name: 'Analytics payroll', period_type: 'weekly', start_date: from, end_date: today } });
  assert.equal(p.status, 201);
  const mid = (await api('GET', '/api/analytics/finance' + q({ from, to: today }), { token: tk.fin })).data;
  assert.equal(sumDist(mid.distributions.wage_pipeline), approved);
  assert.equal(mid.distributions.wage_pipeline.find((x) => x.label === 'In a draft payroll').value, approved);
  await api('POST', `/api/payroll/${p.data.id}/approve`, { token: tk.fin });
  const item = p.data.items[0];
  const pay = await api('POST', '/api/payments', { token: tk.fin, body: { payroll_item_id: item.id, method: 'mobile_money', reference: 'AN-001', payment_date: today } });
  assert.equal(pay.status, 201);
  const after = (await api('GET', '/api/analytics/finance' + q({ from, to: today }), { token: tk.fin })).data;
  const paidSql = Number((await one('SELECT COALESCE(SUM(amount),0) AS n FROM payments WHERE payment_date BETWEEN ? AND ?', [from, today])).n);
  assert.equal(after.kpis.paid_total, paidSql); assert.equal(paidSql, item.total_pay);
  assert.equal(sum(after.lines.payments.series[0].data), paidSql);
  assert.equal(sumDist(after.distributions.payments_by_method), paidSql);
  assert.equal(after.distributions.payments_by_method[0].label, 'mobile_money');
  assert.equal(sumDist(after.distributions.wage_pipeline), approved);
  assert.equal(after.distributions.wage_pipeline.find((x) => x.label === 'Paid').value, item.total_pay);
  const totalLines = Number((await one('SELECT SUM(total_pay) AS n FROM payroll_items')).n);
  assert.equal(sumDist(after.distributions.payroll_line_status), totalLines);
  assert.equal(after.progress.payroll_processing.done, item.total_pay); assert.equal(after.progress.payroll_processing.total, totalLines);
  assert.equal(after.bars.payroll_periods.series[0].data.at(-1), totalLines);
  assert.ok(after.notes[0].includes('NOT payments'));
});

test('worker: sees only their own figures; nothing about other workers', async () => {
  const a = (await api('GET', '/api/analytics/worker' + q({ from, to: today }), { token: tk.w1 })).data;
  const b = (await api('GET', '/api/analytics/worker' + q({ from, to: today }), { token: tk.w3 })).data;
  const own = (uid) => one('SELECT COALESCE(SUM(total_pay),0) AS n FROM wage_calculations WHERE worker_id = ? AND work_date BETWEEN ? AND ?', [uid, from, today]).then((r) => Number(r.n));
  assert.equal(a.kpis.total_earned, await own(id.w1));
  assert.equal(b.kpis.total_earned, await own(id.w3));
  assert.equal(sum(a.lines.wages.series[0].data), a.kpis.total_earned);
  assert.equal(sumDist(a.distributions.wage_payment), a.kpis.total_earned);
  assert.ok(a.kpis.total_earned !== b.kpis.total_earned);
  const text = JSON.stringify(a);
  assert.ok(!text.includes('Demo Worker Two') && !text.includes('Demo Worker Three') && !text.includes('Demo Supervisor'));
  assert.equal(a.recent_attendance.length > 0, true);
  // today's status follows what really happened
  const st0 = (await api('GET', '/api/analytics/worker', { token: tk.w3 })).data.kpis.today_status;
  assert.equal(st0, 'Not clocked in yet');
  await api('POST', '/api/attendance/clock-in', { token: tk.w3, body: {} });
  assert.ok((await api('GET', '/api/analytics/worker', { token: tk.w3 })).data.kpis.today_status.startsWith('Clocked in at'));
  await api('POST', '/api/attendance/clock-out', { token: tk.w3, body: {} });
  assert.ok((await api('GET', '/api/analytics/worker', { token: tk.w3 })).data.kpis.today_status.startsWith('Clocked out at'));
  // payments the worker received
  const w1pay = Number((await one('SELECT COALESCE(SUM(pay.amount),0) AS n FROM payments pay JOIN payroll_items pi ON pi.id = pay.payroll_item_id WHERE pi.worker_id = ? AND pay.payment_date BETWEEN ? AND ?', [id.w1, from, today])).n);
  assert.equal((await api('GET', '/api/analytics/worker' + q({ from, to: today }), { token: tk.w1 })).data.kpis.payments_received, w1pay);
});

test('analytics is read-only: calling it changes no records', async () => {
  const counts = async () => JSON.stringify(await Promise.all(['users', 'attendance', 'wage_calculations', 'payments', 'payroll_items', 'audit_logs'].map(async (t) => (await one(`SELECT COUNT(*) AS n FROM ${t}`)).n)));
  const before = await counts();
  for (const [r, t] of [['admin', 'admin'], ['supervisor', 'sup'], ['finance', 'fin'], ['worker', 'w1']]) await api('GET', `/api/analytics/${r}` + q({ from, to: today }), { token: tk[t] });
  assert.equal(await counts(), before);
});
