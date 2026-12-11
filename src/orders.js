// Order lifecycle: intake -> transcribe -> extract -> review -> approve -> confirm -> pack -> deliver.
import { config } from './config.js';
import { store } from './store.js';
import { parseOrderText, computeQtyBase, confidenceColor, normalizeText, skeleton, UNIT_WORDS, STOPWORDS, cryptoId } from './parser.js';
import { extractWithBedrock } from './ai.js';
import { saveAudio, transcribeAudio } from './transcribe.js';
import { sendWhatsApp } from './twilio.js';

export const STATES = ['received', 'transcribing', 'parsed', 'needs_review', 'approved', 'confirmed', 'packed', 'delivered', 'cancelled', 'failed'];
const now = () => new Date().toISOString();
const rs = n => 'Rs ' + Math.round(n).toLocaleString('en-US');

export async function audit(orderId, state, actor, detail = {}) {
  const row = { id: `${orderId}#${Date.now()}#${Math.random().toString(36).slice(2, 6)}`, orderId, state, actor, at: now(), ...detail };
  await store.put('audit', row);
  return row;
}

async function nextOrderId() {
  const orders = await store.all('orders');
  const max = orders.filter(o => String(o.id).startsWith('AO-')).reduce((m, o) => Math.max(m, Number(String(o.id).split('-')[1]) || 1000), 1000);
  return `AO-${max + 1}`;
}

export async function findOrCreateRetailer(phone) {
  let clean = String(phone || '').replace(/^whatsapp:/, '').replace(/[\s-]/g, '') || '+920000000000';
  if (/^\d{10,15}$/.test(clean)) clean = '+' + clean; // "+" lost in form encoding
  let r = await store.get('retailers', clean);
  if (!r) {
    r = { phone: clean, shopName: `New shop …${clean.slice(-4)}`, owner: '', area: '', route: 'Unassigned', udhaarBalance: 0, isNew: true, synthetic: true };
    await store.put('retailers', r);
  }
  return r;
}

// ---------- intake ----------
export async function createOrder({ phone, source, text, audio }) {
  const retailer = await findOrCreateRetailer(phone);
  const id = await nextOrderId();
  const order = {
    id, retailerPhone: retailer.phone, shopName: retailer.shopName, route: retailer.route,
    source, inputType: audio ? 'audio' : 'text', text: text || '', transcript: '', roman: '',
    lines: [], parsedLines: [], notes: '', state: 'received', createdAt: now(), updatedAt: now(), synthetic: true
  };
  if (audio) order.audio = await saveAudio(id, audio.buffer, audio.mime, audio.filename);
  await store.put('orders', order);
  await audit(id, 'received', source === 'whatsapp' ? 'retailer' : 'owner', { source, inputType: order.inputType });
  const run = processOrder(id).catch(async err => {
    console.error('processOrder failed', id, err);
    const o = await store.get('orders', id);
    if (o) { o.state = 'needs_review'; o.error = String(err.message || err); o.updatedAt = now(); await store.put('orders', o); }
  });
  if (config.syncProcessing) { await run; return (await store.get('orders', id)) || order; }
  return order;
}

async function setState(order, state, actor, detail) {
  order.state = state; order.updatedAt = now();
  await store.put('orders', order);
  await audit(order.id, state, actor, detail);
}

