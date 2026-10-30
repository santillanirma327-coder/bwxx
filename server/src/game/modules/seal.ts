/**
 * 命格（客户端 `seal` / "宝器"，道具分组 `EItmGp.gp22`）—— 协议段 2004x。
 *
 * | 协议 | 客户端入口 | 说明 |
 * |---|---|---|
 * | `S20040 {hero_id, item_id}` | `HeroCtrl.send20040`（`main.beautified.js:20016`） | **穿戴**（item_id = 背包实例 id） |
 * | `S20041 {hero_id, pos}` | `send20041`（@20024） | **脱下** |
 * | `S20042 {hero_id, pos, up_num}` | `sd20042`（@20032） | **强化**（`up_num` 默认 1） |
 * | `S20043 {hero_id, pos}` | `sd20043`（@20052） | **精炼** |
 * | `S20044 {list[{id,num}]}` | `send20044`（@20796） | **分解**（`resolve_soul` 返还） |
 * | `S20065 {hero_id,pos,up_num}` | `sd20065` | **天命培养**（天命石76，非战马升级） |
 *
 * ## 数据模型（★ 全是踩过的口径）
 *
 * - **道具 id 是 7 位**：`item_data.get_data[6001010..6005080]`（40 个，`group=22`），
 *   `type` 1 = 印（`seal1`，pos 1）、2 = 鼓（`seal2`，pos 2）；`color` 1~5。
 *   ⚠️ `hero_seal_data#6` 的键（`60010105` 这种 8 位 id）**不是道具 id**，
 *   它只是"某 base_id 升到某品质"的记录（`seal_bid*10 + color`）。
 *   之前 `设命格` 把 8 位 id 写进了 `seal_list[].base_id`，
 *   客户端 `getSealInfoDataByBaseId()`（查 `hero_seal_data#1`）与
 *   `getItemDataConfigByBaseId()`（查 `item_data`）都会 **查不到 ⇒ 面板空白**。
 * - **等级从两处取**：
 *   强化等级在 `hero.dragon_seal_list[{pos,dragon_seal_lev,dragon_destiny_lev}]`（服务端权威），
 *   客户端缺 `exattr[sealStren]` 时会用它补（`main.beautified.js:20642-20651`）；
 *   精炼/天命等级在 `seal_list[].exattr` 里（`sealRefine=4` / `mgLev=11`）。
 * - 配置主键：
 *   `hero_seal_data#1[base_id] = {max_lev, max_refine_lev, resolve_soul}`；
 *   `hero_seal_data#2[type*10000 + color*1000 + lev]`（强化，`loss`/`attr`/`back`）；
 *   `hero_seal_data#3[type*10000 + color*1000 + refine_lev]`（精炼）。
 *   —— 主键公式取自客户端 `getSealLevUpData()`：`1e4*i.type + 1e3*i.color + e`。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { GameData } from '../../data/configLoader.ts';
import type { HeroEntity } from './hero.ts';
import { findHero } from './hero.ts';
import { costByDesc, grantByDesc } from '../services/rewards.ts';
import { findItemById, getExattr, removeItemById } from '../services/item.ts';
import { EQUIP_KIND_CFG, entryAtPos, takeOffEquip, wearEquip } from '../services/equipSlots.ts';
import { markSystemDirty, flushSystemPushNow } from '../services/systemSync.ts';
import { pushRoleData } from './role.ts';

const KIND = 'seal' as const;

/** `hero_seal_data#1[base_id]` */
interface SealInfoRow {
  country_type?: number;
  resolve_soul?: number;
  max_lev?: number;
  max_refine_lev?: number;
}

interface ItemRow {
  name?: string;
  type?: number;
  color?: number;
}

import { denyDgnAction } from '../services/dgnState.ts';
import {heroLinkGuard} from '../services/heroLinkGuards.ts';
export class SealModule implements GameModule {
  readonly name = 'seal';

