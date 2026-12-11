// End-to-end test of the AWS path with mocked AWS clients (no account needed):
// voice note -> S3 -> Transcribe (hi-IN) -> Bedrock JSON -> DynamoDB -> approve.  Run: npm run test:aws
process.env.STORE = 'dynamo';
process.env.S3_BUCKET = 'awaaz-test-bucket';
process.env.USE_TRANSCRIBE = 'true';
process.env.USE_BEDROCK = 'true';
process.env.TRANSCRIBE_VOCABULARY = 'awaaz-vocab';
process.env.AWS_REGION = 'us-east-1';
process.env.TWILIO_ACCOUNT_SID = '';
process.env.AWS_ACCESS_KEY_ID = 'test'; process.env.AWS_SECRET_ACCESS_KEY = 'test';

const { mockClient } = await import('aws-sdk-client-mock');
const { S3Client, PutObjectCommand, GetObjectCommand } = await import('@aws-sdk/client-s3');
const { TranscribeClient, StartTranscriptionJobCommand, GetTranscriptionJobCommand } = await import('@aws-sdk/client-transcribe');
const { BedrockRuntimeClient, ConverseCommand } = await import('@aws-sdk/client-bedrock-runtime');
const { DynamoDBDocumentClient, PutCommand, GetCommand, QueryCommand, DeleteCommand, BatchWriteCommand } = await import('@aws-sdk/lib-dynamodb');

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) fails++; };

// ---- fake DynamoDB (single table) ----
const table = new Map();
const ddb = mockClient(DynamoDBDocumentClient);
ddb.on(PutCommand).callsFake(i => { table.set(`${i.Item.pk}|${i.Item.sk}`, structuredClone(i.Item)); return {}; });
ddb.on(GetCommand).callsFake(i => ({ Item: structuredClone(table.get(`${i.Key.pk}|${i.Key.sk}`)) }));
ddb.on(DeleteCommand).callsFake(i => { table.delete(`${i.Key.pk}|${i.Key.sk}`); return {}; });
ddb.on(BatchWriteCommand).callsFake(i => { for (const r of Object.values(i.RequestItems)[0]) { if (r.PutRequest) { const it = r.PutRequest.Item; table.set(`${it.pk}|${it.sk}`, structuredClone(it)); } else { const k = r.DeleteRequest.Key; table.delete(`${k.pk}|${k.sk}`); } } return {}; });
ddb.on(QueryCommand).callsFake(i => ({ Items: [...table.values()].filter(x => x.pk === i.ExpressionAttributeValues[':pk']).map(x => structuredClone(x)) }));

// ---- fake S3 ----
const objects = new Map();
const body = buf => ({ transformToByteArray: async () => new Uint8Array(buf), transformToString: async () => buf.toString('utf8') });
const s3 = mockClient(S3Client);
s3.on(PutObjectCommand).callsFake(i => { objects.set(i.Key, Buffer.from(i.Body)); return {}; });
s3.on(GetObjectCommand).callsFake(i => ({ Body: body(objects.get(i.Key)) }));

// ---- fake Transcribe: writes a Devanagari transcript like hi-IN would ----
const HINDI = 'हाजी साहब दो पेटी टपाल दानेदार और तीन दर्जन लाइफबॉय और एक कार्टन सर्फ एक्सेल';
const tr = mockClient(TranscribeClient);
tr.on(StartTranscriptionJobCommand).callsFake(i => {
  objects.set(i.OutputKey, Buffer.from(JSON.stringify({ results: { transcripts: [{ transcript: HINDI }] } })));
  return { TranscriptionJob: { TranscriptionJobName: i.TranscriptionJobName, TranscriptionJobStatus: 'IN_PROGRESS' } };
});
tr.on(GetTranscriptionJobCommand).resolves({ TranscriptionJob: { TranscriptionJobStatus: 'COMPLETED' } });

