import type { Player } from '../player.ts';

/** The existing core is required; daily counters were introduced later and stay optional. */
export function assertNewHeroRecruitSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = (): never => { throw Error('新将招募存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const save = raw as Record<string, unknown>;
  for (const key of ['start', 'unique', 'total', 'sinceUp', 'freeAt']) {
    const value = save[key], max = key === 'total' ? 32767 : key === 'sinceUp' ? Number.MAX_SAFE_INTEGER : 0x7fffffff;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) fail();
  }
  if (!Array.isArray(save.claimed) || save.claimed.some(value => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) fail();
  for (const [dayKey, usedKey] of [['dailyDay', 'dailyUsed'], ['goldDay', 'goldUsed']]) {
    const used = save[usedKey], day = save[dayKey];
    const max = usedKey === 'goldUsed' ? 32767 : 0x7fffffff;
    if (used !== undefined && (typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0 || used > max)) fail();
    if (day !== undefined && day !== '') {
      if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail();
      const date = new Date(day + 'T00:00:00Z');
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) fail();
    }
  }
}

export function assertNewHeroRecruitState(player: Player): void {
  player.readValidated('newHeroRecruit', assertNewHeroRecruitSave);
}
