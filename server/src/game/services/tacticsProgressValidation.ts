import type { Player } from '../player.ts';

/** Missing legacy evidence remains absent; empty numeric slots retain paid unlocks. */
export function assertTacticsProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('战法进度来源存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail();
  const { activated, wear } = raw as Record<string, unknown>;
  if (activated !== undefined) {
    if (!activated || typeof activated !== 'object' || Array.isArray(activated)) fail();
    for (const flag of Object.values(activated as Record<string, unknown>)) {
      if (flag !== 0 && flag !== 1) fail();
    }
  }
  if (wear !== undefined) {
    if (!wear || typeof wear !== 'object' || Array.isArray(wear)) fail();
    for (const slots of Object.values(wear as Record<string, unknown>)) {
      if (!slots || typeof slots !== 'object' || Array.isArray(slots)) fail();
      for (const [pos, baseId] of Object.entries(slots as Record<string, unknown>)) {
        if (!['1', '2', '3'].includes(pos) || !Number.isSafeInteger(baseId) || (baseId as number) < 0) fail();
      }
    }
  }
}

export function assertTacticsProgressState(player: Player): void {
  player.readValidated('tactics', assertTacticsProgressSave);
}
