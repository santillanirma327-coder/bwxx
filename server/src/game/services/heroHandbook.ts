import type { Player } from '../player.ts';

interface HandbookHero { base_id: number; star: number; wake_lev: number }
interface HandbookSave {
  ids: { base_id: number; star: number }[];
  wake_list: { base_id: number; lev: number }[];
}

/** Preserve only observed acquisitions; old saves cannot recover already lost heroes. */
export function rememberHeroHandbook(player: Player, heroes: HandbookHero[]): HandbookSave {
  const save = player.get<HandbookSave>('heroHandbook', () => ({ ids: [], wake_list: [] }));
  const stars = new Set(save.ids.map(h => `${h.base_id}:${h.star}`));
  const wakes = new Set(save.wake_list.map(h => `${h.base_id}:${h.lev}`));
  let changed = false;
  for (const hero of heroes) {
    if (!Number.isSafeInteger(hero.base_id) || hero.base_id <= 0 || !Number.isInteger(hero.star) || hero.star < 1 || hero.star > 15) continue;
    const key = `${hero.base_id}:${hero.star}`;
    if (!stars.has(key)) {
      save.ids.push({ base_id: hero.base_id, star: hero.star });
      stars.add(key);
      changed = true;
    }
    if (Number.isInteger(hero.wake_lev) && hero.wake_lev > 0 && hero.wake_lev <= 255) {
      const wakeKey = `${hero.base_id}:${hero.wake_lev}`;
      if (!wakes.has(wakeKey)) {
        save.wake_list.push({ base_id: hero.base_id, lev: hero.wake_lev });
        wakes.add(wakeKey);
        changed = true;
      }
    }
  }
  if (changed) player.markDirty('heroHandbook');
  return save;
}
