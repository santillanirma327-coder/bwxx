/**
 * 战力（fc = fight capacity）与武将属性求和 —— **客户端公式的逐字搬运**。
 *
 * ★ 来源（客户端 main.min_e2686cb9.js，2024 版 bundle，非推测）:
 *
 *   1) 权重表 —— GlobalCtrl.getAttrCoef / getAttrFighting（偏移 ~491611）
 *        getAttrCoef(t) =
 *            t == AttrNameConst.Player_dmg       ? 1     * fightFactor
 *          : t == AttrNameConst.Player_phy_def   ? 3     * fightFactor
 *          : t == AttrNameConst.Player_hp_max    ? 0.15  * fightFactor
 *          : t == AttrNameConst.Player_spell_def ? 3     * fightFactor
 *          : 0
 *        getAttrFighting(t, v) = floor(getAttrCoef(t) * v)      // 逐项取整
 *        getFighting(attrObj)  = Σ getAttrFighting(key, val) 后 floor
 *      fightFactor 恒为 1（构造函数 `e.fightFactor=1`，全局再无赋值点）。
 *
 *      代入属性 id（见 services/attrs.ts 的 ATTR）:
 *        dmg=13 权重 1、phy_def=29 权重 3、spell_def=30 权重 3、hp_max=11 权重 0.15
 *      **其它属性权重一律为 0**（不是估算，是客户端 switch 的 default 分支）:
 *        暴击/增伤/免伤/百分比加成等都不进战力。
 *
 *      即: fc = floor( dmg*1 + phy_def*3 + spell_def*3 + hp_max*0.15 )
 *
 *   2) 单武将属性求和 —— HeroCtrl.gHAttrSum(star, stage, lev, career, baseId)（偏移 ~725779）
 *        base   = hero_data.heroBase[baseId].attr
 *        + lev   = hero_data.lev[10000*career + lev].attr      // 表内是累计值，直接加
 *        + stage = hero_data.careerstage[{career,stage}].attr  // 只加当前 stage 那一行
 *        + star  = hero_data.careerstar[{career,star}].attr    // 只有 star>=5 有行，按显性星级取
 *        + 天赋  = hero_data.hero_talent_data（本服未实现，跳过）
 *        最后按天赋的 dmg_per / hp_max_per / phy_def_per / spell_def_per 做万分比放大:
 *          value = ceil(value * (1 + per/10000 + starRow.hp|dmg /10000))
 *        没有天赋时即原值。
 *
 *   3) 角色总战力（界面上的大数字）—— 客户端不自己算，直接用服务端下发的 fc；
 *      而各队伍战力是 hero_list 里 `Σ hero.fc`（见 EmbattleCtrl.embattleBackList 等）。
 *      所以服务端 fc 必须等于「上阵武将 fc 之和」，否则界面与武将列表对不上。
 *
 * ★ 验证（真实存档 rid=100000000027，上阵 6 人）:
 *      少女小乔 1806 + 祝融 1800 + 乐进 1800 + 少年吕布 1800 + 步练师 1800 + 吕蒙 1800 = 10806
 *    修复前服务端用占位公式 `val*0.5` 得 5401 —— 正好是真值的一半，用户看到的 5401 即此。
 *
 * ==================================================================
 * 2026-10 战力修正（用户实测报的四个问题）
 * ==================================================================
 *
 * 用户原话：「我发现你的战力统计不对，而且我装上装备，和下武将战力不会有变化，
 *            那些国家队加成也没有。」
 *
 * ## ① 装备等属性没进 attrList / fc（装装备战力不变）
 *
 * 原实现只累加 `heroBase.attr + lev.attr + careerstage.attr + careerstar.attr`，
 * **装备（`hero.eqm_list`）/ 神兵 / 锦囊 / 战马 / 玉髓 / 觉醒 / 天赋** 的属性一分没进。
 *
 * 装备属性的权威来源（配置，不是猜测）:
 *   `item_data.get_data[base_id].attr` —— 例 `5001010 木剑 group=3 type=1 attr={"13":"120"}`
 *                                    例 `5001040 草鞋              attr={"11":"800"}`
 *   装备位 `type` 1=武器/2=衣服/3=护腿/4=鞋，与 `hero.ts:onEquip` 写入的 `eqm_list[].pos` 一致。
 *   ⇒ 见下方 `equipmentAttrs()`。
 *
 * ## ② 末尾的「万分比放大」整段漏了
 *
 * 客户端 `gHAttrSum` 在最后还有一段（偏移 ~19514-19533），原实现**完全没有**:
 * ```js
 * var _ = 0, C = 0, b = 0, I = 0;
 * for (var a in f)   // f = 已激活天赋的 attr（本服无天赋系统 ⇒ 恒为 null）
 *   if (a == Player_dmg_per || a == Player_hp_max_per ||
 *       a == Player_phy_def_per || a == Player_spell_def_per) { … 累加 … }
 * for (var p = 0; p < n.length; p++) {
 *   var l = n[p];
 *   if (l.key == Player_hp_max) { var S = 0; u && (S = u.hp / 1e4); l.value = Math.ceil(l.value * (1 + C / 1e4 + S)); }
 *   if (l.key == Player_dmg)    { var S = 0; u && (S = u.dmg / 1e4); l.value = Math.ceil(l.value * (1 + _ / 1e4 + S)); }
 *   l.key == Player_phy_def   && (l.value = Math.ceil(l.value * (1 + b / 1e4 + 0)));
 *   l.key == Player_spell_def && (l.value = Math.ceil(l.value * (1 + I / 1e4 + 0)));
 * }
 * ```
 * 关键点（★ 原实现漏掉的就是这个 `S`）: **`u` 是 careerstar 那一行，它自带
 * `hp` / `dmg` 两个万分比字段**，`S = u.hp / 1e4` 直接加进放大系数：
 * ```
 * careerstar[{career:1, star:6}].hp = 3000  ⇒ 生命 ×(1+0.30)
 * careerstar[{career:1, star:7}].hp = 6000  ⇒ 生命 ×(1+0.60)
 * ```
 * ⇒ 6 星及以上的武将，生命/攻击在服务端**一直少算了 30%~60%**。
 *   这段现在补在 `heroAttrs()` 末尾（同一位置、同一顺序、同样 `Math.ceil`）。
 *
 * ## ③ 国家队加成（halo）= 阵法
 *
 * 表在 `hero_data#halo`（6 条，字段 `id/name/desc/compose/buff_desc`）。
 * 客户端算法是 `EmbattleCtrl.getMatrixHaloType(baseIds)`（偏移 ~10326），**逐字搬运**
 * 到下方 `getMatrixHaloType()`；`MATRIX_MAX_COUNT = 6`、`EbHaloType = {san:1,tong:2,dang:3,ming:4,an:5,yi:6}`。
 * 该函数返回的整数**就是 halo 表的 id**（san→1 三分天下、tong→2 统率三军、dang→3 当世英雄、
 * ming→4 名扬四海、an→5 安平五路、yi→6 一统三国），与 `compose` 字段一一对应。
 * 加成是**百分比、加给全体上阵武将**（配置 `desc`：「全体上阵武将可获得强大的属性加成」）。
 * ⇒ 见下方 `getMatrixHaloType()` / `haloBonus()`。
 */
import type { GameData } from '../../data/configLoader.ts';
import type { Player } from '../player.ts';
import { weaponTalentAttrs, weaponTalentDesc } from './weaponTalents.ts';
import { silkEffectsOf } from './jinnangSkills.ts';

/** 参与战力的属性 id（ATTR.dmg / ATTR.phy_def / ATTR.spell_def / ATTR.hp_max） */
export const FC_ATTR = {
  dmg: 13,
  phy_def: 29,
  spell_def: 30,
  hp_max: 11,
} as const;

/** 客户端 getAttrCoef: 属性 id -> 战力权重（未列出的属性权重为 0） */
const FC_COEF: Record<number, number> = {
  [FC_ATTR.dmg]: 1,
  [FC_ATTR.phy_def]: 3,
  [FC_ATTR.spell_def]: 3,
  [FC_ATTR.hp_max]: 0.15,
};

/** 客户端 fightFactor —— 恒为 1，留成常量以标明它确实存在 */
export const FIGHT_FACTOR = 1;

/** 单个属性项的战力贡献（客户端 getAttrFighting: 逐项 floor） */
export function attrFighting(key: number, value: number): number {
  const coef = FC_COEF[Number(key)];
  if (!coef || !Number.isFinite(value)) return 0;
  return Math.floor(coef * FIGHT_FACTOR * value);
}

/**
 * 战力求和。两种入参形态都支持:
 *   fightCapacity({ "13": "240", "29": "80" })          配置表 attr 对象
 *   fightCapacity([{ key: 13, value: 240 }, ...])       attr_list / 协议形态
 */
export function fightCapacity(input: unknown): number {
  let sum = 0;
  if (Array.isArray(input)) {
    for (const it of input) {
      const o = it as { key?: unknown; value?: unknown; val?: unknown };
      sum += attrFighting(toNum(o.key), toNum(o.value ?? o.val));
    }
  } else if (input && typeof input === 'object') {
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) sum += attrFighting(toNum(k), toNum(v));
  }
  return Math.floor(sum);
}

/** 武将基础属性对象 shape（={ "11":"1600", "13":"240", ... }） */
export type AttrObject = Record<string, unknown>;

