// Offline build-time utility. Model/runtime files stay outside this repository.
// Example: node --experimental-strip-types scripts/generate-local-audio.mjs \
//   --runtime /private/tmp/word-garden-kokoro-v1 --output /private/tmp/word-garden-audio \
//   --words glove,book,read
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { WORDS } from '../src/content.ts';

const MODEL = {
  id: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231',
  file: 'onnx/model_quantized.onnx',
  sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
  tokenizerSha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
  voice: 'af_heart',
  voiceSha256: 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
};
const RUNTIME = { 'kokoro-js': '1.2.1', '@huggingface/transformers': '3.8.1', phonemizer: '1.2.1' };
const PHONEME_OVERRIDES = { door: 'dˈɔːɹ', four: 'fˈɔːɹ', read: 'ɹˈiːd' };
const TERMINATED_WORDS = new Set(['key', 'three']);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const broad = ipa => ipa.replace(/[\/ˈˌː]/g, '');
const exists = async path => { try { await access(path); return true; } catch { return false; } };

function argumentsFrom(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    if (!['--runtime', '--model', '--output', '--words'].includes(name) || !argv[index + 1]) {
      throw new Error('Use --runtime DIR --output DIR [--model DIR] [--words word,word].');
    }
    if (result[name]) throw new Error(`Duplicate argument ${name}`);
    result[name] = argv[index + 1];
  }
  if (!result['--runtime'] || !result['--output']) throw new Error('--runtime and --output are required.');
  return result;
}

