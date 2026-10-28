import type {Player} from '../player.ts';
import type {GameData} from '../../data/configLoader.ts';

export const VIP_MAX = 13;

/** Same saved authority as the native role badge and12401; charge/mirror records cannot override it. */
export function vipLevelReadOnly(player: Pick<Player, 'row'>): number {
  return Math.max(0, Math.min(VIP_MAX, Math.trunc(Number(player.row.vip_lev) || 0)));
}

/** Current tier is a total, never the sum of previous tiers. No module default or save is needed. */
export function vipAchAttr(player: Pick<Player, 'row'>, data: GameData): Map<number, number> {
  const out = new Map<number, number>(), level = vipLevelReadOnly(player);
  const attr = data.record<{attr?: unknown}>('vip_data', '1', level)?.attr;
  if (!attr || typeof attr !== 'object') return out;
  for (const [key, raw] of Object.entries(attr)) {
    const id = Number(key), value = Number(raw);
    if (Number.isSafeInteger(id) && id > 0 && Number.isFinite(value)) out.set(id, value);
  }
  return out;
}

export function vipAttrFlat(player: Pick<Player, 'row'>, data: GameData): Record<string, number> {
  return Object.fromEntries(vipAchAttr(player, data));
}
