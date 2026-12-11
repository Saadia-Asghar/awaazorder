// Data store: a local JSON file for offline demos, or one DynamoDB table (pk = collection, sk = id).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';

// ---- multi-account: every request runs with a tenant; the shared demo shop uses the original (unprefixed) keys
export const tenantCtx = new AsyncLocalStorage();
export const DEMO_TENANT = 'demo';
export const currentTenant = () => tenantCtx.getStore()?.tenant || DEMO_TENANT;
export const withTenant = (tenant, fn) => tenantCtx.run({ tenant }, fn);
const GLOBAL = new Set(['accounts', 'system']);
const phys = col => (GLOBAL.has(col) || currentTenant() === DEMO_TENANT ? col : `${currentTenant()}#${col}`);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');

export const COLLECTIONS = ['products', 'aliases', 'retailers', 'orders', 'audit', 'messages', 'payments', 'nudges'];
const KEY = { products: 'id', aliases: 'text', retailers: 'phone', orders: 'id', audit: 'id', messages: 'id', payments: 'id', nudges: 'id', accounts: 'id', system: 'id', profile: 'id' };

export function loadSeed() {
  return JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
}

// Deterministic pseudo-random numbers so every reset gives the same synthetic history
function prng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const DAY = 86400000;

// ~5 weeks of SYNTHETIC delivered orders: each shop has a few usual items and a usual gap between orders
export function generateHistory(products, retailers, nowMs = Date.now()) {
  const rand = prng(2026);
  const pick = arr => arr[Math.floor(rand() * arr.length)];
  const staples = products.filter(p => !['P026', 'P027', 'P028'].includes(p.id));
  const orders = [];
  retailers.forEach((r, ri) => {
    const usual = [];
    while (usual.length < 3 + (ri % 3)) { const p = pick(staples); if (!usual.includes(p)) usual.push(p); }
    const cadence = 5 + (ri % 4) * 1.5;                       // days between orders
    const overdueBy = ri % 2 === 0 ? 1.5 + rand() * 3 : -2;    // half the shops are due for a reorder
    let t = nowMs - (cadence + overdueBy) * DAY;               // last order
    const dates = [];
    while (t > nowMs - 36 * DAY) { dates.unshift(t); t -= (cadence + (rand() - 0.5) * 2) * DAY; }
    dates.forEach((when, oi) => {
      const lines = usual.filter(() => rand() < 0.85).map((p, li) => {
        const unit = p.cartonSize >= 24 && rand() < 0.5 ? 'darjan' : 'carton';
        const qty = unit === 'darjan' ? 1 + Math.floor(rand() * 4) : 1 + Math.floor(rand() * 2);
        const qtyBase = unit === 'darjan' ? qty * 12 : qty * p.cartonSize;
        return { id: `H${ri}-${oi}-${li}`, heard: '', productId: p.id, productName: p.name, qty, unit, qtyBase, price: p.price, lineTotal: qtyBase * p.price,
          baseUnit: p.unit, cartonSize: p.cartonSize, confidence: 1, color: 'green', source: 'history' };
      });
      if (!lines.length) return;
      const createdAt = new Date(when).toISOString();
      orders.push({ id: `H-${100 + ri}-${oi + 1}`, retailerPhone: r.phone, shopName: r.shopName, route: r.route, source: 'history', inputType: 'text',
        text: '', transcript: '', roman: '', lines, parsedLines: [], notes: '', state: 'delivered', createdAt, updatedAt: createdAt,
        approvedAt: createdAt, deliveredAt: new Date(when + DAY).toISOString(), total: lines.reduce((s, l) => s + l.lineTotal, 0), synthetic: true });
    });
  });
  return orders;
}

export function seedRecords({ history = true } = {}) {
  const seed = loadSeed();
  const nowMs = Date.now();
  const products = seed.products.map(p => ({ ...p, synthetic: true }));
  const retailers = seed.retailers.map((r, i) => ({ ...r, synthetic: true, udhaarBalance: history ? r.udhaarBalance : 0, lastPaymentAt: history && r.udhaarBalance ? new Date(nowMs - (6 + i * 3) * DAY).toISOString() : null }));
  return {
    products,
    aliases: seed.aliases.map(a => ({ ...a, text: a.text.toLowerCase(), addedBy: 'seed', timesUsed: 0 })),
    retailers,
    orders: history ? generateHistory(products, retailers, nowMs) : [],
    audit: [],
    messages: [],
    payments: [],
    nudges: []
  };
}

