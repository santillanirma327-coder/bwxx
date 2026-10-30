/** Native hero row projection. All calculations remain synchronous and use the current player snapshot. */
import { type HeroEntity, getHeroes, createHero, isOnFormation, currentHalo, toNum } from './heroState.ts';
import { vipAttrFlat } from './vipAttributes.ts';
import { titleAttrFlat } from './titleAttributes.ts';
import { soulBookFlat } from './soulBookState.ts';
import { animalSoulId } from './animalSoulState.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { attrMapToList, heroAttrs, teamTalentAuraOf, runeHandbookOf } from './fighting.ts';
import type { HaloBonus } from './fighting.ts';
import { isHeroReplacing } from '../modules/general.ts';
import { artifactAttrOf } from './artifactState.ts';
import { guildSkillPer, guildActiveLevelAttr } from './guildState.ts';
import { horseHandbookOf } from '../modules/horse.ts';
import { mergeFlat } from './fighting.ts';
import { heroFightCapacityFromAttributes } from './fighting.ts';
import { createHeroRosterProjection } from './heroRosterProjection.ts';
import { tacticsAttrOf, tacticsFcBonusOf, tacticsBookFcOf, tacticsListOf } from '../modules/tactics.ts';
import { dgnEffectiveHero, dgnMembership } from './dgnState.ts';
import { heroLinkPeer } from './heroLinkState.ts';


/**
 * `EmbattleConst.embattleType.base` —— **客户端阵容类型 1 = 主阵容"上阵"**。
 *
 * 客户端定义（`EmbattleConst`）：
 * ```js
 * base=1, type2=2, type3=3, type4=4, type5=5, arena=6, trial=7,
 * expedition=8, runningMan=9, guildDungeon=10, … warlords=13 …
 * ```
 * 目前服务端只维护主阵容（`formation.pos`），所以只填 `1`。
 */
const EMBATTLE_TYPE_BASE = 1;


/**
 * 算一个武将当前的 `field_list`（客户端用来判断"在哪些阵容里上阵"）。
 *
 * 见 `pushList` 里 `field_list` 的详细注释 —— **空数组会导致
 * 「个人空间 → 武将展示」6 个格子全显示"暂无武将"**。
 */
function fieldListOf(player: Player, heroId: number): { type: number }[] {
const pos = player.get<{ pos?: Record<string, number> }>('formation', () => ({ pos: {} }))?.pos ?? {};
const inMain = Object.values(pos).some((v) => toNum(v) === heroId);
return inMain ? [{ type: EMBATTLE_TYPE_BASE }] : [];
}


/** 单条武将 -> 协议对象（20000.list[] / 20001 共用结构）。data 为空时只出基础字段（属性/战力为 0） */
/**
 * 武将 → `R20000` 的一条记录。
 *
 * ⚠️ `player` 是**可选**的（`emptyHero` 那条路径没有玩家），
 *    但**有玩家时必须传** —— `field_list` 要靠它查 `formation.pos`。
 */
