import type { Player } from '../player.ts';

/** Validate roster shape and level evidence, preserving legacy fields and unrelated metadata. */
export function assertHeroProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('武将等级来源存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail();
  const heroes = (raw as Record<string, unknown>).heroes;
  if (!Array.isArray(heroes)) fail();
  for (const hero of heroes as unknown[]) {
    if (!hero || typeof hero !== 'object' || Array.isArray(hero)) fail();
    const level = (hero as Record<string, unknown>).lev;
    if (level !== undefined && (typeof level !== 'number' || !Number.isSafeInteger(level) || level < 0)) fail();
  }
}

export function assertHeroProgressState(player: Player): void {
  player.readValidated('hero', assertHeroProgressSave);
}
