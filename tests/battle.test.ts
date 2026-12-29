import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/battle.ts';
import type { BattleOptions, PlantKind, Zombie } from '../src/battle.ts';
import { LESSON_SIZE, PRESSURE_LEVELS } from '../src/content.ts';

const options: BattleOptions = { rows: 3, totalZombies: 8, spawnInterval: 20, seed: 123 };
const zombie = (id: string, row: number, x = 5.4, hp = 3): Zombie => ({ id, row, x, hp, biteElapsed: 0, targetId: null });
const collectAll = (battle: Battle) => { for (const sun of [...battle.state.suns]) battle.collectSun(sun.id); };
function fundedBattle(rows: 3 | 5 = 3): Battle {
  const battle = new Battle({ ...options, rows });
  battle.start();
  battle.state.sun = 1000;
  return battle;
}

function battleWithShooters(...cells: [number, number][]): Battle {
  const battle = fundedBattle();
  for (const [row, col] of cells) {
    if (battle.state.plants.length) battle.update(7.5);
    assert.ok(battle.plant('shooter', row, col));
  }
  return battle;
}

test('empty zero-resource start and first warning at 24 seconds, first enemy at 30', () => {
  const battle = new Battle(options);
  assert.equal(battle.state.phase, 'ready');
  assert.equal(battle.state.sun, 0);
  assert.equal(battle.state.ammo, 0);
  assert.deepEqual(battle.state.plants, []);
  assert.deepEqual(battle.state.zombies, []);
  assert.equal(battle.canAsk, false);
  battle.start();
  battle.start();
  battle.update(23.9);
  assert.equal(battle.state.nextWarning, null);
  battle.update(0.1);
  assert.equal(battle.state.nextWarning?.row, battle.state.spawnSchedule[0].row);
  assert.ok(Math.abs(battle.state.nextWarning!.secondsUntil - 6) < 1e-7);
  battle.update(5.9);
  assert.equal(battle.state.spawned, 0);
  battle.update(0.1);
  assert.equal(battle.state.spawned, 1);
  assert.equal(battle.state.zombies.length, 1);
  assert.equal(battle.state.zombies[0].row, battle.state.spawnSchedule[0].row);
  battle.update(20);
  assert.equal(battle.state.spawned, 2, 'Second enemy appears while the first is still alive');
});

test('sky sun is manually collectible while falling, expires at 20 seconds and cannot be collected twice', () => {
  const battle = new Battle(options);
  battle.start();
  battle.update(1);
  const sun = battle.state.suns[0];
  assert.equal(sun.age, 0);
  assert.equal(sun.fallDuration, 3);
  assert.equal(battle.state.sun, 0);
  assert.equal(battle.collectSun(sun.id), true);
  assert.equal(battle.collectSun(sun.id), false);
  assert.equal(battle.state.sun, 25);
  battle.update(6);
  assert.equal(battle.state.suns.length, 3, 'Four initial suns at 1, 3, 5 and 7 seconds');
  collectAll(battle);
  assert.equal(battle.state.sun, 100);
  assert.equal(battle.plant('shooter', 0, 0), true, 'First shooter is affordable at 7 seconds');
  battle.update(8);
  const expiring = battle.state.suns[0].id;
  battle.update(19.9);
  assert.ok(battle.state.suns.some(item => item.id === expiring));
  battle.update(0.1);
  assert.equal(battle.state.suns.some(item => item.id === expiring), false);
  assert.equal(battle.collectSun(expiring), false);
  assert.equal(battle.state.sun, 0, 'Uncollected suns never become money');
});

test('two-sunflower opening still buys its first shooter before the first enemy', () => {
  const battle = new Battle(options);
  battle.start();
  for (let step = 0; step < 300; step++) {
    battle.update(0.1);
    collectAll(battle);
    const flowers = battle.state.plants.filter(plant => plant.kind === 'sunflower');
    if (flowers.length < 2) battle.plant('sunflower', flowers.length, 0);
    else if (battle.plant('shooter', battle.state.spawnSchedule[0].row, 1)) break;
  }
  assert.equal(battle.state.plants.filter(plant => plant.kind === 'sunflower').length, 2);
  assert.equal(battle.state.plants.filter(plant => plant.kind === 'shooter').length, 1);
  assert.ok(battle.state.elapsed <= 25.6);
  assert.equal(battle.state.spawned, 0);
});

