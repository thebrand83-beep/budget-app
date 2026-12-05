import { CONFIG } from './config.js';
import { createStore, uuid } from './store.js';
import * as M from './model.js';
import { donut, trendChart } from './charts.js';
import { ruleTips, aiTips, aggregatesForAI, checkKey } from './tips.js';
import { exportCSV, exportXLSX, exportReceiptsZip } from './export.js';
import * as SV from './savings.js';
import { buildReport, describe as describeReport, receiptToSrc } from './report.js';
import { renderPages, imagesToPdf, deliverPdf, isStandalone, isIOS, isMobile } from './pdf.js';
import { DEFAULT_CATEGORIES, sampleData } from './defaults.js';

// ---------------------------------------------------------------- helpers
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = (id, cls = 'i') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
const nf0 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = n => { n = +n || 0; return (Number.isInteger(Math.round(n * 100) / 100) ? nf0 : nf2).format(n); };
const fmtR = n => nf0.format(Math.round(+n || 0));
const fmtShort = v => { const a = Math.abs(v); return (v < 0 ? '-' : '') + (a >= 1000 ? (a / 1000).toLocaleString('he-IL', { maximumFractionDigits: a >= 10000 ? 0 : 1 }) + 'K' : Math.round(a)); };
const monthName = k => new Date(k + '-15').toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
const monthShort = k => new Date(k + '-15').toLocaleDateString('he-IL', { month: 'short' });
const dayLabel = d => new Date(d + 'T12:00').toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'short' });
const KIND = { income: 'הכנסה', expense: 'הוצאה' }, SCOPE = { business: 'עסקי', personal: 'פרטי' };
const PAY = ['אשראי', 'העברה בנקאית', 'ביט / פייבוקס', 'מזומן', 'הוראת קבע', 'צ׳ק'];
const GKEY = 'budget.geminiKey';
const APP_VERSION = document.querySelector('meta[name=app-version]')?.content || '1';
const hebCount = (n, one, many) => n === 1 ? one : `${n} ${many}`;

function placeToast(t, sh = $('#host .sheet')) {
  const actions = sh?.querySelector(':scope > .sheet-actions');
  if (sh && actions) { t.classList.add('toast-in-sheet'); sh.insertBefore(t, actions); }
  else { t.classList.remove('toast-in-sheet'); if (t.parentElement !== document.body) document.body.appendChild(t); }
}
function toast(msg, ms = 2600) { $$('.toast').forEach(x => x.remove()); const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); placeToast(t); setTimeout(() => t.remove(), ms); }
function errMsg(e) {
  const m = String(e?.message || e || '');
  if (/Invalid login credentials/i.test(m)) return 'מייל או סיסמה שגויים';
  if (/Email not confirmed/i.test(m)) return 'צריך לאשר את המייל (בדוק את תיבת הדואר)';
  if (/User already registered/i.test(m)) return 'כבר קיים חשבון עם המייל הזה. עבור ל"כניסה" או "שכחתי סיסמה"';
  if (/not allowed for otp|User not found|Signups not allowed/i.test(m)) return 'לא נמצא חשבון עם המייל הזה. עבור ל"הרשמה"';
  if (/Error sending|confirmation email|smtp/i.test(m)) return 'שליחת המייל נכשלה כרגע. נסה שוב מאוחר יותר';
  if (/Password should be|weak/i.test(m)) return 'הסיסמה חלשה מדי. בחר סיסמה ארוכה יותר';
  if (/rate limit|too many/i.test(m)) return 'יותר מדי ניסיונות. נסה שוב בעוד כמה דקות';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'אין חיבור לאינטרנט. נסה שוב';
  if (/mime|file type/i.test(m)) return 'סוג הקובץ לא נתמך (תמונה או PDF בלבד)';
  if (/size|too large|exceeded/i.test(m)) return 'הקובץ גדול מדי (עד 15MB)';
  if (e?.code === 'FILE_TOO_BIG') return 'הקובץ גדול מדי (עד 25MB)';
  if (e?.code === 'OFFLINE' || e?.code === 'TIMEOUT' || /TIMEOUT|Failed to fetch|Load failed|NetworkError/.test(m)) return 'אין חיבור לשרת כרגע. השינויים נשמרים במכשיר ויישלחו אוטומטית';
  if (e?.code === 'SESSION_EXPIRED' || /JWT|token is expired|refresh token/i.test(m)) return 'פג תוקף ההתחברות. צא והתחבר מחדש';
  if (e?.code === 'NOT_FOUND') return 'התנועה כבר לא קיימת (אולי נמחקה ממכשיר אחר). מרענן…';
  if (e?.code === '42501' || /row-level security|permission denied/i.test(m)) return 'אין הרשאה לשנות את הפריט הזה';
  if (e?.code === '23505' || /duplicate key/i.test(m)) return 'הפריט הזה כבר קיים';
  if (e?.code === '23503' || /foreign key/i.test(m)) return 'הקטגוריה או התנועה הקבועה כבר לא קיימות. רענן ונסה שוב';
  if (e?.code === '23514' || /check constraint/i.test(m)) return 'אחד הערכים לא תקין (סכום, תאריך או אורך טקסט)';
  if (e?.code === 'PGRST204' || /schema cache|column/i.test(m)) return 'האפליקציה התעדכנה. רענן את הדף ונסה שוב';
  console.error(e);
  return m ? 'שגיאה: ' + m : 'משהו השתבש. נסה שוב';
}

// ---------------------------------------------------------------- state
const S = {
  store: createStore(), user: null, cats: [], txs: [], recurring: [], settings: {}, goals: [], sentries: [], svGoal: 'all',
  month: M.monthKey(M.todayStr()), scope: localStorage.getItem('budget.scope') || 'all', view: 'overview',
  filters: { q: '', kind: 'all', cat: 'all', receipt: 'all', period: 'month' }, pieKind: 'expense', ai: null,
};
window.__budget = S; // for debugging / tests

const VIEWS = [['overview', 'סקירה', 'home'], ['tx', 'תנועות', 'list'], ['budgets', 'תקציבים', 'target'], ['savings', 'חיסכון', 'piggy'], ['recurring', 'קבועות', 'repeat'], ['reports', 'דוחות', 'doc']];

// ---------------------------------------------------------------- boot
async function boot() {
  try { S.user = await S.store.init(); }
  catch (e) { $('#app').innerHTML = `<div class="auth"><div class="card"><h1>שגיאת התחברות</h1><div class="msg err">${esc(errMsg(e))}</div><button class="btn gold block" style="margin-top:14px" onclick="location.reload()">נסה שוב</button></div></div>`; return; }
  S.store.warm();
  S.store.onStatus(onSyncStatus);
  S.store.onFailed((e) => { toast('שינוי אחד לא נשמר בענן: ' + errMsg(e) + '. הנתונים עודכנו מהשרת', 6000); refresh(false, true); });
  S.store.onAuth((ev, user) => {
    if (ev === 'PASSWORD_RECOVERY') { S.user = user; afterLogin().then(() => openSettings(true)); return; }
    if (ev === 'SIGNED_OUT') { S.user = null; renderAuth(); }
    else if (ev === 'SIGNED_IN' && user && !S.loaded) { S.user = user; afterLogin(); }
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadSW = !!navigator.serviceWorker.controller; let reloaded = false;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => addEventListener('focus', () => reg.update().catch(() => {}))).catch(() => {});
    // a new version took over: reload once (only when no form is open) so the new code runs
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!hadSW || reloaded) return; const go = () => { if ($('.overlay')) return setTimeout(go, 3000); reloaded = true; location.reload(); }; go(); });
  }
  $('#btnSettings').onclick = () => S.user ? openSettings() : null;
  $('#sync').onclick = () => { const st = S.store.status || {}; if (st.state === 'auth') return renderAuth('login'); if (st.pending) { toast('מנסה לשלוח שוב…'); S.store.syncNow(); } else if (S.store.mode === 'cloud') refresh(false, true); };
  $('#fab').onclick = () => openTxForm();
  if (!S.user) return renderAuth();
  await afterLogin();
}

async function afterLogin() {
  S.loaded = true;
  $('#app').innerHTML = '<div class="empty" style="padding-top:30vh"><span class="spin"></span><div style="margin-top:10px">טוען נתונים…</div></div>';
  try {
    await loadAll();
    if (!S.cats.length) { await S.store.insertCategories(DEFAULT_CATEGORIES.map((c, i) => ({ ...c, id: uuid(), sort: i }))); S.cats = await S.store.listCategories(); }
    await runRecurring();
  } catch (e) { toast(errMsg(e), 5000); }
  setSync(); renderNav(); $('#fab').classList.remove('hidden'); $('#bnav').classList.remove('hidden');
  window.addEventListener('focus', () => refresh(true));
  render();
}
async function loadAll() {
  const { cats, txs, recurring, settings, goals, sentries } = await S.store.loadAll();
  Object.assign(S, { cats, txs, recurring, settings, goals: goals || [], sentries: sentries || [] }); setSync();
}
let lastRefresh = 0;
async function refresh(quiet, force) {
  if (S.store.mode !== 'cloud' || !S.user || (!force && (Date.now() - lastRefresh < 20000 || $('.overlay')))) return;
  lastRefresh = Date.now();
  try { await loadAll(); await runRecurring(); render(); } catch (e) { if (!quiet) toast(errMsg(e)); }
}
async function runRecurring() {
  const due = M.dueRecurring(S.recurring, S.txs);
  if (due.length) {
    const added = await S.store.insertGenerated(due.map(t => ({ ...t, id: uuid() })));
    if (added.length) { S.txs = [...added, ...S.txs].sort((a, b) => b.date.localeCompare(a.date)); toast(`נוספו ${added.length} חיובים/הכנסות קבועים אוטומטית`); }
  }
  await runSavingsAuto();
}
/** Monthly automatic savings deposits that have come due (once per goal per month, even from two devices). */
async function runSavingsAuto() {
  const due = SV.dueAuto(S.goals, S.sentries);
  if (!due.length) return;
  const added = await S.store.insertGeneratedSavings(due.map(e => ({ ...e, id: uuid() })));
  if (added.length) { S.sentries = sortEntries([...added, ...S.sentries]); toast(`נוספו ${added.length} הפקדות חודשיות לחיסכון`); }
}
// Sync status chip + "saving / waiting" badges on rows that are not in the cloud yet
let lastPending = 0;
function setSync() {
  const el = $('#sync'); if (!el) return;
  const st = S.store.status || {};
  if (S.store.mode !== 'cloud') { el.dataset.s = 'local'; $('#syncTxt').textContent = 'תצוגה מקדימה'; return; }
  const off = st.state === 'offline' || st.offline || !navigator.onLine;
  let s = 'cloud', txt = 'הכל שמור בענן';
  if (st.state === 'auth') { s = 'off'; txt = 'צריך להתחבר מחדש'; }
  else if (st.upload && st.state === 'syncing') { s = 'busy'; txt = `מעלה קבלה ${st.upload.pct || 0}%`; }
  else if (off) { s = 'off'; txt = st.pending ? `לא מקוון · ${st.changes} ממתינים` : 'לא מקוון'; }
  else if (st.pending) { s = 'busy'; txt = `שומר… (${st.changes})`; }
  el.dataset.s = s; $('#syncTxt').textContent = txt;
  el.title = s === 'off' && st.pending ? 'השינויים שמורים במכשיר ויישלחו לענן אוטומטית כשהחיבור יחזור. לחץ כדי לנסות עכשיו' : '';
  document.body.dataset.net = off ? 'off' : 'on';
}
function onSyncStatus(st) {
  setSync();
  $$('[data-tx],[data-sent],[data-goal]').forEach(b => b.classList.toggle('pending', !!S.store.isPending(b.dataset.tx || b.dataset.sent || b.dataset.goal)));
  if (lastPending && !st.pending && st.state === 'idle') setTimeout(() => { if (!$('.overlay')) refresh(true, true); }, 400); // queue drained: pull the server's view
  lastPending = st.pending;
}
addEventListener('online', setSync); addEventListener('offline', setSync);

// ---------------------------------------------------------------- auth
function renderAuth(mode = 'login') {
  $('#fab').classList.add('hidden'); $('#bnav').classList.add('hidden'); $('#tabs').innerHTML = ''; $('#sync').classList.add('hidden'); $('#btnSettings').classList.add('hidden');
  const signup = mode === 'signup';
  $('#app').innerHTML = `<div class="auth"><div class="card">
    <div class="brand-mark" style="width:52px;height:52px;border-radius:15px">${ic('wallet')}</div>
    <h1>התקציב שלי</h1><p class="muted small">ניהול הכנסות, הוצאות וקבלות. לכל משתמש חשבון אישי ונפרד: הנתונים והקבלות שלך נגישים רק לך, ומסתנכרנים בין הטלפון למחשב.</p>
    <div class="kind-seg" style="margin-top:16px"><button data-auth="login" class="${!signup ? 'on' : ''}" style="${!signup ? 'background:rgba(212,175,106,.14);color:var(--gold2)' : ''}">כניסה</button><button data-auth="signup" class="${signup ? 'on' : ''}" style="${signup ? 'background:rgba(212,175,106,.14);color:var(--gold2)' : ''}">הרשמה</button></div>
    <form id="loginF">
      <div class="field"><label>מייל</label><input class="inp" type="email" id="lEmail" autocomplete="username" required value="${esc(localStorage.getItem('budget.lastEmail') || '')}" placeholder="name@example.com" dir="ltr"></div>
      <div class="field"><label>סיסמה${signup ? ' (לפחות 8 תווים)' : ''}</label><input class="inp" type="password" id="lPass" autocomplete="${signup ? 'new-password' : 'current-password'}" ${signup ? 'minlength="8"' : ''} dir="ltr"></div>
      <button class="btn gold block" id="lBtn">${signup ? 'יצירת חשבון' : 'כניסה'}</button>
    </form>
    ${signup ? '' : `<div class="btn-row" style="margin-top:10px;justify-content:space-between">
      <button class="btn sm" id="lMagic">${ic('spark')} שלח לי קישור כניסה למייל</button>
      <button class="btn sm" id="lReset">שכחתי סיסמה</button></div>`}
    <div id="lMsg"></div>
    <p class="dim small" style="margin-top:16px;display:flex;gap:6px;align-items:center">${ic('shield')} ${signup ? 'אחרי ההרשמה יישלח אליך מייל לאישור הכתובת.' : 'כל חשבון מבודד: אף משתמש לא רואה נתונים של משתמש אחר.'}</p>
  </div></div>`;
  $$('[data-auth]').forEach(b => b.onclick = () => renderAuth(b.dataset.auth));
  const msg = (t, ok) => $('#lMsg').innerHTML = `<div class="msg ${ok ? 'ok' : 'err'}">${esc(t)}</div>`;
  const email = () => { const e = $('#lEmail').value.trim().toLowerCase(); localStorage.setItem('budget.lastEmail', e); return e; };
  $('#loginF').onsubmit = async ev => {
    ev.preventDefault(); const b = $('#lBtn'); const label = b.textContent; b.disabled = true; b.innerHTML = '<span class="spin"></span>';
    try {
      if (signup) {
        if ($('#lPass').value.length < 8) throw new Error('הסיסמה צריכה לכלול לפחות 8 תווים');
        const d = await S.store.signUp(email(), $('#lPass').value);
        if (d.session) { S.user = d.user; } else { msg('נרשמת! שלחנו לך מייל לאישור הכתובת. לחץ על הקישור במייל כדי להיכנס.', true); b.disabled = false; b.textContent = label; return; }
      } else S.user = await S.store.signIn(email(), $('#lPass').value);
      $('#sync').classList.remove('hidden'); $('#btnSettings').classList.remove('hidden'); await afterLogin();
    } catch (e) { msg(errMsg(e)); b.disabled = false; b.textContent = label; }
  };
  if (!signup) {
    $('#lMagic').onclick = async () => { if (!$('#lEmail').value) return msg('הזן מייל'); try { await S.store.magicLink(email()); msg('שלחתי קישור כניסה למייל. פתח אותו במכשיר הזה.', true); } catch (e) { msg(errMsg(e)); } };
    $('#lReset').onclick = async () => { if (!$('#lEmail').value) return msg('הזן מייל'); try { await S.store.resetPassword(email()); msg('שלחתי מייל לאיפוס סיסמה.', true); } catch (e) { msg(errMsg(e)); } };
  }
}

