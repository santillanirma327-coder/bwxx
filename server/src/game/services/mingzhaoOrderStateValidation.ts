type OrderSave = {
  zlExp?: number; zlClaimed?: number[]; zlAdv?: number; zlAdvClaimed?: number[];
  zlStart?: number; zlEnd?: number; zlTermId?: number;
};
function fail(): never { throw Error('冥沼凭证存档异常，请联系管理员修复'); }

/** Validate before legacy defaults. An absent epoch is old progress, not a broken epoch to reset. */
export function assertMingzhaoOrderSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const s = value as OrderSave;
    if (s.zlExp !== undefined && (typeof s.zlExp !== 'number' || !Number.isSafeInteger(s.zlExp) || s.zlExp < 0 || s.zlExp > 0xffffffff)) fail();
    if (s.zlAdv !== undefined && s.zlAdv !== 0 && s.zlAdv !== 1) fail();
    for (const key of ['zlClaimed','zlAdvClaimed'] as const) {
      const claims = s[key];
      if (claims !== undefined && (!Array.isArray(claims) || claims.some(n =>
        typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 65535 || n > (s.zlExp ?? 0))
        || new Set(claims).size !== claims.length)) fail();
    }
    if (s.zlAdvClaimed?.length && s.zlAdv !== 1) fail();
    const epoch = [s.zlStart, s.zlEnd, s.zlTermId];
    if (epoch.some(n => n !== undefined)) {
      if (epoch.some(n => typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0 || n > 0xffffffff)
        || s.zlTermId! > 0x7fffffff || s.zlEnd! <= s.zlStart!) fail();
    }
  }
  const before = previous as OrderSave | undefined, after = raw as OrderSave | undefined;
  if (before?.zlStart !== undefined) {
    if (after?.zlStart === undefined || after.zlStart < before.zlStart) return fail();
    if (after.zlStart === before.zlStart) {
      if (after.zlEnd !== before.zlEnd || after.zlTermId !== before.zlTermId) fail();
    } else {
      // A completed epoch may reset experience, claims and paid rights exactly once.
      if (after.zlStart < before.zlEnd!) fail();
      return;
    }
  }
  // Same epoch and legacy migration must preserve earned progress and every paid/claimed right.
  if ((after?.zlExp ?? 0) < (before?.zlExp ?? 0) || (before?.zlAdv === 1 && after?.zlAdv !== 1)) fail();
  for (const key of ['zlClaimed','zlAdvClaimed'] as const)
    if (before?.[key]?.some(n => !after?.[key]?.includes(n))) fail();
}
