// Chart-ready, role-scoped analytics for the dashboards. READ ONLY: nothing here changes any record.
// Every figure is calculated from the real tables with parameterised SQL. Wages are NOT recalculated here:
// the sums use the amounts already stored by the existing wage engine (wage_calculations, payroll_items, payments).
const router = require('express').Router();
const { query } = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');
const { HttpError, forbidden } = require('../utils/httpError');
const T = require('../utils/time');

router.use(authenticate);

// ---------- helpers ----------
function parseRange(req) {
  const today = T.todayStr();
  const to = req.query.to || today;
  const from = req.query.from || T.addDays(to, -29);
  if (!T.isValidDate(from) || !T.isValidDate(to)) throw new HttpError(400, 'Please give valid dates (YYYY-MM-DD).');
  if (to < from) throw new HttpError(400, 'The end date cannot be before the start date.');
  const days = Math.round((T.toMs(to) - T.toMs(from)) / 86400000) + 1;
  if (days > 366) throw new HttpError(400, 'Choose a period of at most 366 days.');
  let interval = req.query.interval;
  if (interval && !['day', 'week', 'month'].includes(interval)) throw new HttpError(400, 'Interval must be day, week or month.');
  if (!interval) interval = days > 92 ? 'week' : 'day';
  return { from, to, interval, days };
}
const bucketSql = (col, interval) => (interval === 'month' ? `DATE_FORMAT(${col}, '%Y-%m-01')` : interval === 'week' ? `DATE_SUB(DATE(${col}), INTERVAL WEEKDAY(${col}) DAY)` : `DATE(${col})`);
function bucketList(from, to, interval) {
  const out = [];
  let cur = from;
  if (interval === 'week') { const dow = (new Date(T.toMs(from)).getUTCDay() + 6) % 7; cur = T.addDays(from, -dow); }
  if (interval === 'month') cur = from.slice(0, 7) + '-01';
  while (cur <= to) {
    out.push(cur);
    if (interval === 'month') { const y = +cur.slice(0, 4), m = +cur.slice(5, 7); cur = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`; }
    else cur = T.addDays(cur, interval === 'week' ? 7 : 1);
  }
  return out;
}
function timeSeries(rows, buckets, defs) {
  const map = new Map(rows.map((r) => [String(r.b).slice(0, 10), r]));
  return { labels: buckets, series: defs.map(([name, key]) => ({ name, data: buckets.map((b) => Number(map.get(b)?.[key] || 0)) })) };
}
const dist = (rows, order) => {
  const out = rows.map((r) => ({ label: r.label, value: Number(r.value || 0) }));
  if (order) out.sort((a, b) => ((order.indexOf(a.label) + 99) % 99) - ((order.indexOf(b.label) + 99) % 99));
  return out;
};
const one = async (sql, p = []) => (await query(sql, p))[0];
const num = (v) => Number(v || 0);
const meta = (r) => ({ from: r.from, to: r.to, interval: r.interval, generated_at: T.nowStr(), currency: 'UGX' });
async function demoLoaded() { return (await one("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'DEMO_DATA_LOADED'")).n > 0; }
const REVIEWABLE = "att.attendance_status IN ('Completed','Missed Clock-out')";
const APPROVAL_ORDER = ['Pending Approval', 'Approved', 'Rejected', 'Correction Requested'];
const ATT_ORDER = ['Completed', 'In Progress', 'Missed Clock-out', 'Absent'];
const lv = (rows) => rows.map((x) => ({ label: x.label, value: num(x.value) }));

// ================= ADMINISTRATOR =================
router.get('/admin', authorize('admin'), async (req, res) => {
  const r = parseRange(req), P = [r.from, r.to];
  const buckets = bucketList(r.from, r.to, r.interval);
  const k = {};
  const u = await one(`SELECT COUNT(*) AS total, SUM(role='worker') AS workers, SUM(role='worker' AND status='active') AS active_workers, SUM(status='pending') AS pending_activation,
                       SUM(status='inactive') AS inactive_users, SUM(role='supervisor') AS supervisors, SUM(role='finance') AS finance_users FROM users`);
  Object.assign(k, { total_users: num(u.total), workers: num(u.workers), active_workers: num(u.active_workers), pending_activation: num(u.pending_activation), inactive_users: num(u.inactive_users), supervisors: num(u.supervisors), finance_users: num(u.finance_users) });
  k.clocked_in_now = num((await one("SELECT COUNT(*) AS n FROM attendance WHERE attendance_status = 'In Progress'")).n);
  k.pending_timesheets = num((await one("SELECT COUNT(*) AS n FROM attendance att WHERE att.approval_status = 'Pending Approval' AND " + REVIEWABLE)).n);
  k.active_assignments = num((await one("SELECT COUNT(*) AS n FROM assignments WHERE status = 'active'")).n);
  k.active_jobs = num((await one("SELECT COUNT(*) AS n FROM jobs WHERE status = 'active'")).n);
  const w = await one('SELECT COUNT(*) AS n, COALESCE(SUM(total_pay),0) AS total, COALESCE(SUM(overtime_hours),0) AS ot FROM wage_calculations WHERE work_date BETWEEN ? AND ?', P);
  Object.assign(k, { approved_wage_records: num(w.n), total_wages: num(w.total), overtime_hours: num(w.ot) });
  k.absent_in_period = num((await one("SELECT COUNT(*) AS n FROM attendance WHERE attendance_status = 'Absent' AND work_date BETWEEN ? AND ?", P)).n);
  const out = await one(`SELECT (SELECT COALESCE(SUM(CASE WHEN status <> 'Paid' THEN total_pay END),0) FROM payroll_items) AS unpaid_lines,
                                (SELECT COALESCE(SUM(total_pay),0) FROM wage_calculations WHERE payroll_item_id IS NULL) AS not_in_payroll`);
  k.outstanding_wages = num(out.unpaid_lines) + num(out.not_in_payroll);

  const dists = {
    users_by_role: dist(await query("SELECT role AS label, COUNT(*) AS value FROM users GROUP BY role")),
    users_by_status: dist(await query("SELECT status AS label, COUNT(*) AS value FROM users GROUP BY status")),
    attendance_status: dist(await query("SELECT attendance_status AS label, COUNT(*) AS value FROM attendance WHERE work_date BETWEEN ? AND ? GROUP BY attendance_status", P), ATT_ORDER),
    approval_status: dist(await query(`SELECT att.approval_status AS label, COUNT(*) AS value FROM attendance att WHERE att.work_date BETWEEN ? AND ? AND ${REVIEWABLE} GROUP BY att.approval_status`, P), APPROVAL_ORDER),
    assignment_status: dist(await query("SELECT status AS label, COUNT(*) AS value FROM assignments GROUP BY status")),
    job_status: dist(await query("SELECT status AS label, COUNT(*) AS value FROM jobs GROUP BY status")),
    payment_status: dist(await query(`SELECT pi.status AS label, COALESCE(SUM(pi.total_pay),0) AS value FROM payroll_items pi JOIN payroll_periods pp ON pp.id = pi.period_id
                                      WHERE pp.end_date >= ? AND pp.start_date <= ? GROUP BY pi.status`, P)),
  };
  const bars = {
    wages_by_job: lv(await query(`SELECT j.title AS label, COALESCE(SUM(wc.total_pay),0) AS value FROM wage_calculations wc JOIN assignments a ON a.id = wc.assignment_id JOIN jobs j ON j.id = a.job_id
                               WHERE wc.work_date BETWEEN ? AND ? GROUP BY j.id, j.title ORDER BY value DESC LIMIT 10`, P)),
    attendance_by_job: lv(await query(`SELECT j.title AS label, COUNT(*) AS value FROM attendance att JOIN assignments a ON a.id = att.assignment_id JOIN jobs j ON j.id = a.job_id
                                    WHERE att.work_date BETWEEN ? AND ? AND att.attendance_status <> 'Absent' GROUP BY j.id, j.title ORDER BY value DESC LIMIT 10`, P)),
    workers_by_job: lv(await query(`SELECT j.title AS label, COUNT(DISTINCT a.worker_id) AS value FROM assignments a JOIN jobs j ON j.id = a.job_id WHERE a.status = 'active' GROUP BY j.id, j.title ORDER BY value DESC LIMIT 10`)),
    workers_by_supervisor: lv(await query(`SELECT u.full_name AS label, COUNT(DISTINCT a.worker_id) AS value FROM assignments a JOIN jobs j ON j.id = a.job_id JOIN users u ON u.id = j.created_by
                                        WHERE a.status = 'active' GROUP BY u.id, u.full_name ORDER BY value DESC LIMIT 10`)),
    payments_by_method: lv(await query("SELECT method AS label, COALESCE(SUM(amount),0) AS value FROM payments WHERE payment_date BETWEEN ? AND ? GROUP BY method", P)),
  };
  const att = await query(`SELECT ${bucketSql('work_date', r.interval)} AS b, SUM(attendance_status <> 'Absent') AS records, SUM(attendance_status = 'Absent') AS absent FROM attendance WHERE work_date BETWEEN ? AND ? GROUP BY b`, P);
  const wag = await query(`SELECT ${bucketSql('work_date', r.interval)} AS b, SUM(total_pay) AS wages, SUM(overtime_hours) AS ot FROM wage_calculations WHERE work_date BETWEEN ? AND ? GROUP BY b`, P);
  const reg = await query(`SELECT ${bucketSql('created_at', r.interval)} AS b, COUNT(*) AS n FROM users WHERE role = 'worker' AND DATE(created_at) BETWEEN ? AND ? GROUP BY b`, P);
  const pay = await query(`SELECT ${bucketSql('payment_date', r.interval)} AS b, SUM(amount) AS amount, COUNT(*) AS n FROM payments WHERE payment_date BETWEEN ? AND ? GROUP BY b`, P);
  const act = await query(`SELECT ${bucketSql('created_at', r.interval)} AS b, COUNT(*) AS n FROM audit_logs WHERE DATE(created_at) BETWEEN ? AND ? GROUP BY b`, P);
  const lines = {
    attendance: timeSeries(att, buckets, [['Attendance records', 'records'], ['Absent', 'absent']]),
    wages: timeSeries(wag, buckets, [['Wages (UGX)', 'wages']]),
    overtime: timeSeries(wag, buckets, [['Overtime hours', 'ot']]),
    registrations: timeSeries(reg, buckets, [['New workers', 'n']]),
    payments: timeSeries(pay, buckets, [['Payments recorded (UGX)', 'amount']]),
    activity: timeSeries(act, buckets, [['System actions logged', 'n']]),
  };
  const tsDone = num(dists.approval_status.find((x) => x.label === 'Approved')?.value);
  const tsTotal = dists.approval_status.reduce((s, x) => s + x.value, 0);
  const pl = await one(`SELECT COALESCE(SUM(CASE WHEN pi.status = 'Paid' THEN pi.total_pay END),0) AS paid, COALESCE(SUM(pi.total_pay),0) AS total FROM payroll_items pi JOIN payroll_periods pp ON pp.id = pi.period_id WHERE pp.end_date >= ? AND pp.start_date <= ?`, P);
  const jb = await one("SELECT COALESCE(SUM(status = 'completed'),0) AS done, COUNT(*) AS total FROM jobs");
  res.json({
    meta: meta(r), demo_data: await demoLoaded(), kpis: k, distributions: dists, bars, lines,
    progress: { timesheet_approval: { done: tsDone, total: tsTotal }, payroll_processing: { done: num(pl.paid), total: num(pl.total), unit: 'UGX' }, job_completion: { done: num(jb.done), total: num(jb.total) } },
    unavailable: [
      { metric: 'Workers by department, department filters, department wage totals', reason: 'Version 1 has no departments. Job titles are used as the grouping instead.' },
      { metric: 'Completed and pending tasks', reason: 'Version 1 has jobs and shifts but no task records. Job completion is shown instead.' },
      { metric: 'Failed payments', reason: 'Version 1 records only successful payments. There is no failed-payment status.' },
    ],
  });
});

// ================= SUPERVISOR (own jobs only) =================
router.get('/supervisor', authorize('supervisor'), async (req, res) => {
  const r = parseRange(req), uid = req.user.id;
  const myJobs = await query('SELECT id, title, status FROM jobs WHERE created_by = ? ORDER BY title', [uid]);
  let jobId = null;
  if (req.query.job_id) {
    jobId = Number(req.query.job_id);
    if (!myJobs.some((j) => j.id === jobId)) throw forbidden('You can only view analytics for jobs you created.');
  }
  const jobCond = jobId ? ' AND j.id = ?' : '';
  const jp = jobId ? [jobId] : [];
  const P = [uid, ...jp, r.from, r.to];
  const buckets = bucketList(r.from, r.to, r.interval);
  const base = `FROM attendance att JOIN assignments a ON a.id = att.assignment_id JOIN jobs j ON j.id = a.job_id WHERE j.created_by = ?${jobCond}`;
  const k = {};
  k.my_workers = num((await one(`SELECT COUNT(DISTINCT a.worker_id) AS n FROM assignments a JOIN jobs j ON j.id = a.job_id WHERE a.status = 'active' AND j.created_by = ?${jobCond}`, [uid, ...jp])).n);
  k.clocked_in_now = num((await one(`SELECT COUNT(*) AS n ${base} AND att.attendance_status = 'In Progress'`, [uid, ...jp])).n);
  k.pending_timesheets = num((await one(`SELECT COUNT(*) AS n ${base} AND att.approval_status = 'Pending Approval' AND ${REVIEWABLE}`, [uid, ...jp])).n);
  k.active_assignments = num((await one(`SELECT COUNT(*) AS n FROM assignments a JOIN jobs j ON j.id = a.job_id WHERE a.status = 'active' AND j.created_by = ?${jobCond}`, [uid, ...jp])).n);
  k.active_jobs = myJobs.filter((j) => j.status === 'active' && (!jobId || j.id === jobId)).length;
  const w = await one(`SELECT COUNT(*) AS n, COALESCE(SUM(wc.total_pay),0) AS total, COALESCE(SUM(wc.overtime_hours),0) AS ot FROM wage_calculations wc JOIN assignments a ON a.id = wc.assignment_id JOIN jobs j ON j.id = a.job_id
                       WHERE j.created_by = ?${jobCond} AND wc.work_date BETWEEN ? AND ?`, P);
  Object.assign(k, { approved_wage_records: num(w.n), total_wages: num(w.total), overtime_hours: num(w.ot) });
  const ex = await one(`SELECT COALESCE(SUM(att.is_late = 1),0) AS late, COALESCE(SUM(att.attendance_status = 'Absent'),0) AS absent, COALESCE(SUM(att.attendance_status = 'Missed Clock-out'),0) AS missed,
                        COALESCE(SUM(att.location_flag = 1),0) AS location ${base} AND att.work_date BETWEEN ? AND ?`, P);
  Object.assign(k, { late: num(ex.late), absent: num(ex.absent), missed_clock_out: num(ex.missed), pending_corrections: num((await one(`SELECT COUNT(*) AS n FROM attendance_corrections c JOIN attendance att ON att.id = c.attendance_id JOIN assignments a ON a.id = att.assignment_id JOIN jobs j ON j.id = a.job_id WHERE c.status = 'pending' AND j.created_by = ?${jobCond}`, [uid, ...jp])).n) });

  const dists = {
    attendance_status: dist(await query(`SELECT att.attendance_status AS label, COUNT(*) AS value ${base} AND att.work_date BETWEEN ? AND ? GROUP BY att.attendance_status`, P), ATT_ORDER),
    approval_status: dist(await query(`SELECT att.approval_status AS label, COUNT(*) AS value ${base} AND att.work_date BETWEEN ? AND ? AND ${REVIEWABLE} GROUP BY att.approval_status`, P), APPROVAL_ORDER),
    assignment_status: dist(await query(`SELECT a.status AS label, COUNT(*) AS value FROM assignments a JOIN jobs j ON j.id = a.job_id WHERE j.created_by = ?${jobCond} GROUP BY a.status`, [uid, ...jp])),
  };
  const bars = {
    exceptions: [{ label: 'Late', value: k.late }, { label: 'Absent', value: k.absent }, { label: 'Missed clock-out', value: k.missed_clock_out }, { label: 'Outside worksite', value: num(ex.location) }],
    hours_by_worker: lv(await query(`SELECT u.full_name AS label, COALESCE(SUM(att.total_hours),0) AS value FROM attendance att JOIN users u ON u.id = att.worker_id JOIN assignments a ON a.id = att.assignment_id JOIN jobs j ON j.id = a.job_id
                                     WHERE j.created_by = ?${jobCond} AND att.approval_status = 'Approved' AND att.attendance_status = 'Completed' AND att.work_date BETWEEN ? AND ? GROUP BY u.id, u.full_name ORDER BY value DESC LIMIT 10`, P)),
    assignments_by_job: lv(await query(`SELECT j.title AS label, COUNT(*) AS value FROM assignments a JOIN jobs j ON j.id = a.job_id WHERE a.status = 'active' AND j.created_by = ?${jobCond} GROUP BY j.id, j.title ORDER BY value DESC LIMIT 10`, [uid, ...jp])),
    wages_by_job: lv(await query(`SELECT j.title AS label, COALESCE(SUM(wc.total_pay),0) AS value FROM wage_calculations wc JOIN assignments a ON a.id = wc.assignment_id JOIN jobs j ON j.id = a.job_id WHERE j.created_by = ?${jobCond} AND wc.work_date BETWEEN ? AND ? GROUP BY j.id, j.title ORDER BY value DESC LIMIT 10`, P)),
  };
  const att = await query(`SELECT ${bucketSql('att.work_date', r.interval)} AS b, SUM(att.attendance_status <> 'Absent') AS records, SUM(att.attendance_status = 'Absent') AS absent, COALESCE(SUM(att.total_hours),0) AS hours ${base} AND att.work_date BETWEEN ? AND ? GROUP BY b`, P);
  const appr = await query(`SELECT ${bucketSql('att.approved_at', r.interval)} AS b, COUNT(*) AS n ${base} AND att.approved_by IS NOT NULL AND att.approval_status = 'Approved' AND DATE(att.approved_at) BETWEEN ? AND ? GROUP BY b`, P);
  const lines = {
    attendance: timeSeries(att, buckets, [['Attendance records', 'records'], ['Absent', 'absent']]),
    hours: timeSeries(att, buckets, [['Hours worked', 'hours']]),
    approvals: timeSeries(appr, buckets, [['Timesheets approved', 'n']]),
  };
  const tsDone = num(dists.approval_status.find((x) => x.label === 'Approved')?.value);
  const jb = myJobs.filter((j) => !jobId || j.id === jobId);
  res.json({
    meta: { ...meta(r), job_id: jobId }, demo_data: await demoLoaded(), jobs: myJobs, kpis: k, distributions: dists, bars, lines,
    progress: { timesheet_approval: { done: tsDone, total: dists.approval_status.reduce((s, x) => s + x.value, 0) }, job_completion: { done: jb.filter((j) => j.status === 'completed').length, total: jb.length } },
    unavailable: [{ metric: 'Team / department filter, task completion', reason: 'Version 1 has no teams, departments or task records. Use the Job filter instead.' }],
  });
});

// ================= FINANCE =================
router.get('/finance', authorize('finance'), async (req, res) => {
  const r = parseRange(req), P = [r.from, r.to];
  const buckets = bucketList(r.from, r.to, r.interval);
  const k = {};
  const w = await one('SELECT COUNT(*) AS n, COALESCE(SUM(total_pay),0) AS total, COALESCE(SUM(overtime_hours),0) AS ot FROM wage_calculations WHERE work_date BETWEEN ? AND ?', P);
  Object.assign(k, { approved_wage_records: num(w.n), approved_wages_total: num(w.total), overtime_hours: num(w.ot) });
  const nip = await one('SELECT COUNT(*) AS n, COALESCE(SUM(total_pay),0) AS total FROM wage_calculations WHERE payroll_item_id IS NULL');
  const un = await one("SELECT COALESCE(SUM(CASE WHEN status <> 'Paid' THEN total_pay END),0) AS total FROM payroll_items");
  Object.assign(k, { wages_not_in_payroll: num(nip.total), wage_records_not_in_payroll: num(nip.n), unpaid_payroll_lines: num(un.total), outstanding_total: num(nip.total) + num(un.total) });
  const pay = await one('SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM payments WHERE payment_date BETWEEN ? AND ?', P);
  Object.assign(k, { paid_total: num(pay.total), payments_count: num(pay.n) });
  k.timesheets_awaiting_approval = num((await one("SELECT COUNT(*) AS n FROM attendance att WHERE att.approval_status = 'Pending Approval' AND " + REVIEWABLE)).n);
  k.draft_payrolls = num((await one("SELECT COUNT(*) AS n FROM payroll_periods WHERE status = 'Draft'")).n);

  const pipe = await query(`SELECT CASE WHEN wc.payroll_item_id IS NULL THEN 'Not in a payroll yet'
                                        WHEN pi.status = 'Paid' THEN 'Paid'
                                        WHEN pp.status = 'Draft' THEN 'In a draft payroll'
                                        ELSE 'In an approved payroll (unpaid)' END AS label, COALESCE(SUM(wc.total_pay),0) AS value
                            FROM wage_calculations wc LEFT JOIN payroll_items pi ON pi.id = wc.payroll_item_id LEFT JOIN payroll_periods pp ON pp.id = pi.period_id
                            WHERE wc.work_date BETWEEN ? AND ? GROUP BY label`, P);
  const dists = {
    wage_pipeline: dist(pipe, ['Not in a payroll yet', 'In a draft payroll', 'In an approved payroll (unpaid)', 'Paid']),
    payroll_line_status: dist(await query(`SELECT pi.status AS label, COALESCE(SUM(pi.total_pay),0) AS value FROM payroll_items pi JOIN payroll_periods pp ON pp.id = pi.period_id WHERE pp.end_date >= ? AND pp.start_date <= ? GROUP BY pi.status`, P)),
    payments_by_method: dist(await query('SELECT method AS label, COALESCE(SUM(amount),0) AS value FROM payments WHERE payment_date BETWEEN ? AND ? GROUP BY method', P)),
  };
  const bars = {
    wages_by_job: lv(await query(`SELECT j.title AS label, COALESCE(SUM(wc.total_pay),0) AS value FROM wage_calculations wc JOIN assignments a ON a.id = wc.assignment_id JOIN jobs j ON j.id = a.job_id WHERE wc.work_date BETWEEN ? AND ? GROUP BY j.id, j.title ORDER BY value DESC LIMIT 10`, P)),
    payments_by_method: dists.payments_by_method,
  };
  const periods = await query(`SELECT pp.name, COALESCE(SUM(pi.total_pay),0) AS total, COALESCE(SUM(CASE WHEN pi.status = 'Paid' THEN pi.total_pay END),0) AS paid FROM payroll_periods pp LEFT JOIN payroll_items pi ON pi.period_id = pp.id
                               GROUP BY pp.id, pp.name ORDER BY pp.id DESC LIMIT 8`);
  periods.reverse();
  bars.payroll_periods = { labels: periods.map((p) => p.name), series: [{ name: 'Total (UGX)', data: periods.map((p) => num(p.total)) }, { name: 'Paid (UGX)', data: periods.map((p) => num(p.paid)) }] };
  const wag = await query(`SELECT ${bucketSql('work_date', r.interval)} AS b, SUM(total_pay) AS wages, SUM(overtime_hours) AS ot FROM wage_calculations WHERE work_date BETWEEN ? AND ? GROUP BY b`, P);
  const pys = await query(`SELECT ${bucketSql('payment_date', r.interval)} AS b, SUM(amount) AS amount FROM payments WHERE payment_date BETWEEN ? AND ? GROUP BY b`, P);
  const lines = {
    wages: timeSeries(wag, buckets, [['Approved wages (UGX)', 'wages']]),
    payments: timeSeries(pys, buckets, [['Payments recorded (UGX)', 'amount']]),
    overtime: timeSeries(wag, buckets, [['Overtime hours', 'ot']]),
  };
  const pl = await one(`SELECT COALESCE(SUM(CASE WHEN pi.status = 'Paid' THEN pi.total_pay END),0) AS paid, COALESCE(SUM(pi.total_pay),0) AS total FROM payroll_items pi JOIN payroll_periods pp ON pp.id = pi.period_id WHERE pp.end_date >= ? AND pp.start_date <= ?`, P);
  res.json({
    meta: meta(r), demo_data: await demoLoaded(), kpis: k, distributions: dists, bars, lines,
    progress: { payroll_processing: { done: num(pl.paid), total: num(pl.total), unit: 'UGX' } },
    notes: ['"Approved wages" are wages calculated from supervisor-approved timesheets. They are NOT payments. Only "Payments recorded" counts money recorded as paid.'],
    unavailable: [{ metric: 'Failed payments, department totals', reason: 'Version 1 records only successful payments and has no departments.' }],
  });
});

// ================= WORKER (own records only) =================
router.get('/worker', authorize('worker'), async (req, res) => {
  const r = parseRange(req), uid = req.user.id, P = [uid, r.from, r.to];
  const buckets = bucketList(r.from, r.to, r.interval);
  const today = T.todayStr();
  const k = {};
  const cur = await query(`SELECT j.title, j.location, a.rate_type, a.rate FROM assignments a JOIN jobs j ON j.id = a.job_id WHERE a.worker_id = ? AND a.status = 'active' AND j.status = 'active'`, [uid]);
  k.active_assignments = cur.length;
  const td = await query(`SELECT att.clock_in, att.clock_out, att.attendance_status FROM attendance att WHERE att.worker_id = ? AND att.work_date = ? ORDER BY att.id DESC LIMIT 1`, [uid, today]);
  const shiftToday = num((await one('SELECT COUNT(*) AS n FROM shifts s JOIN assignments a ON a.id = s.assignment_id WHERE a.worker_id = ? AND s.shift_date = ?', [uid, today])).n);
  k.today_status = td.length ? (td[0].attendance_status === 'In Progress' ? `Clocked in at ${String(td[0].clock_in).slice(11, 16)}` : td[0].attendance_status === 'Completed' ? `Clocked out at ${String(td[0].clock_out).slice(11, 16)}` : td[0].attendance_status) : shiftToday ? 'Not clocked in yet' : 'No shift today';
  const h = await one(`SELECT COALESCE(SUM(total_hours),0) AS hours, COUNT(*) AS shifts FROM attendance WHERE worker_id = ? AND approval_status = 'Approved' AND attendance_status = 'Completed' AND work_date BETWEEN ? AND ?`, P);
  Object.assign(k, { approved_hours: num(h.hours), completed_shifts: num(h.shifts) });
  const earned = await one('SELECT COALESCE(SUM(total_pay),0) AS total, COALESCE(SUM(overtime_pay),0) AS ot FROM wage_calculations WHERE worker_id = ? AND work_date BETWEEN ? AND ?', P);
  Object.assign(k, { total_earned: num(earned.total), overtime_pay: num(earned.ot) });
  k.unpaid_wages = num((await one(`SELECT COALESCE(SUM(wc.total_pay),0) AS n FROM wage_calculations wc LEFT JOIN payroll_items pi ON pi.id = wc.payroll_item_id WHERE wc.worker_id = ? AND (wc.payroll_item_id IS NULL OR pi.status <> 'Paid')`, [uid])).n);
  k.payments_received = num((await one(`SELECT COALESCE(SUM(pay.amount),0) AS n FROM payments pay JOIN payroll_items pi ON pi.id = pay.payroll_item_id WHERE pi.worker_id = ? AND pay.payment_date BETWEEN ? AND ?`, P)).n);
  const dists = {
    attendance_status: dist(await query('SELECT attendance_status AS label, COUNT(*) AS value FROM attendance WHERE worker_id = ? AND work_date BETWEEN ? AND ? GROUP BY attendance_status', P), ATT_ORDER),
    approval_status: dist(await query(`SELECT att.approval_status AS label, COUNT(*) AS value FROM attendance att WHERE att.worker_id = ? AND att.work_date BETWEEN ? AND ? AND ${REVIEWABLE} GROUP BY att.approval_status`, P), APPROVAL_ORDER),
    wage_payment: dist(await query(`SELECT CASE WHEN pi.status = 'Paid' THEN 'Paid' ELSE 'Not yet paid' END AS label, COALESCE(SUM(wc.total_pay),0) AS value FROM wage_calculations wc LEFT JOIN payroll_items pi ON pi.id = wc.payroll_item_id
                                    WHERE wc.worker_id = ? AND wc.work_date BETWEEN ? AND ? GROUP BY label`, P)),
  };
  const hrs = await query(`SELECT ${bucketSql('work_date', r.interval)} AS b, COALESCE(SUM(total_hours),0) AS hours FROM attendance WHERE worker_id = ? AND attendance_status = 'Completed' AND work_date BETWEEN ? AND ? GROUP BY b`, P);
  const wag = await query(`SELECT ${bucketSql('work_date', r.interval)} AS b, SUM(total_pay) AS wages FROM wage_calculations WHERE worker_id = ? AND work_date BETWEEN ? AND ? GROUP BY b`, P);
  const pys = await query(`SELECT ${bucketSql('pay.payment_date', r.interval)} AS b, SUM(pay.amount) AS amount FROM payments pay JOIN payroll_items pi ON pi.id = pay.payroll_item_id WHERE pi.worker_id = ? AND pay.payment_date BETWEEN ? AND ? GROUP BY b`, P);
  const lines = {
    hours: timeSeries(hrs, buckets, [['Hours worked', 'hours']]),
    wages: timeSeries(wag, buckets, [['Wages earned (UGX)', 'wages']]),
  };
  const bars = { payments: timeSeries(pys, buckets, [['Payments received (UGX)', 'amount']]) };
  const recent = await query(`SELECT att.work_date, att.clock_in, att.clock_out, att.total_hours, att.attendance_status, att.approval_status, att.is_late FROM attendance att WHERE att.worker_id = ? ORDER BY att.work_date DESC, att.id DESC LIMIT 7`, [uid]);
  res.json({
    meta: meta(r), demo_data: await demoLoaded(), kpis: k, assignments: cur, distributions: dists, bars, lines, recent_attendance: recent,
    progress: { timesheet_approval: { done: num(dists.approval_status.find((x) => x.label === 'Approved')?.value), total: dists.approval_status.reduce((s, x) => s + x.value, 0) } },
    unavailable: [],
  });
});

module.exports = router;
