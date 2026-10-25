import { readFileSync } from 'node:fs';

interface MissingEnemy { difficulty: number; rawUnits: number[]; templateUnit: number; level: number; star: number }
export const YANSHAN_LOCAL = JSON.parse(readFileSync(new URL('../../../data/local-gameplay/yanshan.json', import.meta.url), 'utf8')) as {
  source: string; conditionSelection: string; missingEnemies: MissingEnemy[];
  reset: { source: string; periodSeconds: number; anchorUnix: number };
};
const reset = YANSHAN_LOCAL.reset;
if (!reset || !Number.isSafeInteger(reset.periodSeconds) || reset.periodSeconds < 86400 ||
  !Number.isSafeInteger(reset.anchorUnix) || reset.anchorUnix < 0) throw Error('Invalid local Yanshan reset configuration');
/** First local boundary strictly after now; overdue players skip missed weeks without granting rewards. */
export function nextYanshanReset(now: number): number {
  if (!Number.isSafeInteger(now) || now < 0) throw Error('Invalid Yanshan clock');
  const next = reset.anchorUnix + (Math.floor((now - reset.anchorUnix) / reset.periodSeconds) + 1) * reset.periodSeconds;
  if (!Number.isSafeInteger(next)) throw Error('Yanshan reset clock overflow');
  return next;
}
const seen = new Set<number>();
for (const row of YANSHAN_LOCAL.missingEnemies) {
  if (![row.difficulty, row.templateUnit, row.level, row.star].every(n => Number.isSafeInteger(n) && n > 0) ||
    row.difficulty > 30 || row.star > 18 || row.rawUnits.length !== 2 || seen.has(row.difficulty) ||
    row.rawUnits.some(n => !Number.isSafeInteger(n) || n <= 0)) throw Error('Invalid local Yanshan enemy configuration');
  seen.add(row.difficulty);
}
/** Exact configured gaps only: malformed or unrelated unit IDs must still fail. */
export function localYanshanEnemy(difficulty: number, rawUnit: number): MissingEnemy | undefined {
  return YANSHAN_LOCAL.missingEnemies.find(row => row.difficulty === difficulty + 1 && row.rawUnits.includes(rawUnit));
}
