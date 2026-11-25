import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(file));
    else if (/\.(js|html)$/.test(entry.name)) files.push(file);
  }
  return files;
}

test('JavaScript files and inline HTML scripts parse successfully', async () => {
  for (const file of await sourceFiles(root)) {
    const contents = await readFile(file, 'utf8');
    const scripts = file.endsWith('.js')
      ? [{ source: contents, module: true }]
      : [...contents.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
        .filter(([, attributes, source]) => !/\bsrc\s*=/.test(attributes) && source.trim())
        .map(([, attributes, source]) => ({
          source,
          module: /\btype\s*=\s*["']module["']/i.test(attributes),
          isJson: /\btype\s*=\s*["']application\/(ld\+)?json["']/i.test(attributes)
        }));
    for (const { source, module, isJson } of scripts) {
      if (isJson) {
        assert.doesNotThrow(() => JSON.parse(source), `${path.relative(root, file)}: invalid JSON-LD script`);
        continue;
      }
      const result = spawnSync(process.execPath, module ? ['--input-type=module', '--check'] : ['--check'], {
        input: source, encoding: 'utf8'
      });
      assert.equal(result.status, 0, `${path.relative(root, file)}: ${result.stderr}`);
    }
  }
});
