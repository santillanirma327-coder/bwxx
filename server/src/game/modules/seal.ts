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
import { findHero, getHeroes, HeroModule } from './hero.ts';
import { BagModule, StorageType } from './bag.ts';
import { createHeroRosterProjection } from '../services/heroRosterProjection.ts';
import { sealMutationPlan, SealMutationError } from '../services/sealMutation.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import { notifyBagChange } from '../services/item.ts';
import { notifyWalletChange } from '../services/wallet.ts';
import { denyHeroLinkAction } from '../services/heroLinkGuards.ts';
import { costByDesc } from '../services/rewards.ts';
import { getExattr } from '../services/item.ts';
import { EQUIP_KIND_CFG, entryAtPos } from '../services/equipSlots.ts';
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
  group?: number;
  type?: number;
  color?: number;
}

import { denyDgnAction } from '../services/dgnState.ts';
import {heroLinkGuard} from '../services/heroLinkGuards.ts';
export class SealModule implements GameModule {
  readonly name = 'seal';

  register(reg: ModuleRegistrar): void {
    const protectedReg=heroLinkGuard(reg);
    for (const cmd of [NProto.S20040, NProto.S20041, NProto.S20042, NProto.S20043, NProto.S20044]) reg.on(cmd, ctx => this.onMutation(ctx));
    protectedReg.on(NProto.S20065, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.hero_id),true))this.onDestiny(ctx);});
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

  private onMutation(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try {
      if (denyHeroLinkAction(ctx)) return;
      if (ctx.cmd === NProto.S20042 && denyDgnAction(ctx, Number(ctx.data.hero_id), true)) return;
      const plan = sealMutationPlan(ctx);
      const changed = (key: string) => JSON.stringify(plan.view.read(key)) !== JSON.stringify(plan.before[key]);
      const bagChanged = changed('bag'), walletChanged = changed('wallet');
      player.commitMutation(() => {
        for (const key of ['hero', 'bag', 'wallet']) if (changed(key)) player.set(key, structuredClone(plan.view.read(key)));
        const view = previewPlayer(player), session = Object.create(ctx.session);
        session.player = view;
        session.send = (cmd: number, payload: Record<string, unknown>) => {
          const snapshot = structuredClone(payload);
          player.afterCommit(() => ctx.session.send(cmd, snapshot));
        };
        const data = ctx.world.deps.data, heroes = getHeroes(view).heroes, projection = createHeroRosterProjection(data, view), module = new HeroModule();
        if (bagChanged) new BagModule().pushChange({ ...ctx, session }, StorageType.backpack);
        session.send(NProto.R20002, { flag: 1, list: heroes.map(hero => module.heroToProto(hero, data, view, projection)) });
        pushRoleData(session);
        session.send(ctx.cmd, plan.ack);
        player.afterCommit(() => {
          if (bagChanged) notifyBagChange(player);
          if (walletChanged) notifyWalletChange(player);
          markSystemDirty(player, 'hero'); ctx.world.invalidateRank?.();
          ctx.world.log.info(`宝器操作已保存 rid=${player.rid} cmd=${ctx.cmd}`);
        });
      });
    } catch (error) {
      const wire = (value: unknown, max = 0x7fffffff) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : 0;
      const heroId = wire(ctx.data.hero_id), pos = wire(ctx.data.pos, 2);
      let level = 0;
      const save = player.read<any>('hero');
      if (Array.isArray(save?.heroes)) {
        const hero = save.heroes.find((h: any) => h?.id === heroId);
        const dragon = Array.isArray(hero?.dragon_seal_list) && hero.dragon_seal_list.find((e: any) => e?.pos === pos);
        const entry = Array.isArray(hero?.seal_list) && hero.seal_list.find((e: any) => e?.pos === pos);
        level = wire(dragon?.dragon_seal_lev ?? getExattr(entry?.exattr, 3), 0x7fff);
      }
      ctx.world.log.error(`宝器保存失败 rid=${player.rid} cmd=${ctx.cmd}: ${String(error)}`);
      this.fail(ctx, ctx.cmd, error instanceof SealMutationError ? error.message : '宝器操作保存失败，请重试', heroId, pos, level);
    }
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
