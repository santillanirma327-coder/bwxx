import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { getHeroes } from '../modules/hero.ts';
import { artifactWarehouseItems } from '../modules/artifact.ts';

export interface RankExtra { extra1: number; extra2: number; extra3: number; extra4: number }
export interface CollectionScore {
  order: number[];
  val1: number;
  val2: number;
  val3: number;
  extra: RankExtra[];
}

/** Local world-level gate, without implying a remote cross-server transport. */
export function crossRankUnlocked(world: {deps: {config: {worldLevel?: number}}}): boolean {
  return Number(world.deps.config.worldLevel ?? 1) >= 108;
}

export function heroCollectionScore(player: Player, data: GameData): CollectionScore | null {
  const heroes = getHeroes(player).heroes.filter(h =>
    Number.isSafeInteger(h.star) && h.star >= 1 && h.star <= 12 &&
    !!data.record('hero_data', 'heroBase', h.base_id));
  if (!heroes.some(h => h.star >= 10)) return null;
  const counts = Array(13).fill(0);
  for (const hero of heroes) counts[hero.star]++;
  const highest = Math.max(...heroes.map(h => h.star));
  const extra = heroes.filter(h => h.star >= 10)
    .sort((a,b) => b.star-a.star || b.wake_lev-a.wake_lev || b.lev-a.lev || a.id-b.id)
    .map(h => ({extra1:h.base_id,extra2:h.star,extra3:h.lev,extra4:h.wake_lev}));
  return {order:counts.slice(1).reverse(),val1:highest,val2:counts[highest],val3:counts[highest-1],extra};
}

/** Orange artifacts only; legacy bag/owned mirrors are counted once. */
export function artifactCollectionScore(player: Player, data: GameData): CollectionScore | null {
  const counts = Array(8).fill(0), best = new Map<number, RankExtra>();
  for (const item of artifactWarehouseItems(player)) {
    if (item.color !== 4 || !data.record('god_animal_data','1',item.base_id)) continue;
    const star = Number(item.exattr.find(a => a.type === 6)?.value ?? 0);
    if (!Number.isSafeInteger(star) || star < 0 || star > 7) continue;
    counts[star] += Math.max(0,Math.trunc(item.quantity));
    const old = best.get(item.base_id);
    if (!old || star > old.extra2) best.set(item.base_id, {
      extra1:item.base_id,extra2:star,extra3:item.lev,
      extra4:Number(item.exattr.find(a => a.type === 13)?.value ?? 0) > 0 ? 1 : 0,
    });
  }
  if (!best.size) return null;
  // Native decoder: 7/6 stars in uint32 val2, 5..0 stars in int64 val1.
  const capped = counts.map(n => Math.min(999,n));
  return {
    order:counts.slice().reverse(),
    val1:capped[5]*1e14+capped[4]*1e12+capped[3]*1e9+capped[2]*1e6+capped[1]*1e3+capped[0],
    val2:capped[7]*1e6+capped[6]*1e3,val3:0,
    extra:[...best.values()].sort((a,b) => b.extra2-a.extra2 || a.extra1-b.extra1),
  };
}

export function compareCollection(a: CollectionScore,b: CollectionScore): number {
  for (let i=0;i<Math.max(a.order.length,b.order.length);i++) {
    const diff=(b.order[i]??0)-(a.order[i]??0);
    if(diff) return diff;
  }
  return 0;
}
