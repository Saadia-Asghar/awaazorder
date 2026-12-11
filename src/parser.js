// Rule-based order understanding for bazaar Urdu / Punjabi / Hindi orders.
// Used as (1) the fallback when Bedrock is off or fails and (2) the shared normaliser for units and quantities.

// ---------- Devanagari -> Roman (Amazon Transcribe hi-IN writes Devanagari) ----------
const VOWELS = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऋ': 'ri', 'ऑ': 'o', 'ऍ': 'e' };
const MATRAS = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ृ': 'ri', 'ॉ': 'o', 'ॅ': 'e' };
const CONS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'w', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'क़': 'q', 'ख़': 'kh', 'ग़': 'gh', 'ज़': 'z', 'फ़': 'f', 'ड़': 'r', 'ढ़': 'rh', 'य़': 'y'
};
const NUKTA = { 'k': 'q', 'kh': 'kh', 'g': 'gh', 'j': 'z', 'ph': 'f', 'd': 'r', 'dh': 'rh' };
const DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };
// Urdu script (in case text arrives in Nastaliq) -> rough Roman, consonant skeleton is enough for matching
const URDU = {
  'ا': 'a', 'آ': 'aa', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ٹ': 't', 'ث': 's', 'ج': 'j', 'چ': 'ch', 'ح': 'h', 'خ': 'kh',
  'د': 'd', 'ڈ': 'd', 'ذ': 'z', 'ر': 'r', 'ڑ': 'r', 'ز': 'z', 'ژ': 'zh', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'z',
  'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ک': 'k', 'ك': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm',
  'ن': 'n', 'ں': 'n', 'و': 'o', 'ہ': 'h', 'ھ': 'h', 'ة': 'h', 'ی': 'i', 'ي': 'i', 'ے': 'e', 'ئ': 'i', 'ۓ': 'e',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '،': ',', '۔': '.'
};

export function transliterate(text) {
  if (!text) return '';
  const chars = [...text.normalize('NFC')];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (URDU[c] !== undefined) { out += URDU[c]; continue; }
    if (DIGITS[c]) { out += DIGITS[c]; continue; }
    if (VOWELS[c]) { out += VOWELS[c]; continue; }
    if (c === 'ं' || c === 'ँ') { out += 'n'; continue; }
    if (c === 'ः') { out += 'h'; continue; }
    if (c === '।' || c === '॥') { out += '.'; continue; }
    if (CONS[c] !== undefined) {
      let base = CONS[c];
      let j = i + 1;
      if (chars[j] === '़') { base = NUKTA[base] || base; j++; }
      const next = chars[j];
      if (next === '्') { out += base; i = j; continue; }
      if (MATRAS[next]) { out += base + MATRAS[next]; i = j; continue; }
      // inherent vowel, dropped at the end of a word (schwa deletion)
      const atWordEnd = next === undefined || !/[ऀ-ॿ]/.test(next) || next === 'ं';
      out += atWordEnd ? base : base + 'a';
      i = j - 1;
      continue;
    }
    if (c === '़' || c === '्') continue;
    out += c;
  }
  return out;
}

