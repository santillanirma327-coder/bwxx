type Save = {tri?: number; had?: number; eyes?: number; gualing?: number};
const limits = {tri: 0x7fffffff, had: 0xffff, eyes: 0x7fffffff, gualing: 0xffffffff} as const;
function fail(): never { throw Error('幻境资源存档异常，请联系管理员修复'); }

/** Original 20601/20602 widths; eyes may be spent, while cumulative trigrams never reset. */
export function assertElrResourceSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    for (const [key, maximum] of Object.entries(limits)) {
      const count = (value as Record<string, unknown>)[key];
      if (count !== undefined && (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > maximum)) fail();
    }
  }
  if (((raw as Save | undefined)?.had ?? 0) < ((previous as Save | undefined)?.had ?? 0)) fail();
}
