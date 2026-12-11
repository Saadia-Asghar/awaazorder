// Awaaz Order — owner dashboard (no build step, plain ES modules)
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = n => 'Rs ' + Math.round(Number(n) || 0).toLocaleString('en-US');
const STATE_LABEL = {
  received: 'Mil gaya', transcribing: 'Sun raha hai…', parsed: 'Ready to approve', needs_review: 'Check karein',
  approved: 'Approved', confirmed: 'Confirmed', packed: 'Packed', delivered: 'Delivered', cancelled: 'Cancelled', failed: 'Failed', retailer_reply: 'Retailer ka jawab'
};
const UNITS = [['carton', 'peti / carton'], ['darjan', 'darjan (12)'], ['dabba', 'dabba'], ['piece', 'adad / packet'], ['kg', 'kg'], ['litre', 'litre']];
const WAITING = ['received', 'transcribing', 'parsed', 'needs_review'];
const SAMPLES = [
  'Haji sahib, do peti Tapal Danedar, aik carton Surf bara, teen darjan Lifebuoy, aur Dalda paanch kilo bhej do',
  'Assalam o alaikum bhai, 2 carton Olpers, 5 packet Shan biryani masala aur 10 kilo cheeni kal subah bhej dena',
  'tapal chota 3 darjan, sufi tail 5 litre do botal, rio biscuit 2 peti',
  'हाजी साहब दो पेटी टपाल दानेदार और तीन दर्जन लाइफबॉय और एक कार्टन सर्फ एक्सेल',
  'tang 2 dabbe rooh afza 6 botal knorr noodles 1 peti aur pepsi dedh darjan'
];

let cfg = {}, products = [], retailers = [], productById = {};
let pollTimer = null, currentView = null, loggedIn = false;