test('sunflowers emit collectible sun after 15 seconds without automatically crediting it', () => {
  const battle = fundedBattle();
  battle.plant('sunflower', 2, 4);
  const balance = battle.state.sun;
  battle.update(14.9);
  assert.equal(battle.state.suns.some(sun => sun.source === 'sunflower'), false);
  battle.update(0.1);
  const sun = battle.state.suns.find(item => item.source === 'sunflower')!;
  assert.equal(battle.state.sun, balance);
  assert.deepEqual([sun.x, sun.row, sun.value, sun.fallDuration], [4, 2, 25, 0]);
  battle.collectSun(sun.id);
  assert.equal(battle.state.sun, balance + 25);
});

test('plants respect cost, exact card cooldown, occupancy, bounds and shovel retains cooldown', () => {
  const battle = fundedBattle(5);
  assert.equal(battle.plant('shooter', 4, 4), true);
  assert.equal(battle.state.sun, 900);
  assert.equal(battle.state.plants[0].hp, 4);
  assert.equal(battle.plant('sunflower', 4, 4), false);
  assert.equal(battle.plant('shooter', 0, 0), false);
  assert.equal(battle.removePlant(4, 4), true);
  assert.equal(battle.removePlant(4, 4), false);
  assert.equal(battle.state.sun, 900);
  assert.equal(battle.state.cardCooldowns.shooter, 7.5);
  assert.equal(battle.plant('shooter', 4, 4), false);
  battle.update(7.5);
  assert.equal(battle.state.cardCooldowns.shooter, 0);
  assert.equal(battle.plant('shooter', 4, 4), true);
  for (const [row, col] of [[-1, 0], [5, 0], [0, 5], [0, -1], [0.5, 1], [0, NaN], [Infinity, 0]]) {
    assert.equal(battle.plant('wall', row, col), false);
  }
  assert.equal(battle.plant('wall', 0, 0), true);
  assert.equal(battle.state.plants.find(plant => plant.kind === 'wall')!.hp, 12);
  battle.update(19.99);
  assert.equal(battle.plant('wall', 1, 0), false);
  battle.update(0.01);
  assert.equal(battle.plant('wall', 1, 0), true);
});

test('answer rewards are idempotent, never block learning, and are unlocked by first shooter even after shovelling', () => {
  const battle = fundedBattle();
  assert.equal(battle.grantAmmo('before-shooter'), false);
  battle.plant('shooter', 0, 0);
  assert.equal(battle.canAsk, true);
  assert.equal(battle.grantAmmo('one'), true);
  assert.equal(battle.grantAmmo('one'), false);
  assert.equal(battle.state.ammo, 1);
  for (let reward = 2; reward <= 12; reward++) {
    assert.equal(battle.canAsk, true);
    assert.equal(battle.grantAmmo(`question-${reward}`), true);
    assert.equal(battle.state.ammo, reward);
  }
  assert.equal(battle.state.ammo, 12);
  assert.equal(battle.canAsk, true);
  assert.equal(battle.grantAmmo('after-full'), true);
  assert.equal(battle.grantAmmo('after-full'), false);
  assert.equal(battle.state.ammo, 13);
  battle.state.ammo = 0;
  battle.removePlant(0, 0);
  assert.equal(battle.canAsk, true, 'Questions remain available after the first shooter was planted');
  assert.equal(battle.state.shots, 13);
});

