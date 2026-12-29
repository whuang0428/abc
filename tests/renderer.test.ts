import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import type { ElementStub } from './helpers/game-harness.ts';
import { freshProgress } from '../src/progress.ts';

function pose(sprite: ElementStub): number {
  const last = sprite.classList.contains('zombie') ? 13 : 3;
  const sheet = sprite.querySelector('.pose')!;
  return Math.round(parseFloat(sheet.style.backgroundPositionX) * last / 100);
}

test('unchanged battle state performs no DOM writes or queries after initialization', async () => {
  const { api, document, prepareBattle } = createHarness();
  await prepareBattle(); api.drawBattle(); document.resetCounts();
  for (let i = 0; i < 120; i++) api.drawBattle();
  assert.equal(document.counts.writes, 0);
  assert.equal(document.counts.queries, 0);
});

test('walking updates positions without rewriting static HUD, plants or health bars', async () => {
  const { api, document, prepareBattle } = createHarness();
  await prepareBattle(); api.begin();
  const battle = api.state().battle!;
  battle.state.zombies.push({ id: 'walker', row: 2, x: 5, hp: 3, biteElapsed: 0, targetId: null });
  api.drawBattle(); document.resetCounts();
  battle.update(1 / 60); api.drawBattle();
  assert.equal(document.counts.writes, 1);
  assert.deepEqual(document.counts.byWrite, { 'style.left': 1 });
  assert.equal(document.counts.queries, 0);
});

test('the visible strip cycles all eight walking poses, more slowly with reduced motion', async () => {
  const changes: number[] = [];
  for (const reduced of [false, true]) {
    const h = createHarness();
    Object.assign(h.window, { matchMedia: (query: string) => ({ matches: reduced && query === '(prefers-reduced-motion: reduce)' }) });
    await h.prepareBattle(); h.api.begin();
    const battle = h.api.state().battle!;
    battle.state.sun = 100;
    assert.ok(battle.plant('shooter', 0, 1));
    battle.state.zombies.push({ id: 'walker', row: 1, x: 5, hp: 3, biteElapsed: 0, targetId: null });
    h.api.drawBattle();
    const walker = h.document.querySelector('.zombie')!;
    const frames = [pose(walker)];
    for (let i = 0; i < 100; i++) {
      battle.update(.05); h.api.drawBattle();
      const frame = pose(walker);
      if (frames.at(-1) !== frame) frames.push(frame);
    }
    assert.deepEqual(new Set(frames), new Set([0, 1, 2, 3, 4, 5, 6, 7]));
    changes.push(frames.length);
    const paused = [pose(walker), walker.style.left];
    battle.beginQuestion(); battle.update(15); h.api.drawBattle();
    assert.deepEqual([pose(walker), walker.style.left], paused);
    battle.endQuestion(); battle.update(.6); h.api.drawBattle();
    assert.notEqual(pose(walker), paused[0]);
    battle.state.zombies[0].hp--;
    h.api.drawBattle();
    assert.equal(walker.classList.contains('hit'), !reduced);
  }
  assert.ok(changes[1] < changes[0]);
});

for (const reduced of [false, true]) test(`jaws close on damage through the final bite (reduced motion: ${reduced})`, async () => {
  const h = createHarness();
  Object.assign(h.window, { matchMedia: () => ({ matches: reduced }) });
  await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  state.sun = 100;
  assert.ok(battle.plant('wall', 0, 1));
  assert.ok(battle.plant('sunflower', 1, 1));
  state.plants[0].hp = 2;
  state.zombies = [0, 1].map(row => ({ id: 'biter-' + row, row, x: 1.45, hp: 3, biteElapsed: 0, targetId: null }));
  const at = (time: number) => { battle.update(time - state.elapsed); h.api.drawBattle(); };
  at(.05);
  const [biter, interrupted] = h.document.querySelectorAll('.zombie');
  assert.equal(pose(biter), 8);
  at(1.3); assert.equal(pose(biter), 9);
  at(1.99); assert.equal(pose(biter), 10);
  assert.ok(battle.removePlant(1, 1));
  at(2);
  assert.equal(state.plants[0].hp, 1);
  assert.equal(pose(biter), 11);
  assert.ok(pose(interrupted) < 8);
  at(2.3); assert.equal(pose(biter), 12);
  at(2.5); assert.equal(pose(biter), 13);
  at(3.95); assert.equal(pose(biter), 10);
  at(4.05); // The last bite and walking past the missing plant share a draw.
  assert.equal(state.plants.length, 0);
  assert.equal(state.zombies[0].targetId, null);
  assert.equal(pose(biter), 11);
  at(4.4);
  assert.ok(pose(biter) < 8);
});

