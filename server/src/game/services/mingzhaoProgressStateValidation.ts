type ProgressSave = { floors?: Record<string,number>; curId?: number; totalPass?: number; scoreTime?: number; lastClearId?: number };
function fail(): never { throw Error('冥沼通关存档异常，请联系管理员修复'); }
function floorId(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.floor(value / 1000) >= 1
    && Math.floor(value / 1000) <= 7 && value % 1000 >= 1 && value % 1000 <= 24;
}

/** Seven original weekday categories each contain24 permanent floors; navigation is not an unlock. */
export function assertMingzhaoProgressSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const s = value as ProgressSave;
    if (s.floors !== undefined) {
      if (!s.floors || typeof s.floors !== 'object' || Array.isArray(s.floors)) return fail();
      if (Object.entries(s.floors).some(([key, flag]) => String(Number(key)) !== key || !floorId(Number(key)) || flag !== 1)) fail();
    }
    for (const key of ['curId','lastClearId'] as const)
      if (s[key] !== undefined && s[key] !== 0 && !floorId(s[key])) fail();
    if (s.totalPass !== undefined && (typeof s.totalPass !== 'number' || !Number.isSafeInteger(s.totalPass) || s.totalPass < 0)) fail();
    if (s.scoreTime !== undefined && (typeof s.scoreTime !== 'number' || !Number.isSafeInteger(s.scoreTime) || s.scoreTime < 0 || s.scoreTime > 0xffffffff)) fail();
  }
  const before = previous as ProgressSave | undefined, after = raw as ProgressSave | undefined;
  if ((after?.totalPass ?? 0) < (before?.totalPass ?? 0)) fail();
  if (Object.keys(before?.floors ?? {}).some(key => after?.floors?.[key] !== 1)) fail();
}