export function projectHero(hero: HeroEntity, data: GameData | null, player?: Player, projection?: ReturnType<typeof createHeroRosterProjection>): Record<string, unknown> {
  const dragon = player && data ? projection?.dragon.membership(hero.id) ?? dgnMembership(data, player, hero.id) : {slot:0,kind:0};
  const originalHero = hero;
  const effectiveHero = player && data ? projection?.dragon.effective(hero) ?? dgnEffectiveHero(data, player, hero) : hero;
  const dragonWeaponLevel = 'dragon_weapon_lev' in effectiveHero ? Number(effectiveHero.dragon_weapon_lev)||0 : 0;
  hero = effectiveHero;
  // 将军府右侧预览由 30302/30303.base_id 单独提供，列表与战斗始终使用已保存身份。
  const shownBaseId = Number(hero.base_id);
  const base = (data?.record<Record<string, unknown>>('hero_data', 'heroBase', shownBaseId) ?? {}) as Record<string, unknown>;
  /**
   * ★★ **国家队加成（halo）只加给「上阵」武将** —— 2026-10。
   *
   * 配置原文（`hero_data#halo[2].desc`）：「上阵同国家的 3 名武将，**全体上阵武将**
   * 可获得强大的属性加成：」⇒ 只有出现在 `formation.pos` 里的武将吃这个百分比。
   * 未上阵的武将（武将列表里那些）战力不受 halo 影响 ✓
   * —— 这样 `20000.list[].fc` 里的每个武将都还是"它自己的战力"。
   */
  const onField = player ? isOnFormation(player, hero.id) : false;
  /** ★ 用 `haloFor`（含军团技能 per），与其它界面口径一致 */
  const halo = player && data && onField ? projection ? projection.halo() : haloFor(player, hero, data) : null;
  const teamAura = player && data && onField
    ? teamTalentAuraOf(data, getHeroes(player).heroes.filter(h => isOnFormation(player, h.id)).map(h => projection?.dragon.effective(h) ?? dgnEffectiveHero(data, player, h))) : undefined;
  /**
   * ★★ **与 `computeFightCapacity` 同口径**（2026-10-04 修）：
   *   原来这里既没传 `extraFlat`（神器/军团活跃/兵法图鉴）、也没算固定战力，
   *   导致 `R20000.list[].fc`（布阵界面总战力就用它）比主城战力偏低。
   */
  const extraFlat =
    player && data
      ? mergeFlat(
          projection?.artifact() ?? artifactAttrOf(data, player),
          projection?.guild() ?? guildActiveLevelAttr(player, data),
          tacticsAttrOf(player, data, hero.id),
          /** ★ 战马图鉴（全队）：已领取的 `hero_horse_handbook.attr` */
          player ? (projection?.horse() ?? horseHandbookOf(data, player)).flat : {},
          (projection?.rune() ?? runeHandbookOf(data, player)).flat,
          projection?.soulBook() ?? soulBookFlat(data, player),
          titleAttrFlat(player, data),
          vipAttrFlat(player, data)
        )
      : undefined;
  const extraFcBonus =
    player && data
      ? tacticsFcBonusOf(player, data, hero.id) +
        tacticsBookFcOf(player, data, hero.id) +
        /** ★ 战马图鉴固定战力 `power` */
        (projection?.horse() ?? horseHandbookOf(data, player)).fcBonus + (projection?.rune() ?? runeHandbookOf(data, player)).fcBonus
      : 0;
  const attrList = data ? heroAttributeList(hero, base, data, halo, extraFlat, teamAura) : [];
  const runeId = Number(hero.rune_id ?? 0);
  return {
    id: hero.id,
    base_id: shownBaseId,
    realm: Number(base.realm ?? 0),
    career: Number(base.career ?? 0),
    name: String(base.name ?? ''),
    lev: hero.lev,
    stage: hero.stage,
    star: hero.star,
    fc: data ? heroFightCapacityFromAttributes(data, { ...hero, halo, extraFlat, extraFcBonus, teamAura }, base, attrList) : 0,
    /**
     * ★★★ **`field_list` = "这个武将当前在哪些阵容里"**（2026-10 补）。
     *
     * ## 为什么必须有
     *
     * 服务端原来一直发 `field_list: []`（空数组，从没填过）——
     * 客户端 `HeroCtrl.checkHeroSysDiff` **完全依赖它**判断"是否上阵"：
     * ```js
     * for (var t in this.heroScmdDt) {                    // heroScmdDt = R20000 的武将
     *   var e = this.heroScmdDt[t];
     *   var i = -1 != e.field_list.indexOf(EmbattleConst.embattleType.base);  // ★ base = 1
     *   if (i) this.szHeroList.push(e);                   // 上阵的进 szHeroList
     * }
     * ```
     * 而 **`szHeroList` 就是「个人空间 → 武将展示」6 个格子的数据源**
     * （`RoleInformUi.updateInfo`：`HeroCtrl.gInst().mainSzHeroList`）——
     * 空数组 ⇒ **6 个格子全部显示"暂无武将"**（用户实测，泛游那边显示的是上阵武将）。
     *
     * ## 现在怎么填
     * `formation.pos` 是 `{位置: 武将实例id}`，凡是出现在里面的武将，
     * 就带上 `{ type: 1 }`（`EmbattleConst.embattleType.base`）。
     * ⚠️ **保持数组完整**：`hero.field_list` 里可能还有别的阵容类型（2~16），
     *    这里只**增删 base**，不覆盖其他项。
     */
    field_list: player ? fieldListOf(player, hero.id) : hero.field_list,
    lock_status: hero.lock_status,
    replace_status: player && isHeroReplacing(player, hero.id) ? 1 : hero.replace_status,
    arena_status: hero.arena_status,
    attr_list: attrList,
    eqm_list: originalHero.eqm_list,
    // Native equipment slots clone this inline record. Linked weapons are display-only negative-ID loans.
    weapon_list: player&&data&&base.realm===5&&heroLinkPeer(data,player,hero.id)?hero.weapon_list:originalHero.weapon_list,
    jinnang_list: hero.jinnang_list,
    seal_list: hero.seal_list,
    skin_id: hero.skin_id,
    wake_lev: hero.wake_lev,
    jade_list: projectJadeEntries(hero.jade_list),
    horse_list: hero.horse_list,
    dragon_vein_status: dragon.slot > 0 ? 1 : 0,
    dragon_weapon_lev: dragonWeaponLevel,
    dragon_eqm_list: hero.dragon_eqm_list,
    dragon_slot: dragon.kind,
    soul_id: player && data ? animalSoulId(data, player, hero.id) : 0,
    tactics_list: player ? tacticsListOf(player, hero) : hero.tactics_list,
    dragon_seal_list: hero.dragon_seal_list,
    link_id: player&&data?heroLinkPeer(data,player,hero.id):0,
    /** ★★ 英魂（`20090/20091`）：原来恒发 0 ⇒ 客户端永远显示"未激活"、英魂面板点不动 */
    brave_soul_status: Number(hero.brave_soul_status ?? 0),
    brave_soul_lev: Number(originalHero.brave_soul_lev ?? 0),
    rune_id: Number.isSafeInteger(runeId) && runeId >= 0 && runeId <= 0x7fffffff ? runeId : 0,
    soul_list: hero.soul_list ?? [],
  };
}


