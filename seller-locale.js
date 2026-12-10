const LANGUAGE_KEY = 'seller-app-language';
const EN_LOCALE_URL = '/locales/en.json?v=20261209-trust';
const EN_LOCALE_CACHE_KEY = `souq-en-locale-cache:${EN_LOCALE_URL}`;
const normalizeText = text => String(text).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

const translations = new Map();
let dictionaryLoaded = false;
let dictionaryLoadPromise = null;

function populateDictionary(entries) {
  if (!entries || typeof entries !== 'object') return false;
  for (const [arabic, english] of Object.entries(entries)) {
    translations.set(normalizeText(arabic), english);
  }
  dictionaryLoaded = translations.size > 0;
  return dictionaryLoaded;
}

function hydrateEnglishDictionaryFromCache() {
  if (dictionaryLoaded) return true;
  try {
    const cached = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(EN_LOCALE_CACHE_KEY) : null;
    if (!cached) return false;
    return populateDictionary(JSON.parse(cached));
  } catch {
    return false;
  }
}

function loadEnglishDictionary() {
  if (dictionaryLoaded || hydrateEnglishDictionaryFromCache()) return Promise.resolve(translations);
  if (dictionaryLoadPromise) return dictionaryLoadPromise;
  if (typeof fetch !== 'function') return Promise.resolve(translations);

  dictionaryLoadPromise = fetch(EN_LOCALE_URL, { credentials: 'same-origin' })
    .then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then(entries => {
      if (populateDictionary(entries)) {
        try {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(EN_LOCALE_CACHE_KEY, JSON.stringify(entries));
          }
        } catch {
          // Ignore storage quota errors in private browsing modes.
        }
      }
      return translations;
    })
    .catch(err => {
      console.warn('Could not load English locale dictionary:', err?.message || err);
      return translations;
    })
    .finally(() => {
      dictionaryLoadPromise = null;
    });

  return dictionaryLoadPromise;
}

hydrateEnglishDictionaryFromCache();

const attributeNames = ['title', 'placeholder', 'aria-label', 'alt', 'content'];
const originalText = new WeakMap();
let language = document.documentElement.lang || localStorage.getItem(LANGUAGE_KEY) || 'ar';
if (language !== 'en') language = 'ar';
let observing = false;

function isPreserved(node) {
  return Boolean(node.parentElement?.closest('[data-preserve-language], script, style, input, textarea'));
}

function translateTextNode(node) {
  if (!originalText.has(node)) originalText.set(node, node.nodeValue);
  const original = originalText.get(node);
  const translation = getTranslation(normalizeText(original));
  if (!translation) return;
  const option = node.parentElement?.tagName === 'OPTION' ? node.parentElement : null;
  if (language === 'en' && option && !option.hasAttribute('value')) option.value = original.trim();
  const leading = original.match(/^\s*/)?.[0] || '';
  const trailing = original.match(/\s*$/)?.[0] || '';
  const next = language === 'en' ? `${leading}${translation}${trailing}` : original;
  if (node.nodeValue !== next) node.nodeValue = next;
}

