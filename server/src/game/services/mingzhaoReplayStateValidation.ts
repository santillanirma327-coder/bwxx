type BattleRef = { floorId: number; records: number[] };
function fail(): never { throw Error('冥沼战报存档异常，请联系管理员修复'); }

/** Only the latest complete settlement may be replayed; battle_record IDs are AUTOINCREMENT. */
export function assertMingzhaoReplaySave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const ref = (value as {lastBattle?: BattleRef}).lastBattle;
    if (ref === undefined) continue;
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return fail();
    const id = ref.floorId;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || Math.floor(id / 1000) < 1 || Math.floor(id / 1000) > 7 || id % 1000 < 1 || id % 1000 > 24 ||
      !Array.isArray(ref.records) || ref.records.length !== 2 || ref.records.some(n => typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) || ref.records[0] === ref.records[1]) fail();
  }
  const before = (previous as {lastBattle?: BattleRef} | undefined)?.lastBattle;
  const after = (raw as {lastBattle?: BattleRef} | undefined)?.lastBattle;
  if (!before) return;
  if (!after) return fail();
  if (after.records.every((id, i) => id === before.records[i])) {
    if (after.floorId !== before.floorId) fail();
  } else if (after.records.some(id => id <= Math.max(...before.records))) fail();
}
