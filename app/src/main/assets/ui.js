/* Kakeibo UI. Every render path is wrapped so a bug shows a message instead of a blank or crashed screen. */
(function () {
  'use strict';
  var KB = window.KB, XL = window.XLSX;
  var S = KB.newState();
  var loadNote = '';
  var UI = {
    tab: 'home', ym: KB.ymOf(KB.today()),
    rec: { q: '', cat: '', type: '', scope: 'month', from: '', to: '' },
    rep: { mode: 'month', date: KB.today(), from: KB.ymFirst(KB.ymOf(KB.today())), to: KB.today() },
    quick: null, locked: false, pausedAt: 0
  };
  var F = { e: blankForm(), m: blankForm() };
  var SHORT_TYPE = { expense: 'Expense', psave: 'Personal saving', csave: 'Couple saving', refund: 'Refund' };

  /* ---------- helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(p, o) { return KB.fmt(p, o); }
  function blankForm() { return { id: null, type: 'expense', cat: 'household', amount: '', date: KB.today(), desc: '', notes: '', fav: false, err: {} }; }
  function hasNative(fn) { return typeof window.Android !== 'undefined' && window.Android && typeof window.Android[fn] === 'function'; }
  function pctClass(p) { return p > 100 ? 'bad' : p >= 80 ? 'warn' : ''; }
  function clampPct(p) { return Math.max(0, Math.min(100, p || 0)); }
  function daysBetween(a, b) {
    var da = new Date(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)), db = new Date(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
    return Math.round((db - da) / 86400000);
  }

  /* ---------- persistence + undo ---------- */
  function persist() {
    var ok = KB.Store.save(S);
    if (!ok) toast('Could not save to the phone. Please export an Excel backup.');
    return ok;
  }
  function snapshot() { return JSON.stringify({ tx: S.tx, fav: S.fav, months: S.months }); }
  function restore(snap) {
    try { var o = JSON.parse(snap); S.tx = o.tx; S.fav = o.fav; S.months = o.months; } catch (e) { }
  }
  /* Apply a change, save, re-render; optional undo toast. */
  function commit(mutate, message, undoable) {
    var snap = snapshot();
    try { mutate(); } catch (e) { restore(snap); toast('That change could not be applied.'); return false; }
    KB.sortTx(S.tx);
    persist();
    render();
    if (message) toast(message, undoable ? function () { restore(snap); persist(); render(); toast('Undone'); } : null);
    return true;
  }

  /* ---------- toast + modal ---------- */
  var toastTimer = null;
  function toast(msg, undoFn) {
    var t = $('toast');
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (undoFn ? '<button id="toastUndo">Undo</button>' : '');
    t.hidden = false;
    if (undoFn) $('toastUndo').onclick = function () { t.hidden = true; clearTimeout(toastTimer); undoFn(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, undoFn ? 5000 : 3200);
  }
  function openModal(html) {
    var m = $('modal');
    m.innerHTML = '<div class="sheet" role="dialog">' + html + '</div>';
    m.hidden = false;
    m.onclick = function (ev) { if (ev.target === m) closeModal(); };
  }
  function closeModal() { var m = $('modal'); m.hidden = true; m.innerHTML = ''; }
  function confirmBox(title, msg, okLabel, onOk, danger) {
    openModal('<h3>' + esc(title) + '</h3><p class="muted">' + esc(msg) + '</p><div class="btns"><button class="btn" data-act="modal-close">Cancel</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" id="cfOk">' + esc(okLabel) + '</button></div>');
    $('cfOk').onclick = function () { closeModal(); safe(onOk)(); };
  }
  function safe(fn) {
    return function () {
      try { return fn.apply(this, arguments); }
      catch (e) { report(e); toast('Something went wrong. Your data is safe.'); }
    };
  }
  function report(e) { try { console.error(e && e.stack ? e.stack : e); } catch (x) { } }

  /* ---------- rendering ---------- */
  function render() {
    try {
      $('monthLabel').textContent = KB.ymLabel(UI.ym);
      $('lockBtn').hidden = !S.set.pin;
      document.body.classList.toggle('dark', S.set.theme === 'dark');
      if (UI.appliedTheme !== S.set.theme) {
        UI.appliedTheme = S.set.theme;
        try { if (hasNative('setTheme')) window.Android.setTheme(S.set.theme === 'dark'); } catch (e) { }
      }
      var tabs = document.querySelectorAll('.tabs button');
      for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i].getAttribute('data-tab') === UI.tab);
      var v = $('view');
      if (UI.tab === 'home') v.innerHTML = homeView();
      else if (UI.tab === 'entry') v.innerHTML = '<h2>New transaction</h2>' + formHtml('e') + '<div class="btns"><button class="btn" data-act="form-reset" data-p="e">Clear</button><button class="btn primary" data-act="form-save" data-p="e">Save transaction</button></div>';
      else if (UI.tab === 'records') { v.innerHTML = recordsView(); renderRecList(); }
      else if (UI.tab === 'reports') v.innerHTML = reportsView();
    } catch (e) {
      report(e);
      $('view').innerHTML = '<div class="alert bad">This screen hit a problem. Your data is safe. <button data-act="tab" data-v="home">Go to Dashboard</button></div>';
    }
  }

  /* ---------- Dashboard ---------- */
  function homeView() {
    var s = KB.monthSummary(S, UI.ym), h = '';
    if (loadNote) h += '<div class="alert warn">' + esc(loadNote) + ' <button data-act="dismiss-note">OK</button></div>';
    h += backupReminder();
    h += '<div class="quick"><input type="text" id="quickIn" placeholder="250 groceries household" autocomplete="off" value="' + esc(UI.quick ? UI.quick.text : '') + '"><button class="btn primary" data-act="quick-go">Add</button></div>';
    h += '<div id="quickOut">' + quickHtml() + '</div>';
    if (S.fav.length) {
      h += '<div class="chips">' + S.fav.map(function (f) { return '<button class="chip" data-act="fav-add" data-id="' + esc(f.id) + '">' + esc(f.desc) + ' ' + fmt(f.amount) + '</button>'; }).join('') + '</div>';
    }
    var a = s.agg;
    h += '<h2 style="margin-top:18px">Summary</h2><div class="grid">' +
      stat('Monthly income', fmt(s.income)) + stat('Total expenses', fmt(a.netExpenses)) +
      stat('Total savings', fmt(a.savings)) + stat('Remaining budget', '<span class="' + (s.remaining < 0 ? 'neg' : '') + '">' + fmt(s.remaining) + '</span>') +
      stat('Transactions', String(a.count), true) + '</div>';
    var util = s.income > 0 ? s.totalUsed / s.income * 100 : 0;
    h += '<div class="card" style="margin-top:8px"><div class="row"><span class="grow">Monthly budget used</span><b>' + Math.round(util) + '%</b></div><div class="bar"><i class="' + pctClass(util) + '" style="width:' + clampPct(util) + '%"></i></div></div>';
    if (s.allocTotal !== s.income) h += '<div class="alert warn" style="margin-top:8px">Allocations total ' + fmt(s.allocTotal) + ' but income is ' + fmt(s.income) + '.</div>';

    var al = KB.alerts(S, UI.ym);
    if (al.length) h += '<h2>Alerts</h2>' + al.map(function (x) { return '<div class="alert ' + x.lvl + '">' + esc(x.msg) + '</div>'; }).join('');

    h += '<h2>Categories</h2><div class="card">' + s.rows.map(catRow).join('') + '</div>';

    var all = KB.allTimeSavings(S), ps = s.rows[6], rel = s.rows[3];
    var psPct = ps.alloc > 0 ? a.psave / ps.alloc * 100 : 0;
    var csPct = rel.alloc > 0 ? a.csave / rel.alloc * 100 : 0;
    h += '<h2>Savings</h2><div class="card">' +
      '<div class="row"><span class="grow">Personal savings</span><b>' + fmt(a.psave) + ' / ' + fmt(ps.alloc) + '</b></div><div class="bar"><i class="ok" style="width:' + clampPct(psPct) + '%"></i></div>' +
      '<div class="small muted" style="margin-top:4px">' + (a.psave >= ps.alloc && ps.alloc > 0 ? 'Target reached' : fmt(Math.max(0, ps.alloc - a.psave)) + ' to target') + ' · all time ' + fmt(all.psave) + '</div>' +
      '<div class="row" style="margin-top:14px"><span class="grow">Couple savings</span><b>' + fmt(a.csave) + '</b></div><div class="bar"><i style="width:' + clampPct(csPct) + '%;background:#c0567a"></i></div>' +
      '<div class="small muted" style="margin-top:4px">' + Math.round(csPct) + '% of the Relationship budget · all time ' + fmt(all.csave) + '</div></div>';

    h += '<h2>Spending by category</h2><div class="card">' + pieHtml(s) + '</div>';
    return h;
  }
  function stat(k, v, wide) { return '<div class="stat' + (wide ? ' wide' : '') + '"><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div></div>'; }
  function catRow(r) {
    var label;
    if (r.id === 'psav') label = 'Saved ' + fmt(r.saved);
    else if (r.id === 'rel') label = 'Spent ' + fmt(r.spent - r.refunds) + ' · Couple saved ' + fmt(r.saved);
    else label = 'Spent ' + fmt(r.spent - r.refunds) + (r.refunds ? ' (after ' + fmt(r.refunds) + ' refunds)' : '');
    var cls = r.id === 'psav' ? (r.pct >= 100 ? 'ok' : '') : pctClass(r.pct);
    return '<div class="cat"><div class="row"><span class="grow name"><span class="dot" style="background:' + r.color + '"></span>' + esc(r.name) + '</span><span class="small">' + fmt(r.alloc) + '</span></div>' +
      '<div class="bar"><i class="' + cls + '" style="width:' + clampPct(r.pct) + '%"></i></div>' +
      '<div class="nums"><span>' + label + '</span><span class="' + (r.remaining < 0 ? 'neg' : '') + '">' + fmt(r.remaining) + ' left · ' + Math.round(r.pct) + '%</span></div></div>';
  }
  function backupReminder() {
    if (!S.tx.length) return '';
    var last = S.set.lastExport, days = last ? daysBetween(last, KB.today()) : null;
    if (days !== null && days < 7) return '';
    return '<div class="alert info">' + (last ? 'Last Excel backup was ' + days + ' days ago.' : 'You have not saved an Excel backup yet.') + ' <button data-act="export-xlsx">Back up now</button></div>';
  }

  /* pie chart of net spending per expense category */
  function pieSlices(rows) {
    return rows.filter(function (r) { return KB.EXPENSE_CATS.indexOf(r.id) >= 0 && r.spent - r.refunds > 0; })
      .map(function (r) { return { name: r.name, color: r.color, v: r.spent - r.refunds }; });
  }
  function pieSvg(slices, size) {
    var total = slices.reduce(function (s, x) { return s + x.v; }, 0), r = size / 2, cx = r, cy = r, ang = -Math.PI / 2, out = '';
    if (!total) return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '"><circle cx="' + cx + '" cy="' + cy + '" r="' + (r - 1) + '" fill="#e6e4df"/></svg>';
    slices.forEach(function (s) {
      var frac = s.v / total;
      if (frac >= 0.9999) { out += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + s.color + '"/>'; return; }
      var a2 = ang + frac * Math.PI * 2;
      var x1 = cx + r * Math.cos(ang), y1 = cy + r * Math.sin(ang), x2 = cx + r * Math.cos(a2), y2 = cy + r * Math.sin(a2);
      out += '<path d="M' + cx + ' ' + cy + ' L' + x1.toFixed(2) + ' ' + y1.toFixed(2) + ' A' + r + ' ' + r + ' 0 ' + (frac > 0.5 ? 1 : 0) + ' 1 ' + x2.toFixed(2) + ' ' + y2.toFixed(2) + ' Z" fill="' + s.color + '"/>';
      ang = a2;
    });
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '">' + out + '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.55) + '" style="fill:var(--card)"/></svg>';
  }
  function pieHtml(s) {
    var sl = pieSlices(s.rows), total = sl.reduce(function (a, x) { return a + x.v; }, 0);
    if (!total) return '<div class="empty" style="padding:14px">No spending yet this month.</div>';
    return '<div class="pie">' + pieSvg(sl, 120) + '<div class="legend">' + sl.map(function (x) {
      return '<div><span><span class="dot" style="background:' + x.color + '"></span>' + esc(x.name) + '</span><span>' + fmt(x.v) + ' · ' + Math.round(x.v / total * 100) + '%</span></div>';
    }).join('') + '</div></div>';
  }

  /* ---------- quick add ---------- */
  function quickHtml() {
    var q = UI.quick;
    if (!q || !q.p) return '';
    var p = q.p, h = '';
    if (p.need.indexOf('amount') >= 0) return '<div class="err">Include an amount, for example: 250 groceries household</div>';
    if (p.need.indexOf('type') >= 0) {
      return '<div class="card ask"><div class="small">Is this personal savings or couple savings?</div><div class="chips">' +
        p.typeOptions.map(function (t) { return '<button class="chip" data-act="quick-type" data-v="' + t + '">' + esc(SHORT_TYPE[t]) + '</button>'; }).join('') +
        '<button class="chip" data-act="quick-cancel">Cancel</button></div></div>';
    }
    if (p.need.indexOf('cat') >= 0) {
      var opts = q.allCats ? KB.EXPENSE_CATS : p.catOptions;
      return '<div class="card ask"><div class="small">Which category is this ' + fmt(p.amount) + ' ' + (p.type === 'refund' ? 'refund' : 'expense') + ' for?</div><div class="chips">' +
        opts.map(function (c) { return '<button class="chip" data-act="quick-cat" data-v="' + c + '">' + esc(KB.catName(c)) + '</button>'; }).join('') +
        (q.allCats || opts.length === KB.EXPENSE_CATS.length ? '' : '<button class="chip" data-act="quick-allcats">Other…</button>') +
        '<button class="chip" data-act="quick-cancel">Cancel</button></div></div>';
    }
    h += '<div class="card preview"><div class="kv">' +
      '<span>Amount</span><span><b>' + fmt(p.amount) + '</b></span>' +
      '<span>Date</span><span>' + esc(KB.fmtDate(p.date)) + '</span>' +
      '<span>Type</span><span>' + esc(KB.typeName(p.type)) + '</span>' +
      '<span>Category</span><span>' + esc(KB.catName(p.cat)) + '</span>' +
      '<span>Description</span><span>' + esc(p.desc || KB.catName(p.cat)) + '</span></div>' +
      '<div class="btns"><button class="btn" data-act="quick-cancel">Cancel</button><button class="btn" data-act="quick-edit">Edit</button><button class="btn primary" data-act="quick-add">Add</button></div></div>';
    return h;
  }
  function refreshQuick() { var o = $('quickOut'); if (o) o.innerHTML = quickHtml(); }

  /* ---------- transaction form (Entry tab = 'e', modal = 'm') ---------- */
  function formHtml(p) {
    var f = F[p], cats = KB.catsForType(f.type);
    if (cats.indexOf(f.cat) < 0) f.cat = cats[0];
    var h = '<div class="seg">' + KB.TYPES.map(function (t) {
      return '<button class="' + (f.type === t.id ? 'on' : '') + '" data-act="ftype" data-p="' + p + '" data-v="' + t.id + '">' + esc(SHORT_TYPE[t.id]) + '</button>';
    }).join('') + '</div>';
    h += '<label class="f" for="' + p + 'amount">Amount (₹)</label><input type="text" inputmode="decimal" id="' + p + 'amount" data-p="' + p + '" data-f="amount" value="' + esc(f.amount) + '" placeholder="0" autocomplete="off"><div class="err">' + esc(f.err.amount || '') + '</div>';
    h += '<label class="f" for="' + p + 'cat">Category</label><select id="' + p + 'cat" data-p="' + p + '" data-f="cat"' + (cats.length === 1 ? ' disabled' : '') + '>' +
      cats.map(function (c) { return '<option value="' + c + '"' + (c === f.cat ? ' selected' : '') + '>' + esc(KB.catName(c)) + '</option>'; }).join('') + '</select>';
    if (f.type === 'csave') h += '<div class="small muted" style="margin-top:4px">Uses the Relationship budget, tracked separately as couple savings.</div>';
    if (f.type === 'refund') h += '<div class="small muted" style="margin-top:4px">Credited back to the category. Not counted as income.</div>';
    h += '<label class="f" for="' + p + 'date">Date</label><input type="date" id="' + p + 'date" data-p="' + p + '" data-f="date" value="' + esc(f.date) + '" min="2000-01-01" max="2100-12-31"><div class="err">' + esc(f.err.date || '') + '</div>';
    h += '<label class="f" for="' + p + 'desc">Description</label><input type="text" id="' + p + 'desc" data-p="' + p + '" data-f="desc" maxlength="200" value="' + esc(f.desc) + '" placeholder="Groceries" autocomplete="off">';
    h += '<label class="f" for="' + p + 'notes">Notes (optional)</label><textarea id="' + p + 'notes" data-p="' + p + '" data-f="notes" maxlength="1000">' + esc(f.notes) + '</textarea>';
    if (p === 'e') h += '<label class="switch small"><span>Also save as a favourite</span><input type="checkbox" id="efav" data-p="e" data-f="fav"' + (f.fav ? ' checked' : '') + '></label>';
    return h;
  }
  function rerenderForm(p) {
    if (p === 'e') { render(); return; }
    var host = $('mform'); if (host) host.innerHTML = formHtml('m');
  }
  /* Validate form -> {tx} or null (and shows errors) */
  function readForm(p) {
    var f = F[p]; f.err = {};
    var amt = KB.parseAmount(f.amount);
    if (!amt) f.err.amount = String(f.amount).trim() ? 'Enter a valid amount, up to 2 decimals.' : 'Enter an amount.';
    if (!KB.isValidDate(f.date)) f.err.date = 'Pick a valid date.';
    var cats = KB.catsForType(f.type);
    if (cats.indexOf(f.cat) < 0) f.cat = cats[0];
    if (f.err.amount || f.err.date) { rerenderForm(p); return null; }
    return {
      id: f.id || KB.uid(), date: f.date, type: f.type, cat: f.cat, amount: amt,
      desc: String(f.desc || '').trim().slice(0, 200) || KB.catName(f.cat), notes: String(f.notes || '').trim().slice(0, 1000),
      created: Date.now(), updated: Date.now()
    };
  }

  /* Over-budget warning, then add or replace. */
  function saveTx(tx, replaceId, after) {
    var clean = KB.cleanTx(tx);
    if (!clean) { toast('That transaction is not valid.'); return; }
    var ym = KB.ymOf(clean.date);
    var others = { tx: S.tx.filter(function (t) { return t.id !== replaceId; }), months: S.months };
    var s = KB.monthSummary(others, ym), row = null;
    s.rows.forEach(function (r) { if (r.id === clean.cat) row = r; });
    var delta = clean.type === 'refund' ? 0 : clean.amount;
    function doIt() {
      var verb = replaceId ? 'Updated' : 'Added';
      var where = ym !== UI.ym ? ' (in ' + KB.ymLabel(ym) + ')' : '';
      commit(function () {
        if (replaceId) {
          var old = null;
          S.tx = S.tx.filter(function (t) { if (t.id === replaceId) { old = t; return false; } return true; });
          if (old) { clean.id = old.id; clean.created = old.created; }
        }
        S.tx.push(clean);
      }, verb + ' ' + fmt(clean.amount) + ' · ' + KB.catName(clean.cat) + where, true);
      if (after) after(clean);
    }
    if (row && delta > 0 && row.alloc >= 0 && row.used + delta > row.alloc) {
      var over = row.used + delta - row.alloc;
      confirmBox('Over budget', 'This puts ' + row.name + ' over its ' + KB.ymLabel(ym) + ' budget by ' + fmt(over) + '. Save it anyway?', 'Save anyway', doIt);
    } else doIt();
  }

  function addFavFrom(tx) {
    var dup = S.fav.some(function (f) { return f.type === tx.type && f.cat === tx.cat && f.amount === tx.amount && f.desc === tx.desc; });
    if (dup) return;
    if (S.fav.length >= 30) { toast('You can keep up to 30 favourites.'); return; }
    S.fav.push({ id: KB.uid(), type: tx.type, cat: tx.cat, amount: tx.amount, desc: tx.desc });
    persist();
  }

  /* ---------- Records ---------- */
  function recordsView() {
    var r = UI.rec;
    var catOpts = '<option value="">All categories</option>' + KB.CATS.map(function (c) { return '<option value="' + c.id + '"' + (r.cat === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('');
    var typeOpts = '<option value="">All types</option>' + KB.TYPES.map(function (t) { return '<option value="' + t.id + '"' + (r.type === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('');
    var scope = '<option value="month"' + (r.scope === 'month' ? ' selected' : '') + '>' + esc(KB.ymLabel(UI.ym)) + '</option><option value="all"' + (r.scope === 'all' ? ' selected' : '') + '>All months</option>';
    return '<div class="row"><input type="search" id="recQ" placeholder="Search description, category, notes, type" value="' + esc(r.q) + '" autocomplete="off"></div>' +
      '<div class="filters"><select id="recCat">' + catOpts + '</select><select id="recType">' + typeOpts + '</select>' +
      '<select id="recScope" class="full">' + scope + '</select>' +
      '<input type="date" id="recFrom" value="' + esc(r.from) + '" aria-label="From date"><input type="date" id="recTo" value="' + esc(r.to) + '" aria-label="To date"></div>' +
      '<div class="btns"><button class="btn" data-act="rec-clear">Clear filters</button><button class="btn primary" data-act="rec-add">Add missed transaction</button></div>' +
      '<div id="recList" style="margin-top:12px"></div>';
  }
  function filteredTx() {
    var r = UI.rec, q = r.q.trim().toLowerCase();
    return S.tx.filter(function (t) {
      if (r.scope === 'month' && KB.ymOf(t.date) !== UI.ym) return false;
      if (r.cat && t.cat !== r.cat) return false;
      if (r.type && t.type !== r.type) return false;
      if (r.from && t.date < r.from) return false;
      if (r.to && t.date > r.to) return false;
      if (q) {
        var hay = (t.desc + ' ' + KB.catName(t.cat) + ' ' + t.notes + ' ' + KB.typeName(t.type) + ' ' + SHORT_TYPE[t.type]).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function renderRecList() {
    var host = $('recList'); if (!host) return;
    try {
      var list = filteredTx();
      if (!list.length) { host.innerHTML = '<div class="empty">' + (S.tx.length ? 'No transactions match these filters.' : 'No transactions yet. Add one from the Entry tab or the quick-add box.') + '</div>'; return; }
      var a = KB.aggregate(list);
      host.innerHTML = '<div class="small muted" style="margin-bottom:6px">' + list.length + ' shown · expenses ' + fmt(a.netExpenses) + ' · savings ' + fmt(a.savings) + '</div><div class="card">' +
        list.map(txRow).join('') + '</div>';
    } catch (e) { report(e); host.innerHTML = '<div class="alert bad">Could not show the list.</div>'; }
  }
  function txRow(t) {
    var sign = t.type === 'refund' ? '+' : '';
    return '<div class="tx"><div class="l1"><span class="desc">' + esc(t.desc || KB.catName(t.cat)) + '</span><span class="amt' + (t.type === 'refund' ? ' pos' : '') + '">' + sign + fmt(t.amount) + '</span></div>' +
      '<div class="l2">' + esc(KB.fmtDate(t.date)) + ' · ' + esc(KB.catName(t.cat)) + ' · ' + esc(KB.typeName(t.type)) + '</div>' +
      (t.notes ? '<div class="notes">' + esc(t.notes) + '</div>' : '') +
      '<div class="acts"><button data-act="tx-edit" data-id="' + esc(t.id) + '">Edit</button><button class="del" data-act="tx-del" data-id="' + esc(t.id) + '">Delete</button></div></div>';
  }
  function openTxModal(tx) {
    F.m = blankForm();
    if (tx) { F.m.id = tx.id; F.m.type = tx.type; F.m.cat = tx.cat; F.m.amount = String(KB.rupees(tx.amount)); F.m.date = tx.date; F.m.desc = tx.desc; F.m.notes = tx.notes; }
    openModal('<h3>' + (tx ? 'Edit transaction' : 'Add missed transaction') + '</h3>' + (tx ? '' : '<div class="small muted">Use the real date. It will count in that month.</div>') +
      '<div id="mform">' + formHtml('m') + '</div><div class="btns"><button class="btn" data-act="modal-close">Cancel</button><button class="btn primary" data-act="form-save" data-p="m">' + (tx ? 'Save changes' : 'Add') + '</button></div>');
  }

  /* ---------- Reports ---------- */
  function reportRange() {
    var r = UI.rep;
    if (r.mode === 'day') return { from: r.date, to: r.date, label: KB.fmtDate(r.date) };
    if (r.mode === 'week') { var w = KB.weekRange(r.date); return { from: w.from, to: w.to, label: KB.fmtDate(w.from) + ' – ' + KB.fmtDate(w.to) }; }
    if (r.mode === 'range') {
      var f = r.from, t = r.to; if (f > t) { var x = f; f = t; t = x; }
      return { from: f, to: t, label: KB.fmtDate(f) + ' – ' + KB.fmtDate(t) };
    }
    return { from: KB.ymFirst(UI.ym), to: KB.ymLast(UI.ym), label: KB.ymLabel(UI.ym) };
  }
  function reportsView() {
    var r = UI.rep, h = '<div class="seg four">' + [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['range', 'Range']].map(function (m) {
      return '<button class="' + (r.mode === m[0] ? 'on' : '') + '" data-act="rep-mode" data-v="' + m[0] + '">' + m[1] + '</button>';
    }).join('') + '</div>';
    if (r.mode === 'day' || r.mode === 'week') h += '<label class="f" for="repDate">' + (r.mode === 'day' ? 'Day' : 'Any day in the week') + '</label><input type="date" id="repDate" value="' + esc(r.date) + '">';
    if (r.mode === 'range') h += '<div class="filters"><input type="date" id="repFrom" value="' + esc(r.from) + '" aria-label="From"><input type="date" id="repTo" value="' + esc(r.to) + '" aria-label="To"></div>';
    if (r.mode === 'month') h += '<div class="small muted" style="margin-top:8px">Change the month with ‹ › at the top.</div>';
    var rg = reportRange();
    if (!KB.isValidDate(rg.from) || !KB.isValidDate(rg.to)) return h + '<div class="alert warn" style="margin-top:10px">Pick valid dates.</div>';
    var list = KB.txIn(S, rg.from, rg.to), a = KB.aggregate(list);
    h += '<h2 style="margin-top:16px">' + esc(rg.label) + '</h2>';
    var g = '';
    if (r.mode === 'month') {
      var s = KB.monthSummary(S, UI.ym);
      g += stat('Income', fmt(s.income)) + stat('Expenses', fmt(a.netExpenses)) + stat('Personal savings', fmt(a.psave)) + stat('Couple savings', fmt(a.csave)) +
        stat('Refunds', fmt(a.refunds)) + stat('Remaining', '<span class="' + (s.remaining < 0 ? 'neg' : '') + '">' + fmt(s.remaining) + '</span>') +
        stat('Highest spending', s.top ? esc(s.top.name) : '—') + stat('Avg daily spend', fmt(s.avgDaily));
    } else {
      g += stat('Expenses', fmt(a.netExpenses)) + stat('Refunds', fmt(a.refunds)) + stat('Personal savings', fmt(a.psave)) + stat('Couple savings', fmt(a.csave));
      if (r.mode === 'day') g += stat('Saved today', fmt(a.savings)) + stat('Month remaining', fmt(KB.monthSummary(S, KB.ymOf(rg.from)).remaining));
      g += stat('Transactions', String(a.count), r.mode !== 'day');
    }
    h += '<div class="grid">' + g + '</div>';
    h += '<h2>By category</h2><div class="card">' + catTable(a, r.mode === 'month' ? KB.monthSummary(S, UI.ym) : null) + '</div>';
    if (r.mode === 'month') {
      var sm = KB.monthSummary(S, UI.ym);
      h += '<h2>Spending split</h2><div class="card">' + pieHtml(sm) + '</div>';
      h += '<h2>Daily spending</h2><div class="card">' + dailyBars(UI.ym, 300) + '</div>';
    }
    h += '<h2>Export</h2><div class="btns" style="margin-top:0;flex-wrap:wrap">' +
      '<button class="btn" data-act="pdf">Monthly PDF report</button><button class="btn" data-act="export-xlsx">Export to Excel</button></div>' +
      '<div class="btns"><button class="btn" data-act="copy-summary">Copy month summary</button></div>' +
      '<div class="small muted" style="margin-top:6px">The PDF is for ' + esc(KB.ymLabel(UI.ym)) + '. On the print screen, choose “Save as PDF”.</div>';
    return h;
  }
  function catTable(a, s) {
    var rows = KB.CATS.map(function (c) {
      var p = a.per[c.id], net = p.exp - p.ref + p.sav;
      var extra = '';
      if (s) { var row = s.rows.filter(function (x) { return x.id === c.id; })[0]; extra = '<td class="n">' + Math.round(row.pct) + '%</td>'; }
      if (!net && !p.exp && !p.ref && !s) return '';
      return '<tr><td><span class="dot" style="background:' + c.color + '"></span>' + esc(c.name) + '</td><td class="n">' + fmt(net) + '</td>' + extra + '</tr>';
    }).join('');
    if (!rows) return '<div class="empty" style="padding:10px">Nothing recorded in this period.</div>';
    return '<table class="t"><tr><th>Category</th><th class="n">Spent/saved</th>' + (s ? '<th class="n">Used</th>' : '') + '</tr>' + rows + '</table>';
  }
  function dailyValues(ym) {
    var n = KB.daysInMonth(+ym.slice(0, 4), +ym.slice(5, 7)), vals = [];
    for (var d = 1; d <= n; d++) vals.push(0);
    KB.txIn(S, KB.ymFirst(ym), KB.ymLast(ym)).forEach(function (t) {
      var i = +t.date.slice(8, 10) - 1;
      if (t.type === 'expense') vals[i] += t.amount; else if (t.type === 'refund') vals[i] -= t.amount;
    });
    return vals;
  }
  function dailyBars(ym, width, color) {
    var vals = dailyValues(ym), max = Math.max.apply(null, vals.concat([1])), H = 90, n = vals.length, bw = width / n;
    if (!vals.some(function (v) { return v > 0; })) return '<div class="empty" style="padding:10px">No spending recorded.</div>';
    var bars = vals.map(function (v, i) {
      var h = v > 0 ? Math.max(2, v / max * H) : 0;
      return '<rect x="' + (i * bw + 1).toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + Math.max(1, bw - 2).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="1.5" ' + (color ? 'fill="' + color + '"' : 'style="fill:var(--accent)"') + '/>';
    }).join('');
    return '<svg width="100%" viewBox="0 0 ' + width + ' ' + (H + 16) + '" preserveAspectRatio="none" style="max-width:' + width + 'px">' + bars +
      '<text x="0" y="' + (H + 13) + '" font-size="10" fill="#888">1</text><text x="' + (width - 12) + '" y="' + (H + 13) + '" font-size="10" fill="#888">' + n + '</text></svg>' +
      '<div class="small muted">Highest day: ' + fmt(max) + '</div>';
  }

  /* ---------- text summaries / backup text ---------- */
  function summaryText(ym) {
    var s = KB.monthSummary(S, ym), a = s.agg, L = [];
    L.push('Kakeibo summary — ' + KB.ymLabel(ym));
    L.push('Income: ' + fmt(s.income));
    L.push('Expenses: ' + fmt(a.netExpenses) + ' (refunds ' + fmt(a.refunds) + ')');
    L.push('Personal savings: ' + fmt(a.psave) + ' · Couple savings: ' + fmt(a.csave));
    L.push('Remaining budget: ' + fmt(s.remaining));
    L.push('Transactions: ' + a.count + ' · Avg daily spend: ' + fmt(s.avgDaily) + (s.top ? ' · Highest: ' + s.top.name : ''));
    L.push('');
    s.rows.forEach(function (r) { L.push(r.name + ': ' + fmt(r.used) + ' of ' + fmt(r.alloc) + ' (' + Math.round(r.pct) + '%), left ' + fmt(r.remaining)); });
    return L.join('\n');
  }
  function backupText() {
    var L = [summaryText(UI.ym), '', 'Allocations used for ' + KB.ymLabel(UI.ym) + ':'];
    var cfg = KB.monthCfg(S, UI.ym);
    KB.CATS.forEach(function (c) { L.push('  ' + c.name + ': ' + fmt(cfg.alloc[c.id])); });
    var all = KB.allTimeSavings(S);
    L.push('', 'All-time personal savings: ' + fmt(all.psave), 'All-time couple savings: ' + fmt(all.csave), '', 'All transactions (' + S.tx.length + '):');
    L.push('ID | Date | Type | Category | Amount | Description | Notes');
    S.tx.forEach(function (t) { L.push([t.id, t.date, KB.typeName(t.type), KB.catName(t.cat), fmt(t.amount), t.desc, t.notes].join(' | ')); });
    return L.join('\n');
  }
  function copyText(txt, label) {
    try {
      if (hasNative('copyText')) { window.Android.copyText(txt); toast(label + ' copied'); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(txt).then(function () { toast(label + ' copied'); }, function () { fallbackCopy(txt, label); }); return; }
    } catch (e) { }
    fallbackCopy(txt, label);
  }
  function fallbackCopy(txt, label) {
    try { var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast(label + ' copied'); }
    catch (e) { toast('Could not copy on this device.'); }
  }

  /* ---------- Excel export / import ---------- */
  function monthsInUse() {
    var set = {};
    Object.keys(S.months).forEach(function (k) { set[k] = 1; });
    S.tx.forEach(function (t) { set[KB.ymOf(t.date)] = 1; });
    set[UI.ym] = 1;
    return Object.keys(set).sort();
  }
  function buildWorkbook() {
    var tx = [['ID', 'Date', 'Month', 'Type', 'Category', 'Description', 'Notes', 'Amount (₹)']];
    S.tx.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.created - b.created; }).forEach(function (t) {
      tx.push([t.id, t.date, KB.ymLabel(KB.ymOf(t.date)), KB.typeName(t.type), KB.catName(t.cat), t.desc, t.notes, KB.rupees(t.amount)]);
    });
    var months = monthsInUse();
    var sum = [['Month', 'Income (₹)', 'Expenses (₹)', 'Refunds (₹)', 'Personal savings (₹)', 'Couple savings (₹)', 'Remaining (₹)', 'Transactions'].concat(KB.CATS.map(function (c) { return c.name + ' used (₹)'; }))];
    var al = [['Month', 'Income (₹)'].concat(KB.CATS.map(function (c) { return c.name + ' (₹)'; }))];
    months.forEach(function (ym) {
      var s = KB.monthSummary(S, ym), a = s.agg;
      sum.push([KB.ymLabel(ym), KB.rupees(s.income), KB.rupees(a.netExpenses), KB.rupees(a.refunds), KB.rupees(a.psave), KB.rupees(a.csave), KB.rupees(s.remaining), a.count].concat(s.rows.map(function (r) { return KB.rupees(r.used); })));
      al.push([ym, KB.rupees(s.cfg.income)].concat(KB.CATS.map(function (c) { return KB.rupees(s.cfg.alloc[c.id]); })));
    });
    var fav = [['Type', 'Category', 'Amount (₹)', 'Description']];
    S.fav.forEach(function (f) { fav.push([KB.typeName(f.type), KB.catName(f.cat), KB.rupees(f.amount), f.desc]); });
    return XL.write([
      { name: 'Transactions', rows: tx, widths: [20, 12, 15, 26, 22, 30, 30, 12] },
      { name: 'Monthly Summary', rows: sum, widths: [15, 12, 12, 12, 16, 16, 13, 13] },
      { name: 'Allocations', rows: al, widths: [10, 12, 12, 12, 18, 18, 12, 15, 16] },
      { name: 'Favourites', rows: fav, widths: [26, 22, 12, 30] }
    ]);
  }
  function saveBytes(name, bytes, mime, onDone) {
    if (hasNative('saveFile')) {
      var res = String(window.Android.saveFile(name, XL.toBase64(bytes), mime) || '');
      if (res.indexOf('ok:') === 0) { onDone && onDone(true, res.slice(3)); return; }
      toast('Could not save the file: ' + res.replace(/^err:/, ''));
      onDone && onDone(false);
      return;
    }
    var blob = new Blob([bytes], { type: mime }), url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    onDone && onDone(true, '');
  }
  function exportXlsx() {
    var bytes = buildWorkbook(), name = 'Kakeibo_Backup_' + KB.today() + '.xlsx';
    saveBytes(name, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', function (ok, uri) {
      if (!ok) return;
      S.set.lastExport = KB.today(); persist(); render();
      if (uri && hasNative('shareFile')) {
        toast('Saved to Downloads/Kakeibo as ' + name, null);
        openModal('<h3>Excel backup saved</h3><p class="muted">Saved in Downloads/Kakeibo as ' + esc(name) + '. Also send a copy somewhere safe, like Google Drive or email to yourself.</p><div class="btns"><button class="btn" data-act="modal-close">Done</button><button class="btn primary" id="shareNow">Share copy</button></div>');
        $('shareNow').onclick = function () { closeModal(); try { window.Android.shareFile(uri, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); } catch (e) { toast('Could not open sharing.'); } };
      } else toast('Excel backup saved: ' + name);
    });
  }

  function excelDate(v) {
    if (typeof v === 'number' && isFinite(v) && v > 20000 && v < 80000) {
      var d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      return d.getUTCFullYear() + '-' + KB.pad(d.getUTCMonth() + 1) + '-' + KB.pad(d.getUTCDate());
    }
    var s = String(v == null ? '' : v).trim();
    if (KB.isValidDate(s)) return s;
    var m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(s);
    if (m) { var ds = m[3] + '-' + KB.pad(+m[2]) + '-' + KB.pad(+m[1]); if (KB.isValidDate(ds)) return ds; }
    return null;
  }
  function lookupType(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase(); if (!s) return null;
    var hit = null;
    KB.TYPES.forEach(function (t) { if (s === t.id || s === t.name.toLowerCase() || s === SHORT_TYPE[t.id].toLowerCase()) hit = t.id; });
    if (!hit && /couple/.test(s)) hit = 'csave';
    if (!hit && /personal/.test(s)) hit = 'psave';
    if (!hit && /refund/.test(s)) hit = 'refund';
    if (!hit && /expense/.test(s)) hit = 'expense';
    return hit;
  }
  function lookupCat(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase(), hit = null;
    KB.CATS.forEach(function (c) { if (s === c.id || s === c.name.toLowerCase()) hit = c.id; });
    if (!hit && /relationship|navya/.test(s)) hit = 'rel';
    if (!hit && /bills/.test(s)) hit = 'bills';
    return hit;
  }
  function amountFrom(v) {
    if (typeof v === 'number') return KB.parseAmount((Math.round(v * 100) / 100).toFixed(2));
    return KB.parseAmount(String(v == null ? '' : v));
  }
  function findSheet(book, name) {
    var keys = Object.keys(book);
    for (var i = 0; i < keys.length; i++) if (keys[i].trim().toLowerCase() === name) return book[keys[i]];
    return null;
  }
  function headerIndex(row, names) {
    for (var i = 0; i < (row || []).length; i++) {
      var h = String(row[i] == null ? '' : row[i]).trim().toLowerCase();
      for (var j = 0; j < names.length; j++) if (h === names[j] || h.indexOf(names[j] + ' (') === 0) return i;
    }
    return -1;
  }
  function parseBook(book) {
    var rows = findSheet(book, 'transactions');
    if (!rows || !rows.length) throw new Error('No “Transactions” sheet found. Use a backup exported by this app.');
    var hdr = rows[0], ix = {
      id: headerIndex(hdr, ['id']), date: headerIndex(hdr, ['date']), type: headerIndex(hdr, ['type']), cat: headerIndex(hdr, ['category']),
      desc: headerIndex(hdr, ['description']), notes: headerIndex(hdr, ['notes']), amount: headerIndex(hdr, ['amount'])
    };
    if (ix.date < 0 || ix.type < 0 || ix.cat < 0 || ix.amount < 0) throw new Error('The Transactions sheet needs Date, Type, Category and Amount columns.');
    var tx = [], skipped = 0, seen = {};
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r] || [];
      if (!row.some(function (c) { return c !== null && c !== undefined && String(c).trim() !== ''; })) continue;
      var t = KB.cleanTx({
        id: ix.id >= 0 && row[ix.id] != null ? String(row[ix.id]).trim() : undefined,
        date: excelDate(row[ix.date]), type: lookupType(row[ix.type]), cat: lookupCat(row[ix.cat]),
        amount: amountFrom(row[ix.amount]),
        desc: ix.desc >= 0 && row[ix.desc] != null ? String(row[ix.desc]) : '', notes: ix.notes >= 0 && row[ix.notes] != null ? String(row[ix.notes]) : ''
      });
      if (!t) { skipped++; continue; }
      if (seen[t.id]) t.id = KB.uid();
      seen[t.id] = 1; tx.push(t);
    }
    var months = {}, al = findSheet(book, 'allocations');
    if (al && al.length > 1) {
      var ah = al[0], mi = headerIndex(ah, ['month']), ii = headerIndex(ah, ['income']);
      var ci = KB.CATS.map(function (c) { return headerIndex(ah, [c.name.toLowerCase()]); });
      for (var k = 1; k < al.length; k++) {
        var ar = al[k] || [], ym = String(ar[mi] == null ? '' : ar[mi]).trim();
        if (!/^\d{4}-\d{2}$/.test(ym)) continue;
        var cfg = { income: amountFrom(ar[ii]) || 0, alloc: {} };
        KB.CATS.forEach(function (c, n) { var v = ci[n] >= 0 ? ar[ci[n]] : null; cfg.alloc[c.id] = (v === 0 || v === '0') ? 0 : (amountFrom(v) || c.alloc * 100); });
        months[ym] = KB.cleanMonth(cfg);
      }
    }
    var fav = [], fs = findSheet(book, 'favourites');
    if (fs && fs.length > 1) {
      var fh = fs[0], ft = headerIndex(fh, ['type']), fc = headerIndex(fh, ['category']), fa = headerIndex(fh, ['amount']), fd = headerIndex(fh, ['description']);
      for (var q = 1; q < fs.length; q++) {
        var fr = fs[q] || [];
        var f = KB.cleanFav({ type: lookupType(fr[ft]), cat: lookupCat(fr[fc]), amount: amountFrom(fr[fa]), desc: fd >= 0 && fr[fd] != null ? String(fr[fd]) : '' });
        if (f && fav.length < 30) fav.push(f);
      }
    }
    return { tx: tx, skipped: skipped, months: months, fav: fav };
  }
  function importFile(file) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast('That file is too large.'); return; }
    var reader = new FileReader();
    reader.onerror = function () { toast('Could not read that file.'); };
    reader.onload = function () {
      XL.read(reader.result).then(function (book) {
        var data = parseBook(book);
        var msg = 'Found ' + data.tx.length + ' transaction(s)' + (data.skipped ? ', ' + data.skipped + ' row(s) skipped because they were invalid' : '') + '. You have ' + S.tx.length + ' now.';
        openModal('<h3>Import Excel backup</h3><p class="muted">' + esc(msg) + '</p><p class="small muted">Replace: your data becomes exactly the backup. Merge: adds only transactions whose IDs are not already here.</p>' +
          '<div class="btns"><button class="btn" data-act="modal-close">Cancel</button><button class="btn" id="impMerge">Merge</button><button class="btn primary" id="impReplace">Replace</button></div>');
        $('impReplace').onclick = safe(function () {
          closeModal();
          commit(function () { S.tx = data.tx; S.months = data.months; S.fav = data.fav; }, 'Imported ' + data.tx.length + ' transaction(s)', true);
        });
        $('impMerge').onclick = safe(function () {
          closeModal();
          var have = {}, added = 0; S.tx.forEach(function (t) { have[t.id] = 1; });
          commit(function () {
            data.tx.forEach(function (t) { if (!have[t.id]) { S.tx.push(t); added++; } });
            Object.keys(data.months).forEach(function (k) { if (!S.months[k]) S.months[k] = data.months[k]; });
          }, 'Merged ' + added + ' new transaction(s)', true);
        });
      }).catch(function (e) { toast(e && e.message ? e.message : 'Could not import that file.'); });
    };
    reader.readAsArrayBuffer(file);
  }

  /* ---------- PDF report ---------- */
  function reportHtml(ym) {
    var s = KB.monthSummary(S, ym), a = s.agg, prev = KB.monthSummary(S, KB.ymShift(ym, -1)), al = KB.alerts(S, ym);
    var C = 'font-family:Arial,Helvetica,sans-serif;color:#1d1d1b;';
    var h = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Kakeibo report ' + esc(KB.ymLabel(ym)) + '</title><style>' +
      'body{' + C + 'margin:0;padding:28px;font-size:12px}h1{font-size:20px;margin:0}h2{font-size:13px;margin:22px 0 8px;padding-bottom:4px;border-bottom:1px solid #ddd;text-transform:uppercase;letter-spacing:.04em;color:#555}' +
      'table{width:100%;border-collapse:collapse}td,th{padding:5px 6px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}th{font-size:11px;color:#666}.n{text-align:right;white-space:nowrap}' +
      '.g{display:flex;flex-wrap:wrap;gap:8px}.s{border:1px solid #ddd;border-radius:6px;padding:8px 10px;width:23%;box-sizing:border-box}.s .k{color:#666;font-size:10px}.s .v{font-size:14px;font-weight:bold;margin-top:2px}' +
      '.bar{height:6px;background:#eee;border-radius:3px;width:90px;display:inline-block;vertical-align:middle;margin-right:6px}.bar i{display:block;height:6px;border-radius:3px}' +
      '.neg{color:#b53a3a}.pos{color:#3b7d2f}.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px}.al{padding:5px 8px;border-radius:4px;margin:3px 0;background:#f6f3ea}' +
      'tr{page-break-inside:avoid}.box{border:1px solid #ccc;border-radius:6px;min-height:64px;padding:8px;margin-bottom:8px}@page{size:A4;margin:12mm}</style></head><body>';
    h += '<h1>Kakeibo report — ' + esc(KB.ymLabel(ym)) + '</h1><div style="color:#666;margin-top:3px">Generated ' + esc(KB.fmtDate(KB.today())) + ' · ' + a.count + ' transactions</div>';
    function st(k, v, cls) { return '<div class="s"><div class="k">' + k + '</div><div class="v ' + (cls || '') + '">' + v + '</div></div>'; }
    h += '<h2>Summary</h2><div class="g">' + st('Income', fmt(s.income)) + st('Expenses', fmt(a.netExpenses)) + st('Personal savings', fmt(a.psave)) + st('Couple savings', fmt(a.csave)) +
      st('Refunds', fmt(a.refunds)) + st('Remaining budget', fmt(s.remaining), s.remaining < 0 ? 'neg' : '') + st('Avg daily spend', fmt(s.avgDaily)) + st('Highest category', s.top ? esc(s.top.name) : '—') + '</div>';
    h += '<h2>Category budgets</h2><table><tr><th>Category</th><th class="n">Allocated</th><th class="n">Spent/saved</th><th class="n">Remaining</th><th>Used</th></tr>' + s.rows.map(function (r) {
      var col = r.id === 'psav' ? '#3b7d2f' : r.pct > 100 ? '#b53a3a' : r.pct >= 75 ? '#d08a17' : '#3b8a5a';
      return '<tr><td><span class="dot" style="background:' + r.color + '"></span>' + esc(r.name) + '</td><td class="n">' + fmt(r.alloc) + '</td><td class="n">' + fmt(r.used) + '</td><td class="n ' + (r.remaining < 0 ? 'neg' : '') + '">' + fmt(r.remaining) + '</td>' +
        '<td><span class="bar"><i style="width:' + clampPct(r.pct) + '%;background:' + col + '"></i></span>' + Math.round(r.pct) + '%</td></tr>';
    }).join('') + '</table>';
    var sl = pieSlices(s.rows), tot = sl.reduce(function (x, y) { return x + y.v; }, 0);
    h += '<h2>Spending split</h2>' + (tot ? '<div style="display:flex;gap:18px;align-items:center">' + pieSvg(sl, 130).replace('style="fill:var(--card)"', 'fill="#fff"') + '<table style="width:auto">' + sl.map(function (x) {
      return '<tr><td><span class="dot" style="background:' + x.color + '"></span>' + esc(x.name) + '</td><td class="n">' + fmt(x.v) + '</td><td class="n">' + Math.round(x.v / tot * 100) + '%</td></tr>';
    }).join('') + '</table></div>' : '<div style="color:#666">No spending this month.</div>');
    h += '<h2>Daily spending</h2>' + dailyBars(ym, 520, '#2f6f62').replace(/class="small muted"/, 'style="color:#666;margin-top:4px"');
    var rel = s.rows[3];
    h += '<h2>Relationship (Navya)</h2><table><tr><td>Allocation</td><td class="n">' + fmt(rel.alloc) + '</td></tr><tr><td>Actual relationship spending</td><td class="n">' + fmt(rel.spent - rel.refunds) + '</td></tr>' +
      '<tr><td>Couple savings</td><td class="n">' + fmt(rel.saved) + '</td></tr><tr><td><b>Remaining</b></td><td class="n ' + (rel.remaining < 0 ? 'neg' : '') + '"><b>' + fmt(rel.remaining) + '</b></td></tr></table>';
    var all = KB.allTimeSavings(S), ps = s.rows[6];
    h += '<h2>Savings</h2><table><tr><td>Personal savings this month</td><td class="n">' + fmt(a.psave) + ' of ' + fmt(ps.alloc) + ' target' + (a.psave >= ps.alloc && ps.alloc > 0 ? ' — reached' : '') + '</td></tr>' +
      '<tr><td>Couple savings this month</td><td class="n">' + fmt(a.csave) + '</td></tr><tr><td>All-time personal savings</td><td class="n">' + fmt(all.psave) + '</td></tr><tr><td>All-time couple savings</td><td class="n">' + fmt(all.csave) + '</td></tr></table>';
    var dim = s.daysInMonth, weeks = [];
    for (var d0 = 1; d0 <= dim; d0 += 7) {
      var d1 = Math.min(dim, d0 + 6), wa = KB.aggregate(KB.txIn(S, ym + '-' + KB.pad(d0), ym + '-' + KB.pad(d1)));
      weeks.push('<tr><td>' + d0 + '–' + d1 + ' ' + KB.MONTHS[+ym.slice(5, 7) - 1].slice(0, 3) + '</td><td class="n">' + fmt(wa.netExpenses) + '</td><td class="n">' + fmt(wa.psave) + '</td><td class="n">' + fmt(wa.csave) + '</td></tr>');
    }
    h += '<h2>Week by week</h2><table><tr><th>Days</th><th class="n">Expenses</th><th class="n">Personal savings</th><th class="n">Couple savings</th></tr>' + weeks.join('') + '</table>';
    h += '<h2>Compared with ' + esc(KB.ymLabel(prev.ym)) + '</h2><table><tr><th>Category</th><th class="n">' + esc(KB.ymLabel(prev.ym)) + '</th><th class="n">' + esc(KB.ymLabel(ym)) + '</th><th class="n">Change</th></tr>' +
      s.rows.map(function (r, i) {
        var p = prev.rows[i], cur = r.used, old = p.used, diff = cur - old;
        return '<tr><td>' + esc(r.name) + '</td><td class="n">' + fmt(old) + '</td><td class="n">' + fmt(cur) + '</td><td class="n ' + (diff > 0 && r.id !== 'psav' ? 'neg' : diff < 0 ? 'pos' : '') + '">' + (diff === 0 ? '—' : fmt(diff, { plus: true })) + '</td></tr>';
      }).join('') + '<tr><td><b>Total expenses</b></td><td class="n">' + fmt(prev.agg.netExpenses) + '</td><td class="n">' + fmt(a.netExpenses) + '</td><td class="n">' + fmt(a.netExpenses - prev.agg.netExpenses, { plus: true }) + '</td></tr></table>';
    h += '<h2>Alerts</h2>' + (al.length ? al.map(function (x) { return '<div class="al">' + esc(x.msg) + '</div>'; }).join('') : '<div style="color:#666">No alerts. Everything stayed within budget.</div>');
    var list = s.list.slice().sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : x.created - y.created; });
    h += '<h2>All transactions</h2>' + (list.length ? '<table><tr><th>Date</th><th>Description</th><th>Category</th><th>Type</th><th class="n">Amount</th><th>Notes</th></tr>' + list.map(function (t) {
      return '<tr><td style="white-space:nowrap">' + esc(KB.fmtDate(t.date)) + '</td><td>' + esc(t.desc) + '</td><td>' + esc(KB.catName(t.cat)) + '</td><td>' + esc(KB.typeName(t.type)) + '</td><td class="n ' + (t.type === 'refund' ? 'pos' : '') + '">' + (t.type === 'refund' ? '+' : '') + fmt(t.amount) + '</td><td>' + esc(t.notes) + '</td></tr>';
    }).join('') + '</table>' : '<div style="color:#666">No transactions.</div>');
    h += '<h2>Kakeibo reflection</h2>' + ['How much money did I have?', 'How much did I want to save?', 'How much did I spend?', 'How can I improve next month?'].map(function (q) { return '<div style="margin:6px 0 3px"><b>' + q + '</b></div><div class="box"></div>'; }).join('');
    return h + '</body></html>';
  }
  function makePdf() {
    var ym = UI.ym, html = reportHtml(ym), name = 'Kakeibo_Report_' + KB.MONTHS[+ym.slice(5, 7) - 1] + '_' + ym.slice(0, 4);
    if (hasNative('printPdf')) {
      var r = String(window.Android.printPdf(html, name) || '');
      if (r !== 'ok') toast('Could not open the PDF screen: ' + r.replace(/^err:/, ''));
      return;
    }
    var fr = document.createElement('iframe');
    fr.style.position = 'fixed'; fr.style.width = '0'; fr.style.height = '0'; fr.style.border = '0';
    document.body.appendChild(fr);
    fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
    setTimeout(function () { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { } setTimeout(function () { fr.remove(); }, 2000); }, 300);
  }

  /* ---------- Settings ---------- */
  function openSettings() {
    var cfg = KB.monthCfg(S, UI.ym);
    var h = '<h3>Settings</h3>';
    h += '<h2>Appearance</h2><div class="card"><label class="switch"><span>Dark mode</span><input type="checkbox" id="setDark"' + (S.set.theme === 'dark' ? ' checked' : '') + '></label></div>';
    h += '<h2>App lock</h2><div class="card">' + (S.set.pin ?
      '<div class="small muted">PIN lock is on. The app locks when opened and after 1 minute in the background.</div><div class="btns"><button class="btn" data-act="pin-set">Change PIN</button><button class="btn danger" data-act="pin-remove">Remove PIN</button></div>' :
      '<div class="small muted">Protect the app with a 4–6 digit PIN.</div><div class="btns"><button class="btn primary" data-act="pin-set">Set PIN</button></div>') + '</div>';
    h += '<h2>Budget for ' + esc(KB.ymLabel(UI.ym)) + '</h2><div class="card"><div class="small muted">Changes apply to this month only and need your confirmation.</div>' +
      '<label class="f" for="cfgIncome">Monthly income (₹)</label><input type="text" inputmode="decimal" id="cfgIncome" value="' + KB.rupees(cfg.income) + '">' +
      KB.CATS.map(function (c) { return '<label class="f" for="cfg_' + c.id + '">' + esc(c.name) + ' (₹)</label><input type="text" inputmode="decimal" id="cfg_' + c.id + '" value="' + KB.rupees(cfg.alloc[c.id]) + '">'; }).join('') +
      '<div class="err" id="cfgErr"></div><div class="btns"><button class="btn" data-act="cfg-default">Use defaults</button><button class="btn primary" data-act="cfg-save">Save budget</button></div></div>';
    h += '<h2>Favourites</h2><div class="card">' + (S.fav.length ? S.fav.map(function (f) {
      return '<div class="list-line"><span>' + esc(f.desc) + ' · ' + fmt(f.amount) + '<br><span class="small muted">' + esc(KB.catName(f.cat)) + ' · ' + esc(KB.typeName(f.type)) + '</span></span><button class="btn danger" data-act="fav-del" data-id="' + esc(f.id) + '">Remove</button></div>';
    }).join('') : '<div class="small muted">Tick “Also save as a favourite” in the Entry tab to create one-tap buttons on the Dashboard.</div>') + '</div>';
    h += '<h2>Backup</h2><div class="card"><div class="small muted">Your data lives only on this phone. Last Excel backup: ' + (S.set.lastExport ? esc(KB.fmtDate(S.set.lastExport)) : 'never') + '.</div>' +
      '<div class="btns"><button class="btn primary" data-act="export-xlsx">Export to Excel</button><button class="btn" data-act="import-xlsx">Import Excel</button></div>' +
      '<div class="btns"><button class="btn" data-act="copy-backup">Copy backup as text</button></div>' +
      '<input type="file" id="impFile" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden></div>';
    h += '<div class="small muted" style="margin-top:14px">Kakeibo · version 1.0 · works fully offline. Uninstalling the app or clearing its storage deletes data that is not backed up.</div>';
    h += '<div class="btns"><button class="btn full" data-act="modal-close">Close</button></div>';
    openModal(h);
    $('setDark').onchange = safe(function () { S.set.theme = this.checked ? 'dark' : 'light'; persist(); render(); });
    $('impFile').onchange = safe(function () { var f = this.files && this.files[0]; this.value = ''; closeModal(); importFile(f); });
  }
  function saveBudget(useDefaults) {
    var cfg = { income: 0, alloc: {} }, err = '';
    if (useDefaults) cfg = KB.cleanMonth(null);
    else {
      var inc = $('cfgIncome').value.trim();
      cfg.income = inc === '0' ? 0 : KB.parseAmount(inc);
      if (cfg.income === null) err = 'Enter a valid income.';
      KB.CATS.forEach(function (c) {
        var v = $('cfg_' + c.id).value.trim(), p = v === '0' ? 0 : KB.parseAmount(v);
        if (p === null) err = 'Enter a valid amount for ' + c.name + '.';
        cfg.alloc[c.id] = p;
      });
    }
    if (err) { $('cfgErr').textContent = err; return; }
    var total = KB.CATS.reduce(function (s, c) { return s + cfg.alloc[c.id]; }, 0);
    var msg = 'Set ' + KB.ymLabel(UI.ym) + ' income to ' + fmt(cfg.income) + ' and allocations totalling ' + fmt(total) + '?' + (total !== cfg.income ? ' Note: allocations do not equal income.' : '');
    var ym = UI.ym;
    confirmBox('Change budget', msg, 'Yes, change it', function () {
      commit(function () { S.months[ym] = KB.cleanMonth(cfg); }, 'Budget updated for ' + KB.ymLabel(ym), true);
    });
  }

  /* ---------- PIN ---------- */
  function randomSalt() {
    var s = '';
    try { var a = new Uint8Array(16); crypto.getRandomValues(a); for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? '0' : '') + a[i].toString(16); }
    catch (e) { s = String(Math.random()).slice(2) + Date.now(); }
    return s;
  }
  function pinOk(pin) { return !!S.set.pin && KB.pinHash(pin, S.set.salt) === S.set.pin; }
  function openPinSet() {
    var needOld = !!S.set.pin;
    openModal('<h3>' + (needOld ? 'Change PIN' : 'Set PIN') + '</h3><div class="small muted">If you forget the PIN, the only way back in is clearing the app’s storage and importing your last Excel backup.</div>' +
      (needOld ? '<label class="f" for="pinOld">Current PIN</label><input type="password" inputmode="numeric" id="pinOld" maxlength="6" autocomplete="off">' : '') +
      '<label class="f" for="pinNew">New PIN (4–6 digits)</label><input type="password" inputmode="numeric" id="pinNew" maxlength="6" autocomplete="off">' +
      '<label class="f" for="pinNew2">Repeat new PIN</label><input type="password" inputmode="numeric" id="pinNew2" maxlength="6" autocomplete="off"><div class="err" id="pinErr"></div>' +
      '<div class="btns"><button class="btn" data-act="modal-close">Cancel</button><button class="btn primary" id="pinSave">Save PIN</button></div>');
    $('pinSave').onclick = safe(function () {
      var e = $('pinErr'), n1 = $('pinNew').value, n2 = $('pinNew2').value;
      if (needOld && !pinOk($('pinOld').value)) { e.textContent = 'Current PIN is wrong.'; return; }
      if (!/^\d{4,6}$/.test(n1)) { e.textContent = 'Use 4 to 6 digits.'; return; }
      if (n1 !== n2) { e.textContent = 'The two PINs do not match.'; return; }
      var salt = randomSalt();
      S.set.salt = salt; S.set.pin = KB.pinHash(n1, salt); persist(); closeModal(); render(); toast('PIN saved');
    });
  }
  function openPinRemove() {
    openModal('<h3>Remove PIN</h3><label class="f" for="pinOld">Current PIN</label><input type="password" inputmode="numeric" id="pinOld" maxlength="6" autocomplete="off"><div class="err" id="pinErr"></div>' +
      '<div class="btns"><button class="btn" data-act="modal-close">Cancel</button><button class="btn danger" id="pinDel">Remove PIN</button></div>');
    $('pinDel').onclick = safe(function () {
      if (!pinOk($('pinOld').value)) { $('pinErr').textContent = 'Current PIN is wrong.'; return; }
      S.set.pin = null; S.set.salt = null; persist(); closeModal(); render(); toast('PIN removed');
    });
  }
  var lockState = { entry: '', fails: 0, until: 0 };
  function showLock() {
    if (!S.set.pin) return;
    UI.locked = true; closeModal(); lockState.entry = '';
    drawLock('');
    $('lock').hidden = false;
  }
  function drawLock(msg) {
    var dots = '';
    for (var i = 0; i < 6; i++) dots += '<i class="' + (i < lockState.entry.length ? 'f' : '') + '"></i>';
    var keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
    $('lock').innerHTML = '<div style="font-weight:600;font-size:18px">Kakeibo</div><div class="muted small">Enter your PIN</div><div class="dots">' + dots + '</div><div class="msg">' + esc(msg || '') + '</div>' +
      '<div class="pad">' + keys.map(function (k) { return '<button class="' + (k ? '' : 'blank') + '" data-pin="' + k + '">' + k + '</button>'; }).join('') + '</div>' +
      '<button class="btn" style="margin-top:18px" data-pin="ok">Unlock</button>';
  }
  function pinKey(k) {
    var now = Date.now();
    if (now < lockState.until) { drawLock('Too many tries. Wait ' + Math.ceil((lockState.until - now) / 1000) + ' s.'); return; }
    if (k === '⌫') lockState.entry = lockState.entry.slice(0, -1);
    else if (k === 'ok') return tryUnlock(true);
    else if (/^\d$/.test(k) && lockState.entry.length < 6) lockState.entry += k;
    drawLock('');
    if (lockState.entry.length >= 4) tryUnlock(false);
  }
  function tryUnlock(explicit) {
    if (pinOk(lockState.entry)) { lockState.fails = 0; UI.locked = false; $('lock').hidden = true; $('lock').innerHTML = ''; render(); return; }
    if (!explicit && lockState.entry.length < 6) return; // keep typing, PIN may be longer
    lockState.fails++; lockState.entry = '';
    if (lockState.fails >= 5) { lockState.until = Date.now() + Math.min(300, 30 * Math.pow(2, lockState.fails - 5)) * 1000; drawLock('Too many tries. Wait a bit.'); }
    else drawLock('Wrong PIN');
  }

  /* ---------- actions ---------- */
  var ACT = {
    'tab': function (el) { UI.tab = el.getAttribute('data-v'); render(); },
    'month-prev': function () { UI.ym = KB.ymShift(UI.ym, -1); render(); },
    'month-next': function () { UI.ym = KB.ymShift(UI.ym, 1); render(); },
    'month-today': function () { UI.ym = KB.ymOf(KB.today()); render(); },
    'settings': openSettings,
    'lock': showLock,
    'modal-close': closeModal,
    'dismiss-note': function () { loadNote = ''; render(); },
    'ftype': function (el) {
      var p = el.getAttribute('data-p'), v = el.getAttribute('data-v'), f = F[p];
      f.type = v; var cats = KB.catsForType(v); if (cats.indexOf(f.cat) < 0) f.cat = cats[0];
      rerenderForm(p);
    },
    'form-reset': function (el) { F[el.getAttribute('data-p')] = blankForm(); render(); },
    'form-save': function (el) {
      var p = el.getAttribute('data-p'), tx = readForm(p);
      if (!tx) return;
      if (p === 'e') {
        var fav = F.e.fav;
        saveTx(tx, null, function (saved) { if (fav) addFavFrom(saved); F.e = blankForm(); render(); });
      } else {
        var id = F.m.id;
        closeModal();
        saveTx(tx, id, null);
      }
    },
    'quick-go': function () {
      var inp = $('quickIn'), text = inp ? inp.value : '';
      UI.quick = { text: text, p: KB.parseQuick(text, KB.today()), allCats: false };
      refreshQuick();
    },
    'quick-type': function (el) {
      var q = UI.quick; if (!q) return;
      var t = el.getAttribute('data-v'); q.p.type = t; q.p.cat = t === 'psave' ? 'psav' : 'rel';
      q.p.desc = t === 'psave' ? 'Personal savings' : 'Couple savings';
      q.p.need = q.p.need.filter(function (n) { return n !== 'type'; }); refreshQuick();
    },
    'quick-cat': function (el) {
      var q = UI.quick; if (!q) return;
      q.p.cat = el.getAttribute('data-v'); q.p.need = q.p.need.filter(function (n) { return n !== 'cat'; }); refreshQuick();
    },
    'quick-allcats': function () { if (UI.quick) { UI.quick.allCats = true; refreshQuick(); } },
    'quick-cancel': function () { UI.quick = null; var i = $('quickIn'); if (i) i.value = ''; refreshQuick(); },
    'quick-edit': function () {
      var p = UI.quick && UI.quick.p; if (!p) return;
      F.e = blankForm(); F.e.type = p.type; F.e.cat = p.cat; F.e.amount = String(KB.rupees(p.amount)); F.e.date = p.date; F.e.desc = p.desc;
      UI.quick = null; UI.tab = 'entry'; render();
    },
    'quick-add': function () {
      var p = UI.quick && UI.quick.p; if (!p || p.need.length) return;
      saveTx({ id: KB.uid(), date: p.date, type: p.type, cat: p.cat, amount: p.amount, desc: p.desc || KB.catName(p.cat), notes: '', created: Date.now(), updated: Date.now() }, null, function () { UI.quick = null; render(); });
    },
    'fav-add': function (el) {
      var id = el.getAttribute('data-id'), f = S.fav.filter(function (x) { return x.id === id; })[0];
      if (!f) return;
      saveTx({ id: KB.uid(), date: KB.today(), type: f.type, cat: f.cat, amount: f.amount, desc: f.desc, notes: '', created: Date.now(), updated: Date.now() }, null, null);
    },
    'fav-del': function (el) {
      var id = el.getAttribute('data-id');
      S.fav = S.fav.filter(function (f) { return f.id !== id; }); persist(); openSettings(); render();
    },
    'tx-edit': function (el) {
      var id = el.getAttribute('data-id'), t = S.tx.filter(function (x) { return x.id === id; })[0];
      if (t) openTxModal(t);
    },
    'tx-del': function (el) {
      var id = el.getAttribute('data-id'), t = S.tx.filter(function (x) { return x.id === id; })[0];
      if (!t) return;
      confirmBox('Delete transaction?', (t.desc || KB.catName(t.cat)) + ' · ' + fmt(t.amount) + ' on ' + KB.fmtDate(t.date), 'Delete', function () {
        commit(function () { S.tx = S.tx.filter(function (x) { return x.id !== id; }); }, 'Transaction deleted', true);
      }, true);
    },
    'rec-add': function () { openTxModal(null); },
    'rec-clear': function () { UI.rec = { q: '', cat: '', type: '', scope: 'month', from: '', to: '' }; render(); },
    'rep-mode': function (el) { UI.rep.mode = el.getAttribute('data-v'); render(); },
    'pdf': makePdf,
    'export-xlsx': function () { closeModal(); exportXlsx(); },
    'import-xlsx': function () { var f = $('impFile'); if (f) f.click(); },
    'copy-summary': function () { copyText(summaryText(UI.ym), 'Summary'); },
    'copy-backup': function () { copyText(backupText(), 'Backup'); },
    'cfg-save': function () { saveBudget(false); },
    'cfg-default': function () { saveBudget(true); },
    'pin-set': openPinSet,
    'pin-remove': openPinRemove
  };

  document.addEventListener('click', function (ev) {
    var pk = ev.target.closest ? ev.target.closest('[data-pin]') : null;
    if (pk) { safe(pinKey)(pk.getAttribute('data-pin')); return; }
    var tb = ev.target.closest ? ev.target.closest('[data-tab]') : null;
    if (tb) { UI.tab = tb.getAttribute('data-tab'); safe(render)(); try { $('view').scrollTop = 0; } catch (e) { } return; }
    var el = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!el) return;
    var fn = ACT[el.getAttribute('data-act')];
    if (fn) { ev.preventDefault(); safe(fn)(el); }
  });
  function onField(ev) {
    var t = ev.target;
    try {
      var p = t.getAttribute && t.getAttribute('data-p'), f = t.getAttribute && t.getAttribute('data-f');
      if (p && f && F[p]) { F[p][f] = t.type === 'checkbox' ? t.checked : t.value; return; }
      var id = t.id;
      // text fields re-render on 'input' only; a 'change' on blur would rebuild the list mid-tap and swallow the tap
      if (ev.type === 'change' && (t.type === 'text' || t.type === 'search' || t.tagName === 'TEXTAREA')) return;
      if (id === 'recQ') { UI.rec.q = t.value; renderRecList(); }
      else if (id === 'recCat') { UI.rec.cat = t.value; renderRecList(); }
      else if (id === 'recType') { UI.rec.type = t.value; renderRecList(); }
      else if (id === 'recScope') { UI.rec.scope = t.value; renderRecList(); }
      else if (id === 'recFrom') { UI.rec.from = KB.isValidDate(t.value) ? t.value : ''; renderRecList(); }
      else if (id === 'recTo') { UI.rec.to = KB.isValidDate(t.value) ? t.value : ''; renderRecList(); }
      else if ((id === 'repDate' || id === 'repFrom' || id === 'repTo') && ev.type === 'change' && KB.isValidDate(t.value)) {
        UI.rep[id === 'repDate' ? 'date' : id === 'repFrom' ? 'from' : 'to'] = t.value; render();
      }
    } catch (e) { report(e); }
  }
  document.addEventListener('input', onField);
  document.addEventListener('change', onField);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && ev.target && ev.target.id === 'quickIn') { ev.preventDefault(); safe(ACT['quick-go'])(); }
  });

  /* ---------- hooks used by the Android shell ---------- */
  window.kbBack = function () {
    try {
      if (UI.locked) return false;
      if (!$('modal').hidden) { closeModal(); return true; }
      if (UI.tab !== 'home') { UI.tab = 'home'; render(); return true; }
    } catch (e) { }
    return false;
  };
  window.kbOnPause = function () { UI.pausedAt = Date.now(); };
  window.kbOnResume = function () {
    try {
      if (S.set.pin && !UI.locked && UI.pausedAt && Date.now() - UI.pausedAt > 60000) showLock();
      UI.pausedAt = 0;
      var cur = KB.ymOf(KB.today());
      if (UI.tab === 'home') render();
      return cur;
    } catch (e) { return ''; }
  };
  window.onerror = function (msg, src, line) { report(msg + ' @' + line); try { toast('Something went wrong. Your data is safe.'); } catch (e) { } return true; };
  window.addEventListener('unhandledrejection', function (ev) { report(ev.reason); });

  /* ---------- start ---------- */
  function start() {
    var r = KB.Store.load();
    S = r.state; loadNote = r.note;
    render();
    if (S.set.pin) showLock();
  }
  try { start(); } catch (e) { report(e); $('view').innerHTML = '<div class="alert bad">The app could not start. Please restart it.</div>'; }
  window.__kb = { state: function () { return S; }, UI: UI, reportHtml: reportHtml, buildWorkbook: buildWorkbook, parseBook: parseBook };
})();