// ---------------------------------------------------------------- nav
function renderNav() {
  const b = ([v, label, icon]) => `<button data-view="${v}" class="${S.view === v ? 'on' : ''}">${ic(icon)}<span>${label}</span></button>`;
  $('#tabs').innerHTML = VIEWS.map(b).join(''); $('#bnav').innerHTML = VIEWS.map(b).join('');
  $$('[data-view]').forEach(el => el.onclick = () => { S.view = el.dataset.view; renderNav(); render(); scrollTo({ top: 0, behavior: 'smooth' }); });
}
function toolbar() {
  const seg = [['all', 'הכל'], ['business', 'עסקי'], ['personal', 'פרטי']].map(([k, l]) => `<button data-scope="${k}" class="${S.scope === k ? 'on' : ''}">${l}</button>`).join('');
  return `<div class="toolbar"><div class="month"><button data-m="-1" aria-label="חודש קודם">${ic('chev-r')}</button><b>${monthName(S.month)}</b><button data-m="1" aria-label="חודש הבא">${ic('chev-l')}</button></div><div class="seg">${seg}</div></div>
    ${S.store.mode === 'local' ? `<div class="banner">${ic('warn')}<div><b>תצוגה מקדימה.</b> הנתונים נשמרים רק בדפדפן הזה. אחרי חיבור לענן הם יסתנכרנו בין הטלפון למחשב, מאחורי כניסה עם המייל שלך.</div></div>` : ''}`;
}
function bindToolbar() {
  $$('[data-m]').forEach(b => b.onclick = () => { S.month = M.addMonths(S.month, +b.dataset.m); S.ai = null; render(); });
  $$('[data-scope]').forEach(b => b.onclick = () => { S.scope = b.dataset.scope; localStorage.setItem('budget.scope', S.scope); S.ai = null; render(); });
}
function render() {
  const fn = { overview: viewOverview, tx: viewTx, budgets: viewBudgets, savings: viewSavings, recurring: viewRecurring, reports: viewReports }[S.view];
  $('#fab').classList.toggle('fab-off', S.view === 'savings'); // the savings screen has its own deposit buttons
  $('#app').innerHTML = `<section class="view">${toolbar()}${fn()}</section><div class="foot">הנתונים מוגנים: כל שורה וכל קבלה שייכות רק לחשבון שלך · גרסה ${APP_VERSION}</div>`;
  bindToolbar(); bindView();
}
const cat = id => S.cats.find(c => c.id === id);

// ---------------------------------------------------------------- overview
function viewOverview() {
  const sm = summary();
  const alloc = M.round2(sm.saved + sm.plannedSaved);
  const items = M.byCategory(sm.actual, S.cats, S.pieKind); // v7: future-dated rows are expected, shown in the note under the chart
  const upPie = sm.upcoming.filter(t => t.kind === S.pieKind), upPieSum = M.round2(upPie.reduce((a, t) => a + +t.amount, 0));
  const tr = M.trend(S.txs, S.month, 6, S.scope);
  const tips = ruleTips({ ...S }, fmtR);
  const ceiling = +S.settings.turnoverCeiling || CONFIG.turnover.ceiling2026;
  const to = M.turnover(S.txs, +S.month.slice(0, 4), ceiling);
  const bw = M.budgets(S.txs, S.cats, S.month, S.scope).filter(b => b.state === 'over' || b.state === 'mid');
  const todayKey = M.monthKey(M.todayStr());
  const isPast = sm.key < todayKey;
  const nowAmt = sm.net, endAmt = sm.left;
  const showSplit = !isPast || nowAmt !== endAmt; // past months: one amount when now == end; both if savings make them differ
  const expParts = [
    sm.planned.length ? hebCount(sm.planned.length, 'תנועה קבועה אחת', 'תנועות קבועות') : '',
    sm.upcoming.length ? hebCount(sm.upcoming.length, 'תנועה אחת עם תאריך עתידי', 'תנועות עם תאריך עתידי') : ''
  ].filter(Boolean);
  const nExp = sm.planned.length + sm.upcoming.length;
  const joinHeb = (parts) => parts.reduce((s, p, i) => s + (i ? (/^\d/.test(p) ? ' ו-' : ' ו') + p : p), '');
  const plannedTxt = (expParts.length ? `כולל ${joinHeb(expParts)} שעוד ${nExp === 1 ? 'צפויה' : 'צפויות'} החודש` : 'לפי ההכנסות וההוצאות שנרשמו') + (alloc ? ` · אחרי ${alloc > 0 ? 'הפרשה' : 'משיכה'} של ${fmtR(Math.abs(alloc))} לחיסכון` : '');
  const balCls = n => n < 0 ? 'neg' : 'gold-text';
  const scopeLbl = S.scope !== 'all' ? ` · ${SCOPE[S.scope]}` : '';
  const heroAmounts = showSplit ? `<div class="hero-split">
        <div class="hero-bal" data-balance="now">
          <div class="lbl">${ic('wallet')} ${isPast ? 'מאזן החודש' : 'יש לך עכשיו'}${scopeLbl}</div>
          <div class="big num ${balCls(nowAmt)}">${fmt(nowAmt)}</div>
        </div>
        <div class="hero-bal" data-balance="end">
          <div class="lbl">${ic('target')} ${isPast ? 'אחרי חיסכון' : 'צפוי בסוף החודש'}</div>
          <div class="big num ${balCls(endAmt)}">${fmt(endAmt)}</div>
        </div>
      </div>` : `<div class="lbl">${ic('wallet')} מאזן החודש${scopeLbl}</div>
      <div class="big num ${balCls(endAmt)}" data-balance="end">${fmt(endAmt)}</div>`;
  return `<div class="grid two">
    <div class="card hero">
      ${heroAmounts}
      <div class="sub">${plannedTxt}</div>
      <div class="stats ${alloc ? 's4' : ''}">
        <div class="stat in"><span>הכנסות</span><b class="num">${fmtR(sm.income)}</b></div>
        <div class="stat out"><span>הוצאות</span><b class="num">${fmtR(sm.expense)}</b></div>
        <div class="stat plan"><span>צפוי עוד</span><b class="num">${sm.plannedIncome - sm.plannedExpense >= 0 ? '+' : ''}${fmtR(sm.plannedIncome - sm.plannedExpense)}</b></div>
        ${alloc ? `<button class="stat sav" data-view="savings"><span>${ic('piggy', 'i sm')} לחיסכון</span><b class="num">${alloc > 0 ? '-' : '+'}${fmtR(Math.abs(alloc))}</b></button>` : ''}
      </div>
      ${sm.isCurrent && sm.left > 0 ? `<div class="daily">${ic('target')}<span>אפשר להוציא בערך <b class="num">${fmtR(sm.perDay)}</b> ליום ב-${sm.daysLeft} הימים שנשארו</span></div>` : ''}
      ${sm.isCurrent && sm.left < 0 ? `<div class="daily neg">${ic('warn')}<span>בקצב הזה החודש ייגמר במינוס</span></div>` : ''}
    </div>
    <div class="card">
      <h3>${ic('pie')} התפלגות לפי קטגוריה<span class="sp"></span><span class="seg small"><button data-pie="expense" class="${S.pieKind === 'expense' ? 'on' : ''}">הוצאות</button><button data-pie="income" class="${S.pieKind === 'income' ? 'on' : ''}">הכנסות</button></span></h3>
      ${donut(items, { centerLabel: S.pieKind === 'expense' ? 'הוצאות' : 'הכנסות', fmt: fmtR })}
      ${upPie.length ? `<div class="exp-note"><span class="badge warn">צפוי</span><span>עוד <b class="num">${fmtR(upPieSum)}</b> ${S.pieKind === 'expense' ? 'הוצאות' : 'הכנסות'} עם תאריך עתידי (${upPie.length}). ייכנסו לגרף ביום שלהן</span></div>` : ''}
    </div>
    <div class="card">
      <h3>${ic('chart')} מגמה חודשית<span class="sp"></span><span class="muted small">6 חודשים</span></h3>
      <div class="trend">${tr.some(m => m.income || m.expense) ? trendChart(tr, { fmtShort, monthLabel: monthShort, current: S.month }) : '<div class="empty">אין עדיין נתונים</div>'}</div>
    </div>
    <div class="card">
      <h3>${ic('bulb')} טיפים לפי הנתונים שלך</h3>
      <div id="aiTips">${S.ai?.tips ? S.ai.tips.map(tipHTML).join('') : ''}</div>
      ${tips.map(tipHTML).join('')}
      <div class="ai-row">${localStorage.getItem(GKEY) ? `<button class="btn sm" id="aiBtn">${ic('spark')} ${S.ai?.tips ? 'רענן' : 'קבל'} טיפים חכמים מ-Gemini</button>` : `<button class="btn sm" id="aiSetup">${ic('spark')} טיפים חכמים עם Gemini (הגדרה)</button>`}<span class="dim small" id="aiStatus">${S.ai?.model ? 'נוצר עם ' + esc(S.ai.model) + ' · נשלחים רק סכומים מצרפיים' : 'נשלחים רק סכומים מצרפיים, בלי פרטים או קבלות'}</span></div>
    </div>
    ${recentCard(sm)}
    ${savingsCard()}
    ${S.scope !== 'personal' ? turnoverCard(to) : ''}
    ${bw.length ? `<div class="card"><h3>${ic('target')} תקציבים שדורשים תשומת לב</h3>${bw.map(budgetRow).join('')}</div>` : ''}
  </div>`;
}
function recentCard(sm) {
  const list = [...sm.list].sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at || '').localeCompare(String(a.created_at || ''))).slice(0, 6);
  return `<div class="card"><h3>${ic('list')} תנועות אחרונות<span class="sp"></span><button class="btn sm" data-view="tx">לכל התנועות</button></h3>
    ${list.length ? list.map(txRow).join('') + '<div class="dim small" style="margin-top:6px">לחיצה על תנועה פותחת עריכה ומחיקה</div>' : '<div class="empty">אין עדיין תנועות החודש. לחץ על + כדי להוסיף.</div>'}</div>`;
}
const tipHTML = t => `<div class="tip ${t.level}"><div class="ic">${esc(t.icon)}</div><div><b>${esc(t.title)}</b><p>${esc(t.text)}</p></div></div>`;
function turnoverCard(to) {
  const p = Math.min(1, to.pct), pp = Math.min(1, to.projPct);
  return `<div class="card turn"><h3>${ic('shield')} מחזור עוסק פטור ${to.year}<span class="sp"></span><span class="badge ${to.state === 'over' ? 'over' : to.state === 'mid' ? 'warn' : 'gold'}">${Math.round(to.pct * 100)}%</span></h3>
    <div class="big num">${fmt(to.ytd)} <span class="muted small" style="font-weight:400">מתוך ${fmtR(to.ceiling)}</span></div>
    <div class="bar ${to.state}" style="margin-top:10px"><i style="width:${pp * 100}%;opacity:.28"></i><i style="width:${p * 100}%"></i></div>
    <div class="row"><span>נשאר עד התקרה: <b class="num" style="color:var(--text)">${fmtR(Math.max(0, to.left))}</b></span><span>צפי לסוף השנה: <b class="num" style="color:${to.projection > to.ceiling ? 'var(--red)' : 'var(--text)'}">${fmtR(to.projection)}</b></span></div>
    ${to.upcoming ? `<div class="row"><span><span class="badge warn">צפוי</span> הכנסות עסקיות עם תאריך עתידי: <b class="num" style="color:var(--text)">${fmtR(to.upcoming)}</b>. ייספרו במחזור ביום שלהן</span></div>` : ''}
    <div class="src">נספרות הכנסות עסקיות לפני הוצאות (מחזור, לא רווח). תקרה ${to.year === 2026 ? '2026' : ''}: ${fmtR(to.ceiling)} לפי <a href="${CONFIG.turnover.sourceUrl}" target="_blank" rel="noopener">${esc(CONFIG.turnover.sourceLabel)}</a>. ניתן לעדכן בהגדרות.</div></div>`;
}
function budgetRow(b) {
  const c = b.cat; const pct = b.pct == null ? 0 : Math.min(1, b.pct);
  const badge = b.state === 'over' ? `<span class="badge over">חריגה ${fmtR(b.spent - b.budget)}</span>` : b.state === 'mid' ? `<span class="badge warn">${Math.round(b.pct * 100)}%</span>` : b.budget ? `<span class="badge">${Math.round(b.pct * 100)}%</span>` : '';
  return `<div class="budget-row"><div class="hd"><span class="cat-ic" style="background:${c.color}22;color:${c.color}">${esc(c.icon)}</span><span class="nm">${esc(c.name)}</span>${badge}<span class="amt num">${fmtR(b.spent)}${b.budget ? ' / ' + fmtR(b.budget) : ''}</span></div>
    ${b.budget ? `<div class="bar ${b.state}">${b.upcoming ? `<i style="width:${Math.min(1, (b.spent + b.upcoming) / b.budget) * 100}%;opacity:.28"></i>` : ''}<i style="width:${pct * 100}%"></i></div><div class="ft"><span>${b.state === 'over' ? 'עברת את התקציב' : 'נשאר ' + fmtR(b.budget - b.spent)}</span><span>${M.monthSummary(S.txs, S.recurring, S.month).daysLeft ? M.monthSummary(S.txs, S.recurring, S.month).daysLeft + ' ימים לסוף החודש' : ''}</span></div>` : ''}
    ${b.upcoming ? `<div class="ft"><span class="exp-amt">עוד ${fmtR(b.upcoming)} צפוי (תאריך עתידי)</span></div>` : ''}</div>`;
}

