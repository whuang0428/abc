import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './helpers/game-harness.ts';

test('unchanged battle state performs no DOM writes or queries after initialization', async () => {
  const { api, document, prepareBattle } = createHarness();
  await prepareBattle(); api.drawBattle(); document.resetCounts();
  for (let i = 0; i < 120; i++) api.drawBattle();
  assert.equal(document.counts.writes, 0);
  assert.equal(document.counts.queries, 0);
});

test('moving zombies update positions without rewriting static HUD, plants or health bars', async () => {
  const { api, document, startBattle } = createHarness();
  await startBattle(); api.drawBattle(); document.resetCounts();
  api.state().battle!.update(1 / 60); api.drawBattle();
  assert.equal(document.counts.writes, 3);
  assert.deepEqual(document.counts.byWrite, { 'style.left': 3 });
  assert.equal(document.counts.queries, 0);
});

test('plant occupancy and departing sprites track real planting and destruction', async () => {
  const { api, document, frames, prepareBattle } = createHarness();
  await prepareBattle();
  const battle = api.state().battle!;
  assert.equal(battle.plant('wall', 0, 4), true); api.drawBattle();
  const slot = document.elements.find(e => e.dataset.action === 'plant' && e.dataset.id === '0,4')!;
  const layer = document.ids.get('battle-entities')!;
  assert.equal(slot.classList.contains('occupied'), true);
  assert.equal(layer.children.length, 4);
  battle.start(); battle.update(60); api.drawBattle();
  assert.equal(battle.state.plants.some(p => p.kind === 'wall'), false);
  assert.equal(slot.classList.contains('occupied'), false);
  assert.equal(layer.children.filter(e => e.classList.contains('departed')).length, 1);
  frames(4);
  assert.equal(layer.children.some(e => e.classList.contains('departed')), false);
  api.home();
});
