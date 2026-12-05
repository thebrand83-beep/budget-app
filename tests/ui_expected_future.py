# v7 expected (future-dated) income / expenses, UI test in the app's local preview mode (?preview: IndexedDB, no account, no network).
# A recorded row whose date is after today is EXPECTED: not in הכנסות / הוצאות, included in "צפוי עוד", badge "צפוי",
# still a real editable row; the end-of-month balance is the same as before; no double count with recurring; survives reload;
# once its date is today it counts as actual. PDF report: actual totals + expected shown separately.
# env: BASE, PLATFORM, SHOTS
import asyncio, os, sys, datetime, re, calendar
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(__file__)); from platforms import launch, guard
BASE = os.environ.get('BASE', 'http://127.0.0.1:8847/').split('?')[0] + '?preview'
PLATFORM = os.environ.get('PLATFORM', 'chrome'); SHOTS = os.environ.get('SHOTS')
fails, log = [], []
def check(cond, name, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{str(extra)[:300]}]' if not cond else ''))
    if not cond: fails.append(name)
D = datetime.date.today(); TODAY = D.isoformat()
last = calendar.monthrange(D.year, D.month)[1]
assert D.day < last - 1, 'needs at least two days left in the month'
FUT_INC = D.replace(day=min(last, D.day + 11)).isoformat()   # future income
FUT_EXP = D.replace(day=min(last, D.day + 14)).isoformat()   # future expense (also made recurring)
FUT_EXP2 = (D + datetime.timedelta(days=1)).isoformat()      # tomorrow
PAST = D.replace(day=1).isoformat() if D.day > 1 else TODAY
num = lambda s: float(re.sub(r'[^\d.\-]', '', s.replace('−', '-')) or 0)

SUMMARY = """async () => { const M = await import('./js/model.js'); const S = window.__budget; const t = M.todayStr();
  const sm = M.monthSummary(S.txs, S.recurring, S.month, S.scope, t);
  // v6 rule (every recorded row counted as actual) to prove the end-of-month number does not move
  const l = S.txs.filter(x => M.monthKey(x.date) === S.month), sum = (a, k) => a.filter(x => x.kind === k).reduce((s, x) => s + +x.amount, 0);
  const p = M.plannedFor(S.recurring, S.txs, S.month, t);
  return { sm: { income: sm.income, expense: sm.expense, plannedIncome: sm.plannedIncome, plannedExpense: sm.plannedExpense, projected: sm.projected, left: sm.left, nPlanned: sm.planned.length, nUp: sm.upcoming.length },
           v6: M.round2(sum(l, 'income') - sum(l, 'expense') + sum(p, 'income') - sum(p, 'expense')), nTx: S.txs.length, nRec: S.recurring.length }; }"""

