import type { Player } from '../player.ts';

/** Older rows may omit untouched counters; absence is projected as zero, never a bad type. */
export interface RecruitSave { warFreeAt?: number; famousFreeAt?: number; pityCount?: number; warFirst?: number }

export function assertRecruitSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = (): never => { throw Error('招募存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const save = raw as Record<string, unknown>;
  for (const key of ['warFreeAt', 'famousFreeAt', 'pityCount']) {
    const value = save[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) fail();
  }
  if (save.warFirst !== undefined && save.warFirst !== 0 && save.warFirst !== 1) fail();
}

/** Check durable evidence independently of legitimate pending changes, and protect later saves. */
export function assertRecruitState(player: Player): void {
  player.readValidated('recruit', assertRecruitSave);
}
