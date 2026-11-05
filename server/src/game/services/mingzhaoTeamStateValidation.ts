function fail(): never { throw Error('冥沼布阵存档异常，请联系管理员修复'); }

/** Validate stored protocol shape, independently of current hero ownership or editable team history. */
export function assertMingzhaoTeamSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const teams = (value as Record<string, unknown>).teams;
    if (teams === undefined) continue;
    if (!Array.isArray(teams) || teams.length > 2) return fail();
    const types = new Set<number>(), heroes = new Set<number>();
    for (const team of teams) {
      if (!team || typeof team !== 'object' || Array.isArray(team) ||
        (team.type !== 46 && team.type !== 47) || types.has(team.type) ||
        !Array.isArray(team.pos_list) || team.pos_list.length > 6) return fail();
      types.add(team.type); const positions = new Set<number>();
      for (const slot of team.pos_list) {
        if (!slot || typeof slot !== 'object' || Array.isArray(slot) ||
          typeof slot.pos !== 'number' || !Number.isSafeInteger(slot.pos) || slot.pos < 1 || slot.pos > 6 || positions.has(slot.pos) ||
          typeof slot.id !== 'number' || !Number.isSafeInteger(slot.id) || slot.id <= 0 || slot.id > 0x7fffffff || heroes.has(slot.id)) return fail();
        positions.add(slot.pos); heroes.add(slot.id);
      }
    }
  }
}
