import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('seller product creation contains working camera upload button and input', async () => {
  const html = `${await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8')}\n${await readFile(new URL('../src/features/seller/seller-product-creation.page.js', import.meta.url), 'utf8')}`;

  // Verify camera input element and attributes
  assert.match(
    html,
    /<input[^>]+id="create-camera-input"[^>]+accept="image\/\*"[^>]+capture="environment"/,
    'create-camera-input should be a file input with accept="image/*" and capture="environment"'
  );

  // Verify camera button exists and has id="create-camera-btn"
  assert.match(
    html,
    /<button[^>]+id="create-camera-btn"[^>]*>[\s\S]*?photo_camera[\s\S]*?<\/button>/,
    'create-camera-btn button should contain photo_camera icon and label'
  );

  // Verify gallery button exists and has id="create-gallery-btn"
  assert.match(
    html,
    /<button[^>]+id="create-gallery-btn"[^>]*>[\s\S]*?photo_library[\s\S]*?<\/button>/,
    'create-gallery-btn button should contain photo_library icon and label'
  );

  // Verify script wires up camera button and camera input
  assert.match(
    html,
    /cameraBtn\.addEventListener\('click',\s*e\s*=>\s*\{[\s\S]*?cameraInput\.click\(\);?\s*\}\);?/,
    'cameraBtn should trigger cameraInput.click() on click'
  );

  assert.match(
    html,
    /cameraInput\.addEventListener\('change',\s*\(\)\s*=>\s*\{[\s\S]*?addPhotos\(\[\.\.\.cameraInput\.files\]\);?[\s\S]*?cameraInput\.value\s*=\s*'';?\s*\}\);?/,
    'cameraInput change event should call addPhotos and clear input value'
  );

  // Verify on-demand camera capture modal wiring
  assert.match(
    html,
    /openCameraCaptureModal/,
    'seller product creation should invoke openCameraCaptureModal on camera button click'
  );
});

test('microphone and camera permissions are requested separately on demand', async () => {
  const [searchJs, cameraJs, metadataRaw, serverJs, swJs, importHtml] = await Promise.all([
    readFile(new URL('../src/features/listings/search-bar-enhanced.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/shared/ui/camera-capture.js', import.meta.url), 'utf8'),
    readFile(new URL('../metadata.json', import.meta.url), 'utf8'),
    readFile(new URL('../src/shared/server/static-assets.js', import.meta.url), 'utf8'),
    readFile(new URL('../sw.js', import.meta.url), 'utf8'),
    Promise.all([
      readFile(new URL('../seller_product_import/code.html', import.meta.url), 'utf8'),
      readFile(new URL('../src/features/seller/seller-product-import.page.js', import.meta.url), 'utf8')
    ]).then(parts => parts.join('\n'))
  ]);

  // Voice search requests ONLY microphone (audio: true, video: false) and re-opens mic dialog when dismissed
  assert.match(
    searchJs,
    /getUserMedia\(\{\s*audio:\s*true,\s*video:\s*false\s*\}\)/,
    'voice search should request microphone-only access (audio: true, video: false)'
  );
  assert.match(
    searchJs,
    /function openMicPermissionDialog/,
    'voice search should provide a dedicated re-openable Microphone-only permission dialog'
  );

  // Camera capture requests ONLY camera (audio: false) and supports retry inside Camera-only dialog
  assert.match(
    cameraJs,
    /getUserMedia\(\{\s*video:\s*\{\s*facingMode:\s*\{\s*ideal:\s*'environment'\s*\}\s*\},\s*audio:\s*false\s*\}\)/,
    'camera capture should request camera-only access (video only, audio: false)'
  );
  assert.doesNotMatch(
    cameraJs,
    /audio:\s*true/,
    'camera capture must never request microphone permission'
  );
  assert.match(
    cameraJs,
    /data-camera-retry/,
    'camera capture modal should let the user re-initiate camera permission on retry'
  );

  // metadata.json must NOT request microphone or camera upfront on landing page (requested only on click)
  const metadata = JSON.parse(metadataRaw);
  assert.deepEqual(
    metadata.permissions,
    [],
    'metadata.json permissions should remain empty to avoid upfront prompts'
  );
  assert.deepEqual(
    metadata.requestFramePermissions,
    [],
    'metadata.json requestFramePermissions should be empty so microphone is only requested when clicking the search bar mic button'
  );

  // camera-capture.js is allowlisted by server.js, cached by sw.js, and wired into seller_product_import
  assert.match(serverJs, /'camera-capture\.js'/, 'server.js should allowlist camera-capture.js');
  assert.match(swJs, /'\/src\/shared\/ui\/camera-capture\.js'/, 'sw.js should cache /src/shared/ui/camera-capture.js');
  assert.match(importHtml, /openCameraCaptureModal/, 'seller_product_import should invoke openCameraCaptureModal');
});
