# v6 custom categories, UI test against the REAL cloud backend with a throw-away test user (budget-e2e-ui-*), one platform per run.
# "+ קטגוריה חדשה" chip in the transaction form and the recurring form: inline input (never a native prompt), empty name is not saved,
# new category is selected and persisted (cloud row + still there after reopen / reload), income vs expense are separate,
# duplicate name -> existing one is selected (no second row), archived one is restored, the settings sheet uses the same inline input,
# kind switch closes the input, offline creation syncs in the right order (category row before the transaction that uses it).
# env: BUDGET_TEST_EMAIL, BUDGET_TEST_PASSWORD, BASE, PLATFORM, SHOTS
import asyncio, os, sys, datetime
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(__file__)); from platforms import launch, guard
BASE = os.environ.get('BASE', 'http://127.0.0.1:8841/')
LOCAL = os.environ.get('MODE') == 'local'   # local = the app's own on-device preview mode (?preview): no account, no network
if LOCAL: BASE = BASE.split('?')[0] + '?preview'; EMAIL = PASSWORD = ''
else:
    EMAIL, PASSWORD = os.environ['BUDGET_TEST_EMAIL'], os.environ['BUDGET_TEST_PASSWORD']
    assert EMAIL.startswith('budget-e2e-ui-'), 'test users only'
PLATFORM = os.environ.get('PLATFORM', 'chrome'); SHOTS = os.environ.get('SHOTS')
fails, log = [], []
def check(cond, name, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{str(extra)[:300]}]' if extra and not cond else ''))
    if not cond: fails.append(name)
today = datetime.date.today().isoformat()
SERVER = """async () => { const sb = window.__budget.store.sb;
  const c = await sb.from('budget_categories').select('id,name,kind,archived,icon,color'); const t = await sb.from('budget_transactions').select('id,title,category_id,kind');
  const r = await sb.from('budget_recurring').select('id,title,category_id,kind'); return { cats: c.data, tx: t.data, rec: r.data, err: c.error || t.error || r.error }; }"""
SERVER_LOCAL = """async () => { const st = window.__budget.store; return { cats: await st.listCategories(), tx: await st.listTransactions(), rec: await st.listRecurring(), err: null }; }"""
if LOCAL: SERVER = SERVER_LOCAL
CLEAN = """async () => { const S = window.__budget, sb = S.store.sb; if (!S.user.email.startsWith('budget-e2e-ui-')) throw new Error('not a test user');
  const z = '00000000-0000-0000-0000-000000000000'; await sb.from('budget_transactions').delete().neq('id', z); await sb.from('budget_recurring').delete().neq('id', z); }"""