// ---------- normalisation helpers ----------
export function normalizeText(text) {
  return transliterate(String(text || ''))
    .toLowerCase()
    .replace(/[‘’'`"]/g, '')
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/[^a-z0-9.\s,|\n\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Consonant skeleton: survives most spelling variation (surf/sarf, tapal/tapaal, lifebuoy/laiphaboy)
export function skeleton(word) {
  let w = String(word).toLowerCase().replace(/[^a-z]/g, '');
  w = w.replace(/ph/g, 'f').replace(/v/g, 'w').replace(/z/g, 'j').replace(/q/g, 'k').replace(/c(?!h)/g, 'k').replace(/x/g, 'ks');
  const first = w[0] || '';
  w = first + w.slice(1).replace(/[aeiouy]/g, '');
  return w.replace(/(.)\1+/g, '$1').replace(/h/g, (m, idx, s) => (idx > 0 && 'kgcjtdpbsr'.includes(s[idx - 1]) ? 'h' : ''));
}

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

export function wordSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const sa = skeleton(a), sb = skeleton(b);
  if (sa.length >= 2 && sa === sb) return 0.92;
  const r1 = 1 - lev(a, b) / Math.max(a.length, b.length);
  const r2 = sa && sb ? 1 - lev(sa, sb) / Math.max(sa.length, sb.length) : 0;
  return Math.max(r1, r2 * 0.9);
}

// ---------- numbers & units ----------
const NUMBER_WORDS = {
  aik: 1, ek: 1, ik: 1, one: 1, do: 2, two: 2, teen: 3, tin: 3, three: 3, char: 4, chaar: 4, chār: 4, four: 4,
  panch: 5, paanch: 5, panj: 5, five: 5, chhe: 6, che: 6, chay: 6, chhay: 6, chhah: 6, six: 6, saat: 7, sat: 7, seven: 7,
  aath: 8, ath: 8, aat: 8, eight: 8, nau: 9, no: 9, nine: 9, das: 10, dus: 10, ten: 10, gyarah: 11, giyara: 11, gyara: 11,
  barah: 12, bara12: 12, terah: 13, tera: 13, chaudah: 14, chauda: 14, pandrah: 15, pandra: 15, solah: 16, sola: 16,
  satrah: 17, atharah: 18, unnees: 19, bees: 20, bis: 20, twenty: 20, pachees: 25, pachis: 25, tees: 30, tis: 30,
  chalees: 40, chalis: 40, pachas: 50, pachaas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90, sau: 100, so: 100,
  chh: 6, aadha: 0.5, adha: 0.5, aadhi: 0.5, adhi: 0.5, sawa: 1.25, dedh: 1.5, derh: 1.5, dhai: 2.5, dhaai: 2.5, arhai: 2.5
};
// words that are numbers in one place and something else in another
const AMBIGUOUS_NUMBERS = new Set(['do', 'no', 'so', 'tin', 'sat', 'saath', 'bis', 'tis', 'che', 'ath', 'aat']);
const VERBS_BEFORE_DO = new Set(['bhej', 'bhejo', 'bhijwa', 'bhijwa', 'de', 'kar', 'karo', 'dila', 'bhejwa', 'rakh', 'likh', 'bata', 'bhijwado', 'pahuncha', 'pohncha', 'send']);

export const UNIT_WORDS = {
  carton: ['peti', 'peeti', 'pethi', 'petti', 'pati', 'carton', 'cartan', 'kartan', 'kartoon', 'cartoon', 'cartons', 'box', 'boxes', 'karton'],
  darjan: ['darjan', 'darjen', 'darzan', 'dozen', 'darjn', 'drjan', 'darjin'],
  kg: ['kilo', 'kilu', 'kg', 'kgs', 'kilogram', 'killo', 'keelo', 'klo', 'kelo', 'kilow'],
  litre: ['litre', 'liter', 'letar', 'leter', 'litar', 'ltr'],
  dabba: ['dabba', 'daba', 'dabbe', 'dabay', 'dibba', 'dibbe'],
  piece: ['adad', 'pcs', 'pc', 'piece', 'pieces', 'packet', 'packets', 'paket', 'pack', 'packs', 'botal', 'bottle', 'bottles', 'tin', 'pouch', 'bag', 'bori', 'boree', 'bora', 'boriyan', 'thaila', 'thela']
};
const UNIT_EXACT = Object.fromEntries(Object.entries(UNIT_WORDS).flatMap(([u, ws]) => ws.map(w => [w, u])));
const UNIT_SKELETONS = { pt: 'carton', krtn: 'carton', krtun: 'carton', drjn: 'darjan', djn: 'darjan', ltr: 'litre', db: 'dabba', btl: 'piece', pkt: 'piece' };
const UNIT_LOOKUP = new Proxy(UNIT_EXACT, {
  get(t, w) {
    if (typeof w !== 'string') return undefined;
    if (t[w]) return t[w];
    if (w.length < 3 || /\d/.test(w) || STOPWORDS.has(w) || NOTE_WORDS.has(w)) return undefined;
    const sk = skeleton(w);
    return UNIT_SKELETONS[sk];
  }
});
const GRAM_WORDS = new Set(['gram', 'grams', 'gm', 'g', 'ml']);

export const STOPWORDS = new Set(`haji hajji sahib sahab saab bhai bhaijan jan jaan assalam assalamu alaikum aoa salam salaam walaikum order
mera meri mere mujhe humain hamein hamain chahiye chaiye chahye chahie bhej bhejo bhejna bhejdo bhejdein bhijwa bhijwado dena de dein dain den
please plz pls ji ka ki ke wala wale aur or and bhi kal aaj subah sobah shaam sham tak delivery karna karwa karwana karo sath saath hai hain ho
hon jaye jayega jaega mein main me se ko the a an is ye yeh wo woh is liye kuch thora thoda zara jaldi abhi shukriya thanks thank you okay ok
haan han theek thik phir fir then plus also bas list likh likho note karlo kar lo lo bhai jaan dukaan dukan wali store sahiba
haajee haaji saahab saheb sahb bhij bhijo bhijen din dyn o aadaab adaab bhaai jee hamko humko mujhko apna apni chahie chaahie bhejie bhejiye bhejen bhejna deejie dijiye`.split(/\s+/));
const NOTE_WORDS = new Set(['kal', 'aaj', 'subah', 'sobah', 'shaam', 'sham', 'jaldi', 'abhi', 'parson', 'dopahar', 'raat', 'monday', 'peer', 'mangal', 'budh', 'jumerat', 'juma', 'hafta', 'itwar']);
const SIZE_BIG = new Set(['bara', 'bra', 'bri', 'bada', 'bari', 'badi', 'large', 'big', 'family', 'jumbo', 'barra']);
const SIZE_SMALL = new Set(['chota', 'chhota', 'choti', 'chhoti', 'small', 'mini', 'chotta']);
const SEPARATORS = new Set(['aur', 'aor', 'awr', 'or', 'and', 'phir', 'fir', 'plus', ',', '.', '|', '\n', '-']);

export function unitLabel(unit, product) {
  switch (unit) {
    case 'carton': return 'carton';
    case 'darjan': return 'darjan';
    case 'kg': return 'kg';
    case 'litre': return 'litre';
    default: return product?.unit || 'pc';
  }
}

// Convert a spoken quantity + unit into the product's base unit
export function computeQtyBase(product, qty, unit) {
  const q = Number(qty) || 0;
  if (!product) return q;
  switch (unit) {
    case 'carton': return q * (product.cartonSize || 1);
    case 'darjan': return q * 12;
    case 'dabba': return ['tin', 'bottle', 'bag'].includes(product.unit) ? q : q * (product.cartonSize || 1);
    case 'kg':
    case 'litre':
      if (product.unit === 'kg') return q;
      if (product.sizeKg && product.sizeKg > 0) return Math.max(1, Math.round(q / product.sizeKg));
      return q;
    default: return q;
  }
}

export const confidenceColor = c => (c >= 0.85 ? 'green' : c >= 0.5 ? 'yellow' : 'red');

// ---------- product matching ----------
function productTokens(p) {
  const nameWords = p.name.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !['kg', 'ml', 'g', 'l', 'loose', 'half', 'roll'].includes(w));
  const brand = p.brand.toLowerCase().split(/\s+/);
  return { brand, words: [...new Set([...nameWords, ...(p.keywords || []).map(k => k.toLowerCase())])] };
}

function matchAlias(words, aliases) {
  // aliases: [{text, productId}] ; fuzzy match of the alias words inside the segment words
  let best = null;
  for (const a of aliases) {
    const aw = a.text.split(/\s+/).filter(Boolean);
    if (!aw.length) continue;
    let hit = 0;
    for (const w of aw) if (words.some(x => wordSim(x, w) >= (w.length <= 5 ? 0.9 : 0.84))) hit++;
    const score = hit / aw.length;
    if (score === 1 && (!best || aw.length > best.len)) best = { productId: a.productId, alias: a.text, len: aw.length };
  }
  return best;
}

export function rankProducts(words, products, hints = {}) {
  const scored = [];
  for (const p of products) {
    const t = productTokens(p);
    let score = 0, brandHit = false, kwHits = 0;
    for (const w of words) {
      if (w.length < 2) continue;
      let bestBrand = 0, bestWord = 0;
      for (const b of t.brand) bestBrand = Math.max(bestBrand, wordSim(w, b));
      for (const k of t.words) bestWord = Math.max(bestWord, wordSim(w, k));
      if (bestBrand >= 0.84) { score += 2 * bestBrand; brandHit = true; }
      else if (bestWord >= 0.8) { score += bestWord; kwHits++; }
    }
    if (kwHits >= 2) brandHit = true;
    if (score <= 0) continue;
    // size hints: bara/chota and kilo numbers pick between variants of a brand
    if (hints.big) score += (p.price || 0) / 100000 + (p.sizeKg || 0) / 50 + (p.name.match(/(\d+)\s*(kg|l)\b/i) ? 0.05 : 0);
    if (hints.small) score -= (p.price || 0) / 100000;
    if (hints.kg && p.sizeKg) score += p.sizeKg === hints.kg ? 0.6 : -0.2;
    if (hints.unitWord === 'litre' && /oil|tail/i.test(p.name + (p.keywords || []).join(' '))) score += 0.3;
    if (hints.unitWord === 'kg' && /ghee|banaspati/i.test(p.name + (p.keywords || []).join(' '))) score += 0.1;
    scored.push({ p, score, brandHit });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

// ---------- segmentation ----------
function tokenize(norm) {
  return norm.replace(/([,.|\n])/g, ' $1 ').split(/\s+/).filter(Boolean);
}

function isNumberToken(tok, prev, next) {
  if (/^\d+(\.\d+)?$/.test(tok)) return true;
  if (NUMBER_WORDS[tok] === undefined) return false;
  if (tok === 'do' && (VERBS_BEFORE_DO.has(prev) || next === undefined || SEPARATORS.has(next))) return false;
  if (AMBIGUOUS_NUMBERS.has(tok) && tok !== 'do') {
    // e.g. "tin" can mean a tin; "no" can be English. Only count as number if followed by unit or a non-stopword
    if (!next || SEPARATORS.has(next) || STOPWORDS.has(next)) return false;
    if (tok === 'tin' && (UNIT_LOOKUP[next] || /dalda|ghee/.test(next))) return true;
  }
  return true;
}

export function parseOrderText(rawText, products, aliases = []) {
  const norm = normalizeText(rawText);
  const toks = tokenize(norm);
  const segments = [];
  let cur = { nums: [], units: [], words: [], raw: [] };
  const push = () => { if (cur.raw.length) segments.push(cur); cur = { nums: [], units: [], words: [], raw: [] }; };

  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i], prev = toks[i - 1], next = toks[i + 1];
    if (SEPARATORS.has(tok)) { push(); continue; }
    if (isNumberToken(tok, prev, next)) {
      const lastUnit = cur.units[cur.units.length - 1];
      const sizeThenCount = (lastUnit === 'kg' || lastUnit === 'litre') && next && UNIT_LOOKUP[next] && !['kg', 'litre'].includes(UNIT_LOOKUP[next]);
      // a new number after product words starts a new line ("do peti tapal teen darjan lifebuoy")
      if (sizeThenCount) { /* "5 litre do botal": keep in the same line */ }
      else if (cur.words.length && cur.nums.length) push();
      // words before the number that are not a product ("Ali bhai ka order: do peti olpers") are chatter: start fresh
      else if (cur.words.length && !cur.nums.length && !rankProducts(cur.words, products).some(r => r.score >= 0.8)) push();
      else if (cur.words.length && !cur.nums.length && next && (UNIT_LOOKUP[next] || !STOPWORDS.has(next)) && !UNIT_LOOKUP[next] && isLikelyProductAhead(toks, i + 1, products)) push();
      const val = /^\d/.test(tok) ? Number(tok) : NUMBER_WORDS[tok];
      // "dhai sau" = 250, "do sau" = 200
      if (cur.nums.length && (tok === 'sau' || tok === 'so')) cur.nums[cur.nums.length - 1] *= 100;
      else { if (cur.words.length) cur.numAfterWords = true; cur.nums.push(val); }
      cur.raw.push(tok);
      continue;
    }
    if (UNIT_LOOKUP[tok]) { cur.units.push(UNIT_LOOKUP[tok]); cur.raw.push(tok); continue; }
    if (GRAM_WORDS.has(tok)) { cur.raw.push(tok); continue; }
    const isContent = !STOPWORDS.has(tok) || SIZE_BIG.has(tok) || SIZE_SMALL.has(tok);
    // product-first style: "tang 2 dabbe rooh afza 6 botal" -> a new product word after "qty unit" starts a new line
    if (isContent && cur.numAfterWords && !SIZE_BIG.has(tok) && !SIZE_SMALL.has(tok)) push();
    cur.raw.push(tok);
    if (isContent) cur.words.push(tok);
    else if (NOTE_WORDS.has(tok)) (cur.notes ||= []).push(tok);
  }
  push();

  // merge "tapal | do peti" style splits: qty-only segment after product-only segment
  const merged = [];
  for (const s of segments) {
    const last = merged[merged.length - 1];
    const hasProductWords = s.words.some(w => !SIZE_BIG.has(w) && !SIZE_SMALL.has(w));
    if (last && !hasProductWords && s.nums.length && !last.nums.length) {
      last.nums.push(...s.nums); last.units.push(...s.units); last.raw.push(...s.raw); last.words.push(...s.words);
    } else merged.push(s);
  }

  const lines = [];
  const notes = [];
  for (const s of merged) {
    const productWords = s.words.filter(w => !NOTE_WORDS.has(w));
    if (s.notes) notes.push(...s.notes);
    if (!productWords.length) { if (s.raw.some(w => NOTE_WORDS.has(w))) notes.push(s.raw.join(' ')); continue; }
    const sizeUnit = s.units.find(u => u === 'kg' || u === 'litre');
    const countUnit = s.units.find(u => u !== 'kg' && u !== 'litre');
    let unitWord = s.units[0] || null;
    let qty = s.nums.length ? s.nums[0] : 1;
    let sizeHint = null;
    if (sizeUnit && countUnit && s.nums.length >= 2) { sizeHint = s.nums[0]; qty = s.nums[s.nums.length - 1]; unitWord = countUnit; }
    const hints = {
      big: productWords.some(w => SIZE_BIG.has(w)),
      small: productWords.some(w => SIZE_SMALL.has(w)),
      unitWord
    };
    if (sizeHint) hints.kg = sizeHint;
    else if ((unitWord === 'kg' || unitWord === 'litre') && s.nums.length) hints.kg = s.nums[s.nums.length - 1];

    const aliasWords = s.raw.filter(w => NUMBER_WORDS[w] === undefined && !/^\d/.test(w) && !UNIT_LOOKUP[w]);
    const alias = matchAlias(aliasWords, aliases);
    const coreWords = productWords.filter(w => !SIZE_BIG.has(w) && !SIZE_SMALL.has(w));
    // speech-to-text often splits brand names ("laif boaie"): also try adjacent words joined
    const joined = coreWords.slice(1).map((w, k) => coreWords[k] + w).filter(w => w.length <= 14);
    const ranked = rankProducts(coreWords.concat(joined), products, hints);
    let productId = null, confidence = 0, alternatives = [];

    if (alias) {
      productId = alias.productId; confidence = 0.95;
      alternatives = ranked.filter(r => r.p.id !== productId).slice(0, 3).map(r => r.p.id);
    } else if (ranked.length) {
      const top = ranked[0], second = ranked[1];
      const margin = second ? (top.score - second.score) / top.score : 1;
      const sameBrandTie = second && second.p.brand === top.p.brand && margin < 0.12;
      confidence = Math.min(0.98, 0.35 + Math.min(top.score, 2.4) / 4 + margin * 0.35);
      if (!top.brandHit) confidence = Math.min(confidence, 0.7);
      if (sameBrandTie && !hints.big && !hints.small && !hints.kg) confidence = Math.min(confidence, 0.72);
      if (top.score < 0.8) confidence = Math.min(confidence, 0.45);
      productId = confidence >= 0.5 ? top.p.id : null;
      alternatives = ranked.slice(productId ? 1 : 0, productId ? 4 : 3).map(r => r.p.id);
    }

    if (!productId && !s.nums.length) continue; // greetings and chatter, not an order line
    const product = products.find(p => p.id === productId);
    let unit = unitWord === 'dabba' ? 'dabba' : unitWord || 'piece';
    // "Dalda paanch kilo" for a 5kg tin = one tin
    if (sizeHint && product && product.unit !== 'kg') unit = countUnit === 'dabba' ? 'dabba' : countUnit || 'piece';
    if ((unitWord === 'kg' || unitWord === 'litre') && product && product.unit !== 'kg' && product.sizeKg && s.nums.length === 1 && s.nums[0] === product.sizeKg) {
      qty = 1; unit = 'piece';
    }
    lines.push({
      id: cryptoId(),
      heard: s.raw.join(' '),
      productId,
      qty,
      unit,
      qtyBase: computeQtyBase(product, qty, unit),
      confidence: Number(confidence.toFixed(2)),
      alternatives,
      source: alias ? 'alias' : 'parser',
      matchedAlias: alias ? alias.alias : undefined
    });
  }
  return { lines, notes: [...new Set(notes)].join(', '), normalized: norm };
}

function isLikelyProductAhead(toks, start, products) {
  // looks at the next 3 tokens: is there a unit or a product word coming?
  for (let k = start; k < Math.min(toks.length, start + 3); k++) {
    const t = toks[k];
    if (UNIT_LOOKUP[t]) return true;
    if (STOPWORDS.has(t) || SEPARATORS.has(t)) continue;
    if (rankProducts([t], products).some(r => r.score >= 0.8)) return true;
  }
  return false;
}

let _n = 0;
export function cryptoId() {
  _n = (_n + 1) % 1e6;
  return 'L' + Date.now().toString(36) + _n.toString(36) + Math.random().toString(36).slice(2, 5);
}
