import type { Player } from '../player.ts';

/** Preserve missing legacy fields; invalid score or participation evidence cannot authorize a reward. */
export function assertArenaProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('擂台进度来源存档异常，请联系管理员修复');
  for (const field of ['point', 'total_count']) {
    const value = (raw as Record<string, unknown>)[field];
    if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0))
      throw Error('擂台进度来源存档异常，请联系管理员修复');
  }
}

export function assertArenaProgressState(player: Player): void {
  player.readValidated('arena', assertArenaProgressSave);
}