class LocalStore {
  constructor() {
    this.kind = 'local';
    this.db = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : {};
    if (!this.db.products) this.seedSync(seedRecords());
  }
  save() {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 1));
    fs.renameSync(tmp, DB_FILE);
  }
  seedSync(recs) {
    for (const c of COLLECTIONS) {
      this.db[phys(c)] = {};
      for (const r of recs[c] || []) this.db[phys(c)][r[KEY[c]]] = r;
    }
    this.save();
  }
  async reset(opts) { this.seedSync(seedRecords(opts)); }
  async all(col) { return Object.values(this.db[phys(col)] || {}); }
  async get(col, id) { return this.db[phys(col)]?.[id] || null; }
  async put(col, obj) { (this.db[phys(col)] ||= {})[obj[KEY[col]]] = obj; this.save(); return obj; }
  async putMany(col, objs) { const t = (this.db[phys(col)] ||= {}); for (const o of objs) t[o[KEY[col]]] = o; this.save(); }
  async del(col, id) { if (this.db[phys(col)]) delete this.db[phys(col)][id]; this.save(); }
}

class DynamoStore {
  constructor() {
    this.kind = 'dynamo';
    this.ready = this.init();
  }
  async init() {
    const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
    const lib = await import('@aws-sdk/lib-dynamodb');
    this.lib = lib;
    this.doc = lib.DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.region }), {
      marshallOptions: { removeUndefinedValues: true }
    });
  }
  async all(col) {
    await this.ready;
    const out = [];
    let ExclusiveStartKey;
    do {
      const res = await this.doc.send(new this.lib.QueryCommand({
        TableName: config.dynamoTable,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': phys(col) },
        ExclusiveStartKey
      }));
      for (const it of res.Items || []) out.push(it.data);
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }
  async get(col, id) {
    await this.ready;
    const res = await this.doc.send(new this.lib.GetCommand({ TableName: config.dynamoTable, Key: { pk: phys(col), sk: String(id) } }));
    return res.Item ? res.Item.data : null;
  }
  async put(col, obj) {
    await this.ready;
    await this.doc.send(new this.lib.PutCommand({ TableName: config.dynamoTable, Item: { pk: phys(col), sk: String(obj[KEY[col]]), data: obj } }));
    return obj;
  }
  async del(col, id) {
    await this.ready;
    await this.doc.send(new this.lib.DeleteCommand({ TableName: config.dynamoTable, Key: { pk: phys(col), sk: String(id) } }));
  }
  async batch(requests) {
    for (let i = 0; i < requests.length; i += 25) {
      let items = { [config.dynamoTable]: requests.slice(i, i + 25) };
      for (let tries = 0; tries < 6 && Object.keys(items).length; tries++) {
        const res = await this.doc.send(new this.lib.BatchWriteCommand({ RequestItems: items }));
        items = res.UnprocessedItems || {};
        if (Object.keys(items).length) await new Promise(r => setTimeout(r, 100 * 2 ** tries));
      }
    }
  }
  async putMany(col, objs) {
    await this.ready;
    await this.batch(objs.map(o => ({ PutRequest: { Item: { pk: phys(col), sk: String(o[KEY[col]]), data: o } } })));
  }
  async reset(opts) {
    await this.ready;
    const dels = [];
    for (const c of COLLECTIONS) for (const r of await this.all(c)) dels.push({ DeleteRequest: { Key: { pk: phys(c), sk: String(r[KEY[c]]) } } });
    await this.batch(dels);
    const recs = seedRecords(opts);
    for (const c of COLLECTIONS) if (recs[c]?.length) await this.putMany(c, recs[c]);
  }
}

export const store = config.store === 'dynamo' ? new DynamoStore() : new LocalStore();
export const keyOf = (col, obj) => obj[KEY[col]];
