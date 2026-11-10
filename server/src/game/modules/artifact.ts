// Domain helpers live in artifactState; these re-exports preserve existing callers.
import {
  PRIVILEGE_ARTIFACT_FREE,
  ARTIFACT_REBIRTH_GOLD,
  ARTIFACT_POS_MAX,
  type ArtifactSave,
  todayKey,
  getArtifactSave,
  artifactProgressOf,
  artifactCountOf,
  artifactWarehouseItems,
  rememberProgress,
  artifactIds,
  rnd,
  type SearchRow,
  ARTIFACT_FRAGMENT_GROUP,
  equippedArtifactsOf,
} from '../services/artifactState.ts';
export {
  type ArtifactProgress,
  type ArtifactSave,
  getArtifactSave,
  artifactProgressOf,
  artifactCountOf,
  artifactWarehouseItems,
  artifactStatsOf,
  equippedArtifactsOf,
  artifactAttrOf,
} from '../services/artifactState.ts';
/**
 * 神器（神兽）搜寻系统 —— 协议 31401 / 31402。
 *
 * ★ 这两个协议原来走的是网关的**默认兜底**（所有数值填 0、数组填空），
 *   所以客户端的「搜寻神器」面板**一片空白**。
 *
 * 客户端读取点（`main.min_e2686cb9.js` @1899686）：
 *   ```js
 *   var e = this.m_curCtrl.scmd31401Data,          // R31401
 *       i = this.m_curModel.getGodAnimalLottoLossConfig();   // search_artifact_data#1
 *   this.numLab.text = StringUtil.format("元宝抽取次数：[0]/[1]", e.left_buy_times, i.gold_times);
 *   this.activeLab.$setVisible(1 != e.active);
 *   ```
 *
 * 配置（`search_artifact_data`）：
 *   - `#1`（2 档，按 `lev_min/lev_max` 选档）：`free_times` 免费次数 / `gold_times` 元宝次数上限
 *     / `single_award` `multi_award` `single_gold_loss` `multi_gold_loss` 等消耗与奖励
 *   - `#4`（102 行）：抽取池，字段 `unique_id / award_type / award_title / item_id / number / prob`
 */
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { canAfford, costByDesc, grantByDesc, parseDescriptors, pushGainPopup } from '../services/rewards.ts';
import { addItem, countItem, removeItem, getBag } from '../services/item.ts';
import { getByLabel } from '../services/wallet.ts';
import { broadcastSystem } from './chat.ts';
import { hasPrivilege, PRIVILEGE } from './recharge.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
/** ★ 神器升级后要刷主城战力（R12011）+ 武将列表（R20000） */
import { pushRoleData } from './role.ts';
import {dismantleArtifacts} from '../services/artifactDismantle.ts';
import {assertArtifactSearchState} from '../services/artifactSearchStateValidation.ts';
import {assertEconomicState} from '../services/welfareValidation.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
import {BagModule,StorageType} from './bag.ts';
import {ArtifactSearchRewardError,artifactSearchCost,artifactSearchPool,validateArtifactSearchBonus,artifactRewardBefore,assertArtifactSearchReward} from '../services/artifactSearchRewards.ts';
import {ArtifactCultivationError,cultivationInteger,cultivationItems,assertCultivationRewards} from '../services/artifactCultivationRewards.ts';

class ArtifactSearchRefusal extends Error {
  readonly response:Record<string,unknown>;
  constructor(response:Record<string,unknown>){super(String(response.msg));this.response=response;}
}

class ArtifactCultivationRefusal extends Error {
  readonly response:Record<string,unknown>;
  constructor(response:Record<string,unknown>){super(String(response.msg));this.response=response;}
}

/** Original GALtUi hides paid single unless an exhausted free quota has a future refresh timestamp. */
function nextSearchFreeTime(save:ArtifactSave,freeLeft:number,now:number):number {
  if(freeLeft>0)return save.next_free_time;
  const day=save.day>todayKey(now*1000)?save.day:todayKey(now*1000);
  return Math.max(save.next_free_time,Date.parse(day+'T00:00:00+08:00')/1000+86400);
}

export class ArtifactModule implements GameModule {
  readonly name = 'artifact';