function getTranslation(text) {
  const exact = translations.get(text);
  if (exact) return exact;
  const extraCsvColumns = text.match(/^ملف CSV غير صالح: يحتوي الصف (\d+) على أعمدة إضافية\.$/);
  if (extraCsvColumns) return `Invalid CSV file: row ${extraCsvColumns[1]} has extra columns.`;
  const buyerGreeting = text.match(/^مرحبًا\s+(.+)$/);
  if (buyerGreeting) return `Welcome ${buyerGreeting[1]}`;
  const offerRange = text.match(/^عرض (\d+) - (\d+) من إجمالي (\d+) عرض متوفر$/);
  if (offerRange) return `Showing ${offerRange[1]}–${offerRange[2]} of ${offerRange[3]} offers`;
  const currency = text.match(/^([\d,]+(?:\.\d+)?)\s*ج\.م$/);
  if (currency) return `${currency[1]} EGP`;
  const quantity = text.match(/^([\d,]+\+?)\s*قطعة$/);
  if (quantity) return `${quantity[1]} ${quantity[1].endsWith('+') || quantity[1] !== '1' ? 'parts' : 'part'}`;
  const verifiedReviews = text.match(/^\((\d+)\s+تقييم موثق\)$/);
  if (verifiedReviews) return `(${verifiedReviews[1]} verified reviews)`;
  const reviews = text.match(/^(\d+(?:\.\d+)?)\s+\((\d+)\s+تقييم\)$/);
  if (reviews) return `${reviews[1]} (${reviews[2]} reviews)`;
  const warranty = text.match(/^•\s*ضمان\s+(\d+)\s+(?:أيام|يوماً)$/);
  if (warranty) return `• ${warranty[1]}-day warranty`;
  const newOrders = text.match(/^لديك (\d+) طلبات جديدة بانتظار ردك\.?$/);
  if (newOrders) return `You have ${newOrders[1]} new orders waiting for your response.`;
  const year = text.match(/^سنة:\s*(.+)$/);
  if (year) return `Year: ${year[1]}`;
  const importReady = text.match(/^جاهز للاستيراد:\s*(\d+)\s*قطعة صالحة(?:\s*\((\d+)\s*غير صالحة\))?$/);
  if (importReady) {
    const invalid = importReady[2] ? ` (${importReady[2]} invalid)` : '';
    return `Ready to import: ${importReady[1]} valid parts${invalid}`;
  }
  const rowsRead = text.match(/^إجمالي الصفوف المقروءة:\s*(\d+)$/);
  if (rowsRead) return `Total rows read: ${rowsRead[1]}`;
  const failedImport = text.match(/^تم استيراد (\d+) وتعذر استيراد (\d+)\.\s*(.+)$/);
  if (failedImport) return `Imported ${failedImport[1]} parts; could not import ${failedImport[2]}. ${failedImport[3]}`;
  const importSuccess = text.match(/^تم استيراد (\d+) قطعة بنجاح! جاري التحويل للمخزن\.\.\.$/);
  if (importSuccess) return `Successfully imported ${importSuccess[1]} parts! Opening inventory...`;
  const prefixes = [
    ['تعذر تحميل بيانات المتجر:', 'Could not load store profile:'],
    ['تعذر تحميل ملف العينة:', 'Could not load sample file:'],
    ['تعذر حفظ بيانات المتجر:', 'Could not save store profile:'],
    ['تعذر تحميل الطلبات:', 'Could not load orders:'],
    ['تعذر تحميل الملف الشخصي أو الطلبات:', 'Could not load your profile or orders:'],
    ['تعذر تحميل ملف المشتري:', 'Could not load buyer profile:'],
    ['تعذر تحميل بيانات القطعة:', 'Could not load part details:'],
    ['تعذر إرسال الطلب:', 'Could not submit order:'],
    ['تعذر تحديث حالة الطلب:', 'Could not update order status:'],
    ['تعذر تحميل بيانات المخزن من Supabase:', 'Could not load inventory from Supabase:'],
    ['حدث خطأ أثناء حفظ القطعة:', 'Error saving the part:'],
    ['خطأ أثناء الاستيراد:', 'Import error:'],
    ['خطأ أثناء تسجيل الدخول:', 'Sign-in error:'],
    ['تعذر تسجيل الدخول:', 'Could not sign in:'],
    ['تعذر إنشاء الحساب:', 'Could not create account:']
  ];
  for (const [prefix, translatedPrefix] of prefixes) {
    if (text.startsWith(prefix)) return `${translatedPrefix}${text.slice(prefix.length)}`;
  }
  const cancelBeforeAccept = text.match(/^هل تؤكد إلغاء طلب (.+?) قطعة من "([\s\S]+)" قبل قبوله؟ لم يتم حجز أي كمية، ولن يتغير المخزون\.?$/);
  if (cancelBeforeAccept) {
    return `Cancel the order for ${cancelBeforeAccept[1]} part(s) of "${cancelBeforeAccept[2]}" before acceptance? No quantity has been reserved, so inventory will not change.`;
  }
  const cancelAccepted = text.match(/^هل تؤكد إلغاء طلب (.+?) قطعة من "([\s\S]+)"؟ سيتم إرجاع الكمية المحجوزة إلى المخزون وإبلاغ المشتري\.?$/);
  if (cancelAccepted) {
    return `Cancel the order for ${cancelAccepted[1]} part(s) of "${cancelAccepted[2]}"? The reserved quantity will be returned to inventory and the buyer notified.`;
  }
  const confirmDelivery = text.match(/^هل تؤكد تسليم (.+?) قطعة من "([\s\S]+)" للمشتري؟ سيتم خصم الكمية المحجوزة من إجمالي مخزونك\.?$/);
  if (confirmDelivery) {
    return `Confirm delivery of ${confirmDelivery[1]} part(s) of "${confirmDelivery[2]}" to the buyer? The reserved quantity will be deducted from your inventory.`;
  }
  const count = text.match(/^(\d+)\s+(طلب|طلبات|قطعة|قطع|وحدة|وحدات)$/);
  if (count) {
    const [, number, unit] = count;
    if (unit === 'طلب' || unit === 'طلبات') return `${number} ${number === '1' ? 'order' : 'orders'}`;
    if (unit === 'وحدة' || unit === 'وحدات') return `${number} ${number === '1' ? 'unit' : 'units'}`;
    return `${number} ${number === '1' ? 'part' : 'parts'}`;
  }
  const delivered = text.match(/^(\d+)\s+قطعة تم تسليمها بنجاح$/);
  if (delivered) return `${delivered[1]} parts delivered successfully`;
  const bulkSelected = text.match(/^تم تحديد (\d+) من (\d+) قطعة$/);
  if (bulkSelected) return `Selected ${bulkSelected[1]} of ${bulkSelected[2]} parts`;
  const readyToAdd = text.match(/^جاهز للإضافة:\s*(\d+)\s*قطعة صالحة(?:\s*\((\d+)\s*غير صالحة\))?$/);
  if (readyToAdd) {
    const invalid = readyToAdd[2] ? ` (${readyToAdd[2]} invalid)` : '';
    return `Ready to add: ${readyToAdd[1]} valid parts${invalid}`;
  }
  const shippingTo = text.match(/^الشحن إلى:\s*(.+)$/);
  if (shippingTo) {
    const rest = shippingTo[1].trim();
    const mapped = translations.get(rest) || rest;
    return `Shipping to: ${mapped}`;
  }
  const positionPrefix = text.match(/^الموضع:\s*(.+)$/);
  if (positionPrefix) {
    const pos = positionPrefix[1].trim();
    return `Position: ${translations.get(pos) || pos}`;
  }
  const itemHash = text.match(/^بند #(\d+)$/);
  if (itemHash) return `Item #${itemHash[1]}`;
  const reviewsCount = text.match(/^(\d+)\s+تقييم$/);
  if (reviewsCount) return `${reviewsCount[1]} ${reviewsCount[1] === '1' ? 'review' : 'reviews'}`;
  const makesCount = text.match(/^(\d+)\s+ماركة$/);
  if (makesCount) return `${makesCount[1]} ${makesCount[1] === '1' ? 'make' : 'makes'}`;
  const newBadge = text.match(/^(\d+)\s+جديد$/);
  if (newBadge) return `${newBadge[1]} new`;
  const specialReqCount = text.match(/^(\d+)\s+طلب خاص$/);
  if (specialReqCount) return `${specialReqCount[1]} ${specialReqCount[1] === '1' ? 'special request' : 'special requests'}`;
  const noCatWarranty = text.match(/^لا توجد مدد مخصصة لتصنيفات محددة حالياً — تُستخدم المدة الافتراضية \((\d+) يوم\) لجميع التصنيفات\.$/);
  if (noCatWarranty) return `No category-specific overrides set — the default (${noCatWarranty[1]} days) applies to all categories.`;
  return null;
}

function translateElement(element) {
  if (!element?.dataset) return;
  if (element.matches?.('[data-preserve-language]') || element.closest?.('[data-preserve-language]')) return;
  for (const attribute of attributeNames) {
    if (!element.hasAttribute?.(attribute)) continue;
    const key = `locale${attribute.replace(/-([a-z])/g, (_, c) => c.toUpperCase())}`;
    let original = element.dataset[key];
    const current = element.getAttribute(attribute);
    const previousTranslation = original && getTranslation(normalizeText(original));
    const expectedCurrent = language === 'en' ? (previousTranslation || original) : original;
    if (!original || current !== expectedCurrent) {
      original = current;
      if (element.dataset[key] !== original) {
        element.dataset[key] = original;
      }
    }
    const translation = getTranslation(normalizeText(original));
    if (translation) {
      const next = language === 'en' ? translation : original;
      if (current !== next) {
        element.setAttribute(attribute, next);
      }
    }
  }
}

function translateTree(root = document.body) {
  if (!root) return;
  if (root.nodeType === Node.TEXT_NODE) {
    if (!isPreserved(root)) translateTextNode(root);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root !== document.body) return;
  translateElement(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!isPreserved(node)) translateTextNode(node);
    } else {
      translateElement(node);
    }
    node = walker.nextNode();
  }
}