export interface HeroAttrInput {
  base_id: number;
  animal_soul_attack_per?: number;
  method_attrs?: Record<string, number>;
  attic_attrs?: Record<string,number>;
  /**
   * ★ **当前穿戴的武将时装（皮肤）**（`hero.skin_id`，0 = 默认外观）。
   *   皮肤属性来自 `hero_skin_data#skin[{hero_id,skin_id}].item_id` → `item_data[item_id].attr`，
   *   见 `skinAttrOf()`。
   */
  skin_id?: unknown;
  /**
   * ★★ **英魂**（`20090/20091`，2026-10-05 补）。
   *
   * `brave_soul_status = 1` 才生效；属性取
   * `hero_brave_soul_data#soul_str[{career*1000 + brave_soul_lev}]`，
   * `career` 由本函数自己从 `hero_data#heroBase[base_id].career` 读，调用方不用传。
   */
  brave_soul_status?: unknown;
  brave_soul_lev?: unknown;
  lev: number;
  /** 显性星级（服务端存档里的 star） */
  star: number;
  wake_lev?: number;
  /** 进阶阶数 */
  stage: number;
  /**
   * ★ 已穿戴的装备（`hero.eqm_list`）。每件取 `item_data.get_data[base_id].attr`。
   * 不传 = 没有装备（等价于空数组）。
   */
  eqm_list?: unknown;
  /**
   * ★ 已穿戴的**神兵**（`hero.weapon_list`）。每件 = 本体 `item_data.attr` + 强化
   * `hero_weapon_data#strengthen[entry.lev].attr`（+100 级单条 22 万）。
   * 不传 = 没有神兵（等价于空数组）。
   */
  weapon_list?: unknown;
  /**
   * ★ 国家加成（halo）百分比。由调用方先跑 `getMatrixHaloType()` + `haloBonus()`
   * 得到，**在末尾与 careerstar 的 hp/dmg 一起**参与放大（与客户端同顺序）。
   * 不传 = 该武将不吃 halo。
   */
  halo?: HaloBonus | null;
  /**
   * ★ 额外的**绝对值**加成（key = 属性 id）。目前用于**神器**（`god_animal_data#3` 每级属性 +
   * `#2` 羁绊图鉴）：神器是**全队**加成，所以由调用方算好一份、灌给每个上阵武将
   * （和装备/神兵一样在末尾万分比放大**之前**相加，口径与其它绝对值来源一致）。
   */
  extraFlat?: Record<string, number>;
  teamAura?: TeamTalentAura;
  /**
   * ★ 已穿戴的**命格**（`hero.seal_list`）与**命格等级**（`hero.dragon_seal_list`）。
   *   `dragon_seal_list[] = { pos, dragon_seal_lev, dragon_destiny_lev }`；
   *   属性来自 `hero_seal_destiny_data#3`（天命，品质5满级单条 66 万）与 `hero_seal_data#2`。
   *   不传 = 没有命格（等价于空数组）。
   */
  seal_list?: unknown;
  dragon_seal_list?: unknown;
  /** ★ 已穿戴的**玉石**（`hero.jade_list`）：`{base_id=item_id, lev}` → `hero_jade_data` 的 fc + attr */
  jade_list?: unknown;
  /** ★ 已穿戴的**锦囊**（`hero.jinnang_list`）：`{base_id}` → `hero_jinnang_data#infoBase` 的 fc */
  jinnang_list?: unknown;
  /** ★ 已骑乘的战马（`hero.horse_list`）：`exattr[hrsLv=9 / hrsStar=10 / hrsStg=14]` */
  horse_list?: unknown;
  /** Equipped rune (#2) and its embedded soul slots (#5), distinct from player-wide rune books. */
  rune_id?: unknown;
  soul_list?: unknown;
  /**
   * ★ **调用方算好的固定战力**（兵法 `tactics_data.power` 之类，需要玩家存档才能算）。
   *   与符文/玉石/锦囊的 fcBonus 相加，一起进 `heroFightCapacity`。
   */
  extraFcBonus?: number;
}

export interface HeroBaseLike {
  career?: unknown;
  attr?: unknown;
}

/**
 * 属性 id → 万分比贡献（客户端 `gHAttrSum` 末尾那段累加的四个 per 属性）。
 *
 * 客户端只在**天赋**存在时才累加（`f = l.talent_data.attr`），本服没有天赋系统，
 * 所以 `f` 恒为空 ⇒ 这部分只有**其它系统**（如锦囊 `hero_jinnang_data#spSilkAttr`
 * 的 `{"53":"600"}`）才会提供。当 `halo` 之类的百分比来源接进来时，用同一套 id 表达。
 */
export const PER_ATTR = {
  hp_max_per: 51,
  dmg_per: 53,
  phy_def_per: 27,
  spell_def_per: 28,
} as const;

/**
 * 单武将最终战斗属性 —— 客户端 `gHAttrSum` 的服务端等价实现。
 *
 * 顺序严格照客户端（`hero.ts` 注释里那段 beautified 代码）:
 * ```
 * base → lev → careerstage → careerstar → [+ 装备] → 末尾万分比放大
 * ```
 * 说明:
 *  - `lev` 表键 = `10000 * career + lev`（表里是**累计值**，直接加，不要再乘等级）
 *  - `careerstar` 只有 `star >= 5` 有行，查不到直接跳过
 *  - **装备**（`eqm_list`）在客户端是 `gHAttrSum` 之外单独合并的，但合并顺序不影响
 *    「同 id 相加」的结果；这里放在 careerstar 之后、放大之前 —— 与「先加成、后放大」一致
 *  - 末尾放大: `value = ceil(value * (1 + per/10000 + careerstar.hp|dmg/10000))`
 */
