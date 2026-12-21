// Server-side ONLY Gemini Vision integration for /api/scan-handwritten-sheet
// Never import this file from browser/client modules.

import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  SCAN_MODES,
  buildHandwrittenScanResponseSchema,
  buildHandwrittenScanSystemInstruction,
  buildHandwrittenScanUserPrompt
} from '../handwritten-sheet-scanner.js';

export const HANDWRITTEN_SCAN_MODEL = 'gemini-3.5-flash-lite';
export const HANDWRITTEN_SCAN_FALLBACK_MODEL = 'gemini-4-hydrogen';
export const GEMINI_SCAN_ATTEMPT_TIMEOUT_MS = 25_000;
export const GEMINI_SCAN_RETRY_BUDGET_MS = 38_000;

const cachedClients = new Map();

function getGeminiClient(apiKey) {
  if (cachedClients.has(apiKey)) {
    return cachedClients.get(apiKey);
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
  if (cachedClients.size >= 4) {
    const oldest = cachedClients.keys().next().value;
    if (oldest !== undefined) cachedClients.delete(oldest);
  }
  cachedClients.set(apiKey, client);
  return client;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAbortOrTimeoutError(err) {
  if (!err) return false;
  if (err.isTimeout || err.name === 'AbortError' || err.code === 'ABORT_ERR') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('aborted') || msg.includes('timed out') || msg.includes('timeout');
}

function isModelOverloadOrUnavailableError(err) {
  if (!err || err.isScanParseError) return false;
  const status = Number(err?.status || err?.statusCode || err?.code || 0);
  if (status === 503 || status === 504 || status === 500 || status === 502 || status === 429) return true;
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('overloaded') ||
    msg.includes('high demand') ||
    msg.includes('temporarily unavailable') ||
    msg.includes('service unavailable') ||
    msg.includes('unavailable') ||
    msg.includes('resource_exhausted') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed')
  );
}

function isSchemaOrConfigRejection(err) {
  if (!err || err.isScanParseError || isAbortOrTimeoutError(err)) return false;
  const status = Number(err?.status || err?.statusCode || 0);
  if (status !== 400) return false;
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('api_key_invalid') || msg.includes('api key not valid')) return false;
  return (
    msg.includes('schema') ||
    msg.includes('nullable') ||
    msg.includes('thinking') ||
    msg.includes('invalid_argument') ||
    msg.includes('response_schema')
  );
}

function isRetryableGeminiError(err) {
  if (!err) return false;
  if (err.isScanParseError) {
    return err.status === 502;
  }
  if (isSchemaOrConfigRejection(err)) return true;
  return isModelOverloadOrUnavailableError(err);
}

function logSafeGeminiError({
  model,
  mode,
  attempt,
  durationMs,
  err,
  finishReason = null,
  fallbackMode = false,
  willRetry = false
}) {
  try {
    const status = Number(err?.status || err?.statusCode || 0) || null;
    const code = err?.code ? String(err.code).slice(0, 64) : null;
    const rawMsg = String(err?.message || 'Unknown Gemini error')
      .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED_KEY]')
      .slice(0, 300);
    const payload = JSON.stringify({
      level: willRetry ? 'warn' : 'error',
      event: willRetry ? 'gemini_handwritten_scan_retry' : 'gemini_handwritten_scan_error',
      model,
      mode,
      attempt,
      fallbackMode,
      durationMs,
      status,
      code,
      finishReason,
      message: rawMsg
    });
    if (willRetry) {
      console.warn(payload);
    } else {
      console.error(payload);
    }
  } catch {
    // Ignore logging errors
  }
}

