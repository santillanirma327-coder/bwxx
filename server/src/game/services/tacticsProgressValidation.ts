import type { Player } from '../player.ts';

/** Missing legacy activation evidence remains absent; preserve unrelated tactics metadata. */
export function assertTacticsProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('战法激活来源存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail();
  const activated = (raw as Record<string, unknown>).activated;
  if (activated === undefined) return;
  if (!activated || typeof activated !== 'object' || Array.isArray(activated)) fail();
  for (const flag of Object.values(activated as Record<string, unknown>)) {
    if (flag !== 0 && flag !== 1) fail();
  }
}

export function assertTacticsProgressState(player: Player): void {
  player.readValidated('tactics', assertTacticsProgressSave);
}
