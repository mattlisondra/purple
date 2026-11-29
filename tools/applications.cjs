#!/usr/bin/env node
// Reads every applications/<name>/application.cjs (private, on this computer only),
// checks character limits and budget totals, and writes a plain-text copy-paste.txt beside each.
//
//   node tools/applications.cjs
//
// tools/seal.cjs calls load() to encrypt the applications for purple-applications.html.
'use strict';
const fs = require('fs'), path = require('path');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'applications');
const NOTE_LIMIT = 500;

function files() {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => path.join(DIR, d.name, 'application.cjs'))
    .filter(f => fs.existsSync(f))
    .sort();
}

function load() {
  const list = files().map(f => { delete require.cache[require.resolve(f)]; return require(f); });
  return list.length ? { v: 1, applications: list } : null;
}

// The same rules as fill() in assets/applications.js.
function fill(text, values, blanks) {
  const has = k => String(values[k] || '').trim() !== '';
  return String(text)
    .replace(/\[\[([?!])(\w+)\|([\s\S]*?)\]\]/g, (m, op, k, seg) => ((op === '?') === has(k) ? seg : ''))
    .replace(/\{\{(\w+)\}\}/g, (m, k) => has(k) ? String(values[k]).trim() : '[' + ((blanks.find(b => b.key === k) || {}).label || k).toUpperCase() + ']')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const count = s => s.length + (s.match(/\n/g) || []).length;   // a line break may count as two in the portal
const money = n => '$' + n.toLocaleString('en-CA');
const sum = groups => groups.reduce((t, g) => t + g.lines.reduce((s, l) => s + l.amount, 0), 0);

function check(a) {
  const problems = [], notes = [];
  const sample = {};   // every blank filled with a long-ish sentence, to leave room
  a.blanks.forEach(b => { sample[b.key] = 'x'.repeat(b.long ? 300 : 120); });
  for (const s of a.sections) for (const f of s.fields) {
    if (!f.limit) continue;
    const empty = count(fill(f.value, {}, a.blanks)), full = count(fill(f.value, sample, a.blanks));
    notes.push(`  ${f.id}: ${empty} characters with blanks empty, ${full} with long blanks filled (limit ${f.limit})`);
    if (full > f.limit) problems.push(`${a.id}: "${f.id}" could reach ${full} characters (limit ${f.limit})`);
  }
  const rev = sum(a.budget.revenue), exp = sum(a.budget.expenses);
  notes.push(`  budget: revenue ${money(rev)}, expenses ${money(exp)}`);
  if (rev !== a.total) problems.push(`${a.id}: revenues add to ${money(rev)}, not ${money(a.total)}`);
  if (exp !== a.total) problems.push(`${a.id}: expenses add to ${money(exp)}, not ${money(a.total)}`);
  for (const d of a.schedule || []) if (a.start && (d.iso < a.start || d.iso > a.end)) problems.push(`${a.id}: schedule day ${d.id} (${d.iso}) is outside the project dates`);
  const cc = a.budget.revenue[0].lines[0];
  if (cc.amount !== a.request) problems.push(`${a.id}: the request line is ${money(cc.amount)} but request is ${money(a.request)}`);
  for (const g of a.budget.revenue.concat(a.budget.expenses)) for (const l of g.lines) {
    const n = count(fill(l.note, sample, a.blanks));
    if (n > NOTE_LIMIT) problems.push(`${a.id}: the note on "${l.item.slice(0, 40)}" could reach ${n} characters (limit ${NOTE_LIMIT})`);
  }
  for (const f of a.support.files) if (!/^[A-Za-z0-9]{1,40}\.[a-z0-9]{2,4}$/.test(f.file) || f.file.length >= 45) problems.push(`${a.id}: file name ${f.file} breaks the portal's naming rules`);
  return { problems, notes };
}

function asText(a) {
  const out = [], head = t => out.push('', '='.repeat(72), t.toUpperCase(), '='.repeat(72));
  const q = t => out.push('', '--- ' + t);
  out.push(`${a.funder} - ${a.program}`, `Application ${a.applicationNo} | updated ${a.updated} | request ${money(a.request)} of ${money(a.total)}`,
    'Words in [CAPITALS] are blanks to fill in before pasting.');
  for (const s of a.sections) {
    head(s.title);
    if (s.intro) out.push(s.intro);
    if (s.id === 'budget') {
      const side = (title, groups, label) => {
        out.push('', title);
        for (const g of groups) {
          out.push('', `[${g.group}]`);
          for (const l of g.lines) out.push(`${l.item}: ${l.amount}`, `   Notes: ${fill(l.note, {}, a.blanks)}`);
          out.push(`${g.totalLabel}: ${g.lines.reduce((t, l) => t + l.amount, 0)}`);
        }
        out.push('', `${label}: ${sum(groups)}`);
      };
      side('REVENUES', a.budget.revenue, a.budget.revenueTotalLabel);
      side('EXPENSES', a.budget.expenses, a.budget.expenseTotalLabel);
      out.push('', 'TOTAL BUDGET', `Requested amount: ${a.request}`, `Total revenue: ${sum(a.budget.revenue)}`, `Total expenses: ${sum(a.budget.expenses)}`, `Net surplus / deficit: ${sum(a.budget.revenue) - sum(a.budget.expenses)}`);
      continue;
    }
    for (const f of s.fields) {
      const v = fill(f.value, {}, a.blanks);
      q(f.q + (f.limit ? ` (${count(v)} of ${f.limit} characters)` : ''));
      out.push(v);
      if (f.note) out.push(`(Note: ${f.note})`);
    }
  }
  if (a.plan) {
    head('Plan');
    out.push(a.plan.note);
    for (const p of a.plan.phases) out.push('', `${p.when}${p.spend ? '  [' + p.spend + ']' : ''}`, '   ' + p.what);
    out.push('', 'Care and safety:');
    for (const c of a.plan.care) out.push('- ' + c);
    out.push('', 'Funding:');
    for (const f of a.plan.funding) out.push(`- ${f[0]}: ${money(f[1])} (${f[2]})`);
    head('Day by day');
    for (const d of a.schedule) out.push(`${d.date}  ${d.id}  ${d.travel ? 'travel' : d.hours}${d.pages ? '  ' + d.pages + ' pages' : ''}`, `   ${d.title} (${d.where})` + (d.child ? `
   Child: ${d.child}` : ''));
  }
  head('Support material');
  out.push(a.support.intro);
  for (const f of a.support.files) out.push('', `${f.file} - ${f.title} [${f.status}]`, `On this computer: ${f.where}`, `Description to paste: ${f.description}`);
  head('Emails to send collaborators');
  for (const e of a.support.emails) out.push('', e.text);
  head('Before you submit');
  for (const c of a.checklist) out.push('- ' + c.t.replace(/\*\*/g, ''));
  return out.join('\n') + '\n';
}

module.exports = { load, files, DIR };

if (require.main === module) {
  const all = load();
  if (!all) { console.error('No applications/<name>/application.cjs on this computer.'); process.exit(1); }
  let bad = 0;
  for (const [i, a] of all.applications.entries()) {
    const { problems, notes } = check(a);
    console.log(a.id); notes.forEach(n => console.log(n));
    problems.forEach(p => console.error('PROBLEM ' + p)); bad += problems.length;
    const txt = path.join(path.dirname(files()[i]), 'copy-paste.txt');
    fs.writeFileSync(txt, asText(a));
    console.log('  wrote ' + path.relative(ROOT, txt));
  }
  if (bad) process.exit(1);
  console.log('OK');
}
