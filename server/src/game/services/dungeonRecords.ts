import type { GameContext } from '../types.ts';
import { buildLooks } from '../modules/role.ts';

export type ClearKind = 'dungeon' | 'hardTower';
export interface ClearRecord {
  rid: number;
  name: string;
  lev: number;
  vip_lev: number;
  fc: number;
  record_ids: number[];
  looks: { key: number; val: number; str: string }[];
}

function key(ctx: GameContext, kind: ClearKind, id: number, rid?: number): string {
  return `battle-clear:${ctx.session.player!.row.zone_id}:${kind}:${id}:${rid ?? 'minimum'}`;
}

export function readClear(ctx: GameContext, kind: ClearKind, id: number, rid?: number): ClearRecord | undefined {
  const value = ctx.world.deps.repo.getGlobal(key(ctx, kind, id, rid));
  return value ? JSON.parse(value) as ClearRecord : undefined;
}

/** Runs inside the settlement transaction, after all referenced battles were inserted. */
export function saveClear(ctx: GameContext, kind: ClearKind, id: number, recordIds: number[], fc: number): void {
  const player = ctx.session.player!;
  const entry: ClearRecord = { rid: player.rid, name: player.name, lev: player.lev, vip_lev: player.row.vip_lev,
    fc: Math.min(0xffffffff, Math.max(1, Math.round(fc))), record_ids: recordIds,
    looks: buildLooks(player).map(look => ({ key: Number(look.key), val: Number(look.val), str: String(look.str ?? '') })) };
  for (const rid of [player.rid, undefined]) {
    const previous = readClear(ctx, kind, id, rid);
    if (!previous || entry.fc < previous.fc) ctx.world.deps.repo.setGlobal(key(ctx, kind, id, rid), JSON.stringify(entry));
  }
}

export function clearInfo(ctx: GameContext, kind: ClearKind, id: number) {
  const best = readClear(ctx, kind, id);
  const own = readClear(ctx, kind, id, ctx.session.player!.rid);
  return {
    minfc_role_id: best?.rid ?? 0,
    minfc_role_name: best?.name ?? '',
    minfc_value: best?.fc ?? 0,
    minfc_record_id: best?.record_ids[0] ?? 0,
    minfc_record_id_list: best?.record_ids.map((record_id, i) => ({ index: i + 1, record_id })) ?? [],
    minfc_looks: best?.looks ?? [],
    lev: best?.lev ?? 0,
    vip_lev: best?.vip_lev ?? 0,
    self_record_id: own?.record_ids[0] ?? 0,
    self_record_id_list: own?.record_ids.map((record_id, i) => ({ index: i + 1, record_id })) ?? [],
    self_fc: own?.fc ?? 0,
  };
}
