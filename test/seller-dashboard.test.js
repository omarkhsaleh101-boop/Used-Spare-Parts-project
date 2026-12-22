import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext as rawRunInNewContext } from 'node:vm';
const runInNewContext = (code, context, options) => {
  if (context && typeof context === 'object' && !('state' in context)) {
    context.state = context;
  }
  return rawRunInNewContext(code, context, options);
};
import { getOrderPage } from '../src/features/orders/order-pagination.js';
import { formatOrderDate } from '../src/features/orders/order-date.js';
import { getOrderNumber } from '../src/features/orders/order-number.js';
import { escapeHtml } from '../src/shared/lib/html-utils.js';
import { apiUrl } from '../src/shared/lib/api-client.js';
import { formatVehicleDisplay } from '../src/features/listings/vehicle-catalog.js';
import { formatEngineCCLabel } from '../src/data/engineDisplacements.js';
import { getManualCheckoutStatusMeta, getVisualStatusMeta, normalizeVisualStatus, sanitizeInspectionMediaUrl, sanitizeInspectionPhotoList } from '../src/features/orders/order-visual-proof.js';
import { getRealProductPhotos, hasUploadedProductPhoto } from '../src/shared/ui/part-placeholders.js';
import {
  generateProductUuid,
  isInventoryTrackingEnabled,
  isListingAvailable,
  getAvailableListingQuantity,
  buildListingDocument,
  mapListingRowToClient
} from '../supabase-client.js';
import {
  BULK_ACTIONS,
  getSelectionState,
  planBulkListingAction,
  applyBulkActionLocally
} from '../src/features/seller/bulk-inventory-actions.js';

const dashboardModuleFiles = [
  'index.js',
  'first-steps.js',
  'manual-order-modal.js',
  'orders-tab.js',
  'inventory-table.js',
  'visual-proof-dialog.js'
];
const dashboardParts = await Promise.all([
  readFile(new URL('../seller_dashboard/code.html', import.meta.url), 'utf8'),
  ...dashboardModuleFiles.map(name => readFile(new URL(`../src/features/seller/dashboard/${name}`, import.meta.url), 'utf8'))
]);
const html = dashboardParts.join('\n');
const identityFunction = html.match(/  async function loadSellerIdentity\(seller\) \{[\s\S]*?\n  \}/)?.[0];
assert.ok(identityFunction, 'seller identity loader exists');

