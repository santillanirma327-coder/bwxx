import type { Player } from '../player.ts';
import { readHeroCapacityState } from './heroCapacityState.ts';
import { readHeroSequenceState } from './heroSequenceState.ts';

/** Validate roster and achievement evidence, preserving optional legacy fields. */
export function assertHeroProgressSave(raw: unknown, previous?: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('武将成长来源存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail();
  readHeroCapacityState(raw as Record<string, unknown>);
  const heroes = (raw as Record<string, unknown>).heroes;
  if (!Array.isArray(heroes)) fail();
  for (const hero of heroes as unknown[]) {
    if (!hero || typeof hero !== 'object' || Array.isArray(hero)) fail();
    for (const key of ['id', 'base_id', 'lev', 'star', 'wake_lev', 'brave_soul_lev']) {
      const value = (hero as Record<string, unknown>)[key];
      if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) fail();
    }
    const status = (hero as Record<string, unknown>).brave_soul_status;
    if (status !== undefined && status !== 0 && status !== 1) fail();
    const weapons = (hero as Record<string, unknown>).weapon_list;
    if (weapons !== undefined) {
      if (!Array.isArray(weapons)) fail();
      for (const weapon of weapons as unknown[]) {
        if (!weapon || typeof weapon !== 'object' || Array.isArray(weapon)) fail();
        const { pos, id, base_id } = weapon as Record<string, unknown>;
        if (pos !== 1 || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0 ||
            typeof base_id !== 'number' || !Number.isSafeInteger(base_id) || base_id < 0) fail();
      }
    }
    const slots = (hero as Record<string, unknown>).tactics_list;
    if (slots !== undefined) {
      if (!Array.isArray(slots)) fail();
      for (const slot of slots as unknown[]) {
        if (!slot || typeof slot !== 'object' || Array.isArray(slot)) fail();
        const { pos, base_id } = slot as Record<string, unknown>;
        if (typeof pos !== 'number' || !Number.isInteger(pos) || pos < 1 || pos > 3 ||
          !Number.isSafeInteger(base_id) || (base_id as number) < 0) fail();
      }
    }
  }
  // Existing legacy identities remain readable. A changed cursor, however, must
  // not use a healthy pending copy to overwrite damaged durable allocation evidence.
  // Keep this guard when ordinary hero reads re-register the shared save validator.
  if (previous !== undefined && (raw as Record<string, unknown>).next_id !== (previous as Record<string, unknown>).next_id) {
    const before = readHeroSequenceState(previous), after = readHeroSequenceState(raw);
    if (after < before) throw Error('武将生成序号不能回退，请联系管理员修复');
  }
}

export function assertHeroProgressState(player: Player): void {
  player.readValidated('hero', assertHeroProgressSave);
}