test('only strong enemies have a gold marker and damage is relative to their starting health', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const { state } = h.api.state().battle!;
  state.zombies = [3, 10].map((maxHp, row) => ({ id: 'walker-' + row, row, x: 5, hp: maxHp, maxHp, biteElapsed: 0, targetId: null }));
  h.api.drawBattle();
  const [regular, strong] = h.document.querySelectorAll('.zombie');
  assert.ok(!regular.classList.contains('strong'));
  assert.ok(strong.classList.contains('strong'));
  const bar = strong.querySelector('.health-bar')!.querySelector('i')!;
  assert.equal(bar.style.width, '100%');
  state.zombies[1].hp /= 2; h.api.drawBattle();
  assert.equal(bar.style.width, '50%');
});

test('one flag persists while sunshine is collected automatically and lanes lock for a question', async () => {
  const h = createHarness(); await h.prepareBattle();
  const { api, document } = h;
  const rows = document.querySelectorAll('.lane-choice');
  assert.equal(rows.length, 3);
  assert.ok(rows.every(row => row.disabled));
  assert.equal(document.querySelectorAll('.gather-all,.plant-card,.plant-slot,.shovel-card').length, 0);
  api.begin();
  const marked = () => rows.filter(row => row.getAttribute('aria-pressed') === 'true').map(row => row.dataset.id);
  assert.deepEqual(marked(), []);
  document.click('lane', '2');
  assert.deepEqual(marked(), ['2']);
  h.frames(10);
  assert.equal(document.ids.get('sun-count')!.textContent, '25');
  assert.ok(document.ids.get('sun-count')!.classList.contains('lit'));
  assert.equal(document.querySelectorAll('.collectible-sun').length, 0);
  h.waitForQuestion();
  assert.ok(rows.every(row => row.disabled));
  assert.ok(document.ids.get('battle-board')!.classList.contains('studying'));
  assert.ok(document.querySelector('.plant'));
  api.audio.finish(); await flush();
  document.click('lane', '0');
  assert.deepEqual(marked(), ['2']);
  const done = api.answer(api.state().question!.word.id);
  api.audio.finish(); await done;
  assert.ok(rows.every(row => !row.disabled));
  assert.deepEqual(marked(), ['2']);
  document.click('lane', '0');
  assert.deepEqual(marked(), ['0']);
  api.pause();
  assert.ok(rows.every(row => row.disabled));
  document.click('lane', '1');
  assert.deepEqual(marked(), ['0']);
});

test('five-road sprites, flags and cart markers use dynamic road coordinates', async () => {
  const progress = freshProgress(); progress.tutorialDone = true; progress.completed = [1];
  const h = createHarness(undefined, progress); await h.prepareBattle(2); h.api.begin();
  const battle = h.api.state().battle!;
  battle.state.sun = 100;
  assert.equal(battle.plant('shooter', 4, 0), true);
  h.document.click('lane', '4');
  assert.equal(h.document.ids.get('battle-entities')!.children[0].style.top, '90%');
  const rows = h.document.querySelectorAll('.lane-choice');
  assert.equal(rows.length, 5);
  assert.equal(rows[4].getAttribute('aria-pressed'), 'true');
  const rescues = h.document.querySelectorAll('.rescue');
  assert.equal(rescues.length, 5);
  battle.state.rescues[4] = false; h.api.drawBattle();
  assert.equal(rescues[4].classList.contains('used'), true);
  assert.ok(rescues.slice(0, 4).every(marker => !marker.classList.contains('used')));
  assert.match(rescues[4].getAttribute('title')!, /救援已用完/);
});

