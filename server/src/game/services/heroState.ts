/** heroState: extracted domain helpers; protocol registration stays in modules/hero.ts. */
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { haloBonus } from './fighting.ts';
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
  for (const heroId of Object.values(pos)) {
    const h = extraHeroes.find(h => h.id === toNum(heroId)) ?? findHero(player, toNum(heroId));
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
