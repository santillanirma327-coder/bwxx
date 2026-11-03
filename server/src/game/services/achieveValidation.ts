import type { Player } from '../player.ts';

const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Preserve legacy missing fields and metadata; never turn existing claim evidence into defaults. */
export function assertAchieveSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('成就存档异常，请联系管理员修复'); };
  if (!object(raw)) return fail();
  if (raw.snapshot_version !== undefined && !integer(raw.snapshot_version)) return fail();
  if (raw.entries !== undefined) {
    if (!object(raw.entries)) return fail();
    for (const [id, entry] of Object.entries(raw.entries)) {
      if (!/^[1-9]\d*$/.test(id) || Number(id) > 0x7fffffff || !object(entry)
        || !integer(entry.progress) || !integer(entry.status) || entry.status > 2) return fail();
    }
  }
}

export function assertAchieveState(player: Player): void {
  player.readValidated('achieve', assertAchieveSave);
}