async def main():
    async with async_playwright() as p:
        b, kw, MOBILE = await launch(p, PLATFORM)
        ctx = await guard(await b.new_context(**kw))
        pg = await ctx.new_page()
        pg.on('pageerror', lambda e: log.append('pageerror: ' + str(e)))
        pg.on('dialog', lambda d: (log.append('NATIVE DIALOG: ' + d.message), asyncio.ensure_future(d.dismiss())))
        tap = (lambda sel: pg.locator(sel).first.tap()) if MOBILE else (lambda sel: pg.locator(sel).first.click())
        async def goto_view(v): await tap(f'{"#bnav" if MOBILE else "#tabs"} [data-view="{v}"]'); await pg.wait_for_timeout(600)
        async def shot(n, full=False):
            if SHOTS: await pg.wait_for_timeout(400); await pg.screenshot(path=f'{SHOTS}/{PLATFORM}-{n}.png', full_page=full)
        async def stats():
            return await pg.evaluate("""() => { const g = s => document.querySelector(s)?.textContent || '';
              return { inc: g('.hero .stat.in b'), exp: g('.hero .stat.out b'), plan: g('.hero .stat.plan b'), big: g('.hero [data-balance="end"] .big') || g('.hero [data-balance="end"]'), now: g('.hero [data-balance="now"] .big') || g('.hero [data-balance="now"]'), sub: g('.hero .sub'), hero: (document.querySelector('.hero') && document.querySelector('.hero').innerText) || '' }; }""")
        async def rows(sel='#app'):
            return await pg.evaluate(f"""() => [...document.querySelectorAll('{sel} .tx[data-tx]')].map(b => ({{ t: b.querySelector('.t1').textContent, badge: !!b.querySelector('.badge.warn'), up: b.classList.contains('upcoming'), planned: b.classList.contains('planned') }}))""")
        async def add_tx(kind, amount, title, date, recurring=False):
            await tap('#fab'); await pg.wait_for_selector('#fAmt'); await tap(f'.kind-seg button[data-k="{kind}"]')
            await pg.fill('#fAmt', str(amount)); await pg.fill('#fTitle', title); await pg.fill('#fDate', date)
            await pg.evaluate("d => { const e = document.querySelector('#fDate'); e.value = d; e.dispatchEvent(new Event('change')); }", date)
            if recurring: await pg.evaluate("() => { const c = document.querySelector('#fRec'); c.checked = true; c.dispatchEvent(new Event('change')); }")
            await tap('#fSave'); await pg.wait_for_selector('#fSave', state='detached', timeout=30000); await pg.wait_for_timeout(500)
        async def reload(): await pg.reload(); await pg.wait_for_selector('.hero', timeout=30000); await pg.wait_for_timeout(1200)

        await pg.goto(BASE); await pg.wait_for_selector('.hero', timeout=30000); await pg.wait_for_timeout(1200)
        check(await pg.evaluate("document.querySelector('meta[name=app-version]')?.content") == '8', 'serves app version 8 (preview)')
        check(await pg.evaluate("window.__budget.store.mode") != 'cloud', 'local preview mode, no account', await pg.evaluate("window.__budget.store.mode"))
        await add_tx('income', 3000, 'צילומי מוצר – תשלום שהתקבל', PAST)
        await add_tx('expense', 450, 'דלק ונסיעות היום', TODAY)
        await add_tx('income', 5200, 'צילומי חתונה – משפחת לוי', FUT_INC)
        await add_tx('expense', 1800, 'שכירות סטודיו', FUT_EXP, recurring=True)
        await add_tx('expense', 350, 'הדפסת אלבום', FUT_EXP2)
        if MOBILE: await goto_view('overview')
        s = await stats(); d = await pg.evaluate(SUMMARY)
        print('  stats', s, d)
        check(num(s['inc']) == 3000, 'הכנסות shows only money already in (future income excluded)', s)
        check(num(s['exp']) == 450, 'הוצאות shows only money already spent (today counts, future excluded)', s)
        check(num(s['plan']) == 5200 - 1800 - 350, 'צפוי עוד includes the future income and future expenses', s)
        check(d['sm']['projected'] == d['v6'] == 3000 - 450 + 5200 - 1800 - 350, 'end-of-month balance unchanged vs the v6 rule', d)
        check(num(s['now']) == 3000 - 450, 'יש לך עכשיו = actual income − expenses', s)
        check(num(s['big']) == d['sm']['left'] == d['v6'], 'צפוי בסוף החודש = same end-of-month balance', s)
        check('יש לך עכשיו' in s['hero'] and 'צפוי בסוף החודש' in s['hero'], 'hero shows both real-time and projected labels', s['hero'])
        check(d['sm']['nPlanned'] == 0 and d['nRec'] == 1, 'no double count: recorded recurring occurrence is not planned again', d)
        check('3 תנועות עם תאריך עתידי' in s['sub'], 'hero line explains the future-dated rows', s['sub'])
        r = await rows('#app')
        fut_titles = {'צילומי חתונה – משפחת לוי', 'שכירות סטודיו', 'הדפסת אלבום'}
        check(all(x['badge'] and x['up'] for x in r if x['t'] in fut_titles) and sum(x['t'] in fut_titles for x in r) == 3, 'recent list: future rows have the צפוי badge', r)
        check(not any(x['badge'] for x in r if x['t'] not in fut_titles), 'recent list: today / past rows have no צפוי badge', r)
        check(not any(x['planned'] for x in r), 'future rows are real rows, not virtual plans', r)
        note = await pg.evaluate("document.querySelector('.exp-note')?.textContent || ''")
        check('2,150' in note and 'צפוי' in note, 'category chart: future expenses shown as צפוי under the chart, not dropped', note)
        check(await pg.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), 'overview: no horizontal overflow')
        await pg.wait_for_timeout(3500)  # let the "added" toast go away before the screenshots
        await shot('01-overview')
        if MOBILE: await shot('01b-overview-full', full=True)
        if SHOTS:
            await pg.add_style_tag(content='#fab,#bnav{visibility:hidden !important}')
            for n, sel in [('01c-category-chart', '.card:has(.exp-note)'), ('01d-trend', '.card:has(.trend)'), ('01e-recent', '.card:has([data-view="tx"].btn)')]:
                loc = pg.locator(sel).first
                if await loc.count(): await loc.scroll_into_view_if_needed(); await pg.wait_for_timeout(300); await loc.screenshot(path=f'{SHOTS}/{PLATFORM}-{n}.png')
            await pg.evaluate("scrollTo(0, 0); document.querySelectorAll('style').forEach(x => x.textContent.includes('#fab,#bnav') && x.remove())")

        await goto_view('tx')
        r = await rows('#app')
        check(all(x['badge'] for x in r if x['t'] in fut_titles) and not any(x['badge'] for x in r if x['t'] not in fut_titles), 'transaction list: צפוי badge only on future rows', r)
        strip = re.sub(r'[\u200e\u200f\xa0]', '', await pg.evaluate("document.querySelector('.sum-strip').textContent"))
        print('  strip', strip)
        check(re.search(r'הכנסות\s*3,000₪', strip) is not None, 'sum strip הכנסות = actual only', strip)
        check(re.search(r'הוצאות\s*450₪', strip) is not None, 'sum strip הוצאות = actual only', strip)
        check(re.search(r'צפוי\s*\+3,050₪', strip) is not None, 'sum strip shows צפוי = expected', strip)
        check(await pg.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), 'tx list: no horizontal overflow')
        await shot('02-transactions')
        # future row is editable (real row)
        await pg.locator('.tx.upcoming[data-tx]').first.click()
        await pg.wait_for_selector('#fAmt'); h = await pg.evaluate("document.querySelector('.sheet h2').textContent")
        check('עריכת תנועה' in h, 'tapping a future row opens edit (real editable row)', h)
        await tap('.sheet [data-close]'); await pg.wait_for_timeout(500)

        await reload()
        if MOBILE: await goto_view('overview')
        s2 = await stats(); d2 = await pg.evaluate(SUMMARY)
        check(s2['inc'] == s['inc'] and s2['exp'] == s['exp'] and s2['plan'] == s['plan'] and s2['big'] == s['big'] and s2['now'] == s['now'], 'reload keeps the classification', [s, s2])
        check(d2['nTx'] == 5 and d2['sm']['nUp'] == 3, 'reload: same rows, same expected count', d2)

        # PDF report pipeline: actual totals + expected separately (built into a visible host for a screenshot)
        rep = await pg.evaluate("""async () => { const R = await import('./js/report.js'); const M = await import('./js/model.js'); const S = window.__budget;
          const list = M.filterTx(S.txs, { from: S.month + '-01', to: S.month + '-31', scope: 'all' }, S.cats);
          const info = R.describe({ periodKey: 'month', month: S.month, scope: 'all', list });
          const host = document.createElement('div'); host.id = 'efReport'; host.style.cssText = 'position:absolute;top:0;left:0;z-index:99999;background:#888';
          if (!document.querySelector('link[href*="report.css"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/report.css'; document.head.appendChild(l); await new Promise(r => { l.onload = r; setTimeout(r, 1500); }); }
          document.body.appendChild(host);
          const pages = await R.buildReport({ host, list, cats: S.cats, fmt: String, info, turnovers: [M.turnover(S.txs, +S.month.slice(0, 4), 122833)], receipts: new Map(), includeReceipts: false, today: M.todayStr() });
          const p0 = pages[0]; const k = [...p0.querySelectorAll('.kpi b')].map(b => b.textContent);
          return { kpis: k, exp: p0.querySelector('.rp-exp')?.textContent || '', badges: host.querySelectorAll('.rp-txs .bd.exp').length, pages: pages.length, text: host.textContent.includes('צפוי') }; }""")
        print('  report', rep)
        check(num(rep['kpis'][0]) == 3000 and num(rep['kpis'][1]) == 450, 'PDF report: הכנסות / הוצאות are actual only', rep['kpis'])
        check('5,200' in rep['exp'] and '2,150' in rep['exp'], 'PDF report: expected income / expenses shown as צפוי, not dropped', rep['exp'])
        check(rep['badges'] == 3, 'PDF report: future rows carry the צפוי badge', rep)
        if SHOTS and not MOBILE:   # A4 page is 794px wide: screenshot it on the desktop runs
            el = pg.locator('#efReport .rp-page').first
            await el.screenshot(path=f'{SHOTS}/{PLATFORM}-04-report-page1.png')
        await pg.evaluate("document.querySelector('#efReport').remove()")

        # the date arrives: move the future income to today -> it becomes actual automatically (no flag)
        tid = await pg.evaluate("window.__budget.txs.find(t => t.title === 'צילומי חתונה – משפחת לוי').id")
        if MOBILE: await goto_view('tx')
        else: await goto_view('tx')
        await pg.locator(f'[data-tx="{tid}"]').first.click(); await pg.wait_for_selector('#fDate')
        await pg.evaluate("d => { const e = document.querySelector('#fDate'); e.value = d; e.dispatchEvent(new Event('change')); }", TODAY)
        await tap('#fSave'); await pg.wait_for_selector('#fSave', state='detached', timeout=30000); await pg.wait_for_timeout(500)
        await goto_view('overview')
        s3 = await stats(); d3 = await pg.evaluate(SUMMARY)
        check(num(s3['inc']) == 8200 and num(s3['plan']) == -2150, 'date == today: income moves to הכנסות, out of צפוי עוד', s3)
        check(d3['sm']['projected'] == d['sm']['projected'], 'end-of-month balance still the same', d3)
        await shot('03-after-date-arrives')
        check(not [l for l in log if 'pageerror' in l or 'NATIVE' in l], 'no page errors / native dialogs', log)
        await b.close()
    print(f'{PLATFORM}: ' + ('ALL PASS' if not fails else f'{len(fails)} FAIL: ' + '; '.join(fails)))
    sys.exit(1 if fails else 0)
asyncio.run(main())
