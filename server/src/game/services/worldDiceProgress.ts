import type { GameData } from '../../data/configLoader.ts';

export interface DiceProgress {
  completedRounds?: number;
  maze_id: number;
  round: number;
  index: number;
}

/** Old daily saves prove only preceding rounds and the current endpoint, never lost earlier days. */
export function completedDiceRounds(data: GameData, save: DiceProgress | null): number {
  if (!save) return 0;
  if (save.completedRounds !== undefined)
    return Number.isSafeInteger(save.completedRounds) && save.completedRounds >= 0 ? save.completedRounds : 0;
  const max = Number(data.record<{ val: number }>('travel_world_data', '1', 'daily_reset_times')?.val) + 1;
  if (!Number.isSafeInteger(save.round) || save.round < 1 || save.round > max) return 0;
  const tiles = data.records<{ maze_id: number; ground: number; type: number }>('travel_world_data', '3')
    .filter(r => Number(r.maze_id) === save.maze_id).sort((a, b) => a.ground - b.ground);
  const end = tiles.at(-1);
  if (!end || Number(end.type) !== 3 || !Number.isSafeInteger(save.index) || save.index < 1 || save.index > end.ground) return 0;
  return save.round - 1 + Number(save.index === end.ground);
}
