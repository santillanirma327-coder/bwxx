/** Native hero list/detail IDs are signed int32; the cursor may be exhausted by one. */
export const MAX_HERO_ID = 0x7fffffff;

/** Stronger acquisition invariant. Reading an old roster does not infer or repair its identity. */
export function readHeroSequenceState(raw: unknown): number {
  const fail = (): never => { throw Error('武将生成序号异常或已满，请联系管理员修复'); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail();
  const { next_id, heroes } = raw as Record<string, unknown>;
  // Preserve the old ++ behavior for nonempty numeric strings, never coercing containers/booleans.
  const next = typeof next_id === 'number' ? next_id
    : typeof next_id === 'string' && next_id.trim() ? Number(next_id) : NaN;
  if (!Number.isSafeInteger(next) || next < 1 || next > MAX_HERO_ID + 1 || !Array.isArray(heroes)) return fail();
  const ids = new Set<number>();
  for (const hero of heroes) {
    const id = hero?.id;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || id > MAX_HERO_ID || id >= next || ids.has(id)) return fail();
    ids.add(id);
  }
  return next;
}
