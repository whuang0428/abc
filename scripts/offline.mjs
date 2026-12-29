import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { minifySync } from 'vite';
import { BATTLE_ART, gardenFile } from '../src/assets.ts';
import { OFFLINE_WORDS } from '../src/content.ts';

const integrity = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('base64');
const source = readFileSync(new URL('./offline-worker.js', import.meta.url), 'utf8');

// Deterministic version for this exact worker, app shell and first two lessons.
// Keep the manifest external so the browser's update check only fetches sw.js.
export function offlineBundle(assets, read) {
  const themes = new Set(OFFLINE_WORDS.map(word => word.theme));
  const paths = [
    'index.html', ...assets.filter(file => /\.(js|css)$/.test(file)).sort().map(file => 'assets/' + file),
    'fonts/NotoSans-LatinIPA.woff2',
    ...[...BATTLE_ART, 'trophy', ...themes].map(gardenFile),
    // The last growth badge shares the apple illustration from lesson two.
    ...['seed', 'leaf', 'sunflower', 'flower'].map(name => 'assets/' + name + '.svg'),
    ...OFFLINE_WORDS.flatMap(word => [word.image, word.audio]),
  ];
  const files = Object.fromEntries(paths.map(path => [path, integrity(read(path))]));
  const manifest = JSON.stringify({ worker: integrity(source), files });
  const { code, errors } = minifySync('sw.js', source.replace('__MANIFEST_HASH__', integrity(manifest)));
  if (errors.length) throw new Error(errors.join('\n'));
  return { manifest, worker: code };
}

if (import.meta.main) {
  const root = resolve(process.argv[2]);
  const { manifest, worker } = offlineBundle(readdirSync(resolve(root, 'assets')), file => readFileSync(resolve(root, file)));
  writeFileSync(resolve(root, 'offline.json'), manifest);
  writeFileSync(resolve(root, 'sw.js'), worker);
}
