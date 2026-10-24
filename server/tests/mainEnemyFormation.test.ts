import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { generateEnemyUnits, type NewbieProfile } from '../src/game/services/battle.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const profile = (count: number): NewbieProfile => ({ count, hpTotal: 20000000, atkAvg: 200000, level: 100, power: 999999999 });
function context(enabled: boolean): any {
  const deps: any = WORLD_DEPS(data);
  deps.config.newbieProtection = { enabled };
  return { world: { deps } };
}
function configured(stageId: number) {
  return String(data.record<any>('main_guard_data', 'stageData', stageId)?.city_mon ?? '')
    .split(';').filter(Boolean).map(segment => { const [pos, baseId] = segment.split('#').map(Number); return [pos, baseId]; })
    .sort((a, b) => a[0] - b[0]);
}

test('outside newcomer protection the complete main-stage enemy team does not shrink with player team size', () => {
  const ctx = context(true);
  for (const stageId of [101, 200, 400, 600]) for (const count of [1, 2, 4, 6]) {
    const foes = generateEnemyUnits(ctx, stageId, profile(count));
    assert.deepEqual(foes.map(h => [h.pos, h.base_id]), configured(stageId), `stage=${stageId}, team=${count}`);
  }
});

test('disabled newcomer protection keeps every configured enemy, including duplicate heroes and their positions', () => {
  const ctx = context(false);
  let checked = 0;
  for (const [key, row] of Object.entries(data.sheet<any>('main_guard_data', 'stageData'))) {
    const stageId = Number(key);
    if (!Number.isSafeInteger(stageId) || stageId < 1 || !row.city_mon) continue;
    checked++;
    assert.deepEqual(generateEnemyUnits(ctx, stageId, profile(1)).map(h => [h.pos, h.base_id]),
      configured(stageId), `stage=${stageId}`);
  }
  assert.equal(checked, 601);
});

test('existing early newcomer team reduction keeps the configured prefix and ends at the configured stage boundary', () => {
  const ctx = context(true);
  for (const count of [1, 2, 4]) {
    const expected = configured(10).slice(0, count + 1);
    assert.deepEqual(generateEnemyUnits(ctx, 10, profile(count)).map(h => [h.pos, h.base_id]), expected);
    assert.deepEqual(generateEnemyUnits(ctx, 100, profile(count)).map(h => [h.pos, h.base_id]), configured(100).slice(0, count + 1));
    assert.deepEqual(generateEnemyUnits(ctx, 101, profile(count)).map(h => [h.pos, h.base_id]), configured(101));
  }
});