test('automatic firing waits for a forward same-road target and does not block new questions', () => {
  const battle = fundedBattle();
  battle.plant('shooter', 0, 2);
  battle.grantAmmo('ammo');
  battle.update(2);
  assert.equal(battle.state.ammo, 1);
  battle.state.zombies = [zombie('other-row', 1), zombie('behind', 0, 0)];
  battle.update(0.1);
  assert.equal(battle.state.ammoSpent, 0);
  battle.state.zombies.push(zombie('ahead', 0));
  battle.update(0.05);
  assert.equal(battle.state.ammo, 0);
  assert.deepEqual(battle.state.projectiles.map(p => p.delay), [0, .13, .26]);
  assert.equal(battle.canAsk, true);
  assert.equal(battle.questionDue, false, 'Wait for the burst to finish before showing the next prompt');
  assert.equal(battle.grantAmmo('during-flight'), true);
  battle.update(1.4);
  assert.equal(battle.state.ammoSpent, 1);
  assert.equal(battle.questionDue, true);
  battle.state.zombies.push(zombie('another', 0));
  battle.update(0.1);
  assert.equal(battle.state.ammoSpent, 2);
  assert.equal(battle.state.zombies.find(enemy => enemy.id === 'other-row')!.hp, 3);
});

test('one answer powers three distinct shots on one road and cools down all three shooters', () => {
  const battle = battleWithShooters([0, 0], [0, 1], [0, 2]);
  const { state } = battle;
  state.zombies = [zombie('full-health', 0)];
  assert.ok(battle.grantAmmo('one'));
  battle.update(0.05);
  assert.deepEqual(state.firedRows, [0]);
  assert.deepEqual(state.projectiles.map(pea => pea.x).sort((a, b) => a - b), [0.3, 1.3, 2.3]);
  assert.deepEqual(state.plants.map(plant => plant.attackCooldown), [1.5, 1.5, 1.5]);
  assert.equal(state.ammo, 0);
  assert.equal(state.ammoSpent, 1);
  battle.update(1.2);
  assert.equal(state.zombies.length, 0);
});

test('distance to home outranks planting order, distance to shooter and a spent rescue', () => {
  const battle = battleWithShooters([0, 4], [2, 0]);
  battle.state.zombies = [zombie('far', 0, 4.45), zombie('undefended', 1, 0.5), zombie('near', 2, 2)];
  battle.state.rescues[0] = false;
  battle.grantAmmo('first');
  battle.update(0.05);
  assert.deepEqual(battle.state.firedRows, [2, 0]);
  assert.deepEqual(battle.state.projectiles.filter(p => p.boosted).map(p => p.row), [2, 2, 2]);
  battle.update(1);
  assert.deepEqual(battle.state.zombies.map(enemy => enemy.hp), [2.75, 3]);
});

test('equal threats prioritize roads without a rescue before rotation', () => {
  const battle = battleWithShooters([0, 0], [2, 0]);
  battle.state.zombies = [zombie('safe', 0), zombie('unprotected', 2)];
  battle.state.rescues[2] = false;
  battle.grantAmmo('one');
  battle.update(0.05);
  assert.deepEqual(battle.state.projectiles.filter(p => p.boosted).map(p => p.row), [2, 2, 2]);
  assert.deepEqual(battle.state.firedRows, [2, 0]);
});

test('equally distant threats rotate boosted fire regardless of planting order', () => {
  const battle = battleWithShooters([2, 0], [0, 0], [1, 0]);
  const roads: number[] = [];
  for (let turn = 0; turn < 6; turn++) {
    battle.state.zombies = [0, 1, 2].map(row => zombie(`target-${turn}-${row}`, row));
    battle.state.ammo = 1;
    battle.update(0.05);
    roads.push(battle.state.projectiles.find(p => p.boosted)!.row);
    battle.update(1.35);
  }
  assert.deepEqual(roads, [0, 1, 2, 0, 1, 2]);
  assert.equal(battle.state.ammoSpent, 6);
});