// ---------------------------------------------------------------- transactions
function txList() {
  const f = S.filters; const [y] = S.month.split('-');
  const range = f.period === 'month' ? { from: S.month + '-01', to: S.month + '-31' } : f.period === 'year' ? { from: y + '-01-01', to: y + '-12-31' } : {};
  const list = M.filterTx(S.txs, { ...f, ...range, scope: S.scope }, S.cats);
  const planned = f.period === 'month' && f.receipt === 'all' && !f.q ? M.filterTx(M.plannedFor(S.recurring, S.txs, S.month), { ...f, scope: S.scope }, S.cats) : [];
  return { list, planned };
}
function viewTx() {
  const f = S.filters; const { list, planned } = txList();
  const catOpts = `<option value="all">כל הקטגוריות</option>` + ['expense', 'income'].map(k => `<optgroup label="${k === 'expense' ? 'הוצאות' : 'הכנסות'}">${S.cats.filter(c => c.kind === k).map(c => `<option value="${c.id}" ${f.cat === c.id ? 'selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
  // v7: totals are money already in / out; future-dated rows (and recurring plans shown in the list) are summed as expected
  const today = M.todayStr(), act = M.actualOnly(list, today), ahead = [...M.upcomingOnly(list, today), ...planned];
  const sk = (l, k) => M.round2(l.filter(t => t.kind === k).reduce((a, t) => a + +t.amount, 0));
  const inc = sk(act, 'income'), exp = sk(act, 'expense'), expNet = M.round2(sk(ahead, 'income') - sk(ahead, 'expense'));
  const groups = {}; for (const t of [...planned, ...list].sort((a, b) => b.date.localeCompare(a.date))) (groups[t.date] ||= []).push(t);
  const chip = (key, val, label) => `<button class="chip ${f[key] === val ? 'on' : ''}" data-f="${key}" data-v="${val}">${label}</button>`;
  return `<div class="filters">
      <div class="search">${ic('search')}<input id="q" placeholder="חיפוש לפי תיאור, הערה, קטגוריה או סכום" value="${esc(f.q)}"></div>
      <div class="chips">${chip('period', 'month', 'החודש')}${chip('period', 'year', 'כל השנה')}${chip('period', 'all', 'הכל')}
        ${chip('kind', 'all', 'הכל')}${chip('kind', 'expense', 'הוצאות')}${chip('kind', 'income', 'הכנסות')}
        <select class="chip ${f.cat !== 'all' ? 'on' : ''}" id="fCat">${catOpts}</select>
        ${chip('receipt', 'all', 'כל הקבלות')}${chip('receipt', 'yes', 'עם קבלה')}${chip('receipt', 'no', 'בלי קבלה')}</div>
      <div class="sum-strip"><span>${list.length} תנועות</span><span>הכנסות <b class="num pos">${fmtR(inc)}</b></span><span>הוצאות <b class="num neg">${fmtR(exp)}</b></span><span>מאזן <b class="num">${fmtR(inc - exp)}</b></span>${ahead.length ? `<span class="exp-sum">צפוי <b class="num">${expNet >= 0 ? '+' : ''}${fmtR(expNet)}</b></span>` : ''}</div>
    </div>
    ${Object.keys(groups).length ? Object.entries(groups).map(([d, l]) => `<div class="tx-day"><span>${dayLabel(d)}</span></div>${l.map(txRow).join('')}`).join('') : `<div class="card empty">לא נמצאו תנועות. לחץ על + כדי להוסיף.</div>`}`;
}
function txRow(t) {
  const c = cat(t.category_id), up = M.isUpcoming(t); // recorded row with a future date: expected, still a real editable row
  return `<button class="tx ${t.planned ? 'planned' : ''} ${up ? 'upcoming' : ''} ${!t.planned && S.store.isPending(t.id) ? 'pending' : ''}" data-tx="${t.id}">
    <span class="cat-ic" style="background:${c ? c.color : '#6f6a62'}22;color:${c ? c.color : '#a39c90'}">${esc(c ? c.icon : '•')}</span>
    <span class="mid"><span class="t1">${esc(t.title || c?.name || KIND[t.kind])}</span>
      <span class="t2">${t.planned || up ? '<span class="badge warn">צפוי</span>' : ''}${c ? esc(c.name) : ''}${t.scope === 'business' ? ' <span class="badge biz">עסקי</span>' : ''}${t.recurring_id && !t.planned ? ` <span class="badge rec">${ic('repeat')}חוזר</span>` : ''}<span class="pend-b"><span class="p-on">שומר…</span><span class="p-off">ממתין לחיבור</span></span>${t.receipt_path ? `<span class="rc">${ic('receipt').replace('class="i"', 'class="i" style="width:14px;height:14px"')}</span>` : ''}</span></span>
    <span class="amt num ${t.kind === 'income' ? 'in' : ''}">${t.kind === 'income' ? '+' : '-'}${fmt(t.amount)}</span><span class="edit-hint" aria-hidden="true">${ic('edit')}</span></button>`;
}

// ---------------------------------------------------------------- budgets
function viewBudgets() {
  const list = M.budgets(S.txs, S.cats, S.month, S.scope);
  const set = list.filter(b => b.budget), total = set.reduce((a, b) => a + b.budget, 0), spent = set.reduce((a, b) => a + b.spent, 0);
  return `<div class="grid two">
    <div class="card"><h3>${ic('target')} תקציב חודשי לפי קטגוריה<span class="sp"></span><button class="btn sm" id="editBudgets">עריכת תקציבים</button></h3>
      ${set.length ? `<div class="budget-row"><div class="hd"><span class="nm"><b>סה"כ בקטגוריות עם תקציב</b></span><span class="amt num">${fmtR(spent)} / ${fmtR(total)}</span></div><div class="bar ${spent > total ? 'over' : spent / total >= .8 ? 'mid' : 'ok'}"><i style="width:${Math.min(100, spent / total * 100)}%"></i></div></div>` : `<div class="empty">עוד לא הגדרת תקציבים. לחץ "עריכת תקציבים" וקבע תקרה חודשית לכל קטגוריה.</div>`}
      ${list.filter(b => b.budget).map(budgetRow).join('')}
    </div>
    <div class="card"><h3>${ic('list')} קטגוריות בלי תקציב</h3>${list.filter(b => !b.budget).map(budgetRow).join('') || '<div class="empty">לכל הקטגוריות יש תקציב</div>'}</div>
  </div>`;
}
function openBudgetEditor() {
  const exp = S.cats.filter(c => c.kind === 'expense' && !c.archived);
  const avg = id => { const t = M.trend(S.txs.filter(x => x.category_id === id), M.addMonths(S.month, -1), 3); const n = t.filter(m => m.expense).length; return n ? t.reduce((a, m) => a + m.expense, 0) / n : 0; };
  sheet(`<h2>${ic('target')} עריכת תקציבים חודשיים<span class="sp"></span><button class="icon-btn" data-close>${ic('x')}</button></h2>
    <p class="muted small" style="margin-bottom:12px">השאר ריק לקטגוריה בלי תקציב. ההצעה מבוססת על ממוצע 3 החודשים האחרונים.</p>
    ${exp.map(c => { const a = avg(c.id); return `<div class="row-item"><span class="cat-ic" style="background:${c.color}22;color:${c.color}">${esc(c.icon)}</span><div class="mid">${esc(c.name)}<div class="t2">${a ? 'ממוצע: ' + fmtR(a) : 'אין היסטוריה'}</div></div><input class="inp" style="width:120px;height:42px" inputmode="decimal" data-bud="${c.id}" value="${c.monthly_budget ?? ''}" placeholder="${a ? Math.ceil(a / 50) * 50 : '—'}"></div>`; }).join('')}
    <div class="sheet-actions"><button class="btn gold" id="saveBud">שמירה</button></div>`);
  $('#saveBud').onclick = async () => {
    try {
      for (const inp of $$('[data-bud]')) {
        const c = cat(inp.dataset.bud); const v = inp.value.trim() === '' ? null : Math.max(0, +inp.value.replace(/[^\d.]/g, ''));
        if ((c.monthly_budget ?? null) !== v && !(c.monthly_budget != null && +c.monthly_budget === v)) Object.assign(c, await S.store.saveCategory({ ...c, monthly_budget: v }));
      }
      closeSheet(); toast('התקציבים נשמרו'); render();
    } catch (e) { toast(errMsg(e)); }
  };
}

// ---------------------------------------------------------------- savings
// Goals + deposits/withdrawals. Deposits are allocations out of the month's money, never expenses: they do not
// appear in the expense charts, categories or reports' expense totals. They reduce the "left" balance instead.
const sortEntries = l => [...l].sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
const goalOf = id => S.goals.find(g => g.id === id);
const savAlloc = (key = S.month, scope = S.scope) => SV.monthAllocation(S.goals, S.sentries, key, scope, M.todayStr());
const summary = (key = S.month, scope = S.scope) => M.monthSummary(S.txs, S.recurring, key, scope, M.todayStr(), savAlloc(key, scope));
const savingsFor = sel => S.goals.length ? { goals: S.goals, entries: S.sentries, from: sel.from, to: sel.to, today: M.todayStr() } : null;
const tagBadge = g => g.scope ? `<span class="badge ${g.scope === 'business' ? 'biz' : ''}">${SCOPE[g.scope]}</span>` : '';

function ring(pct, color, { size = 92, stroke = 9, inner = '', done = false } = {}) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct)), h = size / 2;
  return `<div class="ring ${done ? 'done' : ''}" style="width:${size}px;height:${size}px"><svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
    <circle cx="${h}" cy="${h}" r="${r}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="${stroke}"/>
    <circle class="rg" cx="${h}" cy="${h}" r="${r}" fill="none" stroke="${done ? '#5fd39a' : color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${h} ${h})"/></svg><div class="ri">${inner}</div></div>`;
}
const STATUS = { done: ['הושג', 'ok'], ontrack: ['בקצב הנכון', 'ok'], behind: ['מאחורי הקצב', 'warn'], overdue: ['עבר התאריך', 'over'], start: ['כדאי להתחיל', 'warn'], open: ['', ''] };

function goalCard(st) {
  const g = st.goal, pc = Math.round(st.pct * 100), [lbl, cls] = STATUS[st.status];
  const line = st.done ? '<span class="gl ok">🎉 הגעת ליעד!</span>'
    : st.status === 'overdue' ? `<span class="gl bad">תאריך היעד עבר · חסרים ${fmtR(st.remaining)}</span>`
    : st.hasDate ? `<span class="gl">נדרש <b class="num">${fmtR(st.needed)}</b> בחודש עד ${monthName(g.target_date.slice(0, 7))}</span>`
    : st.etaMonths ? `<span class="gl">בקצב הנוכחי תגיע ליעד בעוד כ-${st.etaMonths} חודשים</span>` : '<span class="gl dim">קבע תאריך יעד כדי לראות כמה להפקיד בחודש</span>';
  return `<div class="card goal ${st.done ? 'is-done' : ''}" data-goal="${g.id}" style="--gc:${esc(g.color)}">
    <div class="g-top">
      ${ring(st.pct, g.color, { done: st.done, inner: `<span class="ri-ic">${esc(g.icon)}</span><span class="ri-pc num">${st.done ? '✓' : pc + '%'}</span>` })}
      <div class="g-info">
        <div class="g-name"><b>${esc(g.name)}</b>${tagBadge(g)}${lbl && !st.done ? `<span class="badge ${cls}">${lbl}</span>` : ''}<span class="pend-b"><span class="p-on">שומר…</span><span class="p-off">ממתין לחיבור</span></span></div>
        <div class="g-amt"><b class="num">${fmtR(st.saved)}</b><span> מתוך <span class="num">${fmtR(st.target)}</span></span></div>
        <div class="g-line">${line}</div>
      </div>
      <button class="icon-btn g-edit" data-gedit="${g.id}" aria-label="עריכת יעד">${ic('edit')}</button>
    </div>
    <div class="g-foot">
      <button class="btn gold sm" data-sdep="${g.id}">${ic('plus')} הפקדה</button><button class="btn sm" data-swd="${g.id}">${ic('minus')} משיכה</button>
      ${+g.auto_amount > 0 ? `<span class="g-auto">${ic('repeat')} <span class="num">${fmtR(g.auto_amount)}</span> ב-${g.auto_day} לחודש</span>` : ''}
    </div></div>`;
}
function entryRow(e) {
  const g = goalOf(e.goal_id) || { name: 'יעד שנמחק', icon: '•', color: '#6f6a62' }, dep = e.kind === 'deposit';
  return `<button class="tx ${e.planned ? 'planned' : ''} ${!e.planned && S.store.isPending(e.id) ? 'pending' : ''}" data-sent="${e.id}">
    <span class="cat-ic" style="background:${esc(g.color)}22;color:${esc(g.color)}">${esc(g.icon)}</span>
    <span class="mid"><span class="t1">${esc(g.name)}${e.notes ? ' · ' + esc(e.notes) : ''}</span>
      <span class="t2">${e.planned ? '<span class="badge warn">צפוי</span>' : ''}<span class="badge ${dep ? 'gold' : 'warn'}">${dep ? 'הפקדה' : 'משיכה'}</span>${e.auto_date ? ` <span class="badge rec">${ic('repeat')}אוטומטי</span>` : ''}<span class="pend-b"><span class="p-on">שומר…</span><span class="p-off">ממתין לחיבור</span></span></span></span>
    <span class="amt num ${dep ? 'in' : 'wd'}">${dep ? '+' : '-'}${fmt(e.amount)}</span><span class="edit-hint" aria-hidden="true">${ic('edit')}</span></button>`;
}
function savingsCard() {
  const T = SV.totals(S.goals, S.sentries, S.scope); if (!T.count) return '';
  const top = [...T.stats].sort((a, b) => (a.done - b.done) || b.pct - a.pct).slice(0, 3);
  return `<div class="card"><h3>${ic('piggy')} חיסכון<span class="sp"></span><button class="btn sm" data-view="savings">לאזור החיסכון</button></h3>
    <div class="sv-mini"><span class="big num gold-text">${fmt(T.saved)}</span><span class="muted small">מתוך ${fmtR(T.target)} · ${Math.round(T.pct * 100)}%</span></div>
    <div class="bar" style="margin:8px 0 10px"><i style="width:${(T.pct * 100).toFixed(1)}%"></i></div>
    ${top.map(x => `<div class="mini-goal"><span class="cat-ic" style="background:${esc(x.goal.color)}22;color:${esc(x.goal.color)}">${esc(x.goal.icon)}</span><span class="nm">${esc(x.goal.name)}</span><div class="bar"><i style="width:${(x.pct * 100).toFixed(1)}%;background:${esc(x.goal.color)}"></i></div><span class="num pc">${Math.round(x.pct * 100)}%</span></div>`).join('')}</div>`;
}
function viewSavings() {
  const T = SV.totals(S.goals, S.sentries, S.scope), mo = savAlloc();
  const scopeTxt = S.scope !== 'all' ? ` · ${SCOPE[S.scope]}` : '';
  if (!T.count) return `<div class="grid two">
    <div class="card hero sv-empty"><div class="lbl">${ic('piggy')} חיסכון${scopeTxt}</div>
      <div class="big gold-text" style="font-size:1.9rem">${S.goals.length ? 'אין יעדים בתצוגה הזאת' : 'בוא נתחיל לחסוך'}</div>
      <p class="sub">${S.goals.length ? 'יש יעדים בתיוג אחר. עבור ל"הכל" כדי לראות אותם, או צור יעד חדש.' : 'יעד חיסכון הוא סכום וסיבה. האפליקציה תחשב כמה להפקיד בכל חודש, תראה את ההתקדמות ותוריד את ההפקדות מהסכום שנשאר לך החודש.'}</p>
      <div class="btn-row" style="margin-top:14px"><button class="btn gold" id="svAddGoal">${ic('plus')} יעד חיסכון חדש</button></div></div>
    <div class="card"><h3>${ic('spark')} התחלה מהירה</h3><div class="tpl-grid">${SV.GOAL_TEMPLATES.map((t, i) => `<button class="tpl" data-tpl="${i}" style="--gc:${t.color}"><span class="ic">${t.icon}</span><b>${esc(t.name)}</b><small>${esc(t.hint)}</small></button>`).join('')}</div></div></div>`;
  const tips = SV.savingsTips({ goals: S.goals, entries: S.sentries, txs: S.txs, month: S.month, scope: S.scope, fmt: fmtR });
  const order = [...T.stats].sort((a, b) => (a.done - b.done) || String(a.goal.created_at || '').localeCompare(String(b.goal.created_at || '')) || a.goal.name.localeCompare(b.goal.name, 'he'));
  const ids = new Set(S.goals.filter(g => SV.inScope(g, S.scope)).map(g => g.id));
  const planned = SV.plannedAuto(S.goals.filter(g => ids.has(g.id)), S.sentries, S.month).map(p => ({ ...p, id: 'plan-' + p.goal_id + '-' + p.date }));
  const gsel = ids.has(S.svGoal) ? S.svGoal : 'all';
  const acts = sortEntries(S.sentries.filter(e => ids.has(e.goal_id) && (gsel === 'all' || e.goal_id === gsel)));
  const shown = acts.slice(0, 40);
  const chip = (id, label) => `<button class="chip ${gsel === id ? 'on' : ''}" data-svf="${id}">${label}</button>`;
  return `<div class="grid two">
    <div class="card hero sv-hero">
      <div class="sv-top"><div class="sv-txt"><div class="lbl">${ic('piggy')} סך החיסכון${scopeTxt}</div>
        <div class="big num gold-text">${fmt(T.saved)}</div>
        <div class="sub">${T.count} ${T.count === 1 ? 'יעד' : 'יעדים'} · ${Math.round(T.pct * 100)}% מתוך ${fmtR(T.target)}${T.done ? ` · ${T.done} הושגו 🎉` : ''}</div></div>
        ${ring(T.pct, '#d4af6a', { size: 104, stroke: 10, done: T.done === T.count, inner: `<span class="ri-pc big2 num">${Math.round(T.pct * 100)}%</span>` })}</div>
      <div class="stats">
        <div class="stat in"><span>הופקד ב${monthShort(S.month)}</span><b class="num">${fmtR(mo.deposits)}</b></div>
        <div class="stat out"><span>נשאר להגיע</span><b class="num">${fmtR(T.remaining)}</b></div>
        <div class="stat plan"><span>נדרש בחודש</span><b class="num">${T.needed ? fmtR(T.needed) : '—'}</b></div>
      </div>
      ${mo.withdrawals ? `<div class="daily">${ic('minus')}<span>נמשכו החודש <b class="num">${fmtR(mo.withdrawals)}</b></span></div>` : ''}
      ${mo.plannedAmount ? `<div class="daily">${ic('repeat')}<span>עוד <b class="num">${fmtR(mo.plannedAmount)}</b> יופקדו אוטומטית החודש ומופחתים מהיתרה שלך</span></div>` : ''}
      <div class="btn-row" style="margin-top:14px"><button class="btn gold" id="svAddEntry">${ic('plus')} הפקדה / משיכה</button><button class="btn" id="svAddGoal">${ic('target')} יעד חדש</button></div>
    </div>
    <div class="card"><h3>${ic('bulb')} טיפים לפי הנתונים שלך</h3>${tips.map(tipHTML).join('')}</div>
    <div class="span2"><div class="goals">${order.map(goalCard).join('')}</div></div>
    <div class="card span2"><h3>${ic('list')} תנועות חיסכון<span class="sp"></span><span class="muted small">הפקדות הן הקצאה, לא הוצאה</span></h3>
      <div class="chips" style="margin-bottom:10px">${chip('all', 'כל היעדים')}${S.goals.filter(g => ids.has(g.id)).map(g => chip(g.id, `${esc(g.icon)} ${esc(g.name)}`)).join('')}</div>
      ${[...planned.filter(p => gsel === 'all' || p.goal_id === gsel), ...shown].map(entryRow).join('') || '<div class="empty">אין עדיין הפקדות. לחץ על "הפקדה / משיכה".</div>'}
      ${acts.length > shown.length ? `<div class="dim small" style="margin-top:6px">מוצגות ${shown.length} התנועות האחרונות מתוך ${acts.length}</div>` : ''}</div>
  </div>`;
}

const numIn = v => +String(v).replace(/[^\d.]/g, '') || 0;
function openGoalForm(g = null, preset = {}) {
  const isNew = !g;
  g = g ? { ...g } : { icon: '🎯', color: '#d4af6a', scope: S.scope === 'all' ? null : S.scope, ...preset };
  let icon = g.icon, color = g.color, scopeSel = g.scope || '';
  const today = M.todayStr(), saved0 = isNew ? 0 : SV.goalSaved(g, S.sentries), nEntries = isNew ? 0 : S.sentries.filter(e => e.goal_id === g.id).length;
  const autoOn = +g.auto_amount > 0;
  sheet(`<h2>${ic('piggy')} ${isNew ? 'יעד חיסכון חדש' : 'עריכת יעד'}<span class="sp"></span><button class="icon-btn" data-close>${ic('x')}</button></h2>
    <div class="field"><label>שם היעד</label><input class="inp" id="gName" maxlength="60" value="${esc(g.name || '')}" placeholder="למשל: חופשה, קרן חירום, מצלמה חדשה" autocomplete="off"></div>
    <div class="field"><label>סמל וצבע</label><div class="icon-grid" id="gIcons"></div><div class="swatches" id="gColors"></div></div>
    <div class="field"><label>סכום היעד</label><div class="amount-box"><span>₪</span><input id="gTarget" inputmode="decimal" placeholder="0" value="${g.target_amount ?? ''}" autocomplete="off"></div></div>
    <div class="two-col"><div class="field"><label>תאריך יעד (לא חובה)</label><input class="inp" type="date" id="gDate" value="${g.target_date || ''}"></div>
      <div class="field"><label>תיוג</label><div class="seg" id="gScope" style="height:48px"><button data-s="" style="flex:1">כללי</button><button data-s="business" style="flex:1">עסקי</button><button data-s="personal" style="flex:1">פרטי</button></div></div></div>
    <div id="gNeed" class="need hidden"></div>
    ${isNew ? '<div class="field"><label>כבר חסכת עד היום? (לא חובה)</label><input class="inp" id="gOpen" inputmode="decimal" placeholder="סכום פתיחה, יירשם כהפקדה" autocomplete="off"></div>' : `<p class="small muted" style="margin-bottom:10px">נחסך עד עכשיו: <b class="num" style="color:var(--text)">${fmt(saved0)}</b></p>`}
    <label class="rec-toggle" for="gAuto"><span class="rt-txt"><b>${ic('repeat')} הפקדה חודשית אוטומטית</b><span class="dim small" id="gAutoHint"></span></span><input type="checkbox" id="gAuto" class="sw-input" ${autoOn ? 'checked' : ''}><span class="switch-ui" aria-hidden="true"></span></label>
    <div class="two-col hidden" id="gAutoBox"><div class="field"><label>סכום בכל חודש</label><input class="inp" id="gAutoAmt" inputmode="decimal" value="${autoOn ? g.auto_amount : ''}" placeholder="0"></div>
      <div class="field"><label>יום בחודש</label><input class="inp" id="gAutoDay" type="number" min="1" max="31" value="${g.auto_day || 1}"></div></div>
    <div class="sheet-actions">${!isNew ? `<button class="btn danger" id="gDel" aria-label="מחיקת יעד">${ic('trash')}</button>` : ''}<button class="btn gold" id="gSave">שמירה</button></div>`);
  const drawPick = () => {
    $('#gIcons').innerHTML = SV.GOAL_ICONS.map(i => `<button type="button" data-i="${i}" class="${i === icon ? 'on' : ''}">${i}</button>`).join('');
    $('#gColors').innerHTML = SV.GOAL_COLORS.map(c => `<button type="button" data-c="${c}" class="${c === color ? 'on' : ''}" style="--c:${c}" aria-label="צבע"></button>`).join('');
    $$('#gScope button').forEach(b => b.classList.toggle('on', b.dataset.s === scopeSel));
  };
  drawPick();
  $('#gIcons').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { icon = b.dataset.i; drawPick(); } };
  $('#gColors').onclick = e => { const b = e.target.closest('[data-c]'); if (b) { color = b.dataset.c; drawPick(); } };
  $('#gScope').onclick = e => { const b = e.target.closest('[data-s]'); if (b) { scopeSel = b.dataset.s; drawPick(); } };
  const firstAuto = () => { const d = Math.min(31, Math.max(1, +$('#gAutoDay').value || 1)); const cur = M.monthKey(today); return M.monthKey(g.auto_start || '') && !isNew && autoOn ? g.auto_start : (d > +today.slice(8, 10) ? cur : M.addMonths(cur, 1)) + '-01'; };
  const hints = () => {
    const on = $('#gAuto').checked; $('#gAutoBox').classList.toggle('hidden', !on);
    $('#gAutoHint').textContent = on ? `ההפקדה הראשונה: ${M.occurrenceDate({ day_of_month: +$('#gAutoDay').value || 1 }, firstAuto().slice(0, 7)).split('-').reverse().join('.')}` : 'כבוי: מפקידים ידנית';
    const target = numIn($('#gTarget').value), date = $('#gDate').value, open = isNew ? numIn($('#gOpen')?.value) : saved0, box = $('#gNeed');
    if (target > 0 && date && date >= today) {
      const n = Math.max(1, SV.monthsBetween(M.monthKey(today), date.slice(0, 7)) + 1), need = Math.max(0, Math.ceil((target - open) / n));
      box.classList.remove('hidden'); box.innerHTML = need ? `${ic('target')}<span>כדי להגיע ליעד עד ${monthName(date.slice(0, 7))} צריך להפקיד כ-<b class="num">${fmtR(need)}</b> בחודש (${n} חודשים)</span><button type="button" class="btn sm" id="gUseNeed">שימוש בסכום</button>` : `${ic('target')}<span>הסכום כבר מכסה את היעד</span>`;
      const u = $('#gUseNeed'); if (u) u.onclick = () => { $('#gAuto').checked = true; $('#gAutoAmt').value = need; hints(); };
    } else box.classList.add('hidden');
  };
  ['#gAuto', '#gAutoDay', '#gTarget', '#gDate', '#gOpen'].forEach(sel => { const el = $(sel); if (el) { el.oninput = hints; el.onchange = hints; } }); hints();
  if (isNew) setTimeout(() => $('#gName')?.focus(), 250);
  if (!isNew) $('#gDel').onclick = async () => {
    const k = await ask(`למחוק את היעד "${g.name}"?`, nEntries ? `גם ${nEntries} ההפקדות והמשיכות שלו יימחקו. אי אפשר לבטל.` : 'אי אפשר לבטל את הפעולה.', [{ k: 'del', label: 'מחיקה', cls: 'danger' }]);
    if (k !== 'del') return;
    try { await S.store.deleteGoal(g.id); S.goals = S.goals.filter(x => x.id !== g.id); S.sentries = S.sentries.filter(x => x.goal_id !== g.id); closeSheet(); toast(savedToast('היעד נמחק ✓')); render(); }
    catch (e) { toast(errMsg(e), 5000); }
  };
  $('#gSave').onclick = async () => {
    const name = $('#gName').value.trim(), target = numIn($('#gTarget').value), date = $('#gDate').value || null, on = $('#gAuto').checked, amt = numIn($('#gAutoAmt').value);
    if (!name) return toast('הזן שם ליעד'); if (!(target > 0)) return toast('הזן סכום יעד');
    if (date && date < today && (isNew || date !== g.target_date)) return toast('תאריך היעד כבר עבר');
    if (on && !(amt > 0)) return toast('הזן סכום להפקדה החודשית');
    const btn = $('#gSave'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
    const row = { ...g, id: g.id || uuid(), name, icon, color, target_amount: M.round2(target), target_date: date, scope: scopeSel || null,
      auto_amount: on ? M.round2(amt) : null, auto_day: Math.min(31, Math.max(1, +$('#gAutoDay').value || 1)), auto_start: on ? firstAuto() : null, auto_skip: g.auto_skip || [] };
    try {
      const savedRow = await S.store.saveGoal(row);
      S.goals = [...S.goals.filter(x => x.id !== savedRow.id), { ...savedRow }].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
      const open = isNew ? numIn($('#gOpen')?.value) : 0;
      if (open > 0) { const en = await S.store.saveSavingsEntry({ id: uuid(), goal_id: savedRow.id, kind: 'deposit', amount: M.round2(open), date: today, notes: 'יתרת פתיחה' }); S.sentries = sortEntries([en, ...S.sentries]); }
      await runSavingsAuto();
      closeSheet(); toast(savedToast(isNew ? 'היעד נוצר ✓' : 'היעד עודכן ✓')); render();
    } catch (e) { btn.disabled = false; btn.textContent = 'שמירה'; toast(errMsg(e), 5000); }
  };
}

function openEntryForm(e = null, preset = {}) {
  if (!S.goals.length) return openGoalForm();
  const isNew = !e;
  const pick0 = (S.goals.find(g => SV.inScope(g, S.scope) && !SV.goalStats(g, S.sentries).done) || S.goals[0]).id;
  e = e ? { ...e } : { kind: 'deposit', date: M.todayStr(), goal_id: preset.goal_id || pick0, ...preset };
  const orig = e.id ? { ...e } : null, auto = !!e.auto_date;
  sheet(`<h2>${ic('piggy')} ${isNew ? 'הפקדה / משיכה' : 'עריכת תנועת חיסכון'}<span class="sp"></span><button class="icon-btn" data-close>${ic('x')}</button></h2>
    <div class="kind-seg" id="eKind"><button data-k="deposit" class="${e.kind === 'deposit' ? 'on' : ''}">הפקדה</button><button data-k="withdrawal" class="${e.kind === 'withdrawal' ? 'on' : ''}">משיכה</button></div>
    <div class="amount-box"><span>₪</span><input id="eAmt" inputmode="decimal" placeholder="0" value="${e.amount ?? ''}" autocomplete="off"></div>
    <div class="field"><label>יעד</label><div class="cat-pick" id="eGoals"></div><div class="small dim" id="eBal" style="margin-top:6px"></div></div>
    <div class="two-col"><div class="field"><label>תאריך</label><input class="inp" type="date" id="eDate" value="${e.date}"></div>
      <div class="field"><label>הערה (לא חובה)</label><input class="inp" id="eNote" maxlength="200" value="${esc(e.notes || '')}" placeholder="למשל: בונוס מלקוח"></div></div>
    ${auto ? '<p class="small dim" style="margin-top:-4px">זו הפקדה חודשית אוטומטית. אפשר לשנות סכום ותאריך רק להפקדה הזאת.</p>' : ''}
    <div class="sheet-actions">${!isNew ? `<button class="btn danger" id="eDel" aria-label="מחיקה">${ic('trash')}</button>` : ''}<button class="btn gold" id="eSave">שמירה</button></div>`);
  const balAfter = (goalId, mut = {}) => { const list = S.sentries.filter(x => x.id !== (e.id || mut.skip)); if (mut.add) list.push(mut.add); return SV.goalSaved({ id: goalId }, list); };
  const draw = () => {
    $('#eGoals').innerHTML = S.goals.map(g => `<button data-g="${g.id}" class="${e.goal_id === g.id ? 'on' : ''}" style="--c:${esc(g.color)}">${esc(g.icon)} ${esc(g.name)}</button>`).join('');
    $$('#eKind button').forEach(b => b.classList.toggle('on', b.dataset.k === e.kind));
    $('#eBal').textContent = `יתרה ביעד: ${fmt(balAfter(e.goal_id))}`;
  };
  draw();
  $('#eKind').onclick = ev => { const b = ev.target.closest('[data-k]'); if (b) { e.kind = b.dataset.k; draw(); } };
  $('#eGoals').onclick = ev => { const b = ev.target.closest('[data-g]'); if (b) { e.goal_id = b.dataset.g; draw(); } };
  if (isNew) setTimeout(() => $('#eAmt')?.focus(), 250);
  $('#eSave').onclick = async () => {
    const amount = numIn($('#eAmt').value); if (!(amount > 0)) return toast('הזן סכום'); if (!$('#eDate').value) return toast('בחר תאריך');
    const next = { ...e, amount: M.round2(amount), date: $('#eDate').value, notes: $('#eNote').value.trim() || null };
    const need = [next.goal_id, ...(orig && orig.goal_id !== next.goal_id ? [orig.goal_id] : [])];
    for (const gid of need) { const bal = gid === next.goal_id ? balAfter(gid, { add: { ...next, id: e.id || 'new' } }) : balAfter(gid); if (bal < -0.005) return toast(next.kind === 'withdrawal' && gid === next.goal_id ? `אפשר למשוך עד ${fmt(Math.max(0, balAfter(gid)))}` : 'היתרה ביעד לא יכולה להיות שלילית'); }
    const btn = $('#eSave'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
    try {
      if (!next.id) next.id = uuid();
      const savedRow = await S.store.saveSavingsEntry(next);
      S.sentries = sortEntries([savedRow, ...S.sentries.filter(x => x.id !== savedRow.id)]);
      closeSheet(); toast(savedToast(isNew ? (next.kind === 'deposit' ? 'ההפקדה נרשמה ✓' : 'המשיכה נרשמה ✓') : 'נשמר ✓')); render();
    } catch (er) { btn.disabled = false; btn.textContent = 'שמירה'; toast(errMsg(er), 5000); }
  };
  if (!isNew) $('#eDel').onclick = async () => {
    if (balAfter(e.goal_id, { skip: e.id, add: null }) < -0.005 && e.kind === 'deposit') return toast('אי אפשר למחוק: היתרה ביעד תהיה שלילית. מחק קודם את המשיכות');
    const k = await ask('למחוק את התנועה?', auto ? 'ההפקדה האוטומטית של החודש הזה לא תתווסף שוב. ההפקדות הבאות ימשיכו כרגיל.' : 'אי אפשר לבטל את הפעולה.', [{ k: 'del', label: 'מחיקה', cls: 'danger' }]);
    if (k !== 'del') return;
    try {
      const g = goalOf(e.goal_id);
      if (auto && g) { const sg = await S.store.saveGoal({ ...g, auto_skip: [...new Set([...(g.auto_skip || []), M.monthKey(e.auto_date)])] }); S.goals = S.goals.map(x => x.id === sg.id ? { ...x, ...sg } : x); }
      await S.store.deleteSavingsEntry(e.id); S.sentries = S.sentries.filter(x => x.id !== e.id); closeSheet(); toast(savedToast('נמחק ✓')); render();
    } catch (er) { toast(errMsg(er), 5000); }
  };
}

// ---------------------------------------------------------------- recurring
function viewRecurring() {
  const act = S.recurring.filter(r => r.active), mon = k => act.filter(r => r.kind === k).reduce((a, r) => a + +r.amount, 0);
  const row = r => { const c = cat(r.category_id); return `<div class="row-item"><span class="cat-ic" style="background:${c ? c.color : '#6f6a62'}22;color:${c ? c.color : '#a39c90'}">${esc(c ? c.icon : '•')}</span>
    <div class="mid" data-rec="${r.id}" style="cursor:pointer"><div>${esc(r.title)} ${r.scope === 'business' ? '<span class="badge biz">עסקי</span>' : ''}</div><div class="t2">כל חודש ב-${r.day_of_month} · ${c ? esc(c.name) : 'ללא קטגוריה'}${r.end_month ? ' · עד ' + monthName(M.monthKey(r.end_month)) : ''}</div></div>
    <b class="num ${r.kind === 'income' ? 'pos' : ''}">${r.kind === 'income' ? '+' : '-'}${fmt(r.amount)}</b><button class="switch ${r.active ? 'on' : ''}" data-toggle="${r.id}" aria-label="פעיל"></button></div>`; };
  return `<div class="grid two">
    <div class="card"><h3>${ic('repeat')} הוצאות קבועות<span class="sp"></span><span class="muted small num">${fmtR(mon('expense'))} בחודש</span></h3>${S.recurring.filter(r => r.kind === 'expense').map(row).join('') || '<div class="empty">אין עדיין. למשל: שכירות סטודיו, Adobe, ביטוח ציוד.</div>'}</div>
    <div class="card"><h3>${ic('repeat')} הכנסות קבועות<span class="sp"></span><span class="muted small num">${fmtR(mon('income'))} בחודש</span></h3>${S.recurring.filter(r => r.kind === 'income').map(row).join('') || '<div class="empty">אין עדיין. למשל: ריטיינר קבוע מלקוח.</div>'}</div>
    <div class="card span2"><p class="muted small">תנועה קבועה נרשמת אוטומטית ביום שלה בכל חודש, פעם אחת בלבד, גם אם האפליקציה פתוחה בטלפון ובמחשב. עד אז היא מופיעה כ"צפויה" ונכללת בחישוב של כמה יישאר לך בסוף החודש.</p>
    <button class="btn gold" id="addRec" style="margin-top:12px">${ic('plus')} תנועה קבועה חדשה</button></div>
  </div>`;
}
function openRecForm(r = null) {
  const isNew = !r; r = r ? { ...r } : { kind: 'expense', scope: 'business', day_of_month: 1, active: true, start_month: S.month + '-01' };
  sheet(`<h2>${ic('repeat')} ${isNew ? 'תנועה קבועה חדשה' : 'עריכת תנועה קבועה'}<span class="sp"></span><button class="icon-btn" data-close>${ic('x')}</button></h2>
    <div class="kind-seg"><button data-k="expense" class="${r.kind === 'expense' ? 'on' : ''}">הוצאה</button><button data-k="income" class="${r.kind === 'income' ? 'on' : ''}">הכנסה</button></div>
    <div class="amount-box"><span>₪</span><input id="rAmt" inputmode="decimal" placeholder="0" value="${r.amount ?? ''}"></div>
    <div class="field"><label>שם</label><input class="inp" id="rTitle" value="${esc(r.title || '')}" placeholder="למשל: שכירות סטודיו"></div>
    <div class="field"><label>קטגוריה</label><div class="cat-pick" id="rCats"></div></div>
    <div class="two-col"><div class="field"><label>יום בחודש</label><input class="inp" id="rDay" type="number" min="1" max="31" value="${r.day_of_month}"></div>
      <div class="field"><label>עסקי / פרטי</label><div class="seg" id="rScope" style="height:48px"><button data-s="business" class="${r.scope === 'business' ? 'on' : ''}" style="flex:1">עסקי</button><button data-s="personal" class="${r.scope === 'personal' ? 'on' : ''}" style="flex:1">פרטי</button></div></div></div>
    <div class="two-col"><div class="field"><label>מתחיל מחודש</label><input class="inp" id="rStart" type="month" value="${M.monthKey(r.start_month || S.month)}"></div>
      <div class="field"><label>עד חודש (לא חובה)</label><input class="inp" id="rEnd" type="month" value="${r.end_month ? M.monthKey(r.end_month) : ''}"></div></div>
    <div class="field"><label>הערות</label><input class="inp" id="rNotes" value="${esc(r.notes || '')}"></div>
    <div class="sheet-actions">${!isNew ? `<button class="btn danger" id="rDel">${ic('trash')}</button>` : ''}<button class="btn gold" id="rSave">שמירה</button></div>`);
  const drawCats = () => { $('#rCats').innerHTML = `<button type="button" class="cat-new" data-new>+ קטגוריה חדשה</button><div class="cat-add" id="rCatAdd" hidden></div>` + S.cats.filter(c => c.kind === r.kind && !c.archived).map(c => `<button type="button" data-c="${c.id}" class="${r.category_id === c.id ? 'on' : ''}" style="--c:${c.color}">${esc(c.icon)} ${esc(c.name)}</button>`).join(''); };
  const newCat = catAdder('#rCatAdd', '#rCats', () => r.kind, c => { r.category_id = c.id; drawCats(); });
  drawCats();
  $$('.kind-seg button').forEach(b => b.onclick = () => { r.kind = b.dataset.k; r.category_id = null; newCat.close(); $$('.kind-seg button').forEach(x => x.classList.toggle('on', x === b)); drawCats(); keepKindVisible(); });
  $('#rCats').onclick = e => { if (e.target.closest('[data-new]')) return newCat.toggle(); const b = e.target.closest('[data-c]'); if (!b) return; r.category_id = b.dataset.c; drawCats(); };
  $$('#rScope button').forEach(b => b.onclick = () => { r.scope = b.dataset.s; $$('#rScope button').forEach(x => x.classList.toggle('on', x === b)); });
  $('#rSave').onclick = async () => {
    const amount = +$('#rAmt').value.replace(/[^\d.]/g, ''); const title = $('#rTitle').value.trim();
    if (!(amount > 0)) return toast('הזן סכום'); if (!title) return toast('הזן שם');
    Object.assign(r, { amount, title, day_of_month: Math.min(31, Math.max(1, +$('#rDay').value || 1)), start_month: ($('#rStart').value || S.month) + '-01', end_month: $('#rEnd').value ? $('#rEnd').value + '-01' : null, notes: $('#rNotes').value.trim() || null });
    if (!r.id) r.id = uuid();
    try { const saved = await S.store.saveRecurring(r); S.recurring = S.recurring.filter(x => x.id !== saved.id).concat(saved); await runRecurring(); closeSheet(); toast('נשמר'); render(); } catch (e) { toast(errMsg(e)); }
  };
  if (!isNew) $('#rDel').onclick = async () => { if (await ask('למחוק את התנועה הקבועה?', 'תנועות שכבר נרשמו יישארו ברשימה.', [{ k: 'del', label: 'מחיקה', cls: 'danger' }]) !== 'del') return; try { await S.store.deleteRecurring(r.id); S.recurring = S.recurring.filter(x => x.id !== r.id); closeSheet(); render(); } catch (e) { toast(errMsg(e)); } };
}

// ---------------------------------------------------------------- reports
function viewReports() {
  const y = S.month.slice(0, 4);
  return `<div class="grid two">
    <div class="card span2"><h3>${ic('doc')} דוחות לרואה החשבון</h3>
      <div class="two-col" style="margin-bottom:12px"><div class="field"><label>תקופה</label><select class="inp" id="rpPeriod">
        <option value="month">${monthName(S.month)}</option><option value="bimonth">חודשיים (${monthName(M.addMonths(S.month, -1))} – ${monthShort(S.month)})</option><option value="year" selected>שנת ${y}</option><option value="all">כל הנתונים</option></select></div>
        <div class="field"><label>אילו תנועות</label><select class="inp" id="rpScope"><option value="business" selected>עסקי בלבד</option><option value="all">עסקי + פרטי</option><option value="personal">פרטי בלבד</option></select></div></div>
      <div class="report-btns">
        <button class="report-btn" data-rp="pdf"><span class="cat-ic">${ic('print')}</span><span><b>דוח PDF מעוצב</b><span>תצוגה, הורדה ושיתוף: סיכום, גרפים, קטגוריות, כל התנועות ונספח קבלות</span></span></button>
        <button class="report-btn" data-rp="xlsx"><span class="cat-ic">${ic('sheet')}</span><span><b>קובץ Excel</b><span>גיליון תנועות + גיליון סיכום לפי קטגוריה</span></span></button>
        <button class="report-btn" data-rp="csv"><span class="cat-ic">${ic('download')}</span><span><b>קובץ CSV</b><span>נפתח בכל תוכנה, כולל Excel ו-Google Sheets</span></span></button>
        <button class="report-btn" data-rp="zip"><span class="cat-ic">${ic('zip')}</span><span><b>כל הקבלות בקובץ ZIP</b><span>שמות קבצים מסודרים לפי תאריך, סכום ותיאור</span></span></button>
      </div><label class="check small" style="margin-top:12px"><input type="checkbox" id="rpRc" checked> לצרף לדוח ה-PDF את תמונות הקבלות (נספח)</label>
      <div id="rpMsg" class="small muted" style="margin-top:10px"></div>
    </div>
    ${turnoverCard(M.turnover(S.txs, +y, +S.settings.turnoverCeiling || CONFIG.turnover.ceiling2026))}
    <div class="card"><h3>${ic('chart')} סיכום שנתי ${y}</h3>${yearTable(y)}</div>
  </div>`;
}
function yearTable(y) {
  const t = M.trend(M.byScope(S.txs, S.scope), `${y}-12`, 12);
  const rows = t.filter(m => m.income || m.expense || m.expIncome || m.expExpense);
  if (!rows.length) return '<div class="empty">אין נתונים לשנה הזאת</div>';
  const expB = m => { const n = M.round2(m.expIncome - m.expExpense); return m.expIncome || m.expExpense ? ` <span class="badge warn">צפוי ${n >= 0 ? '+' : ''}${fmtR(n)}</span>` : ''; };
  return rows.map(m => `<div class="row-item"><div class="mid">${monthName(m.key)}${expB(m)}</div><span class="num pos small">${fmtR(m.income)}</span><span class="num neg small">${fmtR(m.expense)}</span><b class="num" style="min-width:80px;text-align:left">${fmtR(m.net)}</b></div>`).join('');
}
function reportSelection() {
  const p = $('#rpPeriod').value, sc = $('#rpScope').value, y = S.month.slice(0, 4);
  let list = S.txs, period = 'כל הנתונים', from = '', to = '';
  if (p === 'month') { from = S.month + '-01'; to = S.month + '-31'; period = monthName(S.month); }
  if (p === 'bimonth') { from = M.addMonths(S.month, -1) + '-01'; to = S.month + '-31'; period = `${monthName(M.addMonths(S.month, -1))} – ${monthName(S.month)}`; }
  if (p === 'year') { from = y + '-01-01'; to = y + '-12-31'; period = 'שנת ' + y; }
  list = M.filterTx(list, { from, to, scope: sc }, S.cats);
  const scopeLbl = { business: 'עסקי', personal: 'פרטי', all: 'עסקי ופרטי' }[sc];
  const name = `דוח-${scopeLbl}-${p === 'year' ? y : p === 'all' ? 'הכל' : S.month}`.replace(/\s+/g, '-');
  return { list, period: `${period} · ${scopeLbl}`, name, periodKey: p, scope: sc, from, to };
}

// ---------------------------------------------------------------- tx form
function openTxForm(t = null) {
  const isNew = !t; t = t ? { ...t } : { kind: 'expense', scope: S.scope === 'personal' ? 'personal' : 'business', date: M.monthKey(M.todayStr()) === S.month ? M.todayStr() : S.month + '-01' };
  let file = null, removeReceipt = false;
  const linked = t.recurring_id ? S.recurring.find(r => r.id === t.recurring_id) || null : null;
  const origDate = t.date;
  sheet(`<h2>${isNew ? 'תנועה חדשה' : 'עריכת תנועה'}<span class="sp"></span><button class="icon-btn" data-close>${ic('x')}</button></h2>
    <div class="kind-seg"><button data-k="expense" class="${t.kind === 'expense' ? 'on' : ''}">הוצאה</button><button data-k="income" class="${t.kind === 'income' ? 'on' : ''}">הכנסה</button></div>
    <div class="amount-box"><span>₪</span><input id="fAmt" inputmode="decimal" placeholder="0" value="${t.amount ?? ''}" autocomplete="off"></div>
    <div class="field"><label>תיאור</label><input class="inp" id="fTitle" value="${esc(t.title || '')}" placeholder="למשל: צילומי חתונה – משפחת כהן" autocomplete="off"></div>
    <div class="field"><label>קטגוריה</label><div class="cat-pick" id="fCats"></div></div>
    <div class="two-col"><div class="field"><label>תאריך</label><input class="inp" type="date" id="fDate" value="${t.date}"></div>
      <div class="field"><label>עסקי / פרטי</label><div class="seg" id="fScope" style="height:48px"><button data-s="business" class="${t.scope === 'business' ? 'on' : ''}" style="flex:1">עסקי</button><button data-s="personal" class="${t.scope === 'personal' ? 'on' : ''}" style="flex:1">פרטי</button></div></div></div>
    <div class="field"><label>אמצעי תשלום</label><select class="inp" id="fPay"><option value="">—</option>${PAY.map(p => `<option ${t.payment_method === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
    <div class="field"><label>קבלה</label><div class="receipt-box" id="rcBox"></div>
      <input type="file" id="fCam" accept="image/*" capture="environment" hidden><input type="file" id="fFile" accept="image/*,application/pdf" hidden></div>
    <div class="field"><label>הערות</label><textarea class="inp" id="fNotes" placeholder="מספר קבלה, פרטי לקוח, כל מה שיעזור לרואה החשבון">${esc(t.notes || '')}</textarea></div>
    <label class="rec-toggle" for="fRec"><span class="rt-txt"><b>${ic('repeat')} חוזר כל חודש</b><span class="dim small" id="fRecHint"></span></span><input type="checkbox" id="fRec" class="sw-input" ${linked ? 'checked' : ''}><span class="switch-ui" aria-hidden="true"></span></label>
    ${linked ? `<label class="check small" id="fRecUpdWrap"><input type="checkbox" id="fRecUpd" checked> לעדכן את הסכום והפרטים גם בחודשים הבאים</label>` : ''}
    <div class="sheet-actions">${!isNew ? `<button class="btn danger" id="fDel" aria-label="מחיקה">${ic('trash')}</button>` : ''}<button class="btn gold" id="fSave">${isNew ? 'הוספה' : 'שמירה'}</button></div>`);
  const drawCats = () => { $('#fCats').innerHTML = `<button type="button" class="cat-new" data-new>+ קטגוריה חדשה</button><div class="cat-add" id="fCatAdd" hidden></div>` + S.cats.filter(c => c.kind === t.kind && !c.archived).map(c => `<button type="button" data-c="${c.id}" class="${t.category_id === c.id ? 'on' : ''}" style="--c:${c.color}">${esc(c.icon)} ${esc(c.name)}</button>`).join(''); };
  const newCat = catAdder('#fCatAdd', '#fCats', () => t.kind, c => { t.category_id = c.id; drawCats(); });
  const drawRc = async () => {
    const box = $('#rcBox');
    const pick = `<button class="btn sm" id="rcCam">${ic('camera')} צילום</button><button class="btn sm" id="rcFile">${ic('clip')} קובץ / PDF</button>`;
    if (file) {
      const isImg = file.type.startsWith('image/');
      box.innerHTML = `<div class="thumb">${isImg ? `<img src="${URL.createObjectURL(file)}">` : 'PDF'}</div><div class="meta">${esc(file.name)}<div class="dim small">${(file.size / 1024 / 1024).toFixed(2)}MB · יעלה בשמירה</div></div><button class="btn sm" id="rcClear">${ic('x')}</button>`;
    } else if (t.receipt_path && !removeReceipt) {
      box.innerHTML = `<div class="thumb">${(t.receipt_type || '').startsWith('image/') ? ic('receipt') : 'PDF'}</div><div class="meta">${esc(t.receipt_name || 'קבלה')}<div class="dim small">שמורה בענן</div></div><button class="btn sm" id="rcView">צפייה</button><button class="btn sm" id="rcClear">${ic('trash')}</button>`;
    } else box.innerHTML = `<div class="meta muted">צלם את הקבלה או צרף קובץ (תמונה או PDF)</div>${pick}`;
    $('#rcCam') && ($('#rcCam').onclick = () => $('#fCam').click());
    $('#rcFile') && ($('#rcFile').onclick = () => $('#fFile').click());
    $('#rcClear') && ($('#rcClear').onclick = () => { if (file) file = null; else removeReceipt = true; drawRc(); });
    $('#rcView') && ($('#rcView').onclick = () => openReceipt(t, true));
  };
  const onFile = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; if (f.size > 25 * 1024 * 1024) return toast('הקובץ גדול מדי'); file = await compressImage(f); removeReceipt = false; drawRc(); };
  $('#fCam').onchange = onFile; $('#fFile').onchange = onFile;
  drawCats(); drawRc();
  $$('.kind-seg button').forEach(b => b.onclick = () => { t.kind = b.dataset.k; t.category_id = null; newCat.close(); $$('.kind-seg button').forEach(x => x.classList.toggle('on', x === b)); drawCats(); keepKindVisible(); });
  $('#fCats').onclick = e => { if (e.target.closest('[data-new]')) return newCat.toggle(); const b = e.target.closest('[data-c]'); if (!b) return; t.category_id = t.category_id === b.dataset.c ? null : b.dataset.c; drawCats(); };
  $$('#fScope button').forEach(b => b.onclick = () => { t.scope = b.dataset.s; $$('#fScope button').forEach(x => x.classList.toggle('on', x === b)); });
  const recHint = () => { const on = $('#fRec').checked, d = +($('#fDate').value || t.date).slice(8, 10);
    $('#fRecHint').textContent = on ? `יירשם אוטומטית ב-${d} בכל חודש${linked ? '' : ', החל מהחודש של התאריך'}` : linked ? 'כיבוי יפסיק את החזרה מהחודש הזה והלאה' : 'כבוי: תנועה חד-פעמית';
    $('#fRecUpdWrap')?.classList.toggle('hidden', !on); };
  $('#fRec').onchange = recHint; $('#fDate').onchange = recHint; recHint();
  if (isNew) setTimeout(() => { try { $('#fAmt')?.focus({ preventScroll: true }); } catch { $('#fAmt')?.focus(); } keepKindVisible(); }, 250);
  $('#fSave').onclick = async () => {
    const amount = +String($('#fAmt').value).replace(/[^\d.]/g, '');
    if (!(amount > 0)) return toast('הזן סכום'); if (!$('#fDate').value) return toast('בחר תאריך');
    const btn = $('#fSave'), label = btn.textContent; btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
    Object.assign(t, { amount: M.round2(amount), date: $('#fDate').value, title: $('#fTitle').value.trim() || null, notes: $('#fNotes').value.trim() || null, payment_method: $('#fPay').value || null });
    if (!t.id) t.id = uuid();
    const oldPath = t.receipt_path, wantRec = $('#fRec').checked;
    let newRule = null;
    try {
      if (file) Object.assign(t, await S.store.uploadReceipt(t.id, file));
      else if (removeReceipt) Object.assign(t, { receipt_path: null, receipt_name: null, receipt_type: null });
      const ruleFields = () => ({ kind: t.kind, amount: t.amount, category_id: t.category_id || null, scope: t.scope, title: (t.title || cat(t.category_id)?.name || KIND[t.kind]).slice(0, 120), day_of_month: +t.date.slice(8, 10) });
      if (wantRec && !linked) { // turn ON: new monthly rule from this entry, starting in its month
        newRule = await S.store.saveRecurring({ id: uuid(), ...ruleFields(), start_month: M.monthKey(t.date) + '-01', active: true, notes: t.notes, skip_months: [] });
        S.recurring.push(newRule); t.recurring_id = newRule.id;
      } else if (wantRec && linked) {
        let r = { ...linked };
        if ($('#fRecUpd')?.checked) r = { ...r, ...ruleFields() };
        // moved to another month: don't let the rule re-create the occurrence in the month it left
        if (M.monthKey(origDate) !== M.monthKey(t.date)) r.skip_months = [...new Set([...(r.skip_months || []), M.monthKey(origDate)])];
        if (JSON.stringify(r) !== JSON.stringify(linked)) Object.assign(linked, await S.store.saveRecurring(r));
      } else if (!wantRec && linked) t.recurring_id = null;
      const saved = await S.store.saveTransaction(t);
      if (!wantRec && linked) await stopRule(linked, t.date, t.id);
      if (oldPath && oldPath !== saved.receipt_path) S.store.deleteReceipt(oldPath).catch(() => {});
      S.txs = [saved, ...S.txs.filter(x => x.id !== saved.id)].sort((a, b) => b.date.localeCompare(a.date));
      closeSheet(); toast(savedToast(isNew ? 'נוסף ✓' : 'נשמר ✓'));
      if (wantRec) await runRecurring().catch(e => toast(errMsg(e), 5000));
      render();
    } catch (e) {
      if (file && t.receipt_path && t.receipt_path !== oldPath) S.store.deleteReceipt(t.receipt_path).catch(() => {});
      if (newRule) { S.store.deleteRecurring(newRule.id).catch(() => {}); S.recurring = S.recurring.filter(r => r.id !== newRule.id); t.recurring_id = null; }
      t.receipt_path = oldPath; btn.disabled = false; btn.textContent = label;
      toast(errMsg(e), 5000); if (e?.code === 'NOT_FOUND') { closeSheet(); refresh(false, true); }
    }
  };
  if (!isNew) $('#fDel').onclick = async () => {
    const rc = t.receipt_path ? ' והקבלה שלה' : '';
    const k = linked
      ? await ask('למחוק את התנועה' + rc + '?', 'זו תנועה שחוזרת כל חודש.', [{ k: 'one', label: 'למחוק רק את החודש הזה', cls: 'danger' }, { k: 'stop', label: 'למחוק ולהפסיק את החזרה', cls: 'danger' }])
      : await ask('למחוק את התנועה' + rc + '?', 'אי אפשר לבטל את הפעולה.', [{ k: 'one', label: 'מחיקה', cls: 'danger' }]);
    if (!k) return;
    const btn = $('#fDel'); btn.disabled = true;
    try {
      if (linked && k === 'one') { // skip this month so the rule doesn't add it back
        Object.assign(linked, await S.store.saveRecurring({ ...linked, skip_months: [...new Set([...(linked.skip_months || []), M.monthKey(origDate)])] }));
      }
      await S.store.deleteTransaction({ ...t, date: origDate });
      if (linked && k === 'stop') await stopRule(linked, origDate, t.id);
      S.txs = S.txs.filter(x => x.id !== t.id); closeSheet(); toast(savedToast('נמחק ✓')); render();
    } catch (e) {
      btn.disabled = false; toast(errMsg(e), 5000);
      if (e?.code === 'NOT_FOUND') { S.txs = S.txs.filter(x => x.id !== t.id); closeSheet(); render(); }
    }
  };
}

const savedToast = ok => (S.store.mode === 'cloud' && (S.store.status?.offline || S.store.status?.state === 'offline' || !navigator.onLine)) ? ok.replace(' ✓', '') + ' במכשיר · יישלח לענן כשהחיבור יחזור' : ok;
/** Stop a recurring rule from the month of `date` onward. Deletes the rule if nothing else uses it. */
async function stopRule(rule, date, exceptTxId) {
  const others = S.txs.filter(x => x.recurring_id === rule.id && x.id !== exceptTxId);
  const startKey = M.monthKey(rule.start_month || date);
  if (!others.length || M.monthKey(date) <= startKey) {
    await S.store.deleteRecurring(rule.id).catch(e => { if (e?.code !== 'NOT_FOUND') throw e; });
    S.recurring = S.recurring.filter(r => r.id !== rule.id);
    S.txs = S.txs.map(x => x.recurring_id === rule.id ? { ...x, recurring_id: null } : x);
  } else Object.assign(rule, await S.store.saveRecurring({ ...rule, end_month: M.addMonths(M.monthKey(date), -1) + '-01' }));
}

async function compressImage(f) {
  if (!f.type.startsWith('image/') || /heic|heif|gif|svg/i.test(f.type)) return f;
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const max = CONFIG.receiptMaxSide, sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (sc === 1 && f.size < 1.5 * 1024 * 1024) return f;
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', CONFIG.receiptJpegQuality));
    if (!blob || blob.size >= f.size) return f;
    return new File([blob], (f.name || 'receipt').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return f; }
}

async function openReceipt(t, stacked) {
  const host = stacked ? document.createElement('div') : null;
  const html = `<h2>${ic('receipt')} ${esc(t.receipt_name || 'קבלה')}<span class="sp"></span><button class="icon-btn" data-close>${ic('x')}</button></h2><div class="viewer" id="vw"><div class="empty"><span class="spin"></span></div></div>
    <div class="sheet-actions"><a class="btn gold" id="vDl" download="${esc(t.receipt_name || 'receipt')}">${ic('download')} הורדה</a></div>`;
  const ov = sheet(html, { wide: true, stacked });
  try {
    const url = await S.store.receiptUrl(t.receipt_path);
    const isImg = (t.receipt_type || '').startsWith('image/');
    $('#vw', ov).innerHTML = isImg ? `<img src="${url}" alt="קבלה">` : `<iframe src="${url}" title="קבלה"></iframe>`;
    $('#vDl', ov).href = S.store.mode === 'cloud' ? await S.store.receiptUrl(t.receipt_path, true) : url;
  } catch (e) { $('#vw', ov).innerHTML = `<div class="msg err">${esc(errMsg(e))}</div>`; }
}

// ---------------------------------------------------------------- settings
function openSettings(recovery = false) {
  const key = localStorage.getItem(GKEY) || '';
  const cloud = S.store.mode === 'cloud';
  sheet(`<h2>${ic('gear')} הגדרות<span class="sp"></span><button class="icon-btn" data-close>${ic('x')}</button></h2>
    ${recovery ? `<div class="msg ok" style="margin-bottom:12px">בחר סיסמה חדשה</div>` : ''}
    <div class="card" style="margin-bottom:12px"><h3>${ic('shield')} חשבון</h3>
      ${cloud ? `<p class="small muted">מחובר כ-<b dir="ltr">${esc(S.user.email)}</b>. הנתונים מסונכרנים ומוצפנים בתעבורה, ונגישים רק לחשבון הזה.</p>
        <div class="field" style="margin-top:10px"><label>סיסמה חדשה</label><div style="display:flex;gap:8px"><input class="inp" type="password" id="sPass" autocomplete="new-password" dir="ltr" placeholder="לפחות 8 תווים"><button class="btn" id="sPassBtn">עדכון</button></div></div>
        <button class="btn sm danger" id="sOut">${ic('logout')} התנתקות</button>`
      : `<p class="small muted">מצב תצוגה מקדימה: הנתונים נשמרים רק בדפדפן הזה, בלי ענן ובלי כניסה.</p><div class="btn-row" style="margin-top:10px"><button class="btn sm" id="sDemo">טען נתוני דוגמה</button><button class="btn sm danger" id="sWipe">מחק את כל הנתונים המקומיים</button></div>`}
    </div>
    <div class="card" style="margin-bottom:12px"><h3>${ic('spark')} טיפים חכמים (Gemini, לא חובה)</h3>
      <p class="small muted">המפתח נשמר רק בדפדפן הזה. ל-Gemini נשלחים רק סכומים מצרפיים לפי קטגוריה, בלי תיאורים, הערות או קבלות. אפשר להשתמש באותו מפתח חינמי של אפליקציית היוטיוב.</p>
      <div style="display:flex;gap:8px;margin-top:10px"><input class="inp" id="sKey" type="password" dir="ltr" placeholder="AIza…" value="${esc(key)}"><button class="btn" id="sKeyBtn">שמירה</button></div><div id="sKeyMsg"></div></div>
    <div class="card" style="margin-bottom:12px"><h3>${ic('shield')} תקרת עוסק פטור</h3>
      <div class="field"><label>תקרת מחזור שנתית (₪)</label><input class="inp" id="sCeil" inputmode="numeric" value="${S.settings.turnoverCeiling || CONFIG.turnover.ceiling2026}"></div>
      <p class="src">ברירת המחדל ל-2026: ${fmtR(CONFIG.turnover.ceiling2026)}, לפי <a href="${CONFIG.turnover.sourceUrl}" target="_blank" rel="noopener">${esc(CONFIG.turnover.sourceLabel)}</a>. הסכום מתעדכן בינואר בכל שנה, אז כדאי לעדכן כאן כשמתפרסם הסכום ל-2027.</p>
      <button class="btn sm" id="sCeilBtn">שמירה</button></div>
    <div class="card" style="margin-bottom:12px"><h3>${ic('doc')} פרטי העסק בדוחות</h3>
      <div class="field"><label>שם העסק (מופיע בכותרת דוחות ה-PDF)</label><div style="display:flex;gap:8px"><input class="inp" id="sBiz" maxlength="60" value="${esc(S.settings.businessName || 'Studio Image')}"><button class="btn" id="sBizBtn">שמירה</button></div></div></div>
    <div class="card"><h3>${ic('tag')} קטגוריות</h3><p class="small muted">הוספה, שינוי שם, צבע ואייקון.</p><button class="btn sm" id="sCats" style="margin-top:8px">ניהול קטגוריות</button></div>`);
  if (cloud) {
    $('#sOut').onclick = async () => { const n = S.store.status?.pending || 0; if (n && await ask('יש ' + n + ' שינויים שעוד לא נשמרו בענן', 'התנתקות עכשיו תמחק אותם מהמכשיר. כדאי לחכות שהחיבור יחזור.', [{ k: 'out', label: 'להתנתק בכל זאת', cls: 'danger' }]) !== 'out') return; await S.store.signOut(); S.loaded = false; closeSheet(); location.reload(); };
    $('#sPassBtn').onclick = async () => { const p = $('#sPass').value; if (p.length < 8) return toast('לפחות 8 תווים'); try { await S.store.setPassword(p); $('#sPass').value = ''; toast('הסיסמה עודכנה ✓'); } catch (e) { toast(errMsg(e)); } };
  } else {
    $('#sDemo').onclick = async () => { if (S.txs.length && await ask('להוסיף נתוני דוגמה?', 'הם יתווספו לנתונים הקיימים.') !== 'ok') return; await loadSample(); closeSheet(); render(); toast('נטענו נתוני דוגמה'); };
    $('#sWipe').onclick = async () => { if (await ask('למחוק את כל הנתונים המקומיים?', '', [{ k: 'del', label: 'מחיקה', cls: 'danger' }]) !== 'del') return; await S.store.wipe(); location.reload(); };
  }
  $('#sKeyBtn').onclick = async () => {
    const k = $('#sKey').value.trim(); const m = $('#sKeyMsg');
    if (!k) { localStorage.removeItem(GKEY); m.innerHTML = '<div class="msg ok">המפתח הוסר</div>'; return; }
    m.innerHTML = '<div class="msg ok"><span class="spin"></span> בודק…</div>';
    try { if (await checkKey(k)) { localStorage.setItem(GKEY, k); m.innerHTML = '<div class="msg ok">המפתח תקין ונשמר ✓</div>'; render(); } else m.innerHTML = '<div class="msg err">המפתח לא תקין</div>'; }
    catch { localStorage.setItem(GKEY, k); m.innerHTML = '<div class="msg ok">נשמר (לא הצלחתי לבדוק כרגע, אין חיבור)</div>'; }
  };
  $('#sCeilBtn').onclick = async () => { const v = +$('#sCeil').value.replace(/[^\d.]/g, ''); if (!(v > 0)) return toast('סכום לא תקין'); S.settings = { ...S.settings, turnoverCeiling: v }; try { await S.store.saveSettings(S.settings); toast('נשמר ✓'); render(); } catch (e) { toast(errMsg(e)); } };
  $('#sBizBtn').onclick = async () => { const v = $('#sBiz').value.trim().slice(0, 60) || 'Studio Image'; S.settings = { ...S.settings, businessName: v }; try { await S.store.saveSettings(S.settings); toast('נשמר ✓'); } catch (e) { toast(errMsg(e)); } };
  $('#sCats').onclick = () => openCategories();
}
const PALETTE = ['#d4af6a', '#5fd39a', '#7aa7ff', '#ff8a91', '#f1b649', '#c38bff', '#4fd1d9', '#ff9f5a', '#9be7c0', '#e9a3c9', '#a3b6c9', '#b08d57'];
// ---- user-made categories ------------------------------------------------------------------------
const catKey = n => String(n || '').replace(/\s+/g, ' ').trim().toLowerCase();
/** Create a category for the current user (cloud + offline outbox through the store). Never makes a duplicate of
 *  (kind, name): an existing one is returned as-is, an archived one is restored. -> { cat, status: 'new' | 'exists' | 'restored' } or null for an empty name. */
async function addCustomCategory(rawName, kind) {
  const name = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) return null;
  const ex = S.cats.find(c => c.kind === kind && catKey(c.name) === catKey(name));
  if (ex) {
    if (!ex.archived) return { cat: ex, status: 'exists' };
    Object.assign(ex, await S.store.saveCategory({ ...ex, archived: false }));
    return { cat: ex, status: 'restored' };
  }
  const sort = S.cats.filter(c => c.kind === kind).reduce((m, c) => Math.max(m, c.sort || 0), -1) + 1;
  const c = await S.store.saveCategory({ id: uuid(), name, kind, color: PALETTE[S.cats.length % PALETTE.length], icon: '•', sort });
  S.cats.push(c);
  return { cat: c, status: 'new' };
}
function catStatus(r) {
  const n = r.cat.name;
  return r.status === 'new' ? `הקטגוריה "${n}" נוספה ונשמרה ✓` : r.status === 'restored' ? `הקטגוריה "${n}" הייתה מוסתרת – שחזרתי ובחרתי אותה` : `הקטגוריה "${n}" כבר קיימת – בחרתי אותה`;
}
function showCatStatus(host, r) {
  host = host || $('.sheet-body .cat-add');
  if (!host || !r) return;
  const text = catStatus(r);
  host.hidden = false;
  host.innerHTML = `<div class="cat-add-msg ok" role="status">${esc(text)}</div>`;
  clearTimeout(host._t);
  host._t = setTimeout(() => { if (host.querySelector('.cat-add-msg.ok')?.textContent === text) { host.hidden = true; host.innerHTML = ''; } }, 3200);
}
/** If iOS/WebKit scrolled the focused field, pull the income/expense switch back into view. */
function keepKindVisible(body) {
  body = body || $('.sheet-body');
  const keep = body?.querySelector('.kind-seg'); if (!body || !keep) return;
  const gap = keep.getBoundingClientRect().top - body.getBoundingClientRect().top;
  if (gap < -0.5) body.scrollTop += gap;
}
/** Scroll `el` into the sheet body only if it is clipped by the footer. Never hides the income/expense switch. */
function revealInSheet(el) {
  const body = el.closest?.('.sheet-body'); if (!body) return;
  const foot = body.parentElement.querySelector(':scope > .sheet-actions');
  const keep = body.querySelector('.kind-seg');
  const br = body.getBoundingClientRect(), floor = foot ? foot.getBoundingClientRect().top : br.bottom, r = el.getBoundingClientRect();
  if (r.top >= br.top - 1 && r.bottom <= floor + 1) { keepKindVisible(body); return; }
  let delta = r.bottom > floor ? r.bottom - floor + 8 : (r.top < br.top ? r.top - br.top - 8 : 0);
  if (keep && delta > 0) {
    const room = keep.getBoundingClientRect().top - br.top;
    if (room <= 0.5) { keepKindVisible(body); return; }
    delta = Math.min(delta, room);
  }
  if (Math.abs(delta) > 1) body.scrollTop += delta;
  keepKindVisible(body);
}
/** Inline "new category" input (name + confirm / cancel) rendered into `host`; no native prompt. */
function catInput(host, getKind, { onDone, onCancel }) {
  host.hidden = false;
  host.innerHTML = `<div class="cat-add-row"><input class="inp" maxlength="60" placeholder="שם הקטגוריה החדשה" autocomplete="off" enterkeyhint="done" aria-label="שם הקטגוריה החדשה"><button type="button" class="btn gold sm" data-ok>הוספה</button><button type="button" class="btn sm" data-no aria-label="ביטול">✕</button></div><div class="cat-add-msg small" role="status"></div>`;
  const inp = host.querySelector('input'), msg = host.querySelector('.cat-add-msg'), ok = host.querySelector('[data-ok]');
  let busy = false;
  const confirm = async () => {
    if (busy) return;
    if (!inp.value.trim()) { msg.textContent = 'הזן שם לקטגוריה'; try { inp.focus({ preventScroll: true }); } catch { inp.focus(); } return; }
    busy = true; ok.disabled = true;
    try { const r = await addCustomCategory(inp.value, getKind()); if (r) onDone(r); }
    catch (e) { msg.textContent = errMsg(e); busy = false; ok.disabled = false; }
  };
  ok.onclick = confirm; host.querySelector('[data-no]').onclick = onCancel;
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); confirm(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } };
  inp.oninput = () => { msg.textContent = ''; };
  const body = host.closest('.sheet-body');
  const top = body ? body.scrollTop : 0;
  try { inp.focus({ preventScroll: true }); } catch { try { inp.focus(); } catch { } }
  if (body) body.scrollTop = top;
  keepKindVisible(body);
  const clamp = () => { if (body) body.scrollTop = Math.min(body.scrollTop, top); keepKindVisible(body); };
  setTimeout(() => { clamp(); revealInSheet(host); }, 0);
  setTimeout(clamp, 80);
  setTimeout(clamp, 250);
}
/** Wires the "+ קטגוריה חדשה" chip of a category picker: toggle() opens / closes the inline input, close() on kind change. */
function catAdder(addSel, chipsSel, getKind, onPick) {
  const host = () => $(addSel);
  const mark = on => $(chipsSel)?.querySelector('[data-new]')?.classList.toggle('open', on);
  const close = () => { const h = host(); if (!h) return; h.hidden = true; h.innerHTML = ''; mark(false); };
  const open = () => { catInput(host(), getKind, { onDone: r => { close(); onPick(r.cat); showCatStatus(host(), r); }, onCancel: close }); mark(true); };
  return { close, toggle: () => host().hidden ? open() : close() };
}
function openCategories() {
  const draw = () => sheet(`<h2>${ic('tag')} קטגוריות<span class="sp"></span><button class="icon-btn" data-close>${ic('x')}</button></h2>
    ${['expense', 'income'].map(k => `<div class="lbl2" style="margin-top:8px">${k === 'expense' ? 'הוצאות' : 'הכנסות'}</div>${S.cats.filter(c => c.kind === k).map(c => `<div class="row-item" style="${c.archived ? 'opacity:.45' : ''}">
      <input class="inp" style="width:52px;text-align:center;padding:0" maxlength="4" data-ci="${c.id}" value="${esc(c.icon)}">
      <input class="inp" data-cn="${c.id}" value="${esc(c.name)}"><input type="color" data-cc="${c.id}" value="${c.color}" style="width:42px;height:42px;border:0;background:none">
      <button class="btn sm" data-ca="${c.id}">${c.archived ? 'החזר' : 'הסתר'}</button></div>`).join('')}
      <button class="btn sm" data-add="${k}" style="margin-top:8px">${ic('plus')} קטגוריה חדשה</button><div class="cat-add" hidden></div>`).join('')}
    <div class="sheet-actions"><button class="btn gold" id="cSave">שמירה</button></div>`);
  draw();
  /** Saves name / icon / colour edits typed into the rows (also before the list is redrawn, so nothing typed is lost). */
  const flushEdits = async () => {
    for (const c of S.cats) {
      const ne = $(`[data-cn="${c.id}"]`); if (!ne) continue;
      const n = ne.value.trim(), i = $(`[data-ci="${c.id}"]`).value.trim() || '•', col = $(`[data-cc="${c.id}"]`).value;
      if (n && (n !== c.name || i !== c.icon || col !== c.color)) Object.assign(c, await S.store.saveCategory({ ...c, name: n, icon: i, color: col }));
    }
  };
  const bind = () => {
    $$('[data-add]').forEach(b => b.onclick = () => {
      const k = b.dataset.add, host = b.nextElementSibling;
      const close = () => { host.hidden = true; host.innerHTML = ''; b.hidden = false; };
      b.hidden = true;
      catInput(host, () => k, { onDone: async (r) => { try { await flushEdits(); } catch (e) { toast(errMsg(e)); } draw(); bind(); const h = document.querySelector(`[data-add="${k}"]`)?.nextElementSibling; if (r && h) showCatStatus(h, r); }, onCancel: close });
    });
    $$('[data-ca]').forEach(b => b.onclick = async () => { const c = cat(b.dataset.ca); try { await flushEdits(); Object.assign(c, await S.store.saveCategory({ ...c, archived: !c.archived })); draw(); bind(); } catch (e) { toast(errMsg(e)); } });
    $('#cSave').onclick = async () => {
      try { await flushEdits(); closeSheet(); toast('נשמר ✓'); render(); } catch (e) { toast(errMsg(e)); }
    };
  };
  bind();
}
async function loadSample() {
  const { cats, txs, recurring, goals, sentries } = sampleData(S.cats, M.todayStr());
  for (const c of cats) await S.store.saveCategory(c);
  for (const g of goals || []) await S.store.saveGoal(g);
  for (const e of sentries || []) await S.store.saveSavingsEntry(e);
  for (const r of recurring) await S.store.saveRecurring(r);
  for (const t of txs) await S.store.saveTransaction(t);
  await loadAll(); await runRecurring();
}

