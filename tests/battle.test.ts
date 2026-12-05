import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle, PLANT_RULES } from '../src/battle.ts';

function until(battle: Battle, condition: () => boolean, budget = 20): void {
  let elapsed = 0;
  while (!condition() && elapsed < budget) {
    battle.update(0.01);
    elapsed += 0.01;
  }
  assert.ok(condition(), 'Expected simulation condition within time budget');
}

test('ready state has an affordable independent defense and starts only once', () => {
  const battle = new Battle({ waves: 4 });
  assert.equal(battle.state.phase, 'ready');
  assert.equal(battle.state.sun, 100);
  assert.deepEqual(battle.state.plants.map(({ row, col, kind }) => ({ row, col, kind })), [
    { row: 0, col: 0, kind: 'shooter' },
    { row: 1, col: 0, kind: 'shooter' },
    { row: 2, col: 0, kind: 'shooter' },
  ]);
  battle.update(60);
  assert.equal(battle.state.elapsed, 0);
  assert.equal(battle.canAsk, false);
  battle.start();
  battle.start();
  assert.equal(battle.state.wave, 1);
  assert.equal(battle.state.zombies.length, 3);
  assert.equal(battle.canAsk, true);
});

test('planting validates funds, cells, bounds, and phase without charging failures', () => {
  const battle = new Battle({ waves: 1 });
  assert.equal(battle.plant('wall', 0, 1), true);
  assert.equal(battle.state.sun, 100 - PLANT_RULES.wall.cost);
  assert.equal(battle.plant('wall', 0, 1), false);
  assert.equal(battle.plant('shooter', 1, 1), false);
  assert.equal(battle.plant('wall', -1, 1), false);
  assert.equal(battle.plant('wall', 3, 1), false);
  assert.equal(battle.plant('wall', 1, 5), false);
  assert.equal(battle.plant('wall', 1.2, 1), false);
  assert.equal(battle.plant('wall', 1, Number.NaN), false);
  assert.equal(battle.state.sun, 50);
  assert.equal(battle.plant('sunflower', 1, 1), true);
  assert.equal(battle.state.sun, 0);
  battle.start();
  battle.setPaused(true);
  battle.state.sun = 100;
  assert.equal(battle.plant('wall', 2, 1), false);
  assert.equal(battle.state.sun, 100);
});

test('accepted answer shoots once per live shooter and cannot be replayed', () => {
  const battle = new Battle({ waves: 1 });
  assert.equal(battle.shoot('before-start'), false);
  battle.start();
  assert.equal(battle.shoot(''), false);
  assert.equal(battle.shoot('question-1'), true);
  assert.equal(battle.state.projectiles.length, 3);
  assert.equal(battle.state.shots, 1);
  assert.equal(battle.shoot('question-1'), false);
  assert.equal(battle.shoot('question-2'), false);
  assert.equal(battle.canAsk, false);
  battle.update(2);
  assert.deepEqual(battle.state.zombies.map(({ hp }) => hp), [2, 2, 2]);
  assert.equal(battle.state.projectiles.length, 0);
  assert.equal(battle.canAsk, true);
  assert.equal(battle.shoot('question-1'), false);
  assert.equal(battle.shoot('question-2'), true);
});

test('empty lanes do not transfer their projectile damage to another lane', () => {
  const battle = new Battle({ waves: 2 });
  battle.start();
  battle.state.zombies = battle.state.zombies.filter(({ row }) => row === 0);
  battle.state.zombies[0]!.x = 2;
  battle.shoot('lane-check');
  battle.update(2);
  assert.equal(battle.state.zombies[0]!.hp, 2);
  assert.equal(battle.state.projectiles.length, 0);
  assert.equal(battle.state.phase, 'playing');
});

test('pausing freezes projectiles, enemies, production, and active time', () => {
  const battle = new Battle({ waves: 2 });
  battle.plant('sunflower', 0, 1);
  battle.start();
  battle.update(14.5);
  battle.shoot('pause-shot');
  battle.update(0.2);
  battle.setPaused(true);
  const pausedState = structuredClone(battle.state);
  battle.update(600);
  assert.deepEqual(battle.state, pausedState);
  assert.equal(battle.canAsk, false);
  battle.setPaused(false);
  battle.update(0.1);
  assert.ok(Math.abs(battle.state.elapsed - 14.8) < 1e-7);
  assert.equal(battle.state.sun, 50);
});

