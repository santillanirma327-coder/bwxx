import type { Player } from '../player.ts';

const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Protect historical sources consumed by achievements and legacy trial migration. */
export function assertDungeonProgressSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('副本进度来源存档异常，请联系管理员修复'); };
  if (!object(raw) || !object(raw.his)) return fail();
  for (const id in raw.his) {
    if (!Object.hasOwn(raw.his, id)) continue;
    const entry = raw.his[id];
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) || !object(entry) || !integer(entry.count)) return fail();
  }
  if (raw.trial !== undefined && (!object(raw.trial) || !integer(raw.trial.best))) return fail();
  if(raw.trial?.verifiedBest!==undefined&&(!integer(raw.trial.verifiedBest)||raw.trial.verifiedBest>raw.trial.best))return fail();
  if (raw.endlessAward !== undefined && (!Array.isArray(raw.endlessAward) || raw.endlessAward.some(v => !integer(v)))) return fail();
}

export function assertDungeonProgressState(player: Player): void {
  player.readValidated('dungeon', assertDungeonProgressSave);
}