export async function processOrder(id, { forceText } = {}) {
  const order = await store.get('orders', id);
  if (!order) throw new Error('Order not found');
  const t0 = Date.now();
  order.error = '';
  let text = forceText ?? order.text;

  if (order.inputType === 'audio' && forceText === undefined) {
    if (config.useTranscribe) {
      await setState(order, 'transcribing', 'system');
      try {
        const tr = await transcribeAudio(order.id, order.audio.key, order.audio.ext);
        order.transcript = tr.text;
        order.processing = { ...(order.processing || {}), transcribeSeconds: tr.seconds, transcribeJob: tr.jobName, language: config.transcribeLanguage };
        text = tr.text;
      } catch (e) {
        order.error = 'Transcription failed: ' + e.message + ' — listen and type the order below.';
        await setState(order, 'needs_review', 'system', { error: order.error });
        return order;
      }
    } else if (order.text && order.text.trim()) {
      text = order.text; // transcribed in the browser (Web Speech) or typed alongside the recording
      order.transcript = text;
      order.processing = { ...(order.processing || {}), stt: 'browser' };
    } else {
      order.error = 'Speech-to-text is off in this mode. Listen and type the order below, or enable Amazon Transcribe.';
      await setState(order, 'needs_review', 'system', { error: order.error });
      return order;
    }
  } else if (forceText !== undefined) {
    order.transcript = forceText;
    order.text = forceText;
  } else {
    order.transcript = text;
  }

  const [products, aliases] = await Promise.all([store.all('products'), store.all('aliases')]);
  let result, extractor = 'parser';
  if (config.useBedrock && text.trim()) {
    try {
      const ai = await extractWithBedrock(text, products, aliases);
      result = normaliseAi(ai, products);
      extractor = 'bedrock';
    } catch (e) {
      console.warn('Bedrock failed, using rule parser:', e.message);
      order.processing = { ...(order.processing || {}), bedrockError: e.message };
    }
  }
  if (!result) {
    const p = parseOrderText(text, products, aliases);
    result = { lines: p.lines, notes: p.notes, roman: p.normalized };
  }
  order.roman = result.roman || normalizeText(text);
  order.notes = result.notes || '';
  order.lines = enrichLines(result.lines, products);
  order.parsedLines = order.lines.map(l => ({ id: l.id, productId: l.productId, qty: l.qty, unit: l.unit, confidence: l.confidence }));
  order.processing = { ...(order.processing || {}), extractor, extractMs: Date.now() - t0 };
  const clean = order.lines.length && order.lines.every(l => l.color === 'green' && !l.shortfall);
  await setState(order, clean ? 'parsed' : 'needs_review', 'system', { extractor, lines: order.lines.length });
  return order;
}

function normaliseAi(ai, products) {
  const ids = new Set(products.map(p => p.id));
  const units = new Set(Object.keys(UNIT_WORDS).concat(['piece']));
  const lines = (ai.lines || []).map(l => {
    const pid = ids.has(l.product_id) ? l.product_id : null;
    let conf = Math.max(0, Math.min(1, Number(l.confidence) || 0));
    if (!pid) conf = Math.min(conf, 0.3);
    return {
      id: cryptoId(), heard: String(l.heard || ''), productId: pid, qty: Number(l.qty) || 1,
      unit: units.has(l.unit) ? l.unit : 'piece', confidence: Number(conf.toFixed(2)),
      alternatives: (l.alternatives || []).filter(a => ids.has(a) && a !== pid).slice(0, 3), source: 'bedrock'
    };
  });
  return { lines, notes: ai.notes || '', roman: ai.roman || '' };
}

// ---------- pricing, stock, colours ----------
export function enrichLines(lines, products) {
  const byId = Object.fromEntries(products.map(p => [p.id, p]));
  // stock already claimed by earlier lines of the same order
  const used = {};
  return lines.map(l => {
    const p = byId[l.productId];
    const qtyBase = p ? computeQtyBase(p, l.qty, l.unit) : 0;
    const price = p ? p.price : 0;
    const available = p ? p.stock - (used[p.id] || 0) : 0;
    if (p) used[p.id] = (used[p.id] || 0) + qtyBase;
    const shortfall = p && qtyBase > available ? qtyBase - Math.max(0, available) : 0;
    let substitute = null;
    if (shortfall && p) {
      const alt = products
        .filter(x => x.id !== p.id && x.stock >= qtyBase && (x.keywords || []).some(k => (p.keywords || []).includes(k)))
        .sort((a, b) => Math.abs(a.price - p.price) - Math.abs(b.price - p.price))[0];
      if (alt) substitute = { productId: alt.id, name: alt.name, price: alt.price };
    }
    const conf = p ? l.confidence ?? 0.5 : 0;
    return {
      ...l, qtyBase, price, lineTotal: qtyBase * price, available: Math.max(0, available), shortfall, substitute,
      productName: p?.name || null, baseUnit: p?.unit || '', cartonSize: p?.cartonSize || 1,
      confidence: conf, color: p ? (l.manual ? 'green' : confidenceColor(conf)) : 'red'
    };
  });
}

