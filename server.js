import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, twilioEnabled, s3Enabled } from './src/config.js';
import { store, loadSeed, tenantCtx, withTenant, DEMO_TENANT } from './src/store.js';
import { signup, signin, demoSession, verifyToken, businessName } from './src/auth.js';
import { createOrder, processOrder, preview, approve, setStatus, stats, pickList, findOrCreateRetailer, audit, seedDemoInbox } from './src/orders.js';
import { readAudio } from './src/transcribe.js';
import { downloadMedia, validSignature, twiml } from './src/twilio.js';
import { normalizeText } from './src/parser.js';
import { growthSummary, sendReminder, recordPayment } from './src/nudges.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } });

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

// Accounts: every /api call (except config + auth) needs a signed session token; it selects that account's data.
const tokenFrom = req => (req.get('Authorization') || '').replace(/^Bearer\s+/i, '') || req.query.t || '';
app.use('/api', async (req, res, next) => {
  if (req.path === '/config' || req.path.startsWith('/auth/')) return next();
  const s = await verifyToken(tokenFrom(req)).catch(() => null);
  if (!s) return res.status(401).json({ error: 'Please sign in', authRequired: true });
  req.session = s;
  tenantCtx.run({ tenant: s.t }, () => next());
});

const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(err => {
  console.error(err);
  // our own errors carry a status and a message meant for people; anything else stays in the logs
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong. Please try again.' });
});

// ---------- config & reference data ----------
app.get('/api/config', wrap(async (req, res) => {
  res.json({
    business: loadSeed().business,
    store: store.kind,
    s3: s3Enabled(),
    transcribe: config.useTranscribe,
    transcribeLanguage: config.transcribeLanguage,
    bedrock: config.useBedrock,
    bedrockModel: config.useBedrock ? config.bedrockModelId : null,
    twilio: twilioEnabled(),
    twilioFrom: config.twilioFrom,
    region: config.region,
    runtime: config.isLambda ? 'lambda' : 'server',
    allowReset: config.allowReset,
    authRequired: true,
    synthetic: true
  });
}));
// ---------- auth ----------
app.post('/api/auth/signup', wrap(async (req, res) => res.json(await signup(req.body || {}))));
app.post('/api/auth/signin', wrap(async (req, res) => res.json(await signin(req.body || {}, req.ip))));
app.post('/api/auth/demo', wrap(async (req, res) => res.json(await demoSession())));
app.get('/api/me', wrap(async (req, res) => {
  const demo = req.session.t === DEMO_TENANT;
  const prof = demo ? null : await store.get('profile', 'business');
  res.json({ name: req.session.n, login: req.session.a, business: await businessName(), demo, setup: demo ? 'demo' : (prof?.setupDone || null), needsSetup: !demo && !prof?.setupDone });
}));