// ---- fake Bedrock: answers like Claude would, including one invented id that must be rejected ----
const br = mockClient(BedrockRuntimeClient);
br.on(ConverseCommand).resolves({ output: { message: { content: [{ text: 'Here you go:\n' + JSON.stringify({
  roman: 'haji sahib do peti tapal danedar aur teen darjan lifebuoy aur ek carton surf excel',
  lines: [
    { heard: 'do peti tapal danedar', product_id: 'P001', qty: 2, unit: 'carton', confidence: 0.9, alternatives: ['P002'] },
    { heard: 'teen darjan lifebuoy', product_id: 'P008', qty: 3, unit: 'darjan', confidence: 0.95, alternatives: [] },
    { heard: 'ek carton surf excel', product_id: 'P004', qty: 1, unit: 'carton', confidence: 0.7, alternatives: ['P005'] },
    { heard: 'kuch aur', product_id: 'P999', qty: 1, unit: 'piece', confidence: 0.8, alternatives: [] }
  ],
  notes: 'kal subah'
}) }] } } });

// ---- run the real app code against the fakes ----
const { store } = await import('../src/store.js');
const orders = await import('../src/orders.js');
await store.reset();
check(table.size > 50, `DynamoDB seeded through the store (${table.size} items)`);

const audio = Buffer.from('OggS fake voice note bytes');
const created = await orders.createOrder({ phone: 'whatsapp:+923000000101', source: 'whatsapp', audio: { buffer: audio, mime: 'audio/ogg; codecs=opus', filename: 'voice.ogg' } });
check(objects.has(`audio/${created.id}.ogg`), 'Voice note stored in S3 as .ogg');

let o;
for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 250)); o = await store.get('orders', created.id); if (!['received', 'transcribing'].includes(o.state)) break; }

const start = tr.commandCalls(StartTranscriptionJobCommand)[0]?.args[0].input;
check(start?.LanguageCode === 'hi-IN', 'Transcribe called with hi-IN');
check(start?.MediaFormat === 'ogg', 'Transcribe MediaFormat = ogg');
check(start?.Media?.MediaFileUri === `s3://awaaz-test-bucket/audio/${created.id}.ogg`, 'Transcribe reads the S3 object');
check(start?.Settings?.VocabularyName === 'awaaz-vocab', 'Custom vocabulary passed');
const conv = br.commandCalls(ConverseCommand)[0]?.args[0].input;
check(conv && conv.messages[0].content[0].text.includes('P001 | Tapal Danedar 950g'), 'Bedrock prompt contains the catalog');
check(conv && conv.messages[0].content[0].text.includes(HINDI), 'Bedrock prompt contains the transcript');
check(o.processing?.extractor === 'bedrock', `Order extracted by Bedrock (state ${o.state})`);
check(o.lines.length === 4, `4 lines returned (${o.lines.length})`);
check(o.lines.find(l => l.heard === 'kuch aur')?.productId === null, 'Invented product id P999 rejected -> red line');
check(o.lines.find(l => l.productId === 'P001')?.qtyBase === 24, '2 peti Tapal = 24 packs');
check(o.notes === 'kal subah', 'Delivery note kept');

const lines = o.lines.filter(l => l.productId);
const res = await orders.approve(o.id, lines, 'owner');
check(res.order.state === 'confirmed', `Approved and confirmed (simulated send) -> ${res.order.state}`);
const p1 = await store.get('products', 'P001');
check(p1.stock === 120 - 24, `Stock reserved in DynamoDB (Tapal 950g stock ${p1.stock})`);
const auditRows = (await store.all('audit')).filter(a => a.orderId === o.id).map(a => a.state);
check(auditRows.includes('approved') && auditRows.includes('transcribing'), `Audit trail: ${auditRows.join(' > ')}`);

console.log(`\n${fails ? fails + ' FAILED' : 'All AWS-path checks passed'}`);
process.exit(fails ? 1 : 0);
