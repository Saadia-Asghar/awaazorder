import 'dotenv/config';

const bool = (v, def = false) => (v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

export const config = {
  port: Number(process.env.PORT || 3000),
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),

  // AWS
  region: process.env.AWS_REGION || 'us-east-1',
  store: (process.env.STORE || 'local').toLowerCase(), // 'local' | 'dynamo'
  dynamoTable: process.env.DYNAMO_TABLE || 'awaaz-order',
  s3Bucket: process.env.S3_BUCKET || '',
  useTranscribe: bool(process.env.USE_TRANSCRIBE, false),
  transcribeLanguage: process.env.TRANSCRIBE_LANGUAGE || 'hi-IN',
  transcribeVocabulary: process.env.TRANSCRIBE_VOCABULARY || '',
  useBedrock: bool(process.env.USE_BEDROCK, false),
  bedrockModelId: process.env.BEDROCK_MODEL_ID || 'us.anthropic.claude-haiku-4-5-20251001-v1:0',

  // Twilio WhatsApp sandbox
  twilioSid: process.env.TWILIO_ACCOUNT_SID || '',
  twilioToken: process.env.TWILIO_AUTH_TOKEN || '',
  twilioFrom: process.env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886',
  validateTwilio: bool(process.env.VALIDATE_TWILIO_SIGNATURE, false),

  allowReset: bool(process.env.ALLOW_RESET, true),
  ownerPin: String(process.env.OWNER_PIN || '').trim(),
  isLambda: Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME),
  // In Lambda the work must finish before the response is sent
  syncProcessing: bool(process.env.SYNC_PROCESSING, Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME))
};

export const twilioEnabled = () => Boolean(config.twilioSid && config.twilioToken);
export const s3Enabled = () => Boolean(config.s3Bucket);
