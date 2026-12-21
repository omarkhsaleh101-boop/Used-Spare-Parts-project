import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ThinkingLevel, Type } from '@google/genai';
import {
  SCAN_MODES,
  VERIFY_UNIT_OR_TOTAL_REASON,
  buildHandwrittenScanResponseSchema,
  buildHandwrittenScanSystemInstruction,
  buildSalesOrderSummaryText,
  computeSalesOrderFinancials,
  normalizeEgyptianNumericInput,
  normalizePaymentMethod,
  postProcessInventoryScanResult,
  postProcessSalesOrderScanResult
} from '../src/features/seller/handwritten-sheet-scanner.js';
import {
  HANDWRITTEN_SCAN_FALLBACK_MODEL,
  HANDWRITTEN_SCAN_MODEL,
  scanHandwrittenSheetWithGemini
} from '../src/features/seller/server/gemini-handwritten-server.js';
import { createApp } from '../server.js';

test('normalizeEgyptianNumericInput converts Arabic-Indic digits, currency suffixes, and Egyptian shorthand', () => {
  assert.equal(normalizeEgyptianNumericInput('٣٥٠٠ج'), 3500);
  assert.equal(normalizeEgyptianNumericInput('١٢٥٠ ج.م'), 1250);
  assert.equal(normalizeEgyptianNumericInput('1.5 ألف'), 1500);
  assert.equal(normalizeEgyptianNumericInput('١.٥ الف'), 1500);
  assert.equal(normalizeEgyptianNumericInput('ألف ونص'), 1500);
  assert.equal(normalizeEgyptianNumericInput('ألفين'), 2000);
  assert.equal(normalizeEgyptianNumericInput('ألفين ونص'), 2500);
  assert.equal(normalizeEgyptianNumericInput('٣ آلاف'), 3000);
  assert.equal(normalizeEgyptianNumericInput('2.5k'), 2500);
  assert.equal(normalizeEgyptianNumericInput('نص ألف'), 500);
  assert.equal(normalizeEgyptianNumericInput('ألف و 250'), 1250);
  assert.equal(normalizeEgyptianNumericInput(''), null);
  assert.equal(normalizeEgyptianNumericInput(null), null);
});

test('normalizePaymentMethod maps Arabic and English payment terms to canonical enum', () => {
  assert.equal(normalizePaymentMethod('كاش'), 'cash');
  assert.equal(normalizePaymentMethod('نقدي'), 'cash');
  assert.equal(normalizePaymentMethod('إنستا باي'), 'instapay');
  assert.equal(normalizePaymentMethod('فودافون كاش'), 'vodafone_cash');
  assert.equal(normalizePaymentMethod('آجل'), 'credit');
  assert.equal(normalizePaymentMethod('تحويل بنكي'), 'other');
  assert.equal(normalizePaymentMethod(null), null);
});

test('sales_order Vision AI prompt and responseSchema include all 5 extraction rules and exact keys', () => {
  const prompt = buildHandwrittenScanSystemInstruction(SCAN_MODES.SALES_ORDER);
  assert.match(prompt, /Arabic-Indic numerals/);
  assert.match(prompt, /Verify if price is per unit or total/);
  assert.match(prompt, /bundle_id/);
  assert.match(prompt, /written_total/);
  assert.match(prompt, /order_meta\.order_notes/);
  assert.match(prompt, /order_meta\.warranty_terms/);

  const schema = buildHandwrittenScanResponseSchema(SCAN_MODES.SALES_ORDER, Type);
  assert.deepEqual(Object.keys(schema.properties).sort(), ['bundles', 'ignored_headers', 'items', 'order_meta']);
  assert.deepEqual(
    Object.keys(schema.properties.order_meta.properties).sort(),
    [
      'customer_name',
      'customer_phone',
      'discount',
      'engine_cc',
      'order_date',
      'order_notes',
      'paid_amount',
      'payment_method',
      'receipt_number',
      'remaining_balance',
      'vehicle_info',
      'warranty_terms',
      'written_total'
    ]
  );
  assert.deepEqual(
    Object.keys(schema.properties.bundles.items.properties).sort(),
    ['bundle_id', 'bundle_price', 'label']
  );
  assert.deepEqual(
    Object.keys(schema.properties.items.items.properties).sort(),
    [
      'bundle_id',
      'category_id',
      'confidence',
      'engine_cc',
      'line_total',
      'needs_review',
      'notes',
      'part_id',
      'part_name_ar',
      'position',
      'quantity',
      'raw_text',
      'review_reason',
      'unit_price'
    ]
  );
});