test('a burst only includes shooters able to hit the chosen enemy, even on the same road', () => {
  const battle = battleWithShooters([0, 0], [0, 1], [0, 3]);
  const { state } = battle;
  state.zombies = [zombie('passed-front-shooter', 0, 2), zombie('behind', 0)];
  battle.grantAmmo('one');
  battle.update(0.05);
  assert.deepEqual(state.projectiles.filter(p => p.boosted).map(p => p.x), [1.3, 0.3, 1.3]);
  assert.deepEqual(state.projectiles.filter(p => !p.boosted).map(p => p.x), [3.3]);
  battle.update(0.5);
  assert.deepEqual(state.zombies.map(enemy => enemy.hp), [2.75]);
});

test('a correct answer can immediately reinforce an ordinary attack during its cooldown', () => {
  const battle = battleWithShooters([0, 0], [1, 0]);
  battle.state.zombies = [zombie('near', 0, 2), zombie('far', 1)];
  battle.update(0.5);
  assert.equal(battle.state.zombies[0].hp, 2.75);
  assert.ok(battle.state.plants[0].attackCooldown > 0);
  battle.grantAmmo('first');
  battle.update(0.05);
  assert.deepEqual(battle.state.firedRows, [0]);
  assert.equal(battle.state.ammoSpent, 1);
  battle.update(.8);
  assert.deepEqual(battle.state.zombies.map(z => z.id), ['far']);
});

test('an enemy already covered by incoming damage does not consume the next burst', () => {
  const battle = battleWithShooters([0, 0], [0, 1], [2, 0]);
  const { state } = battle;
  state.zombies = [zombie('near', 0, 3, 2), zombie('behind', 0, 3.5), zombie('other-road', 2, 4)];
  state.projectiles.push({ id: 'incoming', row: 0, x: 0.3, boosted: true });
  battle.grantAmmo('finish-near');
  battle.update(0.05);
  assert.deepEqual(state.firedRows, [0, 2]);
  assert.equal(state.projectiles.length, 3);
  assert.deepEqual(state.plants.map(plant => plant.attackCooldown), [0, 1.5, 1.5]);
  assert.deepEqual(battle.danger, { row: 0, covered: true }, 'The next enemy is guarded while the first is still intercepting shots');
  battle.grantAmmo('help-other-road');
  battle.update(0.05);
  assert.deepEqual(state.firedRows, [2]);
  battle.update(1.2);
  assert.deepEqual(state.zombies.map(enemy => enemy.hp), [2.75]);
});

test('firing roads include simultaneous volleys even after a close hit in the same frame', () => {
  const battle = battleWithShooters([0, 0], [2, 0], [2, 1]);
  battle.state.zombies = [zombie('near', 0, 0.45), zombie('far', 2)];
  battle.state.ammo = 2;
  battle.update(0.1);
  assert.deepEqual(battle.state.firedRows, [0, 2]);
  assert.equal(battle.state.ammoSpent, 2);
  assert.equal(battle.state.zombies[0].hp, 2);
  assert.deepEqual(battle.state.projectiles.map(pea => pea.row), [0, 0, 2, 2, 2]);
  battle.update(0.1);
  assert.deepEqual(battle.state.firedRows, []);
});

test('listening, thinking, and repeated audio all freeze the entire world until submission', () => {
  const battle = fundedBattle();
  const row = battle.state.spawnSchedule[0].row;
  battle.update(29);
  battle.plant('shooter', row, 0);
  battle.plant('sunflower', row, 1);
  battle.grantAmmo('previous');
  battle.update(1);
  assert.equal(battle.state.projectiles.length, 3);
  const frozen = structuredClone(battle.state);
  battle.beginQuestion();
  for (let i = 0; i < 4; i++) {
    assert.equal(battle.focus, 'listening');
    battle.update(20);
    battle.finishPrompt();
    battle.update(90);
    assert.equal(battle.focus, 'thinking');
    battle.setPaused(true);
    battle.update(100);
    battle.setPaused(false);
    assert.equal(battle.selectRow(row), false);
    assert.equal(battle.removePlant(row, 0), false);
    assert.equal(battle.collectSun(frozen.suns[0].id), false);
    assert.deepEqual(battle.state, frozen);
    battle.beginReplay();
  }
  battle.endQuestion();
  battle.finishPrompt();
  battle.beginReplay();
  battle.update(1);
  assert.equal(battle.focus, null);
  assert.ok(Math.abs(battle.state.elapsed - 31) < 1e-7);
});