test('seller proof save preserves package drafts, restores saved size, and reports failures visibly', async () => {
  const render = html.match(/  function renderVisualLinksDialogContent\(order, linkData,[\s\S]*?\n  \}/)?.[0];
  const sync = html.match(/  function syncSellerVisualSaveState\(\) \{[\s\S]*?\n  \}/)?.[0];
  const feedback = html.match(/  function setVisualLinksFeedback\(msg,[\s\S]*?\n  \}/)?.[0];
  const save = html.match(/  visualSaveBtn\?\.addEventListener\('click', async \(\) => \{[\s\S]*?\n  \}\);/)?.[0];
  const change = html.match(/  document\.getElementById\('seller-demo-package-size'\)\?\.addEventListener\('change', event => \{[\s\S]*?\n  \}\);/)?.[0];
  assert.ok(render && sync && feedback && save && change);
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', disabled: false, handlers: {}, scrolls: 0,
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(event, handler) { this.handlers[event] = handler; },
      scrollIntoView() { this.scrolls++; },
      focus() { this.focused = true; }
    });
    return elements.get(id);
  };
  const photos = ['https://example.test/one.jpg', 'https://example.test/two.jpg'];
  const order = { id: 'one', inspectionPhotos: [] };
  const requests = [];
  let fail = false;
  const ctx = {
    document: { getElementById: element },
    window: { location: { origin: 'https://example.test' } },
    getOrderNumber: () => 'ORDER-1', getVisualStatusMeta, sanitizeInspectionMediaUrl, sanitizeInspectionPhotoList,
    modalDraftPhotos: photos, modalDraftVideoUrl: '', modalDraftPackageSize: '',
    modalSavedPhotosSet: new Set(), modalHasUnsavedChanges: true, modalIsSaving: false, modalIsUploading: false,
    activeVisualLinksOrderId: 'one', activeVisualLinksData: { orderId: 'one', demo: { enabled: true, packageSize: null } },
    sellerOrders: [order], visualMetaByOrderId: {}, dismissedKeepPromptOrderIds: new Set(),
    MIN_INSPECTION_PHOTOS: 2, MAX_INSPECTION_PHOTOS: 4,
    visualSaveBtn: element('save'), visualSaveBtnLabel: element('save-label'),
    visualPhotoCountEl: element('count'), visualRequirementHintEl: element('hint'), visualBuyerSection: element('buyer'),
    getSelectedKeepPhotosScope: () => 'none', syncKeepPhotosPromptVisibility() {}, renderOrders() {}, showToast() {},
    apiUrl,
    ensureSellerVisualCaptureSession: async () => ({ workerToken: 'worker' }),
    fetch: async (_url, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      if (fail) return { ok: false, json: async () => ({ error: 'تعذر حفظ المعاينة' }) };
      return { ok: true, json: async () => ({
        order: { inspectionPhotos: body.photos, visualStatus: 'pending_buyer_approval' },
        demo: { enabled: true, packageSize: body.packageSize }
      }) };
    }
  };
  runInNewContext(`${render}\n${sync}\n${feedback}\n${save}\n${change}
    function renderVisualLinksMediaOnly() { syncSellerVisualSaveState(); }`, ctx);
  await element('save').handlers.click();
  assert.equal(requests.length, 0);
  assert.equal(element('seller-demo-package-size').focused, true);
  assert.match(element('seller-visual-links-feedback').textContent, /اختر حجم الطرد/);
  assert.ok(element('seller-visual-links-feedback').scrolls > 0);

  const priceHandlers = html.match(/  const handleSellerOrderPriceChange =[\s\S]*?addEventListener\('change', handleSellerOrderPriceChange\);/)?.[0];
  assert.ok(priceHandlers, 'price change listeners exist');
  assert.match(html, /<details id="seller-visual-media-section"[\s\S]*?<h4[^>]*>صور القطعة وابعتها للمشتري<\/h4>[\s\S]*?id="seller-visual-save-btn"[\s\S]*?<\/details>[\s\S]*?id="seller-visual-links-feedback"[\s\S]*?id="seller-visual-buyer-section"/, 'buyer send section and feedback sit outside collapsible capture details');

  element('seller-visual-media-section').open = true;
  runInNewContext(priceHandlers, ctx);

  element('seller-demo-package-size').handlers.change({ target: { value: 'medium' } });
  runInNewContext('renderVisualLinksDialogContent(sellerOrders[0], activeVisualLinksData, { preserveDraft: true });', ctx);
  assert.equal(element('seller-demo-package-size').value, 'medium', 'refresh must not discard the selected size');
  await element('save').handlers.click();
  assert.equal(requests[0].packageSize, 'medium');
  assert.equal(ctx.activeVisualLinksData.demo.packageSize, 'medium');
  assert.equal(element('seller-demo-package-size').value, 'medium', 'successful save must not restore stale size');
  assert.equal(element('seller-demo-package-size').disabled, false);
  assert.equal(ctx.modalHasUnsavedChanges, false);
  assert.equal(element('seller-visual-media-section').open, false, 'capture section collapses immediately after successful save');
  assert.equal(element('save').disabled, true, 'save button becomes inactive immediately after successful save');
  assert.deepEqual(Array.from(ctx.modalSavedPhotosSet), photos);
  ctx.modalDraftPackageSize = '';
  runInNewContext('renderVisualLinksDialogContent(sellerOrders[0], activeVisualLinksData);', ctx);
  assert.equal(element('seller-demo-package-size').value, 'medium', 'reopen restores saved size');
  assert.equal(element('save').disabled, true, 'save button stays inactive when nothing changed');

  // Re-expanding capture section keeps save disabled until images, price, or package change
  element('seller-visual-media-section').open = true;
  element('seller-order-price-input').value = '1750';
  element('seller-order-price-input').handlers.input();
  assert.equal(element('save').disabled, false, 'changing order price enables save button');
  element('seller-order-price-input').value = '';
  element('seller-order-price-input').handlers.input();
  assert.equal(element('save').disabled, true, 'clearing unsaved price disables save button again');

  element('seller-order-price-input').value = '1750';
  element('seller-order-price-input').handlers.input();
  assert.equal(element('save').disabled, false);
  await element('save').handlers.click();
  assert.equal(element('seller-visual-media-section').open, false, 'saving new price collapses capture section again');
  assert.equal(element('save').disabled, true, 'saving new price disables save button again');
  assert.equal(order.listingPrice, 1750);

  // Changing back to same saved price keeps save inactive; changing images activates save
  element('seller-order-price-input').value = '1750';
  element('seller-order-price-input').handlers.input();
  assert.equal(element('save').disabled, true);
  ctx.modalDraftPhotos.push('https://example.test/three.jpg');
  runInNewContext('syncSellerVisualSaveState();', ctx);
  assert.equal(element('save').disabled, false, 'adding an image enables save button');
  ctx.modalDraftPhotos.pop();
  runInNewContext('syncSellerVisualSaveState();', ctx);
  assert.equal(element('save').disabled, true, 'reverting image edit disables save button again');

  element('seller-visual-media-section').open = true;
  element('seller-demo-package-size').handlers.change({ target: { value: 'large' } });
  assert.equal(element('save').disabled, false, 'package-only changes enable save');
  fail = true;
  await element('save').handlers.click();
  assert.equal(ctx.modalHasUnsavedChanges, true, 'failed saves retain drafts for retry');
  assert.equal(ctx.modalDraftPackageSize, 'large');
  assert.equal(element('seller-visual-media-section').open, true, 'failed saves do not collapse capture section');
  assert.match(element('seller-visual-links-feedback').textContent, /تعذر حفظ المعاينة/);
  fail = false;
  await element('save').handlers.click();
  assert.equal(ctx.activeVisualLinksData.demo.packageSize, 'large');
  assert.equal(ctx.modalHasUnsavedChanges, false);
  assert.equal(element('seller-visual-media-section').open, false, 'retry success collapses capture section');
  assert.equal(element('save').disabled, true, 'retry success deactivates save button');
});

