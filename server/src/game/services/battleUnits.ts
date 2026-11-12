/** battleUnits: domain helpers extracted from services/battle.ts. */
import { ANGER_INIT_BEFORE_BREAK, skillInfoOf, skillOf, toNum, attrOr } from './battleUnitConfig.ts';
import { atticEffects } from './heroAtticCombat.ts';
import { atticAttributes } from './heroAtticState.ts';
import { heroLinkConflict } from './heroLinkState.ts';
import { animalSoulAttack } from './animalSoulState.ts';
import { heroMethodEffects } from './heroMethodCombat.ts';
import { runeCombatOf } from './runeCombat.ts';
import { soulBookEffectsOf } from './soulBookCombat.ts';
import { soulBookFlat } from './soulBookState.ts';
import { createDgnProjection } from './dgnState.ts';
import type { GameContext } from '../types.ts';
import type { Player } from '../player.ts';
import { getFormationFor } from '../modules/formation.ts';
import { currentHalo, getHeroes } from './heroState.ts';
import type { HeroEntity } from './heroState.ts';
import { titleAttrFlat } from './titleAttributes.ts';
import { heroAttrs, mergeFlat, teamTalentAuraOf, runeHandbookOf } from './fighting.ts';
import { battleTalentsOf } from './battleTalents.ts';
import { artifactAttrOf } from './artifactState.ts';
import { guildSkillPer, guildActiveLevelAttr } from './guildState.ts';
import { tacticsAttrOf, tacticsListOf } from '../modules/tactics.ts';
import { horseHandbookOf } from '../modules/horse.ts';
import { vipAttrFlat } from './vipAttributes.ts';
import type { NewbieProtectionConfig } from '../../core/config.ts';
import { silkEffectsOf } from './jinnangSkills.ts';
import type { BattleUnit } from './battle.ts';


/**
 * ★★★ 敌我双方共用一套属性口径（2026-10-04 修「100 级打死 600 级怪 / 战力显示很低」）。
 *
 * ## 改之前的病根：**同一件事有两套实现**
 *
 * | 位置 | 口径 | 曹休 lev=100 star=6 得到的 hp/atk/def |
 * |---|---|---|
 * | 战力侧 `fighting.ts:heroAttrs()`（= 客户端 `gHAttrSum`） | `heroBase + lev表 + careerstage + careerstar + 装备` + 星级万分比放大 | 91208 / 13682 / 3518 |
 * | 战斗侧 `battle.ts:ourUnits()`（**自己编的**） | `base × (1+(lev-1)×0.08) × (1+(star-1)×0.15)` | 24976 / 2665 / 555 |
 *
 * ⇒ 界面上按 13682 攻击算出来的 fc，打起来只有 2665 攻击 ——
 *   **战力数字和战斗强度彻底脱节**（用户原话：「武将输出也有问题…战力显示也非常低」）。
 *
 * 现在两边都走 `heroAttrs()`（客户端公式），`fc` 才真正等于战斗强度。
 *
 * ## 敌方侧的病根（「100 级打死 600 级怪」）
 *
 * `enemyUnitsFromBriefs()` 里配置的等级 `lev` **只被钳制、完全没参与属性计算**：
 * ```ts
 * const lev = Math.max(1, Math.min(600, ...));          // 读进来了
 * const rawHp  = base_hp * (1 + lev * 0.03);            // 600 级只有 19 倍
 * const rawAtk = base_atk * 1.2;                        // ★ 与 lev 完全无关！
 * const def    = base_def * (1 + lev * 0.01);
 * ```
 * 再加上「按我方总血量收敛」的 `hpCap/atkCap`（`min`），
 * 100 级和 600 级的怪被压成**几乎同一只**，越级屠杀就成立了。
 * 现在改成 `heroAttrs(foe 在它自己的 lev)`（`hero_data#lev` 表 600 级攻击 = 425277，
 * 100 级只有 4074，天然差 100 倍），收敛上限只做「可玩性下限」，
 * 且对 `hp/atk/def` 三个量都是**单调不降**的 ⇒ 600 级怪永远不弱于 100 级怪。
 */
export const ENEMY_LEV_MAX = 600;
/**
 * 我方单位：取阵型里的武将，**可选追加一个助战武将**。
 *
 * ★★ `assist`（2026-10-05 新增）：守卫荆州 / 单骑救主 / 远征的「助战」
 * （`S11031/S11033` 里的 `assist_role_id/assist_pos`）。本服没有好友/跨服，
 * 具体借哪个武将来自 `help` 模块存档里选中的那个（`modules/help.ts`）。
 * 追加规则：不在阵型里、站位优先用 `assist.pos`、被占了找空位、满 6 个则不追加。
 */