test('ordinary shots can independently defeat a full-health enemy with no rewards', () => {
  const battle = battleWithShooters([0, 0]);
  const { state } = battle;
  state.zombies = [zombie('first', 0)];
  battle.update(.05);
  assert.equal(state.projectiles.length, 1);
  assert.equal(state.projectiles[0].boosted, false);
  battle.update(1.25);
  assert.equal(state.zombies[0].hp, 2.75);
  battle.update(17);
  assert.deepEqual(state.zombies, []);
  assert.equal(state.ammoSpent, 0);
  assert.equal(state.shots, 0);
});

test('multiple shooters reserve in-flight damage instead of overshooting the first enemy', () => {
  const battle = battleWithShooters([0, 0], [0, 1], [0, 2]);
  battle.state.zombies = [zombie('one-hit', 0, 5.4, 1)];
  battle.state.ammo = 12;
  battle.update(0.05);
  assert.equal(battle.state.ammoSpent, 1);
  assert.equal(battle.state.projectiles.length, 1);
  battle.update(2);
  assert.equal(battle.state.ammoSpent, 1);
  assert.equal(battle.state.ammo, 11);
  assert.equal(battle.state.zombies.length, 0);
});

test('pause freezes all timers and blocks resource, planting, shovel and reward actions', () => {
  const battle = fundedBattle();
  battle.plant('sunflower', 1, 0);
  battle.plant('shooter', 0, 0);
  battle.grantAmmo('before-pause');
  battle.update(30.1);
  battle.setPaused(true);
  const paused = structuredClone(battle.state);
  battle.update(600);
  assert.equal(battle.collectSun(battle.state.suns[0].id), false);
  assert.equal(battle.plant('wall', 2, 4), false);
  assert.equal(battle.removePlant(0, 0), false);
  assert.equal(battle.grantAmmo('paused'), false);
  battle.start();
  assert.deepEqual(battle.state, paused);
  battle.setPaused(false);
  battle.update(0.1);
  assert.ok(battle.state.elapsed > paused.elapsed);
});

test('a rescue travels its lane, hits in order, and is consumed by the first breach', () => {
  const battle = fundedBattle();
  const schedule = structuredClone(battle.state.spawnSchedule);
  battle.state.zombies = [zombie('breach', 0, -0.499), zombie('middle', 0, 2), zombie('same-road', 0, 5), zombie('other-road', 1, 5)];
  battle.update(0.05);
  assert.equal(battle.state.rescues[0], false);
  assert.deepEqual(battle.state.rescueActivations, [1, 0, 0]);
  assert.deepEqual(battle.state.zombies.map(z => z.id), ['middle', 'same-road', 'other-road']);
  assert.ok(battle.state.carts[0]! < 0);
  battle.update(.8);
  assert.ok(battle.state.carts[0]! > 2 && battle.state.carts[0]! < 5);
  assert.deepEqual(battle.state.zombies.map(z => z.id), ['same-road', 'other-road']);
  battle.update(.9);
  assert.deepEqual(battle.state.zombies.map(z => z.id), ['other-road']);
  battle.state.zombies.push(zombie('late', 0));
  battle.update(.2);
  assert.equal(battle.state.carts[0], null);
  assert.deepEqual(battle.state.zombies.map(z => z.id), ['other-road', 'late']);
  assert.equal(battle.state.phase, 'playing');
  assert.deepEqual(battle.state.spawnSchedule, schedule);
  battle.state.zombies.push(zombie('second-breach', 0, -0.499));
  battle.update(0.05);
  assert.equal(battle.state.phase, 'lost');
});

