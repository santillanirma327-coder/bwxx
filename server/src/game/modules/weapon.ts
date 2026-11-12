/**
 * 神兵（客户端 `weapon_list`，道具分组 `EItmGp.gp11`）—— 协议段 2002x。
 *
 * | 协议 | 客户端入口 | 说明 |
 * |---|---|---|
 * | `S20020 {hero_id, item_id}` | `send20020`（`main.beautified.js:18583`） | **穿戴**（`item_id` = 背包实例 id） |
 * | `S20021 {hero_id, pos}` | `send20021`（@18591） | **脱下** |
 * | `S20022 {hero_id, pos}` | `send20022`（@18599） | **强化 +1 级**（消耗神兵本体 + `loss` 材料） |
 * | `S20023 {list[{id,num}]}` | `send20023`（@18615） | **分解**（按 `strengthen[lev].back` 返还） |
 *
 * ## ⚠️ 三条与命格/玉石**不同**的口径（都踩过）
 *
 * 1. **神兵穿戴后仍留在背包里**（不像命格/玉石会被移出）。
 *    证据：客户端面板是 `bagCtrl.gItemData(hero.weapon_list[0])` —— 它拿 `weapon_list[0].id`
 *    去**背包**里找那件道具读强化等级（`R20000.weapon_list` 的 schema 里根本没有 `lev`），
 *    所以 `item.ts: findItemById(player, entry.id)` 必须还能找到它。
 * 2. **强化等级写在背包道具的 `lev` 上**（`R17001.items[].lev`），武将那边同步一份做兜底。
 * 3. **每个武将只有 1 个神兵位**（`pos = 1`），且**必须是本武将专属**：
 *    `hero_weapon_data#base_info` 的键是**武将 base_id**，值是 `{weapon_id, need_star}`。
 *
 * ## 强化消耗（★ 之前的实现差了一级，2026-10-05 修）
 *
 * `hero_weapon_data#strengthen[lev]`：
 * - `attr` = **当前等级**的属性（`strengthen[0].attr` 是空串）；
 * - `num` = 需要的**同款神兵个数**（低级 0，高级 4/9/18…）；
 * - `loss` = 升到 `lev+1` 的**材料**（`""` = 已满级）；
 * - `back` = 分解/当材料时的返还（`artifact_soul` + 百变神兵 + 铜钱）。
 *
 * 依据：客户端 `getShenBingStrengCostList(base_id, lev)`（@19597-19610）读的就是
 * **`strengthen[lev]` 的 `num` + `loss`** ⇒ 老代码用 `strengthen[lev + 1].loss` 是**多收一级**的钱。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import {observeSevenGoal} from '../services/sevenGoalProgress.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { findHero, getHeroes, HeroModule } from './hero.ts';
import { BagModule, StorageType } from './bag.ts';
import { costByDesc, grantByDesc, parseDescriptors } from '../services/rewards.ts';
import { countItem, findItemById, getBag, removeItemById, getExattr, setExattr, EquipAttrType } from '../services/item.ts';
import type { ItemStack } from './initialSave.ts';
import { markSystemDirty } from '../services/systemSync.ts';
import { pushRoleData } from './role.ts';

/** 神兵只有一个孔位 */
const WEAPON_POS = 1;
/** Native HeroConst.HSBOM_SGC; only untrained copies can substitute for the same weapon. */
const UNIVERSAL_WEAPON = 1000150;

interface ItemRow {
  name?: string;
  group?: number;
  type?: number;
}

import { denyDgnAction } from '../services/dgnState.ts';
import {heroLinkGuard} from '../services/heroLinkGuards.ts';
export class WeaponModule implements GameModule {
  readonly name = 'weapon';

