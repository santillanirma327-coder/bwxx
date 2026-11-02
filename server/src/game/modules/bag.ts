/**
 * 背包 / 道具系统（协议段 170xx）。
 *
 *   17000 S{storagetype} -> R{storagetype, volume, items[]}
 *     客户端枚举: storagetype=装备(1)、背包(2)、仓库(3)、神器(4)
 *   17008 S{id, quantity} -> 无回包      使用道具（BackpackCtrl.useGoods）
 *   17001 R{notice, storagetype, items[]} 背包变更推送（比 17000 少一个 old_id 字段）
 *   17002 R{storagetype, items[].id} 删除指定条目；全量刷新用17000
 *
 * 注意: 17003/17004/17005/17006/17007/17013/17017/17019 在客户端主包里**零引用**，
 *       是历史遗留的废弃协议，服务端不需要实现。
 *
 * 道具表 item_data.get_data[base_id] 的关键字段:
 *   group      道具分组（17=资源类 / 19,20,21=时装外观 / 10=充值卡 …）
 *   overlap    堆叠上限
 *   use_type   0=不可使用 1=可使用
 *   effect     特殊效果对象，目前只见到 {"charge":"<商品id>"}（充值卡）
 *   select_items 自选礼包内容（客户端自己弹选择框，不会走 17008）
 *   can_sell / sell_prize 出售
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { getBag, addEquipItem } from '../services/item.ts';
import { isOrdinaryConsumable, consumablePlan, ConsumableError } from '../services/ordinaryConsumables.ts';
import { addByLabel } from '../services/wallet.ts';
import { pushGainPopup } from '../services/rewards.ts';
import { findItemById, removeItemById, onBagChange } from '../services/item.ts';
import type { ItemStack } from './initialSave.ts';
import type { GameData } from '../../data/configLoader.ts';
import { getRoleSave, pushRoleData } from './role.ts';
/** ★ 武将时装（皮肤）：使用道具时激活（`hero_skin_data#skin[].item_id`） */
import { activateSkin, skinRowByItem } from './skin.ts';
import { RechargeModule } from './recharge.ts';
import { artifactWarehouseItems } from './artifact.ts';
/** 背包通用错误推送（R17099，MIGRATE-3.1） */
import { ErrorCode } from '../../core/errorCode.ts';
import { sendBagError } from './error.ts';
import { useAnimalSoul } from './animalSoul.ts';
import {atticEntries,ATTIC_LOCAL} from '../services/heroAtticState.ts';
import { methodBalance } from '../services/heroMethodState.ts';
import { assertEconomicState, assertEconomicRewardState } from '../services/welfareValidation.ts';

/** 仓库类型: 与客户端 Storagetype 对齐 */
export const StorageType = {
  backpack: 2,
  godAnimal: 4,
} as const;

/* ------------------------------------------------------------------ */
/* ★★ 背包自动同步                                                       */
/* ------------------------------------------------------------------ */

/**
 * `world` 引用 —— 由 `onEnter` 捕获。
 *
 * `item.ts` 的变更通知只带 `Player`，没有 `Session`，
 * 需要靠 `world.getOnline(rid)` 找会话；而 `item.ts` 是底层服务，
 * 直接 import `world.ts` 会绕成循环依赖，所以走「通知 + 这里推包」。
 */
let worldRef: GameContext['world'] | null = null;

/** 待同步的玩家（同一 tick 内去重，避免一次发奖推好几个包） */
const pendingBagSync = new Set<Player>();
let bagSyncScheduled = false;
const atticResourceSnapshots=new WeakMap<Player,string>();
const atticBagSnapshot=(p:Player)=>JSON.stringify((p.read<any>('bag')?.items??[]).filter((i:any)=>[8001001,8001002].includes(i?.base_id)));
const methodResourceSnapshots = new WeakMap<Player,string>();