test('postProcessSalesOrderScanResult reconciles unit vs total, bracketed bundles, financials, and notes', () => {
  const processed = postProcessSalesOrderScanResult({
    order_meta: {
      receipt_number: '٢٠٤٥',
      order_date: '٢٠٢٦/١٢/٠٣',
      customer_name: 'أحمد محمود',
      customer_phone: '٠١٠١٢٣٤٥٦٧٨',
      vehicle_info: 'تويوتا كورولا 2018',
      payment_method: 'إنستا باي',
      written_total: '٥٨٠٠ج',
      discount: '٢٠٠ج',
      paid_amount: '٢ ألف',
      remaining_balance: '٣٨٠٠',
      warranty_terms: 'ضمان تجربة 3 أيام',
      order_notes: 'الاستلام بعد العصر من الحرفيين'
    },
    ignored_headers: ['بسم الله الرحمن الرحيم', 'الحاج مصطفى للاستيراد'],
    bundles: [
      { bundle_id: 'bundle_1', label: 'طقم مقصات وبطاحات', bundle_price: '٣.٥ ألف' }
    ],
    items: [
      {
        raw_text: '٢ مساعد أمامي كورولا ٢٥٠٠ج استيراد',
        category_id: 'suspension_steering',
        part_id: 'shock_absorber',
        part_name_ar: 'مساعد',
        position: 'front_set',
        quantity: '٢',
        unit_price: null,
        line_total: '٢٥٠٠ج',
        bundle_id: null,
        notes: 'استيراد أصلي',
        confidence: 'high',
        needs_review: false,
        review_reason: null
      },
      {
        raw_text: 'مقص أمامي يمين',
        category_id: 'suspension_steering',
        part_id: 'control_arm',
        part_name_ar: 'مقص',
        position: 'front_right',
        quantity: 1,
        unit_price: 999, // Must be cleared because item belongs to bundle_1
        line_total: 999,
        bundle_id: 'bundle_1',
        notes: 'بدون جلدة',
        confidence: 'high',
        needs_review: false,
        review_reason: null
      },
      {
        raw_text: 'بطاحة أمامي يمين',
        category_id: 'suspension_steering',
        part_id: 'strut_mount',
        part_name_ar: 'بطاحة',
        position: 'front_right',
        quantity: 1,
        unit_price: null,
        line_total: null,
        bundle_id: 'bundle_1',
        notes: null,
        confidence: 'medium',
        needs_review: false,
        review_reason: null
      }
    ]
  });

  // Rule 1 & 4: Normalized order financials & payment method
  assert.equal(processed.order_meta.receipt_number, '2045');
  assert.equal(processed.order_meta.customer_phone, '01012345678');
  assert.equal(processed.order_meta.payment_method, 'instapay');
  assert.equal(processed.order_meta.written_total, 5800);
  assert.equal(processed.order_meta.discount, 200);
  assert.equal(processed.order_meta.paid_amount, 2000);
  assert.equal(processed.order_meta.remaining_balance, 3800);

  // Rule 2: quantity > 1 with only line_total computes unit_price and flags review
  const shocks = processed.items[0];
  assert.equal(shocks.quantity, 2);
  assert.equal(shocks.line_total, 2500);
  assert.equal(shocks.unit_price, 1250);
  assert.equal(shocks.needs_review, true);
  assert.equal(shocks.review_reason, VERIFY_UNIT_OR_TOTAL_REASON);
  assert.equal(shocks.notes, 'استيراد أصلي');

  // Rule 3: Bracketed bundle items keep unit_price & line_total null
  assert.equal(processed.bundles.length, 1);
  assert.equal(processed.bundles[0].bundle_price, 3500);
  assert.equal(processed.items[1].bundle_id, 'bundle_1');
  assert.equal(processed.items[1].unit_price, null);
  assert.equal(processed.items[1].line_total, null);
  assert.equal(processed.items[1].notes, 'بدون جلدة');

  // Financial math: 2500 (shocks) + 3500 (bundle) = 6000 - 200 discount = 5800
  assert.equal(processed.computed_financials.items_subtotal, 2500);
  assert.equal(processed.computed_financials.bundles_subtotal, 3500);
  assert.equal(processed.computed_financials.subtotal, 6000);
  assert.equal(processed.computed_financials.computed_total, 5800);
  assert.equal(processed.computed_financials.total_mismatch, false);
  assert.equal(processed.computed_financials.computed_remaining, 3800);
  assert.equal(processed.computed_financials.remaining_mismatch, false);

  // Rule 5: All notes & warranty terms preserved in summary text
  const summary = buildSalesOrderSummaryText(processed);
  assert.match(summary, /ضمان تجربة 3 أيام/);
  assert.match(summary, /الاستلام بعد العصر من الحرفيين/);
  assert.match(summary, /بدون جلدة/);
  assert.match(summary, /طقم مقصات وبطاحات/);

  // Financial mismatch detection
  const mismatched = computeSalesOrderFinancials({
    order_meta: { written_total: 5500, discount: 200, paid_amount: 2000, remaining_balance: 3000 },
    bundles: processed.bundles,
    items: processed.items
  });
  assert.equal(mismatched.total_mismatch, true);
  assert.equal(mismatched.total_difference, -300);
  assert.equal(mismatched.remaining_mismatch, true);
});

