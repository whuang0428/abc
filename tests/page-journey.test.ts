import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { freshProgress, loadProgress, recordFirstChoice, recordLessonWord } from '../src/progress.ts';
import { LEGACY_LEVELS, LEVELS, WORDS } from '../src/content.ts';

// Full page-controller integration through its click listener. The DOM/audio
// ports remain controlled stubs: this is not a real tablet or listening test.
for (const levelId of [1, 2, 3]) {
  test(`page journey: automatic defense, ten distinct answers and a reload at level ${levelId}`, async t => {
    const level = LEVELS[levelId - 1];
    const initial = freshProgress();
    initial.tutorialDone = true;
    initial.completed = LEVELS.slice(0, levelId - 1).map(item => item.id);
    initial.seen = LEVELS.slice(0, levelId - 1).flatMap(item => item.wordIds);
    initial.sfx = false;
    const h = createHarness(undefined, initial, 2026 + levelId);
    const scenery = `data-garden="${level.theme}"`;
    h.document.click('level', String(levelId)); await flush();
    assert.equal(h.api.state().view, 'learn');
    for (let index = 0; index < (levelId === 1 ? 10 : 5); index++) {
      assert.ok(h.document.app.innerHTML.includes(scenery));
      assert.equal(h.api.state().learnIndex, index);
      assert.equal(h.document.ids.get('learn-next')!.disabled, true);
      h.api.audio.finish(); await flush();
      h.document.click('learn-next'); await flush();
    }
    assert.equal(h.api.state().view, 'battle');
    assert.ok(h.document.app.innerHTML.includes(scenery));
    const battle = h.api.state().battle!;
    const state = battle.state;
    assert.equal(state.rows, level.rows);
    assert.equal(state.plants.length, 0);
    assert.equal(state.sun, 0); assert.equal(state.ammo, 0);
    h.document.click('begin');

    const flag = levelId === 2 ? null : 1;
    if (flag !== null) h.document.click('lane', String(flag));
    assert.equal(state.flagRow, flag);
    assert.equal(h.document.querySelectorAll('.lane-choice').length, level.rows);

    const encountered = new Set<string>();
    const mistakeAt = levelId === 3 ? 10 : 1;
    for (let turn = 1; turn <= 10; turn++) {
      for (let frame = 0; frame < 350 && !h.api.state().audioPlaying; frame++) h.frames(1);
      assert.equal(h.api.state().view, 'battle');
      assert.ok(state.plants.some(p => p.kind === 'shooter'), 'The child can play without collecting sun or planting');
      assert.equal(state.flagRow, flag);
      const q = h.api.state().question!;
      assert.equal(q.answered, false);
      assert.ok(h.api.state().progress.seen.includes(q.word.id));
      assert.ok(q.options.every(w => w.theme === q.word.theme));
      if (levelId > 1) assert.equal(level.wordIds.includes(q.word.id), turn % 2 === 1);
      assert.ok(!encountered.has(q.word.id));
      assert.equal(q.options.length, 3);
      assert.ok(h.document.app.innerHTML.includes(scenery));
      assert.equal(h.document.ids.get('wave-label')!.textContent, `已练 ${turn - 1}/10`);
      const frozenAt = state.elapsed;
      h.api.audio.finish(); await flush();
      assert.equal(h.api.state().questionReady, true);
      h.frames(80);
      assert.equal(state.elapsed, frozenAt, 'A long answer never advances the battlefield');

      const correct = turn !== mistakeAt;
      const choice = correct ? q.word.id : q.options.find(word => word.id !== q.word.id)!.id;
      h.document.click('answer', choice); await flush();
      encountered.add(q.word.id);
      assert.equal(q.answered, true);
      assert.equal(q.correct, correct);
      const saved = loadProgress(h.localStorage, new Set(WORDS.map(word => word.id)));
      assert.equal(saved.status, 'ok');
      assert.equal(saved.progress.stats[q.word.id].attempts, 1);
      assert.equal(saved.progress.completed.includes(levelId), turn === 10, 'The tenth submission persists before feedback ends');
      if (turn < 10) {
        assert.equal(saved.progress.pendingLesson?.targets?.length, 10);
        assert.equal(saved.progress.pendingLesson?.level, levelId);
        assert.deepEqual(new Set(saved.progress.pendingLesson?.words), encountered);
      } else {
        assert.equal(saved.progress.pendingLesson, undefined);
      }

      if (!correct) {
        assert.equal(state.phase, 'paused');
        h.document.click('answer', q.word.id); await flush();
        assert.equal(h.api.state().progress.stats[q.word.id].attempts, 1);
        assert.equal(h.api.state().progress.stats[q.word.id].needsReview, true);
        h.api.audio.finish(); await flush();
        h.frames(31);
        assert.equal(state.elapsed, frozenAt);
        assert.equal(h.api.state().view, 'battle', 'Even a final mistake gets a full explanation');
        h.document.click('mistake-continue'); await flush();
      } else {
        h.api.audio.finish(); await flush();
      }
    }
    h.frames(50); await flush();
    assert.equal(h.api.state().view, 'result');
    assert.ok(h.document.app.innerHTML.includes(scenery));
    assert.match(h.document.app.innerHTML, /本关 10 个词都练完啦/);
    assert.ok(state.spawned < level.totalZombies, 'Completing the lesson never waits for every enemy');
    assert.equal(encountered.size, 10);
    assert.ok(level.wordIds.every(id => encountered.has(id)));
    if (levelId === 1) assert.deepEqual(encountered, new Set(WORDS.slice(0, 10).map(w => w.id)));
    else {
      assert.equal([...encountered].filter(id => initial.seen.includes(id)).length, 5);
      if (levelId === 2) assert.deepEqual(level.wordIds, ['apple', 'banana', 'pear', 'grape', 'peach']);
    }
    assert.ok(state.ammoSpent > 0, 'A correct answer powers an actual attack');
    assert.ok(Math.abs(h.api.state().progress.seconds - state.elapsed) < 1e-7);
    assert.deepEqual(h.api.state().progress.completed, LEVELS.slice(0, levelId).map(item => item.id));
    assert.equal(Object.values(h.api.state().progress.stats).reduce((sum, stat) => sum + stat.attempts, 0), 10);
    assert.ok(Object.values(h.api.state().progress.stats).every(stat => !stat.starEarned));
    if (levelId === 2) assert.match(h.document.app.innerHTML, /坚果守卫已加入花园/);
    assert.equal(h.raf.size, 0, 'The finished game stops its animation loop');

    const restored = loadProgress(h.localStorage, new Set(WORDS.map(word => word.id)));
    assert.equal(restored.status, 'ok');
    assert.deepEqual(restored.progress, structuredClone(h.api.state().progress));
    const reloaded = createHarness(undefined, restored.progress, 2026 + levelId);
    assert.equal(reloaded.api.state().view, 'home');
    assert.deepEqual(reloaded.api.state().progress, restored.progress);
    assert.equal(reloaded.api.audio.sfx, false);
    reloaded.document.click('level', String(levelId + 1)); await flush();
    assert.equal(reloaded.api.state().view, 'learn', 'The next garden is unlocked after reloading');
    assert.ok(reloaded.document.app.innerHTML.includes(`data-garden="${LEVELS[levelId].theme}"`));
    t.diagnostic(JSON.stringify({ level: levelId, activeSeconds: Math.round(state.elapsed * 10) / 10,
      answers: encountered.size, ammoSpent: state.ammoSpent,
      rescuesUsed: state.rescues.filter(available => !available).length }));
  });
}

