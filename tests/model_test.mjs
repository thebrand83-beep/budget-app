import assert from 'node:assert/strict';
import * as M from '../js/model.js';
const rec = [{ id: 'r1', kind: 'expense', amount: 3200, day_of_month: 1, start_month: '2026-09-01', active: true, scope: 'business', title: 'שכירות' },
             { id: 'r2', kind: 'income', amount: 9000, day_of_month: 31, start_month: '2026-11-01', active: true, scope: 'personal', title: 'משכורת' },
             { id: 'r3', kind: 'expense', amount: 50, day_of_month: 28, start_month: '2026-11-01', active: false, scope: 'personal', title: 'כבוי' }];
const today = '2026-11-26';
let txs = [{ id: 'a', kind: 'expense', amount: 3200, date: '2026-10-01', recurring_id: 'r1', scope: 'business' }];
const due = M.dueRecurring(rec, txs, today);
assert.deepEqual(due.map(d => d.recurring_id + d.date), ['r12026-09-01', 'r12026-11-01']);
txs = txs.concat(due.map((d, i) => ({ ...d, id: 'g' + i })));
assert.equal(M.dueRecurring(rec, txs, today).length, 0, 'idempotent');
const plan = M.plannedFor(rec, txs, '2026-11', today);
assert.deepEqual(plan.map(p => p.date), ['2026-11-30'], 'r2 clamps day 31 to Nov 30');
txs.push({ id: 'i1', kind: 'income', amount: 1800.5, date: '2026-11-10', scope: 'business', category_id: 'c1' });
const s = M.monthSummary(txs, rec, '2026-11', 'all', today);
assert.equal(s.income, 1800.5); assert.equal(s.expense, 3200); assert.equal(s.net, -1399.5); assert.equal(s.projected, 7600.5); assert.equal(s.daysLeft, 5);
assert.equal(M.monthSummary(txs, rec, '2026-11', 'business', today).projected, -1399.5);
const t = M.turnover(txs, 2026, 122833, today);
assert.equal(t.ytd, 1800.5); assert.ok(t.projection > t.ytd);
assert.equal(M.addMonths('2026-12', 1), '2027-01');

