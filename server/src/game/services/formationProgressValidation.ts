import type { Player } from '../player.ts';

/** Only the main team's position evidence is constrained; preserve legacy auxiliary teams. */
export function assertFormationProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('编队进度来源存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail();
  const positions = (raw as Record<string, unknown>).pos;
  if (positions === undefined) return;
  if (!positions || typeof positions !== 'object' || Array.isArray(positions)) fail();
  for (const [position, id] of Object.entries(positions as Record<string, unknown>)) {
    if (!/^[1-6]$/.test(position) || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) fail();
  }
}

export function assertFormationProgressState(player: Player): void {
  player.readValidated('formation', assertFormationProgressSave);
}