export function emptyHero(id: number): Record<string, unknown> {
  return projectHero(createHero(0, id), null);
}

/** Legacy invalid exattr types cannot be encoded as int16. Copy only changed entries; never repair the save during projection. */
function projectJadeEntries(entries: HeroEntity['jade_list']): HeroEntity['jade_list'] {
  if (!Array.isArray(entries)) return entries;
  const valid = (entry: { type: number } | null): boolean => !!entry && Number.isSafeInteger(entry.type) && entry.type > 0 && entry.type <= 0x7fff;
  if (!entries.some(entry => Array.isArray(entry?.exattr) && entry.exattr.some(attr => !valid(attr)))) return entries;
  return entries.map(entry => {
    if (!Array.isArray(entry?.exattr) || entry.exattr.every(valid)) return entry;
    return { ...entry, exattr: entry.exattr.filter(valid) };
  });
}


/**
 * 武将属性 —— 客户端 `HeroCtrl.gHAttrSum` 的等价实现（见 `services/fighting.ts`）:
 * `base + lev + careerstage + careerstar + 装备`，最后按 `halo` / `careerstar.hp|dmg`
 * 做万分比放大。
 *
 * ★ `halo` 由调用方算好传进来（只有**上阵**的武将才有）。
 */
export function heroAttributeList(
  hero: HeroEntity,
  base: Record<string, unknown>,
  data: GameData,
  halo: HaloBonus | null = null,
  /** ★ 神器等**全队绝对值**加成（见 `artifactAttrOf`） */
  extraFlat?: Record<string, number>,
  teamAura?: ReturnType<typeof teamTalentAuraOf>
): { key: number; value: number }[] {
  return attrMapToList(heroAttrs(data, { ...hero, halo, extraFlat, teamAura }, base));
}


/** 只有上阵武将吃 halo（国家队）加成，见 `heroToProto` 里的说明 */
export function haloFor(player: Player, hero: HeroEntity, data: GameData): HaloBonus | null {
  if (!isOnFormation(player, hero.id)) return null;
  const base = currentHalo(player, data);
  /** ★ 军团技能百分比（每位 40 级 = 20%，见 guildSkillPer）也一起放大 */
  const gs = guildSkillPer(player, data);
  if (gs.hpPer === 0 && gs.dmgPer === 0) return base;
  return {
    hpPer: (base?.hpPer ?? 0) + gs.hpPer,
    dmgPer: (base?.dmgPer ?? 0) + gs.dmgPer,
    dmgReducePer: base?.dmgReducePer ?? 0,
  };
}
