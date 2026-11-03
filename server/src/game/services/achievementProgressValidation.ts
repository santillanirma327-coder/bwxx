import type { Player } from '../player.ts';

const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const key = (v: string) => /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v));

/** Missing legacy fields remain valid; malformed historical evidence is never reconstructed. */
export function assertAcquisitionSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw Error('武将成就来源存档异常，请联系管理员修复'); };
  if (!object(raw)) return fail();
  for (const field of ['heroStars', 'heroWakes']) if (raw[field] !== undefined) {
    if (!object(raw[field]) || Object.entries(raw[field]).some(([id, value]) => !key(id) || !integer(value))) return fail();
  }
  if (raw.tacticsSlots !== undefined && (!Array.isArray(raw.tacticsSlots)
    || [...raw.tacticsSlots].some(v => typeof v !== 'string' || !/^[1-9]\d*:[23]$/.test(v) || !Number.isSafeInteger(Number(v.split(':')[0])))
    || new Set(raw.tacticsSlots).size !== raw.tacticsSlots.length)) return fail();
}

export function assertGameplayAchievementSave(raw: unknown): void {
  if (raw === undefined) return;
  if (!object(raw) || ['generalDraws', 'travelOrange', 'travelRed', 'sacrificedHeroes', 'guildDungeonChallenges', 'guildDungeonKills']
    .some(field => raw[field] !== undefined && !integer(raw[field]))) throw Error('玩法成就来源存档异常，请联系管理员修复');
}

export function assertAchievementProgressState(player: Player): void {
  player.readValidated('achievementProgress', assertAcquisitionSave);
  player.readValidated('gameplayAchievementProgress', assertGameplayAchievementSave);
}
