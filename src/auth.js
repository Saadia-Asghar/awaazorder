// Accounts: sign up, sign in, demo access. Each account is its own business ("tenant") with separate data.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { store, withTenant, DEMO_TENANT, seedRecords, loadSeed } from './store.js';

const scrypt = promisify(crypto.scrypt);
const err = (status, message) => Object.assign(new Error(message), { status });
const b64u = b => Buffer.from(b).toString('base64url');

let secretCache = process.env.AUTH_SECRET || '';
async function secret() {
  if (secretCache) return secretCache;
  let s = await store.get('system', 'auth');
  if (!s) { s = { id: 'auth', secret: crypto.randomBytes(32).toString('hex'), createdAt: new Date().toISOString() }; await store.put('system', s); }
  return (secretCache = s.secret);
}

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scrypt(pw, salt, 64)).toString('hex');
  return `scrypt$${salt}$${hash}`;
}
async function checkPassword(pw, stored) {
  const [, salt, hash] = String(stored).split('$');
  if (!salt || !hash) return false;
  const got = await scrypt(pw, salt, 64);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export async function makeToken(payload, days) {
  const body = b64u(JSON.stringify({ ...payload, exp: Date.now() + days * 86400000 }));
  const sig = crypto.createHmac('sha256', await secret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}
export async function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const want = crypto.createHmac('sha256', await secret()).update(body).digest('base64url');
  if (!sig || sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

// email (lower-case) or Pakistani-style phone (digits, 03xx -> +923xx)
export function normaliseLogin(login) {
  const v = String(login || '').trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return v;
  let d = v.replace(/[\s\-()]/g, '');
  if (/^03\d{9}$/.test(d)) d = '+92' + d.slice(1);
  if (/^92\d{10}$/.test(d)) d = '+' + d;
  if (/^\+\d{10,15}$/.test(d)) return d;
  return null;
}

// small in-memory brake on password guessing (per container)
const attempts = new Map();
function throttle(key) {
  const now = Date.now(), a = attempts.get(key) || { n: 0, until: 0 };
  if (a.until > now) throw err(429, 'Too many attempts. Try again in a minute.');
  return a;
}
function failed(key) {
  const a = attempts.get(key) || { n: 0, until: 0 };
  a.n += 1; if (a.n >= 5) { a.until = Date.now() + 60000; a.n = 0; }
  attempts.set(key, a);
}

export const DEMO_BUSINESS = () => loadSeed().business.name.replace(' (SYNTHETIC)', '') + ' (DEMO)';

export async function signup({ name, business, login, password }) {
  const id = normaliseLogin(login);
  name = String(name || '').trim().slice(0, 60);
  business = String(business || '').trim().slice(0, 80);
  if (name.length < 2) throw err(400, 'Please enter your name');
  if (business.length < 2) throw err(400, 'Please enter your business name');
  if (!id) throw err(400, 'Enter a valid email or mobile number (03xx…)');
  if (String(password || '').length < 6) throw err(400, 'Password must be at least 6 characters');
  if (await store.get('accounts', id)) throw err(409, 'An account with this email/number already exists. Please sign in.');
  const tenant = 't' + crypto.randomBytes(6).toString('hex');
  const account = { id, name, business, tenant, passwordHash: await hashPassword(password), createdAt: new Date().toISOString() };
  // starter shop first (sample catalog, nicknames and shops, no past orders), then the account, so a failure leaves nothing half-made
  await seedShop(account);
  await store.put('accounts', account);
  return session(account);
}

async function seedShop(account) {
  await withTenant(account.tenant, async () => {
    const recs = seedRecords({ history: false });
    for (const c of ['products', 'aliases', 'retailers']) await store.putMany(c, recs[c]);
    await store.put('profile', { id: 'business', name: account.business, owner: account.name, createdAt: account.createdAt });
  });
}

export async function signin({ login, password }, ip = '') {
  const id = normaliseLogin(login);
  const key = `${ip}|${id}`;
  throttle(key);
  const account = id && await store.get('accounts', id);
  if (!account || !(await checkPassword(String(password || ''), account.passwordHash))) { failed(key); throw err(401, 'Wrong email/number or password'); }
  attempts.delete(key);
  // repair a shop whose starter data never got written
  const hasProfile = await withTenant(account.tenant, () => store.get('profile', 'business'));
  if (!hasProfile) await seedShop(account);
  return session(account);
}

async function session(account) {
  const token = await makeToken({ t: account.tenant, a: account.id, n: account.name, b: account.business }, 7);
  return { token, user: { name: account.name, login: account.id, business: account.business, demo: false } };
}

export async function demoSession() {
  const token = await makeToken({ t: DEMO_TENANT, a: 'demo', n: 'Demo visitor', b: DEMO_BUSINESS(), d: 1 }, 1);
  return { token, user: { name: 'Demo visitor', login: 'demo', business: DEMO_BUSINESS(), demo: true } };
}

export async function businessName() {
  const p = await store.get('profile', 'business');
  return p?.name || loadSeed().business.name.replace(' (SYNTHETIC)', '');
}