let hasTranslatedToEn = false;
let observerConnected = false;

const OBSERVER_CONFIG = {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: attributeNames
};

const observer = new MutationObserver(records => {
  if (observing || language !== 'en') return;
  observing = true;
  try {
    const seenElements = new Set();
    const seenTextNodes = new Set();
    for (const record of records) {
      if (record.type === 'characterData') {
        if (!seenTextNodes.has(record.target)) {
          seenTextNodes.add(record.target);
          if (!isPreserved(record.target)) translateTextNode(record.target);
        }
      } else if (record.type === 'attributes') {
        if (record.target?.nodeType === Node.ELEMENT_NODE && !seenElements.has(record.target)) {
          seenElements.add(record.target);
          translateElement(record.target);
        }
      } else if (record.addedNodes && record.addedNodes.length > 0) {
        for (const node of record.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE && !seenElements.has(node)) {
            seenElements.add(node);
            translateTree(node);
          } else if (node.nodeType === Node.TEXT_NODE && !seenTextNodes.has(node)) {
            seenTextNodes.add(node);
            if (!isPreserved(node)) translateTextNode(node);
          }
        }
      }
    }
  } finally {
    observer.takeRecords();
    observing = false;
  }
});

function syncObserverState() {
  if (language === 'en') {
    if (!observerConnected && document.body) {
      observer.observe(document.body, OBSERVER_CONFIG);
      observerConnected = true;
    }
  } else if (observerConnected) {
    observer.disconnect();
    observerConnected = false;
  }
}

