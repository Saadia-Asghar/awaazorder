// Awaaz Order — dashboard (no build step, plain ES modules). Urdu (RTL) and English.
import { UR, STATE_KEYS } from './i18n.js';
import { bars, hbar, track, initTips } from '/charts.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = n => 'Rs ' + Math.round(Number(n) || 0).toLocaleString('en-US');

// ---------------- language ----------------
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return store._m?.[k] ?? null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { (store._m ||= {})[k] = v; } }
};
let lang = store.get('awaazLang') || '';
const t = (key, vars) => {
  let s = lang === 'ur' ? (UR[key] ?? key) : key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
};
function applyLang() {
  document.documentElement.lang = lang === 'ur' ? 'ur' : 'en';
  document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr';
  document.body.classList.toggle('ur', lang === 'ur');
  $$('[data-t]').forEach(el => (el.textContent = t(el.dataset.t)));
  $('#langBtn').textContent = lang === 'ur' ? 'English' : 'اردو';
}
function setLang(l) { lang = l; store.set('awaazLang', l); applyLang(); }

const UNITS = () => [['carton', lang === 'ur' ? 'پیٹی / کارٹن' : 'peti / carton'], ['darjan', lang === 'ur' ? 'درجن (۱۲)' : 'darjan (12)'], ['dabba', lang === 'ur' ? 'ڈبہ' : 'dabba'], ['piece', lang === 'ur' ? 'عدد / پیکٹ' : 'piece / packet'], ['kg', 'kg'], ['litre', lang === 'ur' ? 'لیٹر' : 'litre']];
const WAITING = ['received', 'transcribing', 'parsed', 'needs_review'];
const SAMPLES = [
  'Haji sahib, do peti Tapal Danedar, aik carton Surf bara, teen darjan Lifebuoy, aur Dalda paanch kilo bhej do',
  'Assalam o alaikum bhai, 2 carton Olpers, 5 packet Shan biryani masala aur 10 kilo cheeni kal subah bhej dena',
  'حاجی صاحب، دو پیٹی ٹپال دانے دار، ایک کارٹن سرف بڑا، تین درجن لائف بوائے',
  'tapal chota 3 darjan, sufi tail 5 litre do botal, rio biscuit 2 peti',
  'tang 2 dabbe rooh afza 6 botal knorr noodles 1 peti aur pepsi dedh darjan'
];
const LOGO = (size = 40) => `<svg class="logo-svg" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="lg${size}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F4A25F"/><stop offset="1" stop-color="#EC802B"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#lg${size})"/><path d="M15 16h34a7 7 0 0 1 7 7v15a7 7 0 0 1-7 7H31l-10 8v-8h-6a7 7 0 0 1-7-7V23a7 7 0 0 1 7-7z" fill="#FBF5EB"/><g stroke="#3A2112" stroke-width="3.6" stroke-linecap="round"><path d="M21 28.5v5M27.5 24.5v13M34 26.5v9M40.5 22.5v17"/></g><circle cx="50" cy="16" r="9.5" fill="#EDC55B" stroke="#FBF5EB" stroke-width="2.5"/><path d="M45.8 16.2l2.9 2.9 5.2-5.6" stroke="#3A2112" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

let cfg = {}, products = [], retailers = [], productById = {}, me = null;
let pollTimer = null, currentView = null, loggedIn = false, badgeTimers = [];

// ---------------- session & API ----------------
const getToken = () => store.get('awaazToken') || '';
const setToken = v => store.set('awaazToken', v || null);
async function api(path, opts = {}) {
  const init = { ...opts, headers: { ...(opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}), ...(opts.headers || {}) } };
  if (init.body && typeof init.body === 'object' && !(init.body instanceof FormData)) init.body = JSON.stringify(init.body);
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.authRequired) {
    endSession();
    if (!['home', 'auth'].includes(currentView)) location.hash = '#/auth/signin';
    throw new Error(t('Please sign in'));
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
function toast(msg, ms = 2600) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (el.hidden = true), ms);
}
function confirmDialog(title, bodyHtml, okText = 'OK') {
  const d = $('#confirmDialog');
  $('#dlgTitle').textContent = title; $('#dlgBody').innerHTML = bodyHtml; $('#dlgOk').textContent = okText; $('#dlgCancel').textContent = t('Cancel');
  d.showModal();
  return new Promise(r => d.addEventListener('close', () => r(d.returnValue === 'ok'), { once: true }));
}
function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return t('just now');
  if (s < 3600) return `${Math.floor(s / 60)} ${t('min ago')}`;
  if (s < 86400) return `${Math.floor(s / 3600)} ${t('hours ago')}`;
  return new Date(iso).toLocaleDateString();
}
function bindFlips() {
  $$('.flip').forEach(f => {
    f.querySelector('.flip-front').addEventListener('click', () => f.classList.toggle('on'));
    f.querySelector('.flip-back').addEventListener('click', e => { if (!e.target.closest('a, button')) f.classList.remove('on'); });
  });
}
const stateLabel = st => t(STATE_KEYS[st] || st);
const stateChip = st => `<span class="state ${st}">${esc(stateLabel(st))}</span>`;
const srcIcon = src => src === 'whatsapp'
  ? '<span class="src" title="WhatsApp"><svg viewBox="0 0 24 24" fill="#25d366"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z"/></svg>WhatsApp</span>'
  : src === 'web-audio' ? `<span class="src"><i class="icon-microphone" aria-hidden="true"></i> ${t('Web voice')}</span>` : `<span class="src"><i class="icon-pencil" aria-hidden="true"></i> ${t('Typed')}</span>`;

// WhatsApp click-to-chat: opens the owner's own WhatsApp (app on phone, WhatsApp Web on computer) with the message typed in.
const waLink = (phone, text = '') => `https://wa.me/${String(phone || '').replace(/\D/g, '')}${text ? '?text=' + encodeURIComponent(text) : ''}`;
const WA_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.8s.7-2 .9-2.3c.3-.3.6-.3.7-.3h.6c.2 0 .4 0 .6.5l.8 2c.1.2.1.3 0 .5l-.4.6-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1.1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.2.1.7-.1 1.3z"/></svg>';
const waButton = (phone, text, attrs = '') => `<a class="btn wa-btn" href="${esc(waLink(phone, text))}" target="_blank" rel="noopener" ${attrs}>${WA_ICON}<span>${t('Send on WhatsApp')}</span></a>`;
function openWhatsApp(phone, text) {
  const w = window.open(waLink(phone, text), '_blank'); // no 'noopener' flag: with it, open() always returns null
  if (w) { try { w.opener = null; } catch {} } else confirmDialog(t('Open WhatsApp'), `<p class="small">${t('Your browser blocked the new tab. Tap the button to open WhatsApp.')}</p>${waButton(phone, text)}`, t('Close'));
}

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
async function loadRefs() {
  [products, retailers, me] = await Promise.all([api('/api/products'), api('/api/retailers'), api('/api/me')]);
  productById = Object.fromEntries(products.map(p => [p.id, p]));
  $('#bizName').textContent = me.business + (me.demo ? `, ${t('Demo shop')}` : '');
  const m = (on, label, title) => `<span class="mode ${on ? 'on' : ''}" title="${esc(title)}">${label}${on ? '' : ' off'}</span>`;
  $('#modes').innerHTML = (cfg.transcribe ? m(true, 'Transcribe', `Amazon Transcribe (${cfg.transcribeLanguage})`) : m(Boolean(SR), 'Speech', 'Speech-to-text in Chrome (ur-PK / hi-IN)'))
    + m(cfg.s3, 'S3', 'Voice notes stored in Amazon S3') + (cfg.runtime === 'lambda' ? m(true, 'Lambda', 'Running on AWS Lambda') : '') + m(cfg.bedrock, 'Bedrock', cfg.bedrockModel || 'Bedrock off: rule parser')
    + m(cfg.store === 'dynamo', 'DynamoDB', `store: ${cfg.store}`) + m(cfg.twilio, 'WhatsApp', cfg.twilio ? 'Twilio sandbox connected' : 'Twilio off: messages simulated');
  $('#demoBar').hidden = !me.demo;
}
async function refreshProducts() { products = await api('/api/products'); productById = Object.fromEntries(products.map(p => [p.id, p])); }

async function enterApp() {
  await loadRefs();
  loggedIn = true;
  badgeTimers.forEach(clearInterval);
  updateBadge(); updateGrowthBadge();
  badgeTimers = [setInterval(updateBadge, 5000), setInterval(updateGrowthBadge, 30000)];
}
function endSession() {
  setToken(''); loggedIn = false; me = null; badgeTimers.forEach(clearInterval); badgeTimers = [];
  $('#demoBar').hidden = true;
}
function logout() { endSession(); location.hash = '#/home'; }
async function startDemo() {
  const s = await api('/api/auth/demo', { method: 'POST' });
  setToken(s.token); await enterApp(); location.hash = '#/inbox';
}