  register(reg: ModuleRegistrar): void {
    reg=heroLinkGuard(reg);
    reg.on(NProto.S20020, (ctx) => this.onWear(ctx));
    reg.on(NProto.S20021, (ctx) => this.onTakeOff(ctx));
    reg.on(NProto.S20022, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.hero_id),true))this.onStrengthen(ctx);});
    reg.on(NProto.S20023, (ctx) => this.onResolve(ctx));
  }

  /* ------------------------- 穿戴 / 脱下 ------------------------- */

  private onWear(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const itemId = toNum(ctx.data.item_id);
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20020, { res, msg, hero_id: heroId });
    if (!Number.isSafeInteger(heroId) || heroId <= 0 || !Number.isSafeInteger(itemId) || itemId <= 0) return reply(0, '参数无效');
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');

    const item = findItemById(player, itemId);
    if (!item) return reply(0, '没有这件神兵');
    const row = data.record<ItemRow>('item_data', 'get_data', Number(item.base_id)) ?? {};
    if (Number(row.group ?? 0) !== 11) return reply(0, '该道具不是神兵');
    if (!Number.isSafeInteger(item.num) || item.num < 1) return reply(0, '神兵数量无效');
    if (getHeroes(player).heroes.some(h => h.id !== heroId && h.weapon_list.some(e => Number(e.id) === itemId))) return reply(0, '该神兵已被其他武将穿戴');

    /** ★ 专属校验：`base_info[武将base_id].weapon_id` 必须等于这件神兵 */
    const info = weaponInfoOf(data, Number(hero.base_id));
    if (!info || Number(info.weapon_id) !== Number(item.base_id)) {
      return reply(0, '该神兵不是这名武将的专属');
    }
    const needStar = Math.max(0, Math.trunc(Number(info.need_star ?? 0)));
    if (needStar > 0 && Number(hero.star) < needStar) return reply(0, `武将需 ${needStar} 星`);

    /**
     * ★ **不做"移出背包"**（见文件头第 1 条）：只把 `{id, base_id, pos}` 记到武将身上，
     * 道具留在背包（客户端从背包读图标与强化等级）。
     * 旧的那件神兵**也留在背包**，只是不再被引用。
     */
    const lev = weaponLevel(item);
    if (!Number.isSafeInteger(lev) || lev < 0 || !data.record('hero_weapon_data', 'strengthen', lev)) return reply(0, '神兵等级无效');
    try {
      player.commitMutation(() => {
        isolateWeapon(player, item);
        writeWeaponLevel(item, lev);
        hero.weapon_list = [{ id: item.id, base_id: item.base_id, pos: WEAPON_POS, lev, exattr: structuredClone(item.exattr) }];
        player.markDirty('bag'); player.markDirty('hero');
      });
    } catch (error) { ctx.world.log.error(`神兵穿戴保存失败 rid=${player.rid}: ${String(error)}`); return reply(0, '穿戴保存失败，请重试'); }
    this.publish(ctx);
    ctx.world.log.info(`神兵穿戴 rid=${player.rid} hero=${heroId} weapon=${item.base_id} id=${item.id}`);
    reply(1, '');
  }

  private onTakeOff(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const pos = Number(ctx.data.pos);
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20021, { res, msg, hero_id: heroId });
    if (!Number.isSafeInteger(heroId) || heroId <= 0 || pos !== WEAPON_POS) return reply(0, '参数无效');
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');
    const list = Array.isArray(hero.weapon_list) ? hero.weapon_list : [];
    const idx = list.findIndex((e) => Number(e.pos) === pos);
    if (idx < 0) return reply(0, '该位置没有神兵');
    try {
      player.commitMutation(() => { list.splice(idx, 1); hero.weapon_list = list; player.markDirty('hero'); });
    } catch (error) { ctx.world.log.error(`神兵卸下保存失败 rid=${player.rid}: ${String(error)}`); return reply(0, '卸下保存失败，请重试'); }
    this.publish(ctx);
    ctx.world.log.info(`神兵脱下 rid=${player.rid} hero=${heroId} pos=${pos}`);
    reply(1, '');
  }

  /* ------------------------- 强化（+1 级） ------------------------- */

  /**
   * `S20022 {hero_id, pos}` → `R20022 {res, msg, hero_id}`
   *
   * 消耗 = `strengthen[当前等级].num` 个**同款神兵**（背包里除自己以外的那几件）
   *      + `strengthen[当前等级].loss` 里的材料（铜钱等资源走钱包）。
   * 等级上限 = `strengthen` 表最大行（`loss` 为空 = 满级）。
   */
  private onStrengthen(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = Number(ctx.data.pos);
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20022, { res, msg, hero_id: heroId });
    if (!Number.isSafeInteger(heroId) || heroId <= 0 || pos !== WEAPON_POS) return reply(0, '参数无效');
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');
    const entry = (hero.weapon_list ?? []).find((e) => Number(e.pos) === pos);
    if (!entry) return reply(0, '该武将还没有神兵');

    /** ★ 等级以**背包道具**的 `lev` 为准（客户端也读它） */
    const bagItem = findItemById(player, Number(entry.id));
    const info = weaponInfoOf(data, hero.base_id);
    if (!bagItem || !Number.isSafeInteger(bagItem.num) || bagItem.num < 1 || !isWeaponItem(data, bagItem.base_id) ||
      bagItem.base_id !== entry.base_id || info?.weapon_id !== bagItem.base_id || hero.star < Number(info.need_star ?? 0) ||
      getHeroes(player).heroes.some(h => h.id !== heroId && h.weapon_list.some(e => e.id === entry.id))) return reply(0, '神兵实例或穿戴状态无效');
    const lev = weaponLevel(bagItem);
    if (!Number.isSafeInteger(lev) || lev < 0) return reply(0, '神兵等级无效');
    const row = data.record<{ num?: unknown; loss?: unknown; attr?: unknown }>('hero_weapon_data', 'strengthen', lev);
    if (!row || !hasLoss(row.loss)) return reply(0, '已达最高强化等级');

    /** ① 同款神兵 × num（排除自己那件） */
    const needCopies = Number(row.num ?? 0);
    if (!Number.isSafeInteger(needCopies) || needCopies < 0 || !data.record('hero_weapon_data', 'strengthen', lev + 1)) return reply(0, '强化配置无效');
    const next = lev + 1;
    try {
      player.commitMutation(() => {
        isolateWeapon(player, bagItem);
        let left = needCopies;
        for (const baseId of [entry.base_id, UNIVERSAL_WEAPON]) {
          for (const copy of weaponCopies(player, baseId, bagItem.id)) {
            const num = Math.min(left, copy.num);
            if (num && !removeItemById(player, copy.id, num)) throw new Error('神兵副本数量已变化');
            left -= num;
            if (!left) break;
          }
          if (!left) break;
        }
        if (left) throw new Error(`需要 ${needCopies} 件未强化同款或百变神兵`);
        if (!costByDesc(player, row.loss)) throw new Error('强化材料不足');
        writeWeaponLevel(bagItem, next);
        entry.lev = next; entry.exattr = structuredClone(bagItem.exattr);
        observeSevenGoal(ctx);
        player.markDirty('bag'); player.markDirty('hero');
      });
    } catch (error) { ctx.world.log.error(`神兵强化失败 rid=${player.rid}: ${String(error)}`); return reply(0, '强化材料不足或保存失败，请重试'); }
    this.publish(ctx);
    ctx.world.log.info(`神兵强化 rid=${player.rid} hero=${heroId} weapon=${entry.base_id} ${lev}->${next}`);
    reply(1, '');
  }

  /* ------------------------- 分解 ------------------------- */

  /**
   * `S20023 {list[{id,num}]}` → `R20023 {res, msg}`
   *
   * 返还 = `strengthen[该件等级].back`（例：`artifact_soul` 4500 + 百变神兵 ×865 + 铜钱）。
   * ⚠️ 正被武将穿戴的那件**不能分解**（客户端列表里也不会给，但服务端必须自己拦）。
   */
  private onResolve(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const list = Array.isArray(ctx.data.list) ? (ctx.data.list as { id?: unknown; num?: unknown }[]) : [];
    if (list.length === 0) return ctx.session.send(NProto.R20023, { res: 0, msg: '请选择要分解的神兵' });

    const amounts = new Map<number, number>();
    for (const one of list) {
      if (!one || typeof one !== 'object') return ctx.session.send(NProto.R20023, { res: 0, msg: '目标无效' });
      const id = Number(one.id), num = Number(one.num), total = (amounts.get(id) ?? 0) + num;
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(num) || num <= 0 || !Number.isSafeInteger(total)) return ctx.session.send(NProto.R20023, { res: 0, msg: '目标或数量无效' });
      amounts.set(id, total);
    }
    try {
      player.commitMutation(() => {
        let recycleGold = 0;
        observeSevenGoal(ctx);
        for (const [id, num] of amounts) {
          const item = findItemById(player, id);
          if (!item || !Number.isSafeInteger(item.num) || item.num < num || !isWeaponItem(data, item.base_id) || isWorn(player, id)) throw new Error('目标不存在、数量不足或已穿戴');
          const lev = weaponLevel(item), back = data.record<{ back?: unknown }>('hero_weapon_data', 'strengthen', lev)?.back;
          const gains = parseDescriptors(back);
          if (!Number.isSafeInteger(lev) || lev < 0 || !gains.length || gains.some(g => g.type !== 'gain' || !Number.isSafeInteger(Number(g.num)) || Number(g.num) <= 0 || !Number.isSafeInteger(Number(g.num) * num))) throw new Error('神兵返还配置无效');
          if (!removeItemById(player, id, num)) throw new Error('神兵删除失败');
          grantByDesc(player, gains.map(g => ({ ...g, num: Number(g.num) * num })));
          // Native SBRUi displays zero at level zero, otherwise fifty gold for each recycled weapon.
          if (lev > 0) recycleGold += 50 * num;
        }
        if (!Number.isSafeInteger(recycleGold) || !costByDesc(player, [{ type: 'loss', label: 'gold', num: recycleGold }])) throw new Error('神兵回收元宝不足');
      });
    } catch (error) { ctx.world.log.error(`神兵分解失败 rid=${player.rid}: ${String(error)}`); return ctx.session.send(NProto.R20023, { res: 0, msg: '目标无效、数量不足或保存失败，请重试' }); }
    this.publish(ctx);
    ctx.session.send(NProto.R20023, { res: 1, msg: '' });
    ctx.world.log.info(`神兵分解 rid=${player.rid} 件数=${[...amounts.values()].reduce((sum, n) => sum + n, 0)}`);
  }

  private publish(ctx: GameContext): void {
    const player = ctx.session.player!;
    // on20022 reads the inventory immediately to repaint the open strengthening window.
    new BagModule().pushChange(ctx, StorageType.backpack);
    // R20002 also refreshes HeroCtrl.curHDt; R20000 only replaces the roster map.
    const heroModule = new HeroModule();
    ctx.session.send(NProto.R20002, { flag: 1, list: getHeroes(player).heroes.map(hero => heroModule.heroToProto(hero, ctx.world.deps.data, player)) });
    markSystemDirty(player, 'achieve'); pushRoleData(ctx.session);
  }
}

