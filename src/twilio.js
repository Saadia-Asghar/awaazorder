// Twilio WhatsApp sandbox: download inbound media, send outbound messages, validate signatures. No SDK needed.
import crypto from 'node:crypto';
import { config, twilioEnabled } from './config.js';

const auth = () => 'Basic ' + Buffer.from(`${config.twilioSid}:${config.twilioToken}`).toString('base64');

export async function downloadMedia(url) {
  // Twilio media URLs need HTTP basic auth and redirect to a CDN
  const res = await fetch(url, { headers: twilioEnabled() ? { Authorization: auth() } : {}, redirect: 'follow' });
  if (!res.ok) throw new Error(`Media download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function sendWhatsApp(toPhone, body) {
  if (!twilioEnabled()) return { simulated: true, reason: 'Twilio not configured' };
  const to = toPhone.startsWith('whatsapp:') ? toPhone : `whatsapp:${toPhone}`;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilioSid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: auth(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ From: config.twilioFrom, To: to, Body: body })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Twilio send failed: ${data.message || res.status}`);
  return { sid: data.sid, status: data.status };
}

export function validSignature(req) {
  if (!config.validateTwilio) return true;
  const sig = req.get('X-Twilio-Signature') || '';
  const url = (config.publicUrl || `${req.protocol}://${req.get('host')}`) + req.originalUrl;
  const params = req.body || {};
  const data = url + Object.keys(params).sort().map(k => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', config.twilioToken).update(Buffer.from(data, 'utf-8')).digest('base64');
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

export function twiml(message) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${message ? `<Message>${esc(message)}</Message>` : ''}</Response>`;
}