app.get('/api/products', wrap(async (req, res) => res.json((await store.all('products')).sort((a, b) => a.name.localeCompare(b.name)))));
const UNITS = ['pack', 'bottle', 'tin', 'bag', 'pouch', 'bar', 'box', 'kg', 'litre', 'pc'];
function productFields(body, p) {
  if (body.name !== undefined) {
    const name = String(body.name).trim().slice(0, 80);
    if (name.length < 2) throw Object.assign(new Error('Product name is too short'), { status: 400 });
    p.name = name;
  }
  if (body.brand !== undefined) p.brand = String(body.brand).trim().slice(0, 40);
  if (body.unit !== undefined) {
    if (!UNITS.includes(body.unit)) throw Object.assign(new Error('Unknown unit'), { status: 400 });
    p.unit = body.unit;
  }
  for (const k of ['price', 'stock']) if (body[k] !== undefined) p[k] = Math.max(0, Math.round(Number(body[k]) || 0));
  if (body.cartonSize !== undefined) p.cartonSize = Math.max(1, Math.round(Number(body.cartonSize) || 1));
  if (body.sizeKg !== undefined) { const v = Number(body.sizeKg); if (v > 0) p.sizeKg = v; else delete p.sizeKg; }
  if (body.keywords !== undefined) {
    const list = Array.isArray(body.keywords) ? body.keywords : String(body.keywords).split(',');
    p.keywords = [...new Set(list.map(k => normalizeText(String(k))).filter(Boolean))].slice(0, 20);
  }
  return p;
}
app.post('/api/products', wrap(async (req, res) => {
  const all = await store.all('products');
  const num = all.reduce((m, x) => Math.max(m, Number(String(x.id).replace(/\D/g, '')) || 0), 0) + 1;
  const p = productFields(req.body || {}, { id: 'P' + String(num).padStart(3, '0'), unit: 'pack', cartonSize: 1, price: 0, stock: 0, keywords: [] });
  if (!p.name) return res.status(400).json({ error: 'Product name is needed' });
  if (all.some(x => x.name.toLowerCase() === p.name.toLowerCase())) return res.status(400).json({ error: 'A product with this name already exists' });
  if (!p.keywords.length) p.keywords = [...new Set(normalizeText(p.name).split(' ').filter(w => w.length > 2 && !/^\d/.test(w)))];
  if (!p.brand) p.brand = p.name.split(' ')[0];
  p.addedAt = new Date().toISOString();
  await audit('catalog', 'product_added', 'owner', { productId: p.id, name: p.name });
  res.status(201).json(await store.put('products', p));
}));
app.patch('/api/products/:id', wrap(async (req, res) => {
  const p = await store.get('products', req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  const before = { name: p.name, price: p.price };
  productFields(req.body || {}, p);
  if (before.price !== p.price || before.name !== p.name) await audit('catalog', 'product_edited', 'owner', { productId: p.id, name: p.name, from: before, price: p.price });
  res.json(await store.put('products', p));
}));
app.delete('/api/products/:id', wrap(async (req, res) => {
  const p = await store.get('products', req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  const open = (await store.all('orders')).filter(o => ['received', 'transcribing', 'parsed', 'needs_review', 'approved', 'confirmed', 'packed'].includes(o.state) && (o.lines || []).some(l => l.productId === p.id));
  if (open.length) return res.status(409).json({ error: `Used in open order ${open.map(o => o.id).slice(0, 3).join(', ')}. Finish or cancel it first, or set stock to 0.` });
  await store.del('products', p.id);
  for (const a of await store.all('aliases')) if (a.productId === p.id) await store.del('aliases', a.text);
  await audit('catalog', 'product_deleted', 'owner', { productId: p.id, name: p.name });
  res.json({ ok: true });
}));
app.post('/api/orders/:id/whatsapp', wrap(async (req, res) => {
  const o = await store.get('orders', req.params.id);
  if (!o?.confirmation) return res.status(404).json({ error: 'No confirmation message for this order' });
  o.confirmation.waOpenedAt = new Date().toISOString();
  await store.put('orders', o);
  await audit(o.id, 'whatsapp_opened', 'owner', { phone: o.retailerPhone });
  res.json({ ok: true });
}));
app.get('/api/aliases', wrap(async (req, res) => res.json((await store.all('aliases')).sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || '')))));
app.post('/api/aliases', wrap(async (req, res) => {
  const text = normalizeText(req.body.text || '');
  if (!text || !req.body.productId) return res.status(400).json({ error: 'text and productId required' });
  res.json(await store.put('aliases', { text, productId: req.body.productId, addedBy: 'owner', addedAt: new Date().toISOString(), timesUsed: 0 }));
}));
app.delete('/api/aliases/:text', wrap(async (req, res) => { await store.del('aliases', req.params.text); res.json({ ok: true }); }));
app.get('/api/retailers', wrap(async (req, res) => res.json((await store.all('retailers')).sort((a, b) => a.shopName.localeCompare(b.shopName)))));
app.get('/api/retailers/:phone', wrap(async (req, res) => {
  const r = await store.get('retailers', req.params.phone);
  if (!r) return res.status(404).json({ error: 'Not found' });
  const orders = (await store.all('orders')).filter(o => o.retailerPhone === r.phone).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const messages = (await store.all('messages')).filter(m => m.phone === r.phone).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  const payments = (await store.all('payments')).filter(p => p.phone === r.phone).sort((a, b) => b.at.localeCompare(a.at));
  res.json({ retailer: r, orders, messages, payments });
}));
app.patch('/api/retailers/:phone', wrap(async (req, res) => {
  const r = await store.get('retailers', req.params.phone);
  if (!r) return res.status(404).json({ error: 'Not found' });
  for (const k of ['shopName', 'owner', 'area', 'route']) if (typeof req.body[k] === 'string') r[k] = req.body[k].slice(0, 80);
  r.isNew = false;
  res.json(await store.put('retailers', r));
}));

