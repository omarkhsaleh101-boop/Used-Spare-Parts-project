// Server-only HMAC-SHA256 capability token signer/verifier for passwordless worker capture
// and tokenized buyer pre-dispatch proof approval.
// Never exposed to browser static routes.

import crypto from 'node:crypto';
import { isValidUuid } from './order-leads-shipping.js';

export const PROOF_TOKEN_PURPOSES = Object.freeze({
  WORKER_CAPTURE: 'worker_capture',
  SELLER_QUOTE: 'seller_quote',
  BUYER_PROOF: 'buyer_proof'
});

const ALLOWED_TOKEN_PURPOSES = new Set(Object.values(PROOF_TOKEN_PURPOSES));

export const DEFAULT_PROOF_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let fallbackEphemeralSecret = null;

export function resolveOrderTokenSecret(env = process.env) {
  const configured =
    String(env?.ORDER_TOKEN_SECRET || '').trim() ||
    String(env?.SESSION_SECRET || '').trim() ||
    String(env?.SUPABASE_SECRET_KEY || '').trim();
  if (configured) {
    return configured;
  }
  if (!fallbackEphemeralSecret) {
    fallbackEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return fallbackEphemeralSecret;
}

export function signOrderCapabilityToken({
  orderId,
  sellerId = '',
  purpose,
  ttlMs = DEFAULT_PROOF_TOKEN_TTL_MS,
  now = Date.now(),
  env = process.env
} = {}) {
  const cleanOrderId = String(orderId || '').trim();
  const cleanSellerId = String(sellerId || '').trim();
  const cleanPurpose = String(purpose || '').trim();

  if (!isValidUuid(cleanOrderId)) {
    throw new Error('Invalid orderId for capability token.');
  }
  if (!ALLOWED_TOKEN_PURPOSES.has(cleanPurpose)) {
    throw new Error('Invalid capability token purpose.');
  }

  const clampedTtl = Math.max(60_000, Math.min(30 * 24 * 60 * 60 * 1000, Number(ttlMs) || DEFAULT_PROOF_TOKEN_TTL_MS));
  const payload = {
    v: 1,
    purpose: cleanPurpose,
    orderId: cleanOrderId,
    sellerId: cleanSellerId,
    iat: Math.floor(now),
    exp: Math.floor(now + clampedTtl)
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const secret = resolveOrderTokenSecret(env);
  const sigB64 = crypto
    .createHmac('sha256', secret)
    .update(payloadB64, 'utf8')
    .digest('base64url');

  return `${payloadB64}.${sigB64}`;
}

export function verifyOrderCapabilityToken(
  token,
  { expectedPurpose, expectedPurposes, now = Date.now(), env = process.env } = {}
) {
  const raw = String(token || '').trim();
  if (!raw || raw.length > 2048 || !raw.includes('.')) {
    return { valid: false, reason: 'malformed_token' };
  }

  const dotIdx = raw.indexOf('.');
  const payloadB64 = raw.slice(0, dotIdx);
  const sigB64 = raw.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64 || sigB64.includes('.')) {
    return { valid: false, reason: 'malformed_token' };
  }

  const secret = resolveOrderTokenSecret(env);
  const expectedSigB64 = crypto
    .createHmac('sha256', secret)
    .update(payloadB64, 'utf8')
    .digest('base64url');

  const actualBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSigB64, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'invalid_payload' };
  }

  if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) {
    return { valid: false, reason: 'invalid_version' };
  }
  const allowedList = Array.isArray(expectedPurposes)
    ? expectedPurposes
    : expectedPurpose
      ? (Array.isArray(expectedPurpose) ? expectedPurpose : [expectedPurpose])
      : null;
  if (allowedList && !allowedList.includes(parsed.purpose)) {
    return { valid: false, reason: 'wrong_purpose' };
  }
  if (!isValidUuid(parsed.orderId)) {
    return { valid: false, reason: 'invalid_order_id' };
  }
  if (!Number.isFinite(Number(parsed.exp)) || Number(parsed.exp) <= now) {
    return { valid: false, reason: 'expired_token' };
  }

  return {
    valid: true,
    payload: {
      v: 1,
      purpose: parsed.purpose,
      orderId: parsed.orderId,
      sellerId: String(parsed.sellerId || ''),
      iat: Number(parsed.iat || 0),
      exp: Number(parsed.exp)
    }
  };
}
