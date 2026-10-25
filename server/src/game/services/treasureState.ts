import { readFileSync } from 'node:fs';
import type { World } from '../world.ts';
import type { Player } from '../player.ts';
export const TREASURE_LOCAL = JSON.parse(readFileSync(new URL('../../../data/local-gameplay/treasure.json', import.meta.url), 'utf8')) as {
  dailyDrawLimit: number; luckPerDraw: number; pools: Record<string, { base_id: number; num: number }[]>;
};
if (![TREASURE_LOCAL.dailyDrawLimit, TREASURE_LOCAL.luckPerDraw].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('Invalid local treasure rules');
export interface TreasureBoard {
  boxes: { base_id: number; num?: number; is_reward: number }[];
  luck: number; luckList: number[]; nextFree: number; records: { type: number; name: string; base_id: number }[]; bandId?: number;
}
export interface TreasureSave { boards: Record<string, TreasureBoard>; day?: string; dailyUsed?: number; accDraw?: number; curType?: number }
export const treasureDay = (now: number) => new Date((now + 28800) * 1000).toISOString().slice(0, 10);
export function treasureStat(world: World, p: Player) {
  const s = p.read<TreasureSave>('treasure'), day = treasureDay(world.now());
  return { type: 6, today_num: s?.day && s.day >= day ? s.dailyUsed ?? 0 : 0, max: TREASURE_LOCAL.dailyDrawLimit };
}
