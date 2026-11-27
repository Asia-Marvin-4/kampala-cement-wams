// Role-specific, data-driven dashboards. Every figure comes from /api/analytics/<role> (real, role-scoped data).
(function () {
  const A = window.App;
  const first = () => A.user.full_name.split(' ')[0];
  const H = (path, q) => '#/' + path + (q ? A.qs(q) : '');
  const section = (t, icon) => `<div class="section-title"><i class="bi ${icon}"></i> ${A.esc(t)}</div>`;
  const row = (inner, cls = '') => `<div class="row g-3 ${cls}">${inner}</div>`;
  const retry = (box) => A.on(box, { retry: () => A.refresh() });

  async function render(box, role, build) {
    box.innerHTML = A.dashSkeleton();
    const r = A.dashRange();
    let data, extra;
    try {
      [data, extra] = await Promise.all([A.get(`/analytics/${role}${A.qs(r)}`), build.extra ? build.extra() : null]);
    } catch (e) { box.innerHTML = A.title('Dashboard') + A.errorPanel(e.message); retry(box); return; }
    const filters = A.filterBar({ from: data.meta.from, to: data.meta.to, interval: data.meta.interval, jobs: data.jobs, jobId: data.meta.job_id });
    box.innerHTML = A.head(first(), build.roleName, data.meta) + filters + build.html(data, extra);
    build.mount(data, extra);
    A.bindFilters(box); A.bindCsv(box);
    if (build.after) build.after(box, data, extra);
  }

  // ================= ADMINISTRATOR =================
  A.views['admin.dashboard'] = (box) => render(box, 'admin', {
    roleName: 'System Administrator', extra: () => A.get('/dashboard'),
    html: (d, base) => {
      const k = d.kpis, m = d.meta, m2 = { from: m.from, to: m.to };
      return section('Overview', 'bi-speedometer2') + row([
        A.kpi({ icon: 'bi-people', label: 'Total users', value: k.total_users, tone: 'navy', sub: `${k.inactive_users} inactive`, href: H('users') }),
        A.kpi({ icon: 'bi-person-badge', label: 'Workers', value: k.workers, sub: `${k.active_workers} active`, tone: 'good', href: H('users', { role: 'worker' }) }),
        A.kpi({ icon: 'bi-person-plus', label: 'Waiting for activation', value: k.pending_activation, tone: k.pending_activation ? 'warn' : 'teal', href: H('users', { status: 'pending' }) }),
        A.kpi({ icon: 'bi-person-check', label: 'Clocked in now', value: k.clocked_in_now, tone: 'info', href: H('attendance', { status: 'In Progress' }) }),
        A.kpi({ icon: 'bi-hourglass-split', label: 'Timesheets waiting', value: k.pending_timesheets, tone: k.pending_timesheets ? 'warn' : 'coral', href: H('attendance', { approval: 'Pending Approval' }) }),
        A.kpi({ icon: 'bi-briefcase', label: 'Active job assignments', value: k.active_assignments, tone: 'violet', sub: `${k.active_jobs} active jobs` }),
        A.kpi({ icon: 'bi-person-x', label: 'Absent (period)', value: k.absent_in_period, tone: k.absent_in_period ? 'bad' : 'teal', href: H('attendance', { ...m2, status: 'Absent' }) }),
        A.kpi({ icon: 'bi-stopwatch', label: 'Overtime hours (period)', value: A.fmtNum(k.overtime_hours), tone: 'coral' }),
        A.kpi({ icon: 'bi-receipt', label: 'Approved wage records', value: k.approved_wage_records, tone: 'navy', sub: 'in the period' }),
        A.kpi({ icon: 'bi-cash-stack', label: 'Total wages (period)', value: A.money(k.total_wages), tone: 'good', sub: 'from approved timesheets' }),
        A.kpi({ icon: 'bi-exclamation-circle', label: 'Outstanding wages', value: A.money(k.outstanding_wages), tone: k.outstanding_wages ? 'warn' : 'teal', sub: 'not yet paid (all time)' }),
        A.kpi({ icon: 'bi-shield-check', label: 'Staff accounts', value: k.supervisors + k.finance_users, tone: 'violet', sub: `${k.supervisors} supervisors, ${k.finance_users} finance` }),
      ].join(''))
      + section('People and accounts', 'bi-people') + row(
        A.chartCard('role', 'Users by role', 'Click a slice to open the list', 'col-md-6 col-xl-4')
        + A.chartCard('ustatus', 'Account status', 'Click a slice to open the list', 'col-md-6 col-xl-4')
        + A.chartCard('reg', 'New worker registrations', 'Workers who signed up in the period', 'col-xl-4'))
      + section('Attendance', 'bi-calendar-check') + row(
        A.chartCard('att', 'Attendance status', 'Click a slice to see the records', 'col-md-6 col-xl-4')
        + A.chartCard('appr', 'Timesheet approval', 'Completed timesheets by approval status', 'col-md-6 col-xl-4')
        + A.chartCard('atrend', 'Attendance over time', 'Records and absences', 'col-xl-4'))
      + section('Jobs and workload', 'bi-briefcase') + row(
        A.chartCard('wjob', 'Active workers per job', 'Top 10 jobs', 'col-md-6 col-xl-4')
        + A.chartCard('wsup', 'Workers per supervisor', 'Active assignments on each supervisor\'s jobs', 'col-md-6 col-xl-4')
        + A.chartCard('jstat', 'Job status', 'All jobs', 'col-xl-4'))
      + section('Wages and payments', 'bi-cash-coin') + row(
        A.chartCard('wtrend', 'Wages over time', 'Approved wages by work date (UGX)', 'col-lg-6')
        + A.chartCard('ptrend', 'Payments recorded over time', 'By payment date (UGX)', 'col-lg-6')
        + A.chartCard('wbyjob', 'Wages by job', 'Top 10 jobs in the period (UGX)', 'col-md-6 col-xl-4')
        + A.chartCard('pstat', 'Payroll payment status', 'Payroll lines of payrolls overlapping the period (UGX)', 'col-md-6 col-xl-4')
        + A.chartCard('pmeth', 'Payments by method', 'Recorded payments in the period (UGX)', 'col-md-6 col-xl-4')
        + A.chartCard('otrend', 'Overtime over time', 'Overtime hours', 'col-md-6 col-xl-12'))
      + section('Progress', 'bi-bar-chart-steps') + `<div class="chart-card">${A.progress('Timesheet approval', d.progress.timesheet_approval.done, d.progress.timesheet_approval.total)}${A.progress('Payroll processing (paid)', d.progress.payroll_processing.done, d.progress.payroll_processing.total, { money: true })}${A.progress('Job completion', d.progress.job_completion.done, d.progress.job_completion.total)}</div>`
      + section('System activity', 'bi-activity') + row(
        A.chartCard('act', 'System actions logged', 'Logins, approvals, payments and changes', 'col-12 col-xl-6')
        + `<div class="col-12 col-xl-6"><div class="card h-100"><div class="card-header d-flex justify-content-between align-items-center"><span>Recent system activity</span><a class="btn btn-sm btn-outline-primary" href="#/audit">Open audit log</a></div><div class="card-body p-0">${A.table([{ label: 'When', render: (x) => A.dt(x.created_at) }, { label: 'User', render: (x) => A.esc(x.user_name || 'System') }, { label: 'Action', render: (x) => `<span class="badge badge-accent">${A.esc(x.action)}</span>` }, { label: 'Entity', key: 'entity' }], base.recent_activity, 'No activity yet.')}</div></div></div>`)
      + A.unavailableCard(d.unavailable);
    },
    mount: (d) => {
      const m = d.meta, di = d.distributions, b = d.bars, l = d.lines, iv = m.interval, rng = { from: m.from, to: m.to };
      A.mountDoughnut('role', 'Users by role', di.users_by_role, { drill: (x) => { location.hash = H('users', { role: x }); } });
      A.mountDoughnut('ustatus', 'Account status', di.users_by_status, { drill: (x) => { location.hash = H('users', { status: x }); } });
      A.mountLine('reg', 'New worker registrations', l.registrations, { interval: iv });
      A.mountDoughnut('att', 'Attendance status', di.attendance_status, { drill: (x) => { location.hash = H('attendance', { ...rng, status: x }); } });
      A.mountDoughnut('appr', 'Timesheet approval', di.approval_status, { drill: (x) => { location.hash = H('attendance', { ...rng, approval: x }); } });
      A.mountLine('atrend', 'Attendance over time', l.attendance, { interval: iv });
      A.mountBar('wjob', 'Active workers per job', b.workers_by_job, { horizontal: true, seriesName: 'Workers' });
      A.mountBar('wsup', 'Workers per supervisor', b.workers_by_supervisor, { horizontal: true, seriesName: 'Workers' });
      A.mountDoughnut('jstat', 'Job status', di.job_status);
      A.mountLine('wtrend', 'Wages over time', l.wages, { interval: iv, money: true });
      A.mountLine('ptrend', 'Payments recorded over time', l.payments, { interval: iv, money: true });
      A.mountBar('wbyjob', 'Wages by job', b.wages_by_job, { horizontal: true, money: true });
      A.mountDoughnut('pstat', 'Payroll payment status', di.payment_status, { money: true });
      A.mountBar('pmeth', 'Payments by method', b.payments_by_method, { money: true });
      A.mountLine('otrend', 'Overtime over time', l.overtime, { interval: iv });
      A.mountLine('act', 'System actions logged', l.activity, { interval: iv });
    },
  });

  // ================= SUPERVISOR =================
  A.views['supervisor.dashboard'] = (box) => render(box, 'supervisor', {
    roleName: 'Supervisor', extra: () => A.get('/attendance' + A.qs({ approval: 'Pending Approval' })),
    html: (d) => {
      const k = d.kpis, m2 = { from: d.meta.from, to: d.meta.to };
      return section('Overview', 'bi-speedometer2') + row([
        A.kpi({ icon: 'bi-people', label: 'My workers', value: k.my_workers, tone: 'good', href: H('assignments') }),
        A.kpi({ icon: 'bi-person-check', label: 'Clocked in now', value: k.clocked_in_now, tone: 'info', href: H('attendance', { status: 'In Progress' }) }),
        A.kpi({ icon: 'bi-hourglass-split', label: 'Timesheets to review', value: k.pending_timesheets, tone: k.pending_timesheets ? 'warn' : 'coral', href: H('attendance', { approval: 'Pending Approval' }) }),
        A.kpi({ icon: 'bi-pencil-square', label: 'Pending corrections', value: k.pending_corrections, tone: k.pending_corrections ? 'warn' : 'violet', href: H('corrections') }),
        A.kpi({ icon: 'bi-briefcase', label: 'Active assignments', value: k.active_assignments, tone: 'navy', sub: `${k.active_jobs} active jobs` }),
        A.kpi({ icon: 'bi-alarm', label: 'Late (period)', value: k.late, tone: k.late ? 'warn' : 'teal', href: H('attendance', m2) }),
        A.kpi({ icon: 'bi-person-x', label: 'Absent (period)', value: k.absent, tone: k.absent ? 'bad' : 'teal', href: H('attendance', { ...m2, status: 'Absent' }) }),
        A.kpi({ icon: 'bi-box-arrow-right', label: 'Missed clock-outs (period)', value: k.missed_clock_out, tone: k.missed_clock_out ? 'bad' : 'violet', href: H('attendance', { ...m2, status: 'Missed Clock-out' }) }),
        A.kpi({ icon: 'bi-receipt', label: 'Approved wage records', value: k.approved_wage_records, tone: 'navy', sub: 'in the period' }),
        A.kpi({ icon: 'bi-cash-stack', label: 'Wages (period)', value: A.money(k.total_wages), tone: 'good', sub: `overtime ${A.fmtNum(k.overtime_hours)} h` }),
      ].join(''))
      + section('Attendance and exceptions', 'bi-calendar-check') + row(
        A.chartCard('att', 'Attendance status', 'Click a slice to see the records', 'col-md-6 col-xl-4')
        + A.chartCard('appr', 'Timesheet approval', 'Completed timesheets by approval status', 'col-md-6 col-xl-4')
        + A.chartCard('exc', 'Attendance exceptions', 'Late, absent, missed clock-out, outside worksite', 'col-xl-4')
        + A.chartCard('atrend', 'Attendance over time', 'Records and absences', 'col-lg-6')
        + A.chartCard('htrend', 'Hours worked over time', 'Hours on your jobs', 'col-lg-6')
        + A.chartCard('aprtrend', 'Timesheets approved over time', 'Approvals you and other approvers made', 'col-12'))
      + section('Workload', 'bi-diagram-3') + row(
        A.chartCard('hw', 'Approved hours per worker', 'Top 10 workers in the period', 'col-md-6 col-xl-4')
        + A.chartCard('ajob', 'Active assignments per job', 'Assigned workers per job', 'col-md-6 col-xl-4')
        + A.chartCard('wjob', 'Wages by job', 'Top 10 jobs (UGX)', 'col-xl-4'))
      + section('Progress', 'bi-bar-chart-steps') + `<div class="chart-card">${A.progress('Timesheet approval', d.progress.timesheet_approval.done, d.progress.timesheet_approval.total)}${A.progress('Job completion', d.progress.job_completion.done, d.progress.job_completion.total)}</div>`
      + section('Timesheets awaiting your review', 'bi-list-check') + `<div class="card"><div class="card-body p-0" id="pendingTbl"></div></div>` + A.unavailableCard(d.unavailable);
    },
    mount: (d) => {
      const iv = d.meta.interval, di = d.distributions, b = d.bars, l = d.lines, rng = { from: d.meta.from, to: d.meta.to };
      A.mountDoughnut('att', 'Attendance status', di.attendance_status, { drill: (x) => { location.hash = H('attendance', { ...rng, status: x }); } });
      A.mountDoughnut('appr', 'Timesheet approval', di.approval_status, { drill: (x) => { location.hash = H('attendance', { ...rng, approval: x }); } });
      A.mountBar('exc', 'Attendance exceptions', b.exceptions, { seriesName: 'Records' });
      A.mountLine('atrend', 'Attendance over time', l.attendance, { interval: iv });
      A.mountLine('htrend', 'Hours worked over time', l.hours, { interval: iv });
      A.mountLine('aprtrend', 'Timesheets approved over time', l.approvals, { interval: iv });
      A.mountBar('hw', 'Approved hours per worker', b.hours_by_worker, { horizontal: true, seriesName: 'Hours' });
      A.mountBar('ajob', 'Active assignments per job', b.assignments_by_job, { horizontal: true, seriesName: 'Assignments' });
      A.mountBar('wjob', 'Wages by job', b.wages_by_job, { horizontal: true, money: true });
    },
    after: (box, d, pending) => {
      const ready = pending.filter((a) => a.attendance_status === 'Completed');
      box.querySelector('#pendingTbl').innerHTML = A.table(attendanceCols(false), ready, 'Nothing is waiting for approval.');
      attendanceHandlers(box, pending);
      A.enhanceTables(box);
    },
  });

  // ================= FINANCE =================
  A.views['finance.dashboard'] = (box) => render(box, 'finance', {
    roleName: 'Finance Officer', extra: () => A.get('/dashboard'),
    html: (d, base) => {
      const k = d.kpis;
      return `<div class="alert alert-info py-2 small"><i class="bi bi-info-circle me-1"></i>${A.esc(d.notes[0])}</div>` + section('Overview', 'bi-speedometer2') + row([
        A.kpi({ icon: 'bi-receipt', label: 'Approved wages (period)', value: A.money(k.approved_wages_total), tone: 'info', sub: `${k.approved_wage_records} wage records` }),
        A.kpi({ icon: 'bi-inbox', label: 'Not in a payroll yet', value: A.money(k.wages_not_in_payroll), tone: k.wages_not_in_payroll ? 'warn' : 'teal', sub: `${k.wage_records_not_in_payroll} records (all time)`, href: H('wages') }),
        A.kpi({ icon: 'bi-wallet2', label: 'Unpaid payroll lines', value: A.money(k.unpaid_payroll_lines), tone: k.unpaid_payroll_lines ? 'warn' : 'good', href: H('payroll') }),
        A.kpi({ icon: 'bi-exclamation-circle', label: 'Total outstanding', value: A.money(k.outstanding_total), tone: k.outstanding_total ? 'bad' : 'good', sub: 'not yet paid (all time)' }),
        A.kpi({ icon: 'bi-check2-circle', label: 'Payments recorded (period)', value: A.money(k.paid_total), tone: 'good', sub: `${k.payments_count} payments`, href: H('payments') }),
        A.kpi({ icon: 'bi-hourglass-split', label: 'Timesheets awaiting approval', value: k.timesheets_awaiting_approval, tone: 'violet', sub: 'not wages yet' }),
        A.kpi({ icon: 'bi-file-earmark-text', label: 'Draft payrolls', value: k.draft_payrolls, tone: k.draft_payrolls ? 'warn' : 'navy', href: H('payroll') }),
        A.kpi({ icon: 'bi-stopwatch', label: 'Overtime hours (period)', value: A.fmtNum(k.overtime_hours), tone: 'coral' }),
      ].join(''))
      + section('Wages and payments', 'bi-cash-coin') + row(
        A.chartCard('pipe', 'Where the approved wages are', 'Wages in the period by payroll stage (UGX)', 'col-md-6 col-xl-4')
        + A.chartCard('pline', 'Payroll line status', 'Payrolls overlapping the period (UGX)', 'col-md-6 col-xl-4')
        + A.chartCard('pmeth', 'Payments by method', 'Recorded payments in the period (UGX)', 'col-xl-4')
        + A.chartCard('wtrend', 'Approved wages over time', 'By work date (UGX)', 'col-lg-6')
        + A.chartCard('ptrend', 'Payments recorded over time', 'By payment date (UGX)', 'col-lg-6')
        + A.chartCard('wjob', 'Wage expenditure by job', 'Top 10 jobs (UGX)', 'col-md-6 col-xl-4')
        + A.chartCard('pp', 'Recent payrolls: total and paid', 'Latest 8 payrolls (UGX)', 'col-md-6 col-xl-8'))
      + section('Progress', 'bi-bar-chart-steps') + `<div class="chart-card">${A.progress('Payroll processing (paid)', d.progress.payroll_processing.done, d.progress.payroll_processing.total, { money: true })}</div>`
      + section('Recent payments', 'bi-credit-card') + `<div class="card"><div class="card-body p-0">${A.table([{ label: 'Date', key: 'payment_date' }, { label: 'Worker', key: 'worker_name' }, { label: 'Amount', render: (p) => A.money(p.amount) }, { label: 'Reference', key: 'reference' }], base.recent_payments, 'No payments yet.')}</div></div>` + A.unavailableCard(d.unavailable);
    },
    mount: (d) => {
      const iv = d.meta.interval, di = d.distributions, b = d.bars, l = d.lines;
      A.mountDoughnut('pipe', 'Where the approved wages are', di.wage_pipeline, { money: true, drill: (x) => { location.hash = x === 'Not in a payroll yet' ? H('wages') : x === 'Paid' ? H('payments') : H('payroll'); } });
      A.mountDoughnut('pline', 'Payroll line status', di.payroll_line_status, { money: true, drill: () => { location.hash = H('payroll'); } });
      A.mountDoughnut('pmeth', 'Payments by method', di.payments_by_method, { money: true, drill: () => { location.hash = H('payments'); } });
      A.mountLine('wtrend', 'Approved wages over time', l.wages, { interval: iv, money: true });
      A.mountLine('ptrend', 'Payments recorded over time', l.payments, { interval: iv, money: true });
      A.mountBar('wjob', 'Wage expenditure by job', b.wages_by_job, { horizontal: true, money: true });
      A.mountBar('pp', 'Recent payrolls: total and paid', b.payroll_periods, { money: true });
    },
  });

  // ================= WORKER (keeps the original clock-in screen, adds personal analytics below it) =================
  const originalWorker = A.views['worker.dashboard'];
  A.views['worker.dashboard'] = async (box) => {
    await originalWorker(box);
    const host = document.createElement('div'); host.className = 'mt-4'; host.innerHTML = A.dashSkeleton(); box.appendChild(host);
    const r = A.dashRange();
    let d;
    try { d = await A.get('/analytics/worker' + A.qs(r)); } catch (e) { host.innerHTML = A.errorPanel(e.message); host.querySelector('[data-act=retry]').onclick = () => A.refresh(); return; }
    const k = d.kpis, iv = d.meta.interval;
    host.innerHTML = section('My activity', 'bi-graph-up') + A.filterBar({ from: d.meta.from, to: d.meta.to, interval: iv }) + row([
      A.kpi({ icon: 'bi-calendar-day', label: 'Today', value: k.today_status, tone: 'info' }),
      A.kpi({ icon: 'bi-briefcase', label: 'Active assignments', value: k.active_assignments, tone: 'violet' }),
      A.kpi({ icon: 'bi-clock-history', label: 'Approved hours (period)', value: A.fmtNum(k.approved_hours), tone: 'navy', sub: `${k.completed_shifts} shifts` }),
      A.kpi({ icon: 'bi-cash-stack', label: 'Wages earned (period)', value: A.money(k.total_earned), tone: 'good', sub: k.overtime_pay ? `incl. overtime ${A.money(k.overtime_pay)}` : '' }),
      A.kpi({ icon: 'bi-exclamation-circle', label: 'Wages not yet paid', value: A.money(k.unpaid_wages), tone: k.unpaid_wages ? 'warn' : 'teal', sub: 'all time' }),
      A.kpi({ icon: 'bi-check2-circle', label: 'Payments received (period)', value: A.money(k.payments_received), tone: 'good', href: H('payments') }),
    ].join('')) + section('My attendance and pay', 'bi-calendar-check') + row(
      A.chartCard('att', 'My attendance status', 'Click a slice to open my attendance', 'col-md-6 col-xl-4')
      + A.chartCard('appr', 'My timesheet approval', 'Completed timesheets', 'col-md-6 col-xl-4')
      + A.chartCard('wpay', 'My wages: paid and not yet paid', 'Wages in the period (UGX)', 'col-xl-4')
      + A.chartCard('htrend', 'My hours over time', 'Completed shifts', 'col-md-6 col-xl-4')
      + A.chartCard('wtrend', 'My wages over time', 'By work date (UGX)', 'col-md-6 col-xl-4')
      + A.chartCard('ptrend', 'My payments over time', 'By payment date (UGX)', 'col-xl-4'))
      + section('Progress', 'bi-bar-chart-steps') + `<div class="chart-card">${A.progress('My timesheets approved', d.progress.timesheet_approval.done, d.progress.timesheet_approval.total)}</div>`
      + section('Recent attendance', 'bi-list-check') + `<div class="card"><div class="card-body p-0">${A.table([{ label: 'Date', key: 'work_date' }, { label: 'In', render: (a) => A.t5((a.clock_in || '').slice(11)) }, { label: 'Out', render: (a) => A.t5((a.clock_out || '').slice(11)) }, { label: 'Hours', render: (a) => a.total_hours ?? '-' }, { label: 'Status', render: (a) => A.badge(a.attendance_status) + (a.is_late ? ' <span class="badge badge-late">Late</span>' : '') }, { label: 'Approval', render: (a) => A.badge(a.approval_status) }], d.recent_attendance, 'No attendance yet.')}</div></div>`;
    A.mountDoughnut('att', 'My attendance status', d.distributions.attendance_status, { drill: () => { location.hash = H('attendance'); } });
    A.mountDoughnut('appr', 'My timesheet approval', d.distributions.approval_status, { drill: () => { location.hash = H('attendance'); } });
    A.mountDoughnut('wpay', 'My wages: paid and not yet paid', d.distributions.wage_payment, { money: true });
    A.mountLine('htrend', 'My hours over time', d.lines.hours, { interval: iv });
    A.mountLine('wtrend', 'My wages over time', d.lines.wages, { interval: iv, money: true });
    A.mountLine('ptrend', 'My payments over time', d.bars.payments, { interval: iv, money: true });
    A.bindFilters(host); A.bindCsv(host); A.enhanceTables(host);
  };
})();