export function heroAttrs(data: GameData, hero: HeroAttrInput, base: HeroBaseLike | undefined): Map<number, number> {
  const out = new Map<number, number>();
  const add = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const id = Number(k);
      const val = Number(v);
      if (!Number.isFinite(id) || !Number.isFinite(val)) continue;
      out.set(id, (out.get(id) ?? 0) + val);
    }
  };

  add(base?.attr);
  add(hero.method_attrs);
  add(hero.attic_attrs);

  const career = Number(base?.career) || 0;
  const lev = Math.max(1, Number(hero.lev) || 1);
  // 客户端 getHeroLevDataByCareerAndLev: 键 = 10000*career + lev
  add(data.record<{ attr?: unknown }>('hero_data', 'lev', 10000 * career + lev)?.attr);

  const stage = Math.max(0, Number(hero.stage) || 0);
  if (career > 0 && stage > 0) add(careerRow(data, 'careerstage', career, stage)?.attr);

  const star = Math.max(1, Number(hero.star) || 1);
  /** ★ `u` = careerstar 行 —— 末尾放大要用它的 `hp`/`dmg` 万分比字段，所以留引用 */
  const starRow = career > 0 && star >= 5 ? careerRow(data, 'careerstar', career, star) : undefined;
  add(starRow?.attr);

  /**
   * ★★ 装备属性（2026-10 修「装上装备战力不变」）。
   *   每件 `eqm_list[i].base_id` → `item_data#get_data[base_id].attr`。
   *   基础装备（group=3）全是**绝对值**（`{"13":"120"}`），直接相加。
   *
   * ⚠️ 强化/精炼/附加词条（`exattr`）与「套装属性 `hero_eqm_data#suitAttr`」**未实现**，
   *    等装备强化系统接上后再合并 —— 现在只算基础 `attr`，不硬造数值。
   */
  add(equipmentAttrOf(data, hero.eqm_list));
  /**
   * ★★★ **神兵属性**（2026-10-04 新增，objective「战力 fc」第一刀）。
   *
   * 神兵是 **`item_data` 里 group=11 的装备道具**（例：`11105010` = 九幽墨羽扇(司马懿专属)），
   * 装在武将的 `weapon_list` 上；它的属性 = **道具基础 `attr`** + **强化属性**：
   * ```
   * hero_weapon_data#strengthen[lev].attr
   *   +1  → {11:280,   13:42,   29:14,    30:14}
   *   +25 → {11:12800, 13:1920, 29:640,   30:640}
   *   +100→ {11:224300,13:33645,29:11215, 30:11215}      ← 单条 22 万，是 fc 的大头之一
   * ```
   * 等级存在 `weapon_list[i].lev`（客户端同源：`m_heroWeaponStrengthenConfig = t.strengthen`）。
   * `strengthen[0].attr` 是**空串**（未强化不加属性），这里按"查不到就不加"处理，不硬造数值。
   */
  add(weaponAttrOf(data, hero.weapon_list));
  add(weaponTalentAttrs(data, hero));
  /** ★ 神器 / 其它全队绝对值加成（调用方算好灌进来，见 `HeroAttrInput.extraFlat`） */
  add(hero.extraFlat);
  add(hero.teamAura?.flat);
  const careerAura = hero.teamAura?.byCareer?.[career];
  add(careerAura?.flat);
  const realmAura = hero.teamAura?.byRealm?.[Number(base?.realm)];
  add(realmAura?.flat);
  /** ★ 命格（`hero_seal_data` / `hero_seal_destiny_data`）：绝对值走 add、51/53 走 per */
  const seal = sealAttrOf(data, hero.seal_list, hero.dragon_seal_list);
  add(seal.flat);
  /** ★ 玉石（`hero_jade_data`）：`fc` 走 fcBonus 通道，`attr`（53 = 万分比攻击）在这里加 */
  const jade = jadeAttrOf(data, hero.jade_list);
  add(jade.flat);
  /**
   * ★★ **锦囊**（2026-10-05 补）：本体 `infoBase.fc` + 洗炼属性 `#spSilkAttr` + 技能 `#skillCfg.fc`。
   *   之前只算了 `infoBase.fc`，洗炼出来的属性和锦囊技能**一点战力都没加**。
   */
  const jinnang = jinnangAttrOf(data, hero.jinnang_list, hero);
  add(jinnang.flat);
  /**
   * ★★ **战马**（2026-10-05 补）：`hero_horse_lev_attr` + `hero_horse_star`（带专属放大）。
   *   之前战马**完全没进战力**（连读都没读）。
   */
  const horse = horseAttrOf(data, hero.horse_list);
  add(horse.flat);
  const rune = runeAttrOf(data, hero);
  add(rune.flat);
  /** ★★ **时装（皮肤）**（2026-10-05 补）：`hero_skin_data#skin[..].item_id` → `item_data.attr` */
  const skin = skinAttrOf(data, hero);
  add(skin.flat);
  if (hero.animal_soul_attack_per) add({ 89: hero.animal_soul_attack_per });
  /**
   * ★★ **英魂**（`20090/20091`，2026-10-05 补）：
   * `hero_brave_soul_data#soul_str[{career*1000 + brave_soul_lev}]` 的 `attr`
   * （`27/28` 双防万分比、`51/53` 生命/攻击万分比、`77~79`…）；`power` 单独作为固定战力。
   *
   * ⚠️ `soul_str` 按 **`career`**（不是 base_id）分行，所以这里要用武将配置里的 `career`。
   */
  const baseCareer = Math.trunc(Number((data.record<{ career?: unknown }>('hero_data', 'heroBase', hero.base_id) ?? {}).career ?? 0)) || 0;
  const soul = soulAttrOf(data, { career: baseCareer, brave_soul_status: hero.brave_soul_status, brave_soul_lev: hero.brave_soul_lev });
  add(soul.flat);
  /** ★ 天赋（`hero_talent_data`，等级由 star/stage 推出） */
  const talent = talentAttrOf(data, hero);
  add(talent.flat);

  const halo = hero.halo ?? null;
  /** ★ 套装加成（`hero_eqm_data#suitAttr`，万分比）按**这个武将身上**的件数算，与 halo 一起放大 */
  const suit = suitPerOf(data, hero.eqm_list);
  const perDmg = Number(hero.attic_attrs?.[53]??0) + Number(hero.extraFlat?.[53] ?? 0) + (hero.animal_soul_attack_per ?? 0) +
    (hero.teamAura?.dmgPer ?? 0) + (careerAura?.dmgPer ?? 0) + (realmAura?.dmgPer ?? 0) + (halo?.dmgPer ?? 0) + suit.dmgPer + seal.dmgPer + jade.dmgPer + jinnang.dmgPer + skin.dmgPer + talent.dmgPer + rune.dmgPer;
  const perHp = Number(hero.attic_attrs?.[51]??0) + Number(hero.extraFlat?.[51] ?? 0) +
    (hero.teamAura?.hpPer ?? 0) + (careerAura?.hpPer ?? 0) + (realmAura?.hpPer ?? 0) + (halo?.hpPer ?? 0) + suit.hpPer + seal.hpPer + jade.hpPer + jinnang.hpPer + skin.hpPer + talent.hpPer + rune.hpPer;
  // Native attribute details add general defense (54) to both separate rates.
  const perPhyDef = (out.get(27) ?? 0) + (out.get(54) ?? 0);
  const perSpellDef = (out.get(28) ?? 0) + (out.get(54) ?? 0);
  /** 客户端: `u && (S = u.hp / 1e4)` —— 只有 careerstar 行存在（star>=5）才有 */
  const starHp = Number(starRow?.hp ?? 0) / 1e4;
  const starDmg = Number(starRow?.dmg ?? 0) / 1e4;

  for (const [id, value] of out) {
    if (id === FC_ATTR.hp_max) out.set(id, Math.ceil(value * (1 + perHp / 1e4 + starHp)));
    else if (id === FC_ATTR.dmg) out.set(id, Math.ceil(value * (1 + perDmg / 1e4 + starDmg)));
    else if (id === FC_ATTR.phy_def) out.set(id, Math.ceil(value * (1 + perPhyDef / 1e4 + 0)));
    else if (id === FC_ATTR.spell_def) out.set(id, Math.ceil(value * (1 + perSpellDef / 1e4 + 0)));
  }

  return out;
}

/**
 * 装备列表 → 合并后的属性对象（客户端把每件装备的 `item_data.attr` 加进来）。
 *
 * 只认 `item_data#get_data[base_id].attr`；查不到配置的装备**跳过**（不硬造数值）。
 */