// ---------------- router ----------------
function setTab(tab) { $$('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab)); }
async function route() {
  clearInterval(pollTimer); pollTimer = null;
  const signedIn = Boolean(getToken());
  const [, view, arg] = (location.hash || (signedIn ? '#/inbox' : '#/home')).split('/');
  currentView = view;
  window.scrollTo(0, 0);
  const isPublic = view === 'home' || view === 'auth';
  document.body.classList.toggle('public', isPublic);
  if (!isPublic && !signedIn) { location.hash = '#/auth/signin'; return; }
  try {
    if (!isPublic && !loggedIn) await enterApp();
    if (!isPublic && me?.needsSetup && view !== 'start') { location.hash = '#/start'; return; }
    document.body.classList.toggle('setup', view === 'start');
    if (view === 'home') await renderHome();
    else if (view === 'start') await renderStart();
    else if (view === 'auth') await renderAuth(arg === 'signup' ? 'signup' : 'signin');
    else if (view === 'order') { setTab('inbox'); await renderOrder(decodeURIComponent(arg)); }
    else if (view === 'new') { setTab('new'); await renderNew(); }
    else if (view === 'picklist') { setTab('picklist'); await renderPicklist(arg ? decodeURIComponent(arg) : ''); }
    else if (view === 'catalog') { setTab('catalog'); await renderCatalog(); }
    else if (view === 'today') { setTab('today'); await renderToday(); }
    else if (view === 'retailer') { setTab('today'); await renderRetailer(decodeURIComponent(arg)); }
    else if (view === 'growth') { setTab('growth'); await renderGrowth(); }
    else { setTab('inbox'); await renderInbox(arg || 'waiting'); }
  } catch (e) {
    if (!isPublic && !getToken()) return;
    app.innerHTML = `<div class="banner err">${esc(e.message)}</div>`;
  }
}
window.addEventListener('hashchange', route);

async function updateBadge() {
  try { const s = await api('/api/stats'); const b = $('#waitBadge'); b.hidden = !s.waiting; b.textContent = s.waiting; return s; } catch { return null; }
}

// ---------------- splash & language ----------------
function showSplash() {
  return new Promise(resolve => {
    const sp = $('#splash');
    sp.innerHTML = `<div class="splash-logo">${LOGO(96)}<div class="splash-name">Awaaz Order</div><div class="splash-ur">آواز آرڈر</div></div>`;
    sp.hidden = false;
    setTimeout(() => {
      if (lang) { sp.classList.add('fade'); setTimeout(() => { sp.hidden = true; sp.classList.remove('fade'); resolve(); }, 350); return; }
      sp.innerHTML = `<div class="lang-pick">${LOGO(72)}
        <h1>Choose your language</h1><h1 class="urh">اپنی زبان منتخب کریں</h1>
        <div class="lang-btns">
          <button class="lang-btn" data-lang="ur"><span class="big urh">اردو</span><span>Urdu</span></button>
          <button class="lang-btn" data-lang="en"><span class="big">English</span><span class="urh">انگریزی</span></button>
        </div>
        <p class="small">You can change it any time from the top bar. · <span class="urh">زبان بعد میں اوپر سے بدل سکتے ہیں۔</span></p></div>`;
      $$('[data-lang]', sp).forEach(b => b.addEventListener('click', () => {
        setLang(b.dataset.lang);
        sp.classList.add('fade'); setTimeout(() => { sp.hidden = true; sp.classList.remove('fade'); resolve(); }, 300);
      }));
    }, 1300);
  });
}

// ---------------- public: home ----------------
async function renderHome() {
  const live = cfg.runtime === 'lambda';
  const signedIn = Boolean(getToken());
  const feats = [['icon-microphone', 'Voice note to order'], ['icon-bulb', 'Remembers'], ['icon-check', 'Owner approval'], ['icon-refresh', 'Reorder reminders'], ['icon-wallet', 'Udhaar collection'], ['icon-docs', 'Pick list & challan']];
  app.innerHTML = `
  <section class="hero">
    <div class="hero-text">
      <h1 class="hero-title">${t('Customers keep sending voice notes.')}<br><span>${t('The order builds itself.')}</span></h1>
      <p class="hero-sub">${t('Voice notes become priced orders you approve in one tap.')}</p>
      <div class="row">
        ${signedIn ? `<a class="btn primary" href="#/inbox">${t('Inbox')} <i class="icon-arrow-right" aria-hidden="true"></i></a>` : `<button class="btn primary" id="demoBtn">${t('Try the demo (no sign-up)')}</button>
        <a class="btn" href="#/auth/signin">${t('Sign in / Sign up')}</a>`}
      </div>
    </div>
    <div class="hero-demo" aria-hidden="true">
      <div class="wa"><div class="wa-head">Shabbir General Store, voice note 0:24</div>
        <div class="wa-bubble in" dir="ltr"><i class="icon-microphone"></i> “Haji sahib, do peti Tapal Danedar, aik carton Surf bara, teen darjan Lifebuoy…”</div></div>
      <div class="demo-arrow"><i class="icon-arrow-down"></i> Awaaz Order</div>
      <div class="card" style="margin:0" dir="ltr">
        <div class="demo-line g"><span>Tapal Danedar 950g</span><b>2 peti <small>24 pack</small></b></div>
        <div class="demo-line g"><span>Surf Excel 1kg</span><b>1 peti <small>12 pack</small></b></div>
        <div class="demo-line y"><span>Lifebuoy Soap 98g</span><b>3 darjan <small>36 pc</small></b></div>
        <div class="spread" style="margin-top:12px"><span class="muted small">Total</span><b>Rs 52,380</b></div>
        <div class="btn primary block" style="margin-top:12px;pointer-events:none">Approve &amp; send <i class="icon-check"></i></div>
      </div>
    </div>
  </section>
  <section id="how">
    <h2 class="sec-title">${t('How it works')}</h2>
    <div class="steps">
      <div class="step"><b>1</b><h3>${t('A voice note arrives')}</h3><p>${t('The shop sends a normal WhatsApp voice note.')}</p></div>
      <div class="step"><b>2</b><h3>${t('The order is built')}</h3><p>${t('Speech becomes text, then matches your catalog and prices.')}</p></div>
      <div class="step"><b>3</b><h3>${t('You approve')}</h3><p>${t('Green lines are sure, yellow need a check. Nothing sends without you.')}</p></div>
    </div>
  </section>
  <section>
    <h2 class="sec-title">${t('What you get')}</h2>
    <div class="features">${feats.map(([ic, k]) => `<div class="feature"><i class="${ic}" aria-hidden="true"></i><h3>${t(k)}</h3></div>`).join('')}</div>
  </section>
  <section class="aws-strip" dir="ltr">
    <b>${t(live ? 'Live on AWS' : 'Built on AWS')}</b>
    <span>AWS Lambda</span><span>Amazon Bedrock</span><span>DynamoDB</span><span>Amazon S3</span><span>CloudFormation</span><span>IAM</span>
  </section>
  <p class="foot-note"><span>${t('All shops, prices and orders in the demo are SYNTHETIC.')}</span><span>AWSome Build Hackathon 1.0, Karobar, Redefined</span><a href="https://github.com/Saadia-Asghar/awaazorder" target="_blank" rel="noopener">GitHub</a></p>`;
  for (const id of ['#demoBtn']) $(id)?.addEventListener('click', async e => { e.target.disabled = true; try { await startDemo(); } catch (err) { toast(err.message); e.target.disabled = false; } });
}

// ---------------- public: sign in / sign up ----------------
async function renderAuth(mode) {
  if (getToken()) { location.hash = '#/inbox'; return; }
  const up = mode === 'signup';
  app.innerHTML = `
  <div class="login-wrap">
    <div class="card login-card">
      <div style="text-align:center">${LOGO(56)}</div>
      <h1 style="text-align:center;margin:8px 0 2px">${t(up ? 'Create your shop' : 'Welcome back')}</h1>
      <div class="tabs2 auth-tabs">
        <a class="chip ${up ? '' : 'active'}" href="#/auth/signin">${t('Sign in')}</a>
        <a class="chip ${up ? 'active' : ''}" href="#/auth/signup">${t('Sign up')}</a>
      </div>
      <form id="authForm" autocomplete="on">
        ${up ? `<label class="field" for="fName">${t('Your name')}</label><input type="text" id="fName" name="name" autocomplete="name" required minlength="2">
        <label class="field" for="fBiz">${t('Business name')}</label><input type="text" id="fBiz" name="organization" autocomplete="organization" required minlength="2" placeholder="e.g. Haji Aslam Traders">` : ''}
        <label class="field" for="fLogin">${t('Email or mobile number')}</label>
        <input type="text" id="fLogin" name="username" autocomplete="username" required dir="ltr" placeholder="03xx xxxxxxx / name@email.com">
        <label class="field" for="fPass">${t('Password')}</label>
        <input type="password" id="fPass" name="password" autocomplete="${up ? 'new-password' : 'current-password'}" required minlength="6" dir="ltr" placeholder="${t('At least 6 characters')}">
        <p class="small" id="authErr" style="color:var(--red);min-height:18px;margin:8px 0 0"></p>
        <button class="btn primary block" id="authBtn" type="submit">${t(up ? 'Create account' : 'Sign in')}</button>
        ${up ? `<p class="small muted" style="margin:10px 0 0">${t('Next you choose: try your shop with sample data, or start fresh with your own.')}</p>` : ''}
      </form>
      <div class="divider"><span>${t('or')}</span></div>
      <button class="btn block" id="authDemo">${t('Try demo')}</button>
      <p class="small muted" style="text-align:center;margin:8px 0 0">${t('Just looking? Open the demo shop, which is full of sample data.')}</p>
      <p class="small" style="text-align:center;margin:14px 0 0"><a href="#/home">${t('← Home')}</a></p>
    </div>
  </div>`;
  ($('#fName') || $('#fLogin')).focus();
  $('#authDemo').addEventListener('click', async e => { e.target.disabled = true; try { await startDemo(); } catch (err) { $('#authErr').textContent = err.message; e.target.disabled = false; } });
  $('#authForm').addEventListener('submit', async e => {
    e.preventDefault();
    $('#authBtn').disabled = true; $('#authErr').textContent = '';
    const body = up ? { name: $('#fName').value, business: $('#fBiz').value, login: $('#fLogin').value, password: $('#fPass').value } : { login: $('#fLogin').value, password: $('#fPass').value };
    try {
      const s = await api(`/api/auth/${up ? 'signup' : 'signin'}`, { method: 'POST', body });
      setToken(s.token); await enterApp(); location.hash = me?.needsSetup ? '#/start' : '#/inbox';
    } catch (err) { $('#authErr').textContent = err.message; $('#authBtn').disabled = false; }
  });
}

// ---------------- first-time choice: sample data or a fresh shop ----------------
async function renderStart() {
  if (me?.demo) { location.hash = '#/inbox'; return; }
  const first = me?.needsSetup;
  app.innerHTML = `
  <div class="start-wrap">
    <div style="display:flex;justify-content:center">${LOGO(56)}</div>
    <h1 style="text-align:center;margin:8px 0 2px">${first ? `${t('Welcome')}, ${esc(me?.name || '')}!` : t('Start over')}</h1>
    <p class="sub" style="text-align:center">${t('How do you want to start')} <b>${esc(me?.business || '')}</b>?</p>
    ${first ? '' : `<div class="banner warn">${t('This replaces everything in your shop: orders, shops, payments and changes.')}</div>`}
    <div class="start-grid">
      <div class="card start-card">
        <div class="start-ico"><i class="icon-chemistry" aria-hidden="true"></i></div>
        <h2>${t('Explore with sample data')}</h2>
        <p class="small">${t('Your shop is filled with made-up shops, 5 weeks of past orders, 3 orders waiting for approval and reminders, so you can try every feature.')}</p>
        <ul class="small muted start-list"><li>${t('All data is synthetic and labelled')}</li><li>${t('Only you see it, in your own account')}</li><li>${t('Switch to a fresh shop any time from Today')}</li></ul>
        <button class="btn primary block" id="useSample">${t('Use sample data')}</button>
      </div>
      <div class="card start-card">
        <div class="start-ico"><i class="icon-basket" aria-hidden="true"></i></div>
        <h2>${t('Start my real shop')}</h2>
        <p class="small">${t('Begin clean: no orders and no sample shops. A shop is added automatically the first time you take its order.')}</p>
        <label class="check small"><input type="checkbox" id="keepCat" checked> ${t('Start with the 40 sample products (edit or delete them in Catalog)')}</label>
        <button class="btn block" id="useFresh">${t('Start fresh')}</button>
      </div>
    </div>
    <p class="small muted" style="text-align:center;margin-top:14px">${first ? `${t('Just looking around?')} <a href="#" id="toDemo">${t('Open the shared demo shop instead')}</a>` : `<a href="#/today">${t('← Back to Today')}</a>`}</p>
  </div>`;
  const go = async (mode, btn) => {
    if (!first && !await confirmDialog(t('Start over?'), `<p>${t('This replaces everything in your shop: orders, shops, payments and changes.')}</p>`, t('Yes, start over'))) return;
    $$('.start-card button').forEach(b => b.disabled = true); btn.textContent = t('Setting up your shop…');
    try {
      await api('/api/setup', { method: 'POST', body: { mode, keepCatalog: $('#keepCat').checked } });
      await enterApp(); toast(t(mode === 'sample' ? 'Sample data loaded' : 'Your shop is ready'));
      location.hash = mode === 'fresh' && !$('#keepCat')?.checked ? '#/catalog' : mode === 'fresh' ? '#/new' : '#/inbox';
    } catch (e) { toast(e.message, 4000); $$('.start-card button').forEach(b => b.disabled = false); }
  };
  $('#useSample').addEventListener('click', e => go('sample', e.target));
  $('#useFresh').addEventListener('click', e => go('fresh', e.target));
  $('#toDemo')?.addEventListener('click', async e => { e.preventDefault(); endSession(); await startDemo(); });
}

// ---------------- inbox ----------------
async function renderInbox(filter) {
  let cache = [];
  const paint = orders => {
    cache = orders;
    const sets = {
      waiting: orders.filter(o => WAITING.includes(o.state)),
      approved: orders.filter(o => ['approved', 'confirmed', 'packed'].includes(o.state)),
      delivered: orders.filter(o => o.state === 'delivered'),
      all: orders
    };
    const list = sets[filter] || sets.waiting;
    const sorted = filter === 'waiting' ? [...list].sort((a, b) => (b.state === 'needs_review') - (a.state === 'needs_review') || a.createdAt.localeCompare(b.createdAt)) : list;
    const next = sets.waiting.find(o => o.state !== 'transcribing' && o.state !== 'received');
    const q = (renderInbox.q || '').trim().toLowerCase();
    const shown = q ? sorted.filter(o => `${o.shopName} ${o.id} ${o.route || ''} ${o.preview || ''}`.toLowerCase().includes(q)) : sorted;
    const n = sets.waiting.length;
    const oldest = n ? Math.round((Date.now() - Math.min(...sets.waiting.map(o => Date.parse(o.createdAt)))) / 60000) : 0;
    const typing = document.activeElement?.id === 'orderSearch';
    const caret = typing ? document.activeElement.selectionStart : 0;
    app.innerHTML = `
      <div class="page-head"><h1>${t('Inbox')}</h1>
        ${next ? `<a class="btn small primary" href="#/order/${esc(next.id)}">${t('Next order')} <i class="icon-arrow-right" aria-hidden="true"></i></a>` : `<a class="btn small primary" href="#/new">${t('New order')}</a>`}</div>
      <p class="sub">${n ? `${t('Waiting')}: ${n}, ${t('Oldest waiting')}: ${oldest} min` : t('No orders waiting.')}</p>
      <nav class="chips" aria-label="${t('Inbox')}">${[['waiting', 'Waiting'], ['approved', 'Approved'], ['delivered', 'Delivered'], ['all', 'All']]
        .map(([k, l]) => `<a href="#/inbox/${k}" class="chip ${k === filter ? 'active' : ''}"${k === filter ? ' aria-current="true"' : ''}>${t(l)} <b>${sets[k].length}</b></a>`).join('')}</nav>
      ${shown.length ? `<div class="cards sq">${shown.map(o => `
        <div class="flip ${o.state}"><div class="flip-in">
          <button type="button" class="face flip-front" aria-label="${esc(o.shopName)}">
            <span class="spread"><b class="shop">${esc(o.shopName)}</b>${stateChip(o.state)}</span>
            <span class="meta"><span>${ago(o.createdAt)}</span>${o.route ? `<span>${esc(o.route)}</span>` : ''}<span>${esc(o.id)}</span></span>
            ${o.items ? `<span class="cstrip" role="img" aria-label="${o.items - o.unsure} / ${o.unsure}">${o.items - o.unsure ? `<i style="--n:${o.items - o.unsure}"></i>` : ''}${o.unsure ? `<i class="warn" style="--n:${o.unsure}"></i>` : ''}</span>` : ''}
            <span class="counts"><span>${o.items} ${t('items')}</span>${o.unsure ? `<span class="warn">${o.unsure} ${t('to check')}</span>` : ''}${o.error ? `<span class="warn">${t('needs typing')}</span>` : ''}${o.retailerReply ? `<span class="warn">${t('retailer replied')}</span>` : ''}</span>
          </button>
          <div class="face flip-back"><h3>${esc(o.shopName)}</h3>
            <p>${o.total ? `<b class="big">${rs(o.total)}</b><br>` : ''}${o.items} ${t('items')}${o.unsure ? `, ${o.unsure} ${t('to check')}` : ''}</p>
            <a class="btn small primary" href="#/order/${esc(o.id)}">${t('Open order')} <i class="icon-arrow-right" aria-hidden="true"></i></a></div>
        </div></div>`).join('')}</div>` : `<div class="empty card"><p><b>${t('No orders waiting.')}</b></p><a class="btn primary small" href="#/new">${t('New order')}</a></div>`}
      <div class="searchbar dock"><div class="field-wrap"><i class="icon-magnifier" aria-hidden="true"></i>
        <input type="search" id="orderSearch" dir="auto" placeholder="${t('Search')}" aria-label="${t('Search')}" value="${esc(renderInbox.q || '')}" autocomplete="off"></div></div>`;
    bindFlips();
    const box = $('#orderSearch');
    box.addEventListener('input', () => { renderInbox.q = box.value; paint(cache); });
    if (typing) { box.focus(); box.setSelectionRange(caret, caret); }
  };
  const draw = async () => { const orders = await api('/api/orders'); updateBadge(); paint(orders); };
  await draw();
  pollTimer = setInterval(() => currentView === 'inbox' && draw().catch(() => {}), 3000);
}

// ---------------- order review ----------------
let rv = null;
async function renderOrder(id) {
  const data = await api(`/api/orders/${encodeURIComponent(id)}`);
  rv = { order: data.order, retailer: data.retailer, audit: data.audit, lines: structuredClone(data.order.lines), preview: null, highlight: null };
  drawOrder();
  if (['received', 'transcribing'].includes(rv.order.state)) {
    pollTimer = setInterval(async () => {
      const d = await api(`/api/orders/${encodeURIComponent(id)}`);
      if (d.order.state !== rv.order.state) { clearInterval(pollTimer); renderOrder(id); }
    }, 2000);
  }
}
function transcriptHtml() {
  const text = rv.order.roman || rv.order.transcript || rv.order.text || '';
  if (!rv.highlight) return esc(text);
  const hw = new Set(rv.highlight.toLowerCase().split(/\s+/));
  return text.split(/(\s+)/).map(w => hw.has(w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) ? `<mark>${esc(w)}</mark>` : esc(w)).join('');
}
function drawOrder() {
  const o = rv.order, r = rv.retailer || {};
  const editable = ['parsed', 'needs_review'].includes(o.state);
  const processing = ['received', 'transcribing'].includes(o.state);
  app.innerHTML = `
    <a href="#/inbox" class="small">${t('← Inbox')}</a>
    <div class="spread" style="margin-top:6px"><h1>${esc(o.shopName)}</h1>${stateChip(o.state)}</div>
    <p class="sub">${esc(o.id)} · ${srcIcon(o.source)} · ${ago(o.createdAt)} · <a href="#/retailer/${encodeURIComponent(o.retailerPhone)}" dir="ltr">${esc(o.retailerPhone)}</a>${r.route ? ' · ' + esc(r.route) : ''}${r.udhaarBalance ? ` · ${t('Balance')} ${rs(r.udhaarBalance)}` : ''}</p>
    ${o.retailerReply ? `<div class="banner err"><b>${t('Retailer replied')} (${ago(o.retailerReply.at)}):</b> “${esc(o.retailerReply.body)}” — ${t('Call to confirm. The order is never cancelled automatically.')}</div>` : ''}
    ${r.isNew ? `<div class="banner warn">${t('New number.')} <a href="#/retailer/${encodeURIComponent(o.retailerPhone)}">${t('Add the shop name and route')}</a></div>` : ''}
    ${o.error ? `<div class="banner ${editable ? 'warn' : 'err'}">${esc(o.error)}</div>` : ''}
    ${processing ? `<div class="banner ok">${t(o.state === 'transcribing' ? 'Speech-to-text is running…' : 'Processing the order…')}</div>` : ''}
    <div class="card">
      ${o.audio ? `<div class="audio-box"><audio controls preload="none" src="/api/orders/${encodeURIComponent(o.id)}/audio?t=${encodeURIComponent(getToken())}"></audio></div>` : ''}
      ${(o.transcript || o.text) ? `<div class="transcript" id="transcript" dir="auto">${transcriptHtml()}</div>
        ${o.transcript && o.roman && o.transcript !== o.roman && /[ऀ-ॿ؀-ۿ]/.test(o.transcript) ? `<details class="small muted" style="margin-top:6px"><summary>${t('Original transcript')}</summary><div dir="auto">${esc(o.transcript)}</div></details>` : ''}` : ''}
      ${o.processing ? `<p class="small muted" style="margin:8px 0 0">${o.processing.transcribeSeconds ? `Transcribe ${esc(o.processing.language)}: ${o.processing.transcribeSeconds}s · ` : ''}${o.processing.stt === 'browser' ? t('Speech-to-text in browser') + ' · ' : ''}${t('Extracted by')} ${o.processing.extractor === 'bedrock' ? 'Amazon Bedrock' : t('rule parser')}</p>` : ''}
      ${editable ? `<details ${!o.lines.length ? 'open' : ''} style="margin-top:10px"><summary class="small"><b>${t(o.inputType === 'audio' && !o.transcript ? 'Type what you hear' : 'Fix the text and parse again')}</b></summary>
        <textarea id="retype" dir="auto" placeholder="do peti tapal danedar, teen darjan lifebuoy">${esc(o.text || o.roman || '')}</textarea>
        <button class="btn small" id="reparse" style="margin-top:6px">${t('Parse again')}</button></details>` : ''}
    </div>
    ${editable ? reviewHtml() : finalHtml()}
    ${auditHtml()}`;
  bindOrder();
  if (editable && rv.lines.length) schedulePreview(0);
}
const productOptions = selected => `<option value="">${t('— choose product —')}</option>` + products.map(p => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)} · ${rs(p.price)}/${esc(p.unit)}</option>`).join('');
function lineHtml(l) {
  const pv = rv.preview?.lines?.find(x => x.id === l.id) || l;
  const color = l.manual ? (l.productId ? 'green' : 'red') : (pv.color || l.color || 'red');
  const label = { green: t('Certain'), yellow: t('Check'), red: t('Not found') }[color];
  const alts = (l.alternatives || []).filter(a => productById[a] && a !== l.productId);
  return `
    <div class="line ${color}" data-id="${esc(l.id)}">
      <div class="spread"><span class="conf ${color}">${label}${l.confidence && !l.manual ? ` · ${Math.round(l.confidence * 100)}%` : ''}</span>
        <button class="iconbtn" data-act="remove" title="${t('Remove line')}" aria-label="${t('Remove line')}">×</button></div>
      ${l.heard ? `<div class="heard" data-act="hl" dir="auto" title="${t('Tap to highlight in transcript')}">“${esc(l.heard)}”${l.matchedAlias ? ` <span class="small">(${t('remembered')}: ${esc(l.matchedAlias)})</span>` : ''}</div>` : ''}
      <div class="line-grid">
        <select data-f="productId" aria-label="Product" dir="ltr">${productOptions(l.productId)}</select>
        <div class="qty-row">
          <input type="number" min="0" step="0.5" inputmode="decimal" data-f="qty" value="${esc(l.qty)}" aria-label="${t('Qty')}">
          <select data-f="unit" aria-label="Unit">${UNITS().map(([u, n]) => `<option value="${u}" ${u === l.unit ? 'selected' : ''}>${n}</option>`).join('')}</select>
          <span></span>
        </div>
      </div>
      ${alts.length && color !== 'green' ? `<div class="sugg" dir="ltr">${alts.map(a => `<button class="chip" data-act="pick" data-pid="${a}">${esc(productById[a].name)}</button>`).join('')}</div>` : ''}
      <div class="calc" data-calc="${esc(l.id)}" dir="ltr">${calcHtml(pv)}</div>
      <div data-stock="${esc(l.id)}">${stockHtml(pv)}</div>
    </div>`;
}
const calcHtml = pv => pv.productId ? `<span>= <b>${pv.qtyBase}</b> ${esc(pv.baseUnit || '')}${pv.cartonSize > 1 ? ` (carton = ${pv.cartonSize})` : ''}</span><span>${rs(pv.price)} × ${pv.qtyBase} = <b>${rs(pv.lineTotal)}</b></span>` : `<span>${t('Choose a product')}</span>`;
const stockHtml = pv => pv.shortfall ? `<div class="stockwarn"><i class="icon-exclamation" aria-hidden="true"></i> ${t('Only')} ${pv.available} ${esc(pv.baseUnit)} ${t('in stock.')}
  <button class="chip" data-act="reduce" data-n="${pv.available}">${t('Make it')} ${pv.available}</button>
  ${pv.substitute ? `<button class="chip" data-act="sub" data-pid="${pv.substitute.productId}">${t('Swap for')} ${esc(pv.substitute.name)}</button>` : ''}</div>` : '';
function reviewHtml() {
  return `
    <h2 id="itemsHead">${t('Items')} (${rv.lines.length})</h2>
    <div id="lines">${rv.lines.map(lineHtml).join('')}</div>
    <button class="btn small" id="addLine">${t('+ Add item')}</button>
    ${rv.order.notes ? `<div class="card" style="margin-top:12px"><b>${t('Note')}:</b> ${esc(rv.order.notes)}</div>` : ''}
    <h2>${t('Message to the customer')}</h2>
    <div class="wa"><div class="wa-head">→ ${esc(rv.order.shopName)} · <span dir="ltr">${esc(rv.order.retailerPhone)}</span> · ${t(rv.order.source === 'whatsapp' && cfg.twilio ? 'via WhatsApp' : 'you send it from your WhatsApp after approving')}</div>
      <div class="wa-bubble" id="msg" dir="ltr">…</div></div>
    <div class="sticky-actions">
      <ul class="blockers" id="blockers"></ul>
      <div class="spread card" style="margin:0">
        <div><div class="small muted">${t('Total')}</div><div class="total" id="total">…</div></div>
        <button class="btn primary" id="approve" disabled>${t('Approve ✓')}</button>
      </div>
    </div>`;
}
const unitShort = l => ({ carton: 'peti', piece: l.baseUnit || 'pc' })[l.unit] || l.unit;
function finalHtml() {
  const o = rv.order, lines = o.lines || [], conf = o.confirmation;
  const next = { approved: ['packed', 'delivered'], confirmed: ['packed', 'delivered'], packed: ['delivered'] }[o.state] || [];
  return `
    <h2>${t('Items')}</h2>
    <div class="card table-wrap"><table>
      <thead><tr><th>${t('Item')}</th><th class="num">${t('Qty')}</th><th class="num">${t('Total')}</th></tr></thead>
      <tbody>${lines.map(l => `<tr><td dir="ltr">${esc(l.productName || '—')}<div class="small muted" dir="auto">“${esc(l.heard || '')}”</div></td><td class="num">${esc(l.qty)} ${esc(unitShort(l))}<div class="small muted">${l.qtyBase} ${esc(l.baseUnit || '')}</div></td><td class="num">${rs(l.lineTotal)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="2">${t('Total')}</th><th class="num">${rs(o.total)}</th></tr></tfoot>
    </table>
    ${o.metrics ? `<p class="small muted">${t('Approved {m} min after it arrived · {e} of {p} lines edited · {a} nicknames learned', { m: o.metrics.minutesToApprove, e: o.metrics.linesEdited, p: o.metrics.linesParsed, a: o.metrics.aliasesLearned })}</p>` : ''}</div>
    ${conf ? `<h2>${t('Confirmation')}</h2><div class="wa"><div class="wa-head">${conf.sid ? t('Sent via WhatsApp') + ' · ' + esc(conf.sid) : conf.waOpenedAt ? t('Opened in your WhatsApp') + ' · ' + ago(conf.waOpenedAt) : conf.error && !conf.simulated ? t('Send failed') + ': ' + esc(conf.error) : t('Not sent yet: send it from your WhatsApp')} · <span dir="ltr">${esc(o.retailerPhone)}</span></div><div class="wa-bubble" dir="ltr">${esc(conf.body)}</div>
      <div class="row" style="margin-top:10px">${waButton(o.retailerPhone, conf.body, `data-wa-order="${esc(o.id)}"`)}</div></div>` : ''}
    <div class="row no-print" style="margin-top:12px">
      ${next.map(s => `<button class="btn ${s === 'delivered' ? 'primary' : ''}" data-status="${s}">${t(s === 'packed' ? 'Mark packed' : 'Mark delivered')}</button>`).join('')}
      ${!['delivered', 'cancelled'].includes(o.state) ? `<button class="btn danger" data-status="cancelled">${t('Cancel order')}</button>` : ''}
    </div>`;
}
function auditHtml() {
  if (!rv.audit?.length) return '';
  return `<details class="card" style="margin-top:16px"><summary><b>${t('Audit log')}</b> <span class="small muted">(${rv.audit.length} ${t('steps')})</span></summary>
    <ul class="timeline" style="margin-top:10px">${rv.audit.map(a => `<li><b>${esc(stateLabel(a.state))}</b> · ${esc(a.actor)} · ${new Date(a.at).toLocaleTimeString()}
      ${a.edits !== undefined ? `<span class="muted"> · ${a.edits} ${t('edits')}</span>` : ''}${a.learned?.length ? `<span class="muted"> · ${t('learned')}: ${esc(a.learned.join(', '))}</span>` : ''}${a.extractor ? `<span class="muted"> · ${esc(a.extractor)}</span>` : ''}${a.simulated ? `<span class="muted"> · ${t('simulated send')}</span>` : ''}${a.error ? `<span class="muted"> · ${esc(a.error)}</span>` : ''}</li>`).join('')}</ul></details>`;
}
function bindOrder() {
  const id = rv.order.id;
  $('#reparse')?.addEventListener('click', async () => {
    const text = $('#retype').value.trim();
    if (!text) return toast(t('Type the order first'));
    $('#reparse').disabled = true;
    try { await api(`/api/orders/${encodeURIComponent(id)}/reprocess`, { method: 'POST', body: { text } }); await renderOrder(id); toast(t('Parsed again')); }
    catch (e) { toast(e.message); $('#reparse').disabled = false; }
  });
  $$('[data-status]').forEach(b => b.addEventListener('click', async () => {
    const st = b.dataset.status;
    if (st === 'cancelled' && !(await confirmDialog(t('Cancel this order?'), `<p>${esc(rv.order.id)} — ${t('The order will be cancelled and reserved stock returned.')}</p>`, t('Cancel order')))) return;
    try { await api(`/api/orders/${encodeURIComponent(id)}/status`, { method: 'POST', body: { state: st } }); toast(t('Updated')); await renderOrder(id); }
    catch (e) { toast(e.message); }
  }));
  const linesEl = $('#lines');
  if (!linesEl) return;
  linesEl.addEventListener('change', e => {
    const lineEl = e.target.closest('.line'); if (!lineEl) return;
    const l = rv.lines.find(x => x.id === lineEl.dataset.id); const f = e.target.dataset.f;
    if (f === 'productId') { l.productId = e.target.value || null; l.manual = true; l.confidence = 1; redrawLines(); }
    else if (f === 'unit') { l.unit = e.target.value; schedulePreview(); }
  });
  linesEl.addEventListener('input', e => {
    if (e.target.dataset.f !== 'qty') return;
    const l = rv.lines.find(x => x.id === e.target.closest('.line').dataset.id);
    l.qty = Number(e.target.value); schedulePreview();
  });
  linesEl.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    const l = rv.lines.find(x => x.id === btn.closest('.line').dataset.id);
    const act = btn.dataset.act;
    if (act === 'remove') { rv.lines = rv.lines.filter(x => x !== l); redrawLines(); }
    if (act === 'pick' || act === 'sub') { l.productId = btn.dataset.pid; l.manual = true; l.confidence = 1; if (act === 'sub') { l.unit = 'piece'; l.qty = rv.preview?.lines?.find(x => x.id === l.id)?.qtyBase || l.qty; } redrawLines(); }
    if (act === 'reduce') { l.unit = 'piece'; l.qty = Number(btn.dataset.n); l.manual = true; redrawLines(); }
    if (act === 'hl') { rv.highlight = l.heard; const tr = $('#transcript'); if (tr) { tr.innerHTML = transcriptHtml(); tr.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
  });
  $('#addLine').addEventListener('click', () => {
    rv.lines.push({ id: 'M' + Date.now().toString(36), heard: '', productId: null, qty: 1, unit: 'carton', confidence: 1, manual: true, alternatives: [] });
    redrawLines();
  });
  $('#approve').addEventListener('click', approveFlow);
}
function redrawLines() { $('#lines').innerHTML = rv.lines.map(lineHtml).join(''); $('#itemsHead').textContent = `${t('Items')} (${rv.lines.length})`; schedulePreview(0); }
let pvTimer;
function schedulePreview(delay = 280) {
  clearTimeout(pvTimer);
  pvTimer = setTimeout(async () => {
    try {
      const pv = await api(`/api/orders/${encodeURIComponent(rv.order.id)}/preview`, { method: 'POST', body: { lines: rv.lines } });
      rv.preview = pv;
      for (const l of pv.lines) {
        const c = $(`[data-calc="${CSS.escape(l.id)}"]`); if (c) c.innerHTML = calcHtml(l);
        const s = $(`[data-stock="${CSS.escape(l.id)}"]`); if (s) s.innerHTML = stockHtml(l);
        const el = $(`.line[data-id="${CSS.escape(l.id)}"]`);
        if (el && rv.lines.find(x => x.id === l.id)?.manual) { el.classList.remove('yellow', 'red', 'green'); el.classList.add(l.productId ? 'green' : 'red'); }
      }
      $('#msg').textContent = pv.message;
      $('#total').textContent = rs(pv.total);
      const unsure = rv.lines.filter(l => !l.manual && pv.lines.find(x => x.id === l.id)?.color === 'yellow').length;
      $('#blockers').innerHTML = pv.blocking.map(b => `<li>${esc(b)}</li>`).join('') + (unsure && !pv.blocking.length ? `<li style="color:var(--amber)">${unsure} ${t('item(s) are yellow. Check them, then approve.')}</li>` : '');
      $('#approve').disabled = pv.blocking.length > 0;
    } catch (e) { toast(e.message); }
  }, delay);
}
async function approveFlow() {
  const pv = rv.preview; if (!pv) return;
  const viaWa = rv.order.source === 'whatsapp' && cfg.twilio;
  const ok = await confirmDialog(t('Approve and send?'),
    `<p class="small">${t('This message goes to')} <b>${esc(rv.order.shopName)}</b> (<span dir="ltr">${esc(rv.order.retailerPhone)}</span>) — ${t(viaWa ? 'via WhatsApp' : 'After approving, tap “Send on WhatsApp” to send it from your own WhatsApp.')} ${t('Stock will be reserved.')}</p>
     <div class="wa"><div class="wa-bubble" dir="ltr">${esc(pv.message)}</div></div>`, t(viaWa ? 'Approve & send' : 'Approve'));
  if (!ok) return;
  $('#approve').disabled = true;
  try {
    const res = await api(`/api/orders/${encodeURIComponent(rv.order.id)}/approve`, { method: 'POST', body: { lines: rv.lines } });
    await refreshProducts();
    toast(res.learned?.length ? `${t('Approved ✓')} · ${t('New nicknames learned')}: ${res.learned.map(a => a.text).join(', ')}` : `${t('Approved ✓')} · ${t('Now tap Send on WhatsApp')}`, 5000);
    await renderOrder(rv.order.id);
    $('[data-wa-order]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (e) { toast(e.message, 4000); $('#approve').disabled = false; }
}

// ---------------- speech-to-text in the browser ----------------
const STT_LANGS = [['ur-PK', 'اردو — Urdu (Pakistan)'], ['hi-IN', 'Urdu/Hindi (bol chaal)'], ['pa-IN', 'پنجابی — Punjabi'], ['en-IN', 'English']];
function startDictation(code, onText) {
  if (!SR) return null;
  const rec = new SR();
  rec.lang = code; rec.continuous = true; rec.interimResults = true;
  let finalText = '';
  rec.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript + ' ';
      else interim += e.results[i][0].transcript;
    }
    onText((finalText + interim).trim(), finalText.trim());
  };
  rec.onerror = e => { if (e.error !== 'no-speech' && e.error !== 'aborted') toast('Speech: ' + e.error); };
  rec.onend = () => { if (rec._keep) { try { rec.start(); } catch {} } };
  rec._keep = true;
  try { rec.start(); } catch { return null; }
  return { stop: () => { rec._keep = false; rec.stop(); }, text: () => finalText.trim() };
}
const langSelect = id => `<select id="${id}" style="max-width:260px">${STT_LANGS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;

// ---------------- new order (retailer simulator) ----------------
async function renderNew() {
  retailers = await api('/api/retailers');
  app.innerHTML = `
    <h1>${t('New order')}</h1>
    <p class="sub">${t('Send an order as a retailer, for demos without the WhatsApp sandbox.')}</p>
    <div class="card">
      <label class="field" for="who">${t('Who is ordering? (sample shop)')}</label>
      <select id="who" dir="ltr">${retailers.map(r => `<option value="${esc(r.phone)}" ${r.shopName.startsWith('Shabbir') ? 'selected' : ''}>${esc(r.shopName)} · ${esc(r.route)}</option>`).join('')}</select>
      <div class="tabs2" style="margin-top:14px">
        <button class="chip active" data-mode="voice"><i class="icon-microphone" aria-hidden="true"></i> ${t('Voice note')}</button>
        <button class="chip" data-mode="text"><i class="icon-pencil" aria-hidden="true"></i> ${t('Type it')}</button>
        <button class="chip" data-mode="file"><i class="icon-folder" aria-hidden="true"></i> ${t('Audio file')}</button>
      </div>
      <div id="modeBody"></div>
    </div>
    ${cfg.twilio ? `<div class="card small"><b>${t('Real WhatsApp')}:</b> ${t('Join the Twilio sandbox, then send a voice note to')} <b dir="ltr">${esc(cfg.twilioFrom.replace('whatsapp:', ''))}</b>.</div>` : ''}`;
  const body = $('#modeBody');
  const modes = {
    voice: () => {
      body.innerHTML = `${!cfg.transcribe ? (SR ? `<div class="row small" style="margin-bottom:6px"><span class="muted">${t('Language')}:</span> ${langSelect('sttLang')}</div><p class="small muted" style="margin:0 0 6px">${t('Speech-to-text runs in this browser while you record; the audio is kept as proof.')}</p>` : `<div class="banner warn small">${t('This browser has no speech-to-text (use Chrome or Edge). You can still record and type what you hear on the review screen.')}</div>`) : ''}
        <button class="rec" id="rec" aria-label="Record"><svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
        <p class="small muted" style="text-align:center" id="recHint">${t('Tap and speak, then tap again')}</p>
        <div class="transcript" id="liveText" dir="auto" hidden></div>
        <div id="recOut"></div>`;
      if (lang === 'ur' && $('#sttLang')) $('#sttLang').value = 'ur-PK';
      let mr, chunks = [], t0, timer, dict = null, heard = '';
      $('#rec').addEventListener('click', async () => {
        if (mr && mr.state === 'recording') { mr.stop(); return; }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(x => window.MediaRecorder?.isTypeSupported?.(x)) || '';
          mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined); chunks = [];
          mr.ondataavailable = e => e.data.size && chunks.push(e.data);
          mr.onstop = () => {
            stream.getTracks().forEach(x => x.stop()); clearInterval(timer);
            if (dict) { dict.stop(); heard = dict.text() || heard; dict = null; }
            $('#rec').classList.remove('on'); $('#recHint').textContent = t('Recorded. Tap to record again.');
            const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
            $('#recOut').innerHTML = `<audio controls src="${URL.createObjectURL(blob)}" style="width:100%"></audio>
              ${!cfg.transcribe ? `<label class="field">${t('Text heard (you can correct it)')}</label><textarea id="saidText" dir="auto" placeholder="do peti tapal danedar…">${esc(heard)}</textarea>` : ''}
              <button class="btn primary block" id="sendVoice" style="margin-top:10px">${t('Send voice note →')}</button>`;
            $('#sendVoice').addEventListener('click', async () => {
              const fd = new FormData();
              const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
              fd.append('audio', blob, `voice.${ext}`); fd.append('phone', $('#who').value);
              if ($('#saidText')?.value) fd.append('text', $('#saidText').value);
              $('#sendVoice').disabled = true;
              try { const o = await api('/api/orders/audio', { method: 'POST', body: fd }); location.hash = `#/order/${o.id}`; }
              catch (e) { toast(e.message); $('#sendVoice').disabled = false; }
            });
          };
          if (!cfg.transcribe && SR) {
            heard = ''; $('#liveText').hidden = false; $('#liveText').textContent = '…';
            dict = startDictation($('#sttLang').value, (all, fin) => { heard = fin || all; $('#liveText').textContent = all || '…'; });
          }
          mr.start(); t0 = Date.now(); $('#rec').classList.add('on');
          timer = setInterval(() => ($('#recHint').textContent = `${t('Recording…')} ${Math.round((Date.now() - t0) / 1000)}s — ${t('tap to stop')}`), 500);
        } catch (e) { toast(t('Microphone not available') + ': ' + e.message); }
      });
    },
    text: () => {
      body.innerHTML = `<label class="field" for="otext">${t('Order (Roman Urdu, Urdu, Hindi or English)')}</label>
        <textarea id="otext" dir="auto" placeholder="do peti tapal danedar, teen darjan lifebuoy…"></textarea>
        ${SR ? `<div class="row" style="margin-top:6px">${langSelect('dictLang')}<button class="btn small" id="dictBtn" type="button">${t('Speak to type')}</button></div>` : ''}
        <p class="small muted">${t('Samples:')}</p>
        <div class="row">${SAMPLES.map((s, i) => `<button class="chip sample" data-s="${i}" dir="auto">${esc(s.slice(0, 60))}…</button>`).join('')}</div>
        <button class="btn primary block" id="sendText" style="margin-top:12px">${t('Send order →')}</button>`;
      if (lang === 'ur' && $('#dictLang')) $('#dictLang').value = 'ur-PK';
      body.addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (b) $('#otext').value = SAMPLES[b.dataset.s]; });
      let dictT = null;
      $('#dictBtn')?.addEventListener('click', () => {
        if (dictT) { dictT.stop(); dictT = null; $('#dictBtn').textContent = t('Speak to type'); return; }
        const before = $('#otext').value ? $('#otext').value + ' ' : '';
        dictT = startDictation($('#dictLang').value, all => ($('#otext').value = before + all));
        if (dictT) $('#dictBtn').textContent = t('⏹ Stop');
      });
      $('#sendText').addEventListener('click', async () => {
        const text = $('#otext').value.trim(); if (!text) return toast(t('Type the order'));
        $('#sendText').disabled = true;
        try { const o = await api('/api/orders/text', { method: 'POST', body: { phone: $('#who').value, text } }); location.hash = `#/order/${o.id}`; }
        catch (e) { toast(e.message); $('#sendText').disabled = false; }
      });
    },
    file: () => {
      body.innerHTML = `<label class="field" for="afile">${t('WhatsApp voice note (.ogg / .opus / .m4a / .mp3 / .wav)')}</label>
        <input type="file" id="afile" accept="audio/*,.ogg,.opus,.m4a,.mp3,.wav,.webm">
        <label class="field">${t('Optional: what was said')}</label><textarea id="ftext" dir="auto"></textarea>
        <button class="btn primary block" id="sendFile" style="margin-top:12px">${t('Upload →')}</button>`;
      $('#sendFile').addEventListener('click', async () => {
        const f = $('#afile').files[0]; if (!f) return toast(t('Choose a file'));
        const fd = new FormData(); fd.append('audio', f); fd.append('phone', $('#who').value);
        if ($('#ftext').value) fd.append('text', $('#ftext').value);
        $('#sendFile').disabled = true;
        try { const o = await api('/api/orders/audio', { method: 'POST', body: fd }); location.hash = `#/order/${o.id}`; }
        catch (e) { toast(e.message); $('#sendFile').disabled = false; }
      });
    }
  };
  $$('[data-mode]').forEach(b => b.addEventListener('click', () => { $$('[data-mode]').forEach(x => x.classList.toggle('active', x === b)); modes[b.dataset.mode](); }));
  modes.voice();
}

