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
app.get('/api/me', wrap(async (req, res) => res.json({ name: req.session.n, login: req.session.a, business: await businessName(), demo: req.session.t === DEMO_TENANT })));

app.get('/api/products', wrap(async (req, res) => res.json((await store.all('products')).sort((a, b) => a.name.localeCompare(b.name)))));
app.patch('/api/products/:id', wrap(async (req, res) => {
  const p = await store.get('products', req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  for (const k of ['price', 'stock', 'cartonSize']) if (req.body[k] !== undefined) p[k] = Math.max(0, Number(req.body[k]) || 0);
  res.json(await store.put('products', p));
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
app.post('/api/reset', wrap(async (req, res) => {
  if (!config.allowReset) return res.status(403).json({ error: 'Reset disabled' });
  const demo = req.session.t === DEMO_TENANT;
  await store.reset({ history: demo });
  if (demo) await seedDemoInbox();
  if (!demo) await store.put('profile', { id: 'business', name: req.session.b, owner: req.session.n, createdAt: new Date().toISOString() });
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
