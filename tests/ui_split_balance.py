# v8 split overview hero: real-time balance + projected end of month.
# Local preview mode only (?preview: IndexedDB, no account, no network).
# env: BASE, PLATFORM, SHOTS
import asyncio, os, sys, datetime, re, calendar
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(__file__)); from platforms import launch, guard
BASE = os.environ.get('BASE', 'http://127.0.0.1:8848/').split('?')[0] + '?preview'
PLATFORM = os.environ.get('PLATFORM', 'chrome'); SHOTS = os.environ.get('SHOTS')
fails = []; log = []
def check(cond, name, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{str(extra)[:400]}]' if not cond else ''))
    if not cond: fails.append(name)
D = datetime.date.today(); TODAY = D.isoformat(); MONTH = TODAY[:7]
last = calendar.monthrange(D.year, D.month)[1]
assert D.day < last, 'needs at least one day left in the month for a planned recurring'
FUT = D.replace(day=min(last, D.day + 1)).isoformat()
PLAN_DAY = last if D.day < last else last
PAST_KEY = f"{D.year}-{D.month-1:02d}" if D.month > 1 else f"{D.year-1}-12"
PAST_DAY = f"{PAST_KEY}-15"
# next month
ny, nm = (D.year + 1, 1) if D.month == 12 else (D.year, D.month + 1)
FUT_KEY = f"{ny}-{nm:02d}"
num = lambda s: float(re.sub(r'[^\d.\-]', '', (s or '').replace('−', '-').replace('–', '-')) or 0)

SEED = """async ({ txs, recs, wipe }) => {
  const S = window.__budget;
  if (wipe) {
    for (const t of [...S.txs]) await S.store.deleteTransaction(t);
    for (const r of [...S.recurring]) await S.store.deleteRecurring(r.id);
  }
  for (const t of (txs || [])) await S.store.saveTransaction({ id: crypto.randomUUID(), scope: t.scope || 'personal', title: t.title || 't', kind: t.kind, amount: t.amount, date: t.date });
  for (const r of (recs || [])) await S.store.saveRecurring({ id: crypto.randomUUID(), scope: r.scope || 'personal', title: r.title || 'קבועה', kind: r.kind, amount: r.amount, day_of_month: r.day_of_month, start_month: r.start_month, active: true });
}"""

