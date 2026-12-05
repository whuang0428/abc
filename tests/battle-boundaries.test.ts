import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle, PLANT_RULES } from '../src/battle.ts';
import type { PlantKind } from '../src/battle.ts';

test('inherited rule names and malformed question IDs cannot corrupt battle state', () => {
  const battle = new Battle({ waves: 1 });
  const initial = structuredClone(battle.state);
  for (const kind of ['__proto__', 'constructor', 'toString', 'missing']) {
    assert.equal(battle.plant(kind as PlantKind, 0, 1), false);
  }
  assert.deepEqual(battle.state, initial);
  battle.start();
  for (const id of [null, undefined, 1, {}, '', '  ']) {
    assert.equal(battle.shoot(id as string), false);
  }
  assert.equal(battle.state.shots, 0);
  assert.equal(battle.state.projectiles.length, 0);
  assert.throws(() => new Battle({ waves: Number.MAX_SAFE_INTEGER + 1 }), RangeError);
});

test('a projectile hits the nearest live target and remaining projectiles stay ordered', () => {
  const battle = new Battle({ waves: 2 });
  battle.start();
  battle.state.zombies = [
    { id: 'far', row: 0, x: 0.6, hp: 3, biteElapsed: 0, targetId: null },
    { id: 'near', row: 0, x: 0.5, hp: 1, biteElapsed: 0, targetId: null },
  ];
  assert.equal(battle.shoot('nearest'), true);
  const otherLanes = battle.state.projectiles.slice(1).map(p => p.id);
  battle.update(0.05);
  assert.deepEqual(battle.state.zombies.map(z => [z.id, z.hp]), [['far', 3]]);
  assert.deepEqual(battle.state.projectiles.map(p => p.id), otherLanes);
  battle.update(2);
  assert.equal(battle.state.projectiles.length, 0);
  assert.equal(battle.state.zombies[0].hp, 3);
});

test('seeded play sequences preserve resources, entity identities, pause and terminal invariants', () => {
  for (let seed = 1; seed <= 40; seed++) {
    let state = seed;
    const random = () => ((state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 2 ** 32);
    const battle = new Battle({ waves: seed % 6 + 1, slow: seed % 2 === 0 });
    battle.start();
    let lastQuestion = '';
    let accepted = 0;
    for (let step = 0; step < 2500 && battle.state.phase === 'playing'; step++) {
      if (random() < 0.04) {
        battle.setPaused(true);
        const paused = structuredClone(battle.state);
        battle.update(1000);
        assert.equal(battle.shoot(`paused-${step}`), false);
        assert.equal(battle.plant('wall', 0, 1), false);
        assert.deepEqual(battle.state, paused);
        battle.setPaused(false);
      }
      if (random() < 0.08) {
        const kind = (['shooter', 'sunflower', 'wall'] as const)[Math.floor(random() * 3)];
        battle.plant(kind, Math.floor(random() * 3), Math.floor(random() * 5));
      }
      if (random() < 0.08 && battle.canAsk) {
        const id = `answer-${step}`;
        if (battle.shoot(id)) { accepted++; lastQuestion = id; }
      }
      assert.equal(battle.shoot(lastQuestion), false, 'An accepted question can never shoot twice');
      battle.update(random() * 0.15 + 0.001);
      const b = battle.state;
      assert.equal(b.shots, accepted, 'Only explicit accepted answers fire');
      assert.ok(Number.isFinite(b.elapsed) && b.elapsed >= 0);
      assert.ok(Number.isInteger(b.sun) && b.sun >= 0);
      assert.ok(b.wave >= 1 && b.wave <= b.totalWaves);
      assert.equal(new Set(b.plants.map(p => `${p.row},${p.col}`)).size, b.plants.length);
      const ids = [...b.plants, ...b.zombies, ...b.projectiles].map(entity => entity.id);
      assert.equal(new Set(ids).size, ids.length);
      for (const plant of b.plants) {
        assert.ok(plant.hp > 0 && plant.hp <= PLANT_RULES[plant.kind].hp);
        assert.ok(plant.row >= 0 && plant.row < 3 && plant.col >= 0 && plant.col < 5);
      }
      for (const zombie of b.zombies) assert.ok(zombie.hp > 0 && zombie.hp <= 3 && Number.isFinite(zombie.x));
      for (const pea of b.projectiles) assert.ok(pea.x < 5.8 && Number.isFinite(pea.x));
    }
    if (battle.state.phase === 'won' || battle.state.phase === 'lost') {
      const finished = structuredClone(battle.state);
      battle.update(1_000_000);
      battle.start();
      battle.setPaused(false);
      assert.equal(battle.shoot('finished'), false);
      assert.deepEqual(battle.state, finished);
    }
  }
});