export function ourUnits(
  ctx: GameContext,
  player: Player,
  assist?: { heroId?: number; pos?: number },
  formationSign = 1,
  positions?: Record<string, number>,
  extraHeroes: HeroEntity[] = [],
  aliases: Readonly<Record<number,{sourceId:number;combatId:number}>> = {}
): BattleUnit[] {
  const data = ctx.world.deps.data;
  const ownHeroes = getHeroes(player).heroes;
  const roster = [...ownHeroes, ...extraHeroes];
  // Reuse only this synchronous build's validated roster and dragon view.
  const dragon = createDgnProjection(data, player);
  const pos = positions ?? getFormationFor(player, formationSign);
  const onField = new Set(Object.values(pos).map(id=>aliases[id]?.sourceId??Number(id)));
  // Legacy or bypassed teams cannot fight a reciprocal pair together, including local assists.
  if(heroLinkConflict(data,player,[...onField,...(assist?.heroId?[assist.heroId]:[])]))return [];
  // Each mirror occupies a real team slot for aura counts, while retaining its source's cultivation identity.
  const selected=Object.keys(aliases).length?Object.values(pos).map(id=>roster.find(h=>h.id===(aliases[id]?.sourceId??Number(id)))).filter((h):h is HeroEntity=>!!h):roster.filter(h=>onField.has(h.id));
  const teamAura = teamTalentAuraOf(data, selected.map(h => dragon.effective(h)));
  const out: BattleUnit[] = [];
  /**
   * ★★★ 国家队加成（halo = 阵法）—— **全体上阵武将吃同一条**。
   *
   * 配置 `hero_data#halo` 的 `desc` 原文：「上阵同国家的 3 名武将，**全体上阵武将**可获得
   * 强大的属性加成：」；`buff_desc` 给的是百分比（如「生命+12%   攻击+8%」）。
   * 客户端只用它画阵法图标/名字（`EmbattleCtrl.getMatrixHaloType` → `gMatDt`），
   * **百分比本身是服务端施加的** ⇒ 这里和 `hero.ts:attrList()` 用同一个 `currentHalo()`，
   * 保证「武将面板 / 战力 / 战斗」三处一致。
   */
  // Halo historically gives explicit foreign rows priority over local collisions.
  const haloAliases=Object.entries(aliases).flatMap(([id,a])=>{const source=ownHeroes.find(h=>h.id===a.sourceId);return source?[{...source,id:Number(id)}]:[];});
  const formationHalo = currentHalo(player, data, pos, [...haloAliases,...extraHeroes, ...ownHeroes]);
  const guildPer = guildSkillPer(player, data);
  const halo = {
    hpPer: (formationHalo?.hpPer ?? 0) + guildPer.hpPer,
    dmgPer: (formationHalo?.dmgPer ?? 0) + guildPer.dmgPer,
    dmgReducePer: formationHalo?.dmgReducePer ?? 0,
  };
  const teamFlat = mergeFlat(artifactAttrOf(data, player), guildActiveLevelAttr(player, data), horseHandbookOf(data, player).flat, runeHandbookOf(data, player).flat, soulBookFlat(data, player), titleAttrFlat(player, data), vipAttrFlat(player, data));
  /** halo 的「伤害减免+5%/10%」不进战力，只在战斗结算里生效 */
  const haloDmgCut = Math.min(0.9, Math.max(0, (halo?.dmgReducePer ?? 0) / 1e4));
  /** 已占用的站位（保证同侧不重复，见下面 pos 的注释） */
  const usedSlots = new Set<number>();
  /**
   * ★★ **造一个我方单位**（上阵武将 / **助战武将** 共用）—— 2026-10-05 抽成函数：
   *   助战要往我方队伍里**追加**一个单位，原来这段内联在阵型循环里，
   *   复制一份必然出现"两套口径"（这个项目已经踩过好几次）。
   */
  const buildUnit = (hero: HeroEntity, slot: number): BattleUnit => {
    const ownedHero = ownHeroes.find(h => h.id === hero.id);
    const dragonStatus = dragon.membership(hero.id).slot > 0 ? 1 : 0;
    hero = dragon.effective(hero);
    const base = (data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id) ?? {}) as Record<string, unknown>;
    const lev = Math.max(1, toNum(hero.lev));
    const star = Math.max(1, toNum(hero.star));
    /**
     * ★★★ **战斗属性 = 客户端公式（`gHAttrSum`），与战力（fc）同一套**（2026-10-04 修）。
     *
     * 改之前这里是自己编的经验公式
     * `base × (1+(lev-1)×0.08) × (1+(star-1)×0.15)`，它**完全不含**：
     *   - `hero_data#lev[10000*career+lev]`（等级累计表，100 级攻击 4074，是主项）
     *   - `careerstage` / `careerstar`（升阶/升星给的属性，用户点名要算的）
     *   - 装备 `eqm_list`（穿上装备战斗中没变化）
     *   - `careerstar` 自带的 `hp/dmg` 万分比放大（6 星 +30%）
     *   - 国家队 halo
     * ⇒ 战斗侧与战力侧是**两套数**（用户实测：战力很低却越级碾压）。
     *
     * 现在直接调 `heroAttrs()` —— 与 `hero.ts:attrList()` / `role.ts:computeFightCapacity()`
     * 同一个函数，`fc` 从此等于真实战斗强度。
     */
    const attrs = heroAttrs(data, {
      ...hero, halo, teamAura, attic_attrs:atticAttributes(data,player,Number(base.career??0),true), animal_soul_attack_per: animalSoulAttack(data, player),
      extraFlat: mergeFlat(teamFlat, tacticsAttrOf(player, data, hero.id, ownedHero)),
    }, base);
    /** 三围取值（配置缺行时的兜底与旧实现一致，保证极端存档不会 0 血 0 攻） */
    const hpMax = attrOr(attrs, 11, 1600);
    const atk = attrOr(attrs, 13, 240);
    const defTotal = attrOr(attrs, 29, 80);
    const normalSkill = skillOf(base, 'normal_skill');
    const angerSkill = skillOf(base, 'anger_skill');
    /** Use the same initial-anger talent as the hero attributes panel. */
    const initialAnger = ANGER_INIT_BEFORE_BREAK + Math.max(0, Math.trunc(attrs.get(83) ?? 0));
    return {
      id: hero.id,
      dragon_vein_status: dragonStatus,
      base_id: hero.base_id,
      name: String(base.name ?? `武将${hero.base_id}`),
      lev,
      star,
      /**
       * ★★ `pos` 必须 ∈ 1..6 且**同侧不重复**，否则会卡死客户端！
       *   客户端站位由 `pos - 1` 直接当下标（偏移 4777400）：
       *   - `pos-1 > 5` → `m_selfPosGroup[pos-1]` 为 undefined → 读 `o.x` 抛异常
       *   - 同侧 `pos` 重复 → `m_atkActorGroup[pos]` 后写覆盖 → 另一个武将从 `getHeroById`
       *     查不到 → 那一帧 `i = none` → **之后没人再调 `executeRemainFrames`，整场卡死**
       *   （存档里的站位是玩家/客户端写的，可能越界或重复，所以这里强制规整）
       */
      pos: slot,
      /** 速度属性缺失时按客户端默认值 100，保证排序始终确定。 */
      speed: attrOr(attrs, 33, 100),
      anger: initialAnger,
      hp: hpMax,
      hp_max: hpMax,
      /**
       * ★ `hp_def` 在客户端里是**御甲（护盾）**，不是防御力
       *   （fightPlayerAppear 里 `updateFightAttri("yujia", l.hp_def)`，
       *     skillCutHp 会先扣御甲再扣血）。
       *   御甲是「神兵 100 级」之后才有的系统，新手期一律 0 —— 否则等于白送一层盾，
       *   而且服务端算伤害时再扣一次，玩家实际承受的等效血量翻倍。
       *   真正的防御属性是 attr.29（见下面 calcDamage 的处理）。
       */
      hp_def: 0,
      atk,
      def: defTotal,
      /** ★★ MIGRATE-1.2 双防分离：法术防御 = attr 30（等级表与 heroBase 都有），缺省兜底 = 物理防御 */
      spellDef: attrOr(attrs, 30, defTotal),
      /** ★ 暴击/抗暴：attr 77/78（万分比）。基础表没有这两项，-extra 来源（英魂 soul_str 等）有就生效 */
      critRateBonus: Math.round(attrs.get(77) ?? 0),
      antiCritBonus: Math.max(0, Math.round(attrs.get(78) ?? 0)),
      dealt: 0,
      healed: 0,
      angerAdded: 0,
      angerSpent: 0,
      stunCount: 0,
      palsyCount: 0,
      silenceCount: 0,
      buffs: new Map(),
      skipTurns: 0,
      controlled: false,
      shield: 0,
      openingShieldPct: hero.weapon_list.some(w =>
        w.base_id === Number(data.record<any>('hero_weapon_data', 'base_info', hero.base_id)?.weapon_id) &&
        Number(w.lev) >= 100) ? 20 : 0,
      invincible: false,
      /** ★ 国家队 halo 的「伤害减免+5%/10%」（只影响战斗，不进战力） */
      dmgCut: haloDmgCut,
      sworn: 0,
      realm: toNum(base.realm),
      skin_id: 0,
      wake_lev: Math.max(0, Number(hero.wake_lev ?? 0)),
      soul_id: Number((hero as any).animal_soul_id) || 0,
      normal_skill: normalSkill,
      anger_skill: angerSkill,
      talents: battleTalentsOf(data, { ...hero, tactics_list: tacticsListOf(player, hero) }),
      soulBook: soulBookEffectsOf(data, player),
      runeCombat: runeCombatOf(data, hero),
      heroMethod: heroMethodEffects(data, player),
      heroAttic: atticEffects(data,player,Number(base.career??0)),
      silk: silkEffectsOf(data, hero.jinnang_list, hero.base_id, hero.lev),
      combatAttrs: attrs,
      normal_info: skillInfoOf(ctx, normalSkill),
      anger_info: skillInfoOf(ctx, angerSkill),
    };
  };

  for (const [posStr, heroId] of Object.entries(pos)) {
    const alias=aliases[heroId];
    const hero = roster.find(h => h.id === (alias?.sourceId??toNum(heroId)));
    if (!hero) continue;
    /** 规整站位：优先用存档里的（1..6），被占了就找下一个空位 */
    let slot = toNum(posStr);
    if (!Number.isFinite(slot) || slot < 1 || slot > 6 || usedSlots.has(slot)) {
      slot = 1;
      while (usedSlots.has(slot) && slot <= 6) slot++;
      if (slot > 6) continue; // 6 个位置都满了，忽略多出来的
    }
    usedSlots.add(slot);
    const unit=buildUnit(hero, slot);
    if(alias)unit.id=alias.combatId;
    out.push(unit);
  }
  /**
   * ★★ **助战武将追加进我方队伍**（2026-10-05）——
   * `S11031 {assist_role_id, assist_pos, buff_id}` / `S11033 {assist_role_id, assist_pos}`。
   * 本服的 `assist_role_id` 只会是玩家自己的 rid，具体武将见 `modules/help.ts` 的存档。
   */
  if (assist && Number(assist.heroId) > 0 && !out.some((u) => Number(u.id) === Number(assist.heroId))) {
    const helper = ownHeroes.find(h => h.id === Number(assist.heroId));
    if (helper) {
      let slot = toNum(assist.pos);
      if (!Number.isFinite(slot) || slot < 1 || slot > 6 || usedSlots.has(slot)) {
        slot = 1;
        while (usedSlots.has(slot) && slot <= 6) slot++;
      }
      if (slot <= 6) {
        usedSlots.add(slot);
        out.push(buildUnit(helper, slot));
      }
    }
  }
  // 阵型为空时兜底放一个武将，避免战报没有我方单位
  if (out.length === 0 && positions === undefined) {
    const first = ownHeroes[0];
    if (first) out.push(buildUnit(first, 1));
  }
  return out.sort((a, b) => a.pos - b.pos);
}

