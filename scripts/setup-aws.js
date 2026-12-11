// One-time AWS setup: S3 bucket, DynamoDB table + synthetic seed data, Transcribe custom vocabulary, Bedrock check.
// Usage: npm run setup-aws        (reads .env; needs AWS credentials in your environment)
import { config } from '../src/config.js';
import { seedRecords } from '../src/store.js';

const log = (ok, msg) => console.log(`${ok ? '✓' : '✗'} ${msg}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function s3() {
  if (process.env.SKIP_BUCKET === 'true') return log(true, `S3 bucket ${config.s3Bucket} (managed by CloudFormation)`);
  if (!config.s3Bucket) return log(false, 'S3_BUCKET not set — skipping S3');
  const { S3Client, HeadBucketCommand, CreateBucketCommand, PutPublicAccessBlockCommand } = await import('@aws-sdk/client-s3');
  const c = new S3Client({ region: config.region });
  try { await c.send(new HeadBucketCommand({ Bucket: config.s3Bucket })); return log(true, `S3 bucket ${config.s3Bucket} exists`); } catch {}
  await c.send(new CreateBucketCommand({ Bucket: config.s3Bucket, ...(config.region !== 'us-east-1' ? { CreateBucketConfiguration: { LocationConstraint: config.region } } : {}) }));
  await c.send(new PutPublicAccessBlockCommand({ Bucket: config.s3Bucket, PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } }));
  log(true, `Created private S3 bucket ${config.s3Bucket}`);
}

async function dynamo() {
  const { DynamoDBClient, DescribeTableCommand, CreateTableCommand } = await import('@aws-sdk/client-dynamodb');
  const lib = await import('@aws-sdk/lib-dynamodb');
  const c = new DynamoDBClient({ region: config.region });
  let exists = true;
  try { await c.send(new DescribeTableCommand({ TableName: config.dynamoTable })); } catch { exists = false; }
  if (!exists) {
    await c.send(new CreateTableCommand({
      TableName: config.dynamoTable, BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }]
    }));
    log(true, `Creating DynamoDB table ${config.dynamoTable}…`);
    for (let i = 0; i < 30; i++) {
      const d = await c.send(new DescribeTableCommand({ TableName: config.dynamoTable }));
      if (d.Table.TableStatus === 'ACTIVE') break;
      await sleep(2000);
    }
  } else log(true, `DynamoDB table ${config.dynamoTable} exists`);
  const doc = lib.DynamoDBDocumentClient.from(c, { marshallOptions: { removeUndefinedValues: true } });
  const existing = await doc.send(new lib.QueryCommand({ TableName: config.dynamoTable, KeyConditionExpression: 'pk = :p', ExpressionAttributeValues: { ':p': 'products' }, Limit: 1 }));
  if (existing.Items?.length && process.env.RESEED !== 'true') return log(true, 'Data already seeded (set RESEED=true to overwrite)');
  const recs = seedRecords();
  const key = { products: 'id', aliases: 'text', retailers: 'phone', orders: 'id' };
  let n = 0;
  for (const col of Object.keys(key)) for (const r of recs[col]) {
    await doc.send(new lib.PutCommand({ TableName: config.dynamoTable, Item: { pk: col, sk: String(r[key[col]]), data: r } })); n++;
  }
  log(true, `Seeded ${n} synthetic records (products, nicknames, retailers, 5 weeks of order history)`);
}

async function vocabulary() {
  if (!config.transcribeVocabulary) return log(false, 'TRANSCRIBE_VOCABULARY not set — skipping custom vocabulary (optional)');
  const { TranscribeClient, CreateVocabularyCommand, GetVocabularyCommand } = await import('@aws-sdk/client-transcribe');
  const c = new TranscribeClient({ region: config.region });
  try { const v = await c.send(new GetVocabularyCommand({ VocabularyName: config.transcribeVocabulary })); return log(true, `Vocabulary ${config.transcribeVocabulary} exists (${v.VocabularyState})`); } catch {}
  // Devanagari spellings of brand and bazaar unit words, so hi-IN hears them (Hindi vocabularies must use Devanagari)
  const phrases = ['टपाल', 'दानेदार', 'सर्फ', 'एक्सेल', 'लाइफबॉय', 'डालडा', 'ओल्पर्स', 'मिल्कपैक', 'पेटी', 'कार्टन', 'दर्जन', 'डब्बा', 'बोरी', 'शान', 'लिप्टन', 'सेफगार्ड', 'कोलगेट', 'सूफी', 'हबीब', 'रूह-अफ़ज़ा'];
  try {
    await c.send(new CreateVocabularyCommand({ VocabularyName: config.transcribeVocabulary, LanguageCode: config.transcribeLanguage, Phrases: phrases }));
    log(true, `Creating Transcribe vocabulary ${config.transcribeVocabulary} (ready in a few minutes)`);
  } catch (e) { log(false, `Vocabulary not created: ${e.message} — remove TRANSCRIBE_VOCABULARY from .env to run without it`); }
}

async function bedrock() {
  if (!config.useBedrock) return log(false, 'USE_BEDROCK is off — skipping Bedrock check');
  const { BedrockRuntimeClient, ConverseCommand } = await import('@aws-sdk/client-bedrock-runtime');
  const c = new BedrockRuntimeClient({ region: config.region });
  try {
    const r = await c.send(new ConverseCommand({ modelId: config.bedrockModelId, messages: [{ role: 'user', content: [{ text: 'Reply with the word OK.' }] }], inferenceConfig: { maxTokens: 5 } }));
    log(true, `Bedrock model ${config.bedrockModelId} answered: ${r.output.message.content[0].text}`);
  } catch (e) { log(false, `Bedrock call failed: ${e.message}. Enable model access in the Bedrock console or change BEDROCK_MODEL_ID.`); }
}

console.log(`AWS region ${config.region}\n`);
for (const step of [s3, dynamo, vocabulary, bedrock]) {
  try { await step(); } catch (e) { log(false, `${step.name}: ${e.message}`); }
}
console.log('\nDone. Set STORE=dynamo, USE_TRANSCRIBE=true, USE_BEDROCK=true in .env and run npm start.');
