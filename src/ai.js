// Amazon Bedrock: transcript -> structured order lines (JSON), grounded in the wholesaler's own catalog.
import { config } from './config.js';
import { transliterate } from './parser.js';

let client, ConverseCommand;
async function getClient() {
  if (!client) {
    const mod = await import('@aws-sdk/client-bedrock-runtime');
    client = new mod.BedrockRuntimeClient({ region: config.region });
    ConverseCommand = mod.ConverseCommand;
  }
  return client;
}

const SYSTEM = `You turn spoken wholesale orders from Pakistani kiryana shopkeepers into structured order lines.
The text is a speech-to-text transcript of a WhatsApp voice note. It may be in Devanagari (Hindi script), Roman Urdu,
Urdu script, Punjabi or a mix, with recognition errors. Shopkeepers use bazaar words:
peti/carton/dabba = a full carton (box); darjan = 12; adad/packet/botal/tin = single units;
aadha = 0.5, sawa = 1.25, dedh = 1.5, dhai = 2.5; "bara" = bigger size, "chota" = smaller size;
"kilo"/"litre" after a number is often the pack size, not the count ("Dalda paanch kilo" = one 5kg tin).
Rules:
- Use ONLY product ids from the catalog. Never invent a product. If unsure, put the closest candidates in "alternatives" and lower the confidence.
- One line per product mentioned. Ignore greetings and chatter.
- "heard" must quote the words from the transcript (in Roman Urdu) that produced the line.
- unit is one of: carton, darjan, dabba, kg, litre, piece.
- confidence 0..1: 0.9+ only when product AND quantity are clearly stated.
- notes: delivery timing or special requests in Roman Urdu, else "".
- roman: the whole transcript rewritten in readable Roman Urdu.
Reply with JSON only, no prose.`;

function catalogText(products, aliases) {
  const byProduct = {};
  for (const a of aliases) (byProduct[a.productId] ||= []).push(a.text);
  return products.map(p => `${p.id} | ${p.name} | unit=${p.unit} | carton=${p.cartonSize}${p.sizeKg ? ` | size=${p.sizeKg}kg/L` : ''} | also called: ${[...(p.keywords || []), ...(byProduct[p.id] || [])].join(', ')}`).join('\n');
}

export async function extractWithBedrock(transcript, products, aliases) {
  const c = await getClient();
  const user = `CATALOG (id | name | unit | carton size | nicknames):
${catalogText(products, aliases)}

TRANSCRIPT:
${transcript}

ROMANISED HINT (machine transliteration, may be rough):
${transliterate(transcript)}

Return JSON exactly like:
{"roman":"...","lines":[{"heard":"do peti tapal danedar","product_id":"P001","qty":2,"unit":"carton","confidence":0.9,"alternatives":["P002"]}],"notes":""}`;

  const res = await c.send(new ConverseCommand({
    modelId: config.bedrockModelId,
    system: [{ text: SYSTEM }],
    messages: [{ role: 'user', content: [{ text: user }] }],
    inferenceConfig: { maxTokens: 1500, temperature: 0 }
  }));
  const text = (res.output?.message?.content || []).map(b => b.text || '').join('');
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  return json;
}