test('media queue shows actionable requests newest first and escapes order details', () => {
  const render = html.match(/  function renderMediaQueue\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(render);
  const elements = Object.fromEntries(['seller-media-queue', 'seller-media-queue-title', 'seller-media-queue-hint', 'seller-media-queue-list'].map(id => [id, {
    textContent: '', innerHTML: '', hidden: false,
    classList: { toggle(_name, hidden) { elements[id].hidden = hidden; } }
  }]));
  const orders = [
    { id: 'old', status: 'pending', visualStatus: 'awaiting_capture', partName: '<فلتر>', listingMake: 'Toyota', listingModel: 'Corolla', listingYear: '2020', listingEngineCC: '1600', createdAt: '2026-01-01' },
    { id: 'new', status: 'accepted', visualStatus: 'reshoot_requested', partName: 'باب', createdAt: '2025-01-01', buyerDecisionAt: '2026-02-01' },
    { id: 'done', status: 'accepted', visualStatus: 'pending_buyer_approval' },
    { id: 'cancelled', status: 'cancelled', visualStatus: 'awaiting_capture' },
    { id: 'delivered', status: 'delivered', visualStatus: 'reshoot_requested' }
  ];
  const ctx = { document: { getElementById: id => elements[id], documentElement: { lang: 'ar' } },
    sellerOrders: orders, formatVehicleDisplay, formatEngineCCLabel, normalizeVisualStatus, escapeHtml };
  runInNewContext(render + '; renderMediaQueue();', ctx);
  assert.equal(elements['seller-media-queue'].hidden, false);
  assert.equal(elements['seller-media-queue-title'].textContent, 'طلبات صور بانتظار الرد (2)');
  const output = elements['seller-media-queue-list'].innerHTML;
  assert.ok(output.indexOf('data-queue-capture="new"') < output.indexOf('data-queue-capture="old"'));
  assert.match(output, /&lt;فلتر&gt;/);
  assert.match(output, /تويوتا/);
  assert.match(output, /كورولا/);
  assert.match(output, /1600 CC/);
  assert.doesNotMatch(output, /data-queue-capture="(?:done|cancelled|delivered)"/);
  assert.deepEqual(orders.map(order => order.id), ['old', 'new', 'done', 'cancelled', 'delivered']);
  ctx.sellerOrders = [];
  runInNewContext(render + '; renderMediaQueue();', ctx);
  assert.equal(elements['seller-media-queue'].hidden, true);
});

test('media queue allows cancelling individual or all photo requests and dismissing the banner', async () => {
  const block = html.match(/  let queueCaptureOrderId = '';[\s\S]*?(?=  function setVisualLinksFeedback)/)?.[0];
  assert.ok(block, 'media queue management block exists');

  const createEl = () => {
    const el = {
      textContent: '', innerHTML: '', hidden: false, disabled: false, open: false,
      handlers: {}, attrs: {}, children: [],
      classList: {
        _set: new Set(),
        toggle(name, force) {
          if (force === undefined) {
            if (this._set.has(name)) this._set.delete(name);
            else this._set.add(name);
          } else if (force) this._set.add(name);
          else this._set.delete(name);
          if (name === 'hidden') el.hidden = this._set.has('hidden');
        },
        add(name) { this._set.add(name); if (name === 'hidden') el.hidden = true; },
        remove(name) { this._set.delete(name); if (name === 'hidden') el.hidden = false; }
      },
      setAttribute(name, val) { this.attrs[name] = String(val); },
      getAttribute(name) { return this.attrs[name] ?? null; },
      addEventListener(event, handler) { this.handlers[event] = handler; },
      querySelector(sel) { return sel === 'form' ? formEl : null; },
      showModal() { this.open = true; },
      close() { this.open = false; }
    };
    return el;
  };
  const formEl = createEl();
  const ids = [
    'seller-media-queue', 'seller-media-queue-title', 'seller-media-queue-hint',
    'seller-media-queue-list', 'seller-media-queue-cancel-all', 'seller-media-queue-dismiss',
    'seller-media-queue-confirmation', 'seller-media-queue-confirmation-title',
    'seller-media-queue-confirmation-message', 'seller-media-queue-confirm-cancel',
    'seller-media-queue-confirm-submit'
  ];
  const elements = Object.fromEntries(ids.map(id => [id, createEl()]));
  const storage = new Map();
  const toasts = [];
  const fetchCalls = [];
  let renderOrdersCount = 0;
  let badgeSyncCount = 0;

  const orders = [
    { id: 'ord-1', status: 'pending', visualStatus: 'awaiting_capture', partName: 'باب أمامي', createdAt: '2026-01-01' },
    { id: 'ord-2', status: 'accepted', visualStatus: 'reshoot_requested', partName: 'فانوس خلفي', createdAt: '2026-01-02' }
  ];

  const ctx = {
    document: {
      getElementById: id => elements[id] || null,
      querySelectorAll: () => [],
      documentElement: { lang: 'ar' }
    },
    sessionStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, val) => storage.set(key, String(val))
    },
    supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'tok-123' } } }) } },
    apiUrl,
    fetch: async (url, opts) => {
      fetchCalls.push({ url, method: opts.method, headers: opts.headers });
      return { ok: true, json: async () => ({ order: { visualUpdatedAt: '2026-12-12T10:00:00Z' } }) };
    },
    sellerOrders: orders,
    visualMetaByOrderId: {},
    modalIsUploading: false,
    modalIsSaving: false,
    formatVehicleDisplay,
    formatEngineCCLabel,
    normalizeVisualStatus,
    escapeHtml,
    renderOrders: () => { renderOrdersCount += 1; },
    syncPendingNotificationsBadges: () => { badgeSyncCount += 1; },
    showToast: (msg, type) => toasts.push({ msg, type })
  };

  runInNewContext(`${block}\nrenderMediaQueue();`, ctx);

  assert.equal(elements['seller-media-queue'].hidden, false);
  assert.equal(elements['seller-media-queue-cancel-all'].hidden, false, 'Cancel all button shows when multiple requests exist');
  assert.match(elements['seller-media-queue-list'].innerHTML, /data-queue-cancel="ord-1"/);
  assert.match(elements['seller-media-queue-list'].innerHTML, /data-queue-cancel="ord-2"/);

  // Dismissing the banner hides it without cancelling the orders
  elements['seller-media-queue'].handlers.click({
    target: {
      closest(sel) {
        return sel === '#seller-media-queue-dismiss' ? elements['seller-media-queue-dismiss'] : null;
      }
    }
  });
  assert.equal(elements['seller-media-queue'].hidden, true);
  assert.equal(orders[0].visualStatus, 'awaiting_capture');
  assert.equal(fetchCalls.length, 0);

  // Re-rendering still keeps the banner hidden for dismissed requests, until a new request arrives
  runInNewContext('renderMediaQueue();', ctx);
  assert.equal(elements['seller-media-queue'].hidden, true);
  orders.push({ id: 'ord-3', status: 'pending', visualStatus: 'awaiting_capture', partName: 'مرآة', createdAt: '2026-01-03' });
  runInNewContext('renderMediaQueue();', ctx);
  assert.equal(elements['seller-media-queue'].hidden, false, 'New photo request surfaces the banner again');

  // Cancelling a single photo request opens confirmation modal and persists cancellation
  elements['seller-media-queue'].handlers.click({
    target: {
      closest(sel) {
        return sel === 'button[data-queue-cancel]' ? { getAttribute: () => 'ord-1' } : null;
      }
    }
  });
  assert.equal(elements['seller-media-queue-confirmation'].open, true);
  await formEl.handlers.submit({ preventDefault() {} });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/seller/orders/ord-1/cancel-visual-request');
  assert.equal(orders[0].visualStatus, 'cancelled_by_seller');
  assert.equal(orders[0].status, 'pending', 'Underlying order status remains intact');
  assert.equal(ctx.visualMetaByOrderId['ord-1'].visualStatus, 'cancelled_by_seller');
  assert.equal(elements['seller-media-queue-confirmation'].open, false);
  assert.ok(renderOrdersCount >= 1);
  assert.ok(badgeSyncCount >= 1);
  assert.equal(toasts.at(-1).type, 'success');

  // Cancelling all remaining pending requests removes the banner
  elements['seller-media-queue'].handlers.click({
    target: {
      closest(sel) {
        return sel === '#seller-media-queue-cancel-all' ? elements['seller-media-queue-cancel-all'] : null;
      }
    }
  });
  assert.equal(elements['seller-media-queue-confirmation'].open, true);
  await formEl.handlers.submit({ preventDefault() {} });
  assert.equal(orders[1].visualStatus, 'cancelled_by_seller');
  assert.equal(orders[2].visualStatus, 'cancelled_by_seller');
  assert.equal(elements['seller-media-queue'].hidden, true);
});