export function mapGeminiError(err) {
  if (err?.isScanParseError) {
    return err;
  }

  const status = Number(err?.status || err?.statusCode || 0);
  const rawMsg = String(err?.message || '');
  const lower = rawMsg.toLowerCase();

  if (isAbortOrTimeoutError(err)) {
    const e = new Error('استغرق تحليل صورة الورقة وقتاً أطول من المتوقع. يرجى التأكد من وضوح الصورة وجودة الإنترنت وإعادة المحاولة.');
    e.status = 504;
    return e;
  }
  if (status === 403 || lower.includes('permission_denied') || lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
    const e = new Error('تعذر الاتصال بخدمة الذكاء الاصطناعي: يرجى التحقق من صلاحية مفتاح GEMINI_API_KEY في الإعدادات (Settings > Secrets).');
    e.status = 502;
    return e;
  }
  if (status === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    const e = new Error('تم تجاوز الحد المسموح لخدمة قراءة الأوراق حالياً، يرجى المحاولة بعد قليل.');
    e.status = 429;
    return e;
  }
  if (status === 404 || lower.includes('not_found')) {
    const e = new Error('نموذج الرؤية غير متاح حالياً، يرجى إعادة المحاولة لاحقاً.');
    e.status = 502;
    return e;
  }
  if (status === 400 || lower.includes('invalid_argument')) {
    const e = new Error('تعذر قراءة ملف الصورة المرسل. يرجى التقاط صورة جديدة بصيغة JPG أو PNG وإعادة المحاولة.');
    e.status = 400;
    return e;
  }
  if (status === 503 || status === 504 || lower.includes('overloaded') || lower.includes('unavailable')) {
    const e = new Error('خدمة قراءة الأوراق مزدحمة مؤقتاً، يرجى إعادة المحاولة بعد ثوانٍ قليلة.');
    e.status = 503;
    return e;
  }
  const e = new Error('تعذر تحليل صورة الورقة حالياً، يرجى التأكد من وضوح الصورة وإعادة المحاولة.');
  e.status = status >= 400 && status < 600 ? status : 502;
  return e;
}

function extractResponseText(response) {
  if (typeof response?.text === 'string' && response.text.trim()) {
    return response.text;
  }
  const parts = response?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .filter((p) => p && typeof p.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('');
    if (joined.trim()) return joined;
  }
  return '';
}

export function parseJsonResponseText(rawText, finishReason = null) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    const err = new Error(
      finishReason === 'SAFETY'
        ? 'تعذر تحليل الصورة بسبب قيود الأمان، يرجى تصوير الورقة فقط بوضوح.'
        : 'لم يتمكن الذكاء الاصطناعي من استخراج نص واضح من الصورة. يرجى تصوير الورقة بإضاءة أوضح.'
    );
    err.status = 422;
    err.isScanParseError = true;
    throw err;
  }
  // Strip accidental markdown code fences if ever emitted
  const cleaned = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) {
      return { items: parsed };
    }
    return parsed;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        // Fall through to parse error below
      }
    }
    const err = new Error('تعذر قراءة مخرجات التحليل بشكل سليم، يرجى إعادة المحاولة بصورة أوضح.');
    err.status = 502;
    err.isScanParseError = true;
    throw err;
  }
}

function buildFallbackJsonContractNote(mode) {
  if (mode === SCAN_MODES.INVENTORY) {
    return 'Return ONLY a valid JSON object with keys: { "sheet_meta": { "vehicle_info": string|null, "engine_cc": string|null, "sheet_date": string|null, "sheet_notes": string|null }, "ignored_headers": string[], "items": [{ "raw_text": string, "category_id": string|null, "part_id": string|null, "part_name_ar": string, "position": string|null, "engine_cc": string|null, "quantity": number, "unit_price": number|null, "notes": string|null, "confidence": "high"|"medium"|"low", "needs_review": boolean, "review_reason": string|null }] }.';
  }
  return 'Return ONLY a valid JSON object with keys: { "order_meta": { "receipt_number": string|null, "order_date": string|null, "customer_name": string|null, "customer_phone": string|null, "vehicle_info": string|null, "engine_cc": string|null, "payment_method": "cash"|"instapay"|"vodafone_cash"|"credit"|"other"|null, "written_total": number|null, "discount": number|null, "paid_amount": number|null, "remaining_balance": number|null, "warranty_terms": string|null, "order_notes": string|null }, "ignored_headers": string[], "bundles": [{ "bundle_id": string, "label": string, "bundle_price": number }], "items": [{ "raw_text": string, "category_id": string|null, "part_id": string|null, "part_name_ar": string, "position": string|null, "engine_cc": string|null, "quantity": number, "unit_price": number|null, "line_total": number|null, "bundle_id": string|null, "notes": string|null, "confidence": "high"|"medium"|"low", "needs_review": boolean, "review_reason": string|null }] }.';
}

function createAttemptAbortController(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(parentSignal?.reason || new Error('Request aborted'));
    }
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timer = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        if (!controller.signal.aborted) {
          const timeoutErr = new Error(`Gemini Vision request timed out after ${timeoutMs}ms`);
          timeoutErr.isTimeout = true;
          controller.abort(timeoutErr);
        }
      }, timeoutMs)
    : null;

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup() {
      if (timer) clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    }
  };
}