function unitWord(l) {
  switch (l.unit) {
    case 'carton': return l.qty === 1 ? 'peti' : 'peti';
    case 'darjan': return 'darjan';
    case 'dabba': return 'dabba';
    case 'kg': return 'kg';
    case 'litre': return 'litre';
    default: return l.baseUnit || 'adad';
  }
}
const qtyText = q => (Number.isInteger(q) ? String(q) : String(q).replace(/\.0+$/, ''));

export async function buildMessage(order, lines, retailer) {
  const bizName = await (await import('./auth.js')).businessName();
  const total = lines.reduce((s, l) => s + l.lineTotal, 0);
  const name = retailer?.owner ? `${retailer.owner} bhai` : 'bhai';
  const rows = lines.map(l => `• ${qtyText(l.qty)} ${unitWord(l)} ${l.productName} — ${rs(l.lineTotal)}`);
  const parts = [
    `Assalam o alaikum ${name},`,
    `Aap ka order confirm ho gaya (${order.id}).`,
    '',
    ...rows,
    '',
    `Kul raqam: ${rs(total)}`,
    `Delivery: ${retailer?.route && retailer.route !== 'Unassigned' ? retailer.route + ', ' : ''}kal`
  ];
  if (order.notes) parts.push(`Note: ${order.notes}`);
  if (retailer && retailer.udhaarBalance) parts.push(`Pichla baqaya: ${rs(retailer.udhaarBalance)}`);
  parts.push('', `Shukriya — ${bizName}`, '(Demo: synthetic data)');
  return { body: parts.join('\n'), total };
}

export async function preview(id, editedLines) {
  const order = await store.get('orders', id);
  if (!order) throw new Error('Order not found');
  const products = await store.all('products');
  const lines = enrichLines(editedLines || order.lines, products);
  const retailer = await store.get('retailers', order.retailerPhone);
  const { body, total } = await buildMessage(order, lines, retailer);
  const blocking = [];
  if (!lines.length) blocking.push('No items in this order');
  lines.forEach((l, i) => {
    if (!l.productId) blocking.push(`Line ${i + 1}: choose a product for "${l.heard || 'item'}"`);
    if (l.shortfall) blocking.push(`Line ${i + 1}: only ${l.available} ${l.baseUnit} of ${l.productName} in stock`);
    if (!(l.qty > 0)) blocking.push(`Line ${i + 1}: quantity must be more than 0`);
  });
  return { lines, total, message: body, blocking };
}

// ---------- learning ----------
const STRIP = new Set(Object.values(UNIT_WORDS).flat().concat(['aur', 'or', 'and', 'bhej', 'do', 'dena', 'bhai', 'haji', 'sahib', 'kal', 'subah', 'shaam']));
function aliasFromHeard(heard) {
  const words = normalizeText(heard).split(/\s+/).filter(w => w && !/^\d/.test(w) && !STRIP.has(w) && !(STOPWORDS.has(w) && !['laal', 'lal', 'wali', 'wala', 'bara', 'chota'].includes(w)) && w.length > 1);
  const nums = new Set(['aik', 'ek', 'do', 'teen', 'char', 'chaar', 'paanch', 'panch', 'chhe', 'saat', 'aath', 'nau', 'das', 'bees', 'aadha', 'sawa', 'dedh', 'dhai', 'barah']);
  const text = words.filter(w => !nums.has(w)).join(' ').trim();
  return text.length >= 3 && text.length <= 40 ? text : null;
}