test('POST /api/scan-handwritten-sheet enforces auth, validates image inputs, blocks server Gemini file, and returns normalized sales_order JSON', async () => {
  const sellerUid = '8d547606-7e10-4cdb-a311-77ef001711d1';
  const app = createApp({
    getAdminClient: () => ({ from: () => ({ select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: { id: sellerUid, is_suspended: false }, error: null }; } }) }),
    resolveAdmin: async () => ({ isAdmin: false }),
    verifyIdToken: async (token) => {
      if (token === 'valid-seller-token') return { uid: sellerUid, isAnonymous: false };
      const err = new Error('Invalid token');
      err.status = 401;
      throw err;
    },
    scanHandwrittenSheet: async ({ mode }) => {
      assert.equal(mode, SCAN_MODES.SALES_ORDER);
      return {
        order_meta: {
          receipt_number: '١٠٠',
          order_date: '2026-12-03',
          customer_name: 'عميل الورشة',
          customer_phone: '٠١١١١١١١١١١',
          vehicle_info: 'هيونداي إلنترا 2019',
          payment_method: 'cash',
          written_total: '١٥٠٠ج',
          discount: null,
          paid_amount: '٥٠٠',
          remaining_balance: '١ ألف',
          warranty_terms: 'ضمان 7 أيام',
          order_notes: 'يستلم السائق'
        },
        ignored_headers: ['فاتورة مبيعات'],
        bundles: [],
        items: [
          {
            raw_text: 'دينامو النترا 1.5 ألف',
            category_id: 'electrical_controls',
            part_id: 'alternator',
            part_name_ar: 'دينامو',
            position: null,
            quantity: 1,
            unit_price: '1.5 ألف',
            line_total: null,
            bundle_id: null,
            notes: 'استيراد بحالة ممتازة',
            confidence: 'high',
            needs_review: false,
            review_reason: null
          }
        ]
      };
    }
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  try {
    // 1. Unauthenticated request -> 401
    const unauthRes = await fetch(`${baseUrl}/api/scan-handwritten-sheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ mode: 'sales_order', mimeType: 'image/png', imageBase64: tinyPngBase64 })
    });
    assert.equal(unauthRes.status, 401);

    // 2. Invalid MIME type -> 400
    const badMimeRes = await fetch(`${baseUrl}/api/scan-handwritten-sheet`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-seller-token',
        Origin: baseUrl
      },
      body: JSON.stringify({ mode: 'sales_order', mimeType: 'application/pdf', imageBase64: tinyPngBase64 })
    });
    assert.equal(badMimeRes.status, 400);

    // 3. Valid sales_order request -> 200 with full normalized schema
    const okRes = await fetch(`${baseUrl}/api/scan-handwritten-sheet`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-seller-token',
        Origin: baseUrl
      },
      body: JSON.stringify({ mode: 'sales_order', mimeType: 'image/png', imageBase64: tinyPngBase64 })
    });
    assert.equal(okRes.status, 200);
    const data = await okRes.json();
    assert.equal(data.order_meta.receipt_number, '100');
    assert.equal(data.order_meta.written_total, 1500);
    assert.equal(data.order_meta.paid_amount, 500);
    assert.equal(data.order_meta.remaining_balance, 1000);
    assert.equal(data.items.length, 1);
    assert.equal(data.items[0].unit_price, 1500);
    assert.equal(data.items[0].line_total, 1500);
    assert.equal(data.computed_financials.total_mismatch, false);
    assert.equal(data.computed_financials.remaining_mismatch, false);

    // 4. Server-only Gemini module is blocked (404), client scanner modules served with no-cache
    const secretModRes = await fetch(`${baseUrl}/src/lib/gemini-handwritten-server.js`);
    assert.equal(secretModRes.status, 404);
    const clientScannerRes = await fetch(`${baseUrl}/src/features/seller/handwritten-sheet-scanner.js`);
    assert.equal(clientScannerRes.status, 200);
    assert.equal(clientScannerRes.headers.get('cache-control'), 'no-cache');
    const clientUiRes = await fetch(`${baseUrl}/src/features/seller/handwritten-sheet-ui.js`);
    assert.equal(clientUiRes.status, 200);
    assert.equal(clientUiRes.headers.get('cache-control'), 'no-cache');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('handwritten scanner modal renders above seller sidebar, separates inventory and sales-order entry points, and seller_dashboard includes collapsible desktop side nav', async () => {
  const [dashboardHtml, importHtml, modalJs, css] = await Promise.all([
    Promise.all([
      readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/dashboard/index.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    Promise.all([
      readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n')),
    readFile(new URL('../src/features/seller/handwritten-sheet-ui.js', import.meta.url), 'utf8'),
    readFile(new URL('../app.css', import.meta.url), 'utf8')
  ]);

  assert.match(modalJs, /overlay\.style\.zIndex\s*=\s*'9999'/);
  assert.match(modalJs, /bg-black\/60/);
  assert.match(modalJs, /lockedMode\s*=\s*true/);
  assert.match(dashboardHtml, /<aside id="seller-sidebar"[^>]*lg:z-20/i);
  assert.match(dashboardHtml, /id="desktop-sidebar-toggle"[^>]*aria-controls="seller-sidebar"/i);
  assert.match(dashboardHtml, /id="sidebar-rail-collapse-btn"/i);
  assert.match(dashboardHtml, /html\[data-sidebar-collapsed="true"\]\s+#seller-sidebar/i);
  assert.match(dashboardHtml, /souq_seller_sidebar_collapsed_v1/);

  // Products dropdown menu keeps inventory scanner; sales-order scanner moved into Create Order modal on #seller-orders
  assert.match(dashboardHtml, /id="add-part-dropdown-menu"[\s\S]*?id="menu-scan-inventory-btn"[^>]*data-open-handwritten-scanner="inventory"/i);
  assert.match(dashboardHtml, /id="menu-scan-inventory-btn"[\s\S]*?جرد من ورقة مكتوبة/);
  const addPartDropdownHtml = dashboardHtml.match(/<div id="add-part-dropdown-menu"[\s\S]*?<\/div>\s*<\/div>/)?.[0] || '';
  assert.equal(addPartDropdownHtml.includes('orders-scan-handwritten-btn'), false);
  const ordersHeaderSection = dashboardHtml.match(/<section id="seller-orders"[\s\S]*?<div id="seller-orders-list"/)?.[0] || '';
  assert.match(ordersHeaderSection, /id="open-create-order-modal-btn"[\s\S]*?إضافة طلب جديد/);
  const createOrderModalHtml = dashboardHtml.match(/<dialog id="seller-create-order-modal"[\s\S]*?<\/dialog>/)?.[0] || '';
  assert.match(createOrderModalHtml, /id="manual-order-form"/);
  assert.match(createOrderModalHtml, /إنشاء طلب يدوي/);
  assert.match(createOrderModalHtml, /id="orders-scan-handwritten-btn"[^>]*data-open-handwritten-scanner="sales_order"/i);
  assert.match(createOrderModalHtml, /استيراد طلبات من ورقة بخط اليد/);
  assert.match(modalJs, /data-hws-save-sales-order/);
  assert.match(dashboardHtml, /onApplySalesOrder:\s*mode === 'sales_order'/);
  // Import page menu also includes inventory scan and ingests dashboard handoff
  assert.match(importHtml, /data-open-inventory-scanner[\s\S]*?جرد من ورقة مكتوبة/);
  assert.match(importHtml, /souq_pending_handwritten_inventory_v1/);
  // Paper-sheet only: quick capture merged into the bulk photo page, so
  // the modal has no batch-capture entry and is titled for the sheet.
  assert.doesNotMatch(dashboardHtml, /onOpenBatchCapture|mountBatchCapture/);
  assert.doesNotMatch(importHtml, /onOpenBatchCapture|mountBatchCapture/);
  assert.doesNotMatch(modalJs, /data-hws-batch-capture|تصوير سريع/);
  assert.match(modalJs, /title: 'جرد من ورقة مكتوبة'/);
  assert.match(css, /\.bg-neutral-800\{[^}]*background-color:/);

  // Client image compression & timeout safeguards for fast mobile scanning
  assert.match(modalJs, /DIRECT_UPLOAD_MAX_BYTES\s*=\s*300\s*\*\s*1024/);
  assert.match(modalJs, /UPLOAD_MAX_DIMENSION_PX\s*=\s*1536/);
  assert.match(modalJs, /CLIENT_SCAN_TIMEOUT_MS/);
  assert.match(modalJs, /data-hws-inv-field="position"/);
});

test('scanHandwrittenSheetWithGemini uses ThinkingLevel.LOW, preserves 422 parse errors, maps timeouts to 504, and retries transient 503 once', async () => {
  const seenCalls = [];
  const fakeAiSuccess = {
    models: {
      async generateContent(req) {
        seenCalls.push(req);
        if (seenCalls.length === 1) {
          const transient = new Error('503 Service Unavailable - overloaded');
          transient.status = 503;
          throw transient;
        }
        return {
          text: JSON.stringify({
            sheet_meta: { vehicle_info: null, sheet_date: null, sheet_notes: 'عفشة' },
            ignored_headers: ['عفشة', 'أمامية', 'خلفية'],
            items: [
              {
                raw_text: 'مقص (ش/ي)',
                category_id: 'suspension_steering',
                part_id: 'control_arm',
                part_name_ar: 'مقص',
                position: 'front_set',
                quantity: 1,
                unit_price: null,
                notes: null,
                confidence: 'high',
                needs_review: false,
                review_reason: null
              }
            ]
          })
        };
      }
    }
  };

  const result = await scanHandwrittenSheetWithGemini({
    imageBase64: 'AAAA',
    mimeType: 'image/jpeg',
    mode: SCAN_MODES.INVENTORY,
    retryDelayMs: 0,
    aiClient: fakeAiSuccess
  });

  assert.equal(seenCalls.length, 2, 'Should fall back to secondary model on 503 overload and succeed');
  assert.equal(seenCalls[0].model, HANDWRITTEN_SCAN_MODEL);
  assert.equal(seenCalls[1].model, HANDWRITTEN_SCAN_FALLBACK_MODEL);
  assert.equal(seenCalls[0].config.thinkingConfig.thinkingLevel, ThinkingLevel.LOW);
  assert.ok(seenCalls[0].config.abortSignal instanceof AbortSignal);
  assert.equal(result.items.length, 1);

  // Empty Gemini text must preserve 422 error instead of being overwritten by generic 502 fallback
  const fakeAiEmpty = {
    models: {
      async generateContent() {
        return { text: '', candidates: [{ finishReason: 'STOP' }] };
      }
    }
  };
  await assert.rejects(
    () => scanHandwrittenSheetWithGemini({
      imageBase64: 'AAAA',
      mimeType: 'image/jpeg',
      mode: SCAN_MODES.INVENTORY,
      retryDelayMs: 0,
      aiClient: fakeAiEmpty
    }),
    (err) => err.status === 422 && /لم يتمكن الذكاء الاصطناعي من استخراج نص واضح/.test(err.message)
  );

  // Per-attempt timeout falls back once to secondary model and surfaces 504 if both time out
  const timedOutModels = [];
  const fakeAiSlow = {
    models: {
      generateContent({ model, config }) {
        timedOutModels.push(model);
        return new Promise((_resolve, reject) => {
          config.abortSignal.addEventListener('abort', () => {
            const abortErr = new Error('aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }
    }
  };
  await assert.rejects(
    () => scanHandwrittenSheetWithGemini({
      imageBase64: 'AAAA',
      mimeType: 'image/jpeg',
      mode: SCAN_MODES.INVENTORY,
      attemptTimeoutMs: 25,
      retryDelayMs: 0,
      aiClient: fakeAiSlow
    }),
    (err) => err.status === 504 && /وقتاً أطول من المتوقع/.test(err.message)
  );
  assert.equal(HANDWRITTEN_SCAN_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(HANDWRITTEN_SCAN_FALLBACK_MODEL, 'gemini-4-hydrogen');
  assert.deepEqual(timedOutModels, [HANDWRITTEN_SCAN_MODEL, HANDWRITTEN_SCAN_FALLBACK_MODEL]);
});

test('inventory scanner prompt and post-processor handle multi-column front/rear sheets, (ش/ي) shorthand, and priceless stock lists', () => {
  const invPrompt = buildHandwrittenScanSystemInstruction(SCAN_MODES.INVENTORY);
  assert.match(invPrompt, /أمامية/);
  assert.match(invPrompt, /خلفية/);
  assert.match(invPrompt, /\(ش\/ي\)/);
  assert.match(invPrompt, /Crossed-out/);
  assert.match(invPrompt, /unit_price: null/);

  const processed = postProcessInventoryScanResult({
    sheet_meta: { vehicle_info: null, sheet_date: null, sheet_notes: 'عفشة أمامية وخلفية' },
    ignored_headers: ['عفشة :-', 'أمامية', 'خلفية'],
    items: [
      {
        raw_text: 'مقص (ش/ي) أمامي',
        category_id: 'suspension_steering',
        part_id: 'control_arm',
        part_name_ar: 'مقص',
        position: null, // Should infer front_set from (ش/ي) + أمامي
        quantity: 1,
        unit_price: null,
        notes: null,
        confidence: 'high',
        needs_review: false,
        review_reason: null
      },
      {
        raw_text: 'طنبورة خلفية',
        category_id: 'brakes_wheels',
        part_id: 'brake_rotor',
        part_name_ar: 'طنبورة',
        position: 'rear', // 4_corners part normalizes rear -> rear_set
        quantity: 1,
        unit_price: null,
        notes: null,
        confidence: 'high',
        needs_review: false,
        review_reason: null
      },
      {
        raw_text: 'عمود دركسيون',
        category_id: 'suspension_steering',
        part_id: 'steering_column',
        part_name_ar: 'عمود دركسيون',
        position: null,
        quantity: 1,
        unit_price: null,
        notes: null,
        confidence: 'high',
        needs_review: false,
        review_reason: null
      }
    ]
  });

  assert.equal(processed.items.length, 3);
  assert.equal(processed.items[0].position, 'front_set');
  assert.equal(processed.items[0].unit_price, null);
  assert.equal(processed.items[1].position, 'rear_set');
  assert.equal(processed.items[2].position, null);
  assert.deepEqual(processed.ignored_headers, ['عفشة :-', 'أمامية', 'خلفية']);
});

test('scanHandwrittenSheetWithGemini falls back to schema-free JSON mode when schema is rejected, and route avoids proxy-intercepted 502/503/504 statuses', async () => {
  const calls = [];
  const fakeAiSchemaFallback = {
    models: {
      async generateContent(req) {
        calls.push(req);
        if (calls.length === 1) {
          const err = new Error('INVALID_ARGUMENT: response_schema nullable enum unsupported');
          err.status = 400;
          throw err;
        }
        return {
          text: JSON.stringify({
            order_meta: { vehicle_info: null },
            ignored_headers: ['محرك ومشتملاته'],
            bundles: [],
            items: [{ raw_text: 'شورت بلوك', part_name_ar: 'شورت بلوك', quantity: 1, unit_price: null, line_total: null }]
          })
        };
      }
    }
  };

  const fallbackRes = await scanHandwrittenSheetWithGemini({
    imageBase64: 'AAAA',
    mimeType: 'image/png',
    mode: SCAN_MODES.SALES_ORDER,
    aiClient: fakeAiSchemaFallback
  });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].config.responseSchema, 'First attempt should include responseSchema');
  assert.equal(calls[1].config.responseSchema, undefined, 'Fallback attempt should omit responseSchema and rely on responseMimeType: application/json');
  assert.equal(calls[1].config.responseMimeType, 'application/json');
  assert.equal(fallbackRes.items.length, 1);

  // Verify Express endpoint maps upstream 502/503 -> 500 and 504 -> 408 so reverse proxies do not swap JSON for HTML
  const sellerUid = '8d547606-7e10-4cdb-a311-77ef001711d1';
  let nextErr = null;
  const app = createApp({
    getAdminClient: () => ({ from: () => ({ select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: { id: sellerUid, is_suspended: false }, error: null }; } }) }),
    resolveAdmin: async () => ({ isAdmin: false }),
    verifyIdToken: async () => ({ uid: sellerUid, isAnonymous: false }),
    scanHandwrittenSheet: async () => { throw nextErr; }
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  try {
    nextErr = Object.assign(new Error('Gemini unavailable'), { status: 503 });
    const r503 = await fetch(`${baseUrl}/api/scan-handwritten-sheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', Origin: baseUrl },
      body: JSON.stringify({ mode: 'sales_order', mimeType: 'image/png', imageBase64: tinyPngBase64 })
    });
    assert.equal(r503.status, 500);
    const j503 = await r503.json();
    assert.equal(j503.error, 'Gemini unavailable');
    assert.equal(j503.upstreamStatus, 503);

    nextErr = Object.assign(new Error('Scan timed out'), { status: 504 });
    const r504 = await fetch(`${baseUrl}/api/scan-handwritten-sheet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok', Origin: baseUrl },
      body: JSON.stringify({ mode: 'sales_order', mimeType: 'image/png', imageBase64: tinyPngBase64 })
    });
    assert.equal(r504.status, 408);
    const j504 = await r504.json();
    assert.equal(j504.error, 'Scan timed out');
    assert.equal(j504.upstreamStatus, 504);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /api/seller/orders and PATCH /api/seller/orders/:orderId/status support manual and handwritten orders and reflect in roi-stats extraOrders', async () => {
  const SELLER_UID = '11111111-1111-4111-8111-111111111111';
  const OTHER_SELLER_UID = '22222222-2222-4222-8222-222222222222';
  const OWNED_LISTING_ID = '33333333-3333-4333-8333-333333333333';
  const OTHER_LISTING_ID = '44444444-4444-4444-8444-444444444444';

  const db = {
    listings: [
      {
        id: OWNED_LISTING_ID,
        seller_id: SELLER_UID,
        part_name: 'فانوس أمامي يمين',
        part_number: '81110-02M00',
        make: 'Toyota',
        model: 'Corolla',
        year: '2018',
        position: 'أمامي يمين',
        price: 3200,
        seller_name: 'متجر الأصلي',
        seller_contact: '01012345678'
      },
      {
        id: OTHER_LISTING_ID,
        seller_id: OTHER_SELLER_UID,
        part_name: 'رفرف',
        make: 'Hyundai',
        model: 'Elantra',
        year: '2019',
        price: 1500
      }
    ],
    seller_profiles: [
      { id: SELLER_UID, store_name: 'متجر الأصلي', phone: '01012345678', is_suspended: false }
    ],
    orders: [],
    seller_leads: [],
    admin_audit_logs: []
  };

  function makeMockAdmin() {
    const queryFor = (tableName) => {
      const state = { filters: [], mode: 'select', insertData: null, orderBy: null, limitVal: null, singleMode: null };
      const builder = {
        select() { return builder; },
        insert(payload) {
          state.mode = 'insert';
          state.insertData = Array.isArray(payload) ? payload : [payload];
          return builder;
        },
        eq(col, val) {
          state.filters.push((r) => String(r?.[col] ?? '') === String(val ?? ''));
          return builder;
        },
        in(col, vals) {
          const set = new Set((vals || []).map((v) => String(v)));
          state.filters.push((r) => set.has(String(r?.[col] ?? '')));
          return builder;
        },
        gte(col, val) {
          state.filters.push((r) => String(r?.[col] ?? '') >= String(val ?? ''));
          return builder;
        },
        lte(col, val) {
          state.filters.push((r) => String(r?.[col] ?? '') <= String(val ?? ''));
          return builder;
        },
        order(col, { ascending = true } = {}) {
          state.orderBy = { col, ascending };
          return builder;
        },
        limit(n) {
          state.limitVal = n;
          return builder;
        },
        maybeSingle() {
          state.singleMode = 'maybeSingle';
          return execute();
        },
        single() {
          state.singleMode = 'single';
          return execute();
        },
        then(resolve, reject) {
          return execute().then(resolve, reject);
        }
      };

      async function execute() {
        const table = db[tableName] || (db[tableName] = []);
        if (state.mode === 'insert') {
          const inserted = state.insertData.map((row) => ({
            id: row.id || `55555555-5555-4555-8555-${String(table.length + 1).padStart(12, '0')}`,
            created_at: row.created_at || new Date().toISOString(),
            updated_at: row.updated_at || new Date().toISOString(),
            ...row
          }));
          table.push(...inserted);
          if (state.singleMode) return { data: inserted[0] || null, error: null };
          return { data: inserted, error: null };
        }
        let rows = table.filter((r) => state.filters.every((fn) => fn(r)));
        if (state.orderBy) {
          const { col, ascending } = state.orderBy;
          rows = [...rows].sort((a, b) => {
            const av = String(a?.[col] || '');
            const bv = String(b?.[col] || '');
            return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (Number.isFinite(state.limitVal)) {
          rows = rows.slice(0, state.limitVal);
        }
        if (state.singleMode === 'single') {
          return { data: rows[0] || null, error: rows[0] ? null : { code: 'PGRST116', message: 'Not found' } };
        }
        if (state.singleMode === 'maybeSingle') {
          return { data: rows[0] || null, error: null };
        }
        return { data: rows, error: null };
      }
      return builder;
    };

    return {
      from: (tableName) => queryFor(tableName),
      auth: {
        admin: {
          async getUserById() {
            return { data: { user: null }, error: null };
          }
        }
      }
    };
  }

  const app = createApp({
    getAdminClient: () => makeMockAdmin(),
    verifyIdToken: async (token) => {
      if (token === 'seller-token') return { uid: SELLER_UID, email: 'seller@souqalasli.com', isAnonymous: false };
      if (token === 'other-token') return { uid: OTHER_SELLER_UID, email: 'other@souqalasli.com', isAnonymous: false };
      throw new Error('Unauthorized');
    },
    resolveAdmin: async () => ({ isAdmin: false, role: null }),
    logger: { info() {}, warn() {}, error() {} }
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Unauthenticated rejected (401) & cross-origin rejected (403)
    const unauth = await fetch(`${baseUrl}/api/seller/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ partName: 'مقص', buyerName: 'عميل', buyerContact: '01012345678' })
    });
    assert.equal(unauth.status, 401);

    const badOrigin = await fetch(`${baseUrl}/api/seller/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token', Origin: 'https://evil.example' },
      body: JSON.stringify({ partName: 'مقص', buyerName: 'عميل', buyerContact: '01012345678' })
    });
    assert.equal(badOrigin.status, 403);

    // 2. Listing owned by another seller rejected (403)
    const foreignListingRes = await fetch(`${baseUrl}/api/seller/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token', Origin: baseUrl },
      body: JSON.stringify({
        listingId: OTHER_LISTING_ID,
        partName: 'رفرف',
        buyerName: 'عميل',
        buyerContact: '01012345678'
      })
    });
    assert.equal(foreignListingRes.status, 403);

    // 3. Linked manual order saves in public.orders table
    const linkedRes = await fetch(`${baseUrl}/api/seller/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token', Origin: baseUrl },
      body: JSON.stringify({
        source: 'manual',
        listingId: OWNED_LISTING_ID,
        quantity: 2,
        buyerName: 'كريم سمير',
        buyerContact: '01099887766',
        governorate: 'القاهرة',
        status: 'accepted'
      })
    });
    assert.equal(linkedRes.status, 201);
    const linkedData = await linkedRes.json();
    assert.equal(linkedData.storedInOrdersTable, true);
    assert.equal(linkedData.order.partName, 'فانوس أمامي يمين');
    assert.equal(linkedData.order.quantity, 2);
    assert.equal(linkedData.order.status, 'accepted');

    // 4. Handwritten sales-order import (no listingId, optional phone) saves to fallback store and surfaces in roi-stats
    const scannedRes = await fetch(`${baseUrl}/api/seller/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token', Origin: baseUrl },
      body: JSON.stringify({
        source: 'handwritten_sheet',
        partName: 'دينامو + سلف',
        quantity: 2,
        listingPrice: 4500,
        buyerName: 'عميل فاتورة ورقية',
        monitoringNotes: 'الضمان: 3 أيام'
      })
    });
    assert.equal(scannedRes.status, 201);
    const scannedData = await scannedRes.json();
    assert.equal(scannedData.storedInOrdersTable, false);
    assert.equal(scannedData.order.partName, 'دينامو + سلف');
    assert.equal(scannedData.order.listingPrice, 4500);

    const roiRes = await fetch(`${baseUrl}/api/seller/roi-stats`, {
      headers: { Authorization: 'Bearer seller-token' }
    });
    assert.equal(roiRes.status, 200);
    const roiData = await roiRes.json();
    assert.ok(Array.isArray(roiData.extraOrders));
    assert.ok(roiData.extraOrders.some((o) => o.id === scannedData.order.id && o.partName === 'دينامو + سلف'));

    // 5. Fallback order status transition enforces ownership and updates state
    const forbiddenStatusRes = await fetch(`${baseUrl}/api/seller/orders/${scannedData.order.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-token', Origin: baseUrl },
      body: JSON.stringify({ status: 'accepted' })
    });
    assert.equal(forbiddenStatusRes.status, 403);

    const patchStatusRes = await fetch(`${baseUrl}/api/seller/orders/${scannedData.order.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer seller-token', Origin: baseUrl },
      body: JSON.stringify({ status: 'delivered' })
    });
    assert.equal(patchStatusRes.status, 200);
    const patched = await patchStatusRes.json();
    assert.equal(patched.order.status, 'delivered');
    assert.equal(patched.order.shippingStatus, 'delivered');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});




