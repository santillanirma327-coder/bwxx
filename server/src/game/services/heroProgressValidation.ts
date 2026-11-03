import type { Player } from '../player.ts';

/** Validate roster shape and numeric growth evidence, preserving optional legacy fields. */
export function assertHeroProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('武将成长来源存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail();
  const heroes = (raw as Record<string, unknown>).heroes;
  if (!Array.isArray(heroes)) fail();
  for (const hero of heroes as unknown[]) {
    if (!hero || typeof hero !== 'object' || Array.isArray(hero)) fail();
    for (const key of ['lev', 'star', 'wake_lev', 'brave_soul_lev']) {
      const value = (hero as Record<string, unknown>)[key];
      if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) fail();
    }
    const status = (hero as Record<string, unknown>).brave_soul_status;
    if (status !== undefined && status !== 0 && status !== 1) fail();
  }
}

export function assertHeroProgressState(player: Player): void {
  player.readValidated('hero', assertHeroProgressSave);
}