  register(reg: ModuleRegistrar): void {
    registerSystemPush('artifact', (session) => this.pushInfo(qctx(session)));
    reg.on(NProto.S31401, (ctx) => this.pushInfo(ctx));
    reg.on(NProto.S31402, (ctx) => this.onDraw(ctx));
    /**
     * ★★★ **神器本体（`313xx`）—— 2026-10 补实现**。
     *
     * 用户报「神器上阵不了」。控制台实测抓到的协议号：
     * ```
     * ↑发送协议 31301   ← 打开面板
     * ↑发送协议 31307   ← 点上阵
     * ```
     * 而服务端**只定义了常量、一条都没注册** → 全走网关兜底
     * → `R31301 { list: [] }` → 神器台子全空，无法上阵。
     *
     * 协议结构（协议表）：
     * - `31301 S{} → R{ list[].pos/id/help_id }`   上阵列表（pos ∈ 1..6）
     * - `31307 S{id,pos} → R{res,msg,id,pos}`      **上阵**
     * - `31308 S{id} → R{res,msg,id}`              图鉴激活
     * - `31309 S{id} → R{res,msg,id}`              神器卸下
     * - `31312 S{pos,type} → R{res,msg,id,help_id,type}` 助战卸下
     * - `31311 S{pos,id} → R{res,msg,id}`          设置助战
     * - `31302 S{} → R{ handbook_list[].handbood_id/god_animal_1/god_animal_2/status }`  图鉴
     *
     * ⚠️ `handbook_list[].handbood_id` 里的 `handbood` 是**客户端/协议表拼错的**，
     *   不是我的笔误 —— 字段名必须照抄，否则客户端读不到。
     */
    reg.on(NProto.S31301, (ctx) => this.pushArtifactList(ctx));
    reg.on(NProto.S31302, (ctx) => this.pushHandbook(ctx));
    /**
     * ★★★ **神器升级** `S31303 {id, to_lev}` → `R31303 {res, msg, id, lev}`（2026-10-04 新增）。
     * 消耗 = `god_animal_data#3[color*1000 + lev].item_cost` 里 `label='item'` 的 `{base_id, num}`。
     */
    reg.on(NProto.S31303, (ctx) => this.onCultivation(ctx,31303,next=>this.onUpgrade(next)));
    reg.on(NProto.S31304, (ctx) => this.onCultivation(ctx,31304,next=>this.onStarUp(next)));
    reg.on(NProto.S31305, (ctx) => this.onDismantle(ctx));
    reg.on(NProto.S31306, (ctx) => this.onCultivation(ctx,31306,next=>this.onRebirth(next)));
    reg.on(NProto.S31307, (ctx) => this.onWearArtifact(ctx));
    reg.on(NProto.S31308, (ctx) => this.onActivateHandbook(ctx));
    reg.on(NProto.S31309, (ctx) => this.onTakeOffArtifact(ctx));
    reg.on(NProto.S31310, (ctx) => this.onCultivation(ctx,31310,next=>this.onTransform(next)));
    reg.on(NProto.S31311, (ctx) => this.onSetHelp(ctx));
    reg.on(NProto.S31312, (ctx) => this.onRemoveHelp(ctx));
    /**
     * ★★★ **神器碎片合成（`S17055`）—— 这才是神器的获得途径！**
     *
     * 用户报「神器点击合成也合成不了」，并用控制台 hook 抓到了协议号：
     * ```
     * ↑发送协议 17055   ← 点「合成」
     * ```
     * 服务端**只定义常量、没注册** → 走兜底 → **点了没反应**。
     *
     * ## 协议
     * `S17055 { pieces_bid:int32, num:int16 }` → `R{ res:int8, msg:string }`
     * （`pieces_bid` = **碎片道具 id**，`num` = 合成几组）
     *
     * ## ★★ 碎片 ↔ 神器的映射规则（`item_data.get_data`，`group = 14`）
     *
     * 配置里 11 个碎片与 11 个神器**严格一一对应**，id 只差首位：
     * ```
     * 神器 13020010 翠竹杖  ←→  碎片 14020010 翠竹杖碎片
     * 神器 13020020 玄机伞  ←→  碎片 14020020 玄机伞碎片
     * 神器 13040070 盘古斧  ←→  碎片 14040070 盘古斧碎片
     * ```
     * 即 **`碎片id = 神器id + 1000000`**（首位 13 → 14），
     * 且碎片的 **`icon` 字段就是对应神器 id**（可直接反查校验）。
     *
     * ## ⚠️ 「需要多少个碎片」
     *
     * 原生BackpackModel.getGodAnimalCombData读取comb_data#6；
     * num为需求量、god_animal_id为产物，当前需求为20/30/80。
     */
    reg.on(NProto.S17055, (ctx) => this.onCultivation(ctx,17055,next=>this.onCombineFragment(next)));
  }

  onEnter(ctx: GameContext): void {
    this.pushInfo(ctx);
    this.pushArtifactList(ctx);
  }

  /** All reads/defaults, fees, inventory changes and notifications belong to one cultivation transaction. */
  private onCultivation(ctx:GameContext,cmd:number,action:(ctx:GameContext)=>void):void {
    const player=ctx.session.player;if(!player)return;
    const session=Object.create(ctx.session);
    session.send=(code:number,data:Record<string,unknown>)=>{
      const payload=structuredClone(data);
      if(code===cmd&&payload.res===0)throw new ArtifactCultivationRefusal(payload);
      // Original on31304 rebuilds the still-open cost page immediately from PropsCtrl.
      if(code===NProto.R31304&&payload.res===1)player.afterCommit(()=>new BagModule().pushChange(ctx,StorageType.backpack));
      player.afterCommit(()=>ctx.session.send(code,payload));
    };
    try {player.commitMutation(()=>{
      assertArtifactSearchState(player,()=>ctx.world.now());assertEconomicState(ctx,['wallet','bag']);
      for(const module of ['artifact','wallet','bag'] as const)player.assertModuleSource(module);
      const before=artifactRewardBefore(player);
      action({...ctx,session});
      assertCultivationRewards(ctx,before);
    });}
    catch(error){
      ctx.world.log.error(`神器培养${cmd}拒绝 rid=${player.rid}: ${String(error)}`);
      const id=Number(ctx.data.id),fallback={res:0,msg:error instanceof ArtifactCultivationError?error.message:'神器材料或存档来源异常，请修复后重试',...(cmd!==17055?{id:Number.isSafeInteger(id)?id:0}:{}),...([31303,31304].includes(cmd)?{lev:0}:{})};
      ctx.session.send(cmd,error instanceof ArtifactCultivationRefusal?error.response:fallback);
    }
  }

  /* ==================== 神器碎片合成（17055） ==================== */

