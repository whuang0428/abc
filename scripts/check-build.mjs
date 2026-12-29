import { offlineBundle } from './offline.mjs';
import assert from 'node:assert/strict';
import { BATTLE_ART, gardenFile } from '../src/assets.ts';
import { PHRASES } from '../src/phrases.ts';
import * as lessons from '../src/lessons.ts';
import { LEGACY_LEVELS, LESSON_SIZE, LEVELS, THEMES, WORDS } from '../src/content.ts';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const preview = process.argv.includes('--p1');
const root = resolve(dirname(fileURLToPath(import.meta.url)), preview ? '../dist-p1' : '../dist');
const files = readdirSync(root, { recursive: true }).filter(path => statSync(resolve(root, path)).isFile());
const samples = files.filter(path => path.includes('phrases/') || path.endsWith('.mp3'));
const expected = new Set(PHRASES.flatMap(p => [p.image, p.audio]));
assert.deepEqual(new Set(samples), preview ? expected : new Set(), 'Unexpected phrase resources in this build');
for (const sample of samples) assert.deepEqual(readFileSync(resolve(root, sample)), readFileSync(sample));
const size = path => statSync(resolve(root, path)).size;
const total = files.reduce((sum, path) => sum + size(path), 0);
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const data = html.match(/<script id="lessons" type="application\/json">([\s\S]+?)<\/script>/);
assert.ok(data, 'Missing embedded lesson data');
assert.deepEqual(JSON.parse(data[1]), { ...lessons });
const bundle = offlineBundle(readdirSync(resolve(root, 'assets')), file => readFileSync(resolve(root, file)));
assert.equal(readFileSync(resolve(root, 'sw.js'), 'utf8'), bundle.worker);
assert.equal(readFileSync(resolve(root, 'offline.json'), 'utf8'), bundle.manifest);
const offlineFiles = Object.keys(JSON.parse(bundle.manifest).files);
const offlineBytes = [...offlineFiles, 'sw.js', 'offline.json'].reduce((sum, file) => sum + size(file), 0);
const cssFiles = files.filter(path => path.endsWith('.css'));
const jsFiles = files.filter(path => path.endsWith('.js'));
assert.ok(total < 4_000_000, `Static release exceeded 4 MB: ${total}`);
assert.ok(jsFiles.length && cssFiles.length, 'Expected JavaScript and stylesheet bundles');
const scriptBytes = jsFiles.map(path => ({ path, bytes: gzipSync(readFileSync(resolve(root, path))).length }));
for (const { path, bytes } of scriptBytes) assert.ok(bytes < 25_000, `JavaScript gzip exceeded 25 KB: ${path}`);
const javascriptGzipBytes = scriptBytes.reduce((sum, script) => sum + script.bytes, 0);
assert.ok(javascriptGzipBytes <= 32_000, `Total JavaScript gzip exceeded 32 KB: ${javascriptGzipBytes}`);
const font = 'fonts/NotoSans-LatinIPA.woff2';
assert.equal(readFileSync(resolve(root, font)).subarray(0, 4).toString(), 'wOF2');
assert.ok(size(font) < 110_000, 'Font exceeded 110 KB');
const coverage = JSON.parse(readFileSync(resolve(root, 'fonts/NotoSans-LatinIPA.coverage.json'), 'utf8'));
assert.equal(createHash('sha256').update(readFileSync(resolve(root, font))).digest('hex'), coverage.sha256, 'Font coverage manifest must match actual WOFF2 bytes');
const glyphs = new Set(coverage.codepoints);
for (const word of WORDS) for (const char of word.english + word.ipa) {
  assert.ok(glyphs.has(char.codePointAt(0)), `Missing font glyph for ${word.id}: ${char}`);
}
assert.ok(!files.some(path => path.endsWith('.ttf')), 'Original source font must stay outside the deployed site');

// Verify the entry point and CSS still work below GitHub Pages' /abc/ path.
function localAsset(reference, from) {
  assert.ok(!/^(?:https?:|\/)/.test(reference), `Asset must be locally hosted and relative: ${reference}`);
  const target = resolve(dirname(resolve(root, from)), reference.split(/[?#]/)[0]);
  assert.ok(target.startsWith(root + '/') && existsSync(target), `Missing release asset: ${reference}`);
  return target;
}
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) localAsset(match[1], 'index.html');
// A missing lazy module is not visible in the HTML entry or CSS URL list.
const modules = new Set();
for (const path of jsFiles) {
  for (const match of readFileSync(resolve(root, path), 'utf8').matchAll(/import\((['"`])([^'"`]+\.js)\1\)/g)) {
    modules.add(localAsset(match[2], path));
  }
}
assert.ok([...modules].some(path => /defense-[\w-]+\.js$/.test(path)), 'Missing lazy battle module');
assert.ok(!files.some(path => path.startsWith('scripts/')), 'Development checks must stay out of the release');
const cssAssets = new Set();
for (const path of cssFiles) {
  const css = readFileSync(resolve(root, path), 'utf8');
  for (const match of css.matchAll(/url\(["']?([^\s)'"\n]+)["']?\)/g)) {
    if (!match[1].startsWith('data:')) cssAssets.add(localAsset(match[1], path));
  }
}
for (const name of ['garden', 'zombie-poses', 'shooter-poses', ...Object.keys(THEMES)]) {
  assert.ok(cssAssets.has(resolve(root, gardenFile(name))), `Missing garden CSS reference: ${name}`);
}
// Cover both course orders, optional practice and the ten-theme finale.
const wordBytes = w => size(w.image) + size(w.audio);
const sum = values => values.reduce((a, b) => a + b, 0);
const largest = (pool, count) => sum(pool.map(wordBytes).sort((a, b) => b - a).slice(0, count));
const perTheme = Object.keys(THEMES).map(theme => largest(WORDS.filter(w => w.theme === theme), 1));
const finale = sum(perTheme.sort((a, b) => b - a).slice(0, LESSON_SIZE));
const wordBudget = Math.max(largest(WORDS, 8), finale, ...[...LEVELS, ...LEGACY_LEVELS].map(level => {
  if (!level.wordIds.length) return finale;
  const core = w => level.wordIds.includes(w.id);
  return sum(WORDS.filter(core).map(wordBytes))
    + largest(WORDS.filter(w => !core(w)), LESSON_SIZE - level.wordIds.length);
}));
// The optional ornament still contributes to worst-case traffic on a cold load.
const battleArt = BATTLE_ART.reduce((total, name) => total + size(gardenFile(name)), 0);
const largestTheme = Math.max(...Object.keys(THEMES).map(theme => size(gardenFile(theme))));
const maxBattleTransfer = wordBudget + size(font)
  + battleArt + largestTheme + size('index.html')
  + [...jsFiles, ...cssFiles].reduce((sum, path) => sum + size(path), 0);
assert.ok(maxBattleTransfer < 1_000_000, `Battle asset budget exceeded 1 MB: ${maxBattleTransfer}`);
console.log(JSON.stringify({ offlineBytes, offlineFiles: offlineFiles.length, maxBattleTransferBytes: maxBattleTransfer, battleArt, largestTheme, files: files.length, totalBytes: total, fontBytes: size(font), javascriptGzipBytes, scriptBytes }, null, 2));