test('cart travels through successive enemies in its own lane and freezes in place on pause', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  const cart = h.document.querySelectorAll('.rescue')[1];
  const enemy = (id: string, row: number, x: number) => ({ id, row, x, hp: 3, targetId: null, biteElapsed: 0 });
  state.zombies.push(enemy('breach', 1, -.5), enemy('next', 1, 2), enemy('far', 1, 5), enemy('safe', 2, 2));
  state.spawned = 4;
  h.api.drawBattle();
  const [breach, next, far, safe] = h.document.querySelectorAll('.zombie');
  const advance = (dt: number) => { battle.update(dt); h.api.drawBattle(); };
  advance(.05);
  assert.ok(cart.classList.contains('running'));
  assert.equal(cart.classList.contains('used'), false);
  assert.match(h.document.ids.get('battle-event')!.textContent, /第 2 路小车出发/);
  assert.ok(breach.classList.contains('flattened'));
  assert.ok(!next.classList.contains('flattened'));
  const first = parseFloat(cart.style.left);
  assert.ok(first > 0 && first < 10);
  battle.setPaused(true); advance(3);
  assert.ok(h.document.ids.get('battle-board')!.classList.contains('frozen'));
  assert.equal(parseFloat(cart.style.left), first);
  h.document.resetCounts(); h.api.drawBattle();
  assert.equal(h.document.counts.writes, 0);
  battle.setPaused(false); advance(.75);
  assert.ok(parseFloat(cart.style.left) > first);
  assert.ok(next.classList.contains('flattened'));
  assert.ok(!far.classList.contains('flattened'));
  advance(.8);
  assert.ok(far.classList.contains('flattened'));
  assert.ok(!safe.classList.contains('flattened'));
  advance(.5);
  assert.ok(!cart.classList.contains('running'));
  assert.ok(cart.classList.contains('used'));
  assert.equal(state.zombies[0].id, 'safe');
});

test('a basic shot animates with no charge and the same frame is not drawn twice', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  state.sun = 100;
  assert.ok(battle.plant('shooter', 0, 0));
  state.zombies.push({ id: 'enemy', row: 0, x: 4, hp: 3, biteElapsed: 0, targetId: null });
  battle.update(.05); h.api.drawBattle();
  const shooter = h.document.querySelector('.firing')!;
  assert.equal(pose(shooter), 0);
  assert.equal(state.ammoSpent, 0);
  assert.ok(!h.document.querySelector('.pea')!.classList.contains('boosted'));
  h.document.resetCounts(); h.api.drawBattle();
  assert.equal(h.document.counts.writes, 0);
  battle.update(.1); h.api.drawBattle();
  assert.equal(pose(shooter), 1);
  battle.update(.25); h.api.drawBattle();
  assert.equal(pose(shooter), 3);
  assert.ok(!shooter.classList.contains('firing'));
});

