import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/game-harness.ts';
import { freshProgress } from '../src/progress.ts';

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
  battle.update(24);
  for (const sun of [...battle.state.suns]) battle.collectSun(sun.id);
  api.drawBattle(); document.resetCounts();
  battle.update(1 / 60); api.drawBattle();
  assert.equal(battle.state.zombies.length, 1);
  assert.equal(document.counts.writes, 1);
  assert.deepEqual(document.counts.byWrite, { 'style.left': 1 });
  assert.equal(document.counts.queries, 0);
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
});
