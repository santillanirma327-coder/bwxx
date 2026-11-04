function fail(): never { throw Error('幻境格子存档异常，请联系管理员修复'); }

/** Original 25-cell board, six event types and four states; absent/empty old boards initialize normally. */
export function assertElrGridSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const cells = (value as {cells?: unknown}).cells;
    if (cells === undefined) continue;
    if (!Array.isArray(cells) || (cells.length !== 0 && cells.length !== 25)) return fail();
    for (const cell of cells) {
      if (!cell || typeof cell !== 'object' || Array.isArray(cell)) return fail();
      if (typeof cell.event_type !== 'number' || !Number.isInteger(cell.event_type) || cell.event_type < 1 || cell.event_type > 6
        || typeof cell.status !== 'number' || !Number.isInteger(cell.status) || cell.status < 1 || cell.status > 4) fail();
    }
  }
}