test('media queue capture opens the existing rear camera synchronously', () => {
  const handler = html.match(/  document\.getElementById\('seller-media-queue'\)\?\.addEventListener\('click', event => \{[\s\S]*?\n  \}\);/)?.[0];
  assert.ok(handler);
  assert.match(html, /id="seller-visual-photo-camera"[^>]*accept="image\/\*"[^>]*capture="environment"/);
  const calls = [];
  let click;
  const ctx = {
    document: { getElementById: () => ({ addEventListener: (_event, fn) => { click = fn; } }) },
    modalIsUploading: false, modalIsSaving: false, queueCaptureOrderId: '',
    sellerOrders: [{ id: 'one' }], visualLinksDialog: {},
    openVisualLinksDialog: id => { calls.push(`dialog:${id}`); return new Promise(() => {}); },
    visualPhotoCameraInput: { click: () => calls.push('camera') }
  };
  runInNewContext(handler, ctx);
  click({ target: { closest: () => ({ getAttribute: () => 'one' }) } });
  assert.deepEqual(calls, ['dialog:one', 'camera']);
  assert.equal(ctx.queueCaptureOrderId, 'one');
});

test('a full reshoot replaces the draft only after a new camera photo is selected', () => {
  const handler = html.match(/  visualPhotoCameraInput\?\.addEventListener\('change', \(e\) => \{[\s\S]*?\n  \}\);/)?.[0];
  assert.ok(handler);
  let change;
  const ctx = {
    visualPhotoCameraInput: { addEventListener: (_event, fn) => { change = fn; } },
    sellerOrders: [{ id: 'one', visualStatus: 'reshoot_requested' }],
    queueCaptureOrderId: 'one', activeVisualLinksOrderId: 'one',
    modalDraftPhotos: ['1', '2', '3', '4'], modalDraftVideoUrl: 'video',
    modalHasUnsavedChanges: false, MAX_INSPECTION_PHOTOS: 4,
    renderVisualLinksMediaOnly() {}, handleSellerSelectedPhotos() {}
  };
  runInNewContext(handler, ctx);
  change({ target: { files: [], value: '' } });
  assert.equal(ctx.modalDraftPhotos.length, 4);
  ctx.queueCaptureOrderId = 'one';
  change({ target: { files: [{}], value: 'photo' } });
  assert.equal(ctx.modalDraftPhotos.length, 0);
  assert.equal(ctx.modalDraftVideoUrl, '');
  assert.equal(ctx.modalHasUnsavedChanges, true);
});