  /**
   * `S17055 { pieces_bid, num }` → `R{ res, msg }` —— **神器碎片合成**。
   *
   * 详见 `register()` 里的注册注释（含 碎片↔神器 的 id 映射规则）。
   *
   * 校验顺序：① 碎片 id 合法（`item_data.get_data` 里 `group=14`）
   * ② 换算出神器 id 并确认在 `god_animal_data#1` 里 ③ 碎片够不够 ④ 扣碎片 + 记 `owned`。
   */
  private onCombineFragment(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getArtifactSave(player);
    const fragId = Number(ctx.data.pieces_bid ?? 0);
    const groups = Number(ctx.data.num ?? 1);
    const fail = (msg: string): void => ctx.session.send(NProto.R17055, { res: 0, msg });
    if (!Number.isSafeInteger(fragId) || !Number.isSafeInteger(groups) || groups <= 0 || groups > 32767) return fail('合成数量不正确');

    /** ① 碎片配置：`item_data#get_data`，`group=14` 才是神器碎片 */
    const fragRow = ctx.world.deps.data.record<Record<string, unknown>>('item_data', 'get_data', fragId);
    if (!fragRow || Number(fragRow.group ?? 0) !== ARTIFACT_FRAGMENT_GROUP) {
      return fail('该物品不是神器碎片');
    }
    /** ② Read the same combination configuration as the native client. */
    const combine = ctx.world.deps.data.record<{ num?: number; god_animal_id?: number }>('comb_data', '6', fragId);
    const artifactId = cultivationInteger(combine?.god_animal_id);
    if (!artifactIds(ctx).has(artifactId)||artifactId!==fragId-1000000) return fail('该碎片没有对应的神器');

    /** The actual item description specifies 20/30/80 pieces; do not infer 40 for purple. */
    const color = Number(fragRow.color ?? 0) || 2;
    const needPerGroup = cultivationInteger(combine?.num);
    const need = cultivationInteger(needPerGroup * groups);
    const have = countItem(player, fragId);
    if (have < need) return fail(`碎片不足（${have}/${need}）`);

    /** ④ 扣碎片 + 记入 `owned`（这样 31301 才能上阵） */
    const had = artifactCountOf(player, artifactId);
    try {
      if (!removeItem(player, fragId, need)) throw new Error('碎片不足');
      const mirror = countItem(player, artifactId);
      if (mirror < had) addItem(player, artifactId, had - mirror);
      addItem(player, artifactId, groups);
      save.owned[String(artifactId)] = had + groups;
      player.markDirty('artifact');
    } catch (e) {
      ctx.world.log.error(`神器合成保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return fail('合成失败，请重试');
    }
    markSystemDirty(player, 'artifact');
    this.pushArtifactWarehouse(ctx);
    ctx.session.send(NProto.R17055, { res: 1, msg: '' });
    /** 合成成功要刷新的东西：神器上阵列表 + 图鉴 + 背包 + 「恭喜获得」 */
    this.pushArtifactList(ctx);
    this.pushHandbook(ctx);
    pushGainPopup(ctx.session, {
      items: [{ base_id: artifactId, num: groups }],
      assets: [],
    } as unknown as Parameters<typeof pushGainPopup>[1]);
    player.afterCommit(()=>ctx.world.log.info(
      `神器碎片合成 rid=${player.rid} 碎片${fragId}×${need} → 神器${artifactId}×${groups}（color${color} 需${needPerGroup}/组）`
    ));
  }

  /* ==================== 神器本体 313xx ==================== */

  /**
   * 我实际拥有的神器 id。
   *
   * ★ 两个来源都要算（**已上阵的必然算拥有**）：
   * 1. `save.owned`（神器搜寻等途径获得的记录）
   * 2. **`save.equips` 里正在上阵的** —— 否则一旦 `owned` 被清（回收/重生），
   *    已上阵的神器会被判成"没有这个神器"，位置被强制清空。
   */
  private ownedArtifacts(ctx: GameContext, player: Player): number[] {
    const save = getArtifactSave(player);
    const valid = artifactIds(ctx);
    const out = new Set<number>();
    for (const [k, v] of Object.entries(save.owned)) {
      const id = Number(k);
      if (id > 0 && Number(v ?? 0) > 0 && valid.has(id)) out.add(id);
    }
    for (const eq of Object.values(save.equips ?? {})) {
      const id = Number(eq?.id ?? 0);
      if (id > 0 && valid.has(id)) out.add(id);
    }
    for (const item of getBag(player).items) if (item.num > 0 && valid.has(item.base_id)) out.add(item.base_id);
    return [...out].sort((a, b) => a - b);
  }

  /**
   * ★★★ **神器升级**（`S31303 {id, to_lev}` → `R31303 {res, msg, id, lev}`）。
   *
   * 配置：`god_animal_data#3` 键 = `color*1000 + lev`，`item_cost` 就是这一级的花费
   * （例：`2001` 要 `item 63 × 200`、`2002` 要 400 …… 线性）。
   * 规则：拥有即可培养；to_lev=0或缺省升一级，其他必须为高于当前等级的整数；
   * **先把要升的每一级花费全部校验再统一扣**（避免扣一半失败）；升级后推 `R31303` + 战力刷新。
   */
  private onUpgrade(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id ?? 0);
    const requestedLevel = Number(ctx.data.to_lev ?? 0);
    const save = getArtifactSave(player);
    const progress = artifactProgressOf(save, id);
    const cur = Math.max(1, Number(progress.lev ?? 1) || 1);
    // GACtrl.send31303 defaults to zero for a single level; quick strengthen sends a target.
    const toLev = requestedLevel === 0 ? cur + 1 : requestedLevel;
    const reply = (res: number, msg: string, lev = cur): void =>
      ctx.session.send(NProto.R31303, { res, msg, id, lev });
    if (!Number.isSafeInteger(id) || !artifactIds(ctx).has(id) || artifactCountOf(player, id) < 1) return reply(0, '没有这个神器');
    if (!Number.isSafeInteger(toLev) || toLev <= 0) return reply(0, '目标等级不正确');
    if (toLev <= cur) return reply(0, '目标等级不能低于当前等级');
    const data = ctx.world.deps.data;
    const base = data.record<{ max_lev?: number; change_max_lev?: number }>('god_animal_data', '1', id);
    if (!base || toLev > Number((progress.change_lev ? base.change_max_lev : base.max_lev) ?? 0)) return reply(0, '已达最高等级');
    const color = Number(String(id)[3] ?? 0) || 0;
    /** 先把 color*1000+lev 这一档的花费全查出来 */
    const need = new Map<number, number>();
    for (let lev = cur; lev < toLev; lev++) {
      const row = data.record<{ item_cost?: unknown }>('god_animal_data', '3', color * 1000 + lev);
      if (!row) return reply(0, '已达最高等级');
      for (const it of cultivationItems(data,row.item_cost,'loss',[63])) {
        const baseId=Number(it.base_id),num=Number(it.num);
        need.set(baseId,cultivationInteger((need.get(baseId)??0)+num,1,0xffffffff));
      }
    }
    const payment = [...need].map(([base_id, num]) => ({ type: 'loss', label: 'item', base_id, num }));
    if (!canAfford(player, payment).ok) return reply(0, '升级材料不足');
    try {
      if (!costByDesc(player, payment)) throw new Error('升级材料不足');
      save.progress![String(id)] = { ...progress, lev: toLev };
      for (const eq of Object.values(save.equips ?? {})) if (eq.id === id) eq.lev = toLev;
      player.markDirty('artifact');
    } catch (e) {
      ctx.world.log.error(`神器升级保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return reply(0, '升级失败，请重试');
    }
    markSystemDirty(player, 'artifact');
    /** 战力变了要推 R12011 / R20000（神器是全队加成） */
    markSystemDirty(player, 'hero');
    pushRoleData(ctx.session);
    this.pushArtifactWarehouse(ctx);
    ctx.session.send(NProto.R31303, { res: 1, msg: '', id, lev: toLev });
    player.afterCommit(()=>ctx.world.log.info(`神器升级 rid=${player.rid} 神器=${id} ${cur} → ${toLev}（材料 ${[...need].map(([b, n]) => `${b}x${n}`).join('+') || '无'}）`));
  }

  /** Costs are read from the current-star row, just like GACtrl.getStUpCost. */
  private onStarUp(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const id = Number(ctx.data.id); const data = ctx.world.deps.data; const save = getArtifactSave(player);
    const progress = artifactProgressOf(save, id); const star = progress.star ?? 0;
    const reply = (res: number, msg: string, lev = star) => ctx.session.send(NProto.R31304, { res, msg, id, lev });
    if (!Number.isSafeInteger(id) || !artifactIds(ctx).has(id) || artifactCountOf(player, id) < 1) return reply(0, '没有这个神器');
    const maxStar = progress.change_lev ? Number(data.record<{ value: number }>('base_data', '1', 201)?.value ?? 5) : 5;
    if (!Number.isSafeInteger(star) || star < 0 || star >= maxStar) return reply(0, '已达最高星级');
    const color = Number(String(id)[3]);
    const row = data.record<{ loss?: string; item_loss?: unknown; lev_limit?: number }>('god_animal_data', '4', color * 100 + star);
    const next = data.record('god_animal_data', '6', id * 100 + star + 1);
    if (!row || !next) return reply(0, '升星配置缺失');
    if (Math.max(1, progress.lev ?? 1) < Number(row.lev_limit ?? 0)) return reply(0, '神器等级不足');
    const loss = /^\{self,(\d+)\}$/.exec(row.loss ?? '');
    if (!loss) return reply(0, '升星配置不正确');
    const copies = cultivationInteger(loss[1]); const total = artifactCountOf(player, id);
    if (total < copies + 1) return reply(0, '同名神器不足');
    const payment=cultivationItems(data,row.item_loss,'loss',color===4&&star>=5?[1000260,13040080]:[1000260]);
    if (!canAfford(player, payment).ok) return reply(0, '升星材料不足');
    try {
      if (!costByDesc(player, payment)) throw new Error('升星材料不足');
      // Old saves mirrored copies into bag and owned. Keep one canonical count after spending.
      const bagCopies = countItem(player, id);
      if (bagCopies < total) addItem(player, id, total - bagCopies);
      if (!removeItem(player, id, copies)) throw new Error('神器数量异常');
      save.owned[String(id)] = total - copies;
      save.progress![String(id)] = { ...progress, star: star + 1 };
      for (const eq of Object.values(save.equips ?? {})) if (eq.id === id) eq.star = star + 1;
      player.markDirty('artifact');
    } catch (e) {
      ctx.world.log.error(`神器升星保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return reply(0, '升星失败，请重试');
    }
    this.pushArtifactWarehouse(ctx);
    markSystemDirty(player, 'artifact'); markSystemDirty(player, 'hero'); pushRoleData(ctx.session);
    reply(1, '', star + 1);
  }

  private pushArtifactWarehouse(ctx: GameContext): void {
    if (ctx.session.player) ctx.session.send(NProto.R17000, { storagetype: 4, volume: 200, items: artifactWarehouseItems(ctx.session.player) });
  }

  /** Original resolve UI sends storage-4 identities; persist removal and all configured refunds together. */
  private onDismantle(ctx:GameContext):void {
    const player=ctx.session.player;if(!player)return;
    let got:ReturnType<typeof grantByDesc>;
    try {got=player.commitMutation(()=>dismantleArtifacts(ctx));}
    catch(error){
      ctx.world.log.error(`神器分解失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R31305,{res:0,msg:error instanceof Error?error.message:'分解失败，请重试'});return;
    }
    this.pushArtifactWarehouse(ctx);this.pushHandbook(ctx);
    markSystemDirty(player,'artifact');pushRoleData(ctx.session);
    pushGainPopup(ctx.session,got);ctx.session.send(NProto.R31305,{res:1,msg:''});
  }

  private onTransform(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const id = Number(ctx.data.id); const save = getArtifactSave(player); const data = ctx.world.deps.data;
    const reply = (res: number, msg: string) => ctx.session.send(NProto.R31310, { res, msg, id });
    const base = data.record<{ can_change: number }>('god_animal_data', '1', id);
    if (!Number.isSafeInteger(id) || !base?.can_change || artifactCountOf(player, id) < 1) return reply(0, '该神器无法幻形');
    const progress = artifactProgressOf(save, id);
    if (progress.change_lev) return reply(0, '该神器已幻形');
    const gate = data.record<{ value: number }>('base_data', '1', 202);
    if (!gate || player.row.lev < Number(gate.value)) return reply(0, '幻形尚未开启');
    if ((progress.star ?? 0) < 3) return reply(0, '神器达到三星后才能幻形');
    if (Object.values(save.equips ?? {}).some(eq => eq.help_id === id)) return reply(0, '助战神器无法幻形');
    const config = data.record<{ item_loss: unknown }>('god_animal_data', '9', 1);
    if (!config) return reply(0, '幻形材料不足');
    const payment=cultivationItems(data,config.item_loss,'loss',[13040080]);
    if (!canAfford(player, payment).ok) return reply(0, '幻形材料不足');
    try {
      if (!costByDesc(player, payment)) throw new Error('幻形材料不足');
      save.progress![String(id)] = { ...progress, change_lev: 1 };
      for (const eq of Object.values(save.equips ?? {})) if (eq.id === id) eq.change_lev = 1;
      player.markDirty('artifact');
    } catch (e) {
      ctx.world.log.error(`神器幻形保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return reply(0, '幻形失败，请重试');
    }
    this.pushArtifactWarehouse(ctx); this.pushArtifactList(ctx);
    markSystemDirty(player, 'hero'); pushRoleData(ctx.session); reply(1, '');
  }

  /** Native reset consumes the main artifact and returns all invested copies as fragments. */
  private onRebirth(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const id = Number(ctx.data.id); const save = getArtifactSave(player); const data = ctx.world.deps.data;
    const reply = (res: number, msg: string) => ctx.session.send(NProto.R31306, { res, msg, id });
    if (!Number.isSafeInteger(id) || !artifactIds(ctx).has(id) || artifactCountOf(player, id) < 1) return reply(0, '没有这个神器');
    if (Object.values(save.equips ?? {}).some(eq => eq.id === id)) return reply(0, '已上阵的神器无法进行重生');
    const progress = artifactProgressOf(save, id); const lev = Math.max(1, progress.lev ?? 1); const star = progress.star ?? 0;
    const color = Number(String(id)[3]);
    const base = data.record<{ return?: unknown }>('god_animal_data', '1', id);
    const level = data.record<{ return?: unknown }>('god_animal_data', '3', color * 1000 + lev);
    const starred = data.record<{ num?: number; return?: unknown }>('god_animal_data', '4', color * 100 + star);
    const transform = progress.change_lev ? data.record<{ item_loss: unknown }>('god_animal_data', '9', 1) : undefined;
    const maxStar = progress.change_lev ? Number(data.record<{ value: number }>('base_data', '1', 201)?.value ?? 5) : 5;
    if (!base || !level || !starred || !Number.isSafeInteger(star) || star < 0 || star > maxStar || progress.change_lev && !transform) return reply(0, '该神器重生配置尚未支持');
    const fee = { type: 'loss', label: 'gold', num: ARTIFACT_REBIRTH_GOLD };
    if (!canAfford(player, fee).ok) return reply(0, '元宝不足');
    const returns = [...cultivationItems(data,base.return,'gain',[id+1000000],cultivationInteger(starred.num)),
      ...cultivationItems(data,level.return,'gain',lev===1?[]:[63]),
      ...cultivationItems(data,starred.return,'gain',star===0?[]:color===4&&star>=6?[1000260,13040080]:[1000260]),
      ...(transform?cultivationItems(data,transform.item_loss,'loss',[13040080]).map(d=>({...d,type:'gain' as const})):[])];
    const total = artifactCountOf(player, id); let got: ReturnType<typeof grantByDesc>;
    try {
      if (!costByDesc(player, fee)) throw new Error('元宝不足');
      const mirror = countItem(player, id); if (mirror < total) addItem(player, id, total - mirror);
      if (!removeItem(player, id, 1)) throw new Error('神器数量异常');
      save.owned[String(id)] = total - 1; delete save.progress![String(id)];
      for (const eq of Object.values(save.equips ?? {})) {
        if (eq.id === id) { eq.id = 0; eq.help_id = 0; delete eq.lev; delete eq.star; delete eq.change_lev; }
        else if (eq.help_id === id) eq.help_id = 0;
      }
      player.markDirty('artifact');
      got = grantByDesc(player, returns);
    } catch (e) {
      ctx.world.log.error(`神器重生保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return reply(0, '重生失败，请重试');
    }
    this.pushArtifactWarehouse(ctx); this.pushArtifactList(ctx); this.pushHandbook(ctx);
    markSystemDirty(player, 'artifact'); markSystemDirty(player, 'hero'); pushRoleData(ctx.session);
    pushGainPopup(ctx.session, got); reply(1, '');
  }

  /**
   * `31301` → 上阵列表 `{ list: [{pos, id, help_id}] }`。
   *
   * All six configured positions are sent, including empty locked positions.
   *   只发非空位置的话，空台子渲染不出来。
   */
  private pushArtifactList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getArtifactSave(player);
    const own = new Set(this.ownedArtifacts(ctx, player));
    const list: { pos: number; id: number; help_id: number }[] = [];
    for (let pos = 1; pos <= ARTIFACT_POS_MAX; pos++) {
      const eq = save.equips?.[String(pos)];
      /** 神器已经不在 `owned` 里（被回收/重生）时，位置自动清空 */
      const id = eq && own.has(Number(eq.id)) ? Number(eq.id) : 0;
      list.push({ pos, id, help_id: id > 0 ? Number(eq?.help_id ?? 0) : 0 });
    }
    ctx.session.send(NProto.R31301, { list });
  }

  /** `31307 {id, pos}` → 上阵 */
  private onWearArtifact(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getArtifactSave(player);
    const id = Number(ctx.data.id ?? 0);
    const pos = Number(ctx.data.pos ?? 0);
    const fail = (msg: string): void =>
      ctx.session.send(NProto.R31307, { res: 0, msg, id, pos });
    if (!Number.isInteger(pos) || !(pos >= 1 && pos <= ARTIFACT_POS_MAX)) return fail('位置不正确');
    const unlock = ctx.world.deps.data.record<{ role_lv?: number }>('god_animal_data', '5', pos);
    if (!unlock || player.row.lev < Number(unlock.role_lv)) return fail('该位置尚未解锁');
    if (!this.ownedArtifacts(ctx, player).includes(id)) return fail('没有这个神器');
    if (Object.values(save.equips ?? {}).some(eq => eq.help_id === id)) return fail('该神器正在助战，请先卸下');
    const progress = artifactProgressOf(save, id);
    try { player.commitMutation(() => {
      for (const eq of Object.values(save.equips!)) if (eq.id > 0) {
        rememberProgress(save, eq.id);
        save.owned[String(eq.id)] = Math.max(1, Number(save.owned[String(eq.id)] ?? 0));
      }
      /** 同一个神器不能占两个位置 */
      for (let p = 1; p <= ARTIFACT_POS_MAX; p++) {
        if (p !== pos && Number(save.equips?.[String(p)]?.id ?? 0) === id) {
          save.equips![String(p)] = { id: 0, help_id: 0 };
        }
      }
      save.owned[String(id)] = artifactCountOf(player, id);
      const help_id = progress.change_lev ? Number(save.equips?.[String(pos)]?.help_id ?? 0) : 0;
      save.equips![String(pos)] = { id, help_id, ...progress };
      player.markDirty('artifact');
    }); } catch (e) {
      ctx.world.log.error(`神器上阵保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return fail('上阵失败，请重试');
    }
    markSystemDirty(player, 'artifact');
    ctx.session.send(NProto.R31307, { res: 1, msg: '', id, pos });
    this.pushArtifactList(ctx);
    this.pushInfo(ctx);
    markSystemDirty(player, 'hero'); pushRoleData(ctx.session);
    ctx.world.log.info(`神器上阵 rid=${player.rid} 神器${id} → 位置${pos}`);
  }

  /** Native detail-panel unequip: 31309, not handbook activation 31308. */
  private onTakeOffArtifact(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getArtifactSave(player);
    const id = Number(ctx.data.id ?? 0);
    const hit = Object.values(save.equips ?? {}).some(eq => eq.id === id && id > 0);
    if (!hit) {
      ctx.session.send(NProto.R31309, { res: 0, msg: '该神器未上阵', id });
      return;
    }
    try { player.commitMutation(() => {
      rememberProgress(save, id);
      save.owned[String(id)] = Math.max(1, Number(save.owned[String(id)] ?? 0));
      for (let p = 1; p <= ARTIFACT_POS_MAX; p++) {
        if (Number(save.equips?.[String(p)]?.id ?? 0) === id) {
          save.equips![String(p)] = { id: 0, help_id: 0 };
        }
      }
      player.markDirty('artifact');
    }); } catch (e) {
      ctx.world.log.error(`神器卸下保存失败 rid=${player.rid}: ${(e as Error).message}`);
      ctx.session.send(NProto.R31309, { res: 0, msg: '卸下失败，请重试', id });
      return;
    }
    markSystemDirty(player, 'artifact');
    ctx.session.send(NProto.R31309, { res: 1, msg: '', id });
    this.pushArtifactList(ctx);
    markSystemDirty(player, 'hero'); pushRoleData(ctx.session);
    ctx.world.log.info(`神器卸下 rid=${player.rid} 神器${id}`);
  }

  /** `31311 {pos, id}` → 设置助战神器 */
  private onSetHelp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getArtifactSave(player);
    const pos = Number(ctx.data.pos ?? 0);
    const id = Number(ctx.data.id ?? 0);
    const fail = (msg: string): void => ctx.session.send(NProto.R31311, { res: 0, msg, id });
    if (!Number.isInteger(pos) || !(pos >= 1 && pos <= ARTIFACT_POS_MAX)) return fail('位置不正确');
    if (!Number.isSafeInteger(id) || id <= 0) return fail('神器不正确');
    if (!this.ownedArtifacts(ctx, player).includes(id)) return fail('没有这个神器');
    const cur = save.equips?.[String(pos)];
    if (!cur || Number(cur.id ?? 0) <= 0) return fail('该位置还没有上阵神器');
    const gate = ctx.world.deps.data.record<{ value: number }>('base_data', '1', 203);
    const unlock = ctx.world.deps.data.record<{ role_lv: number }>('god_animal_data', '5', pos);
    if (!gate || !unlock || player.row.lev < Math.max(Number(gate.value), Number(unlock.role_lv))) return fail('协阵尚未开启');
    if (!artifactProgressOf(save, cur.id).change_lev) return fail('主神器尚未幻形');
    if (equippedArtifactsOf(ctx.world.deps.data, player).length < ARTIFACT_POS_MAX) return fail('需上阵6个神器才能进行协阵');
    if (artifactWarehouseItems(player).filter(item => item.color >= 4).length < 3) return fail('需要拥有三件橙色神器');
    if (Object.values(save.equips ?? {}).some(eq => eq.id === id || eq.help_id === id)) return fail('该神器已上阵或助战');
    try { player.commitMutation(() => {
      save.equips![String(pos)] = { ...cur, help_id: id };
      rememberProgress(save, cur.id);
      player.markDirty('artifact');
    }); } catch (e) {
      ctx.world.log.error(`神器助战保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return fail('设置失败，请重试');
    }
    markSystemDirty(player, 'artifact');
    ctx.session.send(NProto.R31311, { res: 1, msg: '', id: cur.id });
    this.pushArtifactList(ctx);
    markSystemDirty(player, 'hero'); pushRoleData(ctx.session);
  }

  /**
   * `31302` → 神器图鉴 `{ handbook_list: [{handbood_id, god_animal_1, god_animal_2, status}] }`。
   *
   * 配置来自 `god_animal_data#2`（16 行，`god_animal_id1/id2/title/attr/power`
   * —— 就是"两个神器组合成羁绊"）。
   * status=0未集齐、1可激活、2已激活；使用真实不连续的配置键。
   */
  private pushHandbook(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getArtifactSave(player);
    const rows = ctx.world.deps.data.sheet('god_animal_data', '2') as Record<string, Record<string, unknown>>;
    const handbook_list = Object.entries(rows).map(([key, r]) => {
      const a = Number(r.god_animal_id1 ?? 0);
      const b = Number(r.god_animal_id2 ?? 0);
      const activated = save.handbook?.[key] === true;
      const has = (id: number): boolean => activated || artifactCountOf(player, id) > 0;
      return {
        handbood_id: Number(key),
        god_animal_1: has(a) ? a : 0,
        god_animal_2: has(b) ? b : 0,
        status: activated ? 2 : has(a) && has(b) ? 1 : 0,
      };
    });
    ctx.session.send(NProto.R31302, { handbook_list });
  }

  private onActivateHandbook(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const id = Number(ctx.data.id); const save = getArtifactSave(player);
    const reply = (res: number, msg: string) => ctx.session.send(NProto.R31308, { res, msg, id });
    const row = ctx.world.deps.data.record<{ god_animal_id1: number; god_animal_id2: number }>('god_animal_data', '2', id);
    if (!Number.isSafeInteger(id) || !row) return reply(0, '图鉴不正确');
    if (save.handbook?.[String(id)]) return reply(0, '该图鉴已激活');
    if (artifactCountOf(player, row.god_animal_id1) < 1 || artifactCountOf(player, row.god_animal_id2) < 1) return reply(0, '图鉴神器未集齐');
    try { player.commitMutation(() => {
      save.handbook![String(id)] = true; player.markDirty('artifact');
    }); } catch (e) {
      ctx.world.log.error(`神器图鉴保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return reply(0, '激活失败，请重试');
    }
    this.pushHandbook(ctx); markSystemDirty(player, 'hero'); pushRoleData(ctx.session); reply(1, '');
  }

  /** Both native list and detail buttons remove help; type only selects which UI closes. */
  private onRemoveHelp(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const save = getArtifactSave(player); const pos = Number(ctx.data.pos); const type = Number(ctx.data.type);
    const eq = save.equips?.[String(pos)]; const id = eq?.id ?? 0; const help_id = eq?.help_id ?? 0;
    const reply = (res: number, msg: string) => ctx.session.send(NProto.R31312, { res, msg, id, help_id, type });
    if (!Number.isInteger(pos) || pos < 1 || pos > ARTIFACT_POS_MAX || ![1, 2].includes(type)) return reply(0, '助战操作不正确');
    if (!id || !help_id) return reply(0, '该位置没有助战神器');
    try { player.commitMutation(() => { eq!.help_id = 0; player.markDirty('artifact'); }); }
    catch (e) {
      ctx.world.log.error(`神器助战卸下保存失败 rid=${player.rid}: ${(e as Error).message}`);
      return reply(0, '卸下失败，请重试');
    }
    this.pushArtifactList(ctx); markSystemDirty(player, 'hero'); pushRoleData(ctx.session); reply(1, '');
  }

  /** 按玩家等级选档（`lev_min`/`lev_max`），并做每日重置 */
  private rowFor(ctx: GameContext, player: Player, save: ArtifactSave): SearchRow | null {
    const today = todayKey(ctx.world.now()*1000);
    save.day ??= today;
    save.free_used ??= 0;save.buy_used ??= 0;save.total_draws ??= 0;
    save.next_free_time ??= 0;save.active ??= 0;save.owned ??= {};
    if (save.day < today) {
      save.day = today;
      save.free_used = 0;
      save.buy_used = 0;
      save.next_free_time = 0;
    }
    const lev = Number(player.row.lev) || 1;
    const rows = ctx.world.deps.data.records<Record<string, unknown>>('search_artifact_data', '1');
    for (const r of rows) {
      const min = Number(r.lev_min ?? 0);
      const max = Number(r.lev_max ?? 999999);
      if (lev >= min && lev <= max) {
        return {
          id: Number(r.id ?? 0),
          free_times: Number(r.free_times ?? 0),
          gold_times: Number(r.gold_times ?? 0),
          god_animal_id: Number(r.god_animal_id ?? 0),
          lev_min: min,
          lev_max: max,
          single_award: r.single_award,
          multi_award: r.multi_award,
        };
      }
    }
    return null;
  }

  private pushInfo(ctx: GameContext): void {
    const player=ctx.session.player;if(!player)return;
    try {assertArtifactSearchState(player,()=>ctx.world.now());}
    catch(error){ctx.world.log.error(`神器搜寻查询拒绝 rid=${player.rid}: ${String(error)}`);return;}
    const session=Object.create(ctx.session);session.player=previewPlayer(player);
    this.pushSearchInfo({...ctx,session});
  }

  private pushSearchInfo(ctx:GameContext):void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getArtifactSave(player);
    this.pushArtifactWarehouse(ctx);
    const row = this.rowFor(ctx, player, save);
    /**
     * ★ 「搜寻神器礼包」（特权 id **74**，15 天）效果：**每天 +3 次免费搜寻**。
     *   描述见 `privilege_data#1[74].desc`："搜寻神器必备特权礼包！每天增加3次免费搜寻次数"。
     */
    const privBonus = hasPrivilege(player, PRIVILEGE.artifact) ? PRIVILEGE_ARTIFACT_FREE : 0;
    const freeTotal = (row?.free_times ?? 0) + privBonus;
    const goldTotal = row?.gold_times ?? 0;
    ctx.session.send(NProto.R31401, {
      left_free_times: Math.max(0, freeTotal - save.free_used),
      next_free_time: nextSearchFreeTime(save,freeTotal-save.free_used,ctx.world.now()),
      left_buy_times: Math.max(0, goldTotal - save.buy_used),
      active: hasPrivilege(player, PRIVILEGE.artifact) ? 1 : save.active,
    });
  }

  /**
   * 抽取（`S31402 { type, times }`）。
   *
   * ★ **`type` 恒为 1**（客户端 `GACtrl.selLtType` 初始值，从不改），
   *   `times` = 1（单抽）或 10（十连）。免费/元宝的区别在**资源**上：
   *
   *   ```js
   *   // 客户端按钮逻辑（@1900903 / @1901501）
   *   h = findGoodsNum(1000240)                 // 神器罗盘数量
   *   h >= 消耗数量 → m_single_type = 0         // 用罗盘
   *   else left_buy_times > 0 → m_single_type = 1   // 用元宝
   *   ```
   *
   *   消耗（`search_artifact_data#1`）：
   *   - 罗盘 `single_item_loss` = `{base_id:1000240, num:1}` / `multi_item_loss` = num 10
   *   - 元宝 `single_gold_loss` = `{base_id:2, num:220}` / `multi_gold_loss` = num 2000
   *   免费次数 `free_times` = 3（每天），元宝次数上限 `gold_times` = 10（每天）。
   */
  private onDraw(ctx: GameContext): void {
    const player=ctx.session.player;if(!player)return;
    const session=Object.create(ctx.session);
    session.send=(cmd:number,data:Record<string,unknown>)=>{
      const payload=structuredClone(data);
      if(cmd===NProto.R31402&&payload.res===0)throw new ArtifactSearchRefusal(payload);
      player.afterCommit(()=>{
        if(cmd===NProto.R31402){new BagModule().pushChange(ctx,StorageType.backpack);pushRoleData(ctx.session);}
        ctx.session.send(cmd,payload);
      });
    };
    try {player.commitMutation(()=>{
      assertArtifactSearchState(player,()=>ctx.world.now());assertEconomicState(ctx,['wallet','bag']);
      this.draw({...ctx,session});
    });}
    catch(error){
      ctx.world.log.error(`神器搜寻保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.session.send(NProto.R31402,error instanceof ArtifactSearchRefusal?error.response:
        {res:0,msg:error instanceof ArtifactSearchRewardError?error.message:'神器搜寻存档或保存异常，请修复后重试',module:0,times:0,left_free_times:0,next_free_time:0,left_buy_times:0,item_list:[]});
    }
  }

  private draw(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = getArtifactSave(player);
    const row = this.rowFor(ctx, player, save);
    /**
     * ★ 免费次数 = 配置基础值 + 「搜寻神器礼包」特权加成（id **74**，15 天，每天 +3 次）。
     *   必须**在 reply 闭包之前**算好（reply 引用它，否则命中 TDZ 报错）。
     */
    const freeTotal =
      (row?.free_times ?? 0) + (hasPrivilege(player, PRIVILEGE.artifact) ? PRIVILEGE_ARTIFACT_FREE : 0);
    const reply = (payload: Record<string, unknown>): void => {
      ctx.session.send(NProto.R31402, {
        module: 0,
        left_free_times: Math.max(0, freeTotal - save.free_used),
        next_free_time: nextSearchFreeTime(save,freeTotal-save.free_used,ctx.world.now()),
        left_buy_times: Math.max(0, (row?.gold_times ?? 0) - save.buy_used),
        item_list: [],
        ...payload,
      });
    };
    if (!row) {
      reply({ res: 0, msg: '搜寻未开放', times: 0 });
      return;
    }
    const times = Number(ctx.data.times);
    if (![1, 10].includes(times) || Number(ctx.data.type) !== 1) {
      reply({ res: 0, msg: '搜寻参数不正确', times: 0 }); return;
    }
    const ten = times >= 10;

    /** 读消耗配置（罗盘 / 元宝），以及每档的免费次数 */
    const cfg = data.record<Record<string, unknown>>('search_artifact_data', '1', row.id) ?? {};
    const itemLoss = artifactSearchCost(data,cfg[ten ? 'multi_item_loss' : 'single_item_loss'],1000240);
    const goldLoss = artifactSearchCost(data,cfg[ten ? 'multi_gold_loss' : 'single_gold_loss'],2);
    const bonus = ten ? cfg.multi_award : cfg.single_award;
    validateArtifactSearchBonus(data,bonus);
    const {pool,totalWeight}=artifactSearchPool(data);
    const rewardBefore=artifactRewardBefore(player);

    /** ★ 免费次数已在函数开头算好（含「搜寻神器礼包」特权 id 74 的每天 +3 次） */
    const freeLeft = Math.max(0, freeTotal - save.free_used);
    const buyLeft = Math.max(0, row.gold_times - save.buy_used);

    /**
     * 付费路径优先用**罗盘**（够的话），否则用**元宝**（受 `gold_times` 每日上限约束）。
     * 免费次数够则优先走免费（不扣任何东西）。
     */
    const hasCompass = countItem(player, itemLoss.baseId) >= itemLoss.num;

    /**
     * 免费次数优先（`free_times` 是"每天赠送的搜寻次数"）：
     * 免费够就直接用免费，不扣罗盘/元宝。
     */
    const payment = freeLeft >= times ? 'free' : hasCompass ? 'compass' : 'gold';
    if (payment === 'gold' && buyLeft >= times) {
      /** 元宝路径：单抽扣 220、十连扣 2000，且受每日元宝次数上限约束 */
      if (getByLabel(player, 'gold') < goldLoss.num) {
        reply({ res: 0, msg: '元宝不足', times: 0 });
        return;
      }
    } else if (payment === 'gold') {
      reply({ res: 0, msg: '搜寻次数不足', times: 0 });
      return;
    }

    /**
     * 抽取池：`search_artifact_data#4`，按 `prob`（"0.03%"）加权。
     *
     * ★★ **必须归一化**：这张表的 `prob` 合计是 **200%**（不是 100%），
     *   直接 `roll * totalWeight` 会让"没命中"的 roll 落到**池尾那一条**
     *   （`picked` 的初值），等于把最后一条的概率放大到 50% —— 掉落分布全错。
     *   正确做法是逐条累加、命中即止，**累加完还没命中就重摇**（最多 3 次）。
     */
    const itemList: { base_id: number; num: number }[] = [];
    /** 道具配置查询（播报要拿名字和 color） */
    const itemCfgOf = (baseId: number): Record<string, unknown> | undefined =>
      data.findRecord<Record<string, unknown>>('item_data', baseId, ['get_data']);
    /** 本批**值得播报**的 4 色及以上道具（base_id -> 总数量），一次抽取只播一条 */
    const rareGot = new Map<number, { name: string; num: number }>();
    let seq = save.total_draws;
    let bonusGot: ReturnType<typeof grantByDesc> | undefined;
    if (payment === 'free') save.free_used += times;
    else if (payment === 'compass') {
      if (!removeItem(player, itemLoss.baseId, itemLoss.num)) throw new Error('罗盘不足');
    } else {
      if (!costByDesc(player, { '0': { type: 'loss', label: 'item', base_id: goldLoss.baseId, bind: 1, num: goldLoss.num } })) throw new Error('元宝不足');
      save.buy_used += times;
    }
    for (let i = 0; i < times; i++) {
      let picked: (typeof pool)[number] | undefined;
      for (let attempt = 0; attempt < 3 && !picked; attempt++) {
        seq++;
        const roll = rnd(seq) * totalWeight;
        let acc = 0;
        for (const r of pool) {
          acc += r.prob;
          if (roll <= acc) {
            picked = r;
            break;
          }
        }
      }
      /** 三次都没命中（配置概率不足 100%）就不发东西，而不是白送池尾那条 */
      if (!picked) continue;
      const before = artifactIds(ctx).has(picked.item_id) ? artifactCountOf(player, picked.item_id) : 0;
      const mirror = countItem(player, picked.item_id);
      if (before > mirror) addItem(player, picked.item_id, before - mirror);
      addItem(player, picked.item_id, picked.number, 1);
      if (before || artifactIds(ctx).has(picked.item_id)) save.owned[String(picked.item_id)] = before + picked.number;
      itemList.push({ base_id: picked.item_id, num: picked.number });
      /**
       * ★ 只**收集**值得播报的道具（4 色及以上），**循环结束后统一播一条**。
       *   十连抽到同一样东西会命中多次，逐次播报会刷屏。
       */
      const cfgItem = itemCfgOf(picked.item_id);
      if (Number(cfgItem?.color ?? 0) >= 4) {
        const prev = rareGot.get(picked.item_id);
        rareGot.set(picked.item_id, {
          name: String(cfgItem?.name ?? `道具${picked.item_id}`),
          num: (prev?.num ?? 0) + picked.number,
        });
      }
    }
    /** 一条播报说清：在哪个玩法、抽了几次、拿到什么（合并同类） */
    if (rareGot.size > 0) {
      const detail = [...rareGot.values()]
        .map((v) => `<font color='#ffba00'>${v.name}</font> ×${v.num}`)
        .join('、');
      player.afterCommit(() => broadcastSystem(ctx, `在【搜寻神器】${ten ? '十连' : '单次'}搜寻中获得了 ${detail}！`, player.name));
    }
    save.total_draws = seq;
    /** 单抽/十连本身的保底奖励（`single_award` / `multi_award`） */
    bonusGot = grantByDesc(player, bonus);
    if(bonusGot.items.length+bonusGot.assets.length!==parseDescriptors(bonus).length)throw Error('神器搜寻附赠奖励发放不完整');
    assertArtifactSearchReward(ctx,rewardBefore);
    player.markDirty('artifact');
    player.afterCommit(()=>markSystemDirty(player, 'artifact'));

    reply({ res: 1, msg: '', times, item_list: itemList });
    /**
     * ★★ **「恭喜获得」弹窗**（`R17021 notice_type=1`）。
     *   把本次抽到的神器/碎片 + 保底奖励一起展示。
     *   （用户反馈：抽到东西要有提示，泛游那边也是这样）
     */
    pushGainPopup(ctx.session, bonusGot ?? { items: [], assets: [] }, itemList);
    player.afterCommit(()=>ctx.world.log.info(
      `神器搜寻 rid=${player.rid} times=${times} 抽到 ${itemList.length} 件，剩余免费 ${Math.max(0, row.free_times - save.free_used)} / 元宝 ${Math.max(0, row.gold_times - save.buy_used)}`
    ));
  }
}