// ---------- orders ----------
app.get('/api/orders', wrap(async (req, res) => {
  const orders = (await store.all('orders')).filter(o => req.query.history || o.source !== 'history').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(orders.map(o => ({
    id: o.id, shopName: o.shopName, retailerPhone: o.retailerPhone, route: o.route, source: o.source, inputType: o.inputType,
    state: o.state, createdAt: o.createdAt, updatedAt: o.updatedAt, total: o.total, error: o.error, retailerReply: o.retailerReply,
    items: o.lines.length, unsure: o.lines.filter(l => l.color !== 'green' || l.shortfall).length,
    preview: (o.roman || o.transcript || o.text || '').slice(0, 90)
  })));
}));
app.get('/api/orders/:id', wrap(async (req, res) => {
  const o = await store.get('orders', req.params.id);
  if (!o) return res.status(404).json({ error: 'Not found' });
  const auditRows = (await store.all('audit')).filter(a => a.orderId === o.id).sort((a, b) => a.at.localeCompare(b.at));
  const retailer = await store.get('retailers', o.retailerPhone);
  res.json({ order: o, audit: auditRows, retailer });
}));
app.post('/api/orders/text', wrap(async (req, res) => {
  const { phone, text } = req.body;
  if (!text || !text.trim()) return res.status(400).json({ error: 'Type the order text' });
  res.json(await createOrder({ phone, source: 'web-text', text: text.trim() }));
}));
app.post('/api/orders/audio', upload.single('audio'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No audio file' });
  res.json(await createOrder({
    phone: req.body.phone, source: 'web-audio', text: req.body.text || '',
    audio: { buffer: req.file.buffer, mime: req.file.mimetype, filename: req.file.originalname }
  }));
}));
app.post('/api/orders/:id/reprocess', wrap(async (req, res) => {
  const text = typeof req.body.text === 'string' ? req.body.text : undefined;
  res.json(await processOrder(req.params.id, { forceText: text }));
}));
app.post('/api/orders/:id/preview', wrap(async (req, res) => res.json(await preview(req.params.id, req.body.lines))));
app.post('/api/orders/:id/approve', wrap(async (req, res) => res.json(await approve(req.params.id, req.body.lines, req.body.actor || 'owner'))));
app.post('/api/orders/:id/status', wrap(async (req, res) => res.json(await setStatus(req.params.id, req.body.state, req.body.actor || 'owner'))));
app.get('/api/orders/:id/audio', wrap(async (req, res) => {
  const o = await store.get('orders', req.params.id);
  if (!o?.audio) return res.status(404).end();
  const buf = await readAudio(o.audio.key);
  res.set('Content-Type', o.audio.mime || 'audio/ogg').set('Cache-Control', 'private, max-age=3600').send(buf);
}));

// ---------- growth: reorder nudges & udhaar (owner-approved sends only) ----------
app.get('/api/growth', wrap(async (req, res) => res.json(await growthSummary())));
app.post('/api/reminders/send', wrap(async (req, res) => res.json(await sendReminder({ type: req.body.type, phone: req.body.phone, body: req.body.body, actor: req.body.actor || 'owner' }))));
app.post('/api/retailers/:phone/payment', wrap(async (req, res) => res.json(await recordPayment(req.params.phone, req.body, req.body.actor || 'owner'))));
app.get('/api/payments', wrap(async (req, res) => res.json((await store.all('payments')).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100))));

