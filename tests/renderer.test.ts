import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, flush } from './helpers/game-harness.ts';
import type { ElementStub } from './helpers/game-harness.ts';
import { freshProgress } from '../src/progress.ts';

function pose(sprite: ElementStub): number {
  const last = sprite.classList.contains('zombie') ? 13 : 3;
  return Math.round(parseFloat(sprite.style.backgroundPositionX) * last / 100);
}

test('unchanged battle state performs no DOM writes or queries after initialization', async () => {
  const { api, document, prepareBattle } = createHarness();
  await prepareBattle(); api.drawBattle(); document.resetCounts();
  for (let i = 0; i < 120; i++) api.drawBattle();
  assert.equal(document.counts.writes, 0);
  assert.equal(document.counts.queries, 0);
});

test('moving zombies update positions without rewriting static HUD, plants or health bars', async () => {
  const { api, document, startBattle } = createHarness();
  await startBattle();
  const battle = api.state().battle!;
  battle.endQuestion(); // Measure a steady frame after the thinking slowdown.
  battle.update(24);
  for (const sun of [...battle.state.suns]) battle.collectSun(sun.id);
  api.drawBattle(); document.resetCounts();
  battle.update(1 / 60); api.drawBattle();
  assert.equal(battle.state.zombies.length, 1);
  assert.equal(document.counts.writes, 1);
  assert.deepEqual(document.counts.byWrite, { 'style.left': 1 });
  assert.equal(document.counts.queries, 0);
});

test('a full stride uses all eight walking poses and never a bite pose', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!;
  battle.update(30); h.api.drawBattle();
  const walker = h.document.querySelector('.zombie')!;
  const frames = new Set<number>();
  for (let i = 0; i < 80; i++) {
    battle.update(.05); h.api.drawBattle(); frames.add(pose(walker));
  }
  assert.deepEqual(frames, new Set([0, 1, 2, 3, 4, 5, 6, 7]));
});

test('jaws close on damage, including the last bite but not a shoveled target', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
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

test('plant occupancy and departing sprites track real planting and shoveling', async () => {
  const { api, document, frames, startBattle } = createHarness();
  await startBattle();
  const battle = api.state().battle!;
  const slot = document.elements.find(e => e.dataset.action === 'plant' && e.dataset.id === '0,0')!;
  const layer = document.ids.get('battle-entities')!;
  assert.equal(slot.classList.contains('occupied'), true);
  assert.equal(layer.children.length, 1);
  const cooldown = battle.state.cardCooldowns.shooter;
  document.click('shovel'); document.click('plant', '0,0');
  assert.equal(battle.state.plants.length, 0);
  assert.equal(battle.state.sun, 0);
  assert.equal(battle.state.cardCooldowns.shooter, cooldown);
  assert.equal(document.querySelector('.shovel-card')!.classList.contains('selected'), false);
  assert.equal(slot.classList.contains('occupied'), false);
  assert.equal(layer.children.filter(e => e.classList.contains('departed')).length, 1);
  frames(4);
  assert.equal(layer.children.some(e => e.classList.contains('departed')), false);
  api.home();
});

test('falling suns render as clickable entities and disappear exactly once when collected', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin(); h.frames(10);
  const state = h.api.state().battle!.state, sun = state.suns[0];
  const layer = h.document.ids.get('sun-entities')!;
  assert.equal(layer.children.length, 1);
  assert.equal(layer.children[0].tagName, 'button');
  assert.equal(layer.children[0].dataset.action, 'collect-sun');
  assert.ok(layer.children[0].getAttribute('aria-label')?.includes('25'));
  h.document.resetCounts(); h.frames(1);
  assert.equal(h.document.counts.byWrite['style.top'], 1);
  h.document.click('collect-sun', sun.id);
  assert.equal(state.sun, 25); assert.equal(layer.children.length, 0);
  assert.equal(h.api.state().battle!.collectSun(sun.id), false);
  assert.equal(state.sun, 25);
});

test('five-road sprites and rescue markers use dynamic road coordinates', async () => {
  const progress = freshProgress(); progress.tutorialDone = true; progress.completed = [1];
  const h = createHarness(undefined, progress); await h.prepareBattle(2); h.api.begin();
  const battle = h.api.state().battle!;
  battle.state.sun = 100;
  assert.equal(battle.plant('shooter', 4, 0), true); h.api.drawBattle();
  const layer = h.document.ids.get('battle-entities')!;
  assert.equal(layer.children[0].style.top, '90%');
  assert.equal(h.document.querySelectorAll('.plant-slot').length, 25);
  const rescues = h.document.querySelectorAll('.rescue');
  assert.equal(rescues.length, 5);
  battle.state.rescues[4] = false; h.api.drawBattle();
  assert.equal(rescues[4].classList.contains('used'), true);
  assert.ok(rescues.slice(0, 4).every(marker => !marker.classList.contains('used')));
  assert.match(rescues[4].getAttribute('title')!, /救援已用完/);
  assert.match(h.document.ids.get('battle-event')!.textContent, /第 5 路已用救援/);
});

