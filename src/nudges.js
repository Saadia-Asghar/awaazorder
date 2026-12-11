// Growth & cash collection: reorder nudges from each shop's own rhythm, and udhaar reminders.
// Nothing here sends on its own: the owner reviews each drafted message and approves it (hackathon rule 3).
import { store, loadSeed } from './store.js';
import { sendWhatsApp } from './twilio.js';

const DAY = 86400000;
const rs = n => 'Rs ' + Math.round(n).toLocaleString('en-US');
const DONE = ['approved', 'confirmed', 'packed', 'delivered'];
const OPEN = ['received', 'transcribing', 'parsed', 'needs_review', 'approved', 'confirmed', 'packed'];
const COOLDOWN_DAYS = 3;
import { businessName } from './auth.js';
const unitWord = u => ({ carton: 'peti', darjan: 'darjan', dabba: 'dabba', kg: 'kg', litre: 'litre' }[u] || 'adad');

async function recentlyContacted(type) {
  const since = Date.now() - COOLDOWN_DAYS * DAY;
  return new Set((await store.all('nudges')).filter(n => n.type === type && Date.parse(n.at) > since).map(n => n.phone));
}

export async function reorderNudges(nowMs = Date.now()) {
  const biz = await businessName();
  const [orders, retailers, products] = await Promise.all([store.all('orders'), store.all('retailers'), store.all('products')]);
  const byId = Object.fromEntries(products.map(p => [p.id, p]));
  const contacted = await recentlyContacted('reorder');
  const out = [];
  for (const r of retailers) {
    const mine = orders.filter(o => o.retailerPhone === r.phone);
    const done = mine.filter(o => DONE.includes(o.state)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (done.length < 2) continue;
    const times = done.map(o => Date.parse(o.createdAt));
    const gaps = times.slice(1).map((t, i) => (t - times[i]) / DAY);
    const interval = gaps.reduce((s, g) => s + g, 0) / gaps.length;
    const daysSince = (nowMs - times[times.length - 1]) / DAY;
    const hasOpen = mine.some(o => OPEN.includes(o.state) && (nowMs - Date.parse(o.createdAt)) / DAY < interval);
    if (hasOpen || daysSince < interval * 0.9) continue;

    // usual items: bought in at least half of past orders; quantity from the latest order that had it
    const counts = {};
    for (const o of done) for (const pid of new Set(o.lines.map(l => l.productId))) counts[pid] = (counts[pid] || 0) + 1;
    const items = Object.entries(counts)
      .filter(([pid, c]) => c / done.length >= 0.5 && byId[pid])
      .map(([pid, c]) => {
        const last = [...done].reverse().find(o => o.lines.some(l => l.productId === pid)).lines.find(l => l.productId === pid);
        return { productId: pid, name: byId[pid].name, qty: last.qty, unit: last.unit, qtyBase: last.qtyBase, price: byId[pid].price, stock: byId[pid].stock, timesOrdered: c };
      })
      .sort((a, b) => b.timesOrdered - a.timesOrdered)
      .slice(0, 5);
    if (!items.length) continue;

    const estTotal = items.reduce((s, i) => s + i.qtyBase * i.price, 0);
    const name = r.owner ? `${r.owner} bhai` : 'bhai';
    const body = [
      `Assalam o alaikum ${name},`,
      `Aap aam tor par har ${Math.round(interval)} din baad order karte hain; aakhri order ${Math.floor(daysSince)} din pehle tha.`,
      'Kya pichli dafa jaisa order bhej dein?',
      '',
      ...items.map(i => `• ${i.qty} ${unitWord(i.unit)} ${i.name}`),
      '',
      `Andaazan: ${rs(estTotal)}`,
      'Haan ya tabdeeli ke liye voice note bhej dein.',
      `— ${biz}`,
      '(Demo: synthetic data)'
    ].join('\n');
    out.push({
      type: 'reorder', phone: r.phone, shopName: r.shopName, route: r.route, owner: r.owner,
      intervalDays: Math.round(interval * 10) / 10, daysSince: Math.round(daysSince * 10) / 10, overdueDays: Math.round((daysSince - interval) * 10) / 10,
      pastOrders: done.length, items, estTotal, body, contactedRecently: contacted.has(r.phone)
    });
  }
  return out.sort((a, b) => Number(a.contactedRecently) - Number(b.contactedRecently) || b.overdueDays - a.overdueDays);
}

export async function udhaarReminders(nowMs = Date.now(), minBalance = 5000, minDays = 7) {
  const biz = await businessName();
  const retailers = await store.all('retailers');
  const contacted = await recentlyContacted('udhaar');
  return retailers
    .filter(r => (r.udhaarBalance || 0) >= minBalance)
    .map(r => {
      const days = r.lastPaymentAt ? Math.floor((nowMs - Date.parse(r.lastPaymentAt)) / DAY) : null;
      const name = r.owner ? `${r.owner} bhai` : 'bhai';
      const body = [
        `Assalam o alaikum ${name},`,
        `Aap ke khaate mein ${rs(r.udhaarBalance)} baqaya hai${days != null ? ` (aakhri payment ${days} din pehle)` : ''}.`,
        'Jab mumkin ho, naqad, JazzCash, Easypaisa ya bank transfer se ada kar dein.',
        'Koi farq ho to bata dein, hum hisaab check kar lein ge.',
        `Shukriya — ${biz}`,
        '(Demo: synthetic data)'
      ].join('\n');
      return { type: 'udhaar', phone: r.phone, shopName: r.shopName, route: r.route, balance: r.udhaarBalance, daysSincePayment: days, body, contactedRecently: contacted.has(r.phone) };
    })
    .filter(x => x.daysSincePayment == null || x.daysSincePayment >= minDays)
    .sort((a, b) => Number(a.contactedRecently) - Number(b.contactedRecently) || b.balance - a.balance);
}

// Called only from the owner's explicit approval in the dashboard
export async function sendReminder({ type, phone, body, actor = 'owner' }) {
  if (!['reorder', 'udhaar'].includes(type)) throw Object.assign(new Error('Unknown reminder type'), { status: 400 });
  const r = await store.get('retailers', phone);
  if (!r) throw Object.assign(new Error('Retailer not found'), { status: 404 });
  const text = String(body || '').trim().slice(0, 1500);
  if (!text) throw Object.assign(new Error('Message is empty'), { status: 400 });
  let sent;
  try { sent = await sendWhatsApp(phone, text); } catch (e) { sent = { error: e.message }; }
  const at = new Date().toISOString();
  const rec = { id: `${type}-${phone}-${Date.now()}`, type, phone, shopName: r.shopName, body: text, at, approvedBy: actor, ...sent };
  await store.put('nudges', rec);
  await store.put('messages', { id: `out-${type}-${Date.now()}`, direction: 'out', kind: type, phone, body: text, at, ...sent });
  if (sent.error) throw Object.assign(new Error('WhatsApp send failed: ' + sent.error), { status: 502 });
  return rec;
}

export async function recordPayment(phone, { amount, method = 'cash', note = '' }, actor = 'owner') {
  const r = await store.get('retailers', phone);
  if (!r) throw Object.assign(new Error('Retailer not found'), { status: 404 });
  const amt = Math.round(Number(amount));
  if (!(amt > 0)) throw Object.assign(new Error('Amount must be more than 0'), { status: 400 });
  const at = new Date().toISOString();
  const before = r.udhaarBalance || 0;
  r.udhaarBalance = before - amt;
  r.lastPaymentAt = at;
  await store.put('retailers', r);
  const pay = { id: `pay-${phone}-${Date.now()}`, phone, shopName: r.shopName, amount: amt, method: String(method).slice(0, 30), note: String(note).slice(0, 120), at, by: actor, balanceBefore: before, balanceAfter: r.udhaarBalance, synthetic: true };
  await store.put('payments', pay);
  return { retailer: r, payment: pay };
}

export async function growthSummary() {
  const [reorders, udhaar, sent] = await Promise.all([reorderNudges(), udhaarReminders(), store.all('nudges')]);
  return {
    reorders, udhaar,
    sent: sent.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20),
    dueValue: reorders.filter(x => !x.contactedRecently).reduce((s, x) => s + x.estTotal, 0),
    udhaarTotal: udhaar.reduce((s, x) => s + x.balance, 0)
  };
}