function flushBagSync(): void {
  bagSyncScheduled = false;
  const list = [...pendingBagSync];
  pendingBagSync.clear();
  const world = worldRef;
  if (!world) return;
  for (const player of list) {
    try {
      const session = world.getOnline(player.rid);
      if (!session) continue; // 离线玩家不用推，下次登录会全量下发
      // Method rewards remain physical bag items, while original BFa reads
      // RoleInfo.method_1/2. Publish their aggregate only when it changes.
      const attrs=[{key:-93,val:methodBalance(player,1000140)},{key:-94,val:methodBalance(player,1000141)}];
      const methodSnapshot=JSON.stringify(attrs);
      if(methodResourceSnapshots.get(player)!==methodSnapshot){session.send(12001,{attrs});methodResourceSnapshots.set(player,methodSnapshot);}
      /**
       * R17001 only merges entries and cannot remove an exhausted stack.
       * R17000 replaces the native inventory, including deletions.
       */
      const bag = getBag(player);
      session.send(NProto.R17000, {
        volume: BAG_VOLUME + bag.items.length,
        storagetype: StorageType.backpack,
        items: bag.items.map((it, idx) => ({
          id: it.id,
          old_id: 0,
          pos: idx,
          base_id: it.base_id,
          bind: it.bind ?? 1,
          quantity: it.num,
          /**
           * ★★ **强化等级取道具自己的 `lev`**（2026-10-04 修）。
           *
           * 原来这里**恒发 0** ⇒ 就算神兵有强化等级，客户端从背包读到的也是 0
           * （`bagCtrl.gItemData(weapon_list[i])` 读的就是这个 `lev`）。
           */
          lev: Number(it.lev ?? 0),
          color: 0,
          /** ★ `exattr` 也要发（命格/玉石/锦囊的等级都落在它上面，见 initialSave.ts: ItemStack.exattr） */
          exattr: bagExattr(it),
        })),
      });
      const atticSnapshot=atticBagSnapshot(player);
      if(atticResourceSnapshots.get(player)!==atticSnapshot&&player.lev>=ATTIC_LOCAL.openLevel&&world.deps?.data){session.send(12801,{is_open:1,hero_attic_list:atticEntries(world.deps.data,player)});}
      atticResourceSnapshots.set(player,atticSnapshot);
      session.send(NProto.R17000, { storagetype: StorageType.godAnimal, volume: BAG_VOLUME, items: artifactWarehouseItems(player) });
    } catch {
      /* 忽略单个玩家失败 */
    }
  }
}

/**
 * 订阅背包变更（模块加载时执行一次）。
 *
 * ★ 之前只有**调用方自己记得**调 `bag.pushChange()` 才推包，
 *   而全项目有 50 多处改背包的地方，漏一处玩家就要刷新页面。
 *   现在改成 `item.ts` 统一通知，**新增发放点自动同步**。
 */
onBagChange((player) => {
  pendingBagSync.add(player);
  if (bagSyncScheduled) return;
  bagSyncScheduled = true;
  setTimeout(flushBagSync, 0);
});

export const BAG_VOLUME = 200;

interface ItemRow {
  name?: string;
  group?: number;
  overlap?: number;
  use_type?: number;
  effect?: unknown;
  select_items?: unknown;
  can_sell?: number;
}

