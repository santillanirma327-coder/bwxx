/** heroState: extracted domain helpers; protocol registration stays in modules/hero.ts. */
import type { Player } from '../player.ts';
import { vipLevelReadOnly } from './vipAttributes.ts';
import type { GameData } from '../../data/configLoader.ts';
import { haloBonus } from './fighting.ts';
import { assertHeroProgressState } from './heroProgressValidation.ts';
import { readHeroCapacityState } from './heroCapacityState.ts';
import type { HaloBonus } from './fighting.ts';


export interface EquipEntry {
  id: number;
  base_id: number;
  pos: number;
  bind?: number;
  star?: number;
  /**
   * ★ 强化等级（**神兵 / 装备通用**，缺省 0 = 未强化）。
   *
   * 神兵的强化属性在 `hero_weapon_data#strengthen[lev].attr`：
   * `+1 → 280/42/14/14`、`+25 → 12800/1920/640/640`、**`+100 → 224300/33645/11215/11215`**。
   * 客户端同源（`m_heroWeaponStrengthenConfig = t.strengthen`，`main.beautified.js:81494`）。
   */
  lev?: number;
  exattr?: { type: number; target: number; value: number; desc: string }[];
}

export interface HeroEntity {
  id: number;
  /** Reciprocal peer ID for native dimensional-hero links; absent in legacy unlinked saves. */
  link_id?: number;
  base_id: number;
  lev: number;
  star: number;
  exp: number;
  stage: number;
  skin_id: number;
  wake_lev: number;
  lock_status: number;
  replace_status: number;
  arena_status: number;
  field_list: { type: number }[];
  eqm_list: EquipEntry[];
  weapon_list: EquipEntry[];
  jinnang_list: EquipEntry[];
  seal_list: EquipEntry[];
  jade_list: EquipEntry[];
  horse_list: EquipEntry[];
  dragon_eqm_list: EquipEntry[];
  tactics_list: { pos: number; base_id: number }[];
  soul_list: { pos: number; soul_base_id: number }[];
  dragon_seal_list: { pos: number; dragon_seal_lev: number; dragon_destiny_lev: number }[];
  /**
   * 佩戴兵符（`hero_rune_data#2`）：attr进入公共武将属性，fight为额外固定战力。
   * 魂石`soul_list`取#5的attr/power，按兵符合法槽位读取；图鉴另按玩家激活列表计算。
   */
  rune_id: number;
  /**
   * ★★ **英魂**（`20090/20091`）—— 2026-10-05 补。
   *
   * - `brave_soul_status`：`0` 未激活 / `1` 已激活（客户端 `heroGetSoulState` 读的就是它）；
   * - `brave_soul_lev`：英魂等级，上限见 `HeroConst.SOULLEVMAX_SGC`（配置 `soul_str` 到 35 级）。
   *
   * 属性/战力来自 `hero_brave_soul_data#soul_str[{career, lev, star}]`
   * （`career*1000 + soul_lev`，见客户端 `heroSoulUpCfg` @81770-81773）。
   */
  brave_soul_status: number;
  brave_soul_lev: number;
}

export interface HeroSave {
  next_id: number;
  heroes: HeroEntity[];
  max_num: number;
  buy_count: number;
}

export function getHeroes(player: Player): HeroSave {
  assertHeroProgressState(player);
  return player.get<HeroSave>('hero', () => ({ next_id: 1, heroes: [], max_num: 100, buy_count: 0 }));
}

export function findHero(player: Player, heroId: number): HeroEntity | undefined {
  return getHeroes(player).heroes.find((h) => h.id === heroId);
}

export function createHero(baseId: number, id: number, lev = 1, star = 1): HeroEntity {
  return {
    id,
    base_id: baseId,
    lev,
    star,
    exp: 0,
    stage: 0,
    skin_id: 0,
    wake_lev: 0,
    lock_status: 0,
    replace_status: 0,
    arena_status: 0,
    field_list: [],
    eqm_list: [],
    weapon_list: [],
    jinnang_list: [],
    seal_list: [],
    jade_list: [],
    horse_list: [],
    dragon_eqm_list: [],
    tactics_list: [],
    soul_list: [],
    dragon_seal_list: [],
    rune_id: 0,
    /** ★ 英魂未激活（`20090` 激活后才是 1） */
    brave_soul_status: 0,
    brave_soul_lev: 0,
  };
}

/** 该武将是否在**主阵容**（`formation.pos`）里上阵 —— halo 只加给上阵武将 */
export function isOnFormation(player: Player, heroId: number): boolean {
  const pos = player.get<{ pos?: Record<string, number> }>('formation', () => ({ pos: {} }))?.pos ?? {};
  return Object.values(pos).some((v) => toNum(v) === heroId);
}