/* ------------------------------------------------------------------ */
/* 配置小工具                                                            */
/* ------------------------------------------------------------------ */

/** `hero_weapon_data#base_info[武将base_id] = {weapon_id, need_star}` */
export function weaponInfoOf(data: GameData, heroBaseId: number): { weapon_id?: number; need_star?: number } | undefined {
  return data.record<{ weapon_id?: number; need_star?: number }>('hero_weapon_data', 'base_info', heroBaseId);
}

/** 这件神兵是否是某武将的专属（`fighting.ts: weaponAttrOf` 之外的第二道校验） */
export function isWeaponItem(data: GameData, baseId: number): boolean {
  return Number(data.record<ItemRow>('item_data', 'get_data', baseId)?.group ?? 0) === 11;
}

/** 背包里同款神兵的其它实例（用于强化消耗，排除被穿戴的那件） */
function weaponCopies(player: Player, baseId: number, exceptId: number): ItemStack[] {
  const out: ItemStack[] = [];
  for (const it of getBag(player).items) {
    if (Number(it.base_id) !== Number(baseId)) continue;
    if (Number(it.id) === Number(exceptId)) continue;
    if (!Number.isSafeInteger(it.num) || it.num < 1 || weaponLevel(it) !== 0 || isWorn(player, it.id)) continue;
    out.push(it);
  }
  return out;
}

