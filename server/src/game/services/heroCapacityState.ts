/** Legacy numeric strings remain readable; explicit malformed purchase evidence does not. */
export function readHeroCapacityState(raw: { max_num?: unknown; buy_count?: unknown }): { max_num: number; buy_count: number } {
  const read = (value: unknown, fallback: number): number => {
    if (value === undefined) return fallback;
    if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === ''))
      throw Error('武将容量存档异常，请联系管理员修复');
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0) throw Error('武将容量存档异常，请联系管理员修复');
    return n;
  };
  return { max_num: read(raw.max_num, 100), buy_count: read(raw.buy_count, 0) };
}
