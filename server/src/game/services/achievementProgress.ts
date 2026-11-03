import type { Player } from '../player.ts';
import { markSystemDirty } from './systemSync.ts';
import type { GameData } from '../../data/configLoader.ts';
import {recordLimitedGiftHero} from './limitedGifts.ts';
import { assertAcquisitionSave, assertGameplayAchievementSave } from './achievementProgressValidation.ts';
import { assertTacticsProgressState } from './tacticsProgressValidation.ts';
import { assertHeroProgressState } from './heroProgressValidation.ts';

interface AcquisitionSave { heroStars: Record<string, number>; heroWakes?: Record<string, number>; tacticsSlots?: string[] }

/** Observe paid slots 2/3 once per real hero instance; default first slots are free. */
export function rememberTacticsSlots(player: Player, roster: { id: number; base_id: number; star: number; wake_lev: number; tactics_list: { pos: number; base_id: number }[] }[], data: GameData): number {
  assertHeroProgressState(player);
  assertTacticsProgressState(player);
  const save = heroAcquisitionProgress(player, roster), previous = save.tacticsSlots ?? [];
  const observed = new Set(previous.filter(key => /^[1-9]\d*:[23]$/.test(key)));
  const tactics = player.get<{ wear?: Record<string, Record<string, number>> }>('tactics', () => ({}));
  let changed = false;
  for (const h of roster) {
    if (!Number.isSafeInteger(h.id) || h.id <= 0 || !data.record('hero_data', 'heroBase', h.base_id)) continue;
    const slots = tactics.wear?.[String(h.id)] ?? Object.fromEntries((h.tactics_list ?? []).map(s => [String(s.pos), s.base_id]));
    for (const pos of [2, 3]) {
      const config = data.record<{ unlock_cond?: { current_hero?: Record<string, string> } }>('tactics_data', 'tactics_lock', pos);
      const cond = config?.unlock_cond?.current_hero, key = `${h.id}:${pos}`;
      if (!cond || !Object.hasOwn(slots, String(pos)) || !Number.isSafeInteger(slots[pos]) || slots[pos] < 0 ||
        h.star < Number(cond['0']) || h.wake_lev < Number(cond['1'])) continue;
      if (!observed.has(key)) { observed.add(key); changed = true; }
    }
  }
  if (changed) {
    save.tacticsSlots = [...observed]; player.markDirty('achievementProgress');
    player.afterCommit(() => markSystemDirty(player, 'achieve'));
  }
  return observed.size;
}

/** One instance counts once at each attained tier, even after later consumption or sacrifice. */
export function rememberHeroAwakening(player: Player, roster: { id: number; base_id: number; star: number; wake_lev: number }[], data: GameData): Record<string, number> {
  assertHeroProgressState(player);
  const save = heroAcquisitionProgress(player, roster);
  const wakes = save.heroWakes ??= {};
  let changed = false;
  for (const h of roster) {
    const max = Number(data.record<{ wake_lev?: number }>('hero_data', 'heroBase', h.base_id)?.wake_lev ?? 0);
    if (!Number.isSafeInteger(h.id) || h.id <= 0 || !Number.isSafeInteger(h.wake_lev) || h.wake_lev < 1 ||
      h.star < 10 || h.wake_lev > max || !data.record('hero_data', 'heroWake', h.wake_lev)) continue;
    if (h.wake_lev > (wakes[String(h.id)] ?? 0)) { wakes[String(h.id)] = h.wake_lev; changed = true; }
  }
  if (changed) {
    player.markDirty('achievementProgress');
    player.afterCommit(() => markSystemDirty(player, 'achieve'));
  }
  return wakes;
}

export interface GameplayAchievementProgress {
  generalDraws: number;
  travelOrange: number;
  travelRed: number;
  sacrificedHeroes: number;
  guildDungeonChallenges: number;
  guildDungeonKills: number;
}

/** Old lost action history cannot be recovered from current inventory or spent currency. */
export function gameplayAchievementProgress(player: Player): GameplayAchievementProgress {
  player.readValidated('gameplayAchievementProgress', assertGameplayAchievementSave);
  return player.get<GameplayAchievementProgress>('gameplayAchievementProgress', () => ({
    generalDraws: 0, travelOrange: 0, travelRed: 0, sacrificedHeroes: 0,
    guildDungeonChallenges: 0, guildDungeonKills: 0,
  }));
}

export function recordGameplayAchievement(player: Player, key: keyof GameplayAchievementProgress, amount: number): void {
  const save = gameplayAchievementProgress(player), previous = save[key] ?? 0;
  if (!Number.isSafeInteger(previous) || previous < 0 || !Number.isSafeInteger(amount) || amount < 1 ||
    !Number.isSafeInteger(previous + amount)) throw new Error('成就累计次数无效');
  save[key] = previous + amount;
  player.markDirty('gameplayAchievementProgress');
  player.afterCommit(() => markSystemDirty(player, 'achieve'));
}

/** Seed legacy saves once from their actual roster; lost historical acquisitions cannot be reconstructed. */
export function heroAcquisitionProgress(player: Player, roster: { star: number }[]): AcquisitionSave {
  player.readValidated('achievementProgress', assertAcquisitionSave);
  const save = player.get<AcquisitionSave>('achievementProgress', () => {
    const heroStars: Record<string, number> = {};
    for (const hero of roster) {
      if (Number.isInteger(hero.star) && hero.star > 0) heroStars[String(hero.star)] = (heroStars[String(hero.star)] ?? 0) + 1;
    }
    return { heroStars };
  });
  save.heroStars ??= {};
  return save;
}

/** Count the new acquisition before adding it to the roster; later sacrifices do not subtract it. */
export function recordHeroAcquisition(player: Player, roster: { star: number }[], star: number): void {
  const save = heroAcquisitionProgress(player, roster);
  recordLimitedGiftHero(player, star);
  save.heroStars[String(star)] = (save.heroStars[String(star)] ?? 0) + 1;
  player.markDirty('achievementProgress');
  player.afterCommit(() => markSystemDirty(player, 'achieve'));
}
