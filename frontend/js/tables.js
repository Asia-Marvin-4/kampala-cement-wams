// Adds search, sorting, page size, paging and CSV export to any long table in the application.
// It only rearranges rows already on the page, so existing buttons and handlers keep working.
(function () {
  const A = window.App;
  const toNum = (s) => { const t = String(s).replace(/UGX|,|\s|%/g, ''); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN; };
  A.enhanceTables = (root) => {
    root.querySelectorAll('.table-responsive > table').forEach((table) => {
      if (table.dataset.enh || !table.tHead || !table.tBodies[0]) return;
      const tbody = table.tBodies[0];
      const rows = [...tbody.rows];
      if (rows.length <= 10 || rows.some((r) => r.cells.length < 2)) return;
      table.dataset.enh = '1';
      const wrap = table.parentElement;
      const tools = document.createElement('div'); tools.className = 'tbl-tools no-print';
      tools.innerHTML = `<div class="d-flex gap-2 align-items-center flex-grow-1"><i class="bi bi-search text-muted"></i><input type="search" class="form-control form-control-sm" placeholder="Search this table..." aria-label="Search this table"></div>
        <div class="d-flex gap-2 align-items-center"><select class="form-select form-select-sm" aria-label="Rows per page" style="width:auto"><option value="10">10 rows</option><option value="25">25 rows</option><option value="50">50 rows</option><option value="1000000">All rows</option></select><button type="button" class="btn btn-sm btn-outline-secondary" data-tcsv title="Download the rows shown by the search as CSV"><i class="bi bi-download"></i> CSV</button></div>`;
      const foot = document.createElement('div'); foot.className = 'tbl-foot no-print';
      foot.innerHTML = `<span data-info></span><div class="btn-group btn-group-sm"><button type="button" class="btn btn-outline-secondary" data-prev>Previous</button><button type="button" class="btn btn-outline-secondary" data-next>Next</button></div>`;
      wrap.parentElement.insertBefore(tools, wrap); wrap.after(foot);
      let q = '', size = 10, page = 0, sortCol = -1, dir = 1;
      const headers = [...table.tHead.rows[0].cells];
      const colCount = headers.length;
      const filtered = () => {
        let r = rows.filter((tr) => !q || tr.textContent.toLowerCase().includes(q));
        if (sortCol >= 0) {
          const get = (tr) => (tr.cells[sortCol] ? tr.cells[sortCol].textContent.trim() : '');
          const numeric = r.every((tr) => get(tr) === '' || !Number.isNaN(toNum(get(tr))));
          r = r.slice().sort((a, b) => (numeric ? (toNum(get(a)) || 0) - (toNum(get(b)) || 0) : get(a).localeCompare(get(b), undefined, { numeric: true })) * dir);
        }
        return r;
      };
      const render = () => {
        const r = filtered(); const pages = Math.max(1, Math.ceil(r.length / size)); page = Math.min(page, pages - 1);
        const slice = r.slice(page * size, page * size + size);
        tbody.replaceChildren(...slice);
        if (!slice.length) { const tr = document.createElement('tr'); tr.innerHTML = `<td colspan="${colCount}" class="text-muted text-center p-3">No rows match your search.</td>`; tbody.appendChild(tr); }
        foot.querySelector('[data-info]').textContent = r.length ? `Showing ${page * size + 1} to ${Math.min(r.length, page * size + size)} of ${r.length}${r.length !== rows.length ? ` (filtered from ${rows.length})` : ''}` : `0 of ${rows.length}`;
        foot.querySelector('[data-prev]').disabled = page === 0; foot.querySelector('[data-next]').disabled = page >= pages - 1;
      };
      headers.forEach((th, i) => {
        if (!th.textContent.trim()) return; th.classList.add('sortable');
        th.addEventListener('click', () => { if (sortCol === i) dir = -dir; else { sortCol = i; dir = 1; } headers.forEach((h) => h.classList.remove('asc', 'desc')); th.classList.add(dir === 1 ? 'asc' : 'desc'); page = 0; render(); });
      });
      tools.querySelector('input').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); page = 0; render(); });
      tools.querySelector('select').addEventListener('change', (e) => { size = Number(e.target.value); page = 0; render(); });
      foot.querySelector('[data-prev]').addEventListener('click', () => { page -= 1; render(); });
      foot.querySelector('[data-next]').addEventListener('click', () => { page += 1; render(); });
      tools.querySelector('[data-tcsv]').addEventListener('click', () => {
        const cols = headers.map((h, i) => [h.textContent.trim(), i]).filter(([t]) => t);
        const esc = (v) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
        const csv = '\ufeff' + [cols.map(([t]) => esc(t)).join(','), ...filtered().map((tr) => cols.map(([, i]) => esc(tr.cells[i] ? tr.cells[i].textContent : '')).join(','))].join('\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a'); a.href = url; a.download = 'table-export.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
      });
      render();
    });
  };
})();