async function learnAliases(order, lines, actor) {
  const learned = [];
  const original = Object.fromEntries((order.parsedLines || []).map(l => [l.id, l]));
  const existing = await store.all('aliases');
  for (const l of lines) {
    const before = original[l.id];
    const corrected = before && before.productId !== l.productId;
    const wasUnsure = before && before.confidence < 0.85;
    if (!l.productId || !l.heard || !(corrected || wasUnsure)) continue;
    const text = aliasFromHeard(l.heard);
    if (!text) continue;
    const prev = existing.find(a => a.text === text || skeleton(a.text) === skeleton(text) && a.text.split(' ').length === text.split(' ').length);
    if (prev && prev.productId === l.productId) continue;
    const alias = { text, productId: l.productId, addedBy: actor, addedAt: now(), fromOrder: order.id, timesUsed: 0 };
    await store.put('aliases', alias);
    learned.push(alias);
  }
  return learned;
}

// ---------- approval (the human gate) ----------
export async function approve(id, editedLines, actor = 'owner') {
  const order = await store.get('orders', id);
  if (!order) throw new Error('Order not found');
  if (!['parsed', 'needs_review'].includes(order.state)) throw new Error(`Order is already ${order.state}`);
  const pv = await preview(id, editedLines);
  if (pv.blocking.length) { const e = new Error('Fix before approving: ' + pv.blocking.join('; ')); e.status = 400; throw e; }

  const parsedById = Object.fromEntries((order.parsedLines || []).map(l => [l.id, l]));
  const edits = pv.lines.filter(l => {
    const b = parsedById[l.id];
    return !b || b.productId !== l.productId || b.qty !== l.qty || b.unit !== l.unit;
  }).length + Math.max(0, (order.parsedLines || []).length - pv.lines.filter(l => parsedById[l.id]).length);

  const learned = await learnAliases(order, pv.lines, actor);
  // reserve stock
  for (const l of pv.lines) {
    const p = await store.get('products', l.productId);
    p.stock = Math.max(0, p.stock - l.qtyBase);
    await store.put('products', p);
  }
  order.lines = pv.lines;
  order.total = pv.total;
  order.approvedAt = now();
  order.approvedBy = actor;
  order.metrics = {
    minutesToApprove: Math.round((Date.parse(order.approvedAt) - Date.parse(order.createdAt)) / 6000) / 10,
    linesParsed: (order.parsedLines || []).length,
    linesEdited: edits,
    aliasesLearned: learned.length
  };
  await setState(order, 'approved', actor, { total: pv.total, edits, learned: learned.map(a => a.text) });

  // confirmation goes out only after approval (hackathon rule 3)
  const retailer = await store.get('retailers', order.retailerPhone);
  let sent;
  try {
    sent = order.source === 'whatsapp' ? await sendWhatsApp(order.retailerPhone, pv.message) : { simulated: true, reason: 'Order came from the dashboard, not WhatsApp' };
  } catch (e) {
    sent = { error: e.message };
  }
  order.confirmation = { body: pv.message, at: now(), ...sent };
  await store.put('messages', { id: `out-${order.id}-${Date.now()}`, direction: 'out', phone: order.retailerPhone, orderId: order.id, body: pv.message, at: now(), ...sent });
  if (sent.error) {
    order.error = 'Approved, but WhatsApp send failed: ' + sent.error;
    await store.put('orders', order);
  } else {
    await setState(order, 'confirmed', 'system', { simulated: Boolean(sent.simulated), sid: sent.sid });
  }
  return { order, learned, retailer };
}

export async function setStatus(id, state, actor = 'owner') {
  const order = await store.get('orders', id);
  if (!order) throw new Error('Order not found');
  const allowed = { packed: ['approved', 'confirmed'], delivered: ['approved', 'confirmed', 'packed'], cancelled: ['received', 'parsed', 'needs_review', 'approved', 'confirmed', 'packed', 'failed'] };
  if (!allowed[state]?.includes(order.state)) throw Object.assign(new Error(`Cannot move ${order.state} to ${state}`), { status: 400 });
  if (state === 'cancelled' && ['approved', 'confirmed', 'packed'].includes(order.state)) {
    for (const l of order.lines) { const p = await store.get('products', l.productId); if (p) { p.stock += l.qtyBase; await store.put('products', p); } }
  }
  if (state === 'delivered') {
    const r = await store.get('retailers', order.retailerPhone);
    if (r) { r.udhaarBalance = (r.udhaarBalance || 0) + (order.total || 0); await store.put('retailers', r); }
    order.deliveredAt = now();
  }
  await setState(order, state, actor);
  return order;
}