test('one tap gathers just the currently available suns, never through pause or twice', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const { document, api } = h;
  const battle = api.state().battle!;
  const button = document.actions.get('gather-all')!;
  assert.ok(button.disabled);
  h.frames(30);
  assert.equal(document.ids.get('gather-hint')!.textContent, '收取 ×2');
  assert.match(button.getAttribute('aria-label')!, /阳光，可收取 2 颗/);
  assert.ok(!button.disabled);
  battle.setPaused(true); api.drawBattle();
  assert.ok(button.disabled);
  document.click('gather-all');
  assert.equal(battle.state.sun, 0);
  battle.setPaused(false); api.drawBattle();
  document.click('gather-all'); document.click('gather-all');
  assert.equal(battle.state.sun, 50);
  assert.equal(battle.state.suns.length, 0);
  assert.ok(button.disabled);
  h.frames(20);
  assert.equal(battle.state.sun, 50);
  assert.equal(document.ids.get('gather-hint')!.textContent, '收取 ×1');
});

test('reselecting the shooter keeps it armed and highlights only currently legal cells', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const { document, api } = h;
  const battle = api.state().battle!;
  const card = document.querySelector('.plant-card')!;
  const highlighted = () => document.querySelectorAll('.can-plant');
  document.click('select-plant', 'shooter'); document.click('select-plant', 'shooter');
  assert.equal(card.getAttribute('aria-pressed'), 'true');
  assert.equal(highlighted().length, 0);
  assert.match(document.ids.get('battle-tip')!.textContent, /100/);
  battle.state.sun = 200; api.drawBattle();
  assert.equal(highlighted().length, 15);
  document.click('plant', '0,0');
  assert.equal(battle.state.plants.length, 1);
  assert.equal(battle.state.sun, 100);
  assert.equal(highlighted().length, 0);
  assert.ok(card.classList.contains('cooling'));
  battle.update(7.5); api.drawBattle();
  assert.equal(highlighted().length, 14);
  assert.ok(highlighted().every(slot => slot.dataset.id !== '0,0'));
  document.click('shovel');
  assert.equal(highlighted().length, 0);
  assert.deepEqual(document.querySelectorAll('.can-remove').map(slot => slot.dataset.id), ['0,0']);
});

test('instant hits and rescues identify both lanes without replacing the next arrival warning', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  state.sun = 100;
  assert.ok(battle.plant('shooter', 0, 0));
  assert.ok(battle.grantAmmo('one'));
  state.spawned = 2;
  state.elapsed = state.spawnSchedule[2].at - 3;
  state.zombies.push(
    { id: 'near', row: 0, x: .45, hp: 3, biteElapsed: 0, targetId: null },
    { id: 'breach', row: 1, x: -.5, hp: 3, biteElapsed: 0, targetId: null },
  );
  battle.update(.1); h.api.drawBattle();
  assert.equal(state.projectiles.length, 0);
  assert.equal(state.ammoSpent, 1);
  const event = h.document.ids.get('battle-event')!.textContent;
  assert.match(event, /第 1 路齐射 1 颗/);
  assert.match(event, /本局 1 次/);
  assert.equal(h.document.querySelectorAll('.firing').length, 1);
  assert.equal(pose(h.document.querySelector('.firing')!), 0);
  assert.match(event, /第 2 路已用救援/);
  assert.match(h.document.ids.get('enemy-warning')!.textContent, /3 秒后来客/);
  assert.equal(h.document.ids.get('wave-label')!.textContent, `已清除 1 / ${state.totalZombies}`);
  battle.update(.1); h.api.drawBattle();
  assert.equal(h.document.ids.get('battle-event')!.textContent, event);
});

test('the final arrival does not complete the meter while an enemy remains', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  state.spawned = state.totalZombies;
  state.zombies.push({ id: 'last', row: 0, x: -.5, hp: 1, biteElapsed: 0, targetId: null });
  h.api.drawBattle();
  const fill = h.document.ids.get('wave-fill')!;
  assert.equal(fill.style.width, `${(state.totalZombies - 1) / state.totalZombies * 100}%`);
  battle.update(.05); h.api.drawBattle();
  assert.equal(state.phase, 'won');
  assert.equal(fill.style.width, '100%');
});