const getPin = () => { try { return localStorage.getItem('awaazPin') || ''; } catch { return api._pin || ''; } };
const setPin = v => { api._pin = v; try { localStorage.setItem('awaazPin', v); } catch {} };
async function api(path, opts = {}, retried = false) {
  const init = { ...opts, headers: { ...(opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(getPin() ? { 'X-Owner-Pin': getPin() } : {}), ...(opts.headers || {}) } };
  if (init.body && typeof init.body === 'object' && !(init.body instanceof FormData)) init.body = JSON.stringify(init.body);
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.pinRequired) {
    setPin(''); loggedIn = false;
    if (!['home', 'login'].includes(currentView)) location.hash = '#/login';
    throw new Error('Please log in');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function confirmDialog(title, bodyHtml, okText = 'OK') {
  const d = $('#confirmDialog');
  $('#dlgTitle').textContent = title; $('#dlgBody').innerHTML = bodyHtml; $('#dlgOk').textContent = okText;
  d.showModal();
  return new Promise(r => d.addEventListener('close', () => r(d.returnValue === 'ok'), { once: true }));
}
function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'abhi';
  if (s < 3600) return `${Math.floor(s / 60)} min pehle`;
  if (s < 86400) return `${Math.floor(s / 3600)} ghante pehle`;
  return new Date(iso).toLocaleDateString();
}
const stateChip = st => `<span class="state ${st}">${esc(STATE_LABEL[st] || st)}</span>`;
const srcIcon = src => src === 'whatsapp'
  ? '<span class="src" title="WhatsApp"><svg viewBox="0 0 24 24" fill="#25d366"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z"/></svg>WhatsApp</span>'
  : src === 'web-audio' ? '<span class="src">🎙 Web voice</span>' : '<span class="src">⌨ Typed</span>';

async function loadRefs() {
  [cfg, products, retailers] = await Promise.all([api('/api/config'), api('/api/products'), api('/api/retailers')]);
  productById = Object.fromEntries(products.map(p => [p.id, p]));
  $('#bizName').textContent = cfg.business?.name || '';
  const m = (on, label, title) => `<span class="mode ${on ? 'on' : ''}" title="${esc(title)}">${on ? '●' : '○'} ${label}</span>`;
  $('#modes').innerHTML = (cfg.transcribe ? m(true, 'Transcribe', `Amazon Transcribe (${cfg.transcribeLanguage})`) : m(Boolean(SR), 'Browser STT', 'Speech-to-text in Chrome (ur-PK / hi-IN)'))
    + m(cfg.s3, 'S3', 'Voice notes stored in Amazon S3') + (cfg.runtime === 'lambda' ? m(true, 'Lambda', 'Running on AWS Lambda') : '') + m(cfg.bedrock, 'Bedrock', cfg.bedrockModel || 'Bedrock off: rule parser')
    + m(cfg.store === 'dynamo', 'DynamoDB', `store: ${cfg.store}`) + m(cfg.twilio, 'WhatsApp', cfg.twilio ? 'Twilio sandbox connected' : 'Twilio off: messages simulated');
}
async function refreshProducts() { products = await api('/api/products'); productById = Object.fromEntries(products.map(p => [p.id, p])); }

// ---------------- router ----------------
function setTab(tab) { $$('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab)); }
async function route() {
  clearInterval(pollTimer); pollTimer = null;
  const needLogin = cfg.pinRequired && !getPin();
  const [, view, arg] = (location.hash || (needLogin ? '#/home' : '#/inbox')).split('/');
  currentView = view;
  window.scrollTo(0, 0);
  const isPublic = view === 'home' || view === 'login';
  document.body.classList.toggle('public', isPublic);
  if (!isPublic && needLogin) { location.hash = '#/login'; return; }
  if (!isPublic && !loggedIn) await enterApp();
  try {
    if (view === 'home') { await renderHome(); }
    else if (view === 'login') { await renderLogin(); }
    else if (view === 'order') { setTab('inbox'); await renderOrder(decodeURIComponent(arg)); }
    else if (view === 'new') { setTab('new'); await renderNew(); }
    else if (view === 'picklist') { setTab('picklist'); await renderPicklist(arg ? decodeURIComponent(arg) : ''); }
    else if (view === 'catalog') { setTab('catalog'); await renderCatalog(); }
    else if (view === 'today') { setTab('today'); await renderToday(); }
    else if (view === 'retailer') { setTab('today'); await renderRetailer(decodeURIComponent(arg)); }
    else if (view === 'growth') { setTab('growth'); await renderGrowth(); }
    else { setTab('inbox'); await renderInbox(arg || 'waiting'); }
  } catch (e) {
    app.innerHTML = `<div class="banner err">${esc(e.message)}</div>`;
  }
}
window.addEventListener('hashchange', route);

async function updateBadge() {
  try {
    const s = await api('/api/stats');
    const b = $('#waitBadge'); b.hidden = !s.waiting; b.textContent = s.waiting;
    return s;
  } catch { return null; }
}

// ---------------- inbox ----------------
async function renderInbox(filter) {
  const draw = async () => {
    const orders = await api('/api/orders');
    updateBadge();
    const sets = {
      waiting: orders.filter(o => WAITING.includes(o.state)),
      approved: orders.filter(o => ['approved', 'confirmed', 'packed'].includes(o.state)),
      all: orders
    };
    const list = sets[filter] || sets.waiting;
    const unsureFirst = filter === 'waiting' ? [...list].sort((a, b) => (b.state === 'needs_review') - (a.state === 'needs_review') || a.createdAt.localeCompare(b.createdAt)) : list;
    const next = sets.waiting.find(o => o.state !== 'transcribing' && o.state !== 'received');
    app.innerHTML = `
      <div class="spread"><div><h1>Inbox</h1><p class="sub">Har voice note yahan order ban kar aata hai. Approve ke baghair customer ko kuch nahi jata.</p></div>
      ${next ? `<a class="btn primary small" href="#/order/${esc(next.id)}">Agla order →</a>` : ''}</div>
      <div class="chips">
        ${[['waiting', `Waiting (${sets.waiting.length})`], ['approved', `Approved (${sets.approved.length})`], ['all', `All (${orders.length})`]]
          .map(([k, l]) => `<a class="chip ${k === filter ? 'active' : ''}" href="#/inbox/${k}">${l}</a>`).join('')}
      </div>
      ${unsureFirst.length ? unsureFirst.map(o => `
        <a class="card order-card ${o.state}" href="#/order/${esc(o.id)}">
          <div class="spread"><h3>${esc(o.shopName)}</h3>${stateChip(o.state)}</div>
          <div class="meta">${esc(o.id)} · ${srcIcon(o.source)} · ${ago(o.createdAt)}${o.route ? ' · ' + esc(o.route) : ''}</div>
          ${o.preview ? `<div class="preview">“${esc(o.preview)}…”</div>` : ''}
          <div class="counts"><span>${o.items} items</span>${o.unsure ? `<span class="warn">${o.unsure} check karein</span>` : ''}${o.total ? `<span>${rs(o.total)}</span>` : ''}${o.error ? '<span class="warn">⚠ needs typing</span>' : ''}${o.retailerReply ? '<span class="warn">💬 retailer replied</span>' : ''}</div>
        </a>`).join('') : `<div class="empty card"><p><b>Koi order baqi nahi.</b></p><p class="small">Send a WhatsApp voice note to the sandbox number, or use <a href="#/new">Naya order</a> to simulate a retailer.</p></div>`}`;
  };
  await draw();
  pollTimer = setInterval(() => currentView !== 'order' && draw().catch(() => {}), 3000);
}

// ---------------- order review ----------------
let rv = null; // { order, lines, preview, retailer }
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
  return text.split(/(\s+)/).map(t => hw.has(t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) ? `<mark>${esc(t)}</mark>` : esc(t)).join('');
}

function drawOrder() {
  const o = rv.order, r = rv.retailer || {};
  const editable = ['parsed', 'needs_review'].includes(o.state);
  const processing = ['received', 'transcribing'].includes(o.state);
  app.innerHTML = `
    <a href="#/inbox" class="small">← Inbox</a>
    <div class="spread" style="margin-top:6px"><h1>${esc(o.shopName)}</h1>${stateChip(o.state)}</div>
    <p class="sub">${esc(o.id)} · ${srcIcon(o.source)} · ${ago(o.createdAt)} · <a href="#/retailer/${encodeURIComponent(o.retailerPhone)}">${esc(o.retailerPhone)}</a>${r.route ? ' · ' + esc(r.route) : ''}${r.udhaarBalance ? ` · Baqaya ${rs(r.udhaarBalance)}` : ''}</p>
    ${o.retailerReply ? `<div class="banner err"><b>Retailer ka jawab (${ago(o.retailerReply.at)}):</b> “${esc(o.retailerReply.body)}” — call kar ke confirm karein; order khud cancel nahi hota.</div>` : ''}
    ${r.isNew ? `<div class="banner warn">Naya number. <a href="#/retailer/${encodeURIComponent(o.retailerPhone)}">Shop ka naam aur route add karein</a>.</div>` : ''}
    ${o.error ? `<div class="banner ${editable ? 'warn' : 'err'}">${esc(o.error)}</div>` : ''}
    ${processing ? `<div class="banner ok">${o.state === 'transcribing' ? 'Amazon Transcribe voice note sun raha hai… (10–30 sec)' : 'Order process ho raha hai…'}</div>` : ''}

    <div class="card">
      ${o.audio ? `<div class="audio-box"><audio controls preload="none" src="/api/orders/${encodeURIComponent(o.id)}/audio${getPin() ? '?pin=' + encodeURIComponent(getPin()) : ''}"></audio></div>` : ''}
      ${(o.transcript || o.text) ? `<div class="transcript" id="transcript">${transcriptHtml()}</div>
        ${o.transcript && o.roman && o.transcript !== o.roman && /[ऀ-ॿ؀-ۿ]/.test(o.transcript) ? `<details class="small muted" style="margin-top:6px"><summary>Original transcript</summary>${esc(o.transcript)}</details>` : ''}` : ''}
      ${o.processing ? `<p class="small muted" style="margin:8px 0 0">${o.processing.transcribeSeconds ? `Transcribe ${esc(o.processing.language)}: ${o.processing.transcribeSeconds}s · ` : ''}${o.processing.stt === 'browser' ? 'Speech-to-text in browser · ' : ''}Extracted by ${o.processing.extractor === 'bedrock' ? 'Amazon Bedrock' : 'rule parser'}${o.processing.bedrockError ? ' (Bedrock error, fell back)' : ''}</p>` : ''}
      ${editable ? `<details ${!o.lines.length ? 'open' : ''} style="margin-top:10px"><summary class="small"><b>${o.inputType === 'audio' && !o.transcript ? 'Sun kar likhein (type what you hear)' : 'Text theek karein aur dobara parse karein'}</b></summary>
        <textarea id="retype" placeholder="e.g. do peti tapal danedar, teen darjan lifebuoy">${esc(o.text || o.roman || '')}</textarea>
        <button class="btn small" id="reparse" style="margin-top:6px">Parse again</button></details>` : ''}
    </div>

    ${editable ? reviewHtml() : finalHtml()}
    ${auditHtml()}
  `;
  bindOrder();
  if (editable && rv.lines.length) schedulePreview(0);
}

function productOptions(selected) {
  return `<option value="">— product chunein —</option>` + products.map(p => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)} · ${rs(p.price)}/${esc(p.unit)}</option>`).join('');
}

function lineHtml(l, i) {
  const pv = rv.preview?.lines?.find(x => x.id === l.id) || l;
  const color = l.manual ? (l.productId ? 'green' : 'red') : (pv.color || l.color || 'red');
  const label = { green: 'Pakka', yellow: 'Check karein', red: 'Nahi mila' }[color];
  const alts = (l.alternatives || []).filter(a => productById[a] && a !== l.productId);
  return `
    <div class="line ${color}" data-id="${esc(l.id)}">
      <div class="spread"><span class="conf ${color}">${label}${l.confidence && !l.manual ? ` · ${Math.round(l.confidence * 100)}%` : ''}</span>
        <button class="iconbtn" data-act="remove" title="Remove line" aria-label="Remove line">×</button></div>
      ${l.heard ? `<div class="heard" data-act="hl" title="Tap to highlight in transcript">“${esc(l.heard)}”${l.matchedAlias ? ` <span class="small">(yaad hai: ${esc(l.matchedAlias)})</span>` : ''}</div>` : ''}
      <div class="line-grid">
        <select data-f="productId" aria-label="Product">${productOptions(l.productId)}</select>
        <div class="qty-row">
          <input type="number" min="0" step="0.5" inputmode="decimal" data-f="qty" value="${esc(l.qty)}" aria-label="Quantity">
          <select data-f="unit" aria-label="Unit">${UNITS.map(([u, t]) => `<option value="${u}" ${u === l.unit ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <span></span>
        </div>
      </div>
      ${alts.length && color !== 'green' ? `<div class="sugg">${alts.map(a => `<button class="chip" data-act="pick" data-pid="${a}">${esc(productById[a].name)}</button>`).join('')}</div>` : ''}
      <div class="calc" data-calc="${esc(l.id)}">${calcHtml(pv)}</div>
      <div data-stock="${esc(l.id)}">${stockHtml(pv)}</div>
    </div>`;
}
const calcHtml = pv => pv.productId ? `<span>= <b>${pv.qtyBase}</b> ${esc(pv.baseUnit || '')}${pv.cartonSize > 1 ? ` (carton = ${pv.cartonSize})` : ''}</span><span>${rs(pv.price)} × ${pv.qtyBase} = <b>${rs(pv.lineTotal)}</b></span>` : '<span>Product chunein</span>';
const stockHtml = pv => pv.shortfall ? `<div class="stockwarn">⚠ Stock sirf ${pv.available} ${esc(pv.baseUnit)}.
  <button class="chip" data-act="reduce" data-n="${pv.available}">${pv.available} kar dein</button>
  ${pv.substitute ? `<button class="chip" data-act="sub" data-pid="${pv.substitute.productId}">Badal kar ${esc(pv.substitute.name)}</button>` : ''}</div>` : '';

function reviewHtml() {
  return `
    <h2>Items (${rv.lines.length})</h2>
    <div id="lines">${rv.lines.map(lineHtml).join('')}</div>
    <button class="btn small" id="addLine">+ Item add karein</button>
    ${rv.order.notes ? `<div class="card" style="margin-top:12px"><b>Note:</b> ${esc(rv.order.notes)}</div>` : ''}
    <h2>Customer ko jane wala message</h2>
    <div class="wa"><div class="wa-head">To ${esc(rv.order.shopName)} · ${esc(rv.order.retailerPhone)} · ${rv.order.source === 'whatsapp' && cfg.twilio ? 'via WhatsApp' : 'simulated (not sent)'}</div>
      <div class="wa-bubble" id="msg">…</div></div>
    <div class="sticky-actions">
      <ul class="blockers" id="blockers"></ul>
      <div class="spread card" style="margin:0">
        <div><div class="small muted">Kul</div><div class="total" id="total">…</div></div>
        <button class="btn primary" id="approve" disabled>Approve &amp; send ✓</button>
      </div>
    </div>`;
}

function finalHtml() {
  const o = rv.order;
  const lines = o.lines || [];
  const conf = o.confirmation;
  const next = { approved: ['packed', 'delivered'], confirmed: ['packed', 'delivered'], packed: ['delivered'] }[o.state] || [];
  return `
    <h2>Items</h2>
    <div class="card table-wrap"><table>
      <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Total</th></tr></thead>
      <tbody>${lines.map(l => `<tr><td>${esc(l.productName || '—')}<div class="small muted">“${esc(l.heard || '')}”</div></td><td class="num">${esc(l.qty)} ${esc(({ carton: 'peti', piece: l.baseUnit || 'adad' })[l.unit] || l.unit)}<div class="small muted">${l.qtyBase} ${esc(l.baseUnit || '')}</div></td><td class="num">${rs(l.lineTotal)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="2">Kul</th><th class="num">${rs(o.total)}</th></tr></tfoot>
    </table>
    ${o.metrics ? `<p class="small muted">Approved ${o.metrics.minutesToApprove} min after it arrived · ${o.metrics.linesEdited} of ${o.metrics.linesParsed} lines edited · ${o.metrics.aliasesLearned} nicknames learned</p>` : ''}</div>
    ${conf ? `<h2>Confirmation</h2><div class="wa"><div class="wa-head">${conf.simulated ? 'Simulated — ' + esc(conf.reason || '') : conf.error ? 'Send failed: ' + esc(conf.error) : 'Sent via WhatsApp · ' + esc(conf.sid || '')} · ${ago(conf.at)}</div><div class="wa-bubble">${esc(conf.body)}</div></div>` : ''}
    <div class="row no-print" style="margin-top:12px">
      ${next.map(s => `<button class="btn ${s === 'delivered' ? 'primary' : ''}" data-status="${s}">${s === 'packed' ? 'Mark packed' : 'Mark delivered'}</button>`).join('')}
      ${!['delivered', 'cancelled'].includes(o.state) ? '<button class="btn danger" data-status="cancelled">Cancel order</button>' : ''}
    </div>`;
}

function auditHtml() {
  if (!rv.audit?.length) return '';
  return `<details class="card" style="margin-top:16px"><summary><b>Audit log</b> <span class="small muted">(${rv.audit.length} steps)</span></summary>
    <ul class="timeline" style="margin-top:10px">${rv.audit.map(a => `<li><b>${esc(STATE_LABEL[a.state] || a.state)}</b> · ${esc(a.actor)} · ${new Date(a.at).toLocaleTimeString()}
      ${a.edits !== undefined ? `<span class="muted"> · ${a.edits} edits</span>` : ''}${a.learned?.length ? `<span class="muted"> · learned: ${esc(a.learned.join(', '))}</span>` : ''}${a.extractor ? `<span class="muted"> · ${esc(a.extractor)}</span>` : ''}${a.simulated ? '<span class="muted"> · simulated send</span>' : ''}${a.error ? `<span class="muted"> · ${esc(a.error)}</span>` : ''}</li>`).join('')}</ul></details>`;
}

function bindOrder() {
  const id = rv.order.id;
  $('#reparse')?.addEventListener('click', async () => {
    const text = $('#retype').value.trim();
    if (!text) return toast('Pehle order likhein');
    $('#reparse').disabled = true;
    try { await api(`/api/orders/${encodeURIComponent(id)}/reprocess`, { method: 'POST', body: { text } }); await renderOrder(id); toast('Dobara parse ho gaya'); }
    catch (e) { toast(e.message); $('#reparse').disabled = false; }
  });
  $$('[data-status]').forEach(b => b.addEventListener('click', async () => {
    const st = b.dataset.status;
    if (st === 'cancelled' && !(await confirmDialog('Order cancel karein?', `<p>${esc(rv.order.id)} cancel ho jaye ga aur reserved stock wapas aa jaye ga.</p>`, 'Cancel order'))) return;
    try { await api(`/api/orders/${encodeURIComponent(id)}/status`, { method: 'POST', body: { state: st } }); toast('Updated'); await renderOrder(id); }
    catch (e) { toast(e.message); }
  }));
  const linesEl = $('#lines');
  if (!linesEl) return;
  linesEl.addEventListener('change', e => {
    const lineEl = e.target.closest('.line'); if (!lineEl) return;
    const l = rv.lines.find(x => x.id === lineEl.dataset.id); const f = e.target.dataset.f;
    if (f === 'productId') { l.productId = e.target.value || null; l.manual = true; l.confidence = 1; redrawLines(); }
    else if (f === 'unit') { l.unit = e.target.value; l.manual = l.manual || false; schedulePreview(); }
  });
  linesEl.addEventListener('input', e => {
    if (e.target.dataset.f !== 'qty') return;
    const l = rv.lines.find(x => x.id === e.target.closest('.line').dataset.id);
    l.qty = Number(e.target.value); schedulePreview();
  });
  linesEl.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    const lineEl = btn.closest('.line'); const l = rv.lines.find(x => x.id === lineEl.dataset.id);
    const act = btn.dataset.act;
    if (act === 'remove') { rv.lines = rv.lines.filter(x => x !== l); redrawLines(); }
    if (act === 'pick' || act === 'sub') { l.productId = btn.dataset.pid; l.manual = true; l.confidence = 1; if (act === 'sub') { l.unit = 'piece'; l.qty = (rv.preview?.lines?.find(x => x.id === l.id)?.qtyBase) || l.qty; } redrawLines(); }
    if (act === 'reduce') { const pv = rv.preview?.lines?.find(x => x.id === l.id); l.unit = 'piece'; l.qty = Number(btn.dataset.n); if (pv) l.manual = true; redrawLines(); }
    if (act === 'hl') { rv.highlight = l.heard; const t = $('#transcript'); if (t) { t.innerHTML = transcriptHtml(); t.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
  });
  $('#addLine').addEventListener('click', () => {
    rv.lines.push({ id: 'M' + Date.now().toString(36), heard: '', productId: null, qty: 1, unit: 'carton', confidence: 1, manual: true, alternatives: [] });
    redrawLines();
  });
  $('#approve').addEventListener('click', approveFlow);
}
function redrawLines() { $('#lines').innerHTML = rv.lines.map(lineHtml).join(''); $('h2').textContent = `Items (${rv.lines.length})`; schedulePreview(0); }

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
        const mine = rv.lines.find(x => x.id === l.id);
        if (el && mine?.manual) { el.classList.remove('yellow', 'red', 'green'); el.classList.add(l.productId ? 'green' : 'red'); }
      }
      $('#msg').textContent = pv.message;
      $('#total').textContent = rs(pv.total);
      const unsure = rv.lines.filter(l => !l.manual && (pv.lines.find(x => x.id === l.id)?.color) === 'yellow').length;
      const blockers = [...pv.blocking];
      $('#blockers').innerHTML = blockers.map(b => `<li>${esc(b)}</li>`).join('') + (unsure && !blockers.length ? `<li style="color:var(--amber)">${unsure} item(s) yellow hain — check kar ke approve karein</li>` : '');
      $('#approve').disabled = blockers.length > 0;
    } catch (e) { toast(e.message); }
  }, delay);
}

async function approveFlow() {
  const pv = rv.preview; if (!pv) return;
  const viaWa = rv.order.source === 'whatsapp' && cfg.twilio;
  const ok = await confirmDialog('Approve karein aur bhej dein?',
    `<p class="small">${viaWa ? 'Yeh message WhatsApp par' : 'Yeh message (simulated)'} <b>${esc(rv.order.shopName)}</b> (${esc(rv.order.retailerPhone)}) ko jaye ga. Stock reserve ho jaye ga.</p>
     <div class="wa"><div class="wa-bubble">${esc(pv.message)}</div></div>`, viaWa ? 'Approve & send' : 'Approve');
  if (!ok) return;
  $('#approve').disabled = true;
  try {
    const res = await api(`/api/orders/${encodeURIComponent(rv.order.id)}/approve`, { method: 'POST', body: { lines: rv.lines } });
    await refreshProducts();
    toast(res.learned?.length ? `Approved ✓ · Naye naam yaad: ${res.learned.map(a => a.text).join(', ')}` : 'Approved ✓', 4000);
    await renderOrder(rv.order.id);
  } catch (e) { toast(e.message, 4000); $('#approve').disabled = false; }
}

// ---------------- browser speech-to-text (Chrome Web Speech API) ----------------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const STT_LANGS = [['ur-PK', 'Urdu (Pakistan)'], ['hi-IN', 'Hindi / Urdu (bol chaal)'], ['pa-IN', 'Punjabi'], ['en-IN', 'English']];
function startDictation(lang, onText) {
  if (!SR) return null;
  const rec = new SR();
  rec.lang = lang; rec.continuous = true; rec.interimResults = true;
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
const langSelect = id => `<select id="${id}" style="max-width:220px">${STT_LANGS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;

// ---------------- new order (retailer simulator) ----------------
async function renderNew() {
  retailers = await api('/api/retailers');
  app.innerHTML = `
    <h1>Naya order</h1>
    <p class="sub">Retailer ki taraf se order bhejein — WhatsApp sandbox ke baghair demo ke liye.</p>
    <div class="card">
      <label class="field" for="who">Kaun bhej raha hai? (synthetic shop)</label>
      <select id="who">${retailers.map(r => `<option value="${esc(r.phone)}" ${r.shopName.startsWith('Shabbir') ? 'selected' : ''}>${esc(r.shopName)} · ${esc(r.route)}</option>`).join('')}</select>
      <div class="tabs2" style="margin-top:14px">
        <button class="chip active" data-mode="voice">🎙 Voice note</button>
        <button class="chip" data-mode="text">⌨ Likh kar</button>
        <button class="chip" data-mode="file">📁 Audio file</button>
      </div>
      <div id="modeBody"></div>
    </div>
    ${cfg.twilio ? `<div class="card small"><b>Real WhatsApp:</b> join the Twilio sandbox, then send a voice note to <b>${esc(cfg.twilioFrom.replace('whatsapp:', ''))}</b>. It lands in the Inbox automatically.</div>` : ''}`;
  const body = $('#modeBody');
  const modes = {
    voice: () => {
      body.innerHTML = `${!cfg.transcribe ? (SR ? `<div class="row small" style="margin-bottom:6px"><span class="muted">Zubaan:</span> ${langSelect('sttLang')}</div><p class="small muted" style="margin:0 0 6px">Speech-to-text runs in this browser while you record; the audio is kept as proof.</p>` : '<div class="banner warn small">This browser has no speech-to-text (use Chrome or Edge). You can still record and type what you hear on the review screen.</div>') : ''}
        <button class="rec" id="rec" aria-label="Record"><svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
        <p class="small muted" style="text-align:center" id="recHint">Dabayein aur bolein — phir dobara dabayein</p>
        <div class="transcript" id="liveText" hidden></div>
        <div id="recOut"></div>`;
      let mr, chunks = [], t0, timer, dict = null, heard = '';
      $('#rec').addEventListener('click', async () => {
        if (mr && mr.state === 'recording') { mr.stop(); return; }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
          mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined); chunks = [];
          mr.ondataavailable = e => e.data.size && chunks.push(e.data);
          mr.onstop = () => {
            stream.getTracks().forEach(t => t.stop()); clearInterval(timer);
            if (dict) { dict.stop(); heard = dict.text() || heard; dict = null; }
            $('#rec').classList.remove('on'); $('#recHint').textContent = 'Recorded. Dobara record karne ke liye dabayein.';
            const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
            const url = URL.createObjectURL(blob);
            $('#recOut').innerHTML = `<audio controls src="${url}" style="width:100%"></audio>
              ${!cfg.transcribe ? `<label class="field">Suna gaya text (theek kar sakte hain)</label><textarea id="saidText" placeholder="do peti tapal danedar…">${esc(heard)}</textarea>` : ''}
              <button class="btn primary block" id="sendVoice" style="margin-top:10px">Voice note bhejein →</button>`;
            $('#sendVoice').addEventListener('click', async () => {
              const fd = new FormData();
              const ext = (blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm');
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
          timer = setInterval(() => ($('#recHint').textContent = `Recording… ${Math.round((Date.now() - t0) / 1000)}s — rokne ke liye dabayein`), 500);
        } catch (e) { toast('Mic not available: ' + e.message); }
      });
    },
    text: () => {
      body.innerHTML = `<label class="field" for="otext">Order (Roman Urdu, Urdu, Hindi ya English)</label>
        <textarea id="otext" placeholder="do peti tapal danedar, teen darjan lifebuoy…"></textarea>
        ${SR ? `<div class="row" style="margin-top:6px">${langSelect('dictLang')}<button class="btn small" id="dictBtn" type="button">🎤 Bol kar likhein</button></div>` : ''}
        <p class="small muted">Samples:</p>
        <div class="row">${SAMPLES.map((s, i) => `<button class="chip sample" data-s="${i}">${esc(s.slice(0, 60))}…</button>`).join('')}</div>
        <button class="btn primary block" id="sendText" style="margin-top:12px">Order bhejein →</button>`;
      body.addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (b) $('#otext').value = SAMPLES[b.dataset.s]; });
      let dictT = null;
      $('#dictBtn')?.addEventListener('click', () => {
        if (dictT) { dictT.stop(); dictT = null; $('#dictBtn').textContent = '🎤 Bol kar likhein'; return; }
        const before = $('#otext').value ? $('#otext').value + ' ' : '';
        dictT = startDictation($('#dictLang').value, all => ($('#otext').value = before + all));
        if (dictT) $('#dictBtn').textContent = '⏹ Rok dein';
      });
      $('#sendText').addEventListener('click', async () => {
        const text = $('#otext').value.trim(); if (!text) return toast('Order likhein');
        $('#sendText').disabled = true;
        try { const o = await api('/api/orders/text', { method: 'POST', body: { phone: $('#who').value, text } }); location.hash = `#/order/${o.id}`; }
        catch (e) { toast(e.message); $('#sendText').disabled = false; }
      });
    },
    file: () => {
      body.innerHTML = `<label class="field" for="afile">WhatsApp voice note (.ogg / .opus / .m4a / .mp3 / .wav)</label>
        <input type="file" id="afile" accept="audio/*,.ogg,.opus,.m4a,.mp3,.wav,.webm">
        <label class="field">Optional: what was said</label><textarea id="ftext"></textarea>
        <button class="btn primary block" id="sendFile" style="margin-top:12px">Upload →</button>`;
      $('#sendFile').addEventListener('click', async () => {
        const f = $('#afile').files[0]; if (!f) return toast('File chunein');
        const fd = new FormData(); fd.append('audio', f); fd.append('phone', $('#who').value);
        if ($('#ftext').value) fd.append('text', $('#ftext').value);
        $('#sendFile').disabled = true;
        try { const o = await api('/api/orders/audio', { method: 'POST', body: fd }); location.hash = `#/order/${o.id}`; }
        catch (e) { toast(e.message); $('#sendFile').disabled = false; }
      });
    }
  };
  $$('[data-mode]').forEach(b => b.addEventListener('click', () => {
    $$('[data-mode]').forEach(x => x.classList.toggle('active', x === b)); modes[b.dataset.mode]();
  }));
  modes.voice();
}

// ---------------- pick list ----------------
async function renderPicklist(routeName) {
  retailers = await api('/api/retailers');
  const routes = [...new Set(retailers.map(r => r.route))].sort();
  const pl = await api('/api/picklist' + (routeName ? `?route=${encodeURIComponent(routeName)}` : ''));
  const biz = cfg.business?.name || '';
  app.innerHTML = `
    <div class="spread"><div><h1>Pick list</h1><p class="sub">Approved orders, packing ke liye. ${esc(pl.route)}</p></div>
      <button class="btn small no-print" onclick="window.print()">Print</button></div>
    <div class="chips no-print">
      <a class="chip ${!routeName ? 'active' : ''}" href="#/picklist">All</a>
      ${routes.map(r => `<a class="chip ${r === routeName ? 'active' : ''}" href="#/picklist/${encodeURIComponent(r)}">${esc(r)}</a>`).join('')}
    </div>
    ${pl.items.length ? `
    <div class="card table-wrap"><table>
      <thead><tr><th>Item</th><th class="num">Peti</th><th class="num">Khula</th><th class="num">Total</th><th class="num">Shops</th></tr></thead>
      <tbody>${pl.items.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${i.cartons}</td><td class="num">${i.loose}</td><td class="num">${i.qtyBase} ${esc(i.unit)}</td><td class="num">${i.shops}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="row no-print" style="margin-bottom:8px"><button class="btn small" id="allPacked">Sab packed mark karein</button></div>
    <h2>Challans (${pl.orders.length})</h2>
    ${pl.orders.map(o => `<div class="card challan">
      <div class="spread"><div><b>${esc(o.shopName)}</b><div class="small muted">${esc(o.id)} · ${esc(o.retailerPhone)} · ${esc(o.route)}</div></div><div class="small muted">${esc(biz)}<br>${new Date().toLocaleDateString()}</div></div>
      <table style="margin-top:8px"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
      <tbody>${o.lines.map(l => `<tr><td>${esc(l.productName)}</td><td class="num">${l.qtyBase} ${esc(l.baseUnit)}</td><td class="num">${rs(l.price)}</td><td class="num">${rs(l.lineTotal)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th colspan="3">Total</th><th class="num">${rs(o.total)}</th></tr></tfoot></table>
      <p class="small muted">Received by: ____________ &nbsp; · SYNTHETIC DEMO DATA</p>
    </div>`).join('')}` : '<div class="empty card">Abhi koi approved order nahi.</div>'}`;
  $('#allPacked')?.addEventListener('click', async () => {
    for (const o of pl.orders) await api(`/api/orders/${encodeURIComponent(o.id)}/status`, { method: 'POST', body: { state: 'packed' } }).catch(() => {});
    toast(`${pl.orders.length} orders packed`); renderPicklist(routeName);
  });
}

// ---------------- catalog & aliases ----------------
async function renderCatalog() {
  await refreshProducts();
  const aliases = await api('/api/aliases');
  const learned = aliases.filter(a => a.addedBy !== 'seed');
  app.innerHTML = `
    <h1>Catalog</h1>
    <p class="sub">Products, stock aur customers ke istemal kiye naam (nicknames). Har correction se naam yaad hota hai.</p>
    <h2>Nicknames (${aliases.length}) · ${learned.length} learned</h2>
    <div class="card">
      <div class="row" style="align-items:stretch">
        <input type="text" id="aliasText" placeholder="e.g. laal dabba chai" style="flex:1;min-width:160px">
        <select id="aliasProduct" style="flex:1;min-width:180px">${productOptions('')}</select>
        <button class="btn small" id="addAlias">Add</button>
      </div>
      <div class="table-wrap" style="margin-top:10px"><table>
        <thead><tr><th>Customer kehta hai</th><th>Matlab</th><th>Source</th><th></th></tr></thead>
        <tbody>${aliases.map(a => `<tr class="${a.addedBy !== 'seed' ? 'alias-new' : ''}"><td><b>${esc(a.text)}</b></td><td>${esc(productById[a.productId]?.name || a.productId)}</td>
          <td class="small muted">${a.addedBy === 'seed' ? 'seed' : `learned${a.fromOrder ? ' · ' + esc(a.fromOrder) : ''}`}</td>
          <td><button class="btn small ghost" data-del="${esc(a.text)}" aria-label="Delete">×</button></td></tr>`).join('')}</tbody>
      </table></div>
    </div>
    <h2>Products (${products.length})</h2>
    <div class="card table-wrap"><table>
      <thead><tr><th>Product</th><th class="num">Price</th><th class="num">Carton</th><th class="num">Stock</th></tr></thead>
      <tbody>${products.map(p => `<tr><td>${esc(p.name)}<div class="small muted">${esc(p.id)} · ${esc((p.keywords || []).join(', '))}</div></td>
        <td class="num">${rs(p.price)}<div class="small muted">/${esc(p.unit)}</div></td><td class="num">${p.cartonSize}</td>
        <td class="num"><input class="stock-input mono" type="number" min="0" value="${p.stock}" data-stock-id="${p.id}" aria-label="Stock for ${esc(p.name)}" ${p.stock < p.cartonSize ? 'style="border-color:var(--red)"' : ''}></td></tr>`).join('')}</tbody>
    </table></div>`;
  $('#addAlias').addEventListener('click', async () => {
    const text = $('#aliasText').value.trim(), productId = $('#aliasProduct').value;
    if (!text || !productId) return toast('Naam aur product dono chahiye');
    await api('/api/aliases', { method: 'POST', body: { text, productId } }); toast('Nickname saved'); renderCatalog();
  });
  $$('[data-del]').forEach(b => b.addEventListener('click', async () => {
    await api(`/api/aliases/${encodeURIComponent(b.dataset.del)}`, { method: 'DELETE' }); toast('Nickname removed'); renderCatalog();
  }));
  $$('[data-stock-id]').forEach(inp => inp.addEventListener('change', async () => {
    await api(`/api/products/${inp.dataset.stockId}`, { method: 'PATCH', body: { stock: Number(inp.value) } }); toast('Stock updated');
  }));
}

// ---------------- today ----------------
async function renderToday() {
  const [s, rets, auditRows] = await Promise.all([api('/api/stats'), api('/api/retailers'), api('/api/audit')]);
  const tile = (v, k) => `<div class="tile"><div class="v">${v}</div><div class="k">${k}</div></div>`;
  app.innerHTML = `
    <h1>Aaj ka hisaab</h1>
    <p class="sub">Orders, waqt ki bachat aur stock — ek nazar mein.</p>
    <div class="tiles">
      ${tile(s.waiting, 'Orders waiting for you')}
      ${tile(s.waiting ? s.oldestWaitingMin + ' min' : '—', 'Oldest waiting')}
      ${tile(s.todayOrders, 'Orders today')}
      ${tile(rs(s.todayValue), 'Approved value today')}
      ${tile(s.avgMinutesToApprove ?? '—', 'Avg minutes, note → approved')}
      ${tile(s.lineAccuracy != null ? s.lineAccuracy + '%' : '—', 'Lines approved without edits')}
      ${tile(s.aliasesLearned, 'Nicknames learned')}
      ${tile(s.deliveredToday, 'Delivered today')}
      ${tile(s.lowStock.length, 'Low-stock items')}
    </div>
    ${s.lowStock.length ? `<h2>Stock kam hai</h2><div class="card">${s.lowStock.map(p => `<div class="spread"><span>${esc(p.name)}</span><b class="mono">${p.stock} ${esc(p.unit)}</b></div>`).join('')}</div>` : ''}
    <h2>Retailers aur baqaya (udhaar)</h2>
    <div class="card table-wrap"><table><thead><tr><th>Shop</th><th>Route</th><th class="num">Baqaya</th></tr></thead>
      <tbody>${rets.sort((a, b) => b.udhaarBalance - a.udhaarBalance).map(r => `<tr><td><a href="#/retailer/${encodeURIComponent(r.phone)}">${esc(r.shopName)}</a>${r.isNew ? ' <span class="state needs_review">new</span>' : ''}</td><td>${esc(r.route)}</td><td class="num">${rs(r.udhaarBalance)}</td></tr>`).join('')}</tbody></table></div>
    <h2>Recent activity</h2>
    <div class="card"><ul class="timeline">${auditRows.slice(0, 15).map(a => `<li><a href="#/order/${encodeURIComponent(a.orderId)}">${esc(a.orderId)}</a> · <b>${esc(STATE_LABEL[a.state] || a.state)}</b> · ${esc(a.actor)} · ${ago(a.at)}</li>`).join('') || '<li>Nothing yet</li>'}</ul></div>
    <div class="row" style="margin-top:12px">
      ${cfg.pinRequired ? '<button class="btn small no-print" id="logout">Logout</button>' : ''}
      ${cfg.allowReset ? '<button class="btn danger small no-print" id="reset">Reset demo data</button>' : ''}
    </div>
    <p class="small muted">AWS region ${esc(cfg.region)} · store ${esc(cfg.store)} · all data synthetic.</p>`;
  $('#logout')?.addEventListener('click', logout);
  $('#reset')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Reset demo data?', '<p>All orders, learned nicknames and stock changes go back to the seed data. This cannot be undone.</p>', 'Reset'))) return;
    await api('/api/reset', { method: 'POST' }); await loadRefs(); toast('Demo reset'); renderToday();
  });
}

async function renderRetailer(phone) {
  const d = await api(`/api/retailers/${encodeURIComponent(phone)}`);
  const r = d.retailer;
  app.innerHTML = `
    <a href="#/today" class="small">← Today</a>
    <h1>${esc(r.shopName)}</h1>
    <p class="sub">${esc(r.phone)} · Baqaya ${rs(r.udhaarBalance)}</p>
    <div class="card">
      <label class="field">Shop name</label><input type="text" id="rName" value="${esc(r.shopName)}">
      <label class="field">Owner</label><input type="text" id="rOwner" value="${esc(r.owner)}">
      <label class="field">Route</label><input type="text" id="rRoute" value="${esc(r.route)}" list="routes">
      <datalist id="routes"><option>Route A</option><option>Route B</option><option>Route C</option></datalist>
      <button class="btn primary small" id="saveR" style="margin-top:10px">Save</button>
    </div>
    <div class="row"><button class="btn small" id="payR">Payment record karein</button></div>
    ${d.payments?.length ? `<h2>Payments</h2><div class="card table-wrap"><table><thead><tr><th>Date</th><th>Tareeqa</th><th class="num">Raqam</th><th class="num">Baqaya</th></tr></thead>
      <tbody>${d.payments.map(p => `<tr><td>${new Date(p.at).toLocaleDateString()}</td><td>${esc(p.method)}${p.note ? `<div class="small muted">${esc(p.note)}</div>` : ''}</td><td class="num">${rs(p.amount)}</td><td class="num">${rs(p.balanceAfter)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <h2>Orders (${d.orders.length})</h2>
    ${d.orders.map(o => `<a class="card order-card ${o.state}" href="#/order/${esc(o.id)}"><div class="spread"><b>${esc(o.id)}</b>${stateChip(o.state)}</div><div class="meta">${ago(o.createdAt)} · ${o.lines.length} items${o.total ? ' · ' + rs(o.total) : ''}</div></a>`).join('') || '<p class="muted">No orders yet.</p>'}
    <h2>WhatsApp messages</h2>
    <div class="wa">${d.messages.map(m => `<div class="wa-bubble" style="${m.direction === 'in' ? 'margin-left:0;margin-right:auto;background:#fff' : ''};margin-bottom:8px">${esc(m.body || (m.media ? '🎙 voice note' : ''))}<div class="small muted">${ago(m.at)}${m.simulated ? ' · simulated' : ''}</div></div>`).join('') || '<p class="small muted">No messages.</p>'}</div>`;
  $('#payR').addEventListener('click', async () => { if (await paymentDialog(r.phone, r.shopName, r.udhaarBalance)) renderRetailer(phone); });
  $('#saveR').addEventListener('click', async () => {
    await api(`/api/retailers/${encodeURIComponent(phone)}`, { method: 'PATCH', body: { shopName: $('#rName').value, owner: $('#rOwner').value, route: $('#rRoute').value } });
    toast('Saved'); renderRetailer(phone);
  });
}

// ---------------- reminders: reorder nudges & udhaar ----------------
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
  const ok = await confirmDialog(type === 'reorder' ? 'Dobara order ka paigham' : 'Baqaya yaad-dahani',
    `<p class="small">${viaWa ? 'WhatsApp par' : 'Simulated (Twilio off):'} <b>${esc(item.shopName)}</b> (${esc(item.phone)}) ko jaye ga. Message theek kar sakte hain.</p>
     <textarea id="remBody" style="min-height:220px">${esc(item.body)}</textarea>`, viaWa ? 'Approve & send' : 'Approve');
  if (!ok) return false;
  try {
    const r = await api('/api/reminders/send', { method: 'POST', body: { type, phone: item.phone, body: $('#remBody').value } });
    toast(r.simulated ? 'Approved · simulated send (Twilio off)' : 'Sent on WhatsApp ✓');
    updateGrowthBadge();
    return true;
  } catch (e) { toast(e.message, 4000); return false; }
}

async function paymentDialog(phone, shopName, balance) {
  const ok = await confirmDialog(`Payment — ${shopName}`,
    `<p class="small">Abhi baqaya: <b>${rs(balance)}</b></p>
     <label class="field" for="payAmt">Raqam (Rs)</label><input type="number" id="payAmt" min="1" inputmode="numeric" value="${Math.max(0, Math.round(balance))}">
     <label class="field" for="payMethod">Tareeqa</label>
     <select id="payMethod"><option value="cash">Naqad (cash)</option><option value="jazzcash">JazzCash</option><option value="easypaisa">Easypaisa</option><option value="bank">Bank / Raast</option></select>
     <label class="field" for="payNote">Note (optional)</label><input type="text" id="payNote" placeholder="e.g. TID ya rider ka naam">`, 'Record payment');
  if (!ok) return false;
  try {
    const r = await api(`/api/retailers/${encodeURIComponent(phone)}/payment`, { method: 'POST', body: { amount: Number($('#payAmt').value), method: $('#payMethod').value, note: $('#payNote').value } });
    toast(`Payment saved · naya baqaya ${rs(r.retailer.udhaarBalance)}`);
    return true;
  } catch (e) { toast(e.message, 4000); return false; }
}

async function renderGrowth() {
  const g = await updateGrowthBadge() || await api('/api/growth');
  const dueR = g.reorders.filter(x => !x.contactedRecently), dueU = g.udhaar.filter(x => !x.contactedRecently);
  const tile = (v, k) => `<div class="tile"><div class="v">${v}</div><div class="k">${k}</div></div>`;
  const unitW = u => ({ carton: 'peti', darjan: 'darjan', dabba: 'dabba', kg: 'kg', litre: 'litre' }[u] || 'adad');
  app.innerHTML = `
    <h1>Reminders</h1>
    <p class="sub">Har dukaan ke apne order ke hisaab se: kis ka dobara order ka waqt hai, aur kis ka baqaya. Har message aap dekh kar approve karte hain.</p>
    <div class="tiles">
      ${tile(dueR.length, 'Shops due to reorder')}
      ${tile(rs(g.dueValue), 'Expected value of those orders')}
      ${tile(rs(g.udhaarTotal), 'Udhaar to collect (7+ days)')}
    </div>

    <h2>Dobara order ka waqt (${g.reorders.length})</h2>
    ${g.reorders.length ? g.reorders.map((x, i) => `
      <div class="card">
        <div class="spread"><div><b>${esc(x.shopName)}</b><div class="small muted">${esc(x.route)} · har ~${x.intervalDays} din · aakhri order ${Math.floor(x.daysSince)} din pehle${x.overdueDays > 0 ? ` · <b style="color:var(--amber)">${Math.ceil(x.overdueDays)} din late</b>` : ''}</div></div>
          ${x.contactedRecently ? '<span class="state approved">Bheja ja chuka</span>' : '<span class="state needs_review">Due</span>'}</div>
        <ul class="small" style="margin:8px 0 8px 18px;padding:0">${x.items.map(it => `<li>${esc(it.qty)} ${unitW(it.unit)} ${esc(it.name)} <span class="muted">· ${it.timesOrdered}/${x.pastOrders} orders${it.stock < it.qtyBase ? ' · <b style="color:var(--red)">stock kam</b>' : ''}</span></li>`).join('')}</ul>
        <div class="spread"><span class="small muted">Andaazan <b>${rs(x.estTotal)}</b> · ${x.pastOrders} pichle orders</span>
          <button class="btn small ${x.contactedRecently ? '' : 'primary'}" data-reorder="${i}">${x.contactedRecently ? 'Dobara bhejein' : 'Message dekhein'}</button></div>
      </div>`).join('') : '<div class="empty card">Abhi kisi dukaan ka reorder due nahi.</div>'}

    <h2>Baqaya wasooli (${g.udhaar.length})</h2>
    ${g.udhaar.length ? g.udhaar.map((x, i) => `
      <div class="card">
        <div class="spread"><div><a href="#/retailer/${encodeURIComponent(x.phone)}"><b>${esc(x.shopName)}</b></a><div class="small muted">${esc(x.route)} · ${x.daysSincePayment != null ? `aakhri payment ${x.daysSincePayment} din pehle` : 'koi payment record nahi'}</div></div>
          <div class="total" style="font-size:18px">${rs(x.balance)}</div></div>
        <div class="row" style="margin-top:10px;justify-content:flex-end">
          <button class="btn small" data-pay="${i}">Payment record</button>
          <button class="btn small ${x.contactedRecently ? '' : 'primary'}" data-udhaar="${i}">${x.contactedRecently ? 'Dobara yaad dilayein' : 'Yaad dilayein'}</button>
        </div>
      </div>`).join('') : '<div class="empty card">Koi purana baqaya nahi.</div>'}

    ${g.sent.length ? `<h2>Bheje gaye</h2><div class="card"><ul class="timeline">${g.sent.map(n => `<li><b>${esc(n.shopName)}</b> · ${n.type === 'reorder' ? 'reorder' : 'baqaya'} · ${ago(n.at)}${n.simulated ? ' · simulated' : ''} · by ${esc(n.approvedBy)}</li>`).join('')}</ul></div>` : ''}
    <p class="small muted">Reorder timing comes from each shop's past orders (synthetic 5-week history). A shop is not suggested again for 3 days after a message.</p>`;
  $$('[data-reorder]').forEach(b => b.addEventListener('click', async () => { if (await editAndSend('reorder', g.reorders[b.dataset.reorder])) renderGrowth(); }));
  $$('[data-udhaar]').forEach(b => b.addEventListener('click', async () => { if (await editAndSend('udhaar', g.udhaar[b.dataset.udhaar])) renderGrowth(); }));
  $$('[data-pay]').forEach(b => b.addEventListener('click', async () => { const x = g.udhaar[b.dataset.pay]; if (await paymentDialog(x.phone, x.shopName, x.balance)) renderGrowth(); }));
}

// ---------------- public home & login ----------------
async function renderHome() {
  const live = cfg.runtime === 'lambda';
  app.innerHTML = `
  <section class="hero">
    <div class="hero-text">
      <span class="pill">AWSome Build Hackathon 1.0 · Karobar, Redefined</span>
      <h1 class="hero-title">Customer waise hi voice note bhejein.<br><span>Order khud ban jaye ga.</span></h1>
      <p class="hero-sub">Awaaz Order turns the Urdu and Punjabi WhatsApp voice notes that kiryana shops send their wholesaler into checked, priced orders. The owner approves each one with a single tap.</p>
      <div class="row">
        <a class="btn primary" href="#/login">Owner login →</a>
        <a class="btn" href="#how">Kaise kaam karta hai</a>
      </div>
      <p class="small muted" style="margin-top:12px">For small wholesalers serving 50–300 kiryana shops. Retailers install nothing.</p>
    </div>
    <div class="hero-demo" aria-hidden="true">
      <div class="wa"><div class="wa-head">Shabbir General Store · voice note 0:24</div>
        <div class="wa-bubble" style="margin-left:0;margin-right:auto;background:#fff">🎙 “Haji sahib, do peti Tapal Danedar, aik carton Surf bara, teen darjan Lifebuoy…”</div></div>
      <div class="demo-arrow">↓ Awaaz Order</div>
      <div class="card" style="margin:0">
        <div class="demo-line g"><span>Tapal Danedar 950g</span><b>2 peti · 24 pack</b></div>
        <div class="demo-line g"><span>Surf Excel 1kg</span><b>1 peti · 12 pack</b></div>
        <div class="demo-line y"><span>Lifebuoy Soap 98g</span><b>3 darjan · 36 pc</b></div>
        <div class="spread" style="margin-top:10px"><span class="muted small">Kul</span><b>Rs 52,380</b></div>
        <div class="btn primary block" style="margin-top:10px;pointer-events:none">Approve &amp; send ✓</div>
      </div>
    </div>
  </section>

  <section id="how">
    <h2 class="sec-title">Kaise kaam karta hai</h2>
    <div class="steps">
      <div class="step"><b>1</b><h3>Voice note aata hai</h3><p>The shop sends its usual WhatsApp voice note, with no app to install. The audio is stored on Amazon S3 as proof.</p></div>
      <div class="step"><b>2</b><h3>Order ban jata hai</h3><p>Speech becomes text, then Amazon Bedrock matches it to <i>your</i> catalog. Peti, darjan, dabba and “paanch kilo” are converted, priced and checked against stock.</p></div>
      <div class="step"><b>3</b><h3>Aap approve karte hain</h3><p>Lines are green when sure and yellow to check. You see the exact Roman Urdu message before it is sent, and nothing goes out without your tap.</p></div>
    </div>
  </section>

  <section>
    <h2 class="sec-title">Kya kya milta hai</h2>
    <div class="features">
      <div class="feature"><span>🎙</span><h3>Voice note → order</h3><p>Urdu, Punjabi, Roman Urdu and bazaar slang such as “Surf bara” and “laal wali chai”.</p></div>
      <div class="feature"><span>🧠</span><h3>Yaad rakhta hai</h3><p>Every correction teaches it a shop's own nicknames for products.</p></div>
      <div class="feature"><span>✅</span><h3>Owner approval</h3><p>No message, reminder or stock change happens without your approval, and every step is logged.</p></div>
      <div class="feature"><span>🔁</span><h3>Reorder reminders</h3><p>Learns each shop's rhythm: “har 8 din, aakhri order 11 din pehle”.</p></div>
      <div class="feature"><span>💰</span><h3>Udhaar wasooli</h3><p>Balances, polite reminders, and payments by cash, JazzCash or Easypaisa.</p></div>
      <div class="feature"><span>📦</span><h3>Pick list &amp; challan</h3><p>One pick list per route for the godown, and a printable challan per shop.</p></div>
    </div>
  </section>

  <section class="aws-strip">
    <b>${live ? 'Live on AWS' : 'Built on AWS'}</b>
    <span>AWS Lambda</span><span>Amazon Bedrock</span><span>DynamoDB</span><span>Amazon S3</span><span>CloudFormation</span><span>IAM</span>
  </section>
  <p class="small muted" style="text-align:center;margin:18px 0 8px">All shops, prices and orders in this demo are SYNTHETIC. · <a href="https://github.com/Saadia-Asghar/awaazorder" target="_blank" rel="noopener">GitHub</a></p>
  <div style="text-align:center;margin-bottom:24px"><a class="btn primary" href="#/login">Owner login →</a></div>`;
}

async function renderLogin() {
  if (!cfg.pinRequired) { await enterApp(); location.hash = '#/inbox'; return; }
  if (getPin()) { location.hash = '#/inbox'; return; }
  app.innerHTML = `
  <div class="login-wrap">
    <form class="card login-card" id="loginForm" autocomplete="on">
      <div class="login-logo"><svg viewBox="0 0 32 32"><path d="M7 13v6M11.5 10v12M16 7v18M20.5 11v10M25 14v4" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg></div>
      <h1 style="text-align:center;margin:6px 0 2px">Owner login</h1>
      <p class="sub" style="text-align:center">${esc(cfg.business?.name || 'Awaaz Order')}</p>
      <input type="text" name="username" value="owner" autocomplete="username" hidden>
      <label class="field" for="pinField">PIN</label>
      <input type="password" id="pinField" name="password" inputmode="numeric" autocomplete="current-password" placeholder="••••••" required minlength="4" style="font-size:22px;letter-spacing:6px;text-align:center">
      <p class="small" id="loginErr" style="color:var(--red);min-height:18px;margin:8px 0 0"></p>
      <button class="btn primary block" id="loginBtn" type="submit" style="margin-top:8px">Login</button>
      <p class="small muted" style="text-align:center;margin:14px 0 0"><a href="#/home">← Home</a></p>
    </form>
  </div>`;
  $('#pinField').focus();
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const pin = $('#pinField').value.trim();
    $('#loginBtn').disabled = true; $('#loginErr').textContent = '';
    const res = await fetch('/api/stats', { headers: { 'X-Owner-Pin': pin } }).catch(() => null);
    if (res && res.ok) { setPin(pin); await enterApp(); location.hash = '#/inbox'; }
    else { $('#loginErr').textContent = res && res.status === 401 ? 'PIN galat hai. Dobara koshish karein.' : 'Server se rabta nahi ho saka.'; $('#loginBtn').disabled = false; $('#pinField').select(); }
  });
}

// ---------------- boot ----------------
let badgeTimers = [];
async function enterApp() {
  await loadRefs();
  loggedIn = true;
  badgeTimers.forEach(clearInterval);
  updateBadge(); updateGrowthBadge();
  badgeTimers = [setInterval(updateBadge, 5000), setInterval(updateGrowthBadge, 30000)];
}
function logout() {
  setPin(''); loggedIn = false; badgeTimers.forEach(clearInterval); badgeTimers = [];
  location.hash = '#/home';
}
(async () => {
  try { cfg = await api('/api/config'); $('#bizName').textContent = cfg.business?.name || ''; }
  catch (e) { app.innerHTML = `<div class="banner err">Server not reachable: ${esc(e.message)}</div>`; return; }
  route();
})();
