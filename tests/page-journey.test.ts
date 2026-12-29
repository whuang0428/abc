import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { freshProgress, loadProgress, recordFirstChoice, recordLessonWord } from '../src/progress.ts';
import { LEVELS, WORDS } from '../src/content.ts';

// Full page-controller integration through its click listener. The DOM/audio
// ports remain controlled stubs: this is not a real tablet or listening test.
for (const levelId of [1, 2, 3]) {
  test(`page journey: automatic defense, five answers and a reload at level ${levelId}`, async t => {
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
    for (let index = 0; index < 5; index++) {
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
    const mistakeAt = levelId === 3 ? 5 : 1;
    for (let turn = 1; turn <= 5; turn++) {
      for (let frame = 0; frame < 350 && !h.api.state().audioPlaying; frame++) h.frames(1);
      assert.equal(h.api.state().view, 'battle');
      assert.ok(state.plants.some(p => p.kind === 'shooter'), 'The child can play without collecting sun or planting');
      assert.equal(state.flagRow, flag);
      const q = h.api.state().question!;
      assert.equal(q.answered, false);
      assert.ok(level.wordIds.includes(q.word.id));
      assert.ok(!encountered.has(q.word.id));
      assert.equal(q.options.length, 3);
      assert.ok(h.document.app.innerHTML.includes(scenery));
      assert.equal(h.document.ids.get('wave-label')!.textContent, `已练 ${turn - 1}/5`);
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
      assert.equal(saved.progress.completed.includes(levelId), turn === 5, 'The fifth submission persists before feedback ends');
      if (turn < 5) {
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
    assert.match(h.document.app.innerHTML, /本关 5 个词都练完啦/);
    assert.ok(state.spawned < level.totalZombies, 'Completing the lesson never waits for every enemy');
    assert.deepEqual(encountered, new Set(level.wordIds));
    assert.ok(state.ammoSpent > 0, 'A correct answer powers an actual attack');
    assert.ok(Math.abs(h.api.state().progress.seconds - state.elapsed) < 1e-7);
    assert.deepEqual(h.api.state().progress.completed, LEVELS.slice(0, levelId).map(item => item.id));
    assert.equal(Object.values(h.api.state().progress.stats).reduce((sum, stat) => sum + stat.attempts, 0), 5);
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

for (const correct of [true, false]) {
  test(`a single remaining word resumes without combat and survives a reload during ${correct ? 'correct' : 'wrong'} feedback`, async () => {
    const level = LEVELS[23];
    const ids = new Set(WORDS.map(w => w.id));
    const initial = freshProgress();
    initial.completed = LEVELS.slice(0, 23).map(l => l.id);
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
    assert.ok(reopened.document.actions.has('recap'));
    assert.equal(reopened.api.state().progress.stats[missing].attempts, 2);

    h.api.audio.finish(); await flush();
    if (!correct) {
      h.frames(31);
      assert.equal(h.api.state().view, 'practice');
      h.document.click('mistake-continue'); await flush();
    }
    assert.equal(h.api.state().view, 'result');
    assert.ok(h.document.actions.has('recap'));
    h.document.click('recap');
    assert.match(h.document.app.innerHTML, /十二座花园都练完啦/);
    assert.equal(loadProgress(h.localStorage, ids).progress.stats[missing].attempts, 2);
  });
}