export function equipmentAttrOf(data: GameData, eqmList: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Array.isArray(eqmList)) return out;
  for (const it of eqmList) {
    const baseId = Number((it as { base_id?: unknown })?.base_id ?? 0);
    if (!baseId) continue;
    const row = data.findRecord<{ attr?: unknown }>('item_data', baseId, ['get_data']);
    const attr = row?.attr;
    if (!attr || typeof attr !== 'object') continue;
    for (const [k, v] of Object.entries(attr as Record<string, unknown>)) {
      const val = Number(v);
      if (!Number.isFinite(val) || val === 0) continue;
      out[k] = (out[k] ?? 0) + val;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 套装属性（hero_eqm_data）                                           */
/* ------------------------------------------------------------------ */

/**
 * **套装加成**（万分比）—— 按武将**身上穿了几件同套**触发 `hero_eqm_data#suitAttr` 的档位。
 *
 * 配置口径：
 * - `suitMap[装备 base_id] = {suit_id}`（键就是装备的 `base_id`）
 * - `suitAttr[{suit_id, num, attr}]`：`num` = 件数档位（2 / 3 / 4 件），`attr` 是**万分比**
 *   （`51` = 生命加成、`53` = 攻击加成；例 suit101 2 件 `{51:200}` = 生命 +2%）
 *
 * 返回 `{hpPer, dmgPer}` —— 只取影响 **fc** 的两项（客户端 `getAttrCoef` 对其它属性系数为 0），
 * 与 `careerstar.hp/dmg`、军团技能一起在 `heroAttrs` 末尾放大。
 */
/**
 * **命格属性**：返回 `{ flat, hpPer, dmgPer }`。
 *
 * - `flat`：绝对值加成（11 生命 / 13 攻击 / 29,30 双防 …），交给 `add()` 相加；
 * - `hpPer / dmgPer`：**万分比**（配置里的 51/53，例 5000 = +50%），走末尾放大通道。
 *
 * 品质（color）取该位置已穿戴命格 `seal_list[].base_id` 在 `hero_seal_data#6` 里的 `color`；
 * 拿不到就退化成品质 1（保底不丢加成）。
 */
/**
 * **天赋属性**（`hero_talent_data`）：
 *
 * - 等级由 `#talent_level[star*10 + stage].level` 推出（**不需要额外存档**）；
 * - 属性在 `#talent[base_id*100 + level].attr`（例 `10401001` → 攻击+150）；
 * - 返回 `{flat, hpPer, dmgPer}`（51/53 视为万分比，与其它系统一致）。
 */
export function talentAttrOf(
  data: GameData,
  hero: { base_id?: unknown; star?: unknown; stage?: unknown; wake_lev?: unknown }
): { flat: Record<string, number>; hpPer: number; dmgPer: number } {
  const flat: Record<string, number> = {};
  let hpPer = 0;
  let dmgPer = 0;
  const star = Math.max(0, Number(hero.star ?? 0) || 0);
  const stage = Math.max(0, Number(hero.stage ?? 0) || 0);
  const lvRow = data.record<{ level?: unknown }>('hero_talent_data', 'talent_level', star * 10 + stage);
  const level = Math.max(0, Number(lvRow?.level ?? 0) || 0);
  if (level <= 0) return { flat, hpPer, dmgPer };
  const baseId = Number(hero.base_id ?? 0) || 0;
  if (baseId <= 0) return { flat, hpPer, dmgPer };
  const row = data.record<{ attr?: unknown; wake_attr?: unknown }>('hero_talent_data', 'talent', baseId * 100 + level);
  const attr = (Number(hero.wake_lev) > 0 ? row?.wake_attr ?? row?.attr ?? {} : row?.attr ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(attr)) {
    const val = Number(v) || 0;
    if (val === 0) continue;
    if (k === '51') hpPer += val;
    else if (k === '53') dmgPer += val;
    else flat[k] = (flat[k] ?? 0) + val;
  }
  return { flat, hpPer, dmgPer };
}

export interface TeamTalentAura {
  flat: Record<string, number>; hpPer: number; dmgPer: number;
  byCareer?: Record<number, { flat: Record<string, number>; hpPer: number; dmgPer: number }>;
  byRealm?: Record<number, { flat: Record<string, number>; hpPer: number; dmgPer: number }>;
}

/** Talent attributes 88..97 apply to all heroes; realm and career auras select their recipients. */
export function teamTalentAuraOf(data: GameData, heroes: HeroAttrInput[]): TeamTalentAura {
  const out: TeamTalentAura = { flat: {}, hpPer: 0, dmgPer: 0 };
  const mapping: Record<string, number> = { '90': 77, '91': 78, '92': 18, '93': 70, '94': 82, '95': 79, '96': 22, '97': 23 };
  for (const hero of heroes) {
    const weaponCrit = weaponTalentDesc(data, hero).match(/^阵上武将暴击概率提升([\d.]+)%/);
    if (weaponCrit) out.flat['77'] = (out.flat['77'] ?? 0) + Number(weaponCrit[1]) * 100;
    const attr = talentAttrOf(data, hero).flat;
    out.hpPer += attr['88'] ?? 0; out.dmgPer += attr['89'] ?? 0;
    for (const [from, to] of Object.entries(mapping)) if (attr[from]) out.flat[to] = (out.flat[to] ?? 0) + attr[from];
    // Real talent rows: 126 = Wei damage, 128 = Shu mitigation,
    // 129 = Qun damage. Apply the cumulative row once per deployed source.
    for (const [from, realm, to] of [[126, 1, 22], [128, 2, 23], [129, 4, 22]]) {
      if (!attr[from]) continue;
      out.byRealm ??= {};
      const aura = out.byRealm[realm] ??= { flat: {}, hpPer: 0, dmgPer: 0 };
      aura.flat[to] = (aura.flat[to] ?? 0) + attr[from];
    }
    if (['136', '137', '138', '139'].some(id => attr[id])) {
      out.byCareer ??= {};
      for (const career of [1, 2, 3, 4]) {
        const aura = out.byCareer[career] ??= { flat: {}, hpPer: 0, dmgPer: 0 };
        if (career <= 2) {
          aura.dmgPer += attr['136'] ?? 0;
          if (attr['138']) aura.flat['22'] = (aura.flat['22'] ?? 0) + attr['138'];
        } else {
          aura.hpPer += attr['137'] ?? 0;
          if (attr['139']) aura.flat['23'] = (aura.flat['23'] ?? 0) + attr['139'];
        }
      }
    }
  }
  return out;
}

export function sealAttrOf(
  data: GameData,
  sealList: unknown,
  dragonSealList: unknown
): { flat: Record<string, number>; hpPer: number; dmgPer: number } {
  const flat: Record<string, number> = {};
  let hpPer = 0;
  let dmgPer = 0;
  const entries = Array.isArray(dragonSealList)
    ? (dragonSealList as { pos?: unknown; dragon_seal_lev?: unknown; dragon_destiny_lev?: unknown }[])
    : [];
  const worn = Array.isArray(sealList) ? (sealList as { pos?: unknown; base_id?: unknown; exattr?: unknown }[]) : [];
  /**
   * ★★ 遍历的**位置集合 = `dragon_seal_list` ∪ `seal_list`**（2026-10-05 修）。
   *
   * 原来 `dragon_seal_list` 为空就**整个 return**，于是"只穿了命格、还没强化过"的武将
   * （尤其是 GM/新号数据）战力里一点命格属性都没有；而客户端是两处都能取数的：
   * 强化等级缺 `exattr[sealStren]` 时才用 `dgnSealList` 补（`main.beautified.js:20642-20651`）。
   */
  const positions = new Set<number>();
  for (const e of entries) positions.add(Number(e?.pos ?? 0) || 0);
  for (const w of worn) positions.add(Number(w?.pos ?? 0) || 0);
  positions.delete(0);
  const addAttr = (attr: unknown): void => {
    if (!attr || typeof attr !== 'object') return;
    for (const [k, v] of Object.entries(attr as Record<string, unknown>)) {
      const val = Number(v) || 0;
      if (val === 0) continue;
      if (k === '51') hpPer += val;
      else if (k === '53') dmgPer += val;
      else flat[k] = (flat[k] ?? 0) + val;
    }
  };
  for (const pos of positions) {
    const e = entries.find((x) => Number(x?.pos ?? 0) === pos);
    const destinyLev = Math.max(0, Number(e?.dragon_destiny_lev ?? 0) || 0);
    const sealLev = Math.max(0, Number(e?.dragon_seal_lev ?? 0) || 0);
    /**
     * 品质 + 类型：优先读**道具自身**（`item_data.get_data[base_id] = {type, color}`）——
     * 这才是客户端口径（`getSealLevUpData` 用的就是 `1e4*i.type + 1e3*i.color + e`）；
     * `hero_seal_data#6` 的键是 `seal_bid*10 + color`，只在拿到 8 位旧 id 时才兜底。
     */
    let color = 0;
    let sealType = 0;
    const item = worn.find((w) => Number((w as { pos?: unknown })?.pos ?? 0) === pos) as
      | { base_id?: unknown; exattr?: unknown }
      | undefined;
    const bid = Number(item?.base_id ?? 0) || 0;
    if (bid > 0) {
      const irow = data.record<{ color?: unknown; type?: unknown }>('item_data', 'get_data', bid);
      color = Number(irow?.color ?? 0) || 0;
      sealType = Number(irow?.type ?? 0) || 0;
      if (color <= 0) color = Number(data.record<{ color?: unknown }>('hero_seal_data', '6', bid)?.color ?? 0) || 0;
    }
    if (color <= 0) color = 1;
    /** 天命（`hero_seal_destiny_data#3`，id = color*10000 + lev） */
    if (destinyLev > 0) {
      const row = data.record<{ attr?: unknown }>('hero_seal_destiny_data', '3', color * 10000 + destinyLev);
      addAttr(row?.attr);
    }
    /**
     * 命格自身等级（强化）属性：`hero_seal_data#2[type*10000 + color*1000 + lev]`。
     * ★ 等级优先取 `dragon_seal_list`（服务端权威），没有就退回道具 `exattr[sealStren=3]`
     *   （客户端在缺 exattr 时会用 dgnSealList 补，两边必须能互相兜底）。
     */
    const strenLev = sealLev > 0 ? sealLev : Math.max(0, exAttrOf(item?.exattr, 3));
    if (strenLev > 0) {
      const key = sealType > 0 ? sealType * 10000 + color * 1000 + strenLev : 0;
      const row =
        (key > 0 ? data.record<Record<string, unknown>>('hero_seal_data', '2', key) : undefined) ??
        data
          .records<Record<string, unknown>>('hero_seal_data', '2')
          .find((r) => Number(r.color ?? 0) === color && Number(r.lev ?? 0) === strenLev);
      addAttr(row?.attr);
    }
    /**
     * ★★ **精炼属性**（2026-10-05 补）：`hero_seal_data#3[type*10000 + color*1000 + refine_lev]`，
     *    等级取道具 `exattr[sealRefine=4]`。原来这块**完全没算**，精炼了也不涨战力。
     */
    const refineLev = Math.max(0, exAttrOf(item?.exattr, 4));
    if (refineLev > 0) {
      const key = sealType > 0 ? sealType * 10000 + color * 1000 + refineLev : 0;
      const row = key > 0 ? data.record<{ attr?: unknown }>('hero_seal_data', '3', key) : undefined;
      addAttr(row?.attr);
    }
  }
  /**
   * ★★ **强化大师 / 精炼大师**（`hero_seal_data#5` / `#4`）—— 2026-10-05 补。
   *
   * 客户端口径（`getMinStrengLev/getMinJlLev` + `…BuyStrengLev/…BuyJlLev`，@20363-20382）：
   * ```js
   * min = Math.min(pos1 的 exattr 等级, pos2 的 exattr 等级);   // 两个位置都算，缺一个 = 0
   * 大师档位 = 取 key 最大的那一行（该行 stren_lev/refine_lev <= min）
   * ```
   * ⚠️ **是"两件取最小"，不是求和** —— 只穿一件时 min = 0 ⇒ 大师加成不生效。
   */
  const wornAll = worn;
  const levOf = (pos: number, t: number): number => {
    const it = wornAll.find((w) => Number(w?.pos ?? 0) === pos);
    const e = entries.find((x) => Number(x?.pos ?? 0) === pos);
    if (t === 3) {
      const fromDgn = Math.max(0, Number(e?.dragon_seal_lev ?? 0) || 0);
      return fromDgn > 0 ? fromDgn : Math.max(0, exAttrOf(it?.exattr, 3));
    }
    return Math.max(0, exAttrOf(it?.exattr, 4));
  };
  if (positions.size > 0) {
    const minStren = Math.min(levOf(1, 3), levOf(2, 3));
    const row = pickThresholdRow(data.records<Record<string, unknown>>('hero_seal_data', '5'), 'stren_lev', minStren);
    addAttr(row?.attr);
    const minRefine = Math.min(levOf(1, 4), levOf(2, 4));
    const row2 = pickThresholdRow(data.records<Record<string, unknown>>('hero_seal_data', '4'), 'refine_lev', minRefine);
    addAttr(row2?.attr);
  }
  return { flat, hpPer, dmgPer };
}

/** 在"门槛表"里取**不超过 val 的最大档**（`hero_seal_data#4/#5` 这种 `{stren_lev|refine_lev, attr}` 表） */
function pickThresholdRow(rows: Record<string, unknown>[], field: string, val: number): Record<string, unknown> | undefined {
  let best: Record<string, unknown> | undefined;
  let bestKey = -1;
  for (const r of rows) {
    const k = Number(r[field] ?? -1);
    if (!Number.isFinite(k) || k < 0) continue;
    if (k <= val && k > bestKey) {
      bestKey = k;
      best = r;
    }
  }
  return best;
}

export function suitPerOf(data: GameData, eqmList: unknown): { hpPer: number; dmgPer: number } {
  const out = { hpPer: 0, dmgPer: 0 };
  if (!Array.isArray(eqmList)) return out;
  /** ① 数每个套装穿了几件 */
  const count = new Map<number, number>();
  for (const it of eqmList) {
    const baseId = Number((it as { base_id?: unknown })?.base_id ?? 0);
    if (baseId <= 0) continue;
    const suitId = Number(data.record<{ suit_id?: unknown }>('hero_eqm_data', 'suitMap', baseId)?.suit_id ?? 0);
    if (suitId > 0) count.set(suitId, (count.get(suitId) ?? 0) + 1);
  }
  if (count.size === 0) return out;
  /** ② 达到件数档位就加 */
  for (const row of data.records<Record<string, unknown>>('hero_eqm_data', 'suitAttr')) {
    const suitId = Number(row.suit_id ?? 0);
    const need = Number(row.num ?? 0);
    if (suitId <= 0 || need <= 0) continue;
    if ((count.get(suitId) ?? 0) < need) continue;
    const attr = (row.attr ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(attr)) {
      const per = Number(v) || 0;
      if (k === '51') out.hpPer += per;
      else if (k === '53') out.dmgPer += per;
    }
  }
  return out;
}
/* ------------------------------------------------------------------ */
/* 神兵（hero_weapon_data）                                            */
/* ------------------------------------------------------------------ */

/**
 * 神兵属性 = 道具基础 `attr` + 强化 `strengthen[lev].attr`。
 *
 * 配置依据（`hero_weapon_data`）：
 * - `base_info`：`{weapon_id, need_star}` —— 每个武将的专属神兵（就是 `item_data` 里 group=11 的道具）
 * - `strengthen`：101 行，`{num, attr, loss, back}`，`attr` 是**逐级递增的绝对值**（不是累计）
 *   ⇒ 直接取该等级那一行，**不要累加前面的等级**（`+100` 就是 `{11:224300,...}` 这一行）
 * - `strengthen_talent` / `talent_info`：+5/+25 之类的**特效**（描述性，非属性）—— 未接
 *
 * 未强化（`lev = 0`）时 `attr` 是空串 ⇒ 什么都不加。
 */
/** 合并多份 flat 属性表（属性 id -> 值）；用于把神器/军团活跃等**全队**加成并成一份 extraFlat */
export function mergeFlat(...maps: (Record<string, number> | undefined | null)[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of maps) {
    if (!m) continue;
    for (const [k, v] of Object.entries(m)) {
      const val = Number(v) || 0;
      if (val !== 0) out[k] = (out[k] ?? 0) + val;
    }
  }
  return out;
}

export function weaponAttrOf(data: GameData, weaponList: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!Array.isArray(weaponList) || weaponList.length === 0) return out;
  /**
   * ★ 只有 `hero_weapon_data#base_info` 里登记过的 `weapon_id` 才算**真神兵**，
   *   才允许吃 `strengthen` 强化属性 —— 否则随便往 `weapon_list` 塞一件普通道具
   *   就能白拿 +100 的 22 万属性（`weaponFcTest` 第 ③ 组抓到的就是这个漏洞）。
   */
  const realWeapons = new Set(
    data
      .records<Record<string, unknown>>('hero_weapon_data', 'base_info')
      .map((r) => Number(r.weapon_id ?? 0))
      .filter((n) => n > 0)
  );
  const merge = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const val = Number(v);
      if (!Number.isFinite(val) || val === 0) continue;
      out[k] = (out[k] ?? 0) + val;
    }
  };
  for (const it of weaponList) {
    const baseId = Number((it as { base_id?: unknown })?.base_id ?? 0);
    if (!baseId) continue;
    /** ① 神兵本体属性（与装备同源：`item_data#get_data[base_id].attr`） */
    merge(data.findRecord<{ attr?: unknown }>('item_data', baseId, ['get_data'])?.attr);
    /** ② 强化属性 —— **只有真神兵才吃**；等级取 `weapon_list[i].lev`（缺省 0 = 未强化） */
    if (!realWeapons.has(baseId)) continue;
    const lev = Math.max(0, Number((it as { lev?: unknown })?.lev ?? 0) || 0);
    if (lev <= 0) continue;
    const row = data.record<{ attr?: unknown }>('hero_weapon_data', 'strengthen', lev);
    merge(row?.attr);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 国家队加成（halo = 阵法）                                            */
/* ------------------------------------------------------------------ */

/** `EmbattleConst.EbHaloType`（偏移 ~78070）—— 返回值就是 halo 表的 id */
export const EbHaloType = {
  none: 0,
  /** 1 三分天下 */
  san: 1,
  /** 2 统率三军 */
  tong: 2,
  /** 3 当世英雄 */
  dang: 3,
  /** 4 名扬四海 */
  ming: 4,
  /** 5 安平五路 */
  an: 5,
  /** 6 一统三国 */
  yi: 6,
} as const;

/** `EmbattleConst.MATRIX_MAX_COUNT = 6`（偏移 ~78056）—— 上阵 6 个位置 */
export const MATRIX_MAX_COUNT = 6;

/** `ComCt.ECountryType`（偏移 ~78953）—— realm 5 = 魔（不计入四大国家） */
export const ECountryType = { none: 0, wei: 1, shu: 2, wu: 3, qun: 4, mo: 5 } as const;

/**
 * 计算当前上阵武将触发的**阵法（halo）id** —— 客户端 `EmbattleCtrl.getMatrixHaloType`
 * 的**逐字搬运**（beautified 偏移 ~10326）:
 *
 * ```js
 * e.prototype.getMatrixHaloType = function (t) {          // t = 上阵武将的 baseId 数组
 *   var e = EmbattleConst.EbHaloType.none;
 *   if (t.length >= EmbattleConst.MATRIX_MAX_COUNT / 2) {  // ★ 少于 3 人一律 none
 *     for (var i = 0, s = 0, r = 0, n = 0, o = 0, a = GlobalCtrl.gInst(), l = 0; l < t.length; l++) {
 *       var h = t[l], p = a.getHeroCountry(h);
 *       p == ComCt.ECountryType.wei ? i++ : p == ComCt.ECountryType.shu ? s++
 *         : p == ComCt.ECountryType.wu ? r++ : p == ComCt.ECountryType.qun ? n++ : p == ComCt.ECountryType.mo && o++
 *     }
 *     var d = [i, s, r, n];                 // ★ 只放四大国家，魔单独算
 *     d.sort(this.commax);                  // commax = (a,b) => b > a ? 1 : a > b ? -1 : 0 —— 即降序
 *     for (var c = 0; o > c; c++) d[0]++;   // ★ 魔将补进"最多的那个国家"
 *     for (var u = 0, m = 0, g = d[0], f = 0, y = d; f < y.length; f++) {
 *       var v = y[f];
 *       3 == v ? u++ : 2 == v && m++
 *     }
 *     2 == u ? e = EbHaloType.dang : 3 == m ? e = EbHaloType.san : g == MATRIX_MAX_COUNT ? e = EbHaloType.yi
 *       : 3 == g ? e = EbHaloType.tong : 4 == g ? e = EbHaloType.ming : 5 == g && (e = EbHaloType.an)
 *   }
 *   return e
 * }
 * ```
 *
 * ★ 优先级链是**三目运算**，所以是「取满足条件的**第一条**」，**不是叠加**：
 *   `当世英雄(3#3)` → `三分天下(2#2#2)` → `一统三国(6)` → `统率三军(3)` → `名扬四海(4)` → `安平五路(5)`。
 *
 * `getHeroCountry(baseId)` 就是 `hero_data#heroBase[baseId].realm`（偏移 ~79036），
 * 所以调用方传 baseId 或已解析好的 realm 数组都行（见下 `haloBonus` 的两种入口）。
 */
export function getMatrixHaloType(realms: number[]): number {
  let type: number = EbHaloType.none;
  if (realms.length >= MATRIX_MAX_COUNT / 2) {
    let wei = 0;
    let shu = 0;
    let wu = 0;
    let qun = 0;
    let mo = 0;
    for (const p of realms) {
      if (p === ECountryType.wei) wei++;
      else if (p === ECountryType.shu) shu++;
      else if (p === ECountryType.wu) wu++;
      else if (p === ECountryType.qun) qun++;
      else if (p === ECountryType.mo) mo++;
    }
    /** 客户端 `d.sort(this.commax)` = 降序 */
    const d = [wei, shu, wu, qun].sort((a, b) => (b > a ? 1 : a > b ? -1 : 0));
    for (let c = 0; c < mo; c++) d[0]++;
    let three = 0;
    let two = 0;
    const top = d[0];
    for (const v of d) {
      if (v === 3) three++;
      else if (v === 2) two++;
    }
    if (three === 2) type = EbHaloType.dang;
    else if (two === 3) type = EbHaloType.san;
    else if (top === MATRIX_MAX_COUNT) type = EbHaloType.yi;
    else if (top === 3) type = EbHaloType.tong;
    else if (top === 4) type = EbHaloType.ming;
    else if (top === 5) type = EbHaloType.an;
  }
  return type;
}

/** 一条 halo 的加成（万分比，与客户端 `gHAttrSum` 的 per 同口径） */
export interface HaloBonus {
  /** halo 表 id（= 客户端 `getMatrixHaloType` 的返回值，可直接填给 12064 的 `halo_id`） */
  id: number;
  name: string;
  /** 生命百分比，万分比（9% ⇒ 900） */
  hpPer: number;
  /** 攻击百分比，万分比（6% ⇒ 600） */
  dmgPer: number;
  /** 伤害减免百分比，万分比（5% ⇒ 500）。★ 权重为 0，只进战斗、**不进战力** */
  dmgReducePer: number;
  /** `buff_desc` 原文，方便日志/展示 */
  buffDesc: string;
}

/**
 * 解析 halo 表的 `buff_desc` → 万分比。
 *
 * 配置原文（`hero_data#halo`，6 条）长这样:
 * ```
 * "生命+9%   攻击+6%"
 * "生命+30%   攻击+20%   伤害减免+10%"
 * ```
 * ⇒ `生命` = 属性 11 (hp_max)、`攻击` = 属性 13 (dmg)、`伤害减免` = 属性 23 (dmg_reduce)。
 */
export function parseBuffDesc(buffDesc: string): { hpPer: number; dmgPer: number; dmgReducePer: number } {
  const grab = (label: string): number => {
    const m = new RegExp(`${label}\\+(\\d+(?:\\.\\d+)?)%`).exec(buffDesc);
    /** 配置是整数百分比 ⇒ ×100 得万分比 */
    return m ? Math.round(Number(m[1]) * 100) : 0;
  };
  return { hpPer: grab('生命'), dmgPer: grab('攻击'), dmgReducePer: grab('伤害减免') };
}

/**
 * 当前上阵阵容触发的 halo 加成（没有触发返回 `null`）。
 *
 * @param data   配置
 * @param realms 上阵武将的 `heroBase[baseId].realm` 数组（顺序无关）
 *
 * ★ 加成**加给全体上阵武将**（配置 `desc`：「上阵同国家的 3 名武将，**全体上阵武将**
 *   可获得强大的属性加成：」）⇒ 调用方对**每个**上阵武将都传同一个 `HaloBonus`。
 */
export function haloBonus(data: GameData, realms: number[]): HaloBonus | null {
  const id = getMatrixHaloType(realms);
  if (!id) return null;
  const row = data.record<{ id?: unknown; name?: unknown; buff_desc?: unknown }>('hero_data', 'halo', id);
  if (!row) return null;
  const buffDesc = String(row.buff_desc ?? '');
  const per = parseBuffDesc(buffDesc);
  return {
    id: Number(row.id ?? id),
    name: String(row.name ?? ''),
    hpPer: per.hpPer,
    dmgPer: per.dmgPer,
    dmgReducePer: per.dmgReducePer,
    buffDesc,
  };
}

/**
 * 按 {career, star|stage} 两列查表（客户端是线性扫描，这里等价）。
 *
 * ★ 返回整行 —— `careerstar` 行除了 `attr` 还有 **`hp` / `dmg` 两个万分比字段**
 *   （`{career:1,star:6}` ⇒ `hp:3000, dmg:3000`），客户端 `gHAttrSum` 末尾的
 *   `S = u.hp / 1e4` 用的就是它，所以这里必须把整行交出去，不能只留 `attr`。
 */
function careerRow(
  data: GameData,
  sheet: string,
  career: number,
  key: number
): { attr?: unknown; hp?: unknown; dmg?: unknown } | undefined {
  const field = sheet === 'careerstar' ? 'star' : 'stage';
  for (const row of data.records<Record<string, unknown>>('hero_data', sheet)) {
    if (Number(row.career) === career && Number(row[field]) === key) {
      return row as { attr?: unknown; hp?: unknown; dmg?: unknown };
    }
  }
  return undefined;
}

/** 属性 Map -> 排序后的 [{key,value}]（客户端按 ATTR_POS_INDEX 排序，这里按 key 升序） */
export function attrMapToList(map: Map<number, number>): { key: number; value: number }[] {
  return [...map.entries()].map(([key, value]) => ({ key, value })).sort((a, b) => a.key - b.key);
}

/** 单武将战力 = 客户端 getFighting2(gHAttrSum(...)) */
/**
 * **符文固定战力**（`hero_rune_data`）：
 * - 佩戴符文 `hero.rune_id` → `#2[rune_id].fight`（例 120000）；
 * - 每颗符石 `hero.soul_list[].soul_base_id` → `#5[soul_base_id].power`（例 15000）；
 * - 图鉴不属于佩戴者，按玩家已激活列表走 runeHandbookOf。
 *
 * 这些是配置里**直给的固定战力**（不是属性），所以走 fcBonus 通道加到属性 fc 上。
 */
/**
 * **玉石属性**：`{ flat, hpPer, dmgPer, fcBonus }`。
 *
 * 每件玉石 `{base_id = item_id, exattr}`：
 * 1. **星级**取 `exattr[ysLev=7]`（无则退回顶层 `lev`）→ 查
 *    `hero_jade_data#hero_jade_data[item_id*100 + 星]`：`fc` 是配置直给战力，
 *    `attr` 里 `53` 是**万分比攻击**（400 = +4%）、`51` 是万分比生命 ⇒ 这两条走 per，其余走 flat。
 * 2. ★★ **洗炼属性**（2026-10-05 补）：`exattr[ysAttr1..5 = 20..24]` 里存的**不是数值**，
 *    而是**属性池 id 1..10**；真实属性要拿提炼等级 `ysTlLev(15)` 一起查
 *    `hero_jade_data#"13"[100000 + 100*tlLev + id].attr`（提炼越高同一条属性数值越大）。
 *    —— 这一块原来**完全没算**，是玉石战力偏低的主因（见 `docs/re/jade-protocols.md` §8.3）。
 */
export function jadeAttrOf(
  data: GameData,
  jadeList: unknown
): { flat: Record<string, number>; hpPer: number; dmgPer: number; fcBonus: number } {
  const flat: Record<string, number> = {};
  let hpPer = 0;
  let dmgPer = 0;
  let fcBonus = 0;

  /** 把 `{"53":400}` 这种配置属性并进结果（51/53 走 per，其余走 flat） */
  const mergeAttr = (attr: Record<string, unknown>): void => {
    for (const [k, v] of Object.entries(attr)) {
      const val = Number(v) || 0;
      if (val === 0) continue;
      if (k === '51') hpPer += val;
      else if (k === '53') dmgPer += val;
      else flat[k] = (flat[k] ?? 0) + val;
    }
  };

  const list = Array.isArray(jadeList) ? (jadeList as { base_id?: unknown; lev?: unknown; exattr?: unknown }[]) : [];
  for (const it of list) {
    const itemId = Number(it?.base_id ?? 0) || 0;
    if (itemId <= 0) continue;
    /** ★ `exattr[7]` 才是权威星级；顶层 `lev` 只是早期 GM/存档的残留口径 */
    const star = Math.max(0, exAttrOf(it?.exattr, 7) || Number(it?.lev ?? 0) || 0);
    const tlLev = Math.max(0, exAttrOf(it?.exattr, 15));
    const row = data.record<{ fc?: unknown; attr?: unknown }>('hero_jade_data', 'hero_jade_data', itemId * 100 + star);
    if (!row) continue;
    fcBonus += Number(row.fc ?? 0) || 0;
    mergeAttr((row.attr ?? {}) as Record<string, unknown>);
    /** ★★ 洗炼属性：`exattr[20..24]` 的值是池 id，要按提炼等级反查 */
    for (let t = 20; t <= 24; t++) {
      const poolId = exAttrOf(it?.exattr, t);
      if (poolId <= 0) continue;
      const pool = data.record<{ attr?: unknown }>('hero_jade_data', '13', 100000 + 100 * tlLev + poolId);
      if (pool?.attr) mergeAttr(pool.attr as Record<string, unknown>);
    }
  }
  return { flat, hpPer, dmgPer, fcBonus };
}

/**
 * 读一条 `exattr` 的值（等价客户端 `bagCtrl.getExattrVByK`：找第一个 type 相同的条目，缺省 0）。
 *
 * ⚠️ 写成 `fighting.ts` 的本地函数而**不是** import `item.ts`，是为了避免
 *    `item.ts -> ... -> fighting.ts` 的循环依赖（这个文件被几乎所有模块 import）。
 */
export function exAttrOf(exattr: unknown, type: number): number {
  if (!Array.isArray(exattr)) return 0;
  for (const e of exattr) {
    if (e && typeof e === 'object' && Number((e as { type?: unknown }).type) === Number(type)) {
      return Number((e as { value?: unknown }).value) || 0;
    }
  }
  return 0;
}

/**
 * **武将时装（皮肤）属性**（2026-10-05 新增）。
 *
 * 口径：`hero.skin_id` → `hero_skin_data#skin[{hero_id, skin_id}].item_id`
 * → `item_data[item_id].attr`（例：「时空绅士」= `{51:200,53:200,79:200}`，
 * 即 生命+2% / 攻击+2% / 闪避+2%，与配置的 `att_txt` 文案逐字一致）。
 * 51/53 是**万分比** ⇒ 走 per 通道；其余按绝对值加。
 * `skin_id = 0`（默认外观）在配置里没有 `item_id` ⇒ 不加属性 ✓。
 */
export function skinAttrOf(
  data: GameData,
  hero: { base_id?: unknown; skin_id?: unknown }
): { flat: Record<string, number>; hpPer: number; dmgPer: number } {
  const flat: Record<string, number> = {};
  let hpPer = 0;
  let dmgPer = 0;
  const skinId = Math.trunc(Number(hero?.skin_id ?? 0)) || 0;
  const heroBaseId = Math.trunc(Number(hero?.base_id ?? 0)) || 0;
  if (skinId <= 0 || heroBaseId <= 0) return { flat, hpPer, dmgPer };
  const row = data
    .records<{ hero_id?: unknown; skin_id?: unknown; item_id?: unknown }>('hero_skin_data', 'skin')
    .find((r) => Number(r.hero_id) === heroBaseId && Number(r.skin_id) === skinId);
  const itemId = Math.trunc(Number(row?.item_id ?? 0)) || 0;
  if (itemId <= 0) return { flat, hpPer, dmgPer };
  const attr = (data.record<{ attr?: unknown }>('item_data', 'get_data', itemId)?.attr ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(attr)) {
    const val = Number(v) || 0;
    if (val === 0) continue;
    if (k === '51') hpPer += val;
    else if (k === '53') dmgPer += val;
    else flat[k] = (flat[k] ?? 0) + val;
  }
  return { flat, hpPer, dmgPer };
}

/**
 * ★★ **英魂属性 + 固定战力**（`20090/20091`，2026-10-05 新增）。
 *
 * 口径与客户端 `heroSoulUpCfg(career, soul_lev)`（@81770-81773）+ `getSoulPreviewData`
 * 一致：`hero_brave_soul_data#soul_str[career*1000 + brave_soul_lev]` 的
 * `attr`（绝对值/万分比）与 `power`（固定战力）。
 *
 * - `brave_soul_status !== 1`（未激活）⇒ 什么都不加（`attr = {}`、`power = 0`）；
 * - **按 `career` 分行**（1/2/3/4 各自一套，与武将 base_id 无关）；
 * - `power` 是**配置直给**的战力，不进属性表。
 */
export function soulAttrOf(
  data: GameData,
  hero: { career?: unknown; brave_soul_status?: unknown; brave_soul_lev?: unknown }
): { flat: Record<string, number>; power: number } {
  const flat: Record<string, number> = {};
  if (Math.trunc(Number(hero?.brave_soul_status ?? 0)) !== 1) return { flat, power: 0 };
  const career = Math.trunc(Number(hero?.career ?? 0)) || 0;
  const lev = Math.max(0, Math.trunc(Number(hero?.brave_soul_lev ?? 0)) || 0);
  if (career <= 0) return { flat, power: 0 };
  const row = data.record<{ attr?: unknown; power?: unknown }>(
    'hero_brave_soul_data',
    'soul_str',
    career * 1000 + lev
  );
  if (!row) return { flat, power: 0 };
  const power = Math.max(0, Math.trunc(Number(row.power ?? 0)) || 0);
  if (row.attr && typeof row.attr === 'object') {
    for (const [k, v] of Object.entries(row.attr)) flat[k] = (flat[k] ?? 0) + (Number(v) || 0);
  }
  return { flat, power };
}

/**
 * **战马属性 + 固定战力**（2026-10-05 新增）—— 客户端 `HeroCtrl.gHrsAttr`（@22225-22255）的等价实现。
 *
 * 口径（**不是**简单的"配置 attr 相加"，有一层专属放大）：
 * ```js
 * color = item_data[base_id].color
 * star  = exattr[hrsStar=10] , stage = exattr[hrsStg=14] , lev = exattr[hrsLv=9]
 * starRow = hero_horse_star [color*1000 + star*100 + stage]      // 有 fc / attr / attr_per_1 / attr_per_2
 * l = starRow.attr_per_1/1e4 + 1      （生命/攻击 用这个放大）
 * h = starRow.attr_per_2/1e4 + 1      （其它属性 用这个放大）
 * for (k,v) in hero_horse_lev_attr[color*1000 + lev].attr:
 *   k == 13(攻击) || k == 11(生命) ? value = floor((v + starRow.attr[k]) * l)
 *                                  : value = floor(v * h)
 * ```
 * 另外 `starRow.fc` 是配置直给的固定战力（走 fcBonus 通道）。
 * ⚠️ 客户端**只遍历 `lev_attr` 的键**：星级的 `attr` 只对"等级表里也有"的属性生效。
 */
export function horseAttrOf(
  data: GameData,
  horseList: unknown
): { flat: Record<string, number>; fcBonus: number } {
  const flat: Record<string, number> = {};
  let fcBonus = 0;
  const list = Array.isArray(horseList)
    ? (horseList as { base_id?: unknown; exattr?: unknown }[])
    : [];
  for (const it of list) {
    const baseId = Number(it?.base_id ?? 0) || 0;
    if (baseId <= 0) continue;
    const color = Math.trunc(Number(data.record<{ color?: unknown }>('item_data', 'get_data', baseId)?.color ?? 0));
    if (color <= 0) continue;
    const star = Math.max(0, exAttrOf(it?.exattr, 10));
    const stage = Math.max(0, exAttrOf(it?.exattr, 14));
    const lev = Math.max(0, exAttrOf(it?.exattr, 9));
    const starRow = data.record<{ fc?: unknown; attr?: unknown; attr_per_1?: unknown; attr_per_2?: unknown }>(
      'hero_horse_data',
      'hero_horse_star',
      color * 1000 + star * 100 + stage
    );
    const levRow = data.record<{ attr?: unknown }>('hero_horse_data', 'hero_horse_lev_attr', color * 1000 + lev);
    if (!starRow && !levRow) continue;
    fcBonus += Number(starRow?.fc ?? 0) || 0;
    const per1 = starRow?.attr_per_1;
    const per2 = starRow?.attr_per_2;
    const mulHpDmg = 1 + (per1 === '' || per1 === undefined ? 0 : (Number(per1) || 0) / 1e4);
    const mulOther = 1 + (per2 === '' || per2 === undefined ? 0 : (Number(per2) || 0) / 1e4);
    const starAttr = (starRow?.attr ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries((levRow?.attr ?? {}) as Record<string, unknown>)) {
      const levVal = Number(v) || 0;
      const key = Number(k);
      let value: number;
      if (key === 13 || key === 11) {
        value = Math.floor((levVal + (Number(starAttr[k]) || 0)) * mulHpDmg);
      } else {
        value = Math.floor(levVal * mulOther);
      }
      if (value === 0) continue;
      flat[k] = (flat[k] ?? 0) + value;
    }
  }
  return { flat, fcBonus };
}

/**
 * **锦囊属性 + 战力**：`{ flat, hpPer, dmgPer, fcBonus }`（2026-10-05 补全）。
 *
 * 每件已穿戴锦囊贡献三块：
 * 1. `hero_jinnang_data#infoBase[base_id].fc` —— 锦囊本体固定战力（7200 ~ 216000）；
 * 2. **洗炼属性** `exattr[spSilkAtt1/2 = 36/37]` —— 值是 `#spSilkAttr` 的**键 1..16**，
 *    查出来是 `{53:600}` / `{11:120000}` 这类属性（51/53 走 per，其余走 flat）。
 *    依据：客户端 `gCzDt` @23818-23831（`gSpSilkAtt(a)` → `spSilkAttr[a].attr`）。
 * 3. **锦囊技能战力** `exattr[silkSkll1/2 = 34/35]` —— 值是 `#skillCfg` 的**键**（如 `1012`），
 *    其 `fc` = 36000（1 级技能）/ 144000（2 级技能）。
 *    依据：`gSilkSkill(a)` → `gSilkSkillCfg()[a]`（@23784-23790），`skillCfg.fc` 见配置表。
 *
 * ⚠️ 这里读的 exattr 值都是**配置键**，不是属性数值 —— 当数值用会算错一个数量级。
 */
export function jinnangAttrOf(
  data: GameData,
  jinnangList: unknown,
  hero?: { base_id?: number; lev?: number }
): { flat: Record<string, number>; hpPer: number; dmgPer: number; fcBonus: number } {
  const flat: Record<string, number> = {};
  let hpPer = 0;
  let dmgPer = 0;
  let fcBonus = 0;
  const list = Array.isArray(jinnangList) ? (jinnangList as { base_id?: unknown; exattr?: unknown }[]) : [];
  for (const it of list) {
    const bid = Number(it?.base_id ?? 0) || 0;
    if (bid > 0) {
      const info = data.record<{ fc?: unknown }>('hero_jinnang_data', 'infoBase', bid);
      fcBonus += Number(info?.fc ?? 0) || 0;
    }
    /** ② 洗炼出的特殊属性（36/37 → `#spSilkAttr[键].attr`） */
    for (const type of [36, 37]) {
      const key = exAttrOf(it?.exattr, type);
      if (key <= 0) continue;
      const attr = (data.record<{ attr?: unknown }>('hero_jinnang_data', 'spSilkAttr', key)?.attr ?? null) as
        | Record<string, unknown>
        | null;
      if (!attr) continue;
      for (const [k, v] of Object.entries(attr)) {
        const val = Number(v) || 0;
        if (val === 0) continue;
        if (k === '51') hpPer += val;
        else if (k === '53') dmgPer += val;
        else flat[k] = (flat[k] ?? 0) + val;
      }
    }
    /** ③ 锦囊技能战力（34/35 → `#skillCfg[键].fc`） */
    for (const type of [34, 35]) {
      const key = exAttrOf(it?.exattr, type);
      if (key <= 0) continue;
      const row = data.record<{ fc?: unknown }>('hero_jinnang_data', 'skillCfg', key);
      fcBonus += Number(row?.fc ?? 0) || 0;
    }
  }
  const skills = silkEffectsOf(data, list, hero?.base_id, hero?.lev);
  for (const [key, value] of Object.entries(skills.flat)) flat[key] = (flat[key] ?? 0) + value;
  hpPer += skills.hpPer; dmgPer += skills.dmgPer;
  return { flat, hpPer, dmgPer, fcBonus };
}

/** **锦囊固定战力**（本体 `infoBase.fc` + 已洗炼技能 `skillCfg.fc`） */
export function jinnangFcBonusOf(data: GameData, jinnangList: unknown): number {
  return jinnangAttrOf(data, jinnangList).fcBonus;
}

/**
 * 武将的**配置直给固定战力**（符文 + 玉石 + 锦囊）。
 *
 * 这些系统的战力写在配置的 `fight`/`power`/`fc` 字段里（不是属性权重），
 * 所以统一走这条通道加到属性 fc 上。
 */
export function extraFcBonusOf(
  data: GameData,
  hero: {
    rune_id?: unknown;
    soul_list?: unknown;
    jade_list?: unknown;
    jinnang_list?: unknown;
    horse_list?: unknown;
    /** ★ 英魂（`20090/20091`）：`soul_str.power` 是固定战力 */
    career?: unknown;
    brave_soul_status?: unknown;
    brave_soul_lev?: unknown;
  }
): number {
  return (
    runeFcBonusOf(data, hero) +
    jadeAttrOf(data, hero.jade_list).fcBonus +
    jinnangAttrOf(data, hero.jinnang_list).fcBonus +
    horseAttrOf(data, hero.horse_list).fcBonus +
    soulAttrOf(data, hero).power
  );
}

export function runeFcBonusOf(data: GameData, hero: { rune_id?: unknown; soul_list?: unknown }): number {
  return runeAttrOf(data, hero).fcBonus;
}

/** Read only valid equipped rune/soul rows. Attribute and fixed-power paths use
 * the same slots; malformed legacy entries cannot earn one without the other.
 * This does not activate books or rewrite the saved equipment/inventory. */
export function runeAttrOf(data: GameData, hero: { rune_id?: unknown; soul_list?: unknown }): {
  flat: Record<string, number>; hpPer: number; dmgPer: number; fcBonus: number;
} {
  const result = { flat: {} as Record<string, number>, hpPer: 0, dmgPer: 0, fcBonus: 0 };
  const savedId = (raw: unknown): number => {
    if (typeof raw !== 'number' && typeof raw !== 'string') return 0;
    const n = Number(raw);return Number.isSafeInteger(n) && n > 0 ? n : 0;
  };
  const runeId = savedId(hero.rune_id);
  if (!runeId) return result;
  const rune = data.record<{ attr?: unknown; fight?: unknown; pos_realm_cond?: unknown }>('hero_rune_data', '2', runeId);
  if (!rune) return result;
  const add = (attr: unknown, power: unknown) => {
    const fc = Number(power);if (Number.isFinite(fc) && fc > 0) result.fcBonus += fc;
    if (!attr || typeof attr !== 'object' || Array.isArray(attr)) return;
    for (const [key, raw] of Object.entries(attr)) {
      const id = savedId(key), value = Number(raw);
      if (!id || !Number.isFinite(value) || value === 0) continue;
      result.flat[key] = (result.flat[key] ?? 0) + value;
      if (id === 51) result.hpPer += value;
      if (id === 53) result.dmgPer += value;
    }
  };
  add(rune.attr, rune.fight);
  if (typeof rune.pos_realm_cond !== 'string' || !rune.pos_realm_cond.trim()) return result;
  const slots = rune.pos_realm_cond.split(',').slice(0, 9).map(v => Number(v.trim()));
  if (slots.some(realm => !Number.isInteger(realm) || realm < 0 || realm > 4)) return result;
  const usedPositions = new Set<number>(), usedGroups = new Set<number>();
  for (const entry of Array.isArray(hero.soul_list) ? hero.soul_list : []) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const pos = savedId(entry.pos), bid = savedId(entry.soul_base_id);
    if (!pos || pos > slots.length || !bid || usedPositions.has(pos)) continue;
    const soul = data.record<{ attr?: unknown; power?: unknown; group?: unknown; realm?: unknown }>('hero_rune_data', '5', bid);
    if (!soul) continue;
    const group = savedId(soul.group), realm = savedId(soul.realm);
    if (!group || usedGroups.has(group) || realm > 4 || !realm || (slots[pos - 1] !== 0 && slots[pos - 1] !== realm)) continue;
    usedPositions.add(pos);usedGroups.add(group);add(soul.attr, soul.power);
  }
  return result;
}

