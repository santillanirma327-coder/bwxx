import type { Player } from '../player.ts';

/** Preserve absent legacy counters so the original round migration can still run. */
export function assertWorldDiceProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('云游进度来源存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail();
  for (const key of ['completedRounds', 'maze_id', 'round', 'index']) {
    const value = (raw as Record<string, unknown>)[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) fail();
  }
}

export function assertWorldDiceProgressState(player: Player): void {
  player.readValidated('worldDice', assertWorldDiceProgressSave);
}