function toggleLanguage() {
  language = language === 'ar' ? 'en' : 'ar';
  localStorage.setItem(LANGUAGE_KEY, language);
  applyLanguage();
}

function createLanguageButton() {
  const header = document.querySelector('header');
  if (header && !document.getElementById('seller-language-toggle')) {
    const dedicatedSlot = header.querySelector('[data-nav-lang-slot]');
    const row = header.querySelector(':scope > div');
    const lastChild = row?.lastElementChild;
    const actions = dedicatedSlot || (lastChild?.tagName === 'DIV' ? lastChild : row || header);
    const button = document.createElement('button');
    button.id = 'seller-language-toggle';
    button.type = 'button';
    button.setAttribute('data-preserve-language', '');
    button.className = 'relative inline-flex shrink-0 items-center justify-center min-h-[36px] px-2.5 py-1.5 rounded-lg text-sm font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 transition-colors cursor-pointer';
    button.innerHTML = '<span id="seller-language-label">EN</span>';
    button.addEventListener('click', toggleLanguage);
    actions.append(button);
  }

  document.querySelectorAll('[data-mobile-lang-toggle]').forEach(btn => {
    if (btn.dataset.localeBound === 'true') return;
    btn.dataset.localeBound = 'true';
    btn.addEventListener('click', toggleLanguage);
  });
}

