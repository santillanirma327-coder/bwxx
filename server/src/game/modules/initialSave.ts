/**
 * 新角色初始存档生成。
 *
 * 初始赠送内容全部可在 server/config.json 的 starter 段里改，不写死在代码里：
 *   "starter": { "level": 1, "gold": 0, "items": [{ "base_id": 1000120, "num": 1 }], "heroes": [{ "base_id": 105010 }] }
 */
import type { WorldDeps } from '../world.ts';
import type { StarterHero, StarterItem } from '../../core/config.ts';
import type { HeroEntity, HeroSave } from './hero.ts';
import type { FormationSave } from './formation.ts';
import { createHero } from './hero.ts';
import { attrMapToList, heroAttrs } from '../services/fighting.ts';

export type { HeroEntity, HeroSave, FormationSave };

export interface ItemStack {
  /** 实例 id（背包内唯一） */
  id: number;
  /** 配置表 base_id */
  base_id: number;
  num: number;
  bind: number;
  /**
   * ★ 强化等级（**神兵/装备/玉石/命格**用）。
   *
   * 客户端读的是 `R17001.items[].lev`（`R20000.weapon_list` 的 schema 里**没有** `lev`），
   * 见 `main.beautified.js`：`bagCtrl.gItemData(weapon_list[i])`。
   * 所以神兵的强化等级必须**落在背包道具上**，武将那边只引用它的 `id`。
   */
  lev?: number;
  /**
   * ★★ **道具实例的附加词条**（2026-10-05 加，命格/玉石/锦囊必需）。
   *
   * 客户端背包面板（`R17000/R17001.items[]`）和武将身上的装备条目**共用同一套取数**：
   * ```js
   * this.bagCtrl.getExattrVByK(l.exattr, ComCt.IEquipAttrType.ysLev)   // 玉石等级
   * this.bagCtrl.getExattrVByK(r.exattr, ComCt.IEquipAttrType.mgLev)   // 命格等级
   * ```
   * `type` 用的是客户端 `ComCt.IEquipAttrType`（`main.beautified.js:78945`）：
   * `2 weaponStren / 3 sealStren / 4 sealRefine / 7 ysLev / 8 ysExp / 11 mgLev /
   *  15 ysTlLev / 16 ysTlExp / 17 ysRankNum / 20~24 ysAttr1..5 / 25~29 ysAttr1_t..5_t /
   *  30~37 锦囊技能与特殊属性`。
   *
   * ⚠️ 带 `exattr` 的装备**不能和材料一起堆叠**（每件等级都不一样），
   *    发放时必须走 `item.ts: addEquipItem()` 建**独立实例**。
   */
  exattr?: { type: number; target: number; value: number; desc: string }[];
}

export interface BagSave {
  next_id: number;
  items: ItemStack[];
}

export interface InitialSave {
  lev: number;
  gold: number;
  modules: Record<string, unknown>;
}

const FIRST_ITEM_ID = 1000;
const FIRST_HERO_ID = 1;

export function buildInitialSave(deps: WorldDeps, input: { name: string; career: number; sex: number }): InitialSave {
  const cfg = deps.config;
  const starter = cfg.starter;

  const items: ItemStack[] = [];
  let itemId = FIRST_ITEM_ID;
  for (const it of starter.items) {
    if (!it || !it.base_id) continue;
    items.push({
      id: itemId++,
      base_id: Number(it.base_id),
      num: Math.max(1, Number(it.num) || 1),
      bind: it.bind ?? 1,
    });
  }

  const heroes: HeroEntity[] = [];
  let heroId = FIRST_HERO_ID;
  for (const h of starter.heroes) {
    if (!h || !h.base_id) continue;
    const hero = createHero(Number(h.base_id), heroId++, Math.max(1, Number(h.lev) || 1), Math.max(1, Number(h.star) || 1));
    heroes.push(hero);
  }

  const bag: BagSave = { next_id: itemId, items };
  const hero: HeroSave = { next_id: heroId, heroes, max_num: 100, buy_count: 0 };
  const formation: FormationSave = { pos: {} };
  if (heroes.length > 0) formation.pos['1'] = heroes[0].id;

  return {
    lev: Math.max(1, starter.level || 1),
    gold: Math.max(0, starter.gold || 0),
    modules: {
      bag,
      hero,
      formation,
      /** 角色存档: 经验 / 属性加成 / 外观 / 位置，结构见 modules/role.ts 的 RoleSave */
      role: {
        exp: 0,
        create_ts: Math.floor(Date.now() / 1000),
        attrs: buildStarterAttrs(deps, heroes),
        looks: [],
        rename_cnt: 0,
        province: '',
        city: '',
        map_id: 0,
        map_base_id: 0,
        xpos: 0,
        ypos: 0,
      },
      /** 货币/资源存档: 键是属性 id（见 services/attrs.ts），-3=元宝 -2=铜钱 */
      wallet: {
        res: {
          '-3': Math.max(0, starter.gold || 0),
          '-2': 0,
        },
      },
    },
  };
}

/**
 * 新手初始战斗属性（12001 下发的 attr 列表）。
 *
 * ★ 与单个武将的属性算法保持一致: 直接取初始武将的 base + 等级成长
 *   （客户端公式见 services/fighting.ts）。之前是写死的 1000/100/50/50 假数据，
 *   会导致新手面板属性和武将面板对不上。
 *   多个初始武将时按同 id 相加（与客户端角色属性 = 上阵武将属性之和的语义一致）。
 *
 * TODO: 装备 / 天赋 / 时装等额外加成待各自系统接入后合并进来。
 */
function buildStarterAttrs(deps: WorldDeps, heroes: HeroEntity[]): Record<string, number> {
  const attrs: Record<string, number> = {};
  if (heroes.length === 0) return attrs;
  const data = deps.data;
  for (const hero of heroes) {
    const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
    for (const { key, value } of attrMapToList(heroAttrs(data, hero, base))) {
      attrs[String(key)] = (attrs[String(key)] ?? 0) + value;
    }
  }
  return attrs;
}

/** 供配置自检 / GM 使用 */
export function starterSummary(starter: { items: StarterItem[]; heroes: StarterHero[] }): string {
  return `initial items=${starter.items.length} heroes=${starter.heroes.length}`;
}
