// Frozen role.ts algorithm from 1f23034. Test oracle only; never imported by production.
import type { Player } from '../../src/game/player.ts';
import type { GameData } from '../../src/data/configLoader.ts';
import { getRoleSave } from '../../src/game/modules/role.ts';
import { currentHalo, getHeroes } from '../../src/game/modules/hero.ts';
import { dgnEffectiveHero } from '../../src/game/services/dgnState.ts';
import { fightCapacity, heroFightCapacity, teamTalentAuraOf, runeHandbookOf, mergeFlat } from '../../src/game/services/fighting.ts';
import { guildSkillPer, guildActiveLevelAttr } from '../../src/game/modules/guild.ts';
import { artifactAttrOf } from '../../src/game/modules/artifact.ts';
import { tacticsAttrOf, tacticsFcBonusOf, tacticsBookFcOf } from '../../src/game/modules/tactics.ts';
import { horseHandbookOf } from '../../src/game/modules/horse.ts';
import { soulBookFlat } from '../../src/game/services/soulBookState.ts';
import { titleAttrFlat } from '../../src/game/services/titleAttributes.ts';
import { vipAttrFlat } from '../../src/game/services/vipAttributes.ts';

export function baselineFightCapacity(player: Player, data?: GameData | null, positions?: Record<string, number>): number {
  if (!data) return fightCapacity(getRoleSave(player).attrs);
  /** 上阵武将（主阵容 `formation.pos`，`{位置: 武将实例id}`） */
  const formation = player.get<{ pos?: Record<string, number> }>('formation', () => ({ pos: {} }));
  const onField = new Set<number>();
  for (const v of Object.values(positions ?? formation?.pos ?? {})) {
    const id = Number(v) || 0;
    if (id > 0) onField.add(id);
  }
  if (onField.size === 0) return 0;

  const save = getHeroes(player);
  const halo = currentHalo(player, data, positions);
  const teamAura = teamTalentAuraOf(data, save.heroes.filter(h => onField.has(h.id)).map(h => dgnEffectiveHero(data, player, h)));
  /** ★ 军团技能的百分比加成也一起放大（用户面板实证：每位 40 级 = 20%） */
  const gs = guildSkillPer(player, data);
  let total = 0;
  for (const rawHero of save.heroes) {
    const hero = dgnEffectiveHero(data, player, rawHero);
    if (!onField.has(hero.id)) continue;
    const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
    /** ★ 上阵武将带 halo 百分比；口径必须与 `heroToProto` 完全一致，否则两个界面会打架 */
    /** ★ 神器（上阵每级属性 + 羁绊图鉴）是全队加成 —— 灌给每个上阵武将 */
    total += heroFightCapacity(
      data,
      {
        ...hero,
        teamAura,
        halo: halo
          ? { ...halo, hpPer: (halo.hpPer ?? 0) + gs.hpPer, dmgPer: (halo.dmgPer ?? 0) + gs.dmgPer }
          : gs.hpPer + gs.dmgPer > 0
            ? { hpPer: gs.hpPer, dmgPer: gs.dmgPer, dmgReducePer: 0 }
            : null,
        extraFlat: mergeFlat(
          artifactAttrOf(data, player),
          guildActiveLevelAttr(player, data),
          tacticsAttrOf(player, data, hero.id),
          /** ★ 战马图鉴（全队）—— 与 `hero.ts: heroToProto` 同一口径 */
          horseHandbookOf(data, player).flat,
          runeHandbookOf(data, player).flat,
          soulBookFlat(data, player),
          titleAttrFlat(player, data),
          vipAttrFlat(player, data)
        ),
        /** ★ 兵法固定战力（`tactics_data.power` + 图鉴 `power`）+ 战马图鉴 `power` */
        extraFcBonus:
          tacticsFcBonusOf(player, data, hero.id) +
          tacticsBookFcOf(player, data, hero.id) +
          horseHandbookOf(data, player).fcBonus + runeHandbookOf(data, player).fcBonus,
      },
      base
    );
  }
  return total;
}