function updateLanguageButton() {
  const nextLanguage = language === 'ar' ? 'English' : 'العربية';
  const shortLabel = language === 'ar' ? 'EN' : 'عربي';
  const button = document.getElementById('seller-language-toggle');
  if (button) {
    button.setAttribute('aria-label', nextLanguage);
    button.title = nextLanguage;
    const label = document.getElementById('seller-language-label');
    if (label) label.textContent = shortLabel;
  }
  document.querySelectorAll('[data-mobile-lang-toggle]').forEach(btn => {
    btn.setAttribute('aria-label', nextLanguage);
    const labelEl = btn.querySelector('[data-mobile-lang-label]');
    if (labelEl) labelEl.textContent = language === 'ar' ? 'English (EN)' : 'العربية (AR)';
  });
}

function runTranslationPass() {
  if (language === 'en' || hasTranslatedToEn) {
    observing = true;
    try {
      translateTree(document.body);
      const title = document.querySelector('title');
      if (title) translateTree(title);
    } finally {
      if (observerConnected) observer.takeRecords();
      observing = false;
    }
    hasTranslatedToEn = language === 'en';
  }

  syncObserverState();
  updateLanguageButton();
  window.dispatchEvent(new CustomEvent('seller-language-changed', { detail: { language } }));

  document.documentElement.setAttribute('data-locale-applied', '1');
}

function applyLanguage() {
  const nextDir = language === 'en' ? 'ltr' : 'rtl';
  document.documentElement.lang = language === 'en' ? 'en' : 'ar';
  document.documentElement.dir = nextDir;
  document.body.classList.toggle('seller-locale-en', language === 'en');
  document.querySelectorAll('form[role="search"][dir]').forEach(form => {
    form.setAttribute('dir', nextDir);
  });
  updateLanguageButton();

  if (language === 'en' && !dictionaryLoaded) {
    loadEnglishDictionary().then(() => {
      if (language === 'en') {
        runTranslationPass();
      }
    });
    return;
  }

  runTranslationPass();
}

window.sellerTranslate = text => language === 'en' ? getTranslation(normalizeText(text)) || text : text;

function addDirectionalStyles() {
  if (document.getElementById('seller-locale-styles')) return;
  const style = document.createElement('style');
  style.id = 'seller-locale-styles';
  style.textContent = [
    'html[dir="rtl"] select:not([multiple]):not([size]){background-position:left 0.5rem center !important;padding-left:2.5rem!important;padding-right:0.75rem!important}',
    'html[dir="ltr"] select:not([multiple]):not([size]){background-position:right 0.5rem center !important;padding-right:2.5rem!important;padding-left:0.75rem!important}',
    'html[dir="ltr"] .mr-auto{margin-right:0!important;margin-left:auto!important}',
    'html[dir="ltr"] .ml-auto{margin-left:0!important;margin-right:auto!important}',
    'html[dir="ltr"] .text-right{text-align:left!important}',
    'html[dir="ltr"] .text-left{text-align:right!important}',
    'html[dir="ltr"] #seller-language-toggle{direction:ltr}',
    'html[dir="rtl"] .rtl-mirror { transform: scaleX(-1); }',
    'html[dir="ltr"] .ltr-mirror { transform: scaleX(-1); }',
    'html[dir="ltr"] #seller-sidebar{right:auto!important;left:0!important;border-left-width:0!important;border-right-width:1px!important}',
    'html[dir="ltr"] #add-part-dropdown-menu,html[dir="ltr"] #bulk-actions-menu,html[dir="ltr"] [data-account-dropdown-panel]{left:auto!important;right:0!important}',
    'html[dir="rtl"] [data-account-dropdown-panel]{left:0!important;right:auto!important}',
    '.font-currency-display,.tabular-nums{font-variant-numeric: tabular-nums}',
    'html,body{overflow-x: clip}',
    'form[role="search"] input[type="search"],[data-mobile-overlay-form] input[type="search"]{border:0!important;background-color:transparent!important;box-shadow:none!important;outline:none!important;padding:0!important;-webkit-appearance:none;appearance:none}',
    'form[role="search"] input[type="search"]::-webkit-search-cancel-button,form[role="search"] input[type="search"]::-webkit-search-decoration,[data-mobile-overlay-form] input[type="search"]::-webkit-search-cancel-button{-webkit-appearance:none;appearance:none}'
  ].join('\n');
  document.head.append(style);
}

addDirectionalStyles();
createLanguageButton();
applyLanguage();