app.get('/api/stats', wrap(async (req, res) => res.json(await stats())));
app.get('/api/picklist', wrap(async (req, res) => res.json(await pickList(req.query.route))));
app.get('/api/audit', wrap(async (req, res) => res.json((await store.all('audit')).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200))));
// A new account chooses how to start: 'sample' (its own copy of the synthetic demo data to try things)
// or 'fresh' (no orders, no sample shops; optionally keeps the 40 sample products as a starting catalog).
async function setupShop(session, mode, keepCatalog = true) {
  const old = await store.get('profile', 'business');
  await store.reset({ history: mode === 'sample' });
  if (mode === 'sample') await seedDemoInbox();
  else {
    for (const r of await store.all('retailers')) await store.del('retailers', r.phone);
    if (!keepCatalog) {
      for (const p of await store.all('products')) await store.del('products', p.id);
      for (const a of await store.all('aliases')) await store.del('aliases', a.text);
    }
  }
  await store.put('profile', { id: 'business', name: old?.name || session.b, owner: old?.owner || session.n, createdAt: old?.createdAt || new Date().toISOString(), setupDone: mode, keepCatalog, setupAt: new Date().toISOString() });
}
app.post('/api/setup', wrap(async (req, res) => {
  if (req.session.t === DEMO_TENANT) return res.status(400).json({ error: 'The shared demo shop is already set up' });
  const mode = req.body?.mode === 'sample' ? 'sample' : req.body?.mode === 'fresh' ? 'fresh' : null;
  if (!mode) return res.status(400).json({ error: 'mode must be sample or fresh' });
  await setupShop(req.session, mode, req.body.keepCatalog !== false);
  res.json({ ok: true, mode });
}));
app.post('/api/reset', wrap(async (req, res) => {
  if (!config.allowReset) return res.status(403).json({ error: 'Reset disabled' });
  if (req.session.t === DEMO_TENANT) { await store.reset({ history: true }); await seedDemoInbox(); return res.json({ ok: true }); }
  const prof = await store.get('profile', 'business');
  await setupShop(req.session, prof?.setupDone === 'sample' ? 'sample' : 'fresh', prof?.keepCatalog !== false);
  res.json({ ok: true });
}));

// ---------- Twilio WhatsApp webhook ----------
const CHANGE_WORDS = /\b(cancel|cancle|kansal|nahi chahiye|nahin chahiye|nai chahiye|mat bhejo|mat bhejna|ruk jao|ruko|band karo|change|tabdeeli|badal)\b/i;
const ACK_WORDS = /^(ok|okay|theek|thik|theek hai|thik hai|haan|han|ji|jee|shukriya|thanks|thank you|jazakallah|done|👍)[\s.!]*$/i;
app.post('/webhooks/whatsapp', (req, res, next) => withTenant(process.env.WEBHOOK_TENANT || DEMO_TENANT, () => next()), wrap(async (req, res) => {
  if (!validSignature(req)) return res.status(403).send('Bad signature');
  const numMedia = Number(req.body.NumMedia || 0);
  const body = String(req.body.Body || '').trim();
  const from = (await findOrCreateRetailer(req.body.From)).phone;
  await store.put('messages', { id: `in-${req.body.MessageSid || Date.now()}`, direction: 'in', phone: from, body, media: numMedia, at: new Date().toISOString() });

  res.type('text/xml');
  if (numMedia > 0 && String(req.body.MediaContentType0 || '').startsWith('audio')) {
    const buffer = await downloadMedia(req.body.MediaUrl0);
    const order = await createOrder({ phone: from, source: 'whatsapp', audio: { buffer, mime: req.body.MediaContentType0, filename: 'voice.ogg' } });
    return res.send(twiml(`Aap ka order mil gaya (${order.id}). Check kar ke confirm karte hain. — Awaaz Order demo`));
  }
  // "cancel" / "nahi chahiye" / "ruk jao": flag the shop's latest open order for the owner; never auto-cancel
  if (body && CHANGE_WORDS.test(body)) {
    const open = (await store.all('orders')).filter(o => o.retailerPhone === from && ['received', 'transcribing', 'parsed', 'needs_review', 'approved', 'confirmed', 'packed'].includes(o.state))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (open) {
      open.retailerReply = { body, at: new Date().toISOString() };
      await store.put('orders', open);
      await audit(open.id, 'retailer_reply', 'retailer', { body });
      return res.send(twiml(`Theek hai, aap ka paigham (${open.id}) owner tak pohncha diya. Woh jald raabta karein ge.`));
    }
  }
  if (body && !ACK_WORDS.test(body) && body.split(/\s+/).length >= 2) {
    const order = await createOrder({ phone: from, source: 'whatsapp', text: body });
    return res.send(twiml(`Aap ka order mil gaya (${order.id}). Check kar ke confirm karte hain. — Awaaz Order demo`));
  }
  return res.send(twiml(body ? '' : 'Voice note mein order bhejein. Shukriya!'));
}));

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

if (!config.isLambda) {
  app.listen(config.port, () => {
    console.log(`Awaaz Order running on http://localhost:${config.port}`);
    console.log(`  store=${store.kind}  s3=${s3Enabled()}  transcribe=${config.useTranscribe}  bedrock=${config.useBedrock}  twilio=${twilioEnabled()}`);
  });
}

export default app;
