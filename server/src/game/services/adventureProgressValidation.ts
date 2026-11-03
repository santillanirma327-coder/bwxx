import type { Player } from '../player.ts';

/** Missing legacy fields retain the existing level-one migration; bad evidence cannot be normalized. */
export function assertAdventureProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('皇陵进度来源存档异常，请联系管理员修复');
  for (const field of ['layer', 'bestLayer']) {
    const value = (raw as Record<string, unknown>)[field];
    if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1))
      throw Error('皇陵进度来源存档异常，请联系管理员修复');
  }
}

export function assertAdventureProgressState(player: Player): void {
  player.readValidated('adv', assertAdventureProgressSave);
}
