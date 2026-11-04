import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';

/** Preserve valid legacy choices and optional daily fields without rewriting corrupt evidence. */
export function assertArtifactChooseSave(raw: unknown, data?: GameData): void {
  if (raw === undefined) return;
  const fail = (): never => { throw Error('自选神器存档异常，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const save = raw as Record<string, unknown>;
  for (const key of ['start', 'unique', 'selected', 'total', 'sinceAncient', 'freeAt']) {
    const value = save[key], max = key === 'total' ? 32767 : key === 'sinceAncient' ? Number.MAX_SAFE_INTEGER : 0x7fffffff;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) fail();
  }
  if (!Array.isArray(save.claimed) || save.claimed.some(value => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) fail();
  // Unknown older periods still migrate through the existing policy. A known
  // period cannot redirect its selected-fragment award to an unrelated item.
  const choices = data?.records<{ unique_id: number; artifact_id: number }>('activity_artifact_choose_data', '6').filter(row => row.unique_id === save.unique);
  if (choices?.length && !choices.some(row => row.artifact_id === save.selected)) fail();
  if (save.viewed !== undefined && typeof save.viewed !== 'boolean') fail();
  const used = save.dailyUsed, day = save.dailyDay;
  if (used !== undefined && (typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0 || used > 0x7fffffff)) fail();
  if (day !== undefined && day !== '') {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail();
    const date = new Date(day + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) fail();
  }
}

export function assertArtifactChooseState(player: Player, data: GameData): void {
  if (!data) throw Error('自选神器配置缺失，不能验证存档');
  player.readValidated('artifactChoose', raw => assertArtifactChooseSave(raw, data));
}