test('one update can report two firing lanes without rewriting the planting grid', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  state.sun = 200;
  assert.ok(battle.plant('shooter', 0, 0));
  battle.update(7.5);
  assert.ok(battle.plant('shooter', 2, 0));
  for (const row of [0, 2]) {
    assert.ok(battle.grantAmmo(`question-${row}`));
    state.spawned++;
    state.zombies.push({ id: `lane-${row}`, row, x: 3, hp: 3, biteElapsed: 0, targetId: null });
  }
  h.api.drawBattle(); h.document.resetCounts();
  battle.update(.05); h.api.drawBattle();
  assert.match(h.document.ids.get('battle-event')!.textContent, /第 1、3 路齐射 2 颗（本局 2 次）/);
  assert.equal(h.document.counts.byWrite.setAttribute ?? 0, 0);
});

test('one energy animates just the eligible shooters, including support for a finishing shot', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  state.sun = 450;
  for (const col of [0, 1, 2, 4]) {
    if (col) battle.update(7.5);
    assert.ok(battle.plant('shooter', 0, col));
  }
  assert.ok(battle.plant('sunflower', 0, 3));
  state.spawned = 1;
  state.zombies.push({ id: 'close', row: 0, x: 2.7, hp: 2, biteElapsed: 0, targetId: null });
  battle.grantAmmo('one');
  battle.update(.05); h.api.drawBattle();
  const plants = h.document.querySelectorAll('.plant');
  assert.deepEqual(h.document.querySelectorAll('.firing'), [plants[1], plants[2]]);
  assert.deepEqual(h.document.querySelectorAll('.aiming'), [plants[0]]);
  assert.deepEqual(plants.slice(0, 3).map(pose), [3, 0, 0]);
  assert.equal(h.document.querySelectorAll('.pea').length, 2);
  assert.equal(h.document.ids.get('ammo-count')!.textContent, '0 / 12');
  assert.match(h.document.ids.get('battle-event')!.textContent, /第 1 路齐射 2 颗（本局 1 次）/);
  h.document.resetCounts(); h.api.drawBattle();
  assert.equal(h.document.counts.writes, 0);
  h.api.pause(); h.frames(4);
  assert.equal(pose(plants[1]), 0);
  await h.api.resume(); h.frames(1);
  assert.equal(battle.focus, 'listening');
  assert.equal(pose(plants[1]), 1);
  h.frames(4);
  assert.equal(pose(plants[1]), 1);
  assert.ok(plants[1].classList.contains('firing'));
  h.api.audio.finish(); await flush();
  h.frames(2); // Two 100 ms frames at half speed.
  assert.equal(pose(plants[1]), 2);
  h.frames(3);
  assert.equal(pose(plants[1]), 3);
  assert.equal(h.document.querySelectorAll('.firing').length, 0);
  assert.equal(h.document.querySelectorAll('.aiming').length, 0);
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
  assert.deepEqual(document.querySelectorAll('.warned').map(slot => slot.dataset.id), ['1,0', '1,1', '1,2', '1,3', '1,4']);
  state.nextWarning = null;
  api.drawBattle();
  assert.equal(document.querySelectorAll('.warned').length, 0);
  assert.equal(document.ids.get('enemy-warning')!.textContent, '');
  assert.equal(document.ids.get('danger')!.textContent, '第 2 路缺射手');
});

test('danger tracks unguarded roads, ignores lethal incoming damage and coexists with arrival warnings', async () => {
  const h = createHarness(); await h.prepareBattle(); h.api.begin();
  const battle = h.api.state().battle!, state = battle.state;
  const label = h.document.ids.get('danger')!, lane = h.document.ids.get('danger-lane')!;
  state.sun = 200;
  battle.plant('shooter', 0, 0);
  battle.update(7.5);
  state.spawned = 2;
  state.elapsed = state.spawnSchedule[2].at - 3;
  state.zombies.push(
    { id: 'far', row: 0, x: 4, hp: 3, targetId: null, biteElapsed: 0 },
    { id: 'near', row: 2, x: 2, hp: 1, targetId: null, biteElapsed: 0 },
  );
  battle.grantAmmo('guarded');
  battle.update(.05); h.api.drawBattle();
  assert.deepEqual(state.firedRows, [0]);
  assert.equal(label.textContent, '第 3 路缺射手');
  assert.equal(lane.style.top, `${2 / 3 * 100}%`);
  assert.match(h.document.ids.get('enemy-warning')!.textContent, /3 秒后来客/);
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
