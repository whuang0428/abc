import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { WORDS, THEMES } from '../src/content.ts';
import { freshProgress, firstChoiceSummary, recordFirstChoice, STORAGE_KEY } from '../src/progress.ts';

function familiar(theme = 'animals', count = 5) {
  const p = freshProgress();
  const d = new Date();
  d.setDate(d.getDate() - 1);
  for (const w of WORDS.filter(w => w.theme === theme).slice(0, count)) {
    recordFirstChoice(p, w.id, true, d.getTime());
  }
  return p;
}
type Harness = ReturnType<typeof createHarness>;
const scores = (h: Harness) => firstChoiceSummary(h.api.state().progress);
const panel = (h: Harness) => h.document.ids.get('question-panel')!.innerHTML;
const text = (h: Harness) => panel(h).replace(/<[^>]+>/g, '');

for (const mode of ['listen', 'read']) {
  test(mode + ' has three equal choices, no leaked labels, one result and no battle across all themes', async () => {
    for (const theme of Object.keys(THEMES)) {
      const h = createHarness(undefined, familiar(theme, 10));
      h.document.click(mode);
      const q = h.api.state().question!;
      const urls = new Set(q.options.map(w => './' + w.image));
      assert.equal(urls.size, 3);
      assert.deepEqual(new Set(h.images.calls.flat()), urls);
      assert.ok(q.options.every(w => w.theme === theme));
      assert.ok(!panel(h).includes('<img'));
      h.document.click('answer', q.word.id);
      assert.equal(q.answered, false);
      await flush();
      if (mode === 'listen') {
        assert.deepEqual(h.api.audio.spoken, [q.word.id]);
        assert.equal(h.api.state().questionReady, false);
        h.api.audio.finish(); await flush();
      } else {
        assert.deepEqual(h.api.audio.spoken, []);
        assert.ok(text(h).includes(q.word.english));
      }
      assert.ok(h.api.state().questionReady);
      assert.equal(panel(h).match(/<img /g)?.length, 3);
      assert.doesNotMatch(panel(h), /class="ipa"|class="answer-option (right|wrong)|alt="[^"]+"|aria-label/);
      assert.doesNotMatch(text(h).replace(mode === 'read' ? q.word.english : '', ''), /[a-zA-Z]/);
      // Whole-panel substring tests confuse “一” in “再听一次” and “读” in “帮我读” with translations.
      const labels = [...panel(h).matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1]);
      assert.deepEqual(labels, ['图 1', '图 2', '图 3']);
      assert.equal(panel(h).match(/<strong[^>]*>([^<]+)<\/strong>/)?.[1], mode === 'read' ? q.word.english : '你听到的是哪一幅图？');
      h.document.click('answer', q.word.id);
      h.document.click('answer', q.word.id);
      assert.equal(h.api.state().progress.stats[q.word.id].attempts, 2);
      assert.deepEqual(scores(h)[mode], { correct: 1, attempts: 1 });
      assert.equal(scores(h).helped.attempts, 0);
      assert.equal(h.api.state().battle, null);
      assert.ok(text(h).includes(q.word.ipa));
      h.api.audio.finish(); await flush();
      h.document.click('home'); h.document.click('parent');
      assert.match(h.document.app.innerHTML, mode === 'listen' ? /听音选图.*?1 \/ 1/ : /看词选图.*?1 \/ 1/);
    }
  });

  test(mode + ' waits for all three pictures, retries failure, and ignores late callbacks on exit', async () => {
    const h = createHarness(undefined, familiar());
    let fail!: (error: Error) => void;
    h.images.gate = new Promise((_, reject) => { fail = reject; });
    h.document.click(mode); await flush();
    const q = h.api.state().question!;
    const order = q.options.map(w => w.id);
    assert.ok(!h.api.state().questionReady);
    assert.deepEqual(h.api.audio.spoken, []);
    fail(Error('missing distractor')); await flush();
    assert.ok(h.api.state().pauseReasons.has('resource'));
    h.images.gate = null;
    h.document.click('resume'); await flush();
    assert.equal(h.api.state().question, q);
    assert.deepEqual(q.options.map(w => w.id), order);
    if (mode === 'listen') { h.api.audio.finish(); await flush(); }
    assert.equal(h.api.state().questionReady, true);
    h.document.click('home');
    let release!: () => void;
    h.images.gate = new Promise(resolve => { release = resolve; });
    h.document.click(mode); h.document.click('home');
    const spoken = h.api.audio.spoken.length;
    release(); await flush();
    assert.equal(h.api.state().view, 'home');
    assert.equal(h.api.audio.spoken.length, spoken);
    assert.equal(h.api.state().progress.stats[q.word.id].attempts, 1);
  });

  test(mode + ' counts replays and help separately, only on the first submission', async () => {
    const h = createHarness(undefined, familiar());
    h.document.click(mode); await flush();
    const q = h.api.state().question!;
    if (mode === 'listen') { h.api.audio.finish(); await flush(); }
    h.document.click('question-audio');
    assert.equal(h.api.audio.spoken.at(-1), q.word.id);
    h.api.audio.finish(); await flush();
    h.document.click('answer', q.word.id);
    h.api.audio.fail(); await flush();
    h.document.click('resume'); await flush();
    h.api.audio.finish(); await flush();
    assert.deepEqual(scores(h).helped, { correct: 1, attempts: 1 });
    assert.equal(scores(h)[mode].attempts, 0);
    assert.ok(!h.api.state().questionReady);
  });
}