async function main() {
  const args = argumentsFrom(process.argv.slice(2));
  const runtime = resolve(args['--runtime']);
  const output = resolve(args['--output']);
  const modelDirectory = resolve(args['--model'] ?? join(runtime, 'model'));
  for (const [name, expected] of Object.entries(RUNTIME)) {
    const installed = JSON.parse(await readFile(join(runtime, 'node_modules', name, 'package.json'), 'utf8'));
    if (installed.version !== expected) throw new Error(`Expected ${name}@${expected}; found ${installed.version}.`);
  }
  const modelBytes = await readFile(join(modelDirectory, MODEL.file));
  const tokenizerBytes = await readFile(join(modelDirectory, 'tokenizer.json'));
  const voiceBytes = await readFile(join(runtime, 'node_modules/kokoro-js/voices/af_heart.bin'));
  if (hash(modelBytes) !== MODEL.sha256 || hash(tokenizerBytes) !== MODEL.tokenizerSha256 || hash(voiceBytes) !== MODEL.voiceSha256) {
    throw new Error('The supplied model, tokenizer or voice does not match the pinned source hashes.');
  }
  const available = new Map(WORDS.map(word => [word.id, word]));
  const publicDirectory = fileURLToPath(new URL('../public/', import.meta.url));
  let words;
  if (args['--words']) {
    words = [...new Set(args['--words'].split(','))].map(id => {
      const word = available.get(id);
      if (!word) throw new Error(`Unknown course word: ${id}`);
      return word;
    });
  } else {
    const present = await Promise.all(WORDS.map(word => exists(join(publicDirectory, word.audio))));
    words = WORDS.filter((_word, index) => !present[index]);
  }
  if (!words.length) { console.log('All course audio files exist. Use --words to explicitly reproduce selected words.'); return; }
  await mkdir(output, { recursive: true });
  for (const word of words) {
    if (await exists(join(output, `${word.id}.wav`))) throw new Error(`Refusing to overwrite ${word.id}.wav; choose a fresh output directory.`);
  }
  if (await exists(join(output, 'synthetic-metadata.json'))) throw new Error('Choose a fresh output directory; its existing metadata will not be overwritten.');

  // All dependencies resolve from the caller's isolated runtime. Nothing is
  // installed globally or included in the browser bundle by this utility.
  const require = createRequire(join(runtime, 'package.json'));
  const { KokoroTTS } = require('kokoro-js');
  const { StyleTextToSpeech2Model, AutoTokenizer, env } = require('@huggingface/transformers');
  const { phonemize } = require('phonemizer');
  const vocabulary = JSON.parse(tokenizerBytes.toString()).model.vocab;
  const inputs = [];
  for (const word of words) {
    const pronunciation = PHONEME_OVERRIDES[word.id] ?? (await phonemize(word.english, 'en-us')).join(' ');
    if (broad(pronunciation) !== broad(word.ipa)) throw new Error(`Review pronunciation before generating ${word.id}: ${pronunciation} vs ${word.ipa}`);
    // A terminator improved these two short clips in the recorded comparison.
    // Validate pronunciation first; metadata retains the actual model input.
    const phonemes = pronunciation + (TERMINATED_WORDS.has(word.id) ? '.' : '');
    if ([...phonemes].some(symbol => !Object.hasOwn(vocabulary, symbol))) throw new Error(`Unsupported phoneme in ${word.id}`);
    inputs.push({ word, phonemes });
  }
  env.allowRemoteModels = false;
  env.cacheDir = join(runtime, 'model-cache');
  const [model, tokenizer] = await Promise.all([
    StyleTextToSpeech2Model.from_pretrained(modelDirectory, { dtype: 'q8', device: 'cpu' }),
    AutoTokenizer.from_pretrained(modelDirectory),
  ]);
  const tts = new KokoroTTS(model, tokenizer);
  const metadata = [];
  const started = performance.now();
  try {
    for (const { word, phonemes } of inputs) {
      const before = performance.now();
      const { input_ids } = tokenizer(phonemes, { truncation: false });
      const audio = await tts.generate_from_ids(input_ids, { voice: MODEL.voice, speed: 0.9 });
      let peak = 0, energy = 0, voiced = 0;
      for (const value of audio.audio) {
        if (!Number.isFinite(value)) throw new Error(`Invalid waveform for ${word.id}`);
        peak = Math.max(peak, Math.abs(value)); energy += value * value;
        if (Math.abs(value) > 0.01) voiced++;
      }
      const duration = audio.audio.length / 24000;
      const rms = Math.sqrt(energy / audio.audio.length);
      const voicedFraction = voiced / audio.audio.length;
      if (duration < 0.3 || duration > 4 || peak >= 0.999 || rms < 0.005 || voicedFraction < 0.03) {
        throw new Error(`Waveform measurements need review for ${word.id}`);
      }
      const path = join(output, `${word.id}.wav`);
      await audio.save(path);
      metadata.push({
        word: word.id, file: `audio/${word.id}.ogg`, synthetic: true,
        generation: {
          model: MODEL.id, revision: MODEL.revision, modelFile: MODEL.file, modelSha256: MODEL.sha256,
          upstreamModel: 'hexgrad/Kokoro-82M', voice: MODEL.voice,
          voiceFile: 'kokoro-js/voices/af_heart.bin', voiceSha256: MODEL.voiceSha256,
          locale: 'en-US', runtime: 'kokoro-js@1.2.1', runtimeVersions: RUNTIME,
          text: word.english, phonemes, speed: 0.9, sampleRate: 24000,
          generatedAt: new Date().toISOString(), inputMode: 'explicit-phonemes',
          sourceWavSha256: hash(await readFile(path)), courseIpa: word.ipa,
          phonemeReview: 'Broad American IPA matches the course after normalizing stress and optional vowel length; read uses the present-tense /i/ vowel.',
        },
        waveformCheck: { durationSeconds: duration, peak, rms, voicedFraction, finite: true, noClipping: true },
        pronunciationVerification: {
          inputPhonemesVerified: true, humanListeningVerified: false,
          method: 'Explicit phonemes compared with course broad IPA and tokenizer alphabet. Waveform measurements do not establish spoken pronunciation accuracy.',
        },
      });
      console.log(JSON.stringify({ word: word.id, phonemes, durationSeconds: duration, generationMs: Math.round(performance.now() - before) }));
    }
    await writeFile(join(output, 'synthetic-metadata.json'), JSON.stringify(metadata, null, 2));
    console.log(JSON.stringify({ generated: metadata.length, totalMs: Math.round(performance.now() - started), output }));
  } finally { await model.dispose(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
