import { supabase, ensureSellerAuth, getSellerProfile, fetchSellerWarrantySettings, uploadListingPhoto, batchImportListings, generateProductUuid } from './supabase-client.js';
import { apiUrl } from './api-client.js';
import { escapeHtml } from './html-utils.js';
import { validateImageFile } from './limits-and-guards.js';
import { parseYearField } from './csv-import.js';
import { createVehicleComboboxPair } from './src/lib/vehicle-combobox.js';
import { resolveCanonicalVehicle } from './src/lib/vehicle-catalog.js';
import { ENGINE_CC_OPTIONS, normalizeEngineCC } from './src/data/engineDisplacements.js';
import { PRODUCT_CATEGORIES, POSITION_TYPES, getPartPositionType, getPartPositionOptions, normalizePositionValue, isListingEngineCCSensitive } from './product-categories.js';
import { validatePartCondition, formatPartConditionForStorage } from './src/lib/part-condition.js';
import { DEFAULT_INSURED_DELIVERY_TERMS, formatWarrantyLabel, resolveSellerWarrantyDaysForCategory } from './src/lib/warranty-policy.js';

const MAX_ROWS = 30;
const MAX_GALLERY_SELECTION = 20;
const MAX_WEBP_BYTES = 250 * 1024;
const MAX_ANALYSIS_REQUESTS = 2;
const e = escapeHtml;

export function applyBatchVehicleDefaults(row, vehicle) {
  if (!row.dirty.has('make') && !row.dirty.has('model')) {
    row.make = vehicle.make;
    row.model = vehicle.model;
  }
  for (const field of ['year', 'engineCC']) {
    if (!row.dirty.has(field)) row[field] = vehicle[field];
  }
}

export function validateBatchRow(row) {
  const errors = [];
  if (!row.partName?.trim()) errors.push('اسم القطعة مطلوب.');
  if (!Object.hasOwn(PRODUCT_CATEGORIES, row.category || '') || !PRODUCT_CATEGORIES[row.category].includes(row.subcategory)) {
    errors.push('اختر التصنيف ونوع القطعة.');
  }
  const vehicle = resolveCanonicalVehicle(row.make, row.model);
  if (!vehicle.makeEntry || (!vehicle.modelEntry && !vehicle.legacyFamily)) errors.push('اختر ماركة وموديل صالحين.');
  if (!parseYearField(row.year).isValid) errors.push('أدخل سنة أو نطاق سنوات صالحاً.');
  const posType = getPartPositionType(row.subcategory, row.category);
  if (posType !== POSITION_TYPES.NONE && !normalizePositionValue(row.position, posType)) errors.push('اختر جهة القطعة.');
  const cc = normalizeEngineCC(row.engineCC);
  if (isListingEngineCCSensitive(row) && (!cc || cc === 'all')) errors.push('حدد سعة المحرك لهذه القطعة.');
  const condition = validatePartCondition({
    partType: row.partType,
    conditionGrade: row.conditionGrade,
    manufacturerCountry: row.manufacturerCountry
  });
  if (!['used', 'new'].includes(row.partType) || !condition.ok) errors.push('حدد نوع القطعة وحالتها.');
  const price = Number(row.price);
  if (!String(row.price ?? '').trim() || !Number.isFinite(price) || price <= 0 || price > 100000000) errors.push('أدخل سعراً صالحاً.');
  if (row.state === 'queued' || row.state === 'analyzing') errors.push('انتظر تحليل الصورة.');
  if (row.confidence !== 'high' && !row.confirmed) errors.push('راجع بيانات القطعة وأكدها.');
  return errors;
}

function canvasBlob(canvas, quality) {
  return new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
}

