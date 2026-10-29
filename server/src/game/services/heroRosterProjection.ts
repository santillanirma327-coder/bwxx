import type { GameData } from '../../data/configLoader.ts';
import type { Player } from '../player.ts';
import { createDgnProjection } from './dgnState.ts';
import { artifactAttrOf } from './artifactState.ts';
import { guildActiveLevelAttr, guildSkillPer } from './guildState.ts';
import { horseHandbookOf } from '../modules/horse.ts';
import { runeHandbookOf } from './fighting.ts';
import { soulBookFlat } from './soulBookState.ts';
import { currentHalo } from './heroState.ts';

/** Lazy shared invariants of one synchronous20000 response. Per-hero expiry stays outside. */
export function createHeroRosterProjection(data: GameData, player: Player) {
  const values = new Map<string, unknown>();
  const once = <T>(key: string, read: () => T): T => {
    if (!values.has(key)) values.set(key, read());
    return values.get(key) as T;
  };
  return {
    dragon: createDgnProjection(data, player),
    artifact: () => once('artifact', () => artifactAttrOf(data, player)),
    guild: () => once('guild', () => guildActiveLevelAttr(player, data)),
    horse: () => once('horse', () => horseHandbookOf(data, player)),
    rune: () => once('rune', () => runeHandbookOf(data, player)),
    soulBook: () => once('soulBook', () => soulBookFlat(data, player)),
    halo: () => once('halo', () => {
      const base = currentHalo(player, data), guild = guildSkillPer(player, data);
      return guild.hpPer === 0 && guild.dmgPer === 0 ? base : {
        hpPer: (base?.hpPer ?? 0) + guild.hpPer, dmgPer: (base?.dmgPer ?? 0) + guild.dmgPer,
        dmgReducePer: base?.dmgReducePer ?? 0,
      };
    }),
  };
}