/**
 * 当前主阵容上阵武将触发的 halo（国家队加成）—— 没有触发返回 `null`。
 *
 * ★ 传入的是**上阵武将的 `realm`**（`heroBase[baseId].realm`），因为客户端
 *   `getMatrixHaloType` 内部就是 `GlobalCtrl.getHeroCountry(baseId)` = `heroBase[baseId].realm`。
 * ★ 加成给**全体上阵武将**（同一份 `HaloBonus` 发给每个上阵武将）。
 */
export function currentHalo(player: Player, data: GameData, formation?: Record<string, number>, extraHeroes: HeroEntity[] = []): HaloBonus | null {
  const pos = formation ?? player.get<{ pos?: Record<string, number> }>('formation', () => ({ pos: {} }))?.pos ?? {};
  const realms: number[] = [];
  // Validate lazily once per synchronous projection; explicit external heroes
  // still take precedence and an entirely external team never reads local state.
  let ownHeroes: HeroEntity[] | undefined;
  for (const heroId of Object.values(pos)) {
    const h = extraHeroes.find(h => h.id === toNum(heroId)) ?? (ownHeroes ??= getHeroes(player).heroes).find(h => h.id === toNum(heroId));
    if (!h) continue;
    const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', h.base_id);
    if (!base) continue;
    realms.push(Number(base.realm ?? 0));
  }
  return haloBonus(data, realms);
}

export function toNum(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}



/* ==================== 武将上限（含 VIP 基础容量 + 已购买）==================== */

/**
 * ★★★ 2026-10-29 **从 DSH 分支（另一条线）合流过来** —— 修「玩家再也拿不到新武将」。
 *
 * ## 问题（用户实测截图：武将 `903/770`）
 * 本文件原来把**存档里的 `max_num`** 直接当上限下发（下面就是**改动前**的写法）：
 * ```ts
 * max_num: save.max_num,                       // ← 老存档里是个**陈旧值**
 * if (save.heroes.length >= save.max_num) …    // ← 于是玩家"永远超上限"
 * ```
 * 而 `getHeroes()` 的工厂写死 `max_num: 100`、**完全没看 VIP** ✗
 * ⇒ 老存档里 `max_num` 停在很久以前的值（实测牧冬那份是 **770**），
 *   但他实际有 **903** 个武将 ⇒ 显示 `903/770`（超上限）
 * ⇒ `addHero()` 直接 `return null` ⇒ **玩家抽到新武将也拿不到** ✗
 *
 * ## 正确口径（DSH 分支已修，这里对齐）
 * ```
 * 上限 = VIP 基础容量（`vip_data#2.type='hero_bag_num'` 里 lev ≤ 玩家 VIP 的最大值）
 *      + 已购买格子
 * 已购买 = max(buy_count * 5, max_num - 100)
 *          └ 兼容老存档：老档的 max_num 是 `100 + 已购`，
 *            两边取大 ⇒ **不会让玩家已买的格子缩水** ✓
 * ```
 * 牧冬实例：VIP13 → 基础 **280**；已购 = max(27, 770-100) = **670**
 * ⇒ 上限 = **950** ⇒ `903/950` **未超**，可以继续获得武将 ✓
 */
const BASE_HERO_CAP = 100;


/** 开机注入 `GameData`（`main.ts` 调） */
let capData: { sheet: (n: string, s: string) => Record<string, unknown> } | null = null;

export function initHeroCap(data: { sheet: (n: string, s: string) => Record<string, unknown> }): void {
  capData = data;
}


/**
 * 该玩家当前的武将上限（**VIP 基础容量 + 已购买**）。
 *
 * ⚠️ 凡是"判断/下发武将上限"的地方**一律用这个函数**，
 *   不要再直接用 `save.max_num`（那是老存档的陈旧值）✗
 */
export function heroCapacity(player: Player): number {
  const save = getHeroes(player);
  let vipBase = BASE_HERO_CAP;
  if (capData) {
    try {
      for (const row of Object.values(capData.sheet('vip_data', '2'))) {
        const r = row as { lev?: unknown; type?: unknown; value?: unknown };
        if (String(r.type ?? '') !== 'hero_bag_num') continue;
        const level = Number(r.lev), value = Number(r.value);
        if (!Number.isSafeInteger(level) || level < 0 || level > vipLevelReadOnly(player)) continue;
        if (Number.isSafeInteger(value) && value >= BASE_HERO_CAP) vipBase = Math.max(vipBase, value);
      }
    } catch {
      /* 取不到就退回基础值 */
    }
  }
  // buy_count counts purchases; the native confirmation explicitly offers five spaces each.
  const capacity = readHeroCapacityState(save);
  const bought = Math.max(capacity.buy_count * 5, capacity.max_num - BASE_HERO_CAP);
  return vipBase + Math.max(0, bought);
}