/** Permanent player-level rune books; ownership/wearing alone never activates one. */
export function runeHandbookOf(data: GameData, player: Pick<Player,'get'> & Partial<Pick<Player,'read'>>): { flat: Record<string,number>; fcBonus: number } {
  // Keep the existing save shape without importing the separately developed rune module.
  const save=typeof player.read==='function'?player.read<{runes?:unknown;books?:unknown}>('rune'):
    player.get<{runes?:unknown;books?:unknown}>('rune',()=>({runes:[],books:[]}));
  const ids=new Set((Array.isArray(save?.books)?save.books:[])
    .filter(value=>typeof value==='number'||typeof value==='string').map(Number).filter(id=>Number.isInteger(id)&&id>0));
  const flat:Record<string,number>={};let fcBonus=0;
  for(const id of ids) {
    const book=data.record<{attr?:Record<string,unknown>;power?:unknown}>('hero_rune_data','4',id);
    if(!book)continue;
    const power=Number(book.power);if(Number.isFinite(power)&&power>0)fcBonus+=power;
    for(const [key,raw]of Object.entries(book.attr ?? {})) {
      const value=Number(raw);if(Number.isFinite(value)&&value!==0)flat[key]=(flat[key] ?? 0)+value;
    }
  }
  return {flat,fcBonus};
}

