export const CUSTOM_REQUEST_LIMITS = Object.freeze({
  carDetailsMin: 3,
  carDetailsMax: 160,
  vinMax: 40,
  partDescriptionMin: 5,
  partDescriptionMax: 1000,
  requesterNameMax: 120,
  whatsappPhoneMin: 7,
  whatsappPhoneMax: 20,
  sourceMax: 40
});

// Synchronized verbatim with supabase/migrations/001_initial_schema.sql
export const CUSTOM_REQUEST_PHONE_PATTERN = /^\+?[0-9]{7,20}$/;

function convertLocalizedDigits(value) {
  return String(value || '')
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0));
}

export function normalizeWhatsappPhone(raw) {
  const converted = convertLocalizedDigits(raw).trim();
  if (!converted) return '';

  const hasPlus = converted.startsWith('+');
  let digits = converted.replace(/\D/g, '');
  if (!digits) return '';

  if (digits.startsWith('0020') && digits.length >= 13) {
    digits = digits.slice(2);
  } else if (digits.startsWith('200') && /^2001[0125]\d{8}$/.test(digits)) {
    digits = `20${digits.slice(3)}`;
  }

  let normalized;
  if (/^01[0125]\d{8}$/.test(digits)) {
    normalized = `+20${digits.slice(1)}`;
  } else if (/^1[0125]\d{8}$/.test(digits) && !hasPlus) {
    normalized = `+20${digits}`;
  } else if (/^201[0125]\d{8}$/.test(digits)) {
    normalized = `+${digits}`;
  } else if (digits.startsWith('00') && digits.length >= 9) {
    normalized = `+${digits.slice(2)}`;
  } else {
    normalized = hasPlus ? `+${digits}` : digits;
  }

  if (
    normalized.length < CUSTOM_REQUEST_LIMITS.whatsappPhoneMin ||
    normalized.length > CUSTOM_REQUEST_LIMITS.whatsappPhoneMax ||
    !CUSTOM_REQUEST_PHONE_PATTERN.test(normalized)
  ) {
    return '';
  }

  return normalized;
}

export function validateCustomRequestInput(input = {}) {
  const carDetails = String(input.carDetails ?? '').trim();
  const vin = String(input.vin ?? '').trim();
  const partDescription = String(input.partDescription ?? '').trim();
  const requesterName = String(input.requesterName ?? '').trim();
  const whatsappPhone = normalizeWhatsappPhone(input.whatsappPhone ?? '');

  const fieldErrors = {};
  const errors = [];

  if (carDetails.length < CUSTOM_REQUEST_LIMITS.carDetailsMin) {
    fieldErrors.carDetails = 'يرجى كتابة اسم السيارة والموديل وسنة الصنع (3 أحرف على الأقل).';
    errors.push(fieldErrors.carDetails);
  } else if (carDetails.length > CUSTOM_REQUEST_LIMITS.carDetailsMax) {
    fieldErrors.carDetails = `تفاصيل السيارة يجب ألا تتجاوز ${CUSTOM_REQUEST_LIMITS.carDetailsMax} حرفاً.`;
    errors.push(fieldErrors.carDetails);
  }

  if (vin.length > CUSTOM_REQUEST_LIMITS.vinMax) {
    fieldErrors.vin = `رقم الشاسيه (VIN) يجب ألا يتجاوز ${CUSTOM_REQUEST_LIMITS.vinMax} حرفاً.`;
    errors.push(fieldErrors.vin);
  }

  if (partDescription.length < CUSTOM_REQUEST_LIMITS.partDescriptionMin) {
    fieldErrors.partDescription = 'يرجى كتابة وصف واضح للقطعة المطلوبة (5 أحرف على الأقل).';
    errors.push(fieldErrors.partDescription);
  } else if (partDescription.length > CUSTOM_REQUEST_LIMITS.partDescriptionMax) {
    fieldErrors.partDescription = `وصف القطعة يجب ألا يتجاوز ${CUSTOM_REQUEST_LIMITS.partDescriptionMax} حرفاً.`;
    errors.push(fieldErrors.partDescription);
  }

  if (requesterName.length > CUSTOM_REQUEST_LIMITS.requesterNameMax) {
    fieldErrors.requesterName = `الاسم يجب ألا يتجاوز ${CUSTOM_REQUEST_LIMITS.requesterNameMax} حرفاً.`;
    errors.push(fieldErrors.requesterName);
  }

  if (!whatsappPhone) {
    fieldErrors.whatsappPhone = 'يرجى إدخال رقم واتساب صحيح (مثال: 01012345678).';
    errors.push(fieldErrors.whatsappPhone);
  }

  return {
    valid: errors.length === 0,
    errors,
    fieldErrors,
    normalized: {
      carDetails,
      vin,
      partDescription,
      requesterName,
      whatsappPhone
    }
  };
}

export function buildCustomRequestPayload(input = {}, user = null) {
  const result = validateCustomRequestInput(input);
  if (!result.valid) {
    const err = new Error(result.errors[0]);
    err.code = 'validation/custom-request-invalid';
    err.fieldErrors = result.fieldErrors;
    throw err;
  }

  const { carDetails, vin, partDescription, requesterName, whatsappPhone } = result.normalized;
  const payload = {
    carDetails,
    partDescription,
    whatsappPhone,
    status: 'pending',
    source: 'home_page'
  };

  if (vin) {
    payload.vin = vin;
  }

  const effectiveName = requesterName || (user && !user.isAnonymous ? String(user.displayName || '').trim().slice(0, CUSTOM_REQUEST_LIMITS.requesterNameMax) : '');
  if (effectiveName) {
    payload.requesterName = effectiveName;
  }

  if (user && !user.isAnonymous && typeof user.uid === 'string' && user.uid.trim().length > 0 && user.uid.trim().length <= 128) {
    payload.userId = user.uid.trim();
  }

  return payload;
}