test('empty intervals do not win early; last scheduled enemy cleared by rescue wins', () => {
  const battle = new Battle({ ...options, totalZombies: 1 });
  battle.start();
  battle.update(29);
  assert.equal(battle.state.phase, 'playing');
  battle.update(91);
  assert.equal(battle.state.phase, 'playing');
  assert.ok(battle.state.carts[0] !== null || battle.state.carts[1] !== null || battle.state.carts[2] !== null);
  battle.update(2);
  assert.equal(battle.state.phase, 'won');
  assert.equal(battle.state.spawned, 1);
  assert.equal(battle.state.zombies.length, 0);
  assert.ok(Math.abs(battle.state.elapsed - 121.75) < 0.11, 'The last rescue must leave the board before settling');
  const finished = structuredClone(battle.state);
  battle.update(1000);
  battle.start();
  battle.setPaused(false);
  assert.equal(battle.grantAmmo('after-win'), false);
  assert.deepEqual(battle.state, finished);
});

test('zombies bite blockers every two seconds, and slow mode changes walking only', () => {
  const battle = fundedBattle();
  battle.plant('wall', 0, 2);
  battle.state.zombies = [zombie('biter', 0, 2.45)];
  battle.update(1.99);
  assert.equal(battle.state.plants[0].hp, 12);
  assert.equal(battle.state.zombies[0].lastBite, undefined);
  battle.update(0.01);
  assert.equal(battle.state.plants[0].hp, 11);
  assert.deepEqual(battle.state.zombies[0].lastBite, { at: battle.state.elapsed, targetId: battle.state.plants[0].id });
  const normal = new Battle(options);
  const slow = new Battle({ ...options, slow: true });
  normal.start(); slow.start();
  normal.update(40); slow.update(40);
  const normalDistance = 5.4 - normal.state.zombies[0].x;
  const slowDistance = 5.4 - slow.state.zombies[0].x;
  assert.ok(Math.abs(slowDistance / normalDistance - 0.75) < 1e-8);
  assert.equal(normal.state.spawned, slow.state.spawned);
  assert.deepEqual(normal.state.suns, slow.state.suns);
});

test('each attacker retains its last bite when a fatal hit and walking share a frame', () => {
  const battle = fundedBattle();
  battle.plant('shooter', 0, 2);
  const { state } = battle;
  const plant = state.plants[0];
  state.zombies = [zombie('first', 0, 2.45), zombie('second', 0, 2.45)];
  battle.update(3.95);
  assert.equal(plant.hp, 2);
  battle.update(0.1);
  assert.equal(state.plants.length, 0);
  assert.equal(state.zombies.length, 2);
  for (const enemy of state.zombies) {
    assert.equal(enemy.targetId, null);
    assert.ok(enemy.lastBite);
    assert.equal(enemy.lastBite.targetId, plant.id);
    assert.ok(Math.abs(enemy.lastBite.at - 4) < 1e-8);
  }
});

test('shoveling and replanting do not transfer a pending bite to the new plant', () => {
  const battle = fundedBattle();
  battle.plant('wall', 0, 2);
  const enemy = zombie('biter', 0, 2.45);
  battle.state.zombies = [enemy];
  battle.update(1.95);
  battle.removePlant(0, 2);
  battle.plant('sunflower', 0, 2);
  battle.update(0.05);
  assert.equal(enemy.lastBite, undefined);
  assert.equal(battle.state.plants[0].hp, 4);
  battle.update(1.95);
  assert.deepEqual(enemy.lastBite, { at: battle.state.elapsed, targetId: battle.state.plants[0].id });
});