export async function scanHandwrittenSheetWithGemini({
  imageBase64,
  mimeType,
  mode = SCAN_MODES.SALES_ORDER,
  vehicleContext = '',
  env = process.env,
  abortSignal = null,
  attemptTimeoutMs = GEMINI_SCAN_ATTEMPT_TIMEOUT_MS,
  retryDelayMs = null,
  aiClient = null
}) {
  const apiKey = String(env?.GEMINI_API_KEY || '').trim();
  if (!aiClient && !apiKey) {
    const err = new Error('خدمة مسح الأوراق بخط اليد غير مفعّلة بعد (مفتاح GEMINI_API_KEY غير مضبوط على الخادم).');
    err.status = 503;
    throw err;
  }

  const ai = aiClient || getGeminiClient(apiKey);
  const systemInstruction = buildHandwrittenScanSystemInstruction(mode);
  const userPrompt = buildHandwrittenScanUserPrompt(mode, { vehicleContext });
  const responseSchema = buildHandwrittenScanResponseSchema(mode, Type);

  const imagePart = {
    inlineData: {
      mimeType,
      data: imageBase64
    }
  };

  const startedAt = Date.now();
  let lastError = null;
  let currentModel = HANDWRITTEN_SCAN_MODEL;
  let useSchemaFallback = false;
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const attemptStartedAt = Date.now();
    const attemptControl = createAttemptAbortController(abortSignal, attemptTimeoutMs);
    const textPart = {
      text: useSchemaFallback
        ? `${userPrompt}\n\n${buildFallbackJsonContractNote(mode)}`
        : userPrompt
    };
    const config = {
      systemInstruction,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.LOW
      },
      abortSignal: attemptControl.signal
    };
    if (!useSchemaFallback) {
      config.responseSchema = responseSchema;
    }

    let response;
    try {
      response = await ai.models.generateContent({
        model: currentModel,
        contents: { parts: [imagePart, textPart] },
        config
      });
    } catch (err) {
      attemptControl.cleanup();
      const durationMs = Date.now() - attemptStartedAt;
      const didTimeout = attemptControl.didTimeout();
      const effectiveErr = didTimeout
        ? Object.assign(new Error(`Gemini Vision request timed out after ${attemptTimeoutMs}ms`), { isTimeout: true })
        : err;
      lastError = effectiveErr;
      const totalElapsed = Date.now() - startedAt;
      const canFallbackModel = currentModel === HANDWRITTEN_SCAN_MODEL && (didTimeout || isModelOverloadOrUnavailableError(effectiveErr));
      const canCycleToPrimary = currentModel === HANDWRITTEN_SCAN_FALLBACK_MODEL && !didTimeout && isModelOverloadOrUnavailableError(effectiveErr);
      const canRetrySameModel = !didTimeout && isRetryableGeminiError(effectiveErr);
      const willRetry = (
        attempt < maxAttempts &&
        !abortSignal?.aborted &&
        totalElapsed < GEMINI_SCAN_RETRY_BUDGET_MS &&
        (canFallbackModel || canCycleToPrimary || canRetrySameModel)
      );

      logSafeGeminiError({
        model: currentModel,
        mode,
        attempt,
        durationMs,
        err: effectiveErr,
        fallbackMode: useSchemaFallback,
        willRetry
      });

      if (willRetry) {
        if (canFallbackModel) {
          currentModel = HANDWRITTEN_SCAN_FALLBACK_MODEL;
        } else if (canCycleToPrimary) {
          currentModel = HANDWRITTEN_SCAN_MODEL;
        }
        if (isSchemaOrConfigRejection(effectiveErr)) {
          useSchemaFallback = true;
        }
        const delay = retryDelayMs !== null
          ? Number(retryDelayMs)
          : (attempt === 1 ? 450 : 1200);
        if (delay > 0) await sleep(delay);
        continue;
      }
      throw mapGeminiError(effectiveErr);
    }
    attemptControl.cleanup();

    const finishReason = response?.candidates?.[0]?.finishReason || null;
    try {
      return parseJsonResponseText(extractResponseText(response), finishReason);
    } catch (parseErr) {
      lastError = parseErr;
      const totalElapsed = Date.now() - startedAt;
      const willRetry = (
        attempt < maxAttempts &&
        !abortSignal?.aborted &&
        totalElapsed < GEMINI_SCAN_RETRY_BUDGET_MS &&
        isRetryableGeminiError(parseErr)
      );
      logSafeGeminiError({
        model: currentModel,
        mode,
        attempt,
        durationMs: Date.now() - attemptStartedAt,
        err: parseErr,
        finishReason,
        fallbackMode: useSchemaFallback,
        willRetry
      });
      if (willRetry) {
        useSchemaFallback = true;
        const delay = retryDelayMs !== null ? Number(retryDelayMs) : 300;
        if (delay > 0) await sleep(delay);
        continue;
      }
      throw parseErr;
    }
  }

  throw mapGeminiError(lastError);
}
