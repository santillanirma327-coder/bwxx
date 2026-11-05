function fail(): never { throw Error('幻境格子存档异常，请联系管理员修复'); }

const eventCounts = [0, 4, 6, 4, 8, 2, 1] as const;

/** Original 25-cell board, six event types and four states; absent/empty old boards initialize normally. */
export function assertElrGridSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const cells = (value as {cells?: unknown}).cells;
    if (cells === undefined) continue;
    if (!Array.isArray(cells) || (cells.length !== 0 && cells.length !== 25)) return fail();
    if (cells.length === 0) continue;
    const counts = Array.from({length: eventCounts.length}, () => 0);
    for (const cell of cells) {
      if (!cell || typeof cell !== 'object' || Array.isArray(cell)) return fail();
      if (typeof cell.event_type !== 'number' || !Number.isInteger(cell.event_type) || cell.event_type < 1 || cell.event_type > 6
        || typeof cell.status !== 'number' || !Number.isInteger(cell.status) || cell.status < 1 || cell.status > 4) fail();
      counts[cell.event_type] += 1;
      if ((cell.event_type === 6 && cell.status !== 2)
        || (cell.status === 3 && cell.event_type !== 1 && cell.event_type !== 5)) fail();
    }
    if (counts.some((count, type) => count !== eventCounts[type])) fail();
  }
}
