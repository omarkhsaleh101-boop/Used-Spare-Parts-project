// Server-only HMAC-SHA256 capability token signer/verifier for passwordless worker capture
// and tokenized buyer pre-dispatch proof approval.
// Never exposed to browser static routes.

import crypto from 'node:crypto';
import { isValidUuid } from '../../../lib/order-leads-shipping.js';

export const PROOF_TOKEN_PURPOSES = Object.freeze({
  WORKER_CAPTURE: 'worker_capture',
  SELLER_QUOTE: 'seller_quote',
  BUYER_PROOF: 'buyer_proof'
});

const ALLOWED_TOKEN_PURPOSES = new Set(Object.values(PROOF_TOKEN_PURPOSES));

// Capture/quote/proof links travel over WhatsApp and can be forwarded, so they
// are deliberately short-lived: 48 hours from issue. Verification also enforces
// this maximum age, so links issued under the old 7-day TTL stop working 48h
// after they were created (sellers can generate a fresh link at any time).
export const DEFAULT_PROOF_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
export const MAX_PROOF_TOKEN_TTL_MS = DEFAULT_PROOF_TOKEN_TTL_MS;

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
  tokenVersion = 0,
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

  const clampedTtl = Math.max(60_000, Math.min(MAX_PROOF_TOKEN_TTL_MS, Number(ttlMs) || DEFAULT_PROOF_TOKEN_TTL_MS));
  const cleanTokenVersion = Number.isSafeInteger(Number(tokenVersion)) && Number(tokenVersion) >= 0 ? Number(tokenVersion) : 0;
  const payload = {
    v: 1,
    purpose: cleanPurpose,
    orderId: cleanOrderId,
    sellerId: cleanSellerId,
    // Per-order revocation version. Bumping orders.capture_token_version (or the
    // fallback visual override) invalidates every previously issued link.
    tv: cleanTokenVersion,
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
  // Enforce the 48h maximum age even for tokens minted with a longer TTL
  // (e.g. links issued before this change). A small clock-skew allowance
  // covers iat values slightly in the future.
  const issuedAt = Number(parsed.iat);
  if (!Number.isFinite(issuedAt) || issuedAt <= 0 || issuedAt > now + 5 * 60 * 1000) {
    return { valid: false, reason: 'invalid_issued_at' };
  }
  if (now - issuedAt > MAX_PROOF_TOKEN_TTL_MS) {
    return { valid: false, reason: 'expired_token' };
  }
  const tokenVersion = Number(parsed.tv ?? 0);
  if (!Number.isSafeInteger(tokenVersion) || tokenVersion < 0) {
    return { valid: false, reason: 'invalid_token_version' };
  }

  return {
    valid: true,
    payload: {
      v: 1,
      purpose: parsed.purpose,
      orderId: parsed.orderId,
      sellerId: String(parsed.sellerId || ''),
      tokenVersion,
      iat: Number(parsed.iat || 0),
      exp: Number(parsed.exp)
    }
  };
}
