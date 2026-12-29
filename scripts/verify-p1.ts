import assert from 'node:assert/strict';
import { LESSON_SIZE, LEVELS, adventure } from '../src/content.ts';
import { battlePolicies, checkBattleSeries } from './simulate.ts';

// Levels 6–24 use the same pressure. Only level 6 offers the side challenge.
const level = LEVELS[5];
const detailed = process.argv.includes('--details');
const records = [];
for (const formation of ['auto', 'flag'] as const) {
  for (const slow of [false, true]) for (const policy of battlePolicies) {
    let fullWins = 0, fullSeconds = 0;
    for (const mode of ['full', 'short', 'special'] as const) {
      const config = adventure(level, mode);
      const { games, summary } = checkBattleSeries({ ...config, slow, lesson: mode === 'full' }, policy, formation, true, detailed);
      if (mode === 'full') {
        fullWins = summary.wins;
        fullSeconds = summary.medianSeconds;
      } else if (mode === 'special') {
        assert.equal(config.firstRow, 2);
        assert.equal(summary.openedOnTarget, games.length, 'First shooter must defend road three before the first arrival');
        if (policy.name === 'attentive') assert.ok(summary.wins > 0, 'Both formations must be able to win');
      } else if (policy.name === 'attentive') {
        assert.ok(summary.medianSeconds >= 180 && summary.medianSeconds <= 300, 'Fixed strategy outside 3–5 minutes');
      }
      records.push({
        mode, formation, slow, policy: policy.name, arrivals: config.totalZombies, games: games.length,
        winsVsFull: summary.wins - fullWins,
        medianSecondsVsFull: Math.round((summary.medianSeconds - fullSeconds) * 10) / 10,
        ...summary,
      });
    }
  }
}
console.log(JSON.stringify({
  games: records.reduce((n, record) => n + record.games, 0),
  level: level.id, seeds: '0-99', stepSeconds: .1, promptSeconds: 1, explanationSeconds: 3,
  policies: battlePolicies.map(p => ({ ...p, responseSeconds: Number.isFinite(p.responseSeconds) ? p.responseSeconds : 'never' })),
  durationTarget: '180–300 modeled wall seconds, short, attentive, both flag strategies and speeds.',
  caveat: `Automatic gardening, without a flag or moving it to each warning. Waiting times stop at the unanswered prompt. Full lessons end after ${LESSON_SIZE} submissions. Other modes require defending the garden.`,
  records,
}, null, 2));