for (const count of [1, 3, 5, 9]) {
  test(`old second lesson with ${count} submitted animals starts at fruit and never asks those animals again`, async () => {
    const p = freshProgress();
    delete p.mixedLessons;
    p.completed = [1];
    p.tutorialDone = true;
    p.seen = [...LEVELS[0].wordIds];
    for (const id of p.seen) recordFirstChoice(p, id, id !== 'panda');
    const words = ['horse', 'dog', 'cow', 'rabbit', 'sheep', 'fish', 'pig', 'cat', 'duck'].slice(0, count);
    for (const id of words) recordFirstChoice(p, id, id !== 'horse', Date.now(), id === 'horse' ? 'cat' : undefined);
    p.pendingLesson = { level: 2, words, targets: [...p.seen] };
    const ids = new Set(WORDS.map(w => w.id));
    const credit = Math.min(count, 5);
    const first = createHarness(undefined, p);
    assert.ok(first.document.app.innerHTML.includes(`第 2 关 · 已练 ${credit}/10，认识水果`));
    assert.match(first.document.app.innerHTML, /水果篮子/);
    assert.deepEqual(first.api.state().progress, p);
    await first.api.openLevel(2);
    assert.equal(first.api.audio.spoken[0], 'apple');
    first.api.audio.finish(); await flush();
    first.api.home();
    const partial = loadProgress(first.localStorage, ids).progress;
    assert.deepEqual(partial.seen, [...p.seen, 'apple']);
    assert.deepEqual(partial.stats, p.stats);
    assert.deepEqual(partial.pendingLesson, p.pendingLesson);

    const h = createHarness(undefined, partial, 190 + count);
    await h.prepareBattle(2);
    assert.deepEqual(h.api.audio.spoken, LEVELS[1].wordIds);
    assert.equal(h.document.ids.get('wave-label')!.textContent, `已练 ${credit}/10`);
    h.api.begin();
    const answered = new Set<string>();
    for (let i = credit; i < 10; i++) {
      h.waitForQuestion();
      const q = h.api.state().question!;
      if (i === credit) assert.equal(q.word.theme, 'fruit');
      assert.ok(!words.includes(q.word.id) && !answered.has(q.word.id));
      answered.add(q.word.id);
      h.api.audio.finish(); await flush();
      h.document.click('answer', q.word.id); await flush();
      const loaded = loadProgress(h.localStorage, ids);
      assert.equal(loaded.status, 'ok');
      assert.equal(loaded.progress.mixedLessons, true);
      for (const id of words) assert.deepEqual(loaded.progress.stats[id], p.stats[id]);
      assert.equal(h.document.ids.get('wave-label')!.textContent, `已练 ${i + 1}/10`);
      if (i < 9) {
        assert.deepEqual(loaded.progress.pendingLesson?.words, [...words.slice(0, credit), ...answered]);
        if (i === credit) {
          const resumed = createHarness(undefined, loaded.progress);
          await resumed.api.openLevel(2);
          assert.equal(resumed.api.state().view, 'practice');
          assert.ok(!loaded.progress.pendingLesson!.words.includes(resumed.api.state().question!.word.id));
        }
      } else {
        assert.deepEqual(loaded.progress.completed, [1, 2]);
        assert.equal(loaded.progress.pendingLesson, undefined);
      }
      h.api.audio.finish(); await flush();
    }
    assert.ok(LEVELS[1].wordIds.every(id => answered.has(id)));
    assert.equal(answered.size, 10 - credit);
    h.frames(50); await flush();
    assert.equal(h.api.state().view, 'result');
    assert.match(h.document.app.innerHTML, /坚果守卫已加入花园/);
    await h.api.openLevel(3);
    assert.equal(h.api.audio.spoken.at(-1), 'mango');
  });
}

