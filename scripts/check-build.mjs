import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../dist');
const files = readdirSync(root, { recursive: true }).filter(path => statSync(resolve(root, path)).isFile());
const size = path => statSync(resolve(root, path)).size;
const total = files.reduce((sum, path) => sum + size(path), 0);
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const cssFiles = files.filter(path => path.endsWith('.css'));
const jsFiles = files.filter(path => path.endsWith('.js'));
assert.ok(total < 1_200_000, `Static release exceeded 1.2 MB: ${total}`);
assert.ok(jsFiles.length && cssFiles.length, 'Expected JavaScript and stylesheet bundles');
for (const path of jsFiles) assert.ok(gzipSync(readFileSync(resolve(root, path))).length < 25_000, `JavaScript gzip exceeded 25 KB: ${path}`);
const font = 'fonts/NotoSans-LatinIPA.woff2';
assert.equal(readFileSync(resolve(root, font)).subarray(0, 4).toString(), 'wOF2');
assert.ok(size(font) < 110_000, 'Font exceeded 110 KB');
assert.ok(!files.some(path => path.endsWith('.ttf')), 'Original source font must stay outside the deployed site');

// Verify the entry point and CSS still work below GitHub Pages' /abc/ path.
function localAsset(reference, from) {
  assert.ok(!/^(?:https?:|\/)/.test(reference), `Asset must be locally hosted and relative: ${reference}`);
  const target = resolve(dirname(resolve(root, from)), reference.split(/[?#]/)[0]);
  assert.ok(target.startsWith(root + '/') && existsSync(target), `Missing release asset: ${reference}`);
}
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) localAsset(match[1], 'index.html');
for (const path of cssFiles) {
  const css = readFileSync(resolve(root, path), 'utf8');
  for (const match of css.matchAll(/url\(["']?([^\s)'"\n]+)["']?\)/g)) {
    if (!match[1].startsWith('data:')) localAsset(match[1], path);
  }
}
console.log(JSON.stringify({ files: files.length, totalBytes: total, fontBytes: size(font), javascriptGzipBytes: jsFiles.reduce((sum, path) => sum + gzipSync(readFileSync(resolve(root, path))).length, 0) }, null, 2));