export class BagModule implements GameModule {
  readonly name = 'bag';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S17000, (ctx) => this.onQuery(ctx));
    reg.on(NProto.S17008, (ctx) => this.onUseItem(ctx));
  }

  /** 进场推送一次背包（客户端自己也会请求，这里主动推让它立刻有数据） */
  onEnter(ctx: GameContext): void {
    worldRef = ctx.world;
    if (!ctx.session.player) return;
    atticResourceSnapshots.set(ctx.session.player,atticBagSnapshot(ctx.session.player));
    methodResourceSnapshots.set(ctx.session.player,JSON.stringify([{key:-93,val:methodBalance(ctx.session.player,1000140)},{key:-94,val:methodBalance(ctx.session.player,1000141)}]));
    ctx.session.send(NProto.R17000, this.payload(ctx.session.player, StorageType.backpack));
    ctx.session.send(NProto.R17000, this.payload(ctx.session.player, StorageType.godAnimal));
  }

  private onQuery(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const storagetype = Number(ctx.data.storagetype) || StorageType.backpack;
    ctx.session.send(NProto.R17000, this.payload(player, storagetype));
  }

  /* ------------------------- 使用道具 ------------------------- */

  private onUseItem(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const instanceId = toNum(ctx.data.id);
    const quantity = Number(ctx.data.quantity);
    if (!Number.isSafeInteger(instanceId) || instanceId <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0) {
      sendBagError(ctx, ErrorCode.BAD_PARAM); return;
    }
    // Resolve the route without populating the live cold cache. Reads inside
    // the ordinary-use transaction are restored with the rest of a failed use.
    let item: ItemStack | undefined;
    try {
      const bag=player.peek<{items:ItemStack[]}>('bag')
        ?? ctx.world.deps.repo.loadModule<{items:ItemStack[]}|undefined>(player.rid,'bag',undefined);
      if(bag!==undefined&&(!Array.isArray(bag?.items)))throw Error('背包存档异常');
      item=bag?.items.find(i=>i?.id===instanceId);
    } catch { sendBagError(ctx, ErrorCode.BAD_PARAM); return; }
    if (!item) {
      /** 道具实例不存在: R17099 弹「物品不存在」（背包通用错误通道） */
      sendBagError(ctx, ErrorCode.ITEM_MISSING);
      return;
    }

    const cfg = ctx.world.deps.data.record<ItemRow>('item_data', 'get_data', item.base_id) ?? {};
    if (quantity > item.num) { sendBagError(ctx, ErrorCode.ITEM_SHORT); return; }
    const use = quantity;
    if (Number(cfg.group) === 34) { useAnimalSoul(ctx); return; }
    if (isOrdinaryConsumable(cfg)) { this.useOrdinaryConsumable(ctx, instanceId, use); return; }
    item=findItemById(player,instanceId)!;
    if (cfg.effect && typeof cfg.effect === 'object' && 'charge' in cfg.effect) {
      const session = Object.create(ctx.session);
      session.send = (cmd: number, payload: Record<string, unknown>) => player.afterCommit(() => ctx.session.send(cmd, payload));
      try { player.commitMutation(() => {
        if (!removeItemById(player, instanceId, use)) throw Error('充值卡数量不足');
        if (!new RechargeModule().redeemChargeCard({ ...ctx, session }, Number((cfg.effect as Record<string, unknown>).charge), use))
          throw Error('充值卡商品发货失败');
        player.afterCommit(() => { this.pushChange(ctx, StorageType.backpack); pushRoleData(ctx.session); });
      }); } catch (error) {
        ctx.world.log.error(`充值卡保存失败: ${String(error)}`); sendBagError(ctx, ErrorCode.BAD_PARAM);
      }
      return;
    }
    const result = this.applyUse(ctx, player, item, cfg, use);

    if (!result.consumed) {
      // 不认识的用法: 不消耗道具，只把当前背包回给客户端，避免误删玩家物品
      ctx.world.log.debug(`使用道具未实现 base_id=${item.base_id}(${cfg.name ?? ''}) group=${cfg.group}`);
      this.pushChange(ctx, StorageType.backpack);
      return;
    }

    removeItemById(player, instanceId, use);
    ctx.world.log.info(`使用道具 rid=${player.rid} ${cfg.name ?? item.base_id} x${use} -> ${result.note}`);
    this.pushChange(ctx, StorageType.backpack);
    if (result.changedRole) pushRoleData(ctx.session);
  }

  /** Resource packs and fixed gifts have no R17008; only committed inventory and rewards are pushed. */
  private useOrdinaryConsumable(ctx: GameContext, id: number, quantity: number): void {
    const player = ctx.session.player!, original = ctx.session, session = Object.create(original);
    session.send = (cmd: number, payload: Record<string, unknown>) => {
      const copy = structuredClone(payload); player.afterCommit(() => original.send(cmd, copy));
    };
    ctx = { ...ctx, session };
    try {
      player.commitMutation(() => {
        assertEconomicState(ctx, ['wallet','bag']);
        const previous={...(player.peek<{res:Record<string,number>}>('wallet')?.res??{})};
        const plan = consumablePlan(ctx, id, quantity), rewards = plan.rewards;
        if (!removeItemById(player, id, quantity)) throw Error('道具数量已改变');
        for (const reward of rewards) {
          if (reward.label) { if (!addByLabel(player, reward.label, reward.num)) throw Error('资源奖励未支持'); }
          else { const item = addEquipItem(player, reward.base_id, [], 0, reward.bind); item.num = reward.num; }
        }
        if (plan.random) player.set('randomGifts', plan.random);
        assertEconomicRewardState(ctx, previous);
        pushRoleData(ctx.session); this.pushChange(ctx, StorageType.backpack);
        pushGainPopup(ctx.session, { items: rewards.map(r => ({ base_id: r.base_id, num: r.num })) });
      });
    } catch (error) {
      ctx.world.log.error('普通道具使用失败 rid=' + player.rid + ': ' + String(error));
      sendBagError({ ...ctx, session: original }, error instanceof ConsumableError ? error.code : 2150031);
    }
  }

  /** 按道具配置执行使用效果，返回是否成功消耗 */
  private applyUse(
    ctx: GameContext,
    player: Player,
    item: ItemStack,
    cfg: ItemRow,
    use: number
  ): { consumed: boolean; note: string; changedRole: boolean } {
    const data = ctx.world.deps.data;
    const group = Number(cfg.group ?? 0);

    // 2) 时装 / 外观（group 19/20/21）: 激活到角色外观列表
    if (group === 19 || group === 20 || group === 21) {
      const save = getRoleSave(player);
      if (!save.looks.some((l) => l.key === item.base_id)) {
        save.looks.push({ key: item.base_id, val: 1, str: '' });
        player.markDirty('role');
      }
      return { consumed: true, note: '激活动态外观', changedRole: true };
    }

    /**
     * 2b) ★★ **武将时装（皮肤）**：`hero_skin_data#skin` 里 `item_id` 命中就激活。
     *
     * 2026-10-05 补。时装道具（`item_data.group = 24`，如 `23000010` =「时空绅士(永久)」、
     * `23000011` =「时空绅士(7天)」）**在使用时**才把皮肤写进玩家存档；
     * `time = 0` 永久、否则**绝对到期时间戳** = 现在 + `time`（与客户端 `getSkinTime` 同口径）。
     * 激活后推 `R20049 {op_type:1, base_id}` —— 客户端 `on20049` 会弹「获得时装」面板。
     */
    const skinRow = skinRowByItem(data, Number(item.base_id));
    if (skinRow) {
      const secs = Math.max(0, Math.trunc(Number(skinRow.time ?? 0)));
      const expireAt = secs > 0 ? ctx.world.now() + secs : 0;
      const got = activateSkin(player, data, Number(item.base_id), expireAt);
      ctx.session.send(NProto.R20049, { op_type: 1, base_id: Number(item.base_id) });
      return {
        consumed: true,
        note:
          `激活时装 ${skinRow.name ?? item.base_id}（武将 ${got?.heroBaseId ?? 0} 皮肤 ${got?.skinId ?? 0}` +
          `${expireAt ? `，到期 ${new Date(expireAt * 1000).toLocaleString('zh-CN')}` : '，永久'}）`,
        changedRole: false,
      };
    }

    // 3) 自选礼包: 客户端会自己弹选择框，正常不会走到这里
    if (cfg.select_items && typeof cfg.select_items === 'object' && Object.keys(cfg.select_items).length > 0) {
      return { consumed: false, note: '自选礼包由客户端弹窗处理', changedRole: false };
    }

    return { consumed: false, note: `未识别的道具用法 group=${group}`, changedRole: false };
  }

  /* ------------------------- 下发 ------------------------- */

  payload(player: Player, storagetype: number): Record<string, unknown> {
    const bag = getBag(player);
    if (storagetype === StorageType.godAnimal) return { storagetype, volume: BAG_VOLUME, items: artifactWarehouseItems(player) };
    // Ordinary inventory remains compatible with legacy storage queries. Relics use storage 4 above.
    const items = bag.items;
    return {
      storagetype,
      volume: BAG_VOLUME + bag.items.length,
      items: items.map((it, idx) => this.itemToProto(it, idx, true)),
    };
  }

  /** Full inventory replacement also removes consumed entries in the native client. */
  pushChange(ctx: GameContext, storagetype: number): void {
    const player = ctx.session.player;
    if (!player) return;
    if (storagetype === StorageType.godAnimal) {
      ctx.session.send(NProto.R17000, this.payload(player, storagetype));
      return;
    }
    ctx.session.send(NProto.R17000, this.payload(player, storagetype));
  }

  private itemToProto(it: ItemStack, index: number, withOldId: boolean): Record<string, unknown> {
    const base: Record<string, unknown> = {
      id: it.id,
      pos: index,
      base_id: it.base_id,
      bind: it.bind ?? 1,
      quantity: it.num,
      lev: Number(it.lev ?? 0),
      color: 0,
      exattr: bagExattr(it),
    };
    if (withOldId) return { id: it.id, old_id: 0, ...base };
    return base;
  }
}

/**
 * 背包道具 -> `exattr`（客户端 `R17000/R17001.items[].exattr`）。
 *
 * ★ 神兵只把等级记在 `lev` 上（历史实现），命格/玉石/锦囊则**必须**有 `exattr`
 *   —— 客户端读的是 `bagCtrl.getExattrVByK(item.exattr, ComCt.IEquipAttrType.ysLev)`。
 * 两边都发，避免再出现"服务端有等级、客户端显示 0"的老问题。
 */
function bagExattr(it: ItemStack): { type: number; target: number; value: number; desc: string }[] {
  const list = Array.isArray(it.exattr) ? [...it.exattr] : [];
  if (Number(it.lev ?? 0) > 0 && !list.some((e) => Number(e.type) === 2)) {
    list.push({ type: 2, target: 0, value: Number(it.lev), desc: '' });
  }
  return list;
}

function toNum(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export type { GameData };
