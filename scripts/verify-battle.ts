import assert from 'node:assert/strict';
import { PRESSURE_LEVELS, battlePolicies, checkBattleSeries } from './simulate.ts';

const detailed = process.argv.includes('--details');
const records = [];
// Compare the same seeded answers with 6 s and 15 s of listening/thinking.
// The longer session must not change the battle, consume a cart or lose a word.
for (const formation of ['auto', 'flag'] as const) {
  for (const [index, level] of PRESSURE_LEVELS.entries()) for (const slow of [false, true]) {
    let baseline: number[][] = [];
    for (const policy of battlePolicies) {
      const config = { ...level, slow, lesson: true };
      const { games, summary } = checkBattleSeries(config, policy, formation, index >= 2, detailed);
      const outcomes = games.map(g => [g.answers, g.correct, g.activeSeconds, g.ammoSpent, g.rescuesUsed]);
      if (policy.name === 'attentive') {
        baseline = outcomes;
        assert.ok(games.every(g => !g.correct || g.ammoSpent > 0), 'No feedback for a correct answer');
      }
      if (policy.name === 'deliberate') assert.deepEqual(outcomes, baseline);
      if (policy.name === 'all-wrong') {
        assert.ok(games.every(g => g.ammoSpent === 0 && g.correct === 0));
        if (!slow && (index === 0 || index === PRESSURE_LEVELS.length - 1)) {
          assert.ok(games.every(g => g.rescuesUsed > 0), 'An exposed lane never reached its emergency cart');
        }
      }
      records.push({ formation, tier: index + 1, slow, policy: policy.name, ...summary });
    }
  }
}
console.log(JSON.stringify({ games: records.length * 100, seeds: '0-99', records }, null, 2));