/* ------------------------------------------------------------------ */
/* ★★★ 新手保护（MIGRATE-1.3）：Python 真实数值 + TypeScript 收敛保护         */
/* ------------------------------------------------------------------ */

/**
 * 我方队伍摘要 —— 新手保护判断与收敛上限的**全部基准**。
 *
 * `makeBattleRecord` 从玩家上阵阵容算出；离线测试可以手工构造。
 * 任何一项为 0 表示「不可评估」，对应条件**不触发**、对应上限**不生效**
 * （这保证老调用方（扫荡等只传 ourCount 的）行为完全不变）。
 */
export interface NewbieProfile {
  /** 我方上阵人数 */
  count: number;
  /** 我方总血量（hp_max 之和） */
  hpTotal: number;
  /** 我方平均攻击 */
  atkAvg: number;
  /** 我方队伍平均等级（0 = 不可评估，等级条件不触发） */
  level: number;
  /** 我方总战力（0 = 不可评估，战力条件不触发） */
  power: number;
  /** 无我方信息时的兜底敌人数量（老 `enemyUnits` 的 `count` 参数，默认 5） */
  defaultCount?: number;
}

/**
 * 新手保护默认值 —— 与 `ServerConfig.newbieProtection` 的缺省一致。
 * 运行时**以 `ctx.world.deps.config.newbieProtection` 为准**（config.json / GM 指令可改），
 * 这里只作为缺省兑底（离线测试没传 config 时也能跑）。
 */
export const DEFAULT_NEWBIE_PROTECTION: NewbieProtectionConfig = {
  enabled: true,
  maxStageId: 100,
  maxPlayerLevel: 10,
  maxPlayerPower: 50000,
  hpRatio: 0.35,
  atkRatio: 0.08,
  defRatio: 0.6,
};

/** 读生效中的新手保护配置（config.json 的 `newbieProtection` 覆盖缺省值） */
export function newbieProtectionOf(ctx: GameContext): NewbieProtectionConfig {
  const over = (
    ctx.world?.deps as { config?: { newbieProtection?: Partial<NewbieProtectionConfig> } } | undefined
  )?.config?.newbieProtection;
  return { ...DEFAULT_NEWBIE_PROTECTION, ...over };
}

/**
 * 判断本场是否启用新手保护（满足**任一**条件即启用，全部可在 config.json 配置）：
 *
 *   ① 关卡号在 `maxStageId` 内（前 N 关；`stageId < 1` 表示本场无关卡号——副本等，跳过此条件）
 *   ② 我方队伍平均等级 < `maxPlayerLevel`
 *   ③ 我方总战力 < `maxPlayerPower`
 *
 * 总开关 `enabled = false` 时恒 false ⇒ **完全使用配置表真实数值**（Python 的正确做法）。
 */
export function shouldApplyNewbieProtection(
  ctx: GameContext,
  stageId: number,
  profile: NewbieProfile
): boolean {
  const cfg = newbieProtectionOf(ctx);
  if (!cfg.enabled) return false;
  if (stageId >= 1 && stageId <= cfg.maxStageId) return true;
  if (profile.level > 0 && profile.level < cfg.maxPlayerLevel) return true;
  if (profile.power > 0 && profile.power < cfg.maxPlayerPower) return true;
  return false;
}

/**
 * 应用新手保护收敛（TypeScript 的保护机制，系数来自配置）。
 *
 * ```
 * 每敌血量 ≤ 我方总血量 × hpRatio × 人数/(人数+1)
 * 每敌攻击 ≤ 我方总血量 × atkRatio × 人数/(人数+1)
 * 每敌防御 ≤ 我方平均攻击 × defRatio
 * ```
 *
 * ★ 全部是 `min(真实值, 上限)`：
 *   - 真实值对怪等级单调不降、上限在同一场里是常数 ⇒ 收敛后**依然单调不降**，
 *     「600 级怪比 100 级怪弱」在数学上不可能（见 `enemyUnitsFromBriefs` 长注释）。
 *   - 上限是我方强度的函数 ⇒ 玩家变强后上限自动抬高、超过真实值时就是 no-op，
 *     等价于「只用配置表真实数值」。
 *   - `hpTotal/atkAvg` 为 0（老调用方没传）时对应上限不生效，行为与改动前一致。
 */