export async function compressBatchPhoto(file) {
  validateImageFile(file, { maxBytes: 25 * 1024 * 1024 });
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
      image.src = objectUrl;
    });
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('تعذر ضغط الصورة في هذا المتصفح.');
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.82, 0.7, 0.58, 0.46]) {
          const blob = await canvasBlob(canvas, quality);
          if (!blob || blob.type !== 'image/webp') throw new Error('المتصفح لا يدعم ضغط صور WebP.');
          if (blob.size <= MAX_WEBP_BYTES) return new File([blob], 'batch-part.webp', { type: 'image/webp' });
        }
        scale *= 0.75;
      }
      throw new Error('تعذر ضغط الصورة إلى 250 كيلوبايت.');
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة للتحليل.'));
    reader.readAsDataURL(file);
  });
}

export function mountBatchCapture({ button, onPublished } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'w-full max-w-7xl max-h-[95dvh] rounded-2xl p-0 border border-outline-variant shadow-xl';
  dialog.innerHTML = `
    <div class="p-4 sm:p-6 space-y-4">
      <div class="flex items-center justify-between gap-3"><h2 class="text-xl font-extrabold">تصوير سريع للمخزون</h2><button type="button" data-close class="min-h-[44px] min-w-[44px]" aria-label="إغلاق">✕</button></div>
      <p class="text-sm text-on-surface-variant">راجع اقتراحات الذكاء الاصطناعي وحالة كل قطعة قبل النشر. لا يمكن التأكد من عمل القطعة من الصورة وحدها.</p>
      <fieldset data-vehicle-defaults class="rounded-xl border border-outline-variant p-3 space-y-2">
        <legend class="px-1 font-bold">بيانات السيارة للدفعة</legend>
        <p class="text-xs text-on-surface-variant">تُطبق على جميع القطع، ويمكنك تعديل أي قطعة بشكل مستقل.</p>
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <select data-make aria-label="الماركة"><option value="">الماركة</option></select>
          <select data-model aria-label="الموديل"><option value="">الموديل</option></select>
          <input data-year type="text" maxlength="40" placeholder="السنة أو النطاق 2015-2022" aria-label="سنة الصنع">
          <select data-cc aria-label="سعة المحرك"><option value="">سعة المحرك (اختياري)</option>${ENGINE_CC_OPTIONS.map(option => `<option value="${e(option.code)}">${e(option.ar)}</option>`).join('')}</select>
        </div>
      </fieldset>
      <div class="flex flex-wrap gap-2">
        <button type="button" data-start-camera class="min-h-[44px] rounded-lg bg-primary px-4 py-2 font-bold text-white">تشغيل الكاميرا</button>
        <button type="button" data-device-camera class="min-h-[44px] rounded-lg border px-4 py-2 font-bold">كاميرا الهاتف</button>
        <label class="min-h-[44px] inline-flex items-center rounded-lg border px-4 py-2 font-bold cursor-pointer">اختيار صور من الهاتف<input data-gallery type="file" accept="image/*" multiple class="sr-only"></label>
        <input data-camera-file type="file" accept="image/*" capture="environment" class="sr-only">
      </div>
      <div data-camera-box class="hidden rounded-xl bg-black p-2 space-y-2">
        <video data-video autoplay playsinline muted class="w-full max-h-80 object-contain"></video>
        <div class="flex gap-2"><button type="button" data-snap class="min-h-[44px] rounded-lg bg-white px-4 py-2 font-bold">التقط صورة</button><button type="button" data-stop-camera class="min-h-[44px] rounded-lg bg-white px-4 py-2 font-bold">إيقاف الكاميرا</button></div>
      </div>
      <p data-feedback role="status" aria-live="polite" class="text-sm font-bold"></p>
      <p class="text-xs text-on-surface-variant">اسحب الجدول أفقياً لمراجعة جميع البيانات.</p>
      <div class="overflow-x-auto rounded-xl border border-outline-variant">
        <table class="w-full text-right text-sm" style="min-width: 1150px">
          <thead class="bg-surface-container-low"><tr>
            <th scope="col" class="p-3">الصورة</th><th scope="col" class="p-3">القطعة والسعر</th>
            <th scope="col" class="p-3">التصنيف</th><th scope="col" class="p-3">السيارة</th>
            <th scope="col" class="p-3">التفاصيل</th><th scope="col" class="p-3">المراجعة</th>
          </tr></thead>
          <tbody data-rows></tbody>
        </table>
      </div>
      <button type="button" data-publish class="min-h-[44px] rounded-lg bg-emerald-700 px-5 py-3 font-bold text-white">نشر الكل</button>
      <p class="text-xs text-on-surface-variant">تنشر الصفوف الصالحة فقط. تبقى الصفوف غير المكتملة للمراجعة؛ القطع تخضع لقواعد توثيق التاجر الحالية.</p>
    </div>`;
  document.body.appendChild(dialog);
  const $ = selector => dialog.querySelector(selector);
  const rowsEl = $('[data-rows]');
  const feedback = $('[data-feedback]');
  const video = $('[data-video]');
  const photoInput = $('[data-camera-file]');
  const gallery = $('[data-gallery]');
  const publish = $('[data-publish]');
  let rows = [];
  let stream = null;
  let analyzing = 0;
  let processing = false;
  let saving = false;
  let snapping = false;
  let timer = null;
  let cameraRequest = 0;
  const pair = createVehicleComboboxPair({
    makeEl: $('[data-make]'), modelEl: $('[data-model]'), allowAll: false, autoAdvance: false,
    onChange: () => updateVehicleDefaults()
  });

  function show(message, error = false) {
    feedback.textContent = message;
    feedback.className = error ? 'text-sm font-bold text-error' : 'text-sm font-bold text-on-surface';
  }
  function stopCamera() {
    cameraRequest += 1;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
    $('[data-camera-box]').classList.add('hidden');
  }
  function vehicleDefaults() {
    const values = pair.getValues();
    return { make: values.make, model: values.model, year: $('[data-year]').value.trim(), engineCC: $('[data-cc]').value };
  }
  function updateVehicleDefaults() {
    const vehicle = vehicleDefaults();
    for (const row of rows) {
      applyBatchVehicleDefaults(row, vehicle);
      row.errors = [];
    }
    paint();
  }
  $('[data-year]').addEventListener('input', updateVehicleDefaults);
  $('[data-cc]').addEventListener('change', updateVehicleDefaults);
  const option = (value, label, selected) => `<option value="${e(value)}" ${value === selected ? 'selected' : ''}>${e(label)}</option>`;
  function paint() {
    const active = document.activeElement;
    const activeRow = active?.closest?.('[data-row]')?.dataset.row;
    const activeField = active?.dataset?.field;
    const selection = activeField && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
    rowsEl.innerHTML = rows.map((row, index) => {
      const positions = getPartPositionOptions(row.subcategory, row.category);
      const categories = Object.keys(PRODUCT_CATEGORIES);
      const subcategories = PRODUCT_CATEGORIES[row.category] || [];
      const errorText = row.errors?.join(' ') || row.error || '';
      return `<tr data-row="${e(row.id)}" class="border-t border-outline-variant align-top">
        <td class="sticky right-0 bg-white p-2" style="min-width: 150px; z-index: 1">
          <img src="${e(row.preview)}" alt="صورة القطعة ${index + 1}" class="rounded-lg object-contain" style="width: 140px; height: 140px">
          <span class="text-xs font-bold">صورة ${index + 1}</span>
        </td>
        <td class="p-2" style="min-width: 170px"><div class="grid gap-2">
          <label class="text-xs">اسم القطعة<input data-field="partName" value="${e(row.partName)}" maxlength="200" class="w-full rounded-lg border p-2 text-sm"></label>
          <label class="text-xs">السعر<input data-field="price" value="${e(row.price)}" type="number" min="0.01" max="100000000" step="0.01" class="w-full rounded-lg border p-2 text-sm"></label>
        </div></td>
        <td class="p-2" style="min-width: 180px"><div class="grid gap-2">
          <label class="text-xs">التصنيف<select data-field="category" class="w-full rounded-lg border p-2 text-sm">${option('', 'اختر التصنيف', row.category)}${categories.map(c => option(c, c, row.category)).join('')}</select></label>
          <label class="text-xs">نوع القطعة<select data-field="subcategory" class="w-full rounded-lg border p-2 text-sm">${option('', 'اختر نوع القطعة', row.subcategory)}${subcategories.map(c => option(c, c, row.subcategory)).join('')}</select></label>
        </div></td>
        <td class="p-2" style="min-width: 270px"><div class="grid grid-cols-2 gap-2">
          <label class="text-xs">الماركة<input data-field="make" value="${e(row.make)}" class="w-full rounded-lg border p-2 text-sm"></label>
          <label class="text-xs">الموديل<input data-field="model" value="${e(row.model)}" class="w-full rounded-lg border p-2 text-sm"></label>
          <label class="text-xs">السنة / النطاق<input data-field="year" value="${e(row.year)}" maxlength="40" class="w-full rounded-lg border p-2 text-sm"></label>
          <label class="text-xs">سعة المحرك${isListingEngineCCSensitive(row) ? ' (مطلوبة)' : ''}<select data-field="engineCC" class="w-full rounded-lg border p-2 text-sm">${option('', 'غير محددة', row.engineCC)}${ENGINE_CC_OPTIONS.map(c => option(c.code, c.ar, row.engineCC)).join('')}</select></label>
        </div></td>
        <td class="p-2" style="min-width: 245px"><div class="grid grid-cols-2 gap-2">
          <label class="text-xs">الجهة<select data-field="position" class="w-full rounded-lg border p-2 text-sm">${option('', positions.length ? 'اختر الجهة' : 'لا تنطبق', row.position)}${positions.map(p => option(p.id, p.ar, row.position)).join('')}</select></label>
          <label class="text-xs">نوع الحالة<select data-field="partType" class="w-full rounded-lg border p-2 text-sm">${option('', 'اختر النوع', row.partType)}${option('used', 'مستعمل', row.partType)}${option('new', 'جديد', row.partType)}</select></label>
          ${row.partType === 'new'
            ? `<label class="text-xs">بلد التصنيع<input data-field="manufacturerCountry" value="${e(row.manufacturerCountry)}" maxlength="80" class="w-full rounded-lg border p-2 text-sm"></label>`
            : `<label class="text-xs">الحالة<select data-field="conditionGrade" class="w-full rounded-lg border p-2 text-sm">${option('', 'اختر الحالة', row.conditionGrade)}${option('perfect', 'ممتازة', row.conditionGrade)}${option('good', 'جيدة جداً', row.conditionGrade)}${option('fair', 'جيدة', row.conditionGrade)}</select></label>`}
        </div></td>
        <td class="p-2" style="min-width: 160px">
          <strong class="text-xs">${row.state === 'analyzing' ? 'جارٍ التحليل' : row.state === 'queued' ? 'بانتظار التحليل' : row.state === 'error' ? 'تعذر التحليل' : row.confidence === 'high' ? 'اقتراح جاهز للمراجعة' : 'تحتاج مراجعة'}</strong>
          ${row.confidence !== 'high' ? `<label class="flex items-center gap-2 text-xs font-bold"><input data-field="confirmed" type="checkbox" ${row.confirmed ? 'checked' : ''}> راجعت بيانات هذه القطعة</label>` : ''}
          ${row.state === 'error' ? `<button type="button" data-retry="${e(row.id)}" class="min-h-[44px] text-sm font-bold underline">إعادة التحليل</button>` : ''}
          ${errorText ? `<p role="alert" class="text-xs font-bold text-error">${e(errorText)}</p>` : ''}
          <button type="button" data-remove="${e(row.id)}" class="min-h-[44px] text-error text-xs font-bold" aria-label="حذف صورة القطعة ${index + 1}">حذف</button>
        </td>
      </tr>`;
    }).join('');
    publish.disabled = saving || processing;
    $('[data-vehicle-defaults]').disabled = saving;
    if (saving) { pair.make?.close(); pair.model?.close(); }
    rowsEl.querySelectorAll('input, select, button').forEach(control => { control.disabled = saving; });
    dialog.querySelectorAll('[data-close], [data-year], [data-cc], [data-start-camera], [data-device-camera], [data-gallery], [data-camera-file], [data-snap], [data-stop-camera]')
      .forEach(control => { control.disabled = saving; });
    dialog.querySelectorAll('[data-device-camera], [data-gallery], [data-camera-file], [data-snap]')
      .forEach(control => { control.disabled = saving || processing; });
    if (activeRow && activeField) {
      const restored = Array.from(rowsEl.querySelectorAll('[data-row]'))
        .find(node => node.dataset.row === activeRow)?.querySelector(`[data-field="${activeField}"]`);
      restored?.focus();
      if (selection && restored?.setSelectionRange) restored.setSelectionRange(...selection);
    }
  }
  function scheduleAnalysis() {
    clearTimeout(timer);
    timer = setTimeout(runAnalysis, 200);
  }
  function runAnalysis() {
    while (analyzing < MAX_ANALYSIS_REQUESTS) {
      const first = rows.find(row => row.state === 'queued');
      if (!first) return;
      const context = [first.make, first.model, first.year, first.engineCC].filter(Boolean).join(' ');
      const batch = rows.filter(row => row.state === 'queued' && [row.make, row.model, row.year, row.engineCC].filter(Boolean).join(' ') === context).slice(0, 5);
      analyzing += 1;
      batch.forEach(row => { row.state = 'analyzing'; });
      paint();
      void analyzeBatch(batch, context);
    }
  }
  async function analyzeBatch(batch, context) {
    try {
      const token = (await supabase.auth.getSession())?.data?.session?.access_token;
      if (!token) throw new Error('يرجى تسجيل الدخول بحساب التاجر.');
      const images = await Promise.all(batch.map(async row => ({ mimeType: 'image/webp', data: (await readDataUrl(row.file)).split(',')[1] })));
      const response = await fetch(apiUrl('/api/seller/classify-photos'), {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ images, vehicleContext: context })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'تعذر تحليل الصور.');
      if (!Array.isArray(result.items) || result.items.length !== batch.length) throw new Error('نتائج التحليل غير مكتملة.');
      batch.forEach((row, index) => {
        const suggestion = result.items[index];
        for (const field of ['partName', 'category', 'subcategory', 'position', 'partType', 'conditionGrade', 'manufacturerCountry']) {
          if (!row.dirty.has(field)) row[field] = suggestion[field] || '';
        }
        row.confidence = suggestion.confidence;
        row.confirmed = false;
        row.state = 'ready';
        row.error = '';
      });
    } catch (err) {
      console.error('Batch photo analysis failed:', err);
      batch.forEach(row => { row.state = 'error'; row.confidence = 'low'; row.confirmed = false; row.error = err?.message || 'تعذر تحليل الصورة.'; });
    } finally {
      analyzing -= 1;
      paint();
      runAnalysis();
    }
  }
  async function addFiles(files, gallerySelection = false) {
    const selected = Array.from(files || []);
    if (!selected.length) return;
    if (processing || saving) return;
    if ((gallerySelection && selected.length > MAX_GALLERY_SELECTION) || rows.length + selected.length > MAX_ROWS) {
      show('يمكن اختيار 20 صورة من المعرض في المرة، وبحد أقصى 30 صورة في الدفعة.', true);
      return;
    }
    processing = true;
    paint();
    let failed = 0;
    for (const file of selected) {
      try {
        const compressed = await compressBatchPhoto(file);
        rows.push({
          id: generateProductUuid(), file: compressed, preview: URL.createObjectURL(compressed), ...vehicleDefaults(),
          partName: '', category: '', subcategory: '', position: '', partType: '', conditionGrade: '',
          manufacturerCountry: '', price: '', confidence: 'low', confirmed: false, state: 'queued', error: '', dirty: new Set()
        });
        paint();
        scheduleAnalysis();
      } catch (err) {
        failed += 1;
        console.error('Batch photo compression failed:', err);
        show(err?.message || 'تعذر تجهيز الصورة.', true);
      }
    }
    processing = false;
    paint();
    if (!failed) show(`تم تجهيز ${rows.length} صورة. راجع حالة التحليل لكل قطعة.`);
  }
  function open() {
    if (!dialog.open) dialog.showModal();
  }
  button?.addEventListener('click', open);
  $('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', stopCamera);
  $('[data-start-camera]').addEventListener('click', async () => {
    let request;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('الكاميرا المباشرة غير متاحة. استخدم كاميرا الهاتف.');
      stopCamera();
      request = cameraRequest;
      const nextStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (request !== cameraRequest || !dialog.open) {
        nextStream.getTracks().forEach(track => track.stop());
        return;
      }
      stream = nextStream;
      video.srcObject = stream;
      $('[data-camera-box]').classList.remove('hidden');
      await video.play();
    } catch (err) {
      if (request !== undefined && request !== cameraRequest) return;
      stopCamera();
      show(err?.message || 'تعذر تشغيل الكاميرا.', true);
    }
  });
  $('[data-stop-camera]').addEventListener('click', stopCamera);
  $('[data-device-camera]').addEventListener('click', () => {
    if (!processing && !saving && rows.length < MAX_ROWS) photoInput.click();
  });
  $('[data-snap]').addEventListener('click', async () => {
    if (processing || saving || snapping) return;
    if (rows.length >= MAX_ROWS) { show('الحد الأقصى 30 صورة في الدفعة.', true); return; }
    if (!video.videoWidth || !video.videoHeight) { show('انتظر حتى تصبح الكاميرا جاهزة.', true); return; }
    snapping = true;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext('2d');
      if (!context) { show('تعذر التقاط الصورة.', true); return; }
      context.drawImage(video, 0, 0);
      const blob = await canvasBlob(canvas, 0.9);
      canvas.width = 0;
      canvas.height = 0;
      if (!blob || blob.type !== 'image/webp') { show('المتصفح لا يدعم التقاط WebP.', true); return; }
      await addFiles([new File([blob], 'capture.webp', { type: 'image/webp' })]);
    } finally {
      snapping = false;
    }
  });
  photoInput.addEventListener('change', event => { const files = [...event.target.files]; event.target.value = ''; void addFiles(files); });
  gallery.addEventListener('change', event => { const files = [...event.target.files]; event.target.value = ''; void addFiles(files, true); });
  rowsEl.addEventListener('input', event => {
    const field = event.target.dataset.field;
    const row = rows.find(item => item.id === event.target.closest('[data-row]')?.dataset.row);
    if (!row || !field || saving) return;
    row[field] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    row.dirty.add(field);
    row.errors = [];
  });
  rowsEl.addEventListener('change', event => {
    const field = event.target.dataset.field;
    const row = rows.find(item => item.id === event.target.closest('[data-row]')?.dataset.row);
    if (!row || !field || saving) return;
    row[field] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    row.dirty.add(field);
    row.errors = [];
    if (field === 'category') { row.subcategory = ''; row.position = ''; row.dirty.add('subcategory'); row.dirty.add('position'); }
    if (field === 'subcategory') { row.position = ''; row.dirty.add('position'); }
    if (['category', 'subcategory', 'partType'].includes(field)) paint();
  });
  rowsEl.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove]');
    const retry = event.target.closest('[data-retry]');
    if (saving) return;
    if (remove) {
      const index = rows.findIndex(row => row.id === remove.dataset.remove);
      if (index >= 0) URL.revokeObjectURL(rows.splice(index, 1)[0].preview);
      paint();
    } else if (retry) {
      const row = rows.find(item => item.id === retry.dataset.retry);
      if (row) { row.state = 'queued'; row.error = ''; scheduleAnalysis(); paint(); }
    }
  });
  publish.addEventListener('click', async () => {
    if (saving || processing || snapping) return;
    rows.forEach(row => { row.errors = validateBatchRow(row); });
    const valid = rows.filter(row => row.errors.length === 0);
    if (!valid.length) { paint(); show('لا توجد صفوف صالحة للنشر. راجع البيانات المطلوبة.', true); return; }
    saving = true;
    stopCamera();
    paint();
    try {
      const seller = await ensureSellerAuth();
      const [profile, warranty] = await Promise.all([getSellerProfile(seller.uid), fetchSellerWarrantySettings()]);
      if (!profile) throw new Error('تعذر تحميل بيانات متجر التاجر.');
      const listings = [];
      for (const [index, row] of valid.entries()) {
        try {
          show(`جارٍ تجهيز الصورة ${index + 1} من ${valid.length}...`);
          if (!row.photoUrl) row.photoUrl = await uploadListingPhoto(row.file, { compressedWebp: true });
          const condition = validatePartCondition(row);
          const warrantyDays = resolveSellerWarrantyDaysForCategory(warranty, row.category);
          listings.push({
            id: row.id, partName: row.partName.trim(), make: row.make, model: row.model, year: row.year,
            engineCC: normalizeEngineCC(row.engineCC) || 'all', category: row.category, subcategory: row.subcategory,
            position: row.position || null, partType: condition.partType, conditionGrade: condition.conditionGrade,
            manufacturerCountry: condition.manufacturerCountry, condition: formatPartConditionForStorage(condition),
            price: Number(row.price), quantity: 1, trackInventory: Boolean(profile.trackInventory), warrantyDays,
            photoUrls: [row.photoUrl], deliveryTerms: DEFAULT_INSURED_DELIVERY_TERMS,
            returnTerms: formatWarrantyLabel(warrantyDays, 'ar'), sellerName: profile.sellerName || profile.storeName || seller.displayName || '',
            sellerContact: profile.phone || '', sellerLocation: profile.address || '', isAvailable: true
          });
        } catch (err) {
          row.errors = [err?.message || 'تعذر رفع الصورة.'];
        }
      }
      if (listings.length) {
        const chunks = [];
        let chunk = [];
        let bytes = 0;
        for (const listing of listings) {
          const size = new TextEncoder().encode(JSON.stringify(listing)).length;
          if (chunk.length && bytes + size > 700000) {
            chunks.push(chunk);
            chunk = [];
            bytes = 0;
          }
          chunk.push(listing);
          bytes += size;
        }
        if (chunk.length) chunks.push(chunk);
        let importedCount = 0;
        let stopped = '';
        for (const group of chunks) {
          try {
            const result = await batchImportListings(group);
            const importedIds = new Set((result.imported || []).map(item => item.id));
            for (const failed of result.errors || []) {
              const row = rows.find(item => item.id === failed.item?.id);
              if (row) row.errors = [failed.error || 'تعذر حفظ القطعة.'];
            }
            rows = rows.filter(row => {
              if (!importedIds.has(row.id)) return true;
              URL.revokeObjectURL(row.preview);
              return false;
            });
            importedCount += importedIds.size;
          } catch (err) {
            stopped = err?.message || 'تعذر حفظ بقية القطع.';
            break;
          }
        }
        show(`تم حفظ ${importedCount} قطعة.${rows.length ? ' القطع المتبقية تحتاج مراجعة أو إعادة محاولة.' : ''}${stopped ? ` ${stopped}` : ''}`, rows.length > 0);
        if (importedCount && onPublished) {
          try { await onPublished(); }
          catch (err) { console.error('Could not refresh inventory:', err); show('تم حفظ القطع، لكن تعذر تحديث المخزن. حدّث الصفحة.', true); }
        }
      } else {
        show('تعذر رفع الصور؛ راجع الأخطاء وأعد المحاولة.', true);
      }
    } catch (err) {
      console.error('Batch publish failed:', err);
      show(err?.message || 'تعذر نشر الدفعة.', true);
    } finally {
      saving = false;
      paint();
    }
  });
  window.addEventListener('pagehide', stopCamera);
  return { open };
}
