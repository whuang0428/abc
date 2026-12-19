import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import { freshProgress, loadProgress } from '../src/progress.ts';
import { LEVELS, WORDS } from '../src/content.ts';
import { PLANT_RULES } from '../src/battle.ts';
import type { PlantKind } from '../src/battle.ts';

// Full page-controller integration through its click listener. The DOM/audio
// ports remain controlled stubs: this is not a real tablet or listening test.
for (const levelId of [1, 2, 3]) {
  test(`page journey: learn, collect sun, plant, answer once, survive and reload level ${levelId}`, async t => {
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

    let pickedSuns = 0, spentSun = 0, answers = 0, correct = 0, mistakes = 0, continuedMistakes = 0;
    let wrongPauseAt: number | null = null;
    const encountered = new Set<string>();
    const rows = Array.from({ length: state.rows }, (_, row) => row);
    const occupied = (row: number, col: number) => state.plants.some(plant => plant.row === row && plant.col === col);
    const plant = (kind: PlantKind, row: number, col: number) => {
      if (state.sun < PLANT_RULES[kind].cost || state.cardCooldowns[kind] > 0 || occupied(row, col)) return;
      const card = h.document.elements.find(element => element.dataset.action === 'select-plant' && element.dataset.id === kind)!;
      if (!card.classList.contains('selected')) h.document.click('select-plant', kind);
      const before = state.plants.length;
      h.document.click('plant', `${row},${col}`);
      assert.equal(state.plants.length, before + 1, 'The rendered planting interaction must reach the battle');
      spentSun += PLANT_RULES[kind].cost;
    };
    const garden = () => {
      // Use only visible attackers and the displayed six-second warning.
      // Start with income, then cover roads before adding further sunflowers.
      if (state.elapsed < 26 && state.plants.filter(plant => plant.kind === 'sunflower').length < 2) {
        const row = rows.find(row => !occupied(row, 0));
        if (row !== undefined) plant('sunflower', row, 0);
        return;
      }
      const threats = [...state.zombies].sort((a, b) => a.x - b.x).map(enemy => enemy.row);
      const priorities = [...new Set([...threats, ...(state.nextWarning ? [state.nextWarning.row] : []), ...rows])];
      const uncovered = priorities.find(row => !state.plants.some(plant => plant.row === row && plant.kind === 'shooter') &&
        !state.zombies.some(enemy => enemy.row === row && enemy.x < 1.05));
      if (uncovered !== undefined) { plant('shooter', uncovered, 1); return; }
      const row = rows.find(row => !occupied(row, 0) && !state.zombies.some(enemy => enemy.row === row && enemy.x < 1));
      if (row !== undefined) plant('sunflower', row, 0);
    };

    // Each frame advances the real main.ts loop and Battle; no state/phase,
    // economy, statistics, or progression is assigned by this journey.
    for (let frame = 0; frame < 6000 && h.api.state().view === 'battle'; frame++) {
      if (h.api.state().audioPlaying) { h.api.audio.finish(); await flush(); }
      const continueButton = h.document.ids.get('mistake-continue');
      if (continueButton && !continueButton.disabled) {
        assert.equal(state.elapsed, wrongPauseAt, 'Explanation time cannot advance the battlefield');
        h.document.click('mistake-continue');
        assert.equal(state.phase, 'playing');
        continuedMistakes++;
        wrongPauseAt = null;
      }
      if (state.phase === 'playing') {
        for (const sun of [...state.suns]) {
          const before = state.sun;
          h.document.click('collect-sun', sun.id);
          assert.equal(state.sun, before + 25);
          pickedSuns++;
        }
        garden();
        if (h.api.state().questionReady) {
          const q = h.api.state().question!;
          assert.ok(h.document.app.innerHTML.includes(scenery), 'Review words keep the current lesson scenery');
          const chooseCorrect = answers !== 0;
          const choice = chooseCorrect ? q.word.id : q.options.find(word => word.id !== q.word.id)!.id;
          const beforeAmmo = state.ammo;
          h.document.click('answer', choice); await flush();
          answers++; encountered.add(q.word.id);
          assert.equal(q.answered, true); assert.equal(q.correct, chooseCorrect);
          if (chooseCorrect) {
            correct++;
            assert.equal(state.ammo, beforeAmmo + 1);
          } else {
            mistakes++; wrongPauseAt = state.elapsed;
            assert.equal(state.phase, 'paused'); assert.equal(state.ammo, beforeAmmo);
            const attempts = h.api.state().progress.stats[q.word.id].attempts;
            h.document.click('answer', q.word.id); await flush();
            assert.equal(h.api.state().progress.stats[q.word.id].attempts, attempts, 'Disabled choices cannot retry a mistake');
            assert.equal(state.ammo, beforeAmmo);
          }
        }
      }
      h.frames(1); await flush();
    }

    assert.equal(h.api.state().view, 'result', 'Journey must terminate through main.ts finish()');
    assert.ok(h.document.app.innerHTML.includes(scenery));
    assert.equal(state.phase, 'won');
    assert.equal(state.spawned, level.totalZombies); assert.equal(state.zombies.length, 0);
    assert.equal(mistakes, 1); assert.equal(continuedMistakes, 1);
    assert.ok(level.wordIds.every(id => encountered.has(id)), 'The lesson practices all five new words');
    assert.equal(state.shots, correct);
    assert.equal(state.ammo + state.ammoSpent, correct);
    assert.equal(state.sun + spentSun, pickedSuns * 25, 'Every earned sun came from a rendered collect click');
    assert.ok(state.ammoSpent > 0 && pickedSuns > 4);
    assert.ok(Math.abs(h.api.state().progress.seconds - state.elapsed) < 1e-7);
    assert.deepEqual(h.api.state().progress.completed, LEVELS.slice(0, levelId).map(item => item.id));
    assert.equal(Object.values(h.api.state().progress.stats).reduce((sum, stat) => sum + stat.attempts, 0), answers);
    assert.ok(Object.values(h.api.state().progress.stats).some(stat => stat.starEarned));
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
      answers, correct, mistakes, pickedSuns, ammoSpent: state.ammoSpent,
      rescuesUsed: state.rescues.filter(available => !available).length }));
  });
}
