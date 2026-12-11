// Invokes the Lambda handler locally with Function URL (payload v2) events and mocked AWS. Run: npm run test:lambda
process.env.AWS_LAMBDA_FUNCTION_NAME = 'awaaz-local-test';
process.env.STORE = 'dynamo'; process.env.DYNAMO_TABLE = 't'; process.env.S3_BUCKET = 'b';
process.env.USE_BEDROCK = 'false'; process.env.USE_TRANSCRIBE = 'false';
process.env.AWS_REGION = 'ap-southeast-2'; process.env.AWS_ACCESS_KEY_ID = 'x'; process.env.AWS_SECRET_ACCESS_KEY = 'x';

const { mockClient } = await import('aws-sdk-client-mock');
const { DynamoDBDocumentClient, PutCommand, GetCommand, QueryCommand, DeleteCommand, BatchWriteCommand } = await import('@aws-sdk/lib-dynamodb');
const { S3Client, PutObjectCommand, GetObjectCommand } = await import('@aws-sdk/client-s3');
const table = new Map(), objects = new Map();
const ddb = mockClient(DynamoDBDocumentClient);
ddb.on(PutCommand).callsFake(i => { table.set(`${i.Item.pk}|${i.Item.sk}`, structuredClone(i.Item)); return {}; });
ddb.on(GetCommand).callsFake(i => ({ Item: structuredClone(table.get(`${i.Key.pk}|${i.Key.sk}`)) }));
ddb.on(DeleteCommand).callsFake(i => { table.delete(`${i.Key.pk}|${i.Key.sk}`); return {}; });
ddb.on(BatchWriteCommand).callsFake(i => { for (const r of Object.values(i.RequestItems)[0]) { if (r.PutRequest) { const it = r.PutRequest.Item; table.set(`${it.pk}|${it.sk}`, structuredClone(it)); } else { const k = r.DeleteRequest.Key; table.delete(`${k.pk}|${k.sk}`); } } return {}; });
ddb.on(QueryCommand).callsFake(i => ({ Items: [...table.values()].filter(x => x.pk === i.ExpressionAttributeValues[':pk']).map(x => structuredClone(x)) }));
const s3 = mockClient(S3Client);
s3.on(PutObjectCommand).callsFake(i => { objects.set(i.Key, Buffer.from(i.Body)); return {}; });
s3.on(GetObjectCommand).callsFake(i => ({ Body: { transformToByteArray: async () => new Uint8Array(objects.get(i.Key)) } }));

const { store } = await import('../src/store.js');
await store.reset();
const { handler } = await import('../lambda.js');

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) fails++; };
const ev = (method, path, { headers = {}, body, base64 = false, query = '' } = {}) => ({
  version: '2.0', rawPath: path, rawQueryString: query, headers: { host: 'abc.lambda-url.ap-southeast-2.on.aws', ...headers },
  requestContext: { http: { method, path, sourceIp: '1.2.3.4' }, domainName: 'abc.lambda-url.ap-southeast-2.on.aws' },
  body, isBase64Encoded: base64
});
const call = async e => { const r = await handler(e, {}); return { ...r, json: () => JSON.parse(r.isBase64Encoded ? Buffer.from(r.body, 'base64').toString() : r.body) }; };

let r = await call(ev('GET', '/'));
check(r.statusCode === 200 && String(r.headers['content-type']).includes('text/html'), 'GET / serves the dashboard');
r = await call(ev('GET', '/api/config'));
check(r.statusCode === 200 && r.json().authRequired === true && r.json().runtime === 'lambda', '/api/config open, reports Lambda + sign-in');
r = await call(ev('GET', '/api/orders'));
check(r.statusCode === 401, 'API without sign-in -> 401');
r = await call(ev('POST', '/api/auth/demo', { headers: { 'content-type': 'application/json' }, body: '{}' }));
const tok = r.json().token;
check(r.statusCode === 200 && tok, 'demo sign-in returns a token');
r = await call(ev('POST', '/api/auth/signup', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Lambda Test', business: 'Lambda Traders', login: 'lt@example.com', password: 'abcdef1' }) }));
check(r.statusCode === 200 && r.json().user.business === 'Lambda Traders', 'sign-up creates a separate shop (seeded with BatchWrite)');

const pin = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
r = await call(ev('POST', '/api/orders/text', { headers: pin, body: JSON.stringify({ phone: '+923000000101', text: 'do peti tapal danedar aur teen darjan lifebuoy' }) }));
const o = r.json();
check(r.statusCode === 200 && ['parsed', 'needs_review'].includes(o.state) && o.lines.length === 2, `Text order processed before response (state ${o.state}, ${o.lines.length} lines)`);

// multipart audio upload with browser transcript, base64 like Function URLs send it
const boundary = '----awaaz';
const audio = Buffer.from('OggS fake audio');
const parts = Buffer.concat([
  Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="phone"\r\n\r\n+923000000102\r\n`),
  Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="text"\r\n\r\nایک پیٹی لکس اور دو درجن کولگیٹ\r\n`),
  Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="voice.webm"\r\nContent-Type: audio/webm\r\n\r\n`), audio,
  Buffer.from(`\r\n--${boundary}--\r\n`)
]);
r = await call(ev('POST', '/api/orders/audio', { headers: { authorization: 'Bearer ' + tok, 'content-type': `multipart/form-data; boundary=${boundary}` }, body: parts.toString('base64'), base64: true }));
const a = r.json();
check(r.statusCode === 200 && objects.has(`audio/${a.id}.webm`), 'Audio upload stored in S3');
check(a.processing?.stt === 'browser' && a.lines.length === 2, `Browser transcript (Urdu script) parsed into ${a.lines.length} lines`);
r = await call(ev('GET', `/api/orders/${a.id}/audio`, { query: 't=' + encodeURIComponent(tok) }));
check(r.statusCode === 200 && r.isBase64Encoded && Buffer.from(r.body, 'base64').equals(audio), 'Audio streamed back as binary');

r = await call(ev('POST', '/webhooks/whatsapp', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'From=whatsapp%3A%2B923000000103&Body=teen+peti+olpers&NumMedia=0' }));
check(r.statusCode === 200 && String(r.body).includes('order mil gaya'), 'WhatsApp webhook works without PIN');

console.log(`\n${fails ? fails + ' FAILED' : 'Lambda handler checks passed'}`);
process.exit(fails ? 1 : 0);