export function applyNewbieProtection(
  stats: { hp: number; atk: number; def: number },
  profile: NewbieProfile,
  cfg: NewbieProtectionConfig = DEFAULT_NEWBIE_PROTECTION
): { hp: number; atk: number; def: number } {
  const n = Math.max(1, profile.count);
  const scale = n / (n + 1);
  const hpCap = profile.hpTotal > 0 ? Math.max(1, Math.round(profile.hpTotal * cfg.hpRatio * scale)) : 0;
  const atkCap = profile.hpTotal > 0 ? Math.max(1, Math.round(profile.hpTotal * cfg.atkRatio * scale)) : 0;
  const defCap = profile.atkAvg > 0 ? Math.max(1, Math.round(profile.atkAvg * cfg.defRatio)) : 0;
  return {
    hp: hpCap > 0 ? Math.min(stats.hp, hpCap) : stats.hp,
    atk: atkCap > 0 ? Math.min(stats.atk, atkCap) : stats.atk,
    def: defCap > 0 ? Math.min(stats.def, defCap) : stats.def,
  };
}

/**
 * ★★★ 敌方单位：**用关卡表里的真实配置**（融合版入口，MIGRATE-1.3）。
 *
 *   main_guard_data.stageData[stageId]:
 *     mon_warehouse  "205010;205030;205050;..."  敌方武将 base_id（存在 hero_data.heroBase 里，有模型）
 *     monster_count  "2:20;4:20;5:40;6:20"       位置:数量
 *     mon_dmg        2600                        怪物攻击力
 *     city_mon       "2#405040;4#304020;..."     攻城怪物
 *
 * ★ 之前我自己编了 base_id（100200 之类），配置表里不存在 -> 客户端找不到模型 -> 敌方隐形。
 *
 * ## 融合策略（Python 真实数值 + TypeScript 新手保护）
 *
 *   ① **默认配置表真实数值**（Python 的正确做法）：
 *      - 超出新手曲线窗口（`NEWBIE_CURVE_MAX` 关）后，血/攻/防取
 *        「配置曲线」与「heroAttrs(怪自己的等级)」的**较大值** —— 配置说它多强它就多强。
 *   ② **新手期可选保护**（TypeScript 的收敛机制）：
 *      - `shouldApplyNewbieProtection()` 为 true 时（前 maxStageId 关 / 队伍均级低 /
 *        总战力低，全部可配），对最终数值套 `applyNewbieProtection()` 的 `min` 上限。
 *   ③ 收敛用 `min` 保证**单调不降**，修复了 Python 审计报告 CRITICAL-2 的「低伤害秒杀」
 *      （旧收敛把敌方血量压到我方总量的 ~5%/人：1 个 20 级武将面对 6160 血的怪只遇到 601 血）。
 */