/**
 * 武将战力 = 属性权重算出来的 fc **+ 配置直给的固定战力**（符文等）。
 *
 * 客户端只认服务端下发的 `fc`（`R20000/R20001`），所以这里必须把两部分都算进去，
 * 与 `computeFightCapacity`（主城总战力）保持同一口径。
 */
export function heroFightCapacity(data: GameData, hero: HeroAttrInput, base: HeroBaseLike | undefined): number {
  return heroFightCapacityFromAttributes(data, hero, base, attrMapToList(heroAttrs(data, hero, base)));
}

/** Reuse the exact attributes already calculated for the same native hero row. */
export function heroFightCapacityFromAttributes(data: GameData, hero: HeroAttrInput, base: HeroBaseLike | undefined, attrs: ReturnType<typeof attrMapToList>): number {
  const byAttr = fightCapacity(attrs);
  /** ★ 配置直给的固定战力（符文 / 玉石 / 锦囊 / 战马 / **英魂 `soul_str.power`** 都走这里） */
  const bonus = extraFcBonusOf(data, {
    ...(hero as Record<string, unknown>),
    /** 英魂按 `career` 分行，这里把 base 里的 career 一并传下去 */
    career: Number((base as { career?: unknown } | undefined)?.career ?? 0),
  });
  /** ★ 调用方算好的固定战力（兵法等需要玩家存档的系统） */
  const callerBonus = Number(hero.extraFcBonus ?? 0) || 0;
  return byAttr + bonus + callerBonus;
}

