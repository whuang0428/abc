import assert from 'node:assert/strict';
import { BATTLE_ART, gardenFile } from '../src/assets.ts';
import { THEMES, WORDS } from '../src/content.ts';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../dist');
const files = readdirSync(root, { recursive: true }).filter(path => statSync(resolve(root, path)).isFile());
const size = path => statSync(resolve(root, path)).size;
const total = files.reduce((sum, path) => sum + size(path), 0);
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const cssFiles = files.filter(path => path.endsWith('.css'));
const jsFiles = files.filter(path => path.endsWith('.js'));
assert.ok(total < 4_000_000, `Static release exceeded 4 MB: ${total}`);
assert.ok(jsFiles.length && cssFiles.length, 'Expected JavaScript and stylesheet bundles');
for (const path of jsFiles) assert.ok(gzipSync(readFileSync(resolve(root, path))).length < 25_000, `JavaScript gzip exceeded 25 KB: ${path}`);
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
// The whole 120-word release stays bounded; a battle only preloads <=8 targets.
const largestWordAssets = WORDS.map(word => size(word.image) + size(word.audio)).sort((a, b) => b - a).slice(0, 8);
// The optional ornament still contributes to worst-case traffic on a cold load.
const battleArt = BATTLE_ART.reduce((total, name) => total + size(gardenFile(name)), 0);
const largestTheme = Math.max(...Object.keys(THEMES).map(theme => size(gardenFile(theme))));
const maxBattleTransfer = largestWordAssets.reduce((sum, bytes) => sum + bytes, 0) + size(font)
  + battleArt + largestTheme
  + [...jsFiles, ...cssFiles].reduce((sum, path) => sum + size(path), 0);
assert.ok(maxBattleTransfer < 1_000_000, `Eight-word battle asset budget exceeded 1 MB: ${maxBattleTransfer}`);
console.log(JSON.stringify({ maxBattleTransferBytes: maxBattleTransfer, battleArt, largestTheme, files: files.length, totalBytes: total, fontBytes: size(font), javascriptGzipBytes: jsFiles.reduce((sum, path) => sum + gzipSync(readFileSync(resolve(root, path))).length, 0) }, null, 2));
