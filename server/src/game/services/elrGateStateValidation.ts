type Save = {total?: number; set_award?: number; award_sel?: number};
function fail(): never { throw Error('幻境通层存档异常，请联系管理员修复'); }
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 0x7fffffff;
}
/** Layer rewards use the original three selections; unselected legacy metadata stays intact. */
export function assertElrGateSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw,previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const save=value as Save;
    if ((save.total !== undefined && !count(save.total)) || (save.set_award !== undefined && save.set_award !== 0 && save.set_award !== 1)
      || (save.award_sel !== undefined && !count(save.award_sel)) || (save.set_award === 1 && ![0,1,2].includes(save.award_sel ?? 0))) fail();
  }
  if (((raw as Save | undefined)?.total ?? 0) < ((previous as Save | undefined)?.total ?? 0)) fail();
}