// ---------- demo inbox: a few incoming sample orders so visitors see the workflow straight away ----------
export async function seedDemoInbox() {
  const samples = [
    ['+923000000101', 'Haji sahib, do peti Tapal Danedar, aik carton Surf bara, teen darjan Lifebuoy, aur Dalda paanch kilo kal subah bhej do'],
    ['+923000000105', 'Assalam o alaikum bhai, 2 carton Olpers, 5 packet Shan biryani masala aur 10 kilo cheeni'],
    ['+923000000109', 'حاجی صاحب، تین درجن لکس صابن، ایک پیٹی کنور نوڈلز اور دو بوتل روح افزا']
  ];
  const out = [];
  for (const [phone, text] of samples) {
    const o = await createOrder({ phone, source: 'web-text', text });
    out.push(o.id);
  }
  return out;
}

// ---------- views ----------
export async function stats() {
  const [orders, products, aliases] = await Promise.all([store.all('orders'), store.all('products'), store.all('aliases')]);
  const today = new Date().toISOString().slice(0, 10);
  const todays = orders.filter(o => o.createdAt.slice(0, 10) === today);
  const approved = orders.filter(o => o.approvedAt && o.metrics); // live orders only, not seeded history
  const byState = Object.fromEntries(STATES.map(s => [s, orders.filter(o => o.state === s).length]));
  const linesParsed = approved.reduce((s, o) => s + (o.metrics?.linesParsed || 0), 0);
  const linesEdited = approved.reduce((s, o) => s + (o.metrics?.linesEdited || 0), 0);
  const waiting = orders.filter(o => ['received', 'transcribing', 'parsed', 'needs_review'].includes(o.state));
  const oldestWaitingMin = waiting.length ? Math.round((Date.now() - Math.min(...waiting.map(o => Date.parse(o.createdAt)))) / 60000) : 0;
  return {
    byState,
    waiting: waiting.length,
    oldestWaitingMin,
    todayOrders: todays.length,
    deliveredToday: orders.filter(o => o.deliveredAt && o.deliveredAt.slice(0, 10) === today && o.source !== 'history').length,
    todayValue: todays.filter(o => o.approvedAt).reduce((s, o) => s + (o.total || 0), 0),
    avgMinutesToApprove: approved.length ? Math.round(approved.reduce((s, o) => s + (o.metrics?.minutesToApprove || 0), 0) / approved.length * 10) / 10 : null,
    lineAccuracy: linesParsed ? Math.round((1 - Math.min(linesEdited, linesParsed) / linesParsed) * 100) : null,
    aliasesLearned: aliases.filter(a => a.addedBy !== 'seed').length,
    lowStock: products.filter(p => p.stock < (p.cartonSize || 1)).map(p => ({ id: p.id, name: p.name, stock: p.stock, unit: p.unit }))
  };
}

export async function pickList(route) {
  const orders = (await store.all('orders')).filter(o => ['approved', 'confirmed'].includes(o.state) && (!route || o.route === route));
  const products = Object.fromEntries((await store.all('products')).map(p => [p.id, p]));
  const totals = {};
  for (const o of orders) for (const l of o.lines) {
    const t = (totals[l.productId] ||= { productId: l.productId, name: products[l.productId]?.name || l.productName, unit: products[l.productId]?.unit, cartonSize: products[l.productId]?.cartonSize || 1, qtyBase: 0, shops: 0 });
    t.qtyBase += l.qtyBase; t.shops += 1;
  }
  const items = Object.values(totals).map(t => ({ ...t, cartons: Math.floor(t.qtyBase / t.cartonSize), loose: t.qtyBase % t.cartonSize })).sort((a, b) => a.name.localeCompare(b.name));
  return { route: route || 'All routes', orders: orders.sort((a, b) => a.shopName.localeCompare(b.shopName)), items };
}
