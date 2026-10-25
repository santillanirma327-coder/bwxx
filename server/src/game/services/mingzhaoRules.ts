import { readFileSync } from 'node:fs';

export const MINGZHAO_LOCAL = JSON.parse(readFileSync(new URL('../../../data/local-gameplay/mingzhao.json', import.meta.url), 'utf8')) as {
  source: string; enemies: { source: string; templatesByDay: number[]; firstLevel: number; levelPerFloor: number; secondTeamLevelBonus: number; firstStar: number; floorsPerStar: number; maxStar: number };
  drops: { itemId: number; baseAmount: number; amountPerFloor: number };
  score: { pointsPerFloor: number; referenceRounds: number; pointsPerSavedRound: number };
  credential: { expPerVictory: number; maxExp: number }; rounding: string;
  repeatClearCooldownSeconds: number;
};
const rule = MINGZHAO_LOCAL;
if (rule.enemies.templatesByDay.length !== 7 || [...rule.enemies.templatesByDay,
  rule.enemies.firstLevel, rule.enemies.levelPerFloor, rule.enemies.secondTeamLevelBonus, rule.enemies.firstStar, rule.enemies.floorsPerStar, rule.enemies.maxStar,
  ...Object.values(rule.drops), ...Object.values(rule.score), ...Object.values(rule.credential), rule.repeatClearCooldownSeconds]
  .some(n => !Number.isSafeInteger(n) || n <= 0) || rule.enemies.firstStar > rule.enemies.maxStar || rule.enemies.maxStar > 15) throw Error('Invalid local Mingzhao configuration');

export function mingzhaoFloorRule(floorId: number) {
  const day = Math.floor(floorId / 1000), floor = floorId % 1000;
  if (!Number.isSafeInteger(floorId) || day < 1 || day > 7 || floor < 1 || floor > 24) throw Error('Invalid Mingzhao floor');
  return { day, floor, template: rule.enemies.templatesByDay[day - 1],
    level: rule.enemies.firstLevel + (floor - 1) * rule.enemies.levelPerFloor,
    star: Math.min(rule.enemies.maxStar, rule.enemies.firstStar + Math.floor((floor - 1) / rule.enemies.floorsPerStar)) };
}

function factor(conditions: number, addRate: number): number {
  if (!Number.isSafeInteger(conditions) || conditions < 0 || conditions > 3 ||
    !Number.isSafeInteger(addRate) || addRate < 0 || addRate > 10000) throw Error('Invalid Mingzhao condition bonus');
  return 10000 + conditions * addRate;
}
export function mingzhaoScore(floorId: number, conditions: number, rounds: number, addRate: number) {
  if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 30) throw Error('Invalid Mingzhao combat rounds');
  const { floor } = mingzhaoFloorRule(floorId), rate = factor(conditions, addRate);
  const base = Math.floor(floor * rule.score.pointsPerFloor * rate / 10000);
  const round = Math.floor(Math.max(0, rule.score.referenceRounds - rounds) * rule.score.pointsPerSavedRound * rate / 10000);
  return { total: base + round, round };
}
export function mingzhaoAwards(floorId: number, conditions: number, addRate: number) {
  const { floor } = mingzhaoFloorRule(floorId), rate = factor(conditions, addRate);
  return [{ type: 'gain', label: 'item', base_id: rule.drops.itemId,
    num: Math.floor((rule.drops.baseAmount + floor * rule.drops.amountPerFloor) * rate / 10000) }];
}