// v2: one occurrence per rule per month (an occurrence whose date was edited is not re-added), and skipped months
{
  const r = [{ id: 'm1', active: true, kind: 'expense', amount: 100, day_of_month: 5, start_month: '2026-10-01', scope: 'personal', title: 'x' }];
  const moved = [{ id: 'a', recurring_id: 'm1', date: '2026-10-05', kind: 'expense', amount: 100, scope: 'personal' },
                 { id: 'b', recurring_id: 'm1', date: '2026-11-09', kind: 'expense', amount: 100, scope: 'personal' }]; // Nov occurrence moved from 5th to 9th
  assert.equal(M.dueRecurring(r, moved, '2026-11-26').length, 0, 'edited date inside the month is not duplicated');
  assert.equal(M.plannedFor(r, moved, '2026-11', '2026-11-02').length, 0, 'not planned again either');
  const skipped = [{ ...r[0], skip_months: ['2026-11'] }];
  assert.deepEqual(M.dueRecurring(skipped, [moved[0]], '2026-11-26').map(d => d.date), [], 'deleted-on-purpose month stays deleted');
  assert.deepEqual(M.dueRecurring(skipped, [moved[0]], '2026-12-26').map(d => d.date), ['2026-12-05'], 'following months continue');
  const ended = [{ ...r[0], end_month: '2026-10-01' }];
  assert.equal(M.dueRecurring(ended, [moved[0]], '2026-12-26').length, 0, 'stopped rule adds nothing after end_month');
}
// v7: a recorded row with a future date is EXPECTED money (not in hand / not spent yet); derived from the date, no stored flag
{
  const today = '2026-12-04';
  const rules = [{ id: 'rr', active: true, kind: 'expense', amount: 500, day_of_month: 20, start_month: '2026-11-01', scope: 'personal', title: 'ביטוח' },
                 { id: 'rs', active: true, kind: 'income', amount: 7000, day_of_month: 25, start_month: '2026-11-01', scope: 'personal', title: 'משכורת' }];
  const base = [{ id: 'p1', kind: 'income', amount: 4000, date: '2026-12-01', scope: 'business' },         // past: actual
                { id: 'p2', kind: 'expense', amount: 300, date: '2026-12-04', scope: 'personal' },         // today: actual
                { id: 'p3', kind: 'expense', amount: 100, date: '2026-11-30', scope: 'personal' }];        // other month
  const fut = [{ id: 'f1', kind: 'income', amount: 2500, date: '2026-12-15', scope: 'business' },          // future income -> expected
               { id: 'f2', kind: 'expense', amount: 900, date: '2026-12-05', scope: 'personal' },           // tomorrow -> expected
               { id: 'f3', kind: 'expense', amount: 500, date: '2026-12-22', scope: 'personal', recurring_id: 'rr' }]; // rr's Dec occurrence, already recorded (moved to the 22nd)
  // the old (v6) rule counted every recorded row as actual; reproduce it to prove the end-of-month balance does not move
  const v6 = (txs) => { const l = txs.filter(t => t.date.startsWith('2026-12')); const s = k => l.filter(t => t.kind === k).reduce((a, t) => a + t.amount, 0);
    const p = M.plannedFor(rules, txs, '2026-12', today); const ps = k => p.filter(t => t.kind === k).reduce((a, t) => a + t.amount, 0);
    return Math.round((s('income') - s('expense') + ps('income') - ps('expense')) * 100) / 100; };
  const txs = base.concat(fut);
  const sm = M.monthSummary(txs, rules, '2026-12', 'all', today);
  assert.equal(sm.income, 4000, 'future income excluded from הכנסות');
  assert.equal(sm.expense, 300, 'future expense excluded from הוצאות; today stays actual');
  assert.equal(sm.upcomingIncome, 2500); assert.equal(sm.upcomingExpense, 1400);
  assert.deepEqual(sm.planned.map(p => p.recurring_id), ['rs'], 'no double count: rr is recorded (f3) so no virtual rr occurrence');
  assert.equal(sm.plannedIncome, 2500 + 7000, 'expected income = future income + recurring plan');
  assert.equal(sm.plannedExpense, 1400, 'expected expense = future expenses (rr counted once)');
  assert.equal(sm.projected, v6(txs), 'end-of-month projected balance unchanged vs v6');
  assert.equal(sm.projected, 4000 - 300 + 9500 - 1400);
  assert.equal(sm.left, sm.projected, 'left unchanged (no savings)');
  const sav = { net: 200, plannedAmount: 100 };
  assert.equal(M.monthSummary(txs, rules, '2026-12', 'all', today, sav).left, M.round2(v6(txs) - 300), 'left with savings unchanged');
  assert.deepEqual(sm.upcoming.map(t => t.id).sort(), ['f1', 'f2', 'f3']); assert.equal(sm.list.length, 5, 'list still has every recorded row');
  assert.ok(M.isUpcoming(fut[1], today) && !M.isUpcoming(base[1], today) && !M.isUpcoming(base[0], today), 'date == today is actual');
  assert.ok(!M.isUpcoming({ planned: true, date: '2026-12-25' }, today), 'virtual plans are not "upcoming" rows');
  // the day arrives -> actual, automatically; totals keep adding up
  const later = M.monthSummary(txs, rules, '2026-12', 'all', '2026-12-15');
  assert.equal(later.income, 6500); assert.equal(later.expense, 1200); assert.equal(later.projected, sm.projected, 'same projection as days pass');
  assert.equal(M.monthSummary(txs, rules, '2026-12', 'all', '2026-12-31').upcoming.length, 0);
  // scope
  const biz = M.monthSummary(txs, rules, '2026-12', 'business', today);
  assert.equal(biz.income, 4000); assert.equal(biz.plannedIncome, 2500);
  // future month: everything recorded there is expected
  const jan = M.monthSummary(txs.concat([{ id: 'j', kind: 'income', amount: 50, date: '2027-01-03', scope: 'personal' }]), [], '2027-01', 'all', today);
  assert.equal(jan.income, 0); assert.equal(jan.plannedIncome, 50); assert.equal(jan.projected, 50);
  // trend / budgets / turnover
  const tr = M.trend(txs, '2026-12', 2, 'all', today);
  assert.deepEqual([tr[1].income, tr[1].expense, tr[1].expIncome, tr[1].expExpense], [4000, 300, 2500, 1400]);
  assert.deepEqual([tr[0].expense, tr[0].expIncome], [100, 0]);
  const bc = [{ id: 'c', kind: 'expense', monthly_budget: 1000 }];
  const bd = M.budgets([{ id: 'x', kind: 'expense', amount: 400, date: '2026-12-02', category_id: 'c', scope: 'personal' }, { id: 'y', kind: 'expense', amount: 700, date: '2026-12-10', category_id: 'c', scope: 'personal' }], bc, '2026-12', 'all', today)[0];
  assert.deepEqual([bd.spent, bd.upcoming, bd.state], [400, 700, 'ok'], 'budget spent = actual; future shown as upcoming');
  const to = M.turnover(txs, 2026, 122833, today);
  assert.equal(to.ytd, 4000, 'future business income is not turnover yet'); assert.equal(to.upcoming, 2500);
  assert.equal(M.turnover(txs, 2026, 122833, '2026-12-31').ytd, 6500, 'counts once the date arrives');
  assert.equal(M.actualOnly(txs, today).length + M.upcomingOnly(txs, today).length, txs.length);
  console.log('v7 expected-future model tests: PASS');
}
console.log('model tests: PASS');