test('system and each sunflower produce on their own active-time intervals', () => {
  const battle = new Battle({ waves: 1 });
  battle.plant('sunflower', 0, 1);
  battle.start();
  battle.update(14.99);
  assert.equal(battle.state.sun, 50);
  battle.update(0.02);
  assert.equal(battle.state.sun, 100);
  battle.plant('sunflower', 1, 1);
  assert.equal(battle.state.sun, 50);
  battle.update(14.98);
  assert.equal(battle.state.sun, 50);
  battle.update(0.01);
  assert.equal(battle.state.sun, 100);
  battle.update(0.01);
  assert.equal(battle.state.sun, 125);
});

test('wave intermission also pauses and cannot ask questions', () => {
  const battle = new Battle({ waves: 2 });
  battle.start();
  for (const zombie of battle.state.zombies) zombie.hp = 1;
  battle.shoot('clear-wave');
  until(battle, () => battle.state.zombies.length === 0);
  assert.equal(battle.state.wave, 1);
  assert.equal(battle.canAsk, false);
  assert.ok(Math.abs(battle.state.waveDelay - 3) < 1e-7);
  battle.setPaused(true);
  battle.update(30);
  assert.equal(battle.state.waveDelay, 3);
  battle.setPaused(false);
  battle.update(2.9);
  assert.equal(battle.state.wave, 1);
  battle.update(0.11);
  assert.equal(battle.state.wave, 2);
  assert.equal(battle.state.zombies.length, 3);
});

test('walls block and take bites before enemies proceed', () => {
  const battle = new Battle({ waves: 1 });
  battle.plant('wall', 0, 4);
  battle.start();
  battle.update(30);
  const wall = battle.state.plants.find(({ kind }) => kind === 'wall');
  assert.ok(wall);
  assert.ok(wall.hp < 12 && wall.hp > 0);
  assert.ok(Math.abs(battle.state.zombies[0]!.x - 4.45) < 1e-7);
  battle.update(30);
  assert.equal(battle.state.plants.some(({ kind }) => kind === 'wall'), false);
  assert.ok(battle.state.zombies[0]!.x < 4.45);
});

test('assistance changes only movement speed, including the same biting rate', () => {
  const normal = new Battle({ waves: 1 });
  const slow = new Battle({ waves: 1, slow: true });
  normal.start();
  slow.start();
  normal.update(20);
  slow.update(20);
  const normalDistance = 5.4 - normal.state.zombies[0]!.x;
  const slowDistance = 5.4 - slow.state.zombies[0]!.x;
  assert.ok(Math.abs(slowDistance / normalDistance - 0.75) < 1e-7);
  assert.equal(normal.state.sun, slow.state.sun);
  for (const battle of [normal, slow]) {
    for (const zombie of battle.state.zombies) zombie.x = 0.45;
    battle.update(2.01);
    assert.deepEqual(battle.state.plants.map(({ hp }) => hp), [3, 3, 3]);
  }
});

test('three initial shooters can finish all six waves without upgrades', () => {
  const battle = new Battle({ waves: 6 });
  battle.start();
  let answerNumber = 0;
  let sinceAnswer = 6;
  for (let frame = 0; frame < 6_000 && battle.state.phase === 'playing'; frame += 1) {
    if (battle.canAsk && sinceAnswer >= 6) {
      assert.equal(battle.shoot(`answer-${answerNumber++}`), true);
      sinceAnswer = 0;
    }
    battle.update(0.05);
    sinceAnswer += 0.05;
  }
  assert.equal(battle.state.phase, 'won');
  assert.equal(battle.state.wave, 6);
  assert.equal(battle.state.shots, 18);
  assert.equal(battle.state.plants.length, 3);
  assert.equal(battle.state.zombies.length, 0);
  const finalState = structuredClone(battle.state);
  battle.update(100);
  battle.start();
  battle.setPaused(true);
  assert.equal(battle.plant('wall', 0, 1), false);
  assert.equal(battle.shoot('after-win'), false);
  assert.deepEqual(battle.state, finalState);
});

test('without answering a breached lane ends the battle and freezes its state', () => {
  const battle = new Battle({ waves: 4 });
  battle.start();
  battle.update(120);
  assert.equal(battle.state.phase, 'lost');
  assert.ok(battle.state.zombies.some(({ x }) => x <= -0.5));
  const finalState = structuredClone(battle.state);
  battle.update(100);
  battle.setPaused(false);
  assert.deepEqual(battle.state, finalState);
  assert.equal(battle.canAsk, false);
  assert.equal(battle.shoot('after-loss'), false);
});

test('invalid deltas cannot corrupt the state and invalid wave counts are rejected', () => {
  const battle = new Battle({ waves: 1 });
  battle.start();
  const snapshot = structuredClone(battle.state);
  for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) battle.update(dt);
  assert.deepEqual(battle.state, snapshot);
  for (const waves of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => new Battle({ waves }), RangeError);
  }
});
