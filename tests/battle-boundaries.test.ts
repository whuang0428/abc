import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle, PLANT_RULES } from '../src/battle.ts';
import type { BattleOptions } from '../src/battle.ts';

const configurations: BattleOptions[] = [
  { rows: 3, totalZombies: 8, spawnInterval: 20 },
  { rows: 5, totalZombies: 10, spawnInterval: 19 },
  { rows: 5, totalZombies: 12, spawnInterval: 17 },
  { rows: 5, totalZombies: 14, spawnInterval: 15 },
  { rows: 5, totalZombies: 16, spawnInterval: 13 },
  { rows: 5, totalZombies: 18, spawnInterval: 11.5 },
];

test('6000 seeded schedules are reproducible, balanced, cover each bag and never repeat adjacent roads', () => {
  for (const config of configurations) {
    for (let seed = 0; seed < 1000; seed++) {
      const first = new Battle({ ...config, seed }).state.spawnSchedule;
      assert.deepEqual(first, new Battle({ ...config, seed }).state.spawnSchedule);
      assert.equal(first.length, config.totalZombies);
      const counts = Array<number>(config.rows).fill(0);
      first.forEach((spawn, index) => {
        assert.equal(spawn.at, 30 + index * config.spawnInterval);
        if (index) assert.notEqual(spawn.row, first[index - 1].row);
        counts[spawn.row]++;
      });
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
      for (let offset = 0; offset + config.rows <= first.length; offset += config.rows) {
        assert.equal(new Set(first.slice(offset, offset + config.rows).map(spawn => spawn.row)).size, config.rows);
      }
    }
  }
});

test('plant placement, reward rate, sun collection and enemy survival do not change the entry schedule', () => {
  const passive = new Battle({ ...configurations[5], seed: 12345 });
  const active = new Battle({ ...configurations[5], seed: 12345 });
  passive.start(); active.start();
  active.state.sun = 10000;
  for (let step = 0; step < 1000; step++) {
    passive.update(0.1); active.update(0.1);
    for (const sun of [...active.state.suns]) active.collectSun(sun.id);
    for (let row = 0; row < active.state.rows; row++) active.plant('shooter', row, 0);
    if (active.canAsk && step % 80 === 0) active.grantAmmo(`answer-${step}`);
  }
  assert.equal(passive.state.phase, 'playing');
  assert.equal(active.state.phase, 'playing');
  assert.deepEqual(passive.state.spawnSchedule, active.state.spawnSchedule);
  assert.equal(passive.state.spawned, active.state.spawned);
  assert.notEqual(passive.state.zombies.length, active.state.zombies.length);
});

test('projectiles hit the nearest live target and compact without changing remaining order', () => {
  const battle = new Battle({ ...configurations[0], seed: 1 });
  battle.start();
  battle.state.zombies = [
    { id: 'far', row: 0, x: 0.6, hp: 3, biteElapsed: 0, targetId: null },
    { id: 'near', row: 0, x: 0.5, hp: 1, biteElapsed: 0, targetId: null },
  ];
  battle.state.projectiles = [
    { id: 'hit', row: 0, x: 0.3 },
    { id: 'other-row-1', row: 1, x: 0.3 },
    { id: 'other-row-2', row: 2, x: 0.3 },
  ];
  battle.update(0.05);
  assert.deepEqual(battle.state.zombies.map(enemy => [enemy.id, enemy.hp]), [['far', 3]]);
  assert.deepEqual(battle.state.projectiles.map(pea => pea.id), ['other-row-1', 'other-row-2']);
  battle.update(2);
  assert.equal(battle.state.projectiles.length, 0);
  assert.equal(battle.state.zombies[0].hp, 3);
});

test('40 seeded mixed-play sequences preserve resource, identity, pause and terminal invariants', () => {
  for (let seed = 1; seed <= 40; seed++) {
    let rng = seed;
    const random = () => ((rng = Math.imul(rng, 1664525) + 1013904223 >>> 0) / 4294967296);
    const battle = new Battle({ ...configurations[seed % configurations.length], seed, slow: seed % 2 === 0 });
    battle.start();
    let lastQuestion = '';
    let accepted = 0;
    for (let step = 0; step < 5000 && battle.state.phase === 'playing'; step++) {
      if (random() < 0.02) {
        battle.setPaused(true);
        const paused = structuredClone(battle.state);
        battle.update(1000);
        assert.equal(battle.grantAmmo(`paused-${step}`), false);
        assert.equal(battle.plant('wall', 0, 1), false);
        assert.deepEqual(battle.state, paused);
        battle.setPaused(false);
      }
      if (random() < 0.6) for (const sun of [...battle.state.suns]) battle.collectSun(sun.id);
      if (random() < 0.08) {
        const kind = (['shooter', 'sunflower', 'wall'] as const)[Math.floor(random() * 3)];
        battle.plant(kind, Math.floor(random() * battle.state.rows), Math.floor(random() * 5));
      }
      if (random() < 0.01) battle.removePlant(Math.floor(random() * battle.state.rows), Math.floor(random() * 5));
      if (random() < 0.08 && battle.canAsk) {
        const id = `answer-${step}`;
        if (battle.grantAmmo(id)) { accepted++; lastQuestion = id; }
      }
      assert.equal(battle.grantAmmo(lastQuestion), false, 'An accepted question cannot grant twice');
      battle.update(random() * 0.15 + 0.001);
      const state = battle.state;
      assert.equal(state.shots, accepted);
      assert.equal(state.ammo + state.ammoSpent, accepted * 3);
      assert.ok(Number.isFinite(state.elapsed) && state.elapsed >= 0);
      assert.ok(Number.isInteger(state.sun) && state.sun >= 0);
      assert.ok(Number.isInteger(state.ammo) && state.ammo >= 0 && state.ammo <= 12);
      assert.ok(state.spawned >= 0 && state.spawned <= state.totalZombies);
      assert.equal(new Set(state.plants.map(plant => `${plant.row},${plant.col}`)).size, state.plants.length);
      const ids = [...state.plants, ...state.zombies, ...state.projectiles, ...state.suns].map(entity => entity.id);
      assert.equal(new Set(ids).size, ids.length);
      for (const plant of state.plants) {
        assert.ok(plant.hp > 0 && plant.hp <= PLANT_RULES[plant.kind].hp);
        assert.ok(plant.row >= 0 && plant.row < state.rows && plant.col >= 0 && plant.col < 5);
        assert.ok(plant.attackCooldown >= 0 && plant.attackCooldown <= 1.5);
      }
      for (const enemy of state.zombies) assert.ok(enemy.hp > 0 && enemy.hp <= 3 && Number.isFinite(enemy.x));
      for (const pea of state.projectiles) assert.ok(pea.x < 5.8 && Number.isFinite(pea.x));
      for (const sun of state.suns) assert.ok(sun.age >= 0 && sun.age < 20 && sun.value === 25);
      for (const count of state.rescueActivations) assert.ok(count === 0 || count === 1);
    }
    if (battle.state.phase === 'won' || battle.state.phase === 'lost') {
      const finished = structuredClone(battle.state);
      battle.update(1_000_000);
      battle.start();
      battle.setPaused(false);
      assert.equal(battle.grantAmmo('finished'), false);
      assert.deepEqual(battle.state, finished);
    }
  }
});