export function generateEnemyUnits(
  ctx: GameContext,
  stageId: number,
  profile: NewbieProfile
): BattleUnit[] {
  const data = ctx.world.deps.data;
  /**
   * ★★★ MIGRATE-1.3：新手保护开关与判断（config.json `newbieProtection` 可配）。
   * `newbie` 为 true 时，下面算出的**配置表真实数值**会被 `applyNewbieProtection()`
   * 的 `min` 上限封顶；false（或老调用方没传我方信息）⇒ 完全真实数值。
   */
  const npCfg = newbieProtectionOf(ctx);
  const newbie = shouldApplyNewbieProtection(ctx, stageId, profile);
  const count = Math.max(1, Math.round(profile.defaultCount ?? 5));
  const ourCount = Math.max(0, Math.round(profile.count));
  const ourHpTotal = Math.max(0, Math.round(profile.hpTotal));
  const stage = (data.record<Record<string, unknown>>('main_guard_data', 'stageData', stageId) ?? {}) as Record<string, unknown>;

  /** 解析 "a;b;c" 形式的 base_id 列表 */
  const parseIds = (raw: unknown): number[] =>
    String(raw ?? '')
      .split(';')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n) && n > 0);

  /**
   * ★★★ **怪物用关卡配置里"设计好的那一队"**（`city_mon`），不是 `mon_warehouse` 那个大池子。
   *
   * 用户反馈：「主线六百关对面的怪是你自己编的，你从文件里找到 1-600 关怪物的数据吗」——
   * 找得到，就是这里。客户端自己也是这么读的（`main.min_e2686cb9.js`）：
   * ```js
   * getStageBossMonster(t) {                       // ★ 每格 BOSS 怪 = 位置 → hero base_id
   *   var i = e.city_mon, s = i.split(';');        //   "1#404020;2#105060;3#404020;4#301010;…"
   *   for (…) { var a = s[n].split('#'); r[a[0]] = a[1] }
   * }
   * getStageMonsterGroup(t) { return e.mon_warehouse.split(';') }      // 备用怪池（挂机刷怪用）
   * getStageMonsCountGroup(t){ return e.monster_count.split(';') }     // "2:20;4:20;…" 每格数量
   * getMonsterAtkValue(t)   { return Math.floor(e.mon_dmg * (95..105)/100) }   // ★ 怪物攻击
   * ```
   * 所以：**`city_mon` 优先**（第 1~600 关每关 6 个位置都是配置表里写死的人），
   * `mon_warehouse` 只作为兜底（老配置缺 `city_mon` 时）。
   */
  const cityMon: { pos: number; baseId: number }[] = [];
  for (const seg of String(stage.city_mon ?? '').split(';')) {
    const [p, b] = seg.split('#');
    const pos = parseInt(p ?? '', 10);
    const baseId = parseInt(b ?? '', 10);
    if (Number.isFinite(pos) && Number.isFinite(baseId) && baseId > 0) cityMon.push({ pos, baseId });
  }
  cityMon.sort((a, b) => a.pos - b.pos);
  const monIds = cityMon.length > 0 ? cityMon.map((x) => x.baseId) : parseIds(stage.mon_warehouse);
  const ids = monIds;
  /** `city_mon` 的站位也要照搬（客户端按 `pos` 摆位，位置不同"谁站前排"就不一样） */
  const posOf = (i: number): number => cityMon[i]?.pos ?? i + 1;

  /** 怪物数量配置 "2:20;4:20" -> 取冒号后的数作为该位的血量倍率参考 */
  const countMap = new Map<number, number>();
  for (const seg of String(stage.monster_count ?? '').split(';')) {
    const [p, c] = seg.split(':').map((x) => parseInt(x, 10));
    if (Number.isFinite(p) && Number.isFinite(c)) countMap.set(p, c);
  }

  const monDmg = Math.max(100, toNum(stage.mon_dmg) || 1000);
  const out: BattleUnit[] = [];
  /**
   * ★★★ **新手期敌人血量按「我方队伍总血量」缩放**（2026-10 修）
   *
   * 用户反馈：「你的新手关设置的太难了 新玩家只有一个曹休打不过他们」
   *
   * ## 为什么必须按我方缩放，而不是按怪的 base 属性
   *
   * 敌人血量原来取的是**怪自己的 `heroBase.attr.11`**（如赵云 3000×1.03=3090），
   * 这跟**玩家强度完全无关**。新号只有 1 个 1 级曹休（血 1600、攻 240）：
   *
   * ```
   * 每回合伤害 = (240 − 20×0.5) × 0.45 ≈ 103
   * 打死 3090 血要 30 回合 > MAX_ROUND(20)  ⇒ 必败
   * ```
   * 实测：把血量砍到 45% 后**第 1 关能赢（18 回合）**，但第 2 关又超时
   * —— 因为敌人血量是绝对值，而玩家没变强。
   *
   * ## 规则
   *
   * 前 `NEWBIE_STAGE_MAX` 关：**每个敌人血量 ≤ 我方总血量的 35%**
   * （我方 1 人 1600 血 → 每敌 560；1v2 共 1120，
   *  20 回合内 103×20 = 2060 伤害 ⇒ 稳赢且不至于秒杀）。
   * 之后的关卡恢复原曲线。**没传 `ourHpTotal`（扫荡等）时走原逻辑。**
   */
  /**
   * ★ 新手**曲线窗口**：前 15 关的血量/攻击用配置曲线原值（mon_dmg 体系），
   *   窗口外取「曲线 / heroAttrs 等级表」较大值 —— 这是「配置表真实数值」本身，
   *   **不再承担保护职责**；保护收敛统一由下面的 `applyNewbieProtection()` 按
   *   config.json 的 `newbieProtection`（默认前 maxStageId=100 关 / 均级 <10 / 战力 <5万）执行。
   *   （原 `NEWBIE_STAGE_MAX` 硬编码「前 15 关收敛」的旧机制已并入保护开关。）
   */
  const NEWBIE_CURVE_MAX = 15;
  // Only the configured newcomer protection may reduce a stage team.
  // Otherwise preserve every city_mon entry, duplicate hero and position.
  const configuredCount = cityMon.length > 0 ? cityMon.length : count;
  const capped = newbie && ourCount > 0 ? Math.min(6, ourCount + 1) : configuredCount;
  const n = Math.max(1, Math.min(capped, ids.length || capped, 6));

  for (let i = 0; i < n; i++) {
    const baseId = ids[i % Math.max(1, ids.length)] ?? 0;
    const base = (data.record<Record<string, unknown>>('hero_data', 'heroBase', baseId) ?? {}) as Record<string, unknown>;
    /**
     * ★ 主线的「等级」是**按关卡号合成的展示等级**（`main_guard_data` 里没有逐怪等级字段），
     *   它**不参与属性计算** —— 主线难度由配置的 `mon_dmg` 与关卡号曲线给出：
     *   ```
     *   攻击 = mon_dmg × 0.6        防御 = mon_dmg × 0.2        血量 = 该怪 heroBase 血 × (1 + 关卡号×0.03)
     *   ```
     *   这三个式子对**关卡号**单调递增（`mon_dmg` 每关 +100），所以主线的强弱关系是对的；
     *   已实测曲线见 `docs/re/battle-balance.md`。
     *   ⚠️ 与 `enemyUnitsFromBriefs()`（副本/守卫荆州/单骑救主，等级来自 `unit_data.hero.lev`）
     *      是**两套不同的难度来源**：那边等级是真参与 `heroAttrs()` 计算的。
     *      主线这里 `lev ≤ 200`，玩家看不到 600 级怪，用户报的「100 级打死 600 级怪」不在主线上。
     */
    const lev = Math.max(1, Math.min(200, Math.round(stageId * 0.8) + 1));
    const star = Math.max(1, toNum(base.star) || 1);
    /**
     * 敌方属性:
     *   血量 取同 base_id 武将的生命值，随关卡小幅成长（不额外放大倍数，否则太肉）
     *   攻击 = mon_dmg * 0.6，防御 = mon_dmg * 0.2
     *   这样 1 级打第 1 关能赢；等级不达标时会被压制（mon_dmg 每关 +100）
     *
     * ★★ **新手期敌人血量必须收敛**（2026-10 修，用户实测新号打不过第 1 关）
     *
     * 用户反馈：「你的新手关设置的太难了 新玩家只有一个曹休打不过他们」
     *
     * 实测数值（读代码算出来的，非估算）：
     * ```
     * 曹休 lv1 : 血 1600,  攻 240,  防 80
     * 第1关怪  : 血 3090（= 赵云 heroBase.attr.11 = 3000 × 1.03）, 攻 60, 防 20
     * 每回合伤害 = (240 − 20×0.5) × 0.45 ≈ 103
     * → 打死 1 个要 30 回合，而 MAX_ROUND = 20 ⇒ **打不死，判定失败**
     * ```
     *
     * 所以前 `NEWBIE_STAGE_MAX` 关把敌方血量压到**我方血量量级**，
     * 让"1 个 1 级武将能靠 20 回合内打死对面"成立；之后关卡恢复原曲线。
     */
    const foeBaseHp = toNum((base.attr as Record<string, unknown> | undefined)?.['11']) || 1600;
    /**
     * ★★★ **2026-10-04（用户报「1 级能打赢 70 级怪」）—— 超出新手期后，敌人按自己的等级取属性。**
     *
     * 原来（上面那段注释）主线敌人是"另一个体系"：等级只用于显示，
     * 血量 `heroBase 血 × (1+关卡×0.03)`、攻击 `mon_dmg × 0.6`、防御 `mon_dmg × 0.2`。
     * 问题在于**血量几乎不随关卡涨**（第 86 关的 70 级周泰只有 2400×3.58 ≈ 8.6k 血），
     * 而玩家武将走 `heroAttrs`（等级表 + 星级 + 阶 + 装备 + 光环），于是**越级也能赢**。
     *
     * 现在改成与 `enemyUnitsFromBriefs()`（副本/守卫荆州那套）**同一口径**：
     * - 等级真的参与：`heroAttrs(base_id, lev = 关卡合成等级, star = 配置星级)`
     * - 血量取"等级表血量"与"原曲线"的**较大值**（高级关卡只会更肉，不会更脆）
     * - 攻击取"配置 `mon_dmg`"与"等级表攻击"的**较大值** ——
     *   `mon_dmg` 就是官方的怪物攻击（客户端 `getMonsterAtkValue()` 直接显示它），
     *   **不再乘 0.6**（那个系数是我们自己压难度加的，"越级也能赢"的帮凶之一）
     * - 防御同理取较大值
     *
     * ⚠️ **新手期（前 `NEWBIE_STAGE_MAX` 关）完全保持原样**（血量/攻击都按我方强度收敛），
     *    这样"1 个 1 级曹休能过第 1 关"这条体验不会被破坏（`newbieStageTest` 38/0 守着它）。
     */
    const lvAttrs = heroAttrs(data, { base_id: baseId, lev, star, stage: 0 }, base);
    const rawHp = Math.max(1, Math.round(foeBaseHp * (1 + stageId * 0.03)));
    const lvHp = attrOr(lvAttrs, 11, 0);
    // 曲线窗口内用配置曲线原值；窗口外取「曲线 / 等级表」较大值（Python 真实数值，越往后越强）
    let hp = stageId <= NEWBIE_CURVE_MAX ? rawHp : Math.max(rawHp, lvHp);
    /**
     * ★★ **新手期敌人攻击也必须收敛**（和血量同一个坑，2026-10 补修）
     *
     * `mon_dmg` 每关 +100 → 第 1 关攻 60、**第 5 关攻 300**。
     * 血量收敛后仍然败在第 5 关，原因就是：2 个敌人每回合 `300×2×0.45 = 270`，
     * 我方 1600 血 ⇒ **3 回合暴毙**。
     *
     * 所以前 `NEWBIE_STAGE_MAX` 关把敌方攻击也按我方血量封顶
     * （每个敌人攻击 ≤ 我方总血量的 **8%/回合** ⇒ 2 个敌人大约 6 回合打空我方血，
     *  而我方能在 5~10 回合内解决战斗）。
     */
    const lvAtk = attrOr(lvAttrs, 13, 0);
    let foeAtk = stageId <= NEWBIE_CURVE_MAX ? Math.round(monDmg * 0.6) : Math.max(monDmg, lvAtk);
    let foeDef =
      stageId <= NEWBIE_CURVE_MAX
        ? Math.round(monDmg * 0.2)
        : Math.max(Math.round(monDmg * 0.2), attrOr(lvAttrs, 29, 0));
    /** ★ MIGRATE-1.2 双防分离：敌人法防（attr 30），与物防同一条曲线（等级表里 29/30 同值） */
    const foeSpellDef =
      stageId <= NEWBIE_CURVE_MAX ? foeDef : Math.max(Math.round(monDmg * 0.2), attrOr(lvAttrs, 30, 0));
    /**
     * ★★★ 新手保护收敛（MIGRATE-1.3 融合点）：上面是**配置表真实数值**，
     * 本场被判为新手局（前 maxStageId 关 / 队伍均级 < maxPlayerLevel / 总战力 < maxPlayerPower，
     * 系数 config.json `newbieProtection` 可配，默认 血35%/攻8%/防≤均攻60%）时套 `min` 上限。
     * `min` 保证对怪物等级**单调不降**，且玩家变强后上限自动失效（回归真实数值）。
     */
    if (newbie) {
      const cappedStats = applyNewbieProtection({ hp, atk: foeAtk, def: foeDef }, profile, npCfg);
      hp = cappedStats.hp;
      foeAtk = cappedStats.atk;
      foeDef = cappedStats.def;
    }
    /** 单位构造统一走 `foeUnit`（与 `enemyUnitsFromBriefs` 共用同一份字段口径） */
    out.push(
      foeUnit(ctx, {
        id: 90000 + i,
        baseId,
        lev,
        star,
        /** ★ 站位照搬 `city_mon`（配置里 `1#…` 就是第 1 格） */
        pos: posOf(i),
        hp,
        atk: foeAtk,
        def: foeDef,
        /** ★ MIGRATE-1.2 双防分离：法防不走新手保护收敛（保护只压攻击/血量/物防） */
        spellDef: newbie ? Math.min(foeSpellDef, Math.max(foeDef, 1)) : foeSpellDef,
      })
    );
  }
  return out;
}