test('a visible, staggered burst aids the most urgent road without moving the flag', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  h.document.click('lane', '0');
  state.sun = 200;
  assert.ok(battle.plant('shooter', 0, 0));
  state.cardCooldowns.shooter = 0;
  assert.ok(battle.plant('shooter', 2, 0));
  assert.ok(battle.grantAmmo('first')); h.api.drawBattle();
  assert.equal(h.document.ids.get('ammo-count')!.textContent, '1');
  assert.match(h.document.ids.get('battle-event')!.textContent, /连射已准备/);
  state.spawned = 2;
  state.zombies.push(
    { id: 'far', row: 0, x: 5, hp: 3, biteElapsed: 0, targetId: null },
    { id: 'near', row: 2, x: 3, hp: 3, biteElapsed: 0, targetId: null },
  );
  battle.update(.05); h.api.drawBattle();
  assert.equal(h.document.ids.get('ammo-count')!.textContent, '0');
  assert.match(h.document.ids.get('battle-event')!.textContent, /第 3 路强化连射/);
  const [flagged, , urgent] = h.document.querySelectorAll('.lane-choice');
  assert.equal(flagged.getAttribute('aria-pressed'), 'true');
  assert.ok(!flagged.classList.contains('lit'));
  assert.ok(urgent.classList.contains('lit'));
  assert.equal(h.document.querySelectorAll('.boosted').length, 1);
  assert.equal(h.document.querySelectorAll('.firing').length, 2);
  battle.update(.28); h.api.drawBattle();
  assert.equal(h.document.querySelectorAll('.boosted').length, 3);
});

test('review counts the final clear but waits for the cart to exit before winning', async () => {
  const h = createHarness();
  await h.prepareBattle();
  await h.api.openLevel(1, true);
  h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  state.spawned = state.totalZombies;
  state.zombies.push({ id: 'last', row: 0, x: -.5, hp: 1, biteElapsed: 0, targetId: null });
  h.api.drawBattle();
  const fill = h.document.ids.get('wave-fill')!;
  assert.equal(fill.style.width, `${(state.totalZombies - 1) / state.totalZombies * 100}%`);
  battle.update(.05); h.api.drawBattle();
  assert.equal(state.phase, 'playing');
  assert.equal(fill.style.width, '100%');
  battle.update(2); h.api.drawBattle();
  assert.equal(state.phase, 'won');
});

test('a new arrival on the dangerous road keeps both markers until its countdown ends', async () => {
  const { api, document, prepareBattle } = createHarness();
  await prepareBattle(); api.begin();
  const { state } = api.state().battle!;
  state.zombies.push({ id: 'near', row: 1, x: 2, hp: 3, targetId: null, biteElapsed: 0 });
  state.nextWarning = { row: 1, secondsUntil: 2.5 };
  api.drawBattle();
  assert.equal(document.ids.get('danger')!.textContent, '第 2 路缺射手');
  assert.equal(document.ids.get('enemy-warning')!.textContent, '第 2 路 · 3 秒后来客');
  assert.deepEqual(document.querySelectorAll('.warned').map(button => button.dataset.id), ['1']);
  state.nextWarning = null;
  api.drawBattle();
  assert.equal(document.querySelectorAll('.warned').length, 0);
  assert.equal(document.ids.get('enemy-warning')!.textContent, '');
  assert.equal(document.ids.get('danger')!.textContent, '第 2 路缺射手');
});

test('danger follows uncovered enemies and ignores lethal incoming damage', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  const label = h.document.ids.get('danger')!, lane = h.document.ids.get('danger-lane')!;
  state.sun = 200;
  battle.plant('shooter', 0, 0);
  state.spawned = 2;
  state.zombies.push(
    { id: 'far', row: 0, x: 4, hp: 3, targetId: null, biteElapsed: 0 },
    { id: 'near', row: 2, x: 2, hp: 1, targetId: null, biteElapsed: 0 },
  );
  h.api.drawBattle();
  assert.equal(label.textContent, '第 3 路缺射手');
  assert.equal(lane.style.top, `${2 / 3 * 100}%`);
  state.cardCooldowns.shooter = 0;
  battle.plant('shooter', 2, 0); h.api.drawBattle();
  assert.equal(label.textContent, '第 3 路危险');
  battle.grantAmmo('defend');
  battle.update(.05); h.api.drawBattle();
  assert.equal(label.textContent, '第 1 路危险');
  assert.equal(lane.style.top, '0%');
  state.zombies = []; h.api.drawBattle();
  assert.equal(label.textContent, '');
  assert.equal(lane.style.top, '100%');
});