  register(reg: ModuleRegistrar): void {
    reg=heroLinkGuard(reg);
    reg.on(NProto.S20040, (ctx) => this.onWear(ctx));
    reg.on(NProto.S20041, (ctx) => this.onTakeOff(ctx));
    reg.on(NProto.S20042, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.hero_id),true))this.onStrengthen(ctx);});
    reg.on(NProto.S20043, (ctx) => this.onRefine(ctx));
    reg.on(NProto.S20044, (ctx) => this.onResolve(ctx));
    reg.on(NProto.S20065, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.hero_id),true))this.onDestiny(ctx);});
  }

  private onDestiny(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = Number(ctx.data.hero_id), pos = Number(ctx.data.pos), count = Number(ctx.data.up_num);
    const fail = (msg: string): void => this.fail(ctx, NProto.R20065, msg, heroId, pos, 0);
    if (!Number.isSafeInteger(heroId) || heroId <= 0 || !Number.isSafeInteger(pos) || pos < 1 || pos > 2) return fail('宝器位置无效');
    if (!Number.isSafeInteger(count) || count < 1 || count > 100) return fail('培养次数必须为1到100的整数');
    const hero = findHero(player, heroId), entry = hero && entryAtPos(hero, KIND, pos);
    if (!hero || !entry) return fail('该位置没有宝器');
    const data = ctx.world.deps.data;
    if (!isSealItem(data, Number(entry.base_id))) return fail('宝器数据异常');
    const color = Number(data.record<ItemRow>('item_data', 'get_data', Number(entry.base_id))?.color);
    const max = Number(data.record<{ lev_max?: number }>('hero_seal_destiny_data', '4', color)?.lev_max);
    const cur = getExattr(entry.exattr, 11);
    if (!Number.isSafeInteger(max) || max <= 0) return fail('天命培养配置缺失');
    if (!Number.isSafeInteger(cur) || cur < 0 || cur >= max) return fail('天命等级已满或数据异常');
    let lev = cur;
    try {
      player.commitMutation(() => {
        for (let i = 0; i < count && lev < max; i++) {
          const row = data.record<{ loss?: unknown }>('hero_seal_destiny_data', '3', color * 10000 + lev);
          const next = data.record('hero_seal_destiny_data', '3', color * 10000 + lev + 1);
          if (!row?.loss || !next || !costByDesc(player, row.loss)) break;
          lev += 1;
        }
        if (lev === cur) throw new Error('天命石不足或培养配置缺失');
        setEntryExattr(entry, 11, lev);
        hero.dragon_seal_list ??= [];
        let dragon = hero.dragon_seal_list.find(d => Number(d.pos) === pos);
        if (!dragon) {
          dragon = { pos, dragon_seal_lev: getExattr(entry.exattr, 3), dragon_destiny_lev: 0 };
          hero.dragon_seal_list.push(dragon);
        }
        dragon.dragon_destiny_lev = lev;
        player.markDirty('hero');
      });
    } catch (error) {
      ctx.world.log.error(`宝器天命培养失败 rid=${player.rid}: ${String(error)}`);
      return fail('天命石不足、配置缺失或保存失败，请重试');
    }
    markSystemDirty(player, 'hero');
    flushSystemPushNow(player, ['hero']);
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R20065, { res: 1, msg: '', hero_id: heroId, pos, new_lev: lev });
    ctx.world.log.info(`宝器天命培养 rid=${player.rid} hero=${heroId} pos=${pos} ${cur}->${lev}`);
  }

  /* ------------------------- 穿戴 / 脱下 ------------------------- */

  /**
   * `S20040 {hero_id, item_id}` → `R20040 {res, msg, hero_id}`
   *
   * ⚠️ 客户端 `on20040` **只看 `res`**（@20021），数据刷新靠服务端推 `R20000`
   *    —— 所以这里改完必须 `markSystemDirty(player,'hero')`。
   */
  private onWear(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const itemId = toNum(ctx.data.item_id);
    const hero = findHero(player, heroId);
    if (!hero) return this.fail(ctx, NProto.R20040, '武将不存在', heroId);

    const r = wearEquip(player, hero, KIND, 0, itemId, ctx.world.deps.data);
    if (!r.ok) return this.fail(ctx, NProto.R20040, r.msg ?? '穿戴失败', heroId);

    /**
     * 日志：`wearEquip` 已经把道具从背包挪到 `seal_list` 了，
     * 所以**不能**再回背包查它的 `type`（原来就是这么写错的，日志永远打 `pos=0`）。
     */
    const entry = (hero.seal_list ?? []).find((e) => Number(e.id) === itemId);
    ctx.session.send(NProto.R20040, { res: 1, msg: '', hero_id: heroId });
    ctx.world.log.info(
      `命格穿戴 rid=${player.rid} hero=${heroId} base=${entry?.base_id ?? 0} pos=${entry?.pos ?? 0}`
    );
  }

  /** `S20041 {hero_id, pos}` → `R20041 {res, msg, hero_id}` */
  private onTakeOff(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const hero = findHero(player, heroId);
    if (!hero) return this.fail(ctx, NProto.R20041, '武将不存在', heroId);
    const r = takeOffEquip(player, hero, KIND, pos);
    if (!r.ok) return this.fail(ctx, NProto.R20041, r.msg ?? '脱下失败', heroId);
    ctx.session.send(NProto.R20041, { res: 1, msg: '', hero_id: heroId });
    ctx.world.log.info(`命格脱下 rid=${player.rid} hero=${heroId} pos=${pos}`);
  }

  /* ------------------------- 强化 / 精炼 / 分解 ------------------------- */

  /**
   * `S20042 {hero_id, pos, up_num}` → `R20042 {res, msg, hero_id, pos, new_lev}`
   *
   * 强化等级存在 **`dragon_seal_list[pos].dragon_seal_lev`**（服务端权威，
   * 客户端在没有 `exattr[sealStren]` 时会用它补到装备条目上，
   * `main.beautified.js:20642-20651`）。
   * 每级消耗/给属性取 `hero_seal_data#2[type*10000 + color*1000 + lev]`。
   */
  private onStrengthen(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const upNum = Math.max(1, toNum(ctx.data.up_num) || 1);
    const hero = findHero(player, heroId);
    if (!hero) return this.fail(ctx, NProto.R20042, '武将不存在', heroId, pos);

    const entry = entryAtPos(hero, KIND, pos);
    if (!entry) return this.fail(ctx, NProto.R20042, '该位置没有命格', heroId, pos);

    const row = data.record<ItemRow>('item_data', 'get_data', Number(entry.base_id)) ?? {};
    const info = sealInfo(data, Number(entry.base_id));
    const maxLev = Math.trunc(Number(info?.max_lev ?? 0));
    const cur = this.strengLev(hero, pos, entry);
    if (maxLev > 0 && cur >= maxLev) return this.fail(ctx, NProto.R20042, '强化等级已满', heroId, pos, cur);

    /** ★ 逐级扣费：材料/铜钱不足就停在当前等级（和客户端的逐次 +1 一致） */
    let lev = cur;
    for (let i = 0; i < upNum; i++) {
      if (maxLev > 0 && lev >= maxLev) break;
      const cfg = data.record<{ loss?: unknown; attr?: unknown }>(
        'hero_seal_data',
        '2',
        Number(row.type ?? 0) * 10000 + Number(row.color ?? 0) * 1000 + lev
      );
      if (!cfg) break;
      if (!costByDesc(player, cfg.loss)) {
        if (lev === cur) return this.fail(ctx, NProto.R20042, '材料或铜钱不足', heroId, pos, cur);
        break;
      }
      lev += 1;
    }
    if (lev === cur) return this.fail(ctx, NProto.R20042, '强化失败', heroId, pos, cur);

    this.setStrengLev(hero, pos, lev, entry);
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    ctx.session.send(NProto.R20042, { res: 1, msg: '', hero_id: heroId, pos, new_lev: lev });
    ctx.world.log.info(`命格强化 rid=${player.rid} hero=${heroId} pos=${pos} ${cur}->${lev}`);
  }

  /**
   * `S20043 {hero_id, pos}` → `R20043 {res, msg, hero_id, pos}`
   *
   * 精炼等级存在 `seal_list[].exattr[sealRefine=4]`（客户端直接读它），
   * 消耗/属性取 `hero_seal_data#3[type*10000 + color*1000 + refine_lev]`。
   */
  private onRefine(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const pos = toNum(ctx.data.pos);
    const hero = findHero(player, heroId);
    if (!hero) return this.fail(ctx, NProto.R20043, '武将不存在', heroId, pos);
    const entry = entryAtPos(hero, KIND, pos);
    if (!entry) return this.fail(ctx, NProto.R20043, '该位置没有命格', heroId, pos);

    const row = data.record<ItemRow>('item_data', 'get_data', Number(entry.base_id)) ?? {};
    const info = sealInfo(data, Number(entry.base_id));
    const maxRefine = Math.trunc(Number(info?.max_refine_lev ?? 0));
    const cur = getExattr(entry.exattr, 4);
    if (maxRefine > 0 && cur >= maxRefine) return this.fail(ctx, NProto.R20043, '精炼等级已满', heroId, pos);

    const cfg = data.record<{ loss?: unknown }>(
      'hero_seal_data',
      '3',
      Number(row.type ?? 0) * 10000 + Number(row.color ?? 0) * 1000 + cur
    );
    if (!cfg) return this.fail(ctx, NProto.R20043, '精炼配置缺失', heroId, pos);
    if (!costByDesc(player, cfg.loss)) return this.fail(ctx, NProto.R20043, '材料或铜钱不足', heroId, pos);

    const next = cur + 1;
    setEntryExattr(entry, 4, next);
    /**
     * ★ 精炼大师档位（`hero_seal_data#4`：所有命格精炼等级之和 → 额外属性）
     *   是"全部命格一起算"的，靠 `refineLevSum()` 在 fc 里汇总，这里只改单件。
     */
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    ctx.session.send(NProto.R20043, { res: 1, msg: '', hero_id: heroId, pos });
    ctx.world.log.info(`命格精炼 rid=${player.rid} hero=${heroId} pos=${pos} ${cur}->${next}`);
  }

  /**
   * `S20044 {list[{id,num}]}` → `R20044 {res, msg}` —— **命格分解**。
   *
   * `list[].id` 是**背包实例 id**（客户端从"命格分解"界面 `resSealList` 收集，
   * `main.beautified.js:20780-20800`）；返还 `hero_seal_data#1[base_id].resolve_soul`
   * 点「命魂」（`PropsConst.BASE_ID_HERO_SOUL = 5`）。
   */
  private onResolve(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const list = Array.isArray(ctx.data.list) ? (ctx.data.list as { id?: unknown; num?: unknown }[]) : [];
    if (list.length === 0) return this.fail(ctx, NProto.R20044, '请选择要分解的命格');

    let gained = 0;
    let removed = 0;
    for (const one of list) {
      const instanceId = toNum(one.id);
      const item = findItemById(player, instanceId);
      if (!item) continue;
      if (!isSealItem(data, Number(item.base_id))) continue;
      /**
       * ⚠️ 被武将穿着的命格**不在背包里**，所以这里天然不会分解到身上那件。
       *    客户端也只在背包列表里选。
       */
      const info = sealInfo(data, Number(item.base_id));
      const soul = Math.max(0, Math.trunc(Number(info?.resolve_soul ?? 0)));
      removeItemById(player, instanceId, 1);
      removed += 1;
      if (soul > 0) {
        grantByDesc(player, { 0: { type: 'gain', label: 'hero_soul', num: soul } });
        gained += soul;
      }
    }
    if (removed === 0) return this.fail(ctx, NProto.R20044, '没有可分解的命格');
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    ctx.session.send(NProto.R20044, { res: 1, msg: '' });
    ctx.world.log.info(`命格分解 rid=${player.rid} 件数=${removed} 命魂+${gained}`);
  }

  /* ------------------------- 内部工具 ------------------------- */

  /** 当前强化等级：优先 `dragon_seal_list`（服务端权威），否则取 `exattr[sealStren]` */
  private strengLev(hero: HeroEntity, pos: number, entry: { exattr?: unknown }): number {
    const dgn = (hero.dragon_seal_list ?? []).find((d) => Number(d.pos) === Number(pos));
    if (dgn) return Math.max(0, Math.trunc(Number(dgn.dragon_seal_lev ?? 0)));
    return getExattr(entry.exattr, 3);
  }

  /** 写强化等级：`dragon_seal_list` 与 `seal_list[].exattr[sealStren]` **两处同步** */
  private setStrengLev(hero: HeroEntity, pos: number, lev: number, entry: { exattr?: unknown }): void {
    hero.dragon_seal_list = hero.dragon_seal_list ?? [];
    let dgn = hero.dragon_seal_list.find((d) => Number(d.pos) === Number(pos));
    if (!dgn) {
      dgn = { pos: Number(pos), dragon_seal_lev: 0, dragon_destiny_lev: 0 };
      hero.dragon_seal_list.push(dgn);
    }
    dgn.dragon_seal_lev = lev;
    setEntryExattr(entry, 3, lev);
  }

  private fail(ctx: GameContext, cmd: number, msg: string, heroId = 0, pos = 0, newLev = 0): void {
    const payload: Record<string, unknown> = { res: 0, msg, hero_id: heroId, pos };
    if (cmd === NProto.R20065 || cmd === NProto.R20042) payload.new_lev = newLev;
    ctx.session.send(cmd, payload);
  }
}