// ---------------- pick list ----------------
async function renderPicklist(routeName) {
  retailers = await api('/api/retailers');
  const routes = [...new Set(retailers.map(r => r.route))].sort();
  const pl = await api('/api/picklist' + (routeName ? `?route=${encodeURIComponent(routeName)}` : ''));
  app.innerHTML = `
    <div class="page-head"><h1>${t('Pick list')}</h1><button class="btn small primary no-print" onclick="window.print()">${t('Print')}</button></div>
    <p class="sub">${esc(routeName || t('All routes'))}</p>
    <div class="chips no-print">
      <a class="chip ${!routeName ? 'active' : ''}" href="#/picklist">${t('All')}</a>
      ${routes.map(r => `<a class="chip ${r === routeName ? 'active' : ''}" href="#/picklist/${encodeURIComponent(r)}">${esc(r)}</a>`).join('')}
    </div>
    ${pl.items.length ? `
    <div class="card table-wrap"><table>
      <thead><tr><th>${t('Item')}</th><th class="num">${t('Cartons')}</th><th class="num">${t('Loose')}</th><th class="num">${t('Total')}</th><th class="num">${t('Shops')}</th></tr></thead>
      <tbody>${pl.items.map(i => `<tr><td dir="ltr">${esc(i.name)}</td><td class="num">${i.cartons}</td><td class="num">${i.loose}</td><td class="num">${i.qtyBase} ${esc(i.unit)}</td><td class="num">${i.shops}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="row no-print" style="margin-bottom:8px"><button class="btn small" id="allPacked">${t('Mark all packed')}</button></div>
    <h2>${t('Challans')} (${pl.orders.length})</h2>
    <div class="cards">${pl.orders.map(o => `<div class="card challan">
      <div class="spread"><div><b>${esc(o.shopName)}</b><div class="head-meta" style="margin:0"><span>${esc(o.id)}</span><span dir="ltr">${esc(o.retailerPhone)}</span><span>${esc(o.route)}</span></div></div><div class="small muted">${esc(me?.business || '')}<br>${new Date().toLocaleDateString()}</div></div>
      <table style="margin-top:8px"><thead><tr><th>${t('Item')}</th><th class="num">${t('Qty')}</th><th class="num">${t('Rate')}</th><th class="num">${t('Amount')}</th></tr></thead>
      <tbody>${o.lines.map(l => `<tr><td dir="ltr">${esc(l.productName)}</td><td class="num">${l.qtyBase} ${esc(l.baseUnit)}</td><td class="num">${rs(l.price)}</td><td class="num">${rs(l.lineTotal)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="3">${t('Total')}</th><th class="num">${rs(o.total)}</th></tr></tfoot></table>
      <p class="small muted">${t('Received by')}: ____________</p>
    </div>`).join('')}</div>` : `<div class="empty card">${t('No approved orders yet.')}</div>`}`;
  $('#allPacked')?.addEventListener('click', async () => {
    for (const o of pl.orders) await api(`/api/orders/${encodeURIComponent(o.id)}/status`, { method: 'POST', body: { state: 'packed' } }).catch(() => {});
    toast(`${pl.orders.length} ${t('orders packed')}`); renderPicklist(routeName);
  });
}

// ---------------- catalog ----------------
const UNIT_OPTS = ['pack', 'bottle', 'tin', 'bag', 'pouch', 'bar', 'box', 'kg', 'litre', 'pc'];
function productForm(p = {}) {
  return `
    <label class="field" for="pName">${t('Product name')} *</label><input type="text" id="pName" dir="ltr" value="${esc(p.name || '')}" placeholder="e.g. Tapal Danedar 950g" required>
    <div class="row" style="align-items:flex-end">
      <div style="flex:1;min-width:120px"><label class="field" for="pBrand">${t('Brand')}</label><input type="text" id="pBrand" dir="ltr" value="${esc(p.brand || '')}"></div>
      <div style="flex:1;min-width:120px"><label class="field" for="pUnit">${t('Sold as (one piece)')}</label><select id="pUnit">${UNIT_OPTS.map(u => `<option ${u === (p.unit || 'pack') ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
    </div>
    <div class="row" style="align-items:flex-end">
      <div style="flex:1;min-width:100px"><label class="field" for="pPrice">${t('Price per piece (Rs)')} *</label><input type="number" id="pPrice" min="0" inputmode="numeric" value="${p.price ?? ''}"></div>
      <div style="flex:1;min-width:100px"><label class="field" for="pCarton">${t('Pieces in a peti/carton')}</label><input type="number" id="pCarton" min="1" inputmode="numeric" value="${p.cartonSize ?? 12}"></div>
      <div style="flex:1;min-width:100px"><label class="field" for="pStock">${t('Stock (pieces)')}</label><input type="number" id="pStock" min="0" inputmode="numeric" value="${p.stock ?? 0}"></div>
    </div>
    <label class="field" for="pSize">${t('Size in kg or litre (optional)')}</label><input type="number" id="pSize" min="0" step="0.05" value="${p.sizeKg ?? ''}" placeholder="e.g. 5">
    <label class="field" for="pKeys">${t('Other names customers use (comma separated)')}</label><input type="text" id="pKeys" dir="auto" value="${esc((p.keywords || []).join(', '))}" placeholder="e.g. tapal, danedar, chai patti">`;
}
const readProductForm = () => ({ name: $('#pName').value.trim(), brand: $('#pBrand').value.trim(), unit: $('#pUnit').value, price: $('#pPrice').value, cartonSize: $('#pCarton').value, stock: $('#pStock').value, sizeKg: $('#pSize').value || 0, keywords: $('#pKeys').value });
async function productDialog(p) {
  if (!await confirmDialog(t(p ? 'Edit product' : 'Add product'), productForm(p), t('Save'))) return false;
  const body = readProductForm();
  if (body.name.length < 2) { toast(t('Product name is needed')); return false; }
  if (body.price === '') { toast(t('Price is needed')); return false; }
  try {
    await api(p ? `/api/products/${encodeURIComponent(p.id)}` : '/api/products', { method: p ? 'PATCH' : 'POST', body });
    toast(t(p ? 'Product saved' : 'Product added')); return true;
  } catch (e) { toast(e.message, 4000); return false; }
}
let catalogQuery = '';
async function renderCatalog() {
  await refreshProducts();
  const aliases = await api('/api/aliases');
  const learned = aliases.filter(a => a.addedBy !== 'seed');
  const low = products.filter(p => p.stock < p.cartonSize * 3).length;
  const cartons = p => p.stock / (p.cartonSize || 1);
  const pcard = p => {
    const c = cartons(p), tone = c < 1 ? 'red' : c < 3 ? 'amber' : 'sage';
    return `<div class="card pcard tone-${tone}" data-row="${esc(p.id)}" data-low="${p.stock < p.cartonSize * 3 ? 1 : 0}" data-q="${esc((p.name + ' ' + (p.brand || '') + ' ' + (p.keywords || []).join(' ')).toLowerCase())}">
      <div class="spread"><b class="pname" dir="ltr">${esc(p.name)}</b>
        <span class="p-act"><button class="round-btn sm" data-edit="${esc(p.id)}" aria-label="${t('Edit')} ${esc(p.name)}"><i class="icon-pencil" aria-hidden="true"></i></button>
        <button class="round-btn sm" data-delp="${esc(p.id)}" aria-label="${t('Delete')} ${esc(p.name)}"><i class="icon-trash" aria-hidden="true"></i></button></span></div>
      <div class="hb-t" data-tip="${esc(p.name)}: ${Math.round(c * 10) / 10} peti"><i style="--w:${Math.min(100, c / 10 * 100).toFixed(1)}%"></i></div>
      <div class="p-fields">
        <label class="field">${t('Price')} <span class="muted">/${esc(p.unit)}</span><input class="mono" type="number" min="0" value="${p.price}" data-price-id="${esc(p.id)}"></label>
        <label class="field">${t('Stock')}<input class="mono" type="number" min="0" value="${p.stock}" data-stock-id="${esc(p.id)}"></label>
      </div></div>`;
  };
  app.innerHTML = `
    <div class="page-head"><h1>${t('Catalog')}</h1><button class="btn primary small" id="addProduct">+ ${t('Add product')}</button></div>
    <div class="chips"><button class="chip active" data-stockf="all">${t('All')} <b>${products.length}</b></button><button class="chip" data-stockf="low">${t('low stock')} <b>${low}</b></button></div>
    <div class="searchbar"><div class="field-wrap"><i class="icon-magnifier" aria-hidden="true"></i>
      <input type="search" id="catSearch" dir="auto" placeholder="${t('Search products…')}" value="${esc(catalogQuery)}" autocomplete="off"></div></div>
    <div class="cards" id="prodRows">${products.map(pcard).join('')}</div>
    <h2>${t('Nicknames')} (${aliases.length}), ${learned.length} ${t('learned')}</h2>
    <div class="card">
      <div class="row" style="align-items:stretch">
        <input type="text" id="aliasText" dir="auto" placeholder="e.g. laal dabba chai" style="flex:1;min-width:160px">
        <select id="aliasProduct" dir="ltr" style="flex:1;min-width:180px">${productOptions('')}</select>
        <button class="btn small" id="addAlias">${t('Add')}</button>
      </div>
      <div class="table-wrap" style="margin-top:10px"><table>
        <thead><tr><th>${t('Customer says')}</th><th>${t('Means')}</th><th>${t('Source')}</th><th></th></tr></thead>
        <tbody>${aliases.map(a => `<tr class="${a.addedBy !== 'seed' ? 'alias-new' : ''}"><td dir="auto"><b>${esc(a.text)}</b></td><td dir="ltr">${esc(productById[a.productId]?.name || a.productId)}</td>
          <td class="small muted">${a.addedBy === 'seed' ? t('seed') : `${t('learned')}${a.fromOrder ? ', ' + esc(a.fromOrder) : ''}`}</td>
          <td><button class="btn small ghost" data-del="${esc(a.text)}" aria-label="${t('Delete')}"><i class="icon-close" aria-hidden="true"></i></button></td></tr>`).join('')}</tbody>
      </table></div>
    </div>`;
  let lowOnly = false;
  const filter = () => { const q = catalogQuery.trim().toLowerCase(); $$('[data-row]').forEach(r => { r.hidden = (q && !r.dataset.q.includes(q)) || (lowOnly && r.dataset.low === '0'); }); };
  $$('[data-stockf]').forEach(b => b.addEventListener('click', () => { lowOnly = b.dataset.stockf === 'low'; $$('[data-stockf]').forEach(x => x.classList.toggle('active', x === b)); filter(); }));
  filter();
  $('#catSearch').addEventListener('input', e => { catalogQuery = e.target.value; filter(); });
  $('#addProduct').addEventListener('click', async () => { if (await productDialog()) renderCatalog(); });
  $$('[data-edit]').forEach(b => b.addEventListener('click', async () => { if (await productDialog(productById[b.dataset.edit])) renderCatalog(); }));
  $$('[data-delp]').forEach(b => b.addEventListener('click', async () => {
    const p = productById[b.dataset.delp];
    if (!await confirmDialog(t('Delete product?'), `<p><b dir="ltr">${esc(p.name)}</b></p><p class="small">${t('It will be removed from your catalog with its nicknames. Past orders keep their record.')}</p>`, t('Delete'))) return;
    try { await api(`/api/products/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); toast(t('Product deleted')); renderCatalog(); }
    catch (e) { toast(e.message, 5000); }
  }));
  $('#addAlias').addEventListener('click', async () => {
    const text = $('#aliasText').value.trim(), productId = $('#aliasProduct').value;
    if (!text || !productId) return toast(t('Name and product are both needed'));
    await api('/api/aliases', { method: 'POST', body: { text, productId } }); toast(t('Nickname saved')); renderCatalog();
  });
  $$('[data-del]').forEach(b => b.addEventListener('click', async () => { await api(`/api/aliases/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }); toast(t('Nickname removed')); renderCatalog(); }));
  $$('[data-stock-id]').forEach(inp => inp.addEventListener('change', async () => { await api(`/api/products/${inp.dataset.stockId}`, { method: 'PATCH', body: { stock: Number(inp.value) } }); toast(t('Stock updated')); }));
  $$('[data-price-id]').forEach(inp => inp.addEventListener('change', async () => { await api(`/api/products/${inp.dataset.priceId}`, { method: 'PATCH', body: { price: Number(inp.value) } }); await refreshProducts(); toast(t('Price updated')); }));
}

// ---------------- today ----------------
async function renderToday() {
  const [s, rets, auditRows, hist] = await Promise.all([api('/api/stats'), api('/api/retailers'), api('/api/audit'), api('/api/orders?history=1')]);
  const tile = (v, k) => `<div class="tile"><div class="v">${v}</div><div class="k">${t(k)}</div></div>`;
  const DAY = 864e5, N = 14, DONE = ['approved', 'confirmed', 'packed', 'delivered'];
  const days = Array.from({ length: N }, (_, i) => {
    const d = new Date(Date.now() - (N - 1 - i) * DAY);
    return { key: d.toISOString().slice(0, 10), label: String(d.getUTCDate()), long: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }), value: 0, count: 0, orders: [] };
  });
  const byKey = Object.fromEntries(days.map(d => [d.key, d]));
  hist.filter(o => DONE.includes(o.state)).forEach(o => { const d = byKey[o.createdAt.slice(0, 10)]; if (d) { d.value += o.total || 0; d.count++; d.orders.push(o); } });
  days.forEach(d => { d.text = rs(d.value); });
  const sum = days.reduce((n, d) => n + d.value, 0);
  const detail = d => `<b>${esc(d.long)}</b>, ${d.count} ${t('orders')}, ${rs(d.value)}`
    + (d.orders.length ? `<div class="chips">${d.orders.map(o => `<a class="chip" href="#/retailer/${encodeURIComponent(o.retailerPhone)}">${esc(o.shopName)} <b>${rs(o.total)}</b></a>`).join('')}</div>` : '');
  const owing = rets.filter(r => r.udhaarBalance > 0).sort((a, b) => b.udhaarBalance - a.udhaarBalance).slice(0, 8);
  const top = owing[0]?.udhaarBalance || 1;
  const first = ([...days].reverse().find(d => d.count) || days[N - 1]).key;
  app.innerHTML = `
    <div class="page-head"><h1>${t('Today')}</h1></div>
    <div class="tiles four">
      ${tile(s.waiting, 'Orders waiting for you')}${tile(s.todayOrders, 'Orders today')}
      ${tile(s.avgMinutesToApprove ?? '—', 'Avg minutes, note → approved')}${tile(s.lineAccuracy != null ? s.lineAccuracy + '%' : '—', 'Lines approved without edits')}
    </div>
    <div class="today-grid">
    <div class="card chart-card">
      <div class="chart-head"><h2 style="margin:0">${t('Approved value today')}, ${N}</h2><span class="total">${rs(sum)}</span></div>
      ${bars(days, { selected: first, title: 'Approved sales per day' })}
      <div class="day-detail" id="dayDetail" aria-live="polite">${detail(byKey[first])}</div>
    </div>
    <div>
    <h2 class="tg-h">${t('Retailers and udhaar')}</h2>
    <div class="card">${owing.length ? owing.map(r => hbar({ label: r.shopName, sub: r.route, value: rs(r.udhaarBalance), pct: r.udhaarBalance / top * 100, tone: r.udhaarBalance >= 5000 ? 'coral' : 'sage', href: `#/retailer/${encodeURIComponent(r.phone)}`, tip: `${r.shopName}, ${rs(r.udhaarBalance)}` })).join('') : `<div class="empty">${t('No old balances.')}</div>`}</div>
    </div>
    </div>
    ${s.lowStock.length ? `<h2>${t('Low stock')}</h2><div class="card">${s.lowStock.map(p => `<div class="spread"><span dir="ltr">${esc(p.name)}</span><b class="mono">${p.stock} ${esc(p.unit)}</b></div>`).join('')}</div>` : ''}
    <details class="card"><summary><b>${t('Recent activity')}</b></summary>
      <ul class="timeline" style="margin-top:12px">${auditRows.slice(0, 15).map(a => `<li><a href="#/order/${encodeURIComponent(a.orderId)}">${esc(a.orderId)}</a> <b>${esc(stateLabel(a.state))}</b>, ${esc(a.actor)}, ${ago(a.at)}</li>`).join('') || `<li>${t('Nothing yet')}</li>`}</ul></details>
    <div class="card small">${t('Signed in as')} <b>${esc(me?.name || '')}</b>, ${esc(me?.business || '')}</div>
    <div class="row" style="margin-top:12px">
      <button class="btn small no-print" id="logout">${t('Logout')}</button>
      ${!me?.demo ? `<a class="btn small no-print" href="#/start">${t(me?.setup === 'sample' ? 'Switch to a fresh shop' : 'Start over / sample data')}</a>` : ''}
      ${cfg.allowReset ? `<button class="btn danger small no-print" id="reset">${t('Reset data')}</button>` : ''}
    </div>
    <p class="small muted" dir="ltr">${esc(cfg.region)}, ${esc(cfg.store)}</p>`;
  const svg = $('.bars');
  const pick = key => { $$('.bars .col').forEach(g => g.classList.toggle('on', g.querySelector('.hit').dataset.day === key)); $('#dayDetail').innerHTML = detail(byKey[key]); };
  svg.addEventListener('click', e => { const h = e.target.closest('.hit'); if (h) pick(h.dataset.day); });
  svg.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('hit')) { e.preventDefault(); pick(e.target.dataset.day); } });
  $('#logout').addEventListener('click', logout);
  $('#reset')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Reset this shop’s data?'), `<p>${t('All orders, learned nicknames and stock changes go back to the starting sample data. This cannot be undone.')}</p>`, t('Reset')))) return;
    await api('/api/reset', { method: 'POST' }); await loadRefs(); toast(t('Data reset')); renderToday();
  });
}

// ---------------- retailer ----------------
async function renderRetailer(phone) {
  const d = await api(`/api/retailers/${encodeURIComponent(phone)}`);
  const r = d.retailer;
  app.innerHTML = `
    <a href="#/today" class="small">${t('← Today')}</a>
    <h1>${esc(r.shopName)}</h1>
    <p class="sub"><span dir="ltr">${esc(r.phone)}</span> · ${t('Balance')} ${rs(r.udhaarBalance)}</p>
    <div class="card">
      <label class="field">${t('Shop name')}</label><input type="text" id="rName" value="${esc(r.shopName)}">
      <label class="field">${t('Owner')}</label><input type="text" id="rOwner" value="${esc(r.owner)}">
      <label class="field">${t('Route')}</label><input type="text" id="rRoute" value="${esc(r.route)}" list="routes">
      <datalist id="routes"><option>Route A</option><option>Route B</option><option>Route C</option></datalist>
      <button class="btn primary small" id="saveR" style="margin-top:10px">${t('Save')}</button>
    </div>
    <div class="row"><button class="btn small" id="payR">${t('Record payment')}</button> <a class="btn small wa-btn" href="${esc(waLink(r.phone))}" target="_blank" rel="noopener">${WA_ICON}<span>${t('Chat on WhatsApp')}</span></a></div>
    ${d.payments?.length ? `<h2>${t('Payments')}</h2><div class="card table-wrap"><table><thead><tr><th>${t('Date')}</th><th>${t('Method')}</th><th class="num">${t('Amount')}</th><th class="num">${t('Balance')}</th></tr></thead>
      <tbody>${d.payments.map(p => `<tr><td>${new Date(p.at).toLocaleDateString()}</td><td>${esc(p.method)}${p.note ? `<div class="small muted">${esc(p.note)}</div>` : ''}</td><td class="num">${rs(p.amount)}</td><td class="num">${rs(p.balanceAfter)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <h2>${t('Orders')} (${d.orders.length})</h2>
    ${d.orders.map(o => `<a class="card order-card ${o.state}" href="#/order/${esc(o.id)}"><div class="spread"><b>${esc(o.id)}</b>${stateChip(o.state)}</div><div class="meta">${ago(o.createdAt)} · ${o.lines.length} ${t('items')}${o.total ? ' · ' + rs(o.total) : ''}</div></a>`).join('') || `<p class="muted">${t('No orders yet.')}</p>`}
    <h2>${t('WhatsApp messages')}</h2>
    <div class="wa">${d.messages.map(m => `<div class="wa-bubble ${m.direction === 'in' ? 'in' : ''}" dir="auto" style="margin-bottom:8px">${esc(m.body || (m.media ? t('voice note') : ''))}<div class="small muted">${ago(m.at)}${m.sid ? ' · ' + t('Sent via WhatsApp') : m.direction === 'out' ? ' · ' + t('via WhatsApp button') : ''}</div></div>`).join('') || `<p class="small muted">${t('No messages.')}</p>`}</div>`;
  $('#payR').addEventListener('click', async () => { if (await paymentDialog(r.phone, r.shopName, r.udhaarBalance)) renderRetailer(phone); });
  $('#saveR').addEventListener('click', async () => {
    await api(`/api/retailers/${encodeURIComponent(phone)}`, { method: 'PATCH', body: { shopName: $('#rName').value, owner: $('#rOwner').value, route: $('#rRoute').value } });
    toast(t('Saved')); renderRetailer(phone);
  });
}

document.addEventListener('click', e => {
  const a = e.target.closest('[data-wa-order]');
  if (a) api(`/api/orders/${encodeURIComponent(a.dataset.waOrder)}/whatsapp`, { method: 'POST' }).catch(() => {});
});

// ---------------- reminders ----------------
async function updateGrowthBadge() {
  try {
    const g = await api('/api/growth');
    const n = g.reorders.filter(x => !x.contactedRecently).length + g.udhaar.filter(x => !x.contactedRecently).length;
    const b = $('#growBadge'); b.hidden = !n; b.textContent = n;
    return g;
  } catch { return null; }
}
async function editAndSend(type, item) {
  const viaWa = cfg.twilio;
  const ok = await confirmDialog(t(type === 'reorder' ? 'Reorder message' : 'Balance reminder'),
    `<p class="small">${t('This goes to')} <b>${esc(item.shopName)}</b> (<span dir="ltr">${esc(item.phone)}</span>) — ${t(viaWa ? 'via WhatsApp' : 'It opens in your WhatsApp, ready to send.')} ${t('You can edit the message.')}</p>
     <textarea id="remBody" dir="ltr" style="min-height:220px">${esc(item.body)}</textarea>`, t(viaWa ? 'Approve & send' : 'Open in WhatsApp'));
  if (!ok) return false;
  const body = $('#remBody').value;
  if (!viaWa) openWhatsApp(item.phone, body);
  try {
    const r = await api('/api/reminders/send', { method: 'POST', body: { type, phone: item.phone, body, channel: viaWa ? 'twilio' : 'wa-link' } });
    toast(t(r.simulated ? 'Opened in WhatsApp · marked as reminded' : 'Sent on WhatsApp ✓'));
    updateGrowthBadge();
    return true;
  } catch (e) { toast(e.message, 4000); return false; }
}
async function paymentDialog(phone, shopName, balance) {
  const ok = await confirmDialog(`${t('Payment')} — ${shopName}`,
    `<p class="small">${t('Current balance')}: <b>${rs(balance)}</b></p>
     <label class="field" for="payAmt">${t('Amount (Rs)')}</label><input type="number" id="payAmt" min="1" inputmode="numeric" value="${Math.max(0, Math.round(balance))}">
     <label class="field" for="payMethod">${t('Method')}</label>
     <select id="payMethod"><option value="cash">${t('Cash')}</option><option value="jazzcash">JazzCash</option><option value="easypaisa">Easypaisa</option><option value="bank">Bank / Raast</option></select>
     <label class="field" for="payNote">${t('Note (optional)')}</label><input type="text" id="payNote">`, t('Record payment'));
  if (!ok) return false;
  try {
    const r = await api(`/api/retailers/${encodeURIComponent(phone)}/payment`, { method: 'POST', body: { amount: Number($('#payAmt').value), method: $('#payMethod').value, note: $('#payNote').value } });
    toast(`${t('Payment saved · new balance')} ${rs(r.retailer.udhaarBalance)}`);
    return true;
  } catch (e) { toast(e.message, 4000); return false; }
}
async function renderGrowth() {
  const g = await updateGrowthBadge() || await api('/api/growth');
  const dueR = g.reorders.filter(x => !x.contactedRecently);
  const tile = (v, k) => `<div class="tile"><div class="v">${v}</div><div class="k">${t(k)}</div></div>`;
  const maxD = Math.max(1, ...g.reorders.map(x => Math.max(x.daysSince, x.intervalDays))) * 1.1;
  const maxU = Math.max(1, ...g.udhaar.map(x => x.balance));
  app.innerHTML = `
    <div class="page-head"><h1>${t('Reminders')}</h1></div>
    <div class="tiles">
      ${tile(dueR.length, 'Shops due to reorder')}
      ${tile(rs(g.dueValue), 'Expected value of those orders')}
      ${tile(rs(g.udhaarTotal), 'Udhaar to collect (7+ days)')}
    </div>
    <h2>${t('Time to reorder')} (${g.reorders.length})</h2>
    ${g.reorders.length ? `<p class="key"><span><i></i>${t('days since')}</span><span><i class="tick"></i>${t('usual rhythm')}</span><span><i class="late"></i>${t('late')}</span></p><div class="cards sq">` + g.reorders.map((x, i) => {
      const late = x.overdueDays > 0;
      return `<div class="flip"><div class="flip-in">
        <button type="button" class="face flip-front" aria-label="${esc(x.shopName)}">
          <span class="hb-l"><b>${esc(x.shopName)}</b><small>${esc(x.route)}${x.contactedRecently ? ', ' + t('Sent') : ''}</small></span>
          ${track(x.daysSince, x.intervalDays, maxD)}
          <span class="hb-v">${rs(x.estTotal)}${late ? `<small>${t('{d} days late', { d: Math.ceil(x.overdueDays) })}</small>` : ''}</span></button>
        <div class="face flip-back"><h3>${esc(x.shopName)}</h3>
          <p>${t('every ~{d} days', { d: x.intervalDays })}<br>${t('last order {d} days ago', { d: Math.floor(x.daysSince) })}${late ? `<br>${t('{d} days late', { d: Math.ceil(x.overdueDays) })}` : ''}</p>
          <button class="btn small ${x.contactedRecently ? '' : 'primary'}" data-reorder="${i}">${t(x.contactedRecently ? 'Send again' : 'See message')}</button></div></div></div>`;
    }).join('') + '</div>' : `<div class="empty card">${t('No shop is due to reorder right now.')}</div>`}
    <h2>${t('Udhaar collection')} (${g.udhaar.length})</h2>
    ${g.udhaar.length ? `<div class="card">${g.udhaar.map((x, i) => `
      <div class="hb ur" data-tip="${esc(x.shopName)}, ${rs(x.balance)}">
        <a class="hb-l" href="#/retailer/${encodeURIComponent(x.phone)}"><b>${esc(x.shopName)}</b><small>${x.daysSincePayment != null ? t('last payment {d} days ago', { d: x.daysSincePayment }) : t('no payment recorded')}</small></a>
        <span class="hb-v">${rs(x.balance)}</span>
        <span class="ur-act">
          <button class="round-btn sm" data-pay="${i}" aria-label="${t('Record payment')}: ${esc(x.shopName)}"><i class="icon-wallet" aria-hidden="true"></i></button>
          <button class="round-btn sm" data-udhaar="${i}" aria-label="${t(x.contactedRecently ? 'Remind again' : 'Remind')}: ${esc(x.shopName)}"><i class="icon-paper-plane" aria-hidden="true"></i></button>
        </span>
        <span class="hb-t"><i style="--w:${(x.balance / maxU * 100).toFixed(1)}%"></i></span>
      </div>`).join('')}</div>` : `<div class="empty card">${t('No old balances.')}</div>`}
    ${g.sent.length ? `<h2>${t('Sent recently')}</h2><div class="card"><ul class="timeline">${g.sent.map(n => `<li><b>${esc(n.shopName)}</b>, ${t(n.type === 'reorder' ? 'reorder' : 'balance')}, ${ago(n.at)}${n.simulated ? ', ' + t('simulated') : ''}</li>`).join('')}</ul></div>` : ''}`;
  bindFlips();
  $$('[data-reorder]').forEach(b => b.addEventListener('click', async () => { if (await editAndSend('reorder', g.reorders[b.dataset.reorder])) renderGrowth(); }));
  $$('[data-udhaar]').forEach(b => b.addEventListener('click', async () => { if (await editAndSend('udhaar', g.udhaar[b.dataset.udhaar])) renderGrowth(); }));
  $$('[data-pay]').forEach(b => b.addEventListener('click', async () => { const x = g.udhaar[b.dataset.pay]; if (await paymentDialog(x.phone, x.shopName, x.balance)) renderGrowth(); }));
}

// ---------------- boot ----------------
initTips();
$('#navLogout').addEventListener('click', e => { e.preventDefault(); logout(); });
$('#brandLogo').innerHTML = LOGO(34);
$('#langBtn').addEventListener('click', () => { setLang(lang === 'ur' ? 'en' : 'ur'); route(); });
$('#demoBar button').addEventListener('click', () => { logout(); location.hash = '#/auth/signup'; });
(async () => {
  if (lang) applyLang();
  const splash = showSplash();
  try { cfg = await api('/api/config'); }
  catch (e) { await splash; app.innerHTML = `<div class="banner err">Server not reachable: ${esc(e.message)}</div>`; return; }
  await splash;
  applyLang();
  route();
})();
