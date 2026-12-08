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
} from '../src/lib/handwritten-sheet-scanner.js';
import {
  HANDWRITTEN_SCAN_FALLBACK_MODEL,
  HANDWRITTEN_SCAN_MODEL,
  scanHandwrittenSheetWithGemini
} from '../src/lib/gemini-handwritten-server.js';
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
    const clientScannerRes = await fetch(`${baseUrl}/src/lib/handwritten-sheet-scanner.js`);
    assert.equal(clientScannerRes.status, 200);
    assert.equal(clientScannerRes.headers.get('cache-control'), 'no-cache');
    const clientUiRes = await fetch(`${baseUrl}/handwritten-sheet-ui.js`);
    assert.equal(clientUiRes.status, 200);
    assert.equal(clientUiRes.headers.get('cache-control'), 'no-cache');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('handwritten scanner modal renders above seller sidebar, separates inventory and sales-order entry points, and seller_dashboard includes collapsible desktop side nav', async () => {
  const [dashboardHtml, importHtml, modalJs, css] = await Promise.all([
    readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8'),
    readFile(new URL('../handwritten-sheet-ui.js', import.meta.url), 'utf8'),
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

  // Products dropdown menu strictly launches inventory mode ("جرد وإضافة مخزون")
  assert.match(dashboardHtml, /id="menu-scan-inventory-btn"[^>]*data-open-handwritten-scanner="inventory"/i);
  assert.match(dashboardHtml, /id="menu-scan-inventory-btn"[\s\S]*?جرد وإضافة مخزون/);
  // Orders screen strictly launches sales_order mode for paper order import
  assert.match(dashboardHtml, /id="orders-scan-handwritten-btn"[^>]*data-open-handwritten-scanner="sales_order"/i);
  assert.match(dashboardHtml, /id="orders-scan-handwritten-btn"[\s\S]*?استيراد طلبات من ورقة بخط اليد/);
  // Import page menu also includes inventory scan and ingests dashboard handoff
  assert.match(importHtml, /data-open-inventory-scanner[\s\S]*?جرد وإضافة مخزون/);
  assert.match(importHtml, /souq_pending_handwritten_inventory_v1/);
  assert.match(dashboardHtml, /onOpenBatchCapture:\s*mode === 'inventory' \? \(\) => batchCapture\.open\(\) : null/);
  assert.match(importHtml, /onOpenBatchCapture:\s*\(\) => batchCapture\.open\(\)/);
  assert.match(modalJs, /data-hws-batch-capture[\s\S]*?تصوير سريع للمخزون/);
  assert.match(modalJs, /data-hws-batch-capture[^>]*\bbg-neutral-800\b[^>]*\btext-white\b/);
  assert.match(css, /\.bg-neutral-800\{[^}]*background-color:/);
  assert.match(modalJs, /batchSection\.hidden = state\.mode !== SCAN_MODES\.INVENTORY/);
  assert.match(modalJs, /window\.confirm\('سيتم فقد بيانات الورقة غير المحفوظة/);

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



