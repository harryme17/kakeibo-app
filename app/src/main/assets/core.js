/* Kakeibo core: data model, validation, calculations, storage. No UI here. */
(function (global) {
  'use strict';

  var CATS = [
    { id: 'household', name: 'Household', alloc: 7000, color: '#2f7d6d' },
    { id: 'self', name: 'Self', alloc: 5000, color: '#5b6bbf' },
    { id: 'bills', name: 'Bills & Commitments', alloc: 4000, color: '#b7791f' },
    { id: 'rel', name: 'Relationship (Navya)', alloc: 6000, color: '#c0567a' },
    { id: 'travel', name: 'Travelling', alloc: 2000, color: '#3d8fc4' },
    { id: 'misc', name: 'Miscellaneous', alloc: 2000, color: '#8a8780' },
    { id: 'psav', name: 'Personal Savings', alloc: 2000, color: '#4f9a3a' }
  ];
  var EXPENSE_CATS = ['household', 'self', 'bills', 'rel', 'travel', 'misc'];
  var TYPES = [
    { id: 'expense', name: 'Expense' },
    { id: 'psave', name: 'Personal Savings Allocation' },
    { id: 'csave', name: 'Couple Savings Allocation' },
    { id: 'refund', name: 'Refund' }
  ];
  var DEFAULT_INCOME = 28000;
  var MAX_PAISE = 100000000000; // ₹1,000,000,000 upper bound
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function catById(id) { for (var i = 0; i < CATS.length; i++) if (CATS[i].id === id) return CATS[i]; return null; }
  function typeById(id) { for (var i = 0; i < TYPES.length; i++) if (TYPES[i].id === id) return TYPES[i]; return null; }
  function catName(id) { var c = catById(id); return c ? c.name : id; }
  function typeName(id) { var t = typeById(id); return t ? t.name : id; }

  /* Which categories a transaction type may use */
  function catsForType(type) {
    if (type === 'psave') return ['psav'];
    if (type === 'csave') return ['rel'];
    if (type === 'expense' || type === 'refund') return EXPENSE_CATS.slice();
    return [];
  }
  function validPair(type, cat) { return catsForType(type).indexOf(cat) >= 0; }

  /* ---------- dates (all local, string based, no timezone surprises) ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return dateStr(new Date()); }
  function isValidDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
    return d <= daysInMonth(y, m);
  }
  function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
  function ymOf(date) { return date.slice(0, 7); }
  function ymParts(ym) { return { y: +ym.slice(0, 4), m: +ym.slice(5, 7) }; }
  function ymLabel(ym) { var p = ymParts(ym); return MONTHS[p.m - 1] + ' ' + p.y; }
  function ymShift(ym, delta) {
    var p = ymParts(ym), idx = p.y * 12 + (p.m - 1) + delta;
    return Math.floor(idx / 12) + '-' + pad((idx % 12) + 1);
  }
  function ymFirst(ym) { return ym + '-01'; }
  function ymLast(ym) { var p = ymParts(ym); return ym + '-' + pad(daysInMonth(p.y, p.m)); }
  function addDays(date, n) {
    var d = new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
    d.setDate(d.getDate() + n);
    return dateStr(d);
  }
  function weekRange(date) { // Monday..Sunday containing date
    var d = new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
    var dow = (d.getDay() + 6) % 7;
    var from = addDays(date, -dow);
    return { from: from, to: addDays(from, 6) };
  }
  function fmtDate(s) {
    if (!isValidDate(s)) return s || '';
    return +s.slice(8, 10) + ' ' + MONTHS[+s.slice(5, 7) - 1].slice(0, 3) + ' ' + s.slice(0, 4);
  }

  /* ---------- money: stored as integer paise ---------- */
  function parseAmount(v) {
    if (typeof v === 'number') { if (!isFinite(v)) return null; v = String(v); }
    if (typeof v !== 'string') return null;
    var s = v.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    var p = Math.round(parseFloat(s) * 100);
    if (!(p > 0) || p > MAX_PAISE) return null;
    return p;
  }
  var nf = null;
  function fmt(paise, opts) {
    paise = Math.round(paise || 0);
    var neg = paise < 0, a = Math.abs(paise);
    var rupees = Math.floor(a / 100), ps = a % 100;
    var s;
    try { if (!nf) nf = new Intl.NumberFormat('en-IN'); s = nf.format(rupees); }
    catch (e) { s = String(rupees); }
    if (ps) s += '.' + pad(ps);
    return (neg ? '−' : (opts && opts.plus ? '+' : '')) + '₹' + s;
  }
  function rupees(paise) { return Math.round(paise) / 100; }

  /* ---------- ids ---------- */
  function uid() {
    var r = '';
    try {
      var a = new Uint8Array(6); (global.crypto || {}).getRandomValues(a);
      for (var i = 0; i < a.length; i++) r += (a[i] % 36).toString(36);
    } catch (e) { r = Math.random().toString(36).slice(2, 8); }
    return 'T' + Date.now().toString(36).toUpperCase() + r.toUpperCase();
  }

  /* ---------- state ---------- */
  function defaultAlloc() { var o = {}; CATS.forEach(function (c) { o[c.id] = c.alloc * 100; }); return o; }
  function newState() {
    return { v: 1, tx: [], months: {}, fav: [], set: { theme: 'light', pin: null, salt: null, lastExport: null, created: today() } };
  }
  function cleanStr(s, max) { return typeof s === 'string' ? s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max) : ''; }

  /* Validate and repair one transaction. Returns null if unusable. */
  function cleanTx(t) {
    if (!t || typeof t !== 'object') return null;
    var type = t.type, cat = t.cat;
    if (!typeById(type)) return null;
    if (type === 'psave') cat = 'psav';
    if (type === 'csave') cat = 'rel';
    if (!validPair(type, cat)) return null;
    if (!isValidDate(t.date)) return null;
    var amt = typeof t.amount === 'number' ? Math.round(t.amount) : NaN;
    if (!(amt > 0) || amt > MAX_PAISE) return null;
    return {
      id: (typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(t.id)) ? t.id : uid(),
      date: t.date, type: type, cat: cat, amount: amt,
      desc: cleanStr(t.desc, 200), notes: cleanStr(t.notes, 1000),
      created: typeof t.created === 'number' ? t.created : Date.now(),
      updated: typeof t.updated === 'number' ? t.updated : Date.now()
    };
  }
  function cleanMonth(m) {
    var alloc = defaultAlloc();
    var out = { income: DEFAULT_INCOME * 100, alloc: alloc };
    if (!m || typeof m !== 'object') return out;
    if (typeof m.income === 'number' && m.income >= 0 && m.income <= MAX_PAISE) out.income = Math.round(m.income);
    if (m.alloc && typeof m.alloc === 'object') {
      CATS.forEach(function (c) {
        var v = m.alloc[c.id];
        if (typeof v === 'number' && v >= 0 && v <= MAX_PAISE) alloc[c.id] = Math.round(v);
      });
    }
    return out;
  }
  function cleanFav(f) {
    if (!f || typeof f !== 'object') return null;
    var t = cleanTx({ id: f.id, type: f.type, cat: f.cat, amount: f.amount, desc: f.desc || '', notes: '', date: today() });
    if (!t) return null;
    return { id: t.id, type: t.type, cat: t.cat, amount: t.amount, desc: t.desc || catName(t.cat) };
  }
  /* Validate a whole state object. Never throws. Returns {state, dropped}. */
  function cleanState(raw) {
    var st = newState(), dropped = 0;
    if (!raw || typeof raw !== 'object') return { state: st, dropped: 0 };
    var seen = {};
    if (Array.isArray(raw.tx)) raw.tx.forEach(function (t) {
      var c = cleanTx(t);
      if (!c) { dropped++; return; }
      if (seen[c.id]) c.id = uid();
      seen[c.id] = 1; st.tx.push(c);
    });
    if (raw.months && typeof raw.months === 'object') Object.keys(raw.months).forEach(function (k) {
      if (/^\d{4}-\d{2}$/.test(k) && isValidDate(k + '-01')) st.months[k] = cleanMonth(raw.months[k]);
    });
    if (Array.isArray(raw.fav)) raw.fav.forEach(function (f) { var c = cleanFav(f); if (c && st.fav.length < 30) st.fav.push(c); });
    var s = raw.set || {};
    st.set.theme = s.theme === 'dark' ? 'dark' : 'light';
    if (typeof s.pin === 'string' && /^[0-9a-f]{64}$/.test(s.pin) && typeof s.salt === 'string') { st.set.pin = s.pin; st.set.salt = s.salt.slice(0, 64); }
    if (isValidDate(s.lastExport)) st.set.lastExport = s.lastExport;
    if (isValidDate(s.created)) st.set.created = s.created;
    sortTx(st.tx);
    return { state: st, dropped: dropped };
  }
  function sortTx(arr) {
    arr.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.created - a.created); });
  }

  function monthCfg(st, ym) { return st.months[ym] ? st.months[ym] : cleanMonth(null); }

  /* ---------- calculations ---------- */
  function inRange(t, from, to) { return t.date >= from && t.date <= to; }
  function txIn(st, from, to) { return st.tx.filter(function (t) { return inRange(t, from, to); }); }

  /* Aggregate a list of transactions. */
  function aggregate(list) {
    var per = {};
    CATS.forEach(function (c) { per[c.id] = { exp: 0, ref: 0, sav: 0 }; });
    var a = { per: per, expenses: 0, refunds: 0, psave: 0, csave: 0, count: list.length };
    list.forEach(function (t) {
      var p = per[t.cat]; if (!p) return;
      if (t.type === 'expense') { p.exp += t.amount; a.expenses += t.amount; }
      else if (t.type === 'refund') { p.ref += t.amount; a.refunds += t.amount; }
      else if (t.type === 'psave') { p.sav += t.amount; a.psave += t.amount; }
      else if (t.type === 'csave') { p.sav += t.amount; a.csave += t.amount; }
    });
    a.netExpenses = a.expenses - a.refunds;
    a.savings = a.psave + a.csave;
    return a;
  }

  /* Full month summary used by Home, Reports and PDF. */
  function monthSummary(st, ym) {
    var cfg = monthCfg(st, ym);
    var list = txIn(st, ymFirst(ym), ymLast(ym));
    var a = aggregate(list);
    var rows = CATS.map(function (c) {
      var p = a.per[c.id], alloc = cfg.alloc[c.id];
      var used = p.exp + p.sav - p.ref; // Net Category Usage
      return {
        id: c.id, name: c.name, color: c.color, alloc: alloc, spent: p.exp, refunds: p.ref, saved: p.sav,
        used: used, remaining: alloc - used, pct: alloc > 0 ? used / alloc * 100 : (used > 0 ? 100 : 0)
      };
    });
    var totalUsed = rows.reduce(function (s, r) { return s + r.used; }, 0);
    var p = ymParts(ym), dim = daysInMonth(p.y, p.m), td = today();
    var elapsed = ymOf(td) === ym ? +td.slice(8, 10) : (ym < ymOf(td) ? dim : 0);
    var expRows = rows.filter(function (r) { return EXPENSE_CATS.indexOf(r.id) >= 0; });
    var top = null;
    expRows.forEach(function (r) { var net = r.spent - r.refunds; if (net > 0 && (!top || net > top.net)) top = { id: r.id, name: r.name, net: net }; });
    return {
      ym: ym, cfg: cfg, list: list, agg: a, rows: rows,
      income: cfg.income, allocTotal: CATS.reduce(function (s, c) { return s + cfg.alloc[c.id]; }, 0),
      remaining: cfg.income - totalUsed, totalUsed: totalUsed,
      daysInMonth: dim, daysElapsed: elapsed,
      avgDaily: elapsed > 0 ? Math.round(a.netExpenses / elapsed / 100) * 100 : 0,
      top: top
    };
  }

  function allTimeSavings(st) {
    var ps = 0, cs = 0;
    st.tx.forEach(function (t) { if (t.type === 'psave') ps += t.amount; else if (t.type === 'csave') cs += t.amount; });
    return { psave: ps, csave: cs };
  }

  /* Alerts for a month */
  function alerts(st, ym) {
    var s = monthSummary(st, ym), out = [];
    s.rows.forEach(function (r) {
      if (r.alloc <= 0) return;
      if (r.id === 'psav') {
        if (r.used >= r.alloc) out.push({ lvl: 'ok', msg: 'Personal savings target of ' + fmt(r.alloc) + ' reached.' });
        return;
      }
      if (r.used > r.alloc) out.push({ lvl: 'bad', msg: r.name + ' is over budget by ' + fmt(r.used - r.alloc) + '.' });
      else if (r.pct >= 80) out.push({ lvl: 'warn', msg: r.name + ' has used ' + Math.round(r.pct) + '% of its budget.' });
    });
    s.list.forEach(function (t) {
      if (t.type !== 'expense') return;
      var alloc = s.cfg.alloc[t.cat];
      if (alloc > 0 && t.amount >= alloc * 0.4) out.push({ lvl: 'warn', msg: 'Large expense: ' + fmt(t.amount) + ' on ' + fmtDate(t.date) + ' (' + (t.desc || catName(t.cat)) + ') is ' + Math.round(t.amount / alloc * 100) + '% of ' + catName(t.cat) + '.' });
    });
    if (s.income > 0) {
      if (s.remaining < 0) out.push({ lvl: 'bad', msg: 'Monthly budget exceeded by ' + fmt(-s.remaining) + '.' });
      else if (s.remaining < s.income * 0.1 && s.agg.count > 0) out.push({ lvl: 'warn', msg: 'Only ' + fmt(s.remaining) + ' left for the month.' });
    }
    return out;
  }

  /* ---------- quick-add natural language parser ---------- */
  var KW = {
    household: ['household', 'grocery', 'groceries', 'vegetable', 'vegetables', 'veggies', 'milk', 'rent', 'home', 'house', 'kitchen', 'ration', 'maid', 'gas cylinder', 'cleaning'],
    self: ['myself', 'self', 'me', 'clothes', 'clothing', 'shoes', 'gym', 'haircut', 'salon', 'book', 'books', 'course', 'medicine', 'snack', 'lunch', 'coffee'],
    bills: ['bill', 'bills', 'recharge', 'electricity', 'emi', 'subscription', 'wifi', 'internet', 'broadband', 'insurance', 'netflix', 'spotify', 'commitment', 'commitments', 'loan', 'premium'],
    rel: ['navya', 'date', 'gift', 'gifts', 'relationship', 'anniversary', 'couple'],
    travel: ['travel', 'travelling', 'traveling', 'uber', 'ola', 'rapido', 'metro', 'train', 'bus', 'fuel', 'petrol', 'diesel', 'auto', 'cab', 'taxi', 'flight', 'toll', 'parking', 'trip'],
    misc: ['misc', 'miscellaneous', 'other', 'random']
  };
  function hasWord(text, w) { return new RegExp('(^|[^a-z])' + w.replace(/ /g, '\\s+') + '([^a-z]|$)').test(text); }

  function parseQuick(input, baseDate) {
    var res = { amount: null, date: baseDate || today(), type: null, cat: null, desc: '', need: [], typeOptions: [], catOptions: [] };
    var text = ' ' + String(input || '').toLowerCase().replace(/\s+/g, ' ').trim() + ' ';
    if (!text.trim()) { res.need.push('amount'); return res; }
    // dates
    if (/day before yesterday/.test(text)) { res.date = addDays(res.date, -2); text = text.replace(/day before yesterday/, ' '); }
    else if (hasWord(text, 'yesterday')) { res.date = addDays(res.date, -1); text = text.replace(/yesterday/, ' '); }
    else if (hasWord(text, 'today')) { text = text.replace(/today/, ' '); }
    var dm = text.match(/(?:^|\s)(?:on\s+)?(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?(?=\s)/);
    if (dm) {
      var y = dm[3] ? (dm[3].length === 2 ? 2000 + +dm[3] : +dm[3]) : +res.date.slice(0, 4);
      var ds = y + '-' + pad(+dm[2]) + '-' + pad(+dm[1]);
      if (isValidDate(ds)) { res.date = ds; text = text.replace(dm[0], ' '); }
    }
    // amount
    var am = text.match(/(?:₹|rs\.?\s*|inr\s*)?(\d[\d,]*(?:\.\d{1,2})?)\s*(?:k\b|rs\b|rupees\b|₹)?/);
    if (am) {
      var raw = am[1].replace(/,/g, '');
      var isK = /\d\s*k\b/.test(am[0]);
      var p = parseAmount(raw);
      if (p && isK) p = p * 1000;
      res.amount = p;
      text = text.replace(am[0], ' ');
    }
    if (!res.amount) res.need.push('amount');
    // type
    var saveWord = /(^|[^a-z])(save|saved|saving|savings|put|keep|kept|set aside|stash)([^a-z]|$)/.test(text);
    var coupleWord = /(^|[^a-z])(couple|our|ours|navya|together|joint)([^a-z]|$)/.test(text);
    var personalWord = /(^|[^a-z])(personal|my savings|myself|my own|self)([^a-z]|$)/.test(text);
    if (/(^|[^a-z])(refund|refunded|cashback|returned|reimbursed)([^a-z]|$)/.test(text)) res.type = 'refund';
    else if (saveWord && coupleWord && !personalWord) res.type = 'csave';
    else if (saveWord && personalWord && !coupleWord) res.type = 'psave';
    else if (saveWord && /(^|[^a-z])savings?([^a-z]|$)/.test(text) && !coupleWord && /(^|[^a-z])my([^a-z]|$)/.test(text)) res.type = 'psave';
    else if (saveWord) { res.need.push('type'); res.typeOptions = ['psave', 'csave']; }
    else res.type = 'expense';
    // category
    if (res.type === 'psave') res.cat = 'psav';
    else if (res.type === 'csave') res.cat = 'rel';
    else if (res.type) {
      var found = [];
      Object.keys(KW).forEach(function (cid) {
        if (KW[cid].some(function (w) { return hasWord(text, w); })) found.push(cid);
      });
      // "bills & commitments" or full category names win outright
      if (/bills?\s*(&|and)\s*commitments?/.test(text)) found = ['bills'];
      if (found.length === 1) res.cat = found[0];
      else { res.need.push('cat'); res.catOptions = found.length ? found : EXPENSE_CATS.slice(); }
    }
    // description: keep meaningful words
    var stop = ['spent', 'spend', 'paid', 'pay', 'on', 'for', 'from', 'to', 'in', 'into', 'the', 'a', 'an', 'of', 'my', 'had', 'have', 'with', 'got', 'get', 'put', 'saved', 'save', 'rs', 'inr', 'rupees', 'bought', 'buy', 'at', 'and', 'i', 'was', 'some', 'our', 'fund', 'refund', 'savings', 'saving', 'personal', 'category', 'household', 'myself', 'self', 'misc', 'miscellaneous', 'travelling', 'traveling', 'relationship', 'me'];
    var words = text.replace(/[^a-z0-9& ]/g, ' ').split(' ').filter(function (w) { return w && stop.indexOf(w) < 0 && !/^\d+$/.test(w); });
    var desc = words.join(' ').trim();
    if (res.type === 'csave') desc = 'Couple savings';
    else if (res.type === 'psave') desc = 'Personal savings';
    else if (res.type === 'refund' && desc) desc = 'Refund: ' + desc;
    res.desc = desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : '';
    return res;
  }

  /* ---------- SHA-256 (for PIN hashing, works without secure context) ---------- */
  function sha256(ascii) {
    function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
    var maxWord = Math.pow(2, 32), result = '', words = [], i, j;
    var bytes = unescape(encodeURIComponent(ascii));
    var bitLen = bytes.length * 8;
    var hash = [], k = [], primeCounter = 0, isComposite = {};
    for (var candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (Math.pow(candidate, .5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    hash = hash.slice(0, 8);
    bytes += '\x80';
    while (bytes.length % 64 - 56) bytes += '\x00';
    for (i = 0; i < bytes.length; i++) {
      j = bytes.charCodeAt(i);
      words[i >> 2] |= j << ((3 - i) % 4) * 8;
    }
    words[words.length] = ((bitLen / maxWord) | 0);
    words[words.length] = (bitLen);
    for (j = 0; j < words.length;) {
      var w = words.slice(j, j += 16), oldHash = hash;
      hash = hash.slice(0, 8);
      for (i = 0; i < 64; i++) {
        var w15 = w[i - 15], w2 = w[i - 2];
        var a = hash[0], e = hash[4];
        var temp1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i] +
          (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
        var temp2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
        hash.length = 8;
      }
      for (i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (i = 0; i < 8; i++) for (j = 3; j + 1; j--) { var b = (hash[i] >> (j * 8)) & 255; result += ((b < 16) ? 0 : '') + b.toString(16); }
    return result;
  }
  function pinHash(pin, salt) { var h = String(pin) + '|' + salt; for (var i = 0; i < 2000; i++) h = sha256(h + salt); return h; }

  /* ---------- storage: native bridge on Android, localStorage in a browser ---------- */
  var Store = {
    native: function () { return typeof global.Android !== 'undefined' && global.Android && typeof global.Android.save === 'function'; },
    /* returns {state, note} — never throws */
    load: function () {
      var candidates = [];
      try {
        if (Store.native()) {
          candidates.push(global.Android.load());
          for (var i = 0; i < 5; i++) { try { candidates.push(global.Android.loadSnapshot(i)); } catch (e) { } }
        } else if (global.localStorage) {
          candidates.push(global.localStorage.getItem('kakeibo.v1'));
          candidates.push(global.localStorage.getItem('kakeibo.v1.prev'));
        }
      } catch (e) { }
      for (var c = 0; c < candidates.length; c++) {
        var txt = candidates[c];
        if (!txt || typeof txt !== 'string') continue;
        try {
          var raw = JSON.parse(txt);
          var r = cleanState(raw);
          var note = c > 0 ? 'Your latest save could not be read, so the app restored the previous saved version.' : '';
          if (r.dropped) note += (note ? ' ' : '') + r.dropped + ' damaged record(s) were skipped.';
          return { state: r.state, note: note };
        } catch (e) { }
      }
      return { state: newState(), note: '' };
    },
    /* returns true if saved */
    save: function (st) {
      var txt;
      try { txt = JSON.stringify(st); } catch (e) { return false; }
      try {
        if (Store.native()) return global.Android.save(txt) === 'ok';
        if (global.localStorage) {
          var prev = global.localStorage.getItem('kakeibo.v1');
          if (prev) global.localStorage.setItem('kakeibo.v1.prev', prev);
          global.localStorage.setItem('kakeibo.v1', txt);
          return true;
        }
      } catch (e) { }
      return false;
    }
  };

  global.KB = {
    CATS: CATS, EXPENSE_CATS: EXPENSE_CATS, TYPES: TYPES, MONTHS: MONTHS, DEFAULT_INCOME: DEFAULT_INCOME,
    catById: catById, typeById: typeById, catName: catName, typeName: typeName, catsForType: catsForType, validPair: validPair,
    today: today, isValidDate: isValidDate, daysInMonth: daysInMonth, ymOf: ymOf, ymLabel: ymLabel, ymShift: ymShift, ymFirst: ymFirst, ymLast: ymLast,
    addDays: addDays, weekRange: weekRange, fmtDate: fmtDate, pad: pad,
    parseAmount: parseAmount, fmt: fmt, rupees: rupees, uid: uid,
    newState: newState, cleanState: cleanState, cleanTx: cleanTx, cleanMonth: cleanMonth, cleanFav: cleanFav, sortTx: sortTx, defaultAlloc: defaultAlloc,
    monthCfg: monthCfg, txIn: txIn, aggregate: aggregate, monthSummary: monthSummary, allTimeSavings: allTimeSavings, alerts: alerts,
    parseQuick: parseQuick, sha256: sha256, pinHash: pinHash, Store: Store
  };
})(this);
