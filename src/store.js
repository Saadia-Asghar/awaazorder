// Data store: a local JSON file for offline demos, or one DynamoDB table (pk = collection, sk = id).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');

export const COLLECTIONS = ['products', 'aliases', 'retailers', 'orders', 'audit', 'messages'];
const KEY = { products: 'id', aliases: 'text', retailers: 'phone', orders: 'id', audit: 'id', messages: 'id' };

export function loadSeed() {
  return JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
}

export function seedRecords() {
  const seed = loadSeed();
  return {
    products: seed.products.map(p => ({ ...p, synthetic: true })),
    aliases: seed.aliases.map(a => ({ ...a, text: a.text.toLowerCase(), addedBy: 'seed', timesUsed: 0 })),
    retailers: seed.retailers.map(r => ({ ...r, synthetic: true })),
    orders: [],
    audit: [],
    messages: []
  };
}

class LocalStore {
  constructor() {
    this.kind = 'local';
    if (!fs.existsSync(DB_FILE)) this.reset();
    this.db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    for (const c of COLLECTIONS) this.db[c] ||= {};
  }
  save() {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 1));
    fs.renameSync(tmp, DB_FILE);
  }
  reset() {
    const recs = seedRecords();
    this.db = {};
    for (const c of COLLECTIONS) {
      this.db[c] = {};
      for (const r of recs[c]) this.db[c][r[KEY[c]]] = r;
    }
    this.save();
  }
  async all(col) { return Object.values(this.db[col] || {}); }
  async get(col, id) { return this.db[col]?.[id] || null; }
  async put(col, obj) { this.db[col][obj[KEY[col]]] = obj; this.save(); return obj; }
  async del(col, id) { delete this.db[col][id]; this.save(); }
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
        ExpressionAttributeValues: { ':pk': col },
        ExclusiveStartKey
      }));
      for (const it of res.Items || []) out.push(it.data);
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }
  async get(col, id) {
    await this.ready;
    const res = await this.doc.send(new this.lib.GetCommand({ TableName: config.dynamoTable, Key: { pk: col, sk: String(id) } }));
    return res.Item ? res.Item.data : null;
  }
  async put(col, obj) {
    await this.ready;
    await this.doc.send(new this.lib.PutCommand({ TableName: config.dynamoTable, Item: { pk: col, sk: String(obj[KEY[col]]), data: obj } }));
    return obj;
  }
  async del(col, id) {
    await this.ready;
    await this.doc.send(new this.lib.DeleteCommand({ TableName: config.dynamoTable, Key: { pk: col, sk: String(id) } }));
  }
  async reset() {
    for (const c of COLLECTIONS) for (const r of await this.all(c)) await this.del(c, r[KEY[c]]);
    const recs = seedRecords();
    for (const c of COLLECTIONS) for (const r of recs[c]) await this.put(c, r);
  }
}

export const store = config.store === 'dynamo' ? new DynamoStore() : new LocalStore();
export const keyOf = (col, obj) => obj[KEY[col]];