test('malformed configuration and commands fail without corrupting state', () => {
  for (const invalid of [
    { rows: 4 }, { totalZombies: 0 }, { totalZombies: 1.5 }, { totalZombies: Infinity },
    { totalZombies: Number.MAX_SAFE_INTEGER }, { spawnInterval: NaN }, { spawnInterval: 0 },
    { spawnInterval: -1 }, { seed: NaN }, { seed: -1 }, { seed: 4294967296 },
  ]) assert.throws(() => new Battle({ ...options, ...invalid } as BattleOptions), RangeError);
  const battle = fundedBattle();
  battle.plant('shooter', 0, 0);
  const before = structuredClone(battle.state);
  for (const dt of [0, -1, NaN, Infinity]) battle.update(dt);
  for (const kind of ['__proto__', 'constructor', 'toString', 'missing']) assert.equal(battle.plant(kind as PlantKind, 0, 1), false);
  for (const id of [null, undefined, 1, {}, '', '  ']) assert.equal(battle.grantAmmo(id as string), false);
  assert.deepEqual(battle.state, before);
});

test('lesson arrivals use the full interval and take 36 or 48 seconds to cross an open road', () => {
  for (const level of PRESSURE_LEVELS) for (const slow of [false, true]) {
    const battle = new Battle({ ...level, seed: 123, lesson: true, slow });
    const { state } = battle;
    const firstRoad = state.spawnSchedule[0].row;
    state.spawnSchedule.forEach((arrival, i) => assert.equal(arrival.at, 16 + i * level.spawnInterval));
    battle.start();
    battle.update(15.9);
    assert.equal(state.spawned, 0);
    battle.update(.1);
    assert.equal(state.zombies[0].hp, 3);
    battle.update(level.spawnInterval);
    const strong = state.zombies[1];
    assert.equal(strong.hp, 10);
    assert.equal(strong.maxHp, strong.hp);
    battle.update((slow ? 48 : 36) - level.spawnInterval - .1);
    assert.equal(state.rescues[firstRoad], true);
    battle.update(.1);
    assert.equal(state.rescues[firstRoad], false);
    assert.notEqual(state.carts[firstRoad], null);
    battle.update(4);
    assert.equal(state.zombies[1].hp, 3);
  }
});

test('a cleared lesson keeps asking at its active-time cadence until the final submission', () => {
  const battle = new Battle({ ...options, auto: true, lesson: true, totalZombies: 1 });
  battle.start();
  for (let i = 0; i < LESSON_SIZE; i++) {
    battle.update((i ? 16 : 9) - .1);
    assert.equal(battle.questionDue, false);
    battle.update(.1);
    assert.equal(battle.questionDue, true);
    if (i) {
      assert.equal(battle.state.spawned, 1);
      assert.deepEqual(battle.state.zombies, []);
    }
    battle.beginQuestion();
    battle.finishPrompt();
    const frozen = battle.state.elapsed;
    battle.update(45);
    assert.equal(battle.state.elapsed, frozen);
    battle.endQuestion();
    assert.ok(battle.grantAmmo('lesson-' + i));
    assert.equal(battle.state.phase, 'playing');
  }
  battle.finishLesson();
  battle.update(.05);
  assert.equal(battle.state.phase, 'won');
  assert.equal(battle.state.ammoSpent, 1);
  assert.equal(battle.state.ammo, LESSON_SIZE - 1);
});

test('auto collects sunlight, selects the visible threat, and unlocks the first question without a click', () => {
  const battle = new Battle({ ...options, auto: true, lesson: true });
  const { state } = battle;
  assert.equal(battle.selectRow(1), false);
  battle.start();
  battle.update(6);
  assert.equal(state.sun, 75);
  assert.equal(state.suns.length, 0);
  assert.equal(battle.questionDue, false);
  const threatened = state.nextWarning!.row;
  battle.update(1);
  assert.equal(state.sun, 0);
  assert.equal(state.plants[0].kind, 'shooter');
  assert.equal(state.plants[0].row, threatened);
  battle.update(2);
  assert.equal(battle.questionDue, true);
  assert.equal(state.flagRow, null);
  for (const row of [-1, 3, .5, NaN]) assert.equal(battle.selectRow(row), false);
  battle.selectRow(1);
  battle.beginQuestion();
  assert.equal(battle.selectRow(2), false);
  battle.finishPrompt();
  battle.update(120);
  assert.equal(state.flagRow, 1);
  battle.endQuestion();
  battle.update(3);
  assert.equal(state.sun, 25);
  battle.update(5);
  assert.ok(state.plants.some(p => p.row === 1 && p.kind === 'sunflower'));
  assert.equal(battle.selectRow(2), true);
  assert.equal(state.flagRow, 2);
});