test('missing photo filter excludes real photos but includes legacy placeholders', () => {
  const filter = html.match(/  function getFilteredListings\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(filter);
  const ctx = {
    document: { getElementById: () => null },
    allListings: [
      { id: 'empty', photoUrls: [] },
      { id: 'placeholder', photoUrls: ['https://placehold.co/100'] },
      { id: 'photo', photoUrls: ['https://example.com/photo.jpg'] }
    ],
    currentStatusFilter: 'missing-photo',
    isItemAvailable: () => true,
    hasUploadedProductPhoto
  };
  const filtered = runInNewContext(filter + '; getFilteredListings();', ctx);
  assert.deepEqual(Array.from(filtered, item => item.id), ['empty', 'placeholder']);
});

test('photo updates preserve real photos and reject a concurrent listing change', async () => {
  const source = await readFile(new URL('../src/features/listings/listings-api.js', import.meta.url), 'utf8');
  const addPhoto = source.match(/export async function addListingPhotoIfUnchanged\(id, photoUrl\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(addPhoto);
  let written;
  let conflict = false;
  const filters = [];
  const supabase = { from: () => {
    const query = {
      select: () => query,
      eq: (field, value) => { filters.push([field, value]); return query; },
      update: value => { written = value; return query; },
      maybeSingle: async () => written
        ? { data: conflict ? null : { photo_urls: written.photo_urls, updated_at: 'next' }, error: null }
        : { data: { photo_urls: ['https://example.com/old.jpg', 'https://placehold.co/100'], updated_at: 'previous' }, error: null }
    };
    return query;
  } };
  const ctx = { supabase, ensureSellerAuth: async () => ({ uid: 'seller' }),
    runDbOperation: async fn => fn(), DEFAULT_TIMEOUTS: { dbReadMs: 1, dbWriteMs: 1 },
    getRealProductPhotos, invalidateApprovedListingsCache() {}, mapSupabaseError: error => error };
  const add = runInNewContext(`(${addPhoto.replace('export ', '')})`, ctx);
  const result = await add('listing', 'https://example.com/new.jpg');
  assert.deepEqual(Array.from(result.photoUrls), ['https://example.com/old.jpg', 'https://example.com/new.jpg']);
  assert.ok(filters.some(([field, value]) => field === 'updated_at' && value === 'previous'));
  written = null;
  conflict = true;
  await assert.rejects(add('listing', 'https://example.com/new.jpg'), /تغيرت صور القطعة/);
});

test('bulk inventory photo assignment keeps only failed uploads for retry', async () => {
  const source = html.match(/  const inventoryPhotoCamera = [\s\S]*?(?=  \/\/ Event Delegation on Table)/)?.[0];
  assert.ok(source);
  const elements = Object.fromEntries([
    'inventory-photo-camera', 'inventory-photo-bulk-input', 'inventory-photo-dropzone',
    'inventory-photo-assignments', 'inventory-photo-save', 'inventory-photo-feedback'
  ].map(id => [id, {
    handlers: {}, innerHTML: '', textContent: '', disabled: false,
    classList: { toggle() {} },
    addEventListener(event, handler) { this.handlers[event] = handler; }
  }]));
  const calls = [];
  const ctx = {
    document: { getElementById: id => elements[id] },
    allListings: [{ id: 'one', partName: 'باب', photoUrls: [] }, { id: 'two', partName: 'مراية', photoUrls: [] }],
    URL: { createObjectURL: file => `blob:${file.name}`, revokeObjectURL: url => calls.push(`revoke:${url}`) },
    escapeHtml, formatVehicleDisplay, getRealProductPhotos,
    uploadListingPhoto: async file => {
      calls.push(`upload:${file.name}`);
      if (file.name === 'bad') throw new Error('upload failed');
      return 'https://example.com/photo.jpg';
    },
    addListingPhotoIfUnchanged: async (id, url) => ({ photoUrls: [url], updatedAt: 'now' }),
    updateKPIs() {}, renderTable() {}, showToast() {}, console: { error() {} }
  };
  runInNewContext(source, ctx);
  elements['inventory-photo-bulk-input'].handlers.change({ target: { files: [{ name: 'good' }, { name: 'bad' }], value: 'files' } });
  elements['inventory-photo-assignments'].handlers.change({ target: { dataset: { photoAssignment: '0' }, value: 'one' } });
  elements['inventory-photo-assignments'].handlers.change({ target: { dataset: { photoAssignment: '1' }, value: 'two' } });
  await elements['inventory-photo-save'].handlers.click();
  assert.deepEqual(calls, ['upload:good', 'revoke:blob:good', 'upload:bad']);
  assert.match(elements['inventory-photo-assignments'].innerHTML, /upload failed/);
  assert.doesNotMatch(elements['inventory-photo-assignments'].innerHTML, /blob:good/);
  assert.equal(ctx.allListings[0].photoUrls[0], 'https://example.com/photo.jpg');
});

async function loadIdentity(user, getProfile) {
  const elements = Object.fromEntries(
    ['seller-welcome-name', 'seller-store-name', 'seller-store-address', 'seller-profile-error']
      .map(id => [id, {
        textContent: '',
        attributes: new Set(),
        classList: { removed: [], remove(name) { this.removed.push(name); } },
        setAttribute(name) { this.attributes.add(name); }
      }])
  );
  const errors = [];
  const loader = runInNewContext(`(${identityFunction})`, {
    document: { getElementById: id => elements[id] },
    getSellerProfile: getProfile,
    console: { error: (...args) => errors.push(args) }
  });
  await loader(user);
  return { elements, errors };
}

test('seller identity comes from the seller profile without translating personal data', async () => {
  let requestedUid;
  const { elements } = await loadIdentity({ uid: 'seller-1', displayName: 'Account name' }, async uid => {
    requestedUid = uid;
    return { sellerName: 'Seller Name', storeName: 'Store Name', address: 'Store Address' };
  });
  assert.equal(requestedUid, 'seller-1');
  assert.equal(elements['seller-welcome-name'].textContent, ' Seller Name');
  assert.equal(elements['seller-store-name'].textContent, 'Store Name');
  assert.ok(elements['seller-store-name'].attributes.has('data-preserve-language'));
  assert.equal(elements['seller-store-address'].textContent, 'Store Address');
});

test('missing profiles use the account name and anonymous users do not fetch profiles', async () => {
  const missing = await loadIdentity({ uid: 'seller-1', displayName: 'Account name' }, async () => null);
  assert.equal(missing.elements['seller-welcome-name'].textContent, ' Account name');
  assert.equal(missing.elements['seller-store-name'].textContent, '');
  const anonymous = await loadIdentity({ uid: 'anonymous', isAnonymous: true }, () => {
    throw new Error('anonymous users must not fetch profiles');
  });
  assert.equal(anonymous.errors.length, 0);
});

test('profile errors are logged and surfaced without inventing a store name', async () => {
  const { elements, errors } = await loadIdentity(
    { uid: 'seller-1', displayName: 'Account name' },
    async () => { throw new Error('profile unavailable'); }
  );
  assert.equal(elements['seller-welcome-name'].textContent, ' Account name');
  assert.equal(elements['seller-store-name'].textContent, '');
  assert.deepEqual(elements['seller-profile-error'].classList.removed, ['hidden']);
  assert.equal(errors.length, 1);
});

test('generateProductUuid creates unique valid PostgreSQL UUIDs', () => {
  const id1 = generateProductUuid();
  const id2 = generateProductUuid();
  assert.notEqual(id1, id2);
  assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.match(id2, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test('renderOrders renders responsive mobile cards and desktop table with full details and action buttons', () => {
  const renderOrdersFunction = html.match(/  function renderOrders\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(renderOrdersFunction, 'renderOrders function exists');

  const elements = {};
  const getElem = id => elements[id] || (elements[id] = {
    textContent: '',
    innerHTML: '',
    classList: { toggle() {}, add() {}, remove() {} },
    disabled: false
  });

  const orders = [
    {
      id: 'ord-pending',
      orderNumber: 'ORD-TEST-261107-12345',
      listingId: 'list-1',
      partName: 'مساعدين أمامية تويوتا',
      listingMake: 'تويوتا',
      listingModel: 'كورولا',
      listingYear: '2020',
      quantity: 2,
      buyerName: 'أحمد محمود',
      buyerContact: '01012345678',
      status: 'pending',
      createdAt: '2026-11-06T10:00:00.000Z'
    },
    {
      id: 'ord-accepted',
      listingId: 'list-2',
      partName: 'كباس تكييف هيونداي',
      listingMake: 'هيونداي',
      listingModel: 'إلنترا',
      listingYear: '2019',
      quantity: 1,
      buyerName: 'سارة علي',
      buyerContact: '01198765432',
      status: 'accepted',
      createdAt: '2026-11-06T11:00:00.000Z'
    }
  ];

  const ctx = {
    document: {
      getElementById: getElem,
      documentElement: { lang: 'ar' }
    },
    sellerOrders: orders,
    ordersPage: 1,
    getOrderPage,
    formatOrderDate,
    getOrderNumber,
    getManualCheckoutStatusMeta,
    escapeHtml
  };

  runInNewContext(renderOrdersFunction + '; renderOrders();', ctx);
  const htmlOutput = elements['seller-orders-list'].innerHTML;

  // Verify responsive structure: mobile card container and desktop table container
  assert.ok(htmlOutput.includes('class="block lg:hidden divide-y divide-outline-variant"'), 'mobile container exists');
  assert.ok(htmlOutput.includes('class="hidden lg:block overflow-x-auto"'), 'desktop container exists');

  // Verify mobile view renders cards with part info, vehicle compatibility, quantity, buyer info, and call link
  assert.ok(htmlOutput.includes('href="/product_info_page?id=list-1"'), 'part link exists');
  assert.ok(htmlOutput.includes('مساعدين أمامية تويوتا'), 'part name exists');
  assert.ok(htmlOutput.includes('تويوتا كورولا 2020'), 'vehicle info exists');
  assert.ok(htmlOutput.includes('2 قطعة'), 'quantity badge exists');
  assert.ok(htmlOutput.includes('أحمد محمود'), 'buyer name exists');
  assert.ok(htmlOutput.includes('href="tel:01012345678"'), 'buyer direct call button exists');

  // Verify pending order action buttons (accept & cancel) are present in mobile card without horizontal scroll
  assert.ok(htmlOutput.includes('data-order-action="accepted" data-id="ord-pending"'), 'accept button on pending order exists');
  assert.ok(htmlOutput.includes('data-order-action="cancelled" data-id="ord-pending"'), 'cancel button on pending order exists');

  // Verify order number renders in both mobile cards and desktop table
  assert.ok(htmlOutput.includes('رقم الطلب'), 'order number header or label exists');
  assert.ok(htmlOutput.includes('ORD-TEST-261107-12345'), 'explicit order number renders in view');
  assert.ok(htmlOutput.includes('ORD-EPTED'), 'fallback order number for legacy order renders');

  // Verify accepted order action buttons (mark shipped & cancel)
  assert.ok(htmlOutput.includes('data-order-action="shipped" data-id="ord-accepted"'), 'mark shipped button on accepted order exists');
  assert.ok(!htmlOutput.includes('data-order-action="delivered" data-id="ord-accepted"'), 'delivery confirmation waits until the order is shipped');
  assert.ok(htmlOutput.includes('data-order-action="cancelled" data-id="ord-accepted"'), 'cancel button on accepted order exists');
  orders[1].shippingStatus = 'in_transit';
  runInNewContext('renderOrders();', ctx);
  assert.ok(elements['seller-orders-list'].innerHTML.includes('data-order-action="delivered" data-id="ord-accepted"'), 'confirm delivery button appears after shipping');
  orders[1].shippingStatus = '';
  orders[1].manualCheckout = { enabled: true, paidAt: '2026-12-08T12:00:00Z' };
  runInNewContext('renderOrders();', ctx);
  assert.match(elements['seller-orders-list'].innerHTML, /مدفوع/);
  orders[1].manualCheckout.shipmentStartedAt = '2026-12-08T12:01:00Z';
  runInNewContext('renderOrders();', ctx);
  assert.match(elements['seller-orders-list'].innerHTML, /تم الشحن/);

  // Once seller captures photos/price/package and sends to buyer, remove green قبول وتصوير and show sent summary
  orders[0].inspectionPhotos = ['https://example.test/p1.jpg', 'https://example.test/p2.jpg'];
  orders[0].listingPrice = 1450;
  orders[0].packageSize = 'medium';
  orders[0].visualStatus = 'pending_buyer_approval';
  runInNewContext('renderOrders();', ctx);
  const sentHtml = elements['seller-orders-list'].innerHTML;
  assert.equal(sentHtml.includes('data-order-action="accepted" data-id="ord-pending"'), false, 'must remove misleading accept-and-capture button once proof is sent');
  assert.equal(sentHtml.includes('قبول وتصوير'), false, 'must remove قبول وتصوير text once proof is sent');
  assert.ok(sentHtml.includes('photo_library'), 'renders icon showing media was sent');
  assert.ok(sentHtml.includes('تم الإرسال: صورتين · 1,450 ج.م · طرد متوسط'), 'renders text summary of what seller sent to buyer');
  assert.ok(sentHtml.includes('data-open-visual-links="ord-pending"'), 'allows seller to click summary to view sent proof');
});

test('per-seller inventory tracking can be disabled (default) or enabled per seller', async () => {
  const sellerUuid = generateProductUuid();

  // Seller with inventory disabled (default): product is available until manually marked isAvailable: false, even if quantity is 0
  const untrackBuilt = buildListingDocument(
    { partName: 'فتيس', price: 5000, quantity: 0, reservedQuantity: 0, isAvailable: true, trackInventory: false },
    sellerUuid
  );
  const untrackItem = mapListingRowToClient(untrackBuilt.row);
  assert.equal(untrackItem.trackInventory, false);
  assert.equal(isInventoryTrackingEnabled(untrackItem), false);
  assert.equal(isListingAvailable(untrackItem), true);
  assert.ok(getAvailableListingQuantity(untrackItem) > 0);

  // When manually marked unavailable, it becomes unavailable
  const manuallyUnavailable = { ...untrackItem, isAvailable: false };
  assert.equal(isListingAvailable(manuallyUnavailable), false);
  assert.equal(getAvailableListingQuantity(manuallyUnavailable), 0);

  // Seller with inventory enabled: availability depends on quantity - reservedQuantity > 0
  const trackedBuilt = buildListingDocument(
    { partName: 'كمبروسر', price: 3000, quantity: 2, reservedQuantity: 2, isAvailable: true, trackInventory: true },
    sellerUuid
  );
  const trackedItem = mapListingRowToClient(trackedBuilt.row);
  assert.equal(trackedItem.trackInventory, true);
  assert.equal(isInventoryTrackingEnabled(trackedItem), true);
  assert.equal(isListingAvailable(trackedItem), false);
  assert.equal(getAvailableListingQuantity(trackedItem), 0);

  const trackedInStock = { ...trackedItem, reservedQuantity: 1, isAvailable: true };
  assert.equal(isListingAvailable(trackedInStock), true);
  assert.equal(getAvailableListingQuantity(trackedInStock), 1);

  // Verify seller_account and seller_dashboard have the inventory tracking toggle controls
  const sellerAccountHtml = await readFile(new URL('../seller_account/code.html', import.meta.url), 'utf8');
  assert.ok(sellerAccountHtml.includes('id="seller-profile-track-inventory"'), 'seller account has trackInventory checkbox');
  assert.ok(html.includes('id="seller-track-inventory-toggle"'), 'seller dashboard has trackInventory toggle');
});

test('bulk-inventory-actions plans and applies confirm, unconfirm, availability toggles, and delete accurately', () => {
  const sampleListings = [
    { id: 'p1', partName: 'اسكترا', status: 'pending', isAvailable: true, quantity: 3, reservedQuantity: 0, trackInventory: true },
    { id: 'p2', partName: 'كباس تكييف', status: 'pending', isAvailable: false, quantity: 0, reservedQuantity: 0, trackInventory: true },
    { id: 'p3', partName: 'فانوس أمامي', status: 'approved', isAvailable: true, quantity: 2, reservedQuantity: 0, trackInventory: false }
  ];

  // Selection state calculation (partial & full)
  const partialState = getSelectionState(['p1', 'p2', 'p3'], new Set(['p1', 'p3']));
  assert.equal(partialState.totalSelectedCount, 2);
  assert.equal(partialState.allVisibleSelected, false);
  assert.equal(partialState.someVisibleSelected, true);

  const fullState = getSelectionState(['p1', 'p2', 'p3'], new Set(['p1', 'p2', 'p3']));
  assert.equal(fullState.allVisibleSelected, true);
  assert.equal(fullState.someVisibleSelected, false);

  // Confirm all (respects per-item inventory tracking for p2 with 0 stock)
  const confirmPlan = planBulkListingAction({
    action: BULK_ACTIONS.CONFIRM,
    listings: sampleListings,
    selectedIds: ['p1', 'p2'],
    trackInventory: true
  });
  assert.equal(confirmPlan.selectedCount, 2);
  assert.equal(confirmPlan.batches.length, 2);
  assert.deepEqual(confirmPlan.batches[0], { ids: ['p1'], updates: { status: 'approved', isAvailable: true } });
  assert.deepEqual(confirmPlan.batches[1], { ids: ['p2'], updates: { status: 'approved', isAvailable: false } });
  const afterConfirm = applyBulkActionLocally(sampleListings, confirmPlan);
  assert.equal(afterConfirm.find(x => x.id === 'p1').status, 'approved');
  assert.equal(afterConfirm.find(x => x.id === 'p1').isAvailable, true);
  assert.equal(afterConfirm.find(x => x.id === 'p2').status, 'approved');
  assert.equal(afterConfirm.find(x => x.id === 'p2').isAvailable, false);

  // Unconfirm selected items back to pending
  const unconfirmPlan = planBulkListingAction({
    action: BULK_ACTIONS.UNCONFIRM,
    listings: afterConfirm,
    selectedIds: ['p1', 'p3']
  });
  assert.deepEqual(unconfirmPlan.batches, [{ ids: ['p1', 'p3'], updates: { status: 'pending' } }]);
  const afterUnconfirm = applyBulkActionLocally(afterConfirm, unconfirmPlan);
  assert.equal(afterUnconfirm.find(x => x.id === 'p1').status, 'pending');
  assert.equal(afterUnconfirm.find(x => x.id === 'p3').status, 'pending');

  // Make available skips zero-stock tracked listing p2 while updating p1 and untracked p3
  const availPlan = planBulkListingAction({
    action: BULK_ACTIONS.MAKE_AVAILABLE,
    listings: sampleListings,
    selectedIds: ['p1', 'p2', 'p3'],
    trackInventory: true
  });
  assert.deepEqual(availPlan.targetIds, ['p1', 'p3']);
  assert.deepEqual(availPlan.skippedIds, ['p2']);
  assert.equal(availPlan.skippedReason, 'zero-stock');

  // Make unavailable marks all selected items unavailable
  const unavailPlan = planBulkListingAction({
    action: BULK_ACTIONS.MAKE_UNAVAILABLE,
    listings: sampleListings,
    selectedIds: ['p1', 'p3']
  });
  const afterUnavail = applyBulkActionLocally(sampleListings, unavailPlan);
  assert.equal(afterUnavail.find(x => x.id === 'p1').isAvailable, false);
  assert.equal(afterUnavail.find(x => x.id === 'p3').isAvailable, false);

  // Delete removes only deleted IDs
  const deletePlan = planBulkListingAction({
    action: BULK_ACTIONS.DELETE,
    listings: sampleListings,
    selectedIds: ['p1', 'p2']
  });
  const afterDelete = applyBulkActionLocally(sampleListings, deletePlan, ['p1']);
  assert.deepEqual(afterDelete.map(x => x.id), ['p2', 'p3']);
});

test('seller dashboard provides centralized bulk actions dropdown beside export button with all 5 seller actions and accessible confirmation dialog', () => {
  const bulkContainerIdx = html.indexOf('id="bulk-actions-dropdown-container"');
  const exportBtnIdx = html.indexOf('id="export-csv-btn"');
  assert.ok(bulkContainerIdx > 0, 'centralized bulk actions dropdown exists');
  assert.ok(exportBtnIdx > bulkContainerIdx, 'bulk actions button sits directly beside export CSV button');

  assert.ok(html.includes('id="bulk-actions-btn"'));
  assert.ok(html.includes('id="bulk-actions-menu"'));
  assert.ok(html.includes('id="bulk-selected-count"'));
  assert.ok(html.includes('data-bulk-action="confirm"'));
  assert.ok(html.includes('data-bulk-action="unconfirm"'));
  assert.ok(html.includes('data-bulk-action="make-available"'));
  assert.ok(html.includes('data-bulk-action="make-unavailable"'));
  assert.ok(html.includes('data-bulk-action="delete"'));
  assert.ok(html.includes('id="seller-bulk-confirmation"'));
  assert.ok(!html.includes('confirm(window.sellerTranslate'), 'legacy window.confirm replaced with accessible dialog');
});

test('seller-locale guards against MutationObserver infinite attribute loops and seller_dashboard avoids duplicate crash-prone handlers', async () => {
  const localeSource = await readFile(new URL('../src/shared/lib/seller-locale.js', import.meta.url), 'utf8');
  assert.ok(localeSource.includes('if (current !== next)'), 'translateElement skips redundant setAttribute calls');
  assert.ok(localeSource.includes('observer.takeRecords()'), 'MutationObserver drains self-generated mutation records');
  assert.ok(localeSource.includes("button.setAttribute('data-preserve-language', '')"), 'language toggle button is preserved from self-translation');

  const langListenerMatches = html.match(/addEventListener\('seller-language-changed'/g) || [];
  assert.equal(langListenerMatches.length, 1, 'seller_dashboard registers only one seller-language-changed listener');

  const cancelDirectMatches = html.match(/closest\('button\[data-order-action="cancelled"\]'\)/g) || [];
  assert.equal(cancelDirectMatches.length, 0, 'seller_dashboard has no duplicate cancelled-order click listener');

  assert.ok(html.includes('if (!orderConfirmationDialog.open) orderConfirmationDialog.showModal();'), 'orderConfirmationDialog.showModal is guarded');
  assert.ok(html.includes('if (!bulkConfirmDialog.open) bulkConfirmDialog.showModal();'), 'bulkConfirmDialog.showModal is guarded');
});

