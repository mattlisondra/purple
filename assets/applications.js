/* PURPLE applications in progress: the engine behind purple-applications.html.
 *
 * The answers, budget and checklists are in applications/<name>/application.cjs on the director's
 * computer and are published only encrypted, as data/applications.enc.json (made by tools/seal.cjs
 * with the site password). The password is the same as the other pages.
 * What you type into the blanks, your edits and your ticks are kept in this browser only.
 */
(function () {
  'use strict';
  if (location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) { location.replace('https:' + location.href.slice(5)); return; }

  var SEALED = 'data/applications.enc.json';
  var UNLOCK_DAYS = 30;
  var K_UNLOCK = 'purple-unlocked', K_MINE = 'purple-apps', K_UI = 'purple-ui-apps';

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rich(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'); }
  function isUrl(u) { return /^https?:\/\//i.test(String(u || '')); }
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function toast(t) { var el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('on'); }, 2600); }
  function fetchJson(url) { return fetch(url + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(url + ': ' + r.status); return r.json(); }); }
  function money(n) { return '$' + Number(n).toLocaleString('en-CA'); }
  function count(s) { return s.length + (s.match(/\n/g) || []).length; }   // a line break may count as two in the portal
  function date(iso) { var m = String(iso).split('-'); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m[1] - 1] + ' ' + (+m[2]) + ', ' + m[0]; }
  function daysTo(iso) { var n = new Date(), t = new Date(iso + 'T00:00:00'); return Math.round((t - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5); }
  var GAP = /\[[A-Z0-9'() ]{4,}\]/;   // a blank still unfilled, e.g. [YOUR INSPIRATIONS]

  function copy(text) {
    var msg = GAP.test(text) ? 'Copied, but it still has a [BLANK] in it' : 'Copied';
    function old() {
      var t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} document.body.removeChild(t); toast(ok ? msg : 'Copying failed: select the text and copy it by hand');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(msg); }, old); else old();
  }

  var D = null, A = null;                      // all applications, and the one shown
  var mine = load(K_MINE, {}), ui = load(K_UI, { tab: 'form', app: '' });
  function my() { var m = mine[A.id] || (mine[A.id] = {}); m.blanks = m.blanks || {}; m.edits = m.edits || {}; m.done = m.done || {}; return m; }
  function save() { if (!store(K_MINE, mine)) toast('This browser is not saving: copy your text somewhere safe'); }

  // The same rules as fill() in tools/applications.cjs.
  function fill(text) {
    var v = my().blanks;
    function has(k) { return String(v[k] || '').trim() !== ''; }
    return String(text)
      .replace(/\[\[([?!])(\w+)\|([\s\S]*?)\]\]/g, function (m, op, k, seg) { return (op === '?') === has(k) ? seg : ''; })
      .replace(/\{\{(\w+)\}\}/g, function (m, k) {
        if (has(k)) return String(v[k]).trim();
        var b = A.blanks.filter(function (x) { return x.key === k; })[0];
        return '[' + ((b && b.label) || k).toUpperCase() + ']';
      })
      .replace(/\n{3,}/g, '\n\n').trim();
  }
  function fieldById(id) { var f = null; A.sections.forEach(function (s) { s.fields.forEach(function (x) { if (x.id === id) f = x; }); }); return f; }
  function textOf(f) {
    var e = my().edits[f.id];
    if (e !== undefined) return e;
    return f.type === 'date' ? date(f.value) : fill(f.value);
  }

  // ---------- password gate (same key as the other pages) ----------
  function canCrypt() { return !!(window.crypto && crypto.subtle && window.isSecureContext !== false); }
  function b64(buf) { var s = '', a = new Uint8Array(buf); for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }
  function unb64(s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  function keyFromPassword(pw, box) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(box.salt), iterations: box.iter }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
    });
  }
  function openBox(key, box) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct)).then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); });
  }
  function gate(start) {
    var root = document.documentElement;
    function go(p) { D = p; root.classList.remove('locked'); start(); }
    var f = $('gateForm'), input = $('gatePw'), err = $('gateErr'), btn = f.querySelector('button');
    function ask(box) {
      root.classList.add('locked');
      if (!canCrypt()) { err.innerHTML = 'This page can only be unlocked over <code>https://</code> or on <code>http://localhost</code>.'; return; }
      setTimeout(function () { input.focus(); }, 50);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        err.textContent = ''; btn.disabled = true; btn.textContent = 'Checking…';
        keyFromPassword(input.value.trim(), box).then(function (key) {
          return openBox(key, box).then(function (p) {
            return crypto.subtle.exportKey('raw', key).then(function (raw) {
              store(K_UNLOCK, { k: b64(raw), salt: box.salt, until: Date.now() + UNLOCK_DAYS * 864e5 });
              return p;
            });
          });
        }).then(function (p) { input.value = ''; btn.disabled = false; btn.textContent = 'Enter'; go(p); },
          function () { btn.disabled = false; btn.textContent = 'Enter'; err.textContent = 'That is not the password.'; input.select(); });
      });
    }
    fetchJson(SEALED).then(function (box) {
      var u = load(K_UNLOCK, null);
      if (!(u && u.k && u.salt === box.salt && u.until > Date.now() && canCrypt())) return ask(box);
      crypto.subtle.importKey('raw', unb64(u.k), 'AES-GCM', false, ['decrypt'])
        .then(function (key) { return openBox(key, box); })
        .then(go, function () { try { localStorage.removeItem(K_UNLOCK); } catch (e) {} ask(box); });
    }, function (e) {
      root.classList.add('locked');
      btn.disabled = true;
      err.innerHTML = location.protocol === 'file:'
        ? 'This page was opened as a file. Double-click <code>preview.bat</code> in this folder, then open <code>http://localhost:8000/purple-applications.html</code>.'
        : 'The page could not load (' + esc(e.message) + '). Refresh to try again.';
    });
  }
  function lock() { try { localStorage.removeItem(K_UNLOCK); } catch (e) {} location.reload(); }

  // ---------- head ----------
  function renderPick() {
    $('pick').innerHTML = D.applications.map(function (a) {
      return '<button class="apick' + (a === A ? ' on' : '') + '" data-app="' + esc(a.id) + '"><b>' + esc(a.funder) + '</b><span>' + esc(a.program) + '</span><span class="tag soon">' + esc(a.status) + '</span></button>';
    }).join('');
  }
  function renderHead() {
    var d = daysTo(A.targetSubmit);
    $('head').innerHTML = '<div class="panel"><h2>' + esc(A.program) + '</h2>' +
      '<p class="muted">' + esc(A.funder) + ' · Application ' + esc(A.applicationNo) + ' · updated ' + esc(A.updated) + '</p>' +
      '<div class="tags"><span class="tag st">' + esc(A.status) + '</span><span class="tag money">Asking ' + money(A.request) + ' of ' + money(A.total) + '</span>' +
      '<span class="tag ' + (d <= 7 ? 'hot' : 'soon') + '">Submit by ' + esc(date(A.targetSubmit)) + (d >= 0 ? ' · ' + d + ' days' : ' · date passed') + '</span></div>' +
      '<ul class="facts">' + A.facts.map(function (t) { return '<li>' + rich(t) + '</li>'; }).join('') + '</ul>' +
      '<div class="links">' + A.links.filter(function (l) { return isUrl(l.url); }).map(function (l) { return '<a class="lk" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label) + '</a>'; }).join('') +
      '<button class="b small" data-copyall>Copy everything</button><button class="b small" data-download>Download as text</button></div></div>';
  }

  // ---------- the form ----------
  function blankCount() {
    var req = A.blanks.filter(function (b) { return b.required; }), v = my().blanks;
    var n = req.filter(function (b) { return String(v[b.key] || '').trim(); }).length;
    return { n: n, of: req.length };
  }
  function renderBlankCount() {
    var c = blankCount(), el = $('bcount');
    if (el && !c.of) el.hidden = true;
    else if (el) { el.textContent = c.n + ' of ' + c.of + ' required blanks filled'; el.className = 'tag ' + (c.n === c.of ? 'open' : 'soon'); }
  }
  function blankField(b) {
    var v = my().blanks[b.key] || '';
    return '<label class="blank' + (b.long ? ' wide' : '') + '"><span>' + esc(b.label) + (b.required ? ' <i>required</i>' : '') + '</span><small>' + esc(b.hint) + '</small>' +
      (b.long ? '<textarea rows="2" data-blank="' + esc(b.key) + '">' + esc(v) + '</textarea>' : '<input type="text" data-blank="' + esc(b.key) + '" value="' + esc(v) + '">') + '</label>';
  }
  function counter(f, text) {
    var n = count(text), h = '';
    if (f.limit) h += '<span class="' + (n > f.limit ? 'over' : '') + '">' + n.toLocaleString('en-CA') + ' / ' + f.limit.toLocaleString('en-CA') + ' characters</span>';
    if (GAP.test(text)) h += '<span class="todo">Has a blank to fill</span>';
    if (my().edits[f.id] !== undefined) h += '<span>Edited by you (the blanks above no longer change this box) <button class="lnk" data-reset="' + esc(f.id) + '">Go back to the draft</button></span>';
    return h;
  }
  function fieldHtml(f) {
    var t = textOf(f), h = '<div class="field" id="f-' + esc(f.id) + '"><div class="fq"><b>' + esc(f.q) + '</b><button class="b small purple" data-copy="' + esc(f.id) + '">Copy</button></div>';
    if (f.type === 'long') h += '<textarea rows="' + (f.rows || 12) + '" data-edit="' + esc(f.id) + '">' + esc(t) + '</textarea>';
    else if (f.type === 'yesno') h += '<div class="answer pick1">' + esc(t) + '</div>';
    else if (f.type === 'choice' || f.type === 'date') h += '<div class="answer">' + esc(t) + '</div>';
    else h += '<textarea rows="2" data-edit="' + esc(f.id) + '">' + esc(t) + '</textarea>';
    h += '<div class="fc" id="c-' + esc(f.id) + '">' + counter(f, t) + '</div>';
    if (f.note) h += '<div class="hint">' + esc(f.note) + '</div>';
    return h + '</div>';
  }
  function total(lines) { return lines.reduce(function (s, l) { return s + l.amount; }, 0); }
  function sumGroups(groups) { return groups.reduce(function (s, g) { return s + total(g.lines); }, 0); }
  function amountCell(n) { return '<td class="n"><button class="amt" data-text="' + n + '" title="Copy">' + n.toLocaleString('en-CA') + '</button></td>'; }
  function budgetTable(title, groups, totalLabel) {
    var h = '<h3>' + esc(title) + '</h3><div class="tablewrap"><table class="t bud"><thead><tr><th>Portal line</th><th class="n">Amount</th><th>Notes</th></tr></thead><tbody>';
    groups.forEach(function (g) {
      h += '<tr class="grp"><td colspan="3">' + esc(g.group) + (g.lines.length ? '' : ' <span class="muted">: leave every line empty</span>') + '</td></tr>';
      g.lines.forEach(function (l) {
        var note = fill(l.note);
        h += '<tr><td>' + esc(l.item) + '</td>' + amountCell(l.amount) + '<td class="note"><div>' + esc(note) + '</div><div class="fc"><button class="b small" data-text="' + esc(note) + '">Copy note</button><span>' + count(note) + ' / 500</span>' + (GAP.test(note) ? '<span class="todo">Has a blank to fill</span>' : '') + '</div></td></tr>';
      });
      h += '<tr class="sub"><td>' + esc(g.totalLabel) + '</td>' + amountCell(total(g.lines)) + '<td></td></tr>';
    });
    h += '<tr class="tot"><td>' + esc(totalLabel) + '</td>' + amountCell(sumGroups(groups)) + '<td></td></tr>';
    return h + '</tbody></table></div>';
  }
  function budgetHtml() {
    var B = A.budget, rev = sumGroups(B.revenue), exp = sumGroups(B.expenses);
    var h = '<p class="muted">' + esc(B.intro) + ' Click an amount to copy it.</p>';
    h += budgetTable('Revenues', B.revenue, B.revenueTotalLabel) + budgetTable('Expenses', B.expenses, B.expenseTotalLabel);
    h += '<h3>Total budget</h3><div class="tablewrap"><table class="t bud"><tbody>' +
      [['Requested amount', A.request], ['Total revenue', rev], ['Total expenses', exp], ['Net surplus / deficit', rev - exp]].map(function (r) { return '<tr><td>' + esc(r[0]) + '</td>' + amountCell(r[1]) + '<td></td></tr>'; }).join('') +
      '</tbody></table></div>';
    h += rev === exp ? '<p class="okline">Balances to $0.</p>' : '<p class="badline">Does not balance.</p>';
    return h;
  }
  function renderForm() {
    var need = blankCount().of;
    var h = '<div class="panel" id="blanks"><h2>' + (need ? 'Fill these first' : 'Optional extras') + '</h2><p class="muted">' + (need ? 'Only you know these.' : 'The answers are complete without these.') + ' What you type goes into the answers below, and is saved in this browser only.</p><div class="tags"><span id="bcount" class="tag"></span></div><div class="blanks">' +
      A.blanks.map(blankField).join('') + '</div></div>';
    h += '<div class="jump">' + A.sections.map(function (s) { return '<button class="b small" data-jump="s-' + esc(s.id) + '">' + esc(s.title) + '</button>'; }).join('') + '</div>';
    A.sections.forEach(function (s) {
      h += '<div class="panel" id="s-' + esc(s.id) + '"><h2>' + esc(s.title) + '</h2>' + (s.intro ? '<p class="muted">' + esc(s.intro) + '</p>' : '') +
        (s.id === 'budget' ? '<div id="budget">' + budgetHtml() + '</div>' : s.fields.map(fieldHtml).join('')) + '</div>';
    });
    $('form').innerHTML = h;
    renderBlankCount();
  }
  // After a blank changes: update the boxes without redrawing the page (so typing keeps its place).
  function refresh() {
    A.sections.forEach(function (s) {
      s.fields.forEach(function (f) {
        var box = $('f-' + f.id); if (!box) return;
        var t = textOf(f), ta = box.querySelector('textarea[data-edit]');
        if (ta) ta.value = t; else box.querySelector('.answer').textContent = t;
        $('c-' + f.id).innerHTML = counter(f, t);
      });
    });
    if ($('budget')) $('budget').innerHTML = budgetHtml();
    renderBlankCount();
  }

  // ---------- schedule and plan ----------
  function table(head, rows, cls) {
    return '<div class="tablewrap"><table class="t ' + cls + '"><thead><tr>' + head.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function renderPlan() {
    var P = A.plan;
    if (!P) { $('plan').innerHTML = '<div class="empty">No schedule for this application.</div>'; return; }
    var h = '<div class="panel"><h2>The plan</h2><p class="muted">' + esc(P.note) + '</p>' + table(['When', 'What happens', 'Spend'], P.phases.map(function (p) {
      return '<tr><td class="when">' + esc(p.when) + '</td><td>' + esc(p.what) + '</td><td class="spend">' + esc(p.spend || '') + '</td></tr>';
    }).join(''), 'phase-t') + '</div>';
    h += '<div class="panel"><h2>Care and safety</h2><ul class="facts">' + P.care.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul></div>';
    h += '<div class="panel"><h2>Where the money comes from</h2>' + table(['Source', 'Amount', 'Status'], P.funding.map(function (f) {
      return '<tr><td>' + esc(f[0]) + '</td><td class="n">' + money(f[1]) + '</td><td>' + esc(f[2]) + '</td></tr>';
    }).join('') + '<tr class="sum"><td>Total</td><td class="n">' + money(P.total) + '</td><td></td></tr>', 'fund-t') + '</div>';
    var shoot = A.schedule.filter(function (d) { return !d.travel; }).length;
    h += '<div class="panel"><h2>Day by day</h2><p class="muted">' + shoot + ' shoot days. The hour-by-hour plan for each day is on the <a href="purple-locations.html">Locations page</a>, Schedule tab.</p>' +
      table(['Date', 'Hours', 'What and where', 'Aiden and children'], A.schedule.map(function (d) {
        return '<tr class="' + (d.travel ? 'travel' : '') + '"><td class="when"><b>' + esc(d.date) + '</b><div class="muted">' + esc(d.id + ' · ' + d.block) + '</div></td><td class="hrs">' + (d.travel ? 'Travel' : esc(d.hours)) + (d.pages ? '<div class="muted">' + esc(d.pages) + ' pages</div>' : '') + '</td><td>' + esc(d.title) + '<div class="muted">' + esc(d.where) + '</div></td><td class="kid">' + esc(d.child) + '</td></tr>';
      }).join(''), 'days-t') + '</div>';
    $('plan').innerHTML = h;
  }

  // ---------- support files ----------
  function renderSupport() {
    var S = A.support, h = '<div class="panel"><h2>Support material</h2><p>' + esc(S.intro) + '</p></div>';
    S.files.forEach(function (f) {
      h += '<div class="panel"><div class="fq"><b>' + esc(f.title) + '</b><span class="tag ' + (/^ready/i.test(f.status) ? 'open' : 'soon') + '">' + esc(f.status) + '</span></div>' +
        '<div class="meta"><b>File name:</b> <code>' + esc(f.file) + '</code> <button class="b small" data-text="' + esc(f.file) + '">Copy</button></div>' +
        '<div class="meta"><b>Where:</b> ' + esc(f.where) + '</div>' +
        '<div class="answer">' + esc(f.description) + '</div><div class="fc"><button class="b small purple" data-text="' + esc(f.description) + '">Copy description</button></div></div>';
    });
    h += '<div class="panel"><h2>Emails to your collaborators</h2><p class="muted">Send these now: the portal needs their written replies.</p>' + S.emails.map(function (e) {
      return '<div class="field"><div class="fq"><b>To ' + esc(e.to) + '</b><button class="b small purple" data-text="' + esc(e.text) + '">Copy</button></div><div class="answer">' + esc(e.text) + '</div></div>';
    }).join('') + '</div>';
    $('support').innerHTML = h;
  }

  // ---------- before you submit ----------
  function renderChecks() {
    var done = my().done, lab = { must: ['Must do', 'bad'], risk: ['Could cost points', 'soon'], info: ['Good to know', 'pB'] };
    var h = '<div class="panel"><h2>Before you submit</h2><p class="muted">Ticks are saved in this browser.</p>';
    A.checklist.forEach(function (c, i) {
      var l = lab[c.level] || lab.info;
      h += '<label class="chk' + (done[i] ? ' done' : '') + '"><input type="checkbox" data-done="' + i + '"' + (done[i] ? ' checked' : '') + '><span class="tag ' + l[1] + '">' + l[0] + '</span><span class="ct">' + rich(c.t) + '</span></label>';
    });
    $('checks').innerHTML = h + '</div>';
  }

  // ---------- everything as text ----------
  function asText() {
    var out = [A.funder + ' - ' + A.program, 'Application ' + A.applicationNo + ' | request ' + money(A.request) + ' of ' + money(A.total)];
    function head(t) { out.push('', '=====  ' + t.toUpperCase() + '  ====='); }
    A.sections.forEach(function (s) {
      head(s.title);
      if (s.id === 'budget') {
        [['REVENUES', A.budget.revenue, A.budget.revenueTotalLabel], ['EXPENSES', A.budget.expenses, A.budget.expenseTotalLabel]].forEach(function (side) {
          out.push('', side[0]);
          side[1].forEach(function (g) {
            out.push('', '[' + g.group + ']');
            g.lines.forEach(function (l) { out.push(l.item + ': ' + l.amount, '   Notes: ' + fill(l.note)); });
            out.push(g.totalLabel + ': ' + total(g.lines));
          });
          out.push('', side[2] + ': ' + sumGroups(side[1]));
        });
        out.push('', 'Requested amount: ' + A.request, 'Net surplus / deficit: ' + (sumGroups(A.budget.revenue) - sumGroups(A.budget.expenses)));
        return;
      }
      s.fields.forEach(function (f) { out.push('', '--- ' + f.q, textOf(f)); });
    });
    if (A.plan) {
      head('Plan');
      A.plan.phases.forEach(function (p) { out.push('', p.when + (p.spend ? '  [' + p.spend + ']' : ''), '   ' + p.what); });
      head('Day by day');
      A.schedule.forEach(function (d) { out.push(d.date + '  ' + (d.travel ? 'travel' : d.hours) + '  ' + d.title + ' (' + d.where + ')' + (d.child ? '  | ' + d.child : '')); });
    }
    head('Support material descriptions');
    A.support.files.forEach(function (f) { out.push('', f.file, f.description); });
    return out.join('\n') + '\n';
  }
  function download() {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([asText()], { type: 'text/plain;charset=utf-8' }));
    a.download = 'PURPLE ' + A.id + '.txt'; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  // ---------- tabs and events ----------
  function showTab(t) {
    ui.tab = t; store(K_UI, ui);
    ['form', 'plan', 'support', 'checks'].forEach(function (k) { $('tab-' + k).hidden = k !== t; });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === t); });
  }
  function show(id) {
    A = D.applications.filter(function (a) { return a.id === id; })[0] || D.applications[0];
    ui.app = A.id; store(K_UI, ui);
    renderPick(); renderHead(); renderForm(); renderPlan(); renderSupport(); renderChecks();
  }
  function start() {
    show(ui.app);
    showTab(/^(form|plan|support|checks)$/.test(ui.tab) ? ui.tab : 'form');
    var n = $('banner'); n.innerHTML = D.applications.length ? '' : '<div>No applications in progress yet.</div>';
    if (start.wired) return; start.wired = true;
    $('lockBtn').addEventListener('click', lock);
    $('printBtn').addEventListener('click', function () { window.print(); });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.addEventListener('click', function () { showTab(b.getAttribute('data-tab')); window.scrollTo(0, 0); }); });
    document.addEventListener('click', function (e) {
      var t = e.target.closest('[data-copy],[data-text],[data-reset],[data-jump],[data-app],[data-copyall],[data-download]');
      if (!t) return;
      if (t.hasAttribute('data-copy')) copy(textOf(fieldById(t.getAttribute('data-copy'))));
      else if (t.hasAttribute('data-text')) copy(t.getAttribute('data-text'));
      else if (t.hasAttribute('data-reset')) { delete my().edits[t.getAttribute('data-reset')]; save(); refresh(); }
      else if (t.hasAttribute('data-jump')) { var el = $(t.getAttribute('data-jump')); window.scrollTo(0, el.getBoundingClientRect().top + window.pageYOffset - document.querySelector('.top').offsetHeight - 8); }
      else if (t.hasAttribute('data-app')) show(t.getAttribute('data-app'));
      else if (t.hasAttribute('data-copyall')) copy(asText());
      else download();
    });
    document.addEventListener('input', function (e) {
      var t = e.target, k = t.getAttribute('data-blank');
      if (k) { my().blanks[k] = t.value; save(); refresh(); return; }
      var id = t.getAttribute('data-edit');
      if (id) { my().edits[id] = t.value; save(); $('c-' + id).innerHTML = counter(fieldById(id), t.value); }
    });
    document.addEventListener('change', function (e) {
      var i = e.target.getAttribute('data-done');
      if (i === null) return;
      my().done[i] = e.target.checked; save(); e.target.closest('.chk').classList.toggle('done', e.target.checked);
    });
  }

  gate(start);
})();