test('review words include earlier mistakes and stay fixed after an interruption', async () => {
  const p = freshProgress();
  p.completed = [1, 2];
  p.seen = WORDS.slice(0, 15).map(w => w.id);
  recordFirstChoice(p, 'panda', false);
  const h = createHarness(undefined, p);
  await h.startBattle(3);
  const first = h.api.state().question!.word.id;
  h.document.click('answer', first);
  const saved = loadProgress(h.localStorage, new Set(WORDS.map(w => w.id))).progress;
  const planned = saved.pendingLesson!.targets!;
  assert.deepEqual(planned.slice(0, 5), LEVELS[2].wordIds);
  assert.ok(planned.slice(5).includes('panda'));
  assert.ok(planned.slice(5).every(id => p.seen.includes(id)));
  for (const id of p.seen) if (!planned.includes(id)) recordFirstChoice(saved, id, false);

  const reopened = createHarness(undefined, saved);
  assert.match(reopened.document.app.innerHTML, /已练 1\/10，继续练 9 个词/);
  reopened.document.click('level', '3'); await flush();
  const submitted = new Set([first]);
  for (let i = 1; i < 10; i++) {
    assert.equal(reopened.api.state().battle, null);
    const id = reopened.api.state().question!.word.id;
    assert.ok(!submitted.has(id));
    submitted.add(id);
    reopened.api.audio.finish(); await flush();
    reopened.document.click('answer', id);
    reopened.api.audio.finish(); await flush();
    if (i < 9) reopened.document.click('practice-next');
  }
  assert.deepEqual(submitted, new Set(planned));
  assert.deepEqual(reopened.api.state().progress.completed, [1, 2, 3]);
  assert.equal(reopened.api.state().progress.pendingLesson, undefined);
});