/**
 * 兼容旧签名的主线敌人生成入口（委托给融合版 `generateEnemyUnits`，MIGRATE-1.3）。
 *
 * 老调用方只传 `ourCount/ourHpTotal`、不传等级/战力 ⇒ 新手保护的「等级/战力」
 * 条件不可评估（不触发）；收敛上限只取决于 `ourHpTotal`（为 0 则完全不收敛），
 * 与改动前行为一致。
 */
export function enemyUnits(
  ctx: GameContext,
  stageId: number,
  count = 5,
  ourCount = 0,
  ourHpTotal = 0
): BattleUnit[] {
  return generateEnemyUnits(ctx, stageId, {
    count: ourCount,
    hpTotal: ourHpTotal,
    atkAvg: 0,
    level: 0,
    power: 0,
    defaultCount: count,
  });
}

/** 战报里的敌方武将（来自 `unit_data.hero`，见 `services/units.ts`） */
export interface FoeBrief {
  base_id: number;
  lev?: number;
  star?: number;
  /** Explicit awakening from unit_data; omitted enemies remain ordinary. */
  wake_lev?: number;
  pos?: number;
  /**
   * ★ 「**BOSS 侧**」加成（百分比，`50` = +50%）—— 2026-10 为「单骑救主」补（`actBs.ts`）。
   *
   * 配置 `year_beast_data#buff` 的 **组 4 伤害强化**（「BOSS造成的伤害增加50%」）与
   * **组 5 血量强化**（「BOSS的基础血量上升50%」）原文就是**直接改 BOSS 面板**的，
   * 所以只能挂在敌方 brief 上 —— `makeBattleRecord` 的 `ourBuff` 是**加强我方**的，
   * 表达不了"怪更强"。
   *
   * ★ 默认不传 = **完全不影响**任何老调用方（副本/过关斩将/挂机/爬塔…）。
   */
  atkPct?: number;
  hpPct?: number;
  /** 开场怒气；未指定时按普通未突破单位的 2 点处理。 */
  anger?: number;
}