/**
 * 武将等级上限 —— `hero_data.lev_limit` 表，键是 `{star, stage, wake_lev}` 三列，值是 `lev_limit`。
 *
 * 客户端 `HeroCtrl.gHLevLimit(star, stage, wakeLev)` 用的是同一张表（同样是三列全等匹配）：
 * 等级到顶后客户端的「升级」按钮会消失、换成「升阶」按钮（录屏已确认），所以服务端必须用
 * 同一个上限拦截升级请求，否则会出现"客户端只能升阶、服务端却还能升级"的错位。
 *
 * v1.01.92 的表只覆盖 star 4/5 × stage 0..6（30/40/50/60/80/100/145）；
 * 表里查不到时返回 0 = 不限制（与客户端拿到 null 时的宽松行为一致）。
 */
/**
 * 武将等级上限 = `hero_data#lev_limit[{star, stage, wake_lev}].lev_limit`。
 *
 * ## ★★★ 只用 `lev_limit`，**不要**取 `min(lev_limit, star_lev_limit)`（2026-10 撤回）
 *
 * 我曾经以为 `star_lev_limit` 是硬上限而改成取两者最小值 —— **错了，已撤回**。
 *
 * 依据（客户端源码）：
 * ```js
 * var r = this.gHLevLimit(s.star, s.curStage);   // 返回整行
 * s.lev = r.lev_limit;                           // ★ 等级上限就是 lev_limit
 * ```
 * `star_lev_limit` 只在**另一个界面**用（升星结果页的 `key=888` 那一行），
 * 而且那里用的是 `star_lev_limit`（`d.cur_value = n.star_lev_limit`）——
 * **两个字段各有各的用途，不能混**。
 *
 * 实测证据（用户报「升星后等级上限反而降低」）：
 * ```
 * 4 星武将升级面板显示：等级上限 100 » 80      ← 取 min 后 4 星被压到 80
 * ```
 * 而配置是 `4 星 stage0 → lev_limit=30 … stage6 → 145`，
 * 配合 `stage = min(star, 6)`，4 星满破就该是 **145**。
 *
 * 表里查不到时返回 0 = 不限制（与客户端拿到 null 时的宽松行为一致）。
 */
export function heroLevelLimit(
  data: GameData,
  hero: { star?: unknown; stage?: unknown; wake_lev?: unknown }
): number {
  const star = Math.max(1, Number(hero.star) || 1);
  const stage = Math.max(0, Number(hero.stage) || 0);
  const wake = Math.max(0, Number(hero.wake_lev) || 0);
  for (const row of data.records<Record<string, unknown>>('hero_data', 'lev_limit')) {
    if (Number(row.star) === star && Number(row.stage) === stage && Number(row.wake_lev ?? 0) === wake) {
      /** ★ 只取 `lev_limit`（见上面的撤回说明） */
      return Number(row.lev_limit) || 0;
    }
  }
  return 0;
}

function toNum(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