for (const correct of [true, false]) {
  test(`a single remaining word resumes without combat and survives a reload during ${correct ? 'correct' : 'wrong'} feedback`, async () => {
    const level = LEGACY_LEVELS[23];
    const ids = new Set(WORDS.map(w => w.id));
    const initial = freshProgress();
    delete initial.mixedLessons;
    initial.completed = LEGACY_LEVELS.slice(0, 23).map(l => l.id);
    initial.seen = [...ids];
    for (const id of level.wordIds.slice(0, 4)) {
      recordFirstChoice(initial, id, true);
      recordLessonWord(initial, level.id, id);
    }
    // A separate practice just showed the fifth word. It must remain the one campaign target.
    const missing = level.wordIds[4];
    recordFirstChoice(initial, missing, true);
    const h = createHarness(undefined, initial);
    h.document.click('level', '24'); await flush();
    assert.equal(h.api.state().view, 'practice');
    assert.equal(h.api.state().battle, null);
    const q = h.api.state().question!;
    assert.equal(q.word.id, missing);
    assert.equal(new Set(q.options.map(w => w.id)).size, 3);
    assert.deepEqual(loadProgress(h.localStorage, ids).progress.pendingLesson, initial.pendingLesson);
    h.api.audio.finish(); await flush();
    h.document.click('answer', correct ? missing : q.options.find(w => w.id !== missing)!.id);
    await flush();

    const saved = loadProgress(h.localStorage, ids);
    assert.equal(saved.status, 'ok');
    assert.equal(saved.progress.pendingLesson, undefined);
    assert.deepEqual(saved.progress.completed, LEVELS.map(l => l.id));
    assert.equal(saved.progress.stats[missing].attempts, 2);
    assert.equal(saved.progress.stats[missing].starEarned, false);
    assert.equal(saved.progress.stats[missing].needsReview, !correct);
    const reopened = createHarness(undefined, saved.progress);
    assert.equal(reopened.document.actions.has('recap'), false);
    assert.match(reopened.document.app.innerHTML, /继续冒险 · 第 25 关/);
    assert.equal(reopened.api.state().progress.stats[missing].attempts, 2);

    h.api.audio.finish(); await flush();
    if (!correct) {
      h.frames(31);
      assert.equal(h.api.state().view, 'practice');
      h.document.click('mistake-continue'); await flush();
    }
    assert.equal(h.api.state().view, 'result');
    assert.equal(h.document.actions.has('recap'), false);
    assert.match(h.document.app.innerHTML, /data-id="25">进入下一关/);
    h.document.click('level', '25'); await flush();
    assert.equal(h.api.state().view, 'battle');
    assert.match(h.document.app.innerHTML, /综合复习/);
    assert.equal(loadProgress(h.localStorage, ids).progress.stats[missing].attempts, 2);
  });
}
