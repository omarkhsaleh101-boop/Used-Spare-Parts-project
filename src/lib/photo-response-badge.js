export function normalizePhotoResponseMinutes(value) {
  return Number.isInteger(value) && value >= 1 && value <= 60 ? value : null;
}

export function renderPhotoResponseBadge(value, lang = 'ar') {
  const minutes = normalizePhotoResponseMinutes(value);
  if (minutes === null) return '';
  const label = lang === 'en'
    ? `Typically replies with photos in ${minutes} min`
    : `عادةً يرد بالصور خلال ${minutes} دقيقة`;
  return `<span data-photo-response-badge class="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-700"><span class="material-symbols-outlined text-base shrink-0 text-[#1DA1F2]" aria-hidden="true">photo_camera</span><span>${label}</span></span>`;
}
