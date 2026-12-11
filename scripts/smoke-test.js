// Offline checks for the order parser on realistic (synthetic) orders. Run: npm test
import { parseOrderText } from '../src/parser.js';
import { loadSeed } from '../src/store.js';

const seed = loadSeed();
const P = seed.products, A = seed.aliases.map(a => ({ ...a, text: a.text.toLowerCase() }));
const name = id => P.find(p => p.id === id)?.name;

const cases = [
  ['Haji sahib, do peti Tapal Danedar, aik carton Surf bara, teen darjan Lifebuoy, aur Dalda paanch kilo bhej do',
    [['Tapal Danedar', 24], ['Surf Excel 1kg', 12], ['Lifebuoy', 36], ['Dalda Banaspati 5kg', 1]]],
  ['Assalam o alaikum bhai, 2 carton olpers, 5 packet shan biryani masala aur 10 kilo cheeni kal subah bhej dena',
    [['Olpers', 24], ['Shan Biryani', 5], ['Sugar', 10]]],
  ['tapal chota 3 darjan, sufi tail 5 litre do botal, rio biscuit 2 peti',
    [['Tapal Danedar 190g', 36], ['Sufi', 2], ['Rio', 96]]],
  ['हाजी साहब दो पेटी टपाल दानेदार और तीन दर्जन लाइफबॉय और एक कार्टन सर्फ एक्सेल',
    [['Tapal Danedar', 24], ['Lifebuoy', 36], ['Surf Excel', 12]]],
  ['tang 2 dabbe rooh afza 6 botal knorr noodles 1 peti aur pepsi dedh darjan',
    [['Tang', 48], ['Rooh Afza', 6], ['Knorr', 72], ['Pepsi', 18]]],
  ['حاجی صاحب، دو پیٹی ٹپال دانے دار، ایک کارٹن سرف بڑا، تین درجن لائف بوائے، اور ڈالڈا پانچ کلو بھیج دیں',
    [['Tapal Danedar', 24], ['Surf Excel 1kg', 12], ['Lifebuoy', 36], ['Dalda Banaspati 5kg', 1]]],
  ['Ali bhai ka order: do peti Olpers, teen darjan Lux sabun aur 10 kilo cheeni',
    [['Olpers', 24], ['Lux', 36], ['Sugar', 10]]],
  ['تانگ دو ڈبے، روح افزا چھ بوتل، اور کنور نوڈلز ایک پیٹی',
    [['Tang', 48], ['Rooh Afza', 6], ['Knorr', 72]]]
];

let pass = 0, fail = 0;
for (const [text, expected] of cases) {
  const { lines } = parseOrderText(text, P, A);
  const got = lines.map(l => [name(l.productId) || '?', l.qtyBase]);
  const ok = expected.length === got.length && expected.every(([n, q], i) => got[i][0].includes(n) && got[i][1] === q);
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${text.slice(0, 60)}…`);
  if (!ok) console.log('   expected', expected, '\n   got     ', got);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