test('the last 100 sun and saved burst cover an empty threatened road before strengthening the flag', () => {
  const battle = new Battle({ ...options, rows: 5, auto: true });
  const { state } = battle;
  battle.start();
  battle.selectRow(1);
  battle.update(14.5);
  assert.deepEqual(state.plants.map(p => p.row), [1]);
  assert.ok(battle.grantAmmo('saved'));
  state.sun = 100;
  state.zombies.push(zombie('emergency', 3, 3), zombie('flagged', 1, 5));
  battle.update(.05);
  assert.deepEqual(state.plants.map(p => p.row), [1, 3]);
  assert.equal(state.sun, 0);
  assert.equal(state.flagRow, 1);
  assert.equal(state.ammo, 0);
  assert.deepEqual(state.projectiles.filter(p => p.boosted).map(p => p.row), [3, 3, 3]);
  assert.equal(state.projectiles.find(p => !p.boosted)?.row, 1);
  battle.update(7.5);
  state.sun = 100;
  battle.update(.05);
  assert.equal(state.plants.at(-1)!.row, 1);
  assert.equal(state.plants.at(-1)!.kind, 'shooter');
});

test('a full flagged row leaves the flag in place while another row can still be planted', () => {
  const battle = new Battle({ ...options, auto: true, wallUnlocked: true });
  const { state } = battle;
  battle.start();
  battle.selectRow(0);
  state.sun = 2000;
  battle.update(23);
  assert.equal(state.flagRow, 0);
  assert.equal(state.plants.filter(p => p.row === 0).length, 5);
  assert.ok(state.plants.some(p => p.row !== 0));
  assert.ok(state.plants.some(p => p.kind === 'wall' && p.row === 0));
});

test('lesson closing lets a moving cart finish, does not spawn the next arrival, and cannot start a new question', () => {
  const battle = new Battle({ ...options, lesson: true });
  const { state } = battle;
  battle.start();
  state.sun = 100;
  battle.plant('shooter', 1, 1);
  battle.update(15.5);
  state.zombies.push(zombie('breach', 0, -.499), zombie('survivor', 0, 5), zombie('other', 2, 5));
  battle.update(.05);
  assert.equal(battle.questionDue, false);
  const x = state.carts[0];
  battle.beginQuestion();
  battle.finishPrompt();
  battle.update(40);
  assert.equal(state.carts[0], x);
  battle.endQuestion();
  battle.finishLesson();
  battle.update(.6);
  assert.equal(state.phase, 'playing');
  assert.equal(state.spawned, 0);
  assert.equal(battle.canAsk, false);
  assert.equal(battle.selectRow(2), false);
  battle.update(2);
  assert.equal(state.phase, 'won');
  assert.equal(state.spawned, 0);
  assert.deepEqual(state.zombies.map(z => z.id), ['other']);
  assert.deepEqual(state.carts, [null, null, null]);
});

test('the final reward resolves a visible burst but never waits for a future target', () => {
  for (const target of [false, true]) {
    const battle = new Battle({ ...options, lesson: true, auto: true });
    battle.start();
    battle.update(9);
    const row = battle.state.plants[0].row;
    if (target) battle.state.zombies.push(zombie('last', row));
    battle.beginQuestion();
    battle.finishPrompt();
    battle.grantAmmo('last');
    battle.endQuestion();
    battle.finishLesson();
    battle.update(.05);
    assert.equal(battle.state.phase, target ? 'playing' : 'won');
    assert.equal(battle.state.ammoSpent, Number(target));
    battle.update(2);
    assert.equal(battle.state.phase, 'won');
    assert.equal(battle.state.spawned, 0);
    assert.equal(battle.state.zombies.length, 0);
  }
});