/** 造一个敌方单位（`enemyUnits` 与 `enemyUnitsFromBriefs` 共用，避免两份 30 字段的重复） */
function foeUnit(
  ctx: GameContext,
  p: {
    id: number; baseId: number; lev: number; star: number; pos: number; hp: number; atk: number; def: number;
    /** 速度（优先使用等级属性计算结果，缺失时从 heroBase.attr.33 取） */
    speed?: number;
    /** ★ MIGRATE-1.2：显式传法防（不传 = 从 heroBase.attr.30 取，再兜底 = def） */
    spellDef?: number;
    /** 特殊敌方战斗可显式覆盖开场怒气，默认 2 点。 */
    anger?: number;
    wakeLev?: number;
    combatAttrs?: Map<number, number>;
  }
): BattleUnit {
  const base = (ctx.world.deps.data.record<Record<string, unknown>>('hero_data', 'heroBase', p.baseId) ?? {}) as Record<string, unknown>;
  const normalSkill = skillOf(base, 'normal_skill');
  const angerSkill = skillOf(base, 'anger_skill');
  /**
   * ★ MIGRATE-1.2 双防分离：敌人也带 attr 30（基础表/等级表都有）。
   *   调用方没传法防时用 attrOr 从自身配置取，取不到兜底 = 物防。
   */
  const spellDef =
    p.spellDef !== undefined ? p.spellDef : Math.max(0, Math.round(Number((base.attr as Record<string, unknown> | undefined)?.['30'] ?? 0))) || p.def;
  const wakeLev = Math.max(0, Math.trunc(toNum(p.wakeLev)));
  const combatAttrs = p.combatAttrs ?? heroAttrs(ctx.world.deps.data, { base_id: p.baseId, lev: p.lev, star: p.star, stage: 0, wake_lev: wakeLev }, base);
  return {
    id: p.id,
    base_id: p.baseId,
    name: String(base.name ?? `敌将${p.pos}`),
    lev: p.lev,
    star: p.star,
    pos: p.pos,
    speed: Math.max(0, Math.round(Number(p.speed ?? (base.attr as Record<string, unknown> | undefined)?.['33'] ?? 100))) || 100,
    anger: Number.isFinite(p.anger ?? ANGER_INIT_BEFORE_BREAK) ? Math.max(0, Math.round(p.anger ?? ANGER_INIT_BEFORE_BREAK)) : ANGER_INIT_BEFORE_BREAK,
    hp: p.hp,
    hp_max: p.hp,
    /** ★ 御甲（`hp_def`）是「神兵」系统的东西，怪物一律 0（理由见 `ourUnits` 的长注释） */
    hp_def: 0,
    atk: p.atk,
    def: p.def,
    /** ★ MIGRATE-1.2 双防分离：敌人法术防御（attr 30），从配置取，取不到 = 物防 */
    spellDef,
    critRateBonus: combatAttrs.get(77) ?? 0,
    antiCritBonus: combatAttrs.get(78) ?? 0,
    dealt: 0,
    healed: 0,
    angerAdded: 0,
    angerSpent: 0,
    stunCount: 0,
    palsyCount: 0,
    silenceCount: 0,
    buffs: new Map(),
    skipTurns: 0,
    controlled: false,
    shield: 0,
    invincible: false,
    /** 怪物没有国家队加成（halo 只作用于玩家的上阵阵容） */
    dmgCut: 0,
    sworn: 0,
    realm: toNum(base.realm),
    skin_id: 0,
    wake_lev: wakeLev,
    soul_id: 0,
    normal_skill: normalSkill,
    anger_skill: angerSkill,
    talents: battleTalentsOf(ctx.world.deps.data, { base_id: p.baseId, star: p.star, stage: 0, wake_lev: wakeLev }),
    combatAttrs,
    normal_info: skillInfoOf(ctx, normalSkill),
    anger_info: skillInfoOf(ctx, angerSkill),
  };
}

/**
 * 用**显式给定的敌方阵容**造敌队 —— 副本 / 守卫荆州(试练塔) / 单骑救主 / 过关斩将用
 * （`enemyUnits` 是主线关卡专用，读 `stageData`）。
 *
 * ## 数值口径（2026-10-04 修「100 级打死 600 级怪」）
 *
 * ```
 * ① 先用 heroAttrs(foe 在自己的 lev/star) 算出 rawHp / rawAtk / rawDef   ← 与战力同一套
 * ② 再套「按我方强度收敛」的上限（保证新号也打得动）：
 *      每人血量 ≤ 我方总血量 × 35% × 人数/(人数+1)
 *      每人攻击 ≤ 我方总血量 ×  8% × 人数/(人数+1)
 *      每人防御 ≤ 我方平均攻击 × 60%
 * ③ 人数 ≤ min(6, 我方人数 + 1)
 * ```
 * 步骤 ② 的 `min` 对怪物等级**单调不降**，所以「600 级怪比 100 级怪还弱」在数学上不可能再出现。
 * 理由见 `enemyUnitsFromBriefs` 函数体里的长注释。
 * 副本本身在服务端**是无条件结算奖励的**，所以战报还额外用 `forceWin` 兜底（见 `dungeon.ts`）。
 */
