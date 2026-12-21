import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dashboardDir = path.join(root, 'src/features/seller/dashboard');

async function readDashboard(file) {
  return readFile(path.join(dashboardDir, file), 'utf8');
}

// Regression: Phase 2C extraction left `getActiveVisualLinksOrderId` in the
// visual-proof controller's return object without defining it, so creating
// the controller threw a ReferenceError, killed the dashboard module before
// guardSellerPage() ran, and left sellers on the auth-gate spinner forever.
test('visual proof controller instantiates and exposes a working order-id getter', async () => {
  const source = await readDashboard('visual-proof-dialog.js');
  const body = source
    .replace(/^import[\s\S]*?;\n/gm, '')
    .replace('export function createVisualProofDialogController', 'function createVisualProofDialogController');

  const documentStub = {
    documentElement: { lang: 'ar' },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const factory = new Function(
    'document', 'supabase', 'apiUrl', 'escapeHtml', 'sanitizeImageUrl',
    'getOrderNumber', 'formatVehicleDisplay', 'blobToDataUrl', 'compressImage',
    'imageExtensionForType', 'formatEngineCCLabel',
    'MIN_INSPECTION_PHOTOS', 'MAX_INSPECTION_PHOTOS',
    'MAX_INSPECTION_PHOTO_DATA_URL_LENGTH', 'MAX_INSPECTION_VIDEO_BYTES',
    'getVisualStatusMeta', 'normalizeVisualStatus',
    'sanitizeInspectionMediaUrl', 'sanitizeInspectionPhotoList',
    `${body}\nreturn createVisualProofDialogController;`
  );
  const createController = factory(
    documentStub, null, (p) => p, (s) => String(s ?? ''), (s) => s,
    () => '', () => '', async () => '', async () => null,
    () => 'jpg', () => '',
    1, 10, 1000, 1000,
    () => ({}), (s) => s,
    (s) => s, (s) => s
  );

  const controller = createController({
    state: { sellerOrders: [] },
    showToast() {},
    renderOrders() {},
    renderTable() {},
    refreshSellerMonthlyRoiStats() {},
    syncPendingNotificationsBadges() {}
  });

  assert.equal(typeof controller.getActiveVisualLinksOrderId, 'function');
  assert.equal(controller.getActiveVisualLinksOrderId(), '');
  assert.equal(typeof controller.renderMediaQueue, 'function');
  assert.equal(typeof controller.openVisualLinksDialog, 'function');
});

test('every dashboard controller return shorthand is defined in its module', async () => {
  const files = [
    'first-steps.js',
    'inventory-table.js',
    'manual-order-modal.js',
    'orders-tab.js',
    'visual-proof-dialog.js'
  ];
  for (const file of files) {
    const source = await readDashboard(file);
    const match = source.match(/\n  return \{([^}]*)\};?\s*\n?\}\s*$/);
    assert.ok(match, `${file}: controller return object not found`);
    const names = match[1]
      .split('\n')
      .map((line) => line.trim().replace(/,$/, '').split(':')[0].trim())
      .filter(Boolean);
    for (const name of names) {
      const defined = new RegExp(`\\b(function|const|let|var)\\s+${name}\\b`).test(source);
      assert.ok(defined, `${file}: returned "${name}" is not defined in the module`);
    }
  }
});

test('dashboard arms the auth gate before instantiating controllers', async () => {
  const source = await readDashboard('index.js');
  const guardIndex = source.indexOf('guardSellerPage({');
  const firstControllerIndex = source.indexOf('createFirstStepsController({');
  const visualProofIndex = source.indexOf('createVisualProofDialogController({');
  assert.ok(guardIndex > -1, 'guardSellerPage call missing');
  assert.ok(firstControllerIndex > -1 && visualProofIndex > -1, 'controller creation missing');
  assert.ok(
    guardIndex < firstControllerIndex && guardIndex < visualProofIndex,
    'auth gate timeout must be armed before any controller can throw'
  );
});