test('reading question stays silent across pause and resume, and feedback records both words as seen today', async () => {
  const h = createHarness(undefined, familiar());
  h.document.click('read'); await flush();
  const q = h.api.state().question!;
  h.document.visibility(true); h.document.visibility(false);
  h.document.click('resume'); await flush();
  assert.equal(h.api.state().question, q);
  assert.deepEqual(h.api.audio.spoken, []);
  const other = q.options.find(w => w !== q.word)!;
  h.document.click('answer', other.id);
  const p = h.api.state().progress;
  assert.equal(p.stats[q.word.id].exposedDay, p.stats[other.id].exposedDay);
  assert.deepEqual(scores(h).read, { correct: 0, attempts: 1 });
  h.api.audio.finish(); await flush();
  h.frames(29); h.document.click('mistake-continue');
  assert.equal(h.api.state().question, q);
  h.frames(2); h.document.click('mistake-continue'); await flush();
  assert.notEqual(h.api.state().question, q);
  assert.deepEqual(h.api.audio.spoken, [q.word.id]);
});

test('labels, library and caregiver word lists prevent counting aided choices as independent', async () => {
  for (const page of ['picture-help', 'parent', 'collection']) {
    const h = createHarness(undefined, familiar());
    if (page !== 'picture-help') { h.document.click(page); h.document.click('home'); }
    h.document.click('read'); await flush();
    const q = h.api.state().question!;
    if (page === 'picture-help') {
      h.document.click(page);
      for (const w of q.options) assert.ok(text(h).includes(w.chinese));
    }
    h.document.click('answer', q.word.id);
    assert.equal(scores(h).helped.attempts, 1);
    assert.equal(scores(h).read.attempts, 0);
  }
});

test('an interrupted listening prompt cannot be repeated for an independent score after reload', async () => {
  const h = createHarness(undefined, familiar('animals', 3));
  h.document.click('listen'); await flush();
  const q = h.api.state().question!;
  const replay = createHarness(undefined, JSON.parse(h.saved.get(STORAGE_KEY)!));
  replay.document.click('listen'); await flush();
  assert.equal(replay.api.state().question!.word.id, q.word.id);
  replay.api.audio.finish(); await flush();
  replay.document.click('answer', q.word.id);
  assert.equal(scores(replay).helped.attempts, 1);
  assert.equal(scores(replay).listen.attempts, 0);
});

test('three errors offer an optional finite group, never a forced extra session or an unlock', async () => {
  const h = createHarness(undefined, familiar('animals', 3));
  h.document.click('read');
  for (let i = 0; i < 3; i++) {
    await flush();
    const q = h.api.state().question!;
    h.document.click('answer', q.options.find(w => w !== q.word)!.id);
    h.api.audio.finish(); await flush(); h.frames(31);
    h.document.click('mistake-continue');
  }
  assert.equal(h.api.state().view, 'result');
  assert.equal(h.api.state().progress.completed.length, 0);
  h.document.click('errors');
  assert.equal(h.document.ids.get('practice-count')!.textContent, '第 1 / 3 题');
  h.document.click('home');
  assert.equal(h.api.state().view, 'home');
});

test('the on-demand lawn can be retried or abandoned without a running clock', async () => {
  const h = createHarness(undefined, familiar());
  let fail!: () => void;
  h.defenseLoader.gate = new Promise((_, reject) => { fail = () => reject(Error('offline')); });
  const pending = h.api.openLevel(1, true);
  assert.equal(h.api.state().battle, null);
  assert.equal(h.raf.size, 0);
  fail(); await pending; await flush();
  h.defenseLoader.gate = null;
  h.document.click('retry-load'); await flush();
  assert.equal(h.api.state().battle!.state.phase, 'ready');
  assert.equal(h.raf.size, 0);
  let resolve!: () => void;
  h.defenseLoader.gate = new Promise(r => { resolve = r; });
  const stale = h.api.openLevel(1, true);
  h.document.click('home');
  resolve(); await stale;
  assert.equal(h.api.state().view, 'home');
  assert.equal(h.api.state().battle, null);
  assert.equal(h.raf.size, 0);
});

test('explicit retry of failed reading help speaks again, while background resume stays silent', async () => {
  const h = createHarness(undefined, familiar());
  h.document.click('read'); await flush();
  const id = h.api.state().question!.word.id;
  h.document.click('question-audio'); h.api.audio.fail(); await flush();
  h.document.click('resume'); await flush();
  assert.deepEqual(h.api.audio.spoken, [id, id]);
  assert.equal(h.api.state().questionReady, false);
  h.api.audio.finish(); await flush();
  h.document.visibility(true); h.document.visibility(false);
  h.document.click('resume'); await flush();
  assert.deepEqual(h.api.audio.spoken, [id, id]);
  h.document.click('answer', id);
  assert.equal(scores(h).helped.attempts, 1);
});

test('a dictionary left open across midnight refreshes exposure before today’s first reading choice', async () => {
  for (const background of [false, true]) {
    const h = createHarness(undefined, familiar());
    h.document.click('collection');
    if (background) h.document.visibility(true);
    // Place yesterday's exposure snapshot on a page that has not scrolled.
    for (const stat of Object.values(h.api.state().progress.stats)) stat.exposedDay = stat.daily!.day;
    if (background) h.document.visibility(false);
    h.document.click('home'); h.document.click('read'); await flush();
    h.document.click('answer', h.api.state().question!.word.id);
    assert.equal(scores(h).read.attempts, 0);
    assert.equal(scores(h).helped.attempts, 1);
  }
});