export function enemyUnitsFromBriefs(
  ctx: GameContext,
  briefs: FoeBrief[],
  ourCount = 0,
  ourHpTotal = 0,
  ourAtkAvg = 0,
  /**
   * ★ MIGRATE-1.3 新手保护的我方信息（可选）：队伍平均等级 / 总战力。
   * `makeBattleRecord` 会传真实值；老调用方不传 ⇒ 两个条件不可评估（不触发），
   * 行为与改动前一致。
   */
  newbieInfo: { level?: number; power?: number; enabled?: boolean } = {}
): BattleUnit[] {
  const data = ctx.world.deps.data;
  const list = briefs.filter((b) => Number(b.base_id) > 0).map(brief => ({
    ...brief, wake_lev: Math.max(0, Math.trunc(toNum(brief.wake_lev))),
  }));
  /**
   * 三条「可玩性下限」，**全部是我方强度的函数**：
   * ```
   * 每人血量 ≤ 我方总血量 × 35% × 人数/(人数+1)
   * 每人攻击 ≤ 我方总血量 ×  8% × 人数/(人数+1)
   * 每人防御 ≤ 我方平均攻击 × 60%          ← 2026-10-04 新增
   * ```
   * ## 为什么必须是 `min` 而不是"直接赋值"
   * 怪物的自身属性先按**它自己的等级**用 `heroAttrs()` 算出来（`rawHp/rawAtk/rawDef`），
   * 再 `min(rawX, capX)`。因为 `rawX` 对等级单调不降、`capX` 与怪无关（同一场里是常数），
   * `min` 的结果**对怪物等级依然单调不降** ⇒
   * **600 级的怪永远不可能比 100 级的怪弱**（这正是用户报的「100 级打死 600 级怪」）。
   *
   * ## 为什么防御也要上限
   * 600 级怪的 `phy_def` 高达 14 万（`hero_data#lev` 表），而 `calcDamage`
   * 是 `攻击 − 防御×0.5`，不封顶的话**任何等级差都是"我方每刀 1 点"**（战斗必然超时失败），
   * 玩家会觉得"选了高难关卡却完全打不动"而不是"打不过"。封到"我方平均攻击的 60%"
   * ⇒ 每刀大约还能打出 70% 攻击的伤害，输赢由血量/攻击的真实比值决定，仍然随怪等级变化。
   */
  /**
   * ★★★ MIGRATE-1.3 融合点（副本侧）：收敛系数不再硬编码 0.35/0.08/0.6，
   * 统一走 `applyNewbieProtection()`（config.json `newbieProtection` 可配）。
   *
   * ## 触发条件（`shouldApplyNewbieProtection`，任一满足）
   * ```
   * 队伍平均等级 < maxPlayerLevel（默认 10）
   * 总战力       < maxPlayerPower （默认 5 万）
   * ```
   * （副本没有主线关卡号，stageId 传 -1 跳过「前 N 关」条件。）
   *
   * ## 行为
   * - **新手局**：真实数值先算好，再套 `min` 上限 —— 保护新手不被秒杀，
   *   且 `min` 保证对怪等级单调不降（600 级怪仍 ≥ 100 级怪）。
   * - **老练玩家**（默认配置下等级/战力都不满足）⇒ 完全使用配置表真实数值
   *   （Python 的正确做法；2026-10-04 「第三刀」的越级修复保持不变）。
   */
  const profile: NewbieProfile = {
    count: ourCount,
    hpTotal: ourHpTotal,
    atkAvg: ourAtkAvg,
    level: newbieInfo.level ?? 0,
    power: newbieInfo.power ?? 0,
  };
  const newbie = newbieInfo.enabled !== false && shouldApplyNewbieProtection(ctx, -1, profile);
  // Only the explicit newcomer protection may reduce a configured enemy formation.
  const cap = newbie && ourCount > 0 ? Math.min(6, ourCount + 1) : 6;
  const n = Math.min(cap, list.length);
  const teamAura = teamTalentAuraOf(data, list.slice(0, n).map(brief => ({
    base_id: Number(brief.base_id), lev: Number(brief.lev ?? 1), star: Number(brief.star ?? 1), stage: 0, wake_lev: brief.wake_lev,
  })));

  const out: BattleUnit[] = [];
  const usedPos = new Set<number>();
  for (let i = 0; i < n; i++) {
    const brief = list[i % list.length];
    const baseId = Number(brief.base_id);
    const base = (data.record<Record<string, unknown>>('hero_data', 'heroBase', baseId) ?? {}) as Record<string, unknown>;
    /**
     * ★★ 等级**真的参与属性计算**（2026-10-04 修「100 级打死 600 级怪」）。
     *
     * 改之前：`lev` 只用来 `min(600)` 后就丢掉 ——
     *   `rawHp = base_hp × (1 + lev×0.03)`（600 级才 19 倍）
     *   `rawAtk = base_atk × 1.2`（**跟等级一点关系都没有**）
     * ⇒ 配置里 100 级和 600 级的怪，属性几乎一样，越级屠杀成立。
     *
     * 现在走 `heroAttrs()`（= 客户端 `gHAttrSum`）读 `hero_data#lev[10000*career+lev]`：
     *   100 级攻击 4074 / 600 级攻击 425277（`career=1`），差 **104 倍**。
     *
     * 上限 `ENEMY_LEV_MAX = 600` 是**表边界**（`hero_data#lev` 只覆盖 4 career × 600 级，
     * 配置里极少量的 999 级行查不到属性行，所以按表上限取）。
     * 怪物没有进阶信息（`unit_data.hero` 只有 `pos/hero_base_id/lev/star/wake_lev`），
     * 所以 `stage` 固定 0（= 不加 careerstage，与配置能给出的信息一致，不硬造数值）。
     */
    const lev = Math.max(1, Math.min(ENEMY_LEV_MAX, Math.round(Number(brief.lev ?? 1))));
    const star = Math.max(1, Math.round(Number(brief.star ?? 1)) || 1);
    const attrs = heroAttrs(data, { base_id: baseId, lev, star, stage: 0, wake_lev: brief.wake_lev, teamAura }, base);
    const rawHp = attrOr(attrs, 11, 1600);
    const rawAtk = attrOr(attrs, 13, 240);
    const rawDef = Math.round(attrs.get(29) ?? 0);
    const speed = attrOr(attrs, 33, 100);
    /**
     * ★★★ **2026-10-04（第三刀）：副本 / 守卫荆州 / 单骑救主 的敌人不再"按我方强度收敛"。**
     *
     * 原来这三行是：
     * ```ts
     * const hp  = hpCap  > 0 ? Math.min(rawHp,  hpCap)  : rawHp;    // hpCap  = 我方总血 × 35%
     * const atk = atkCap > 0 ? Math.min(rawAtk, atkCap) : rawAtk;   // atkCap = 我方总血 × 8%
     * const def = defCap > 0 ? Math.min(rawDef, defCap) : rawDef;   // defCap = 我方均攻 × 60%
     * ```
     * 那三条上限**与敌人自身等级无关** ⇒ 只要敌人等级再高，血量/攻击也会被压到"我们打得起"的量级，
     * 于是**越级也能赢**（用户报的「1 级打赢 70 级」）。objectives 明确要求"让越级战斗会失败"，
     * 所以这里改成**完全按敌人自己的等级/星级取属性**（`heroAttrs`，与主线同一口径）：
     * 配置说它多强，它就是多强；打不过是玩家该去练级。
     *
     * （新手体验由**主线前 15 关**的收敛兜底，副本本来就是"等级到了再来"的玩法。）
     */
    let hp = rawHp;
    let atk = rawAtk;
    let def = rawDef;
    /**
     * ★ 新手保护：只在 `shouldApplyNewbieProtection()` 判定要保护时收敛（MIGRATE-1.3）。
     * 默认配置下只有新号（队伍均级 <10 或总战力 <5 万）会命中；
     * 老练玩家拿到的是与 `heroAttrs()` 完全一致的配置表真实数值。
     */
    if (newbie) {
      const cappedStats = applyNewbieProtection(
        { hp: rawHp, atk: rawAtk, def: rawDef },
        profile,
        newbieProtectionOf(ctx)
      );
      hp = cappedStats.hp;
      atk = cappedStats.atk;
      def = cappedStats.def;
    }
    /**
     * ★★ 「BOSS 侧」强化必须在 **`hpCap` / `atkCap` 收敛之后**再乘。
     *
     * 上面那两条上限是"按我方总血量收敛"的（`hp = min(rawHp, hpCap)`），
     * 先乘会被 `min` 直接削掉 → 玩家选了「BOSS 血量上升 200%」却一点感觉都没有
     * （`battle.ts` 里 `ourBuff` 那段注释记的是同一类坑：增益/削弱"白选"会被玩家立刻发现）。
     *
     * 只在调用方**显式**给了 `atkPct/hpPct` 时才生效，默认 0 = 一行都不改。
     */
    const atkPct = toNum(brief.atkPct);
    const hpPct = toNum(brief.hpPct);
    const hpBoosted = hpPct !== 0 ? Math.max(1, Math.round(hp * (1 + hpPct / 100))) : hp;
    const atkBoosted = atkPct !== 0 ? Math.max(1, Math.round(atk * (1 + atkPct / 100))) : atk;
    /** 站位规整到 1..6 且不重复（客户端拿 `pos-1` 当数组下标，重复会卡死战斗） */
    let pos = Math.round(Number(brief.pos ?? i + 1));
    if (!Number.isFinite(pos) || pos < 1 || pos > 6 || usedPos.has(pos)) {
      pos = 1;
      while (usedPos.has(pos) && pos <= 6) pos++;
      if (pos > 6) break;
    }
    usedPos.add(pos);
    out.push(foeUnit(ctx, {
      id: 90000 + i, baseId, lev, star, pos, hp: hpBoosted, atk: atkBoosted, def,
      speed,
      anger: brief.anger,
      wakeLev: brief.wake_lev,
      combatAttrs: attrs,
      spellDef: newbie ? Math.min(Math.round(attrs.get(30) ?? rawDef), def) : Math.round(attrs.get(30) ?? rawDef),
    }));
  }
  return out;
}
