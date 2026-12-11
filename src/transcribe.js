// Audio storage (S3 or local disk) and Amazon Transcribe batch jobs.
import fs from 'node:fs';
import path from 'node:path';
import { config, s3Enabled } from './config.js';
import { DATA_DIR } from './store.js';

const AUDIO_DIR = path.join(DATA_DIR, 'audio');
try { fs.mkdirSync(AUDIO_DIR, { recursive: true }); } catch { /* read-only filesystem (Lambda): audio goes to S3 */ }

let s3, s3mod, tr, trmod;
async function S3() { if (!s3) { s3mod = await import('@aws-sdk/client-s3'); s3 = new s3mod.S3Client({ region: config.region }); } return s3; }
async function TR() { if (!tr) { trmod = await import('@aws-sdk/client-transcribe'); tr = new trmod.TranscribeClient({ region: config.region }); } return tr; }

const EXT = {
  'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'm4a', 'video/mp4': 'mp4', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/wave': 'wav', 'audio/amr': 'amr', 'audio/flac': 'flac'
};
export function extFor(mime, filename = '') {
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  if (EXT[m]) return EXT[m];
  const e = path.extname(filename).slice(1).toLowerCase();
  return e || 'ogg';
}
const FORMAT = { ogg: 'ogg', webm: 'webm', mp3: 'mp3', m4a: 'm4a', mp4: 'mp4', wav: 'wav', amr: 'amr', flac: 'flac' };

export async function saveAudio(orderId, buffer, mime, filename) {
  const ext = extFor(mime, filename);
  const key = `audio/${orderId}.${ext}`;
  if (s3Enabled()) {
    const c = await S3();
    await c.send(new s3mod.PutObjectCommand({ Bucket: config.s3Bucket, Key: key, Body: buffer, ContentType: mime || 'audio/ogg' }));
  } else {
    fs.writeFileSync(path.join(DATA_DIR, key), buffer);
  }
  return { key, ext, mime: mime || 'audio/ogg' };
}

export async function readAudio(key) {
  if (s3Enabled()) {
    const c = await S3();
    const res = await c.send(new s3mod.GetObjectCommand({ Bucket: config.s3Bucket, Key: key }));
    return Buffer.from(await res.Body.transformToByteArray());
  }
  return fs.readFileSync(path.join(DATA_DIR, key));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function transcribeAudio(orderId, key, ext) {
  if (!config.useTranscribe || !s3Enabled()) throw new Error('Transcribe is off (set USE_TRANSCRIBE=true and S3_BUCKET)');
  const c = await TR();
  const jobName = `awaaz-${orderId}-${Date.now()}`.replace(/[^0-9a-zA-Z._-]/g, '-');
  const params = {
    TranscriptionJobName: jobName,
    LanguageCode: config.transcribeLanguage,
    MediaFormat: FORMAT[ext] || 'ogg',
    Media: { MediaFileUri: `s3://${config.s3Bucket}/${key}` },
    OutputBucketName: config.s3Bucket,
    OutputKey: `transcripts/${jobName}.json`
  };
  if (config.transcribeVocabulary) params.Settings = { VocabularyName: config.transcribeVocabulary };
  await c.send(new trmod.StartTranscriptionJobCommand(params));

  const started = Date.now();
  while (Date.now() - started < 180000) {
    await sleep(2500);
    const { TranscriptionJob: job } = await c.send(new trmod.GetTranscriptionJobCommand({ TranscriptionJobName: jobName }));
    if (job.TranscriptionJobStatus === 'COMPLETED') {
      const s3c = await S3();
      const obj = await s3c.send(new s3mod.GetObjectCommand({ Bucket: config.s3Bucket, Key: `transcripts/${jobName}.json` }));
      const data = JSON.parse(await obj.Body.transformToString());
      return { text: data.results?.transcripts?.[0]?.transcript || '', jobName, seconds: Math.round((Date.now() - started) / 1000) };
    }
    if (job.TranscriptionJobStatus === 'FAILED') throw new Error('Transcribe failed: ' + job.FailureReason);
  }
  throw new Error('Transcribe timed out after 3 minutes');
}
