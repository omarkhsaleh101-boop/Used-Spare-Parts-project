import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { setTimeout as sleep } from 'node:timers/promises';
import { PRODUCT_CATEGORIES, getPartPositionType, normalizePositionValue, POSITION_TYPES } from '../../../shared/lib/product-categories.js';
import { validateBatchPhotoImages, BATCH_PHOTO_MODEL, BATCH_PHOTO_FALLBACK_MODEL } from './gemini-batch-photos-server.js';

const CONFIDENCES = ['high', 'medium', 'low'];
const cleanConfidence = value => (CONFIDENCES.includes(value) ? value : 'low');

// Validate/normalise one AI suggestion against the real taxonomy. Anything
// unmapped is dropped, never passed through to the client as a category.
export function normalizePhotoPrefillResult(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('تعذر قراءة نتيجة تحليل الصورة. حاول مجدداً.');
  }
  const category = String(raw.category || '').trim();
  const subcategory = String(raw.subcategory || '').trim();
  const validCategory = Object.hasOwn(PRODUCT_CATEGORIES, category);
  const validPart = validCategory && PRODUCT_CATEGORIES[category].includes(subcategory);
  const positionType = validPart ? getPartPositionType(subcategory, category) : POSITION_TYPES.NONE;
  const position = positionType === POSITION_TYPES.NONE
    ? ''
    : (normalizePositionValue(raw.position, positionType) || '');
  const rawConfidences = (raw.confidences && typeof raw.confidences === 'object') ? raw.confidences : {};
  const confidences = {};
  for (const field of ['partName', 'category', 'subcategory', 'position', 'conditionGrade', 'partType', 'manufacturerCountry', 'make', 'model']) {
    confidences[field] = cleanConfidence(rawConfidences[field] || raw.confidence);
  }
  return {
    partName: String(raw.partName || '').trim().slice(0, 200),
    category: validCategory && validPart ? category : '',
    subcategory: validPart ? subcategory : '',
    position,
    conditionGrade: ['perfect', 'good', 'fair'].includes(raw.conditionGrade) ? raw.conditionGrade : '',
    partType: ['used', 'new'].includes(raw.partType) ? raw.partType : '',
    manufacturerCountry: String(raw.manufacturerCountry || '').trim().slice(0, 80),
    // Vehicle identity only when the model is confident; client re-checks.
    make: confidences.make === 'high' ? String(raw.make || '').trim().slice(0, 80) : '',
    model: confidences.model === 'high' ? String(raw.model || '').trim().slice(0, 80) : '',
    confidence: cleanConfidence(raw.confidence),
    confidences
  };
}

export async function analyzePartPhoto({ image, env = process.env, abortSignal, aiClient } = {}) {
  const [cleanImage] = validateBatchPhotoImages([image]);
  const apiKey = String(env.GEMINI_API_KEY || '').trim();
  if (!aiClient && !apiKey) {
    const err = new Error('خدمة تحليل الصور غير مفعّلة: مفتاح Gemini غير مضبوط.');
    err.status = 503;
    err.code = 'GEMINI_NOT_CONFIGURED';
    throw err;
  }
  const ai = aiClient || new GoogleGenAI({ apiKey });
  const prompt = [
    'Identify the single car part in this photo for a marketplace form prefill. Return ONLY a JSON object.',
    'Fields: partName (Egyptian Arabic), category and subcategory exactly from the supplied catalog, position as front_left/front_right/rear_left/rear_right/front/rear/left/right or empty, partType as used/new or empty, conditionGrade as perfect/good/fair or empty, manufacturerCountry only if clearly marked on a new part or empty, make and model ONLY if clearly identifiable from the part itself, confidence as high/medium/low, and confidences as an object with high/medium/low per field (partName, category, subcategory, position, conditionGrade, partType, manufacturerCountry, make, model).',
    'Never invent a part number, price, vehicle, side, or condition from an unclear image. Use empty values and low confidence when uncertain. The user reviews and edits every suggestion.',
    `Catalog: ${JSON.stringify(PRODUCT_CATEGORIES)}`
  ].join('\n');
  const request = {
    model: BATCH_PHOTO_MODEL,
    contents: { parts: [{ text: prompt }, { inlineData: cleanImage }] },
    config: { responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, abortSignal }
  };
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await ai.models.generateContent(request);
      break;
    } catch (err) {
      if (Number(err?.status || err?.statusCode) !== 503 || attempt === 2 || abortSignal?.aborted) throw err;
      request.model = BATCH_PHOTO_FALLBACK_MODEL;
      await sleep(attempt === 0 ? 450 : 1200, undefined, { signal: abortSignal });
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(String(response?.text || '').trim());
  } catch {
    throw new Error('تعذر قراءة نتيجة تحليل الصورة. حاول مجدداً.');
  }
  return normalizePhotoPrefillResult(parsed);
}