/* ------------------------------------------------------------------ */
/* 配置 / 存档小工具（导出给 fc 与测试用）                                */
/* ------------------------------------------------------------------ */

export function sealInfo(data: GameData, baseId: number): SealInfoRow | undefined {
  return data.record<SealInfoRow>('hero_seal_data', '1', baseId);
}

export function isSealItem(data: GameData, baseId: number): boolean {
  return EQUIP_KIND_CFG.seal.groups.includes(Number(data.record<ItemRow>('item_data', 'get_data', baseId)?.group ?? 0));
}

/** 命格穿到哪个位置（= 道具 `type`，1=印 2=鼓）—— 仅测试/调试用，`wearEquip` 内部自己算 */
export function sealPosOf(data: GameData, baseId: number): number {
  return Math.trunc(Number(data.record<ItemRow>('item_data', 'get_data', baseId)?.type ?? 0));
}

/** 写 `seal_list[].exattr` 的一条（就地修改） */
export function setEntryExattr(entry: { exattr?: unknown }, type: number, value: number): void {
  const list = Array.isArray(entry.exattr) ? (entry.exattr as { type: number; target: number; value: number; desc: string }[]) : [];
  const hit = list.find((e) => Number(e.type) === type);
  if (hit) hit.value = value;
  else list.push({ type, target: 0, value, desc: '' });
  entry.exattr = list;
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}
