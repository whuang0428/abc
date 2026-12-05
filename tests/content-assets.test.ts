import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { WORDS } from '../src/content.ts';

interface Recording {
  word: string; file: string; source: string; download?: string; author: string;
  license: string; licenseUrl: string; bytes: number; durationSeconds: number;
  sha256: string; downloadVerified: boolean; fileVerified: boolean; listeningReview: string;
  synthetic: boolean; sourceKind: string; outputUsage?: string;
  generation?: { model: string; revision: string; modelSha256: string; voice: string; voiceSha256: string; locale: string; phonemes: string; text: string };
  pronunciationEvidence?: { ipa: string; note: string };
}
const recordings = () => JSON.parse(readFileSync(new URL('../public/audio/sources.json', import.meta.url), 'utf8')) as Recording[];

test('all 120 recording bytes match the attributed source manifest; listening status remains explicit', () => {
  const sources = recordings();
  assert.deepEqual(sources.map(source => source.word), WORDS.map(word => word.id));
  assert.equal(new Set(sources.map(source => source.word)).size, 120);
  const licenses = new Set(['CC0', 'Public domain', 'CC BY-SA 3.0', 'CC BY-SA 4.0', 'CC BY 4.0']);
  for (const [index, source] of sources.entries()) {
    const bytes = readFileSync(new URL(`../public/${WORDS[index].audio}`, import.meta.url));
    assert.equal(source.file, WORDS[index].audio);
    assert.equal(source.fileVerified, true, source.word);
    assert.equal(bytes.length, source.bytes, source.word);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), source.sha256, source.word);
    assert.ok(source.durationSeconds >= .15 && source.durationSeconds <= 8, source.word);
    assert.ok(source.author.trim().length > 0, `Missing attribution: ${source.word}`);
    if (source.synthetic) {
      assert.equal(source.sourceKind, 'local-synthesis');
      assert.equal(source.downloadVerified, false);
      assert.equal(source.license, 'Apache-2.0 (model)');
      assert.equal(new URL(source.source).hostname, 'huggingface.co');
      assert.ok(source.outputUsage?.includes('model'));
      assert.equal(source.generation?.locale, 'en-US');
      assert.equal(source.generation?.text, source.word);
      assert.ok(source.generation!.phonemes.length > 0);
      assert.match(source.generation!.revision, /^[0-9a-f]{40}$/);
      assert.match(source.generation!.modelSha256, /^[0-9a-f]{64}$/);
      assert.match(source.generation!.voiceSha256, /^[0-9a-f]{64}$/);
    } else {
      assert.equal(source.sourceKind, 'human-recording');
      assert.equal(source.downloadVerified, true);
      assert.ok(licenses.has(source.license), source.word);
      assert.equal(new URL(source.download!).hostname, 'upload.wikimedia.org');
      assert.equal(new URL(source.source).hostname, 'commons.wikimedia.org');
    }
    assert.ok(['http:', 'https:'].includes(new URL(source.licenseUrl).protocol));
    assert.ok(source.listeningReview.length > 0, `Do not equate file existence with pronunciation review: ${source.word}`);
  }
  const read = sources.find(source => source.word === 'read')!;
  assert.equal(read.pronunciationEvidence?.ipa, '/ɹid/');
  assert.match(read.pronunciationEvidence!.note, /present/);
});

test('curriculum SVGs contain locally rendered pixel art without scripts or written English answers', () => {
  for (const word of WORDS) {
    const svg = readFileSync(new URL(`../public/${word.image}`, import.meta.url), 'utf8');
    assert.match(svg, /viewBox="0 0 64 64"/, word.id);
    assert.match(svg, /<rect\b/, word.id);
    assert.doesNotMatch(svg, /<(?:script|foreignObject|text)\b|\bon\w+=|(?:href|src)=/i, word.id);
  }
});