async def main():
    async with async_playwright() as p:
        b, kw, MOBILE = await launch(p, PLATFORM)
        ctx = await guard(await b.new_context(**kw))
        pg = await ctx.new_page()
        pg.on('pageerror', lambda e: log.append('pageerror: ' + str(e)))
        pg.on('dialog', lambda d: (log.append('NATIVE DIALOG: ' + d.message), asyncio.ensure_future(d.dismiss())))
        tap = (lambda sel: pg.locator(sel).first.tap()) if MOBILE else (lambda sel: pg.locator(sel).first.click())
        async def server(): await drain(); return await pg.evaluate(SERVER)
        async def toast(): return await pg.evaluate("[...document.querySelectorAll('.toast, .cat-add-msg')].map(x=>x.textContent).join(' | ')")
        async def drain(ms=60000): await pg.wait_for_function("window.__budget?.store?.status?.pending === 0", timeout=ms); await pg.wait_for_timeout(300)
        async def goto_view(v): await tap(f'{"#bnav" if MOBILE else "#tabs"} [data-view="{v}"]'); await pg.wait_for_timeout(600)
        async def reload():
            await drain(); await pg.reload(); await pg.wait_for_selector('.hero', timeout=30000); await pg.wait_for_timeout(1500); await drain()
        async def shot(n):
            if SHOTS: await pg.wait_for_timeout(400); await pg.screenshot(path=f'{SHOTS}/{PLATFORM}-{n}.png')
        async def chips(sel): return await pg.evaluate(f"[...document.querySelectorAll('{sel} button[data-c]')].map(b => b.textContent.trim())")
        async def selected(sel): return await pg.evaluate(f"[...document.querySelectorAll('{sel} button.on')].map(b => b.textContent.trim())")
        async def no_overflow(): return await pg.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1")
        async def in_view(sel): return await pg.evaluate(f"(() => {{ const r = document.querySelector('{sel}').getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= innerWidth + 1; }})()")

        async def chip_vs_footer(prefix='f', scroll=True):
            """Scroll the add-chip into view (if needed) and return whether it overlaps the sheet footer."""
            return await pg.evaluate("""(a) => {
              const chip = document.querySelector('#' + a.prefix + 'Cats [data-new]');
              const foot = document.querySelector('.sheet-actions');
              const body = document.querySelector('.sheet-body') || document.querySelector('.sheet');
              if (!chip || !foot || !body) return { ok: false, why: 'missing', scrolled: 0 };
              if (a.scroll) {
                chip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                const c0 = chip.getBoundingClientRect(), f0 = foot.getBoundingClientRect();
                if (c0.bottom > f0.top - 4) body.scrollTop += (c0.bottom - f0.top + 12);
              }
              const c = chip.getBoundingClientRect(), f = foot.getBoundingClientRect();
              const overlap = c.bottom > f.top + 1 && c.top < f.bottom - 1 && c.right > f.left + 1 && c.left < f.right - 1;
              const inSheet = c.width > 0 && c.height > 0 && c.top >= (body.getBoundingClientRect().top - 1) && c.bottom <= f.top + 1;
              return { ok: !overlap && inSheet, overlap, inSheet, scrolled: body.scrollTop,
                       chip: {t: Math.round(c.top), b: Math.round(c.bottom)}, foot: {t: Math.round(f.top), b: Math.round(f.bottom)} };
            }""", {'prefix': prefix, 'scroll': scroll})
        async def assert_chip_clear(prefix, label):
            r = await chip_vs_footer(prefix, scroll=False)
            check(r.get('ok'), label, r)
            return r
        async def composer_clear(prefix='f'):
            """The open name field must not cover any chip. The add chip must stay fully visible; later chips may sit below the footer."""
            return await pg.evaluate("""(prefix) => {
              const field = document.querySelector('#' + prefix + 'CatAdd');
              const body = document.querySelector('.sheet-body');
              const foot = document.querySelector('.sheet-actions');
              if (!field || field.hidden) return { ok: false, why: 'no field' };
              const a = field.getBoundingClientRect();
              const floor = foot ? foot.getBoundingClientRect().top : innerHeight;
              const ceiling = body ? body.getBoundingClientRect().top : 0;
              const hits = [], clippedAdd = [];
              for (const chip of document.querySelectorAll('#' + prefix + 'Cats > button')) {
                const b = chip.getBoundingClientRect(), name = chip.textContent.trim();
                const ov = a.bottom > b.top + 1 && a.top < b.bottom - 1 && a.right > b.left + 1 && a.left < b.right - 1;
                if (ov) hits.push(name);
                if (chip.hasAttribute('data-new') && !(b.height > 4 && b.top >= ceiling - 2 && b.bottom <= floor + 2)) clippedAdd.push(name);
              }
              return { ok: !hits.length && !clippedAdd.length, hits, clippedAdd,
                       field: { t: Math.round(a.top), b: Math.round(a.bottom) }, floor: Math.round(floor) };
            }""", prefix)

        async def title_visible(prefix='f'):
            """#fTitle / #rTitle must stay on screen (not display:none) while the new-category name field is open."""
            return await pg.evaluate("""(prefix) => {
              const el = document.querySelector(prefix === 'f' ? '#fTitle' : '#rTitle');
              if (!el) return { ok: false, why: 'missing' };
              const field = el.closest('.field');
              const cs = getComputedStyle(el), fcs = field ? getComputedStyle(field) : null;
              const r = el.getBoundingClientRect();
              const hidden = el.hidden || cs.display === 'none' || cs.visibility === 'hidden'
                || !!(fcs && (fcs.display === 'none' || fcs.visibility === 'hidden'));
              const boxed = r.width > 8 && r.height > 8;
              return { ok: !hidden && boxed, hidden, boxed, display: cs.display,
                       fieldDisplay: fcs && fcs.display,
                       r: { t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) } };
            }""", prefix)


        async def kind_switch_clear():
            """The income/expense switch must be fully visible and not covered by the pinned title."""
            return await pg.evaluate("""() => {
              const sw = document.querySelector('.kind-seg');
              const body = document.querySelector('.sheet-body');
              const foot = document.querySelector('.sheet-actions');
              const headEl = document.querySelector('.sheet-head');
              const h2 = document.querySelector('.sheet h2');
              if (!sw || !body) return { ok: false, why: 'missing' };
              const s = sw.getBoundingClientRect(), b = body.getBoundingClientRect();
              const floor = foot ? foot.getBoundingClientRect().top : b.bottom;
              let ceiling = b.top;
              const head = headEl ? headEl.getBoundingClientRect() : (h2 ? h2.getBoundingClientRect() : null);
              if (head) ceiling = Math.max(ceiling, head.bottom);
              const coveredByTitle = !!(head && s.top < Math.min(head.bottom, b.top) - 2 && s.bottom > head.top + 1);
              const fullyVisible = s.height > 8 && s.top >= b.top - 2 && s.bottom <= floor + 2;
              return { ok: fullyVisible && !coveredByTitle, coveredByTitle, fullyVisible,
                       s: { t: Math.round(s.top), b: Math.round(s.bottom) },
                       ceiling: Math.round(ceiling), floor: Math.round(floor) };
            }""")
        async def messages_clear():
            """Floating toasts / status must not cover the title, close button, kind switch or category chips.
            An inline .cat-add-msg under the picker is allowed next to the chips, but not over the header or switch."""
            return await pg.evaluate("""() => {
              const box = e => { const r = e.getBoundingClientRect(); return { t:r.top,b:r.bottom,l:r.left,r:r.right }; };
              const hit = (a, b) => a.b > b.t + 1 && a.t < b.b - 1 && a.r > b.l + 1 && a.l < b.r - 1;
              const body = document.querySelector('.sheet-body');
              const br = body ? body.getBoundingClientRect() : null;
              const clip = (e) => {
                const r = box(e);
                if (!br) return r;
                return { t: Math.max(r.t, br.top), b: Math.min(r.b, br.bottom), l: r.l, r: r.r };
              };
              const guards = [
                ['.sheet h2', document.querySelector('.sheet h2'), false],
                ['.sheet [data-close]', document.querySelector('.sheet [data-close]'), false],
                ['.kind-seg', document.querySelector('.kind-seg'), false],
                ['#fCats, #rCats', document.querySelector('#fCats, #rCats'), true],
              ].filter(([, e]) => e);
              const hits = [];
              for (const m of document.querySelectorAll('.toast')) {
                if (!m.textContent.trim()) continue;
                const a = box(m);
                if (a.b - a.t < 2) continue;
                for (const [name, g, toClip] of guards) {
                  const gb = toClip ? clip(g) : box(g);
                  if (gb.b - gb.t < 2) continue;
                  if (hit(a, gb)) hits.push({ msg: m.textContent.slice(0, 80), over: name });
                }
              }
              for (const m of document.querySelectorAll('.cat-add-msg')) {
                if (!m.textContent.trim()) continue;
                const a = box(m);
                for (const [name, g, toClip] of guards) {
                  if (name.endsWith('Cats')) continue; // status sits under the picker on purpose
                  if (hit(a, toClip ? clip(g) : box(g))) hits.push({ msg: m.textContent.slice(0, 80), over: name });
                }
              }
              return { ok: !hits.length, hits };
            }""")
        async def field_clears_footer(sel):
            return await pg.evaluate("""(sel) => {
              const el = document.querySelector(sel);
              const body = document.querySelector('.sheet-body');
              const foot = document.querySelector('.sheet-actions');
              if (!el || !body || !foot) return { ok: false, why: 'missing' };
              el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
              const r = el.getBoundingClientRect(), f = foot.getBoundingClientRect(), b = body.getBoundingClientRect();
              return { ok: r.top >= b.top - 2 && r.bottom <= f.top + 2,
                       r: { t: Math.round(r.top), b: Math.round(r.bottom) }, floor: Math.round(f.top) };
            }""", sel)

        async def open_tx(kind='expense'):
            await tap('#fab'); await pg.wait_for_selector('#fAmt'); await tap(f'.kind-seg button[data-k="{kind}"]')
        async def add_cat(prefix, name):   # prefix 'f' (transaction form) or 'r' (recurring form)
            await tap(f'#{prefix}Cats [data-new]'); await pg.wait_for_selector(f'#{prefix}CatAdd input', state='visible')
            await pg.fill(f'#{prefix}CatAdd input', name); await tap(f'#{prefix}CatAdd [data-ok]')
            await pg.wait_for_function("""() => [...document.querySelectorAll('.cat-add-msg, .toast')].some(e => /נוספה|כבר קיימת|שחזרתי/.test(e.textContent))""", timeout=5000)
            await pg.wait_for_timeout(200)
        async def save_tx(title, amount):
            await pg.fill('#fAmt', str(amount)); await pg.fill('#fTitle', title); await tap('#fSave')
            await pg.wait_for_selector('#fSave', state='detached', timeout=30000); await drain()

        await pg.goto(BASE); await pg.wait_for_timeout(1500)
        if not LOCAL and await pg.is_visible('#loginF'):
            await pg.fill('#lEmail', EMAIL); await pg.fill('#lPass', PASSWORD); await pg.click('#lBtn')
        await pg.wait_for_selector('.hero', timeout=30000)
        if not LOCAL: await pg.evaluate(CLEAN)
        await reload()
        check(await pg.evaluate("document.querySelector('meta[name=app-version]')?.content") == os.environ.get('APP_VERSION', '8'), 'serves the expected app version')
        base = await server(); n0 = len(base['cats']); check(n0 >= 5 and not base['err'], 'test user starts with the default categories', n0)

        # 1) transaction form: chip is last, dashed/distinct, opens an inline input (no native dialog)
        await open_tx()
        check(await pg.locator('#fCats [data-new]').count() == 1, 'transaction form has the "+ קטגוריה חדשה" chip')
        check(await pg.evaluate("(() => { const k = [...document.querySelectorAll('#fCats > button')]; return k[0] && k[0].hasAttribute('data-new'); })()"), 'the new-category chip is the first chip')
        check(await pg.is_hidden('#fCatAdd'), 'inline input is hidden until the chip is tapped')
        check((await kind_switch_clear()).get('ok'), 'first open: income/expense switch is fully visible at the opening scroll', await kind_switch_clear())
        check((await chip_vs_footer('f', scroll=False)).get('ok'), 'first open: add-chip is fully above the footer without scrolling', await chip_vs_footer('f', scroll=False))
        await shot('1-picker-with-new-chip')
        fd = await field_clears_footer('#fDate'); check(fd.get('ok'), 'date field can be scrolled fully above the footer', fd)
        fs = await field_clears_footer('#fScope'); check(fs.get('ok'), 'business/personal switch can be scrolled fully above the footer', fs)
        await pg.evaluate("document.querySelector('.sheet-body') && (document.querySelector('.sheet-body').scrollTop = 0)")
        await pg.wait_for_timeout(150)
        await tap('#fCats [data-new]'); await pg.wait_for_selector('#fCatAdd input', state='visible')
        await pg.wait_for_timeout(300)
        check(await pg.evaluate("document.activeElement === document.querySelector('#fCatAdd input')") or PLATFORM in ('iphone', 'webkit'), 'name field is focused')
        check(await in_view('#fCatAdd input') and await no_overflow(), 'inline input fits the sheet (no horizontal overflow)')
        check((await kind_switch_clear()).get('ok'), 'after opening the inline input, the income/expense switch is fully visible (not under the title)', await kind_switch_clear())
        check((await messages_clear()).get('ok'), 'opening the input does not put a message over the title, switch or chips', await messages_clear())
        check((await composer_clear('f')).get('ok'), 'transaction: the name field does not cover any chip, and the add chip stays fully visible', await composer_clear('f'))
        check((await title_visible('f')).get('ok'), 'transaction: the description field stays visible while the name field is open', await title_visible('f'))
        await shot('2-inline-name-field')
        # empty name: nothing saved
        await tap('#fCatAdd [data-ok]'); await pg.wait_for_function("document.querySelector('#fCatAdd .cat-add-msg')?.textContent", timeout=5000)
        check(await pg.is_visible('#fCatAdd .cat-add-msg') and 'שם' in await pg.inner_text('#fCatAdd .cat-add-msg'), 'empty name: asks for a name')
        check(len((await server())['cats']) == n0, 'empty name: nothing was saved')
        await pg.fill('#fCatAdd input', '    '); await tap('#fCatAdd [data-ok]'); await pg.wait_for_timeout(300)
        check(len((await server())['cats']) == n0, 'spaces only: nothing was saved')
        # cancel closes it
        await tap('#fCatAdd [data-no]'); check(await pg.is_hidden('#fCatAdd'), 'cancel closes the inline input')
        # real one
        NAME = 'ציוד מיוחד'
        await add_cat('f', NAME)
        check(await pg.locator('#fCatAdd input').count() == 0, 'name field closes after confirm')
        sel = await selected('#fCats'); check(len(sel) == 1 and NAME in sel[0], 'new category is selected immediately', sel)
        check('נוספה' in await toast(), 'inline status says it was added', await toast())
        check((await kind_switch_clear()).get('ok'), 'after adding a category, the income/expense switch is still fully visible', await kind_switch_clear())
        check((await messages_clear()).get('ok'), 'the added-category message does not cover the title, switch or chips', await messages_clear())
        check((await chip_vs_footer('f', scroll=False)).get('ok'), 'after adding, with the confirmation visible, the add-chip is fully above the footer without scrolling', await chip_vs_footer('f', scroll=False))
        await shot('3-new-category-selected')
        await save_tx('בדיקה-קטגוריה-חדשה', 77)
        sv = await server(); mine = [c for c in sv['cats'] if c['name'] == NAME]
        check(len(mine) == 1 and mine[0]['kind'] == 'expense' and mine[0]['archived'] is False, 'cloud has exactly one expense category with that name', mine)
        tx = [t for t in sv['tx'] if t['title'] == 'בדיקה-קטגוריה-חדשה']
        check(len(tx) == 1 and mine and tx[0]['category_id'] == mine[0]['id'], 'saved transaction points at the new category')
        # reopen: still there; not selected by default; expense only
        await open_tx(); ch = await chips('#fCats'); check(any(NAME in c for c in ch), 'reopened form lists the custom category', ch)
        check((await kind_switch_clear()).get('ok'), 'reopened form: income/expense switch is fully visible at the opening scroll', await kind_switch_clear())
        check((await messages_clear()).get('ok'), 'reopened form: no message covers the title, switch or chips', await messages_clear())
        check((await chip_vs_footer('f', scroll=False)).get('ok'), 'reopened form: add-chip is fully above the footer at the opening scroll (no scrolling)', await chip_vs_footer('f', scroll=False))
        await shot('4-reopened-category-still-there')
        await tap(f'#fCats button[data-c]:has-text("{NAME}")'); sel = await selected('#fCats'); check(len(sel) == 1 and NAME in sel[0], 'can pick it again')
        await tap('.kind-seg button[data-k="income"]'); ch = await chips('#fCats'); check(not any(NAME in c for c in ch), 'expense category is not offered under income')
        # kind switch closes an open input and the category is created for the NEW kind
        await tap('#fCats [data-new]'); await pg.wait_for_selector('#fCatAdd input', state='visible')
        await tap('.kind-seg button[data-k="expense"]'); check(await pg.is_hidden('#fCatAdd'), 'switching income/expense closes the inline input')
        await tap('.kind-seg button[data-k="income"]')
        INC = 'הכנסה מיוחדת'; await add_cat('f', INC)
        sel = await selected('#fCats'); check(len(sel) == 1 and INC in sel[0], 'income category created and selected')
        await save_tx('בדיקה-הכנסה-חדשה', 500)
        sv = await server(); inc = [c for c in sv['cats'] if c['name'] == INC]
        check(len(inc) == 1 and inc[0]['kind'] == 'income', 'cloud: income category has kind=income', inc)
        await open_tx('expense'); ch = await chips('#fCats'); check(not any(INC in c for c in ch) and any(NAME in c for c in ch), 'income category not offered for expenses; expense one still is')
        await tap('.sheet [data-close]')

        # 2) reload persistence
        await reload(); await open_tx(); ch = await chips('#fCats'); check(any(NAME in c for c in ch), 'after reload the custom category is still offered', ch)
        await tap('.sheet [data-close]')

        # 3) duplicate names -> existing one, no second row
        before = len((await server())['cats'])
        for variant in [NAME, '  ' + NAME + '  ', 'ציוד   מיוחד', [c for c in sv['cats'] if c['kind'] == 'expense' and not c['archived'] and c['name'] != NAME][0]['name']]:
            await open_tx(); await add_cat('f', variant)
            sel = await selected('#fCats'); check(len(sel) == 1, f'duplicate "{variant.strip()}": an existing category is selected', sel)
            check('כבר קיימת' in await toast(), 'duplicate: tells the user it already exists', await toast())
            await tap('.sheet [data-close]')
        check(len((await server())['cats']) == before, 'duplicates created no new category rows')

        # 4) archived -> restored
        cid = [c for c in (await server())['cats'] if c['name'] == NAME][0]['id']
        await pg.evaluate("async (id) => { const S = window.__budget; const c = S.cats.find(x => x.id === id); Object.assign(c, await S.store.saveCategory({ ...c, archived: true })); }", cid); await drain()
        await open_tx(); ch = await chips('#fCats'); check(not any(NAME in c for c in ch), 'archived category is hidden from the picker')
        await add_cat('f', NAME); sel = await selected('#fCats'); check(len(sel) == 1 and NAME in sel[0], 'archived category is restored and selected', sel)
        check('שחזרתי' in await toast(), 'restore: toast says restored', await toast())
        sv = await server(); mine = [c for c in sv['cats'] if c['name'] == NAME]
        check(len(mine) == 1 and mine[0]['archived'] is False, 'cloud: restored (archived=false), still one row', mine)
        await tap('.sheet [data-close]')

        # 5) recurring form
        await goto_view('recurring'); await tap('#addRec'); await pg.wait_for_selector('#rAmt')
        check(await pg.locator('#rCats [data-new]').count() == 1 and await pg.is_hidden('#rCatAdd'), 'recurring form has the new-category chip')
        await pg.evaluate("document.querySelector('.sheet-body') && (document.querySelector('.sheet-body').scrollTop = 0)")
        await tap('#rCats [data-new]'); await pg.wait_for_selector('#rCatAdd input', state='visible')
        await pg.wait_for_timeout(300)
        check((await kind_switch_clear()).get('ok'), 'recurring: after opening the inline input, the income/expense switch is fully visible', await kind_switch_clear())
        check((await messages_clear()).get('ok'), 'recurring: no message covers the title, switch or chips', await messages_clear())
        check((await composer_clear('r')).get('ok'), 'recurring: the name field does not cover any chip, and the add chip stays fully visible', await composer_clear('r'))
        check((await title_visible('r')).get('ok'), 'recurring: the name field (#rTitle) stays visible while the new-category field is open', await title_visible('r'))
        await shot('5-recurring-inline-field')
        await tap('#rCatAdd [data-ok]'); check(len((await server())['cats']) == before, 'recurring: empty name saves nothing')
        RN = 'מנוי מיוחד'; await pg.fill('#rCatAdd input', RN); await pg.press('#rCatAdd input', 'Enter'); await pg.wait_for_timeout(500)   # Enter confirms (and must not save the sheet)
        check(await pg.is_visible('#rSave'), 'Enter in the name field does not submit the form')
        sel = await selected('#rCats'); check(len(sel) == 1 and RN in sel[0], 'recurring: new category selected', sel)
        await pg.fill('#rAmt', '120'); await pg.fill('#rTitle', 'בדיקה-קבוע'); await tap('#rSave'); await pg.wait_for_selector('#rSave', state='detached', timeout=30000); await drain()
        sv = await server(); rc = [c for c in sv['cats'] if c['name'] == RN]; rr = [r for r in sv['rec'] if r['title'] == 'בדיקה-קבוע']
        check(len(rc) == 1 and rr and rr[0]['category_id'] == rc[0]['id'], 'recurring item saved with the new category', rr)
        await tap('#addRec'); await pg.wait_for_selector('#rAmt'); ch = await chips('#rCats'); check(any(RN in c for c in ch), 'reopened recurring form lists it', ch)
        await assert_chip_clear('r', 'reopened recurring form: add-chip clears the footer')
        await tap('.sheet [data-close]')
        await tap('#fab'); await pg.wait_for_selector('#fAmt'); ch = await chips('#fCats'); check(any(RN in c for c in ch), 'it is also offered in the transaction form (same list)', ch); await tap('.sheet [data-close]')

        # 6) settings sheet: inline input instead of window.prompt
        await tap('#btnSettings'); await pg.wait_for_selector('#sCats'); await tap('#sCats'); await pg.wait_for_selector('[data-add="expense"]')
        before = len((await server())['cats'])
        await tap('[data-add="expense"]'); await pg.wait_for_selector('.cat-add input', state='visible')
        await shot('6-settings-inline-field')
        await tap('.cat-add [data-no]'); check(await pg.is_visible('[data-add="expense"]'), 'settings: cancel brings the add button back')
        # an unsaved rename typed before adding must survive the redraw
        first_id = await pg.evaluate("document.querySelector('[data-cn]').dataset.cn")
        orig = await pg.input_value(f'[data-cn="{first_id}"]'); await pg.fill(f'[data-cn="{first_id}"]', orig + ' ✎')
        SN = 'קטגוריה מההגדרות'
        await tap('[data-add="expense"]'); await pg.wait_for_selector('.cat-add input', state='visible'); await pg.fill('.cat-add input:visible', SN); await pg.press('.cat-add input:visible', 'Enter'); await pg.wait_for_timeout(600)
        check(await pg.locator(f'[data-cn]').evaluate_all(f"els => els.some(e => e.value === '{SN}')"), 'settings: new category appears in the list')
        check(await pg.input_value(f'[data-cn="{first_id}"]') == orig + ' ✎', 'settings: a rename typed before adding is kept')
        await tap('[data-add="expense"]'); await pg.wait_for_selector('.cat-add input', state='visible'); await pg.fill('.cat-add input:visible', SN); await tap('.cat-add [data-ok]:visible'); await pg.wait_for_timeout(500)
        check('כבר קיימת' in await toast() and len((await server())['cats']) == before + 1, 'settings: duplicate not created', await toast())
        await tap('#cSave'); await pg.wait_for_selector('#cSave', state='detached'); await drain()
        sv = await server(); check(len([c for c in sv['cats'] if c['name'] == SN]) == 1, 'cloud: settings-made category saved once')
        check(any(c['name'] == orig + ' ✎' for c in sv['cats']), 'cloud: the rename was saved too')
        await pg.evaluate("async (a) => { const S = window.__budget; const c = S.cats.find(x => x.id === a.id); Object.assign(c, await S.store.saveCategory({ ...c, name: a.n })); }", {'id': first_id, 'n': orig}); await drain()
        await reload(); await open_tx(); ch = await chips('#fCats'); check(any(SN in c for c in ch), 'settings-made category is in the form after reload', ch); await tap('.sheet [data-close]')

        # 7) offline: create category + transaction, both reach the server, category first (FK)
        OFF = 'קטגוריה-אופליין'
        await ctx.set_offline(True); await pg.wait_for_timeout(500)
        await open_tx(); await add_cat('f', OFF); sel = await selected('#fCats'); check(len(sel) == 1 and OFF in sel[0], 'offline: category created and selected')
        await pg.fill('#fAmt', '31'); await pg.fill('#fTitle', 'בדיקה-אופליין-קטגוריה'); await tap('#fSave'); await pg.wait_for_selector('#fSave', state='detached', timeout=30000)
        if not LOCAL: check(await pg.evaluate("window.__budget.store.status.pending") >= 2, 'offline: category + transaction wait in the outbox', await pg.evaluate("window.__budget.store.status.pending"))
        await open_tx(); ch = await chips('#fCats'); check(any(OFF in c for c in ch), 'offline: category is offered again right away', ch); await tap('.sheet [data-close]')
        await ctx.set_offline(False); await pg.evaluate("window.__budget.store.syncNow?.()"); await drain(); await reload()
        sv = await server(); oc = [c for c in sv['cats'] if c['name'] == OFF]; ot = [t for t in sv['tx'] if t['title'] == 'בדיקה-אופליין-קטגוריה']
        check(len(oc) == 1 and len(ot) == 1 and ot[0]['category_id'] == oc[0]['id'], 'offline: after reconnect one category row + one transaction pointing at it', (oc, ot))

        # 8) the custom categories feed charts / reports (listed in the overview breakdown and the budgets view)
        await goto_view('budgets'); txt = await pg.inner_text('#app'); check(NAME in txt or SN in txt or OFF in txt, 'budgets view lists custom categories')
        check(await no_overflow(), 'no horizontal overflow at the end')
        check(not await pg.evaluate('window.__blockedEmailCalls.length'), 'no e-mail-sending auth call was made')
        bad = [l for l in log if not ('fonts.googleapis' in l or (LOCAL and l == 'pageerror: TypeError: Load failed'))]   # Google Fonts are unreachable from this sandbox (local mode makes no other requests)
        check(not bad, 'no page errors / native dialogs', bad)
        if not LOCAL: await pg.evaluate(CLEAN)
        await b.close()
    print('PLATFORM', PLATFORM, 'FAILS', len(fails), fails)
    sys.exit(1 if fails else 0)
asyncio.run(main())