async def main():
    async with async_playwright() as p:
        b, kw, MOBILE = await launch(p, PLATFORM)
        ctx = await guard(await b.new_context(**kw))
        pg = await ctx.new_page()
        pg.on('pageerror', lambda e: log.append('pageerror: ' + str(e)))
        pg.on('dialog', lambda d: (log.append('NATIVE DIALOG: ' + d.message), asyncio.ensure_future(d.dismiss())))
        tap = (lambda sel: pg.locator(sel).first.tap()) if MOBILE else (lambda sel: pg.locator(sel).first.click())
        async def shot(n, full=False):
            if SHOTS:
                await pg.wait_for_timeout(300)
                await pg.screenshot(path=f'{SHOTS}/{PLATFORM}-{n}.png', full_page=full)
        async def reload():
            await pg.reload(); await pg.wait_for_selector('.hero', timeout=30000); await pg.wait_for_timeout(800)
        async def goto_month(key):
            for _ in range(24):
                cur = await pg.evaluate("window.__budget.month")
                if cur == key: break
                await tap('[data-m="-1"]' if cur > key else '[data-m="1"]')
                await pg.wait_for_timeout(250)
            await pg.wait_for_timeout(300)
        async def hero():
            return await pg.evaluate("""() => {
              const g = s => document.querySelector(s)?.textContent || '';
              const el = s => document.querySelector(s);
              const box = e => { if (!e) return null; const r = e.getBoundingClientRect(); const p = e.closest('.hero').getBoundingClientRect();
                return { t: (e.textContent||'').trim(), w: Math.round(r.width), h: Math.round(r.height),
                  clipped: r.right > p.right + 1.5 || r.bottom > p.bottom + 1.5 || r.left < p.left - 1.5, overflowY: e.scrollHeight > e.clientHeight + 1 }; };
              const hero = el('.hero');
              return {
                now: g('.hero [data-balance="now"] .big') || g('.hero [data-balance="now"]'),
                end: g('.hero [data-balance="end"] .big') || g('.hero [data-balance="end"]'),
                nowLbl: g('.hero [data-balance="now"] .lbl'),
                endLbl: g('.hero [data-balance="end"] .lbl') || g('.hero > .lbl'),
                sub: g('.hero .sub'), inc: g('.hero .stat.in b'), exp: g('.hero .stat.out b'), plan: g('.hero .stat.plan b'),
                daily: g('.hero .daily'), text: hero?.innerText || '',
                split: !!el('.hero-split'),
                overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
                nowBox: box(el('.hero [data-balance="now"] .big') || el('.hero [data-balance="now"]')),
                endBox: box(el('.hero [data-balance="end"] .big') || el('.hero [data-balance="end"]')),
              };
            }""")

        await pg.goto(BASE); await pg.wait_for_selector('.hero', timeout=30000); await pg.wait_for_timeout(800)
        check(await pg.evaluate("document.querySelector('meta[name=app-version]')?.content") == '8', 'serves app version 8')
        check(await pg.evaluate("window.__budget.store.mode") != 'cloud', 'local preview mode, no account', await pg.evaluate("window.__budget.store.mode"))
        check('גרסה 8' in await pg.inner_text('.foot'), 'footer shows version 8')

        # ---- current month: real-time vs projected, singular planned recurring
        await pg.evaluate(SEED, {
            'wipe': True,
            'txs': [
                {'kind': 'income', 'amount': 8477, 'date': f'{MONTH}-01' if D.day > 1 else TODAY, 'title': 'הכנסה בפועל'},
                {'kind': 'expense', 'amount': 4289, 'date': TODAY, 'title': 'הוצאה בפועל'},
            ],
            'recs': [
                {'kind': 'expense', 'amount': 500, 'day_of_month': PLAN_DAY, 'start_month': f'{MONTH}-01', 'title': 'ביטוח חודשי'},
            ],
        })
        await reload()
        h = await hero(); print('  current', h)
        check(num(h['inc']) == 8477 and num(h['exp']) == 4289, 'stats: הכנסות / הוצאות are actual only', h)
        check(num(h['now']) == 8477 - 4289, 'יש לך עכשיו = 8,477 − 4,289 = 4,188', h)
        check(num(h['end']) == 8477 - 4289 - 500, 'צפוי בסוף החודש includes the planned recurring', h)
        check('יש לך עכשיו' in h['nowLbl'] and 'צפוי בסוף החודש' in h['endLbl'], 'current month: both labels', h)
        check('תנועה קבועה אחת' in h['sub'] and 'תנועות קבועות' not in h['sub'], 'Hebrew singular: תנועה קבועה אחת', h['sub'])
        check(h['split'] and not h['overflow'], 'split layout, no page overflow', h)
        check(h['nowBox'] and not h['nowBox']['clipped'] and h['endBox'] and not h['endBox']['clipped'], 'amounts are not clipped', h)
        if h['daily']:
            check('אפשר להוציא' in h['daily'] or 'ייגמר במינוס' in h['daily'], 'daily-spend line still present', h['daily'])
        await shot('01-overview')
        if MOBILE: await shot('01b-overview-full', full=True)

        # 6 future-dated rows + the one planned recurring
        fut = [{'kind': 'expense', 'amount': 100 + i, 'date': FUT, 'title': f'צפוי {i+1}'} for i in range(6)]
        await pg.evaluate(SEED, {'wipe': False, 'txs': fut, 'recs': []})
        await reload()
        h = await hero(); print('  with 6 upcoming', h['sub'], h['now'], h['end'])
        check('תנועה קבועה אחת' in h['sub'] and '6 תנועות עם תאריך עתידי' in h['sub'], 'pluralization: one recurring + 6 future rows', h['sub'])
        extra = sum(100 + i for i in range(6))
        check(num(h['now']) == 4188, 'real-time balance unchanged after future-dated rows', h)
        check(num(h['end']) == 4188 - 500 - extra, 'projected includes the 6 future expenses', h)
        await shot('02-overview-six-future')

        # ---- large numbers and a negative projected balance
        await pg.evaluate(SEED, {
            'wipe': True,
            'txs': [
                {'kind': 'income', 'amount': 12345.67, 'date': f'{MONTH}-01' if D.day > 1 else TODAY, 'title': 'הכנסה גדולה'},
                {'kind': 'expense', 'amount': 20000, 'date': TODAY, 'title': 'הוצאה גדולה'},
                {'kind': 'expense', 'amount': 12345.67, 'date': FUT, 'title': 'הוצאה עתידית גדולה'},
            ],
            'recs': [],
        })
        await reload()
        h = await hero(); print('  large/neg', h)
        check(abs(num(h['now']) - (12345.67 - 20000)) < 0.011, 'real-time with decimals / negative', h)
        check(abs(num(h['end']) - (12345.67 - 20000 - 12345.67)) < 0.011, 'projected further negative with large future expense', h)
        check('neg' in await pg.evaluate("document.querySelector('.hero [data-balance=\"now\"] .big')?.className || ''"), 'negative now amount is marked red')
        check(not h['overflow'] and h['nowBox'] and not h['nowBox']['clipped'] and h['endBox'] and not h['endBox']['clipped'], 'large / negative amounts do not clip or overflow', h)
        await shot('03-large-negative')

        # ---- past month: single amount when now == end
        await pg.evaluate(SEED, {
            'wipe': True,
            'txs': [
                {'kind': 'income', 'amount': 3000, 'date': PAST_DAY, 'title': 'הכנסה קודמת'},
                {'kind': 'expense', 'amount': 1000, 'date': PAST_DAY, 'title': 'הוצאה קודמת'},
            ],
            'recs': [],
        })
        await reload()
        await goto_month(PAST_KEY)
        h = await hero(); print('  past', await pg.evaluate("window.__budget.month"), h)
        check(await pg.evaluate("window.__budget.month") == PAST_KEY, 'month picker is on the past month')
        check(not h['split'] and not h['now'], 'past month: single amount (no split) when now == end', h)
        check(num(h['end']) == 2000, 'past month total = 3,000 − 1,000', h)
        check('מאזן החודש' in h['text'] and 'יש לך עכשיו' not in h['text'], 'past month labeled מאזן החודש', h['text'])
        check(not h['overflow'] and h['endBox'] and not h['endBox']['clipped'], 'past month amount not clipped', h)
        await shot('04-past-month')

        # ---- future month: now is 0, projected shows what's ahead
        await pg.evaluate(SEED, {
            'wipe': False,
            'txs': [{'kind': 'income', 'amount': 2500, 'date': f'{FUT_KEY}-10', 'title': 'הכנסה בחודש הבא'}],
            'recs': [{'kind': 'expense', 'amount': 400, 'day_of_month': 20, 'start_month': f'{FUT_KEY}-01', 'title': 'קבועה בחודש הבא'}],
        })
        await reload()
        await goto_month(FUT_KEY)
        h = await hero(); print('  future', await pg.evaluate("window.__budget.month"), h)
        check(await pg.evaluate("window.__budget.month") == FUT_KEY, 'month picker is on the future month')
        check(h['split'] and num(h['now']) == 0, 'future month: יש לך עכשיו is 0', h)
        check(num(h['end']) == 2500 - 400, 'future month projected = future income − planned recurring', h)
        check('יש לך עכשיו' in h['text'] and 'צפוי בסוף החודש' in h['text'], 'future month keeps both labels', h['text'])
        check(not h['overflow'] and h['nowBox'] and not h['nowBox']['clipped'] and h['endBox'] and not h['endBox']['clipped'], 'future month amounts not clipped', h)
        await shot('05-future-month')

        check(not [l for l in log if 'pageerror' in l or 'NATIVE' in l], 'no page errors / native dialogs', log)
        await b.close()
    print(f'{PLATFORM}: ' + ('ALL PASS' if not fails else f'{len(fails)} FAIL: ' + '; '.join(fails)))
    sys.exit(1 if fails else 0)
asyncio.run(main())
