import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('seller product creation contains working camera upload button and input', async () => {
  const html = await readFile(new URL('../seller_product_creation/code.html', import.meta.url), 'utf8');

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
});
