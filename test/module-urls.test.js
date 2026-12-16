import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'test', 'android', 'ios']);
const SOURCE_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css']);

function collectSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collectSourceFiles(path.join(dir, entry.name), out);
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

// P1 regression guard: a query string on a local JS/CSS URL creates a second
// module instance (double download/parse, split auth state). Every local
// module must be referenced at exactly one canonical, unversioned URL;
// freshness comes from Cache-Control revalidation, not ?v= busting.
test('no local JS/CSS reference carries a query string', () => {
  const offenders = [];
  for (const file of collectSourceFiles(ROOT_DIR)) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\.(?:js|css)\?[A-Za-z]/g)) {
      const line = source.slice(0, match.index).split('\n').length;
      offenders.push(`${path.relative(ROOT_DIR, file)}:${line}`);
    }
  }
  assert.deepEqual(offenders, [], `versioned module URLs found:\n${offenders.join('\n')}`);
});