function weaponLevel(item: ItemStack): number {
  return Number(item.lev ?? getExattr(item.exattr, EquipAttrType.weaponStren));
}

function writeWeaponLevel(item: ItemStack, lev: number): void {
  item.lev = lev;
  item.exattr = setExattr(Array.isArray(item.exattr) ? item.exattr : [], EquipAttrType.weaponStren, lev);
}

/** Keep the selected ID attached to one copy; remaining old stacks retain their previous level. */
function isolateWeapon(player: Player, item: ItemStack): void {
  if (item.num <= 1) return;
  const bag = getBag(player);
  bag.items.push({ ...structuredClone(item), id: bag.next_id++, num: item.num - 1 });
  item.num = 1; player.markDirty('bag');
}

/** 该实例是否正被某个武将穿戴 */
function isWorn(player: Player, instanceId: number): boolean {
  for (const h of getHeroes(player).heroes) {
    for (const e of h.weapon_list ?? []) {
      if (Number(e.id) === Number(instanceId)) return true;
    }
  }
  return false;
}

/** `loss` 是否非空（`""` = 已满级） */
function hasLoss(loss: unknown): boolean {
  if (!loss) return false;
  if (typeof loss === 'string') return loss.trim() !== '';
  if (typeof loss === 'object') return Object.keys(loss as Record<string, unknown>).length > 0;
  return false;
}

/** 供测试判断"这件神兵在背包里"（`countItem` 的语义封装） */
export function weaponCount(player: Player, baseId: number): number {
  return countItem(player, baseId);
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