// ---------------------------------------------------------------- sheet
function sheet(html, { wide, stacked } = {}) {
  if (!stacked) closeSheet();
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="grab"></div><div class="sheet-body">${html}</div></div>`;
  const sh = ov.querySelector('.sheet'), body = ov.querySelector('.sheet-body');
  const title = body.querySelector(':scope > h2'), actions = body.querySelector('.sheet-actions');
  const head = document.createElement('div'); head.className = 'sheet-head';
  head.append(sh.querySelector('.grab')); if (title) head.append(title);
  sh.insertBefore(head, body);
  if (actions) sh.appendChild(actions);   // footer sits below the scroller, never over the chips
  sh.scrollTo = (...a) => body.scrollTo(...a); // older helpers that scrolled .sheet still work
  ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-close]')) ov.remove(); });
  $('#host').appendChild(ov); document.body.style.overflow = 'hidden';
  const clampKind = () => keepKindVisible(body);
  requestAnimationFrame(clampKind);
  sh.addEventListener('animationend', clampKind, { once: true });

  $$('body > .toast').forEach(t => t.remove()); // stale toasts from a just-closed sheet shouldn't cover the new form
  new MutationObserver(() => { if (!$('.overlay')) document.body.style.overflow = ''; }).observe($('#host'), { childList: true });
  return ov;
}
/** In-app confirm dialog. buttons: [{ k, label, cls }]. Resolves with the chosen k, or null if dismissed. */
function ask(title, text, buttons = [{ k: 'ok', label: 'אישור', cls: 'gold' }]) {
  return new Promise(res => {
    const ov = document.createElement('div'); ov.className = 'overlay ask-ov';
    ov.innerHTML = `<div class="sheet ask" role="alertdialog" aria-modal="true"><h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ''}
      <div class="ask-btns">${buttons.map(b => `<button class="btn ${b.cls || ''}" data-ask="${b.k}">${esc(b.label)}</button>`).join('')}<button class="btn" data-ask="">ביטול</button></div></div>`;
    const done = k => { ov.remove(); res(k || null); };
    ov.addEventListener('click', e => { if (e.target === ov) return done(null); const b = e.target.closest('[data-ask]'); if (b) done(b.dataset.ask); });
    document.body.appendChild(ov);
  });
}
function closeSheet() { $('#host').innerHTML = ''; document.body.style.overflow = ''; $$('.toast.toast-in-sheet').forEach(t => t.remove()); }
addEventListener('keydown', e => { if (e.key === 'Escape') { const a = $('.ask-ov'); if (a) return a.querySelector('[data-ask=""]').click(); const o = $$('#host .overlay').pop(); o?.remove(); } });

// ---------------------------------------------------------------- view bindings
function bindView() {
  $$('#app [data-view]').forEach(el => el.onclick = () => { S.view = el.dataset.view; renderNav(); render(); scrollTo({ top: 0, behavior: 'smooth' }); });
  $$('[data-pie]').forEach(b => b.onclick = () => { S.pieKind = b.dataset.pie; render(); });
  $('#aiSetup') && ($('#aiSetup').onclick = () => openSettings());
  $('#aiBtn') && ($('#aiBtn').onclick = async () => {
    const b = $('#aiBtn'); b.disabled = true; $('#aiStatus').innerHTML = '<span class="spin"></span> Gemini מנתח את הנתונים…';
    try { S.ai = await aiTips(localStorage.getItem(GKEY), aggregatesForAI(S)); render(); }
    catch (e) { $('#aiStatus').textContent = errMsg(e) + '. הטיפים הרגילים ממשיכים לעבוד.'; b.disabled = false; }
  });
  $$('[data-tx]').forEach(b => b.onclick = () => {
    const id = b.dataset.tx; const t = S.txs.find(x => x.id === id);
    if (t) return openTxForm(t);
    const p = M.plannedFor(S.recurring, S.txs, S.month).find(x => x.id === id);
    if (p) openRecForm(S.recurring.find(r => r.id === p.recurring_id));
  });
  if ($('#q')) {
    let tm; $('#q').oninput = e => { clearTimeout(tm); tm = setTimeout(() => { S.filters.q = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); }, 200); };
    $$('[data-f]').forEach(b => b.onclick = () => { S.filters[b.dataset.f] = b.dataset.v; render(); });
    $('#fCat').onchange = e => { S.filters.cat = e.target.value; render(); };
  }
  $('#svAddGoal') && ($('#svAddGoal').onclick = () => openGoalForm());
  $('#svAddEntry') && ($('#svAddEntry').onclick = () => openEntryForm());
  $$('[data-tpl]').forEach(b => b.onclick = () => openGoalForm(null, SV.GOAL_TEMPLATES[+b.dataset.tpl]));
  $$('[data-gedit]').forEach(b => b.onclick = () => openGoalForm(goalOf(b.dataset.gedit)));
  $$('[data-goal]').forEach(c => c.onclick = ev => { if (!ev.target.closest('button')) openGoalForm(goalOf(c.dataset.goal)); });
  $$('[data-sdep]').forEach(b => b.onclick = () => openEntryForm(null, { goal_id: b.dataset.sdep, kind: 'deposit' }));
  $$('[data-swd]').forEach(b => b.onclick = () => openEntryForm(null, { goal_id: b.dataset.swd, kind: 'withdrawal' }));
  $$('[data-svf]').forEach(b => b.onclick = () => { S.svGoal = b.dataset.svf; render(); });
  $$('[data-sent]').forEach(b => b.onclick = () => { const e = S.sentries.find(x => x.id === b.dataset.sent); if (e) return openEntryForm(e); const g = goalOf(b.dataset.sent.split('-').slice(1, 6).join('-')); if (g) openGoalForm(g); });
  $('#editBudgets') && ($('#editBudgets').onclick = openBudgetEditor);
  $('#addRec') && ($('#addRec').onclick = () => openRecForm());
  $$('[data-rec]').forEach(el => el.onclick = () => openRecForm(S.recurring.find(r => r.id === el.dataset.rec)));
  $$('[data-toggle]').forEach(b => b.onclick = async () => { const r = S.recurring.find(x => x.id === b.dataset.toggle); try { Object.assign(r, await S.store.saveRecurring({ ...r, active: !r.active })); if (r.active) await runRecurring(); render(); } catch (e) { toast(errMsg(e)); } });
  $$('[data-rp]').forEach(b => b.onclick = async () => {
    const sel0 = reportSelection(), { list, period, name } = sel0; const msg = $('#rpMsg');
    const savOnly = b.dataset.rp === 'pdf' && SV.entriesInRange(S.goals, S.sentries, { from: sel0.from, to: sel0.to, scope: sel0.scope }).length;
    if (!list.length && !savOnly) return msg.textContent = 'אין תנועות בתקופה שנבחרה';
    msg.innerHTML = '<span class="spin"></span> מכין…';
    try {
      const k = b.dataset.rp;
      if (k === 'csv') exportCSV(list, S.cats, name);
      if (k === 'xlsx') await exportXLSX(list, S.cats, name, savingsFor(sel0));
      if (k === 'zip') await exportReceiptsZip(list, S.store, name, (i, n) => msg.textContent = `מוריד קבלות ${i}/${n}…`);
      if (k === 'pdf') { msg.textContent = ''; return openReportViewer(reportSelection(), name); }
      msg.textContent = `מוכן ✓ (${list.length} תנועות)`;
    } catch (e) { msg.textContent = errMsg(e); }
  });
}

// ---------------------------------------------------------------- report viewer (PDF)
// Pages are drawn by the app itself (js/report.js) and turned into a real PDF file (js/pdf.js): no print dialog,
// so it behaves the same on a Mac, an iPhone, Android and the installed home-screen app.
async function openReportViewer(sel, name) {
  closeSheet();
  const withRc = sel.list.some(t => t.receipt_path), inclRc = withRc && $('#rpRc')?.checked !== false;
  const info = describeReport({ periodKey: sel.periodKey, month: S.month, scope: sel.scope, list: sel.list });
  const ov = document.createElement('div'); ov.className = 'overlay rv';
  ov.innerHTML = `<div class="rv-box" role="dialog" aria-modal="true"><div class="rv-bar"><button class="icon-btn" data-close aria-label="סגירה">${ic('x')}</button>
    <div class="rv-t"><b>${esc(info.title)} · ${esc(info.period)}</b><span id="rvSt" aria-live="polite">מכין את הדוח…</span></div>
    <div class="rv-act"><button class="btn gold" id="rvDl" disabled>${ic('download')} <span>הורדת PDF</span></button><button class="btn" id="rvOpen" hidden>${ic('doc')} פתיחה</button><button class="btn" id="rvPrint" hidden>${ic('print')} הדפסה</button></div></div>
    <div class="rv-pages" id="rvPages"><div class="rv-load"><span class="spin"></span></div></div></div>`;
  const build = document.createElement('div'); build.id = 'rpBuild'; build.setAttribute('aria-hidden', 'true');
  let urls = [], pdfUrl = null;
  ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-close]')) ov.remove(); });
  $('#host').appendChild(ov); document.body.appendChild(build); document.body.style.overflow = 'hidden';
  const mo = new MutationObserver(() => { if (!ov.isConnected) { mo.disconnect(); build.remove(); urls.forEach(u => URL.revokeObjectURL(u)); if (pdfUrl) URL.revokeObjectURL(pdfUrl); $('#printArea').innerHTML = ''; if (!$('.overlay')) document.body.style.overflow = ''; } });
  mo.observe($('#host'), { childList: true });
  const st = t => { const el = $('#rvSt', ov); if (el) el.textContent = t; };
  try {
    // receipts: fetch + shrink (only when they are going into the appendix)
    const receipts = new Map();
    if (inclRc) { const l = sel.list.filter(t => t.receipt_path); let i = 0; for (const t of l) { st(`טוען קבלות ${++i}/${l.length}…`); try { receipts.set(t.id, await receiptToSrc(await S.store.receiptBlob(t.receipt_path))); } catch { receipts.set(t.id, null); } } }
    // osek patur: calendar-year turnover for the year(s) the report touches (from ALL entries, not just this period)
    const ceil = +S.settings.turnoverCeiling || CONFIG.turnover.ceiling2026;
    const years = sel.periodKey === 'all' ? [...new Set(sel.list.map(t => t.date.slice(0, 4)))].sort() : [S.month.slice(0, 4)];
    const turnovers = sel.scope === 'personal' ? [] : years.map(y => M.turnover(S.txs, +y, ceil)).filter(t => t.ytd > 0);
    st('מעצב את העמודים…');
    if (document.fonts?.load) await Promise.all(['400 14px Heebo', '600 14px Heebo', '700 14px Heebo', '800 14px Heebo'].map(f => document.fonts.load(f, 'אבג abc 123').catch(() => {})));
    await document.fonts?.ready;
    const pages = await buildReport({ host: build, list: sel.list, cats: S.cats, fmt, business: S.settings.businessName || 'Studio Image', owner: S.store.mode === 'cloud' ? S.user.email : '', info, turnovers, receipts, includeReceipts: inclRc, savings: savingsFor(sel), today: M.todayStr() });
    const box = $('#rvPages', ov); box.innerHTML = '';
    const imgs = await renderPages(pages, { scale: isMobile() ? 1.8 : 2, onPage: (pg, i, n) => { urls.push(pg.url); st(`מצייר עמוד ${i + 1} מתוך ${n}…`); const im = new Image(); im.src = pg.url; im.alt = `עמוד ${i + 1} מתוך ${n}`; im.className = 'rv-pg'; box.appendChild(im); } });
    build.remove();
    st('יוצר קובץ PDF…');
    const blob = await imagesToPdf(imgs, { title: `${info.title} ${info.period}` });
    pdfUrl = URL.createObjectURL(blob);
    S.lastReport = { pages: imgs.length, bytes: blob.size, name };
    st(`מוכן ✓ · ${imgs.length === 1 ? 'עמוד אחד' : imgs.length + ' עמודים'} · ${(blob.size / 1048576).toFixed(1)}MB`);
    const dl = $('#rvDl', ov); dl.disabled = false;
    dl.onclick = async () => { const r = await deliverPdf(blob, name); if (r === 'shared') toast('נשלח ✓'); else if (r === 'downloaded') toast(isIOS() ? 'הקובץ נשמר. אפשר למצוא אותו בהורדות / בקבצים' : 'ה-PDF ירד למחשב'); };
    if (!isStandalone()) { const op = $('#rvOpen', ov); op.hidden = false; op.onclick = () => { if (!window.open(pdfUrl, '_blank', 'noopener')) toast('הדפדפן חסם את החלון. השתמש בהורדה'); }; }
    if (!isMobile()) { const pr = $('#rvPrint', ov); pr.hidden = false; pr.onclick = () => { $('#printArea').innerHTML = imgs.map(p => `<img class="pp" src="${p.url}" alt="">`).join(''); setTimeout(() => window.print(), 50); }; }
  } catch (e) {
    console.error('report', e); build.remove();
    $('#rvPages', ov).innerHTML = `<div class="rv-err"><b>לא הצלחנו להכין את הדוח</b><span>${esc(errMsg(e))}</span><button class="btn gold" id="rvRetry">נסה שוב</button></div>`;
    st('שגיאה'); $('#rvRetry', ov).onclick = () => { ov.remove(); setTimeout(() => openReportViewer(reportSelection(), name), 50); };
  }
}

boot();
