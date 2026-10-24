/**
 * ★★★ **寻宝**（客户端 `XunBCtrl` / `XunBUi`，协议 `30601` ~ `30604`）—— 2026-10-09 从零实现。
 *
 * > 用户报：「普通的寻宝活动里面是空的，把他按规则写上去」。
 * > 真机现象：面板（幸运寻宝/高级寻宝 两个页签）打得开，但**中间 8 个格子全是空白底图**，
 * > 幸运值 0、寻宝记录空。
 * > 根因：`30601~30604` **一条都没实现**（`dianjiang.ts:188` / `index.ts:287` 早就标了"未实现"）
 * > ⇒ 客户端 `TreasureCtrl.reqDataBeforeEnter → send30601()` 拿到兜底全零 ⇒
 * > `treasure_list` 为空 ⇒ 格子没有 `base_id` ⇒ 画不出东西。
 *
 * ============================================================================
 * 一、协议（逐字段抄自 `server/data/protocol/{send,recv}.json`，不是猜的）
 * ============================================================================
 *
 * | 方向 | 字段 | 客户端消费点 |
 * |---|---|---|
 * | C→S `S30601 {}` | 空 | `TreasureCtrl.reqDataBeforeEnter`（`:1270528`）|
 * | S→C `R30601` | `luck_val, advance_luck_val, luck_list[{luck_id}], treasure_list[{type, item_list[{base_id, is_reward, num, box_index}]}], left_luck_time, left_advance_time, record_list[{type, name, base_id}]` | `sd30601Hdr`（`:1272481`）|
 * | C→S `S30602 {type, num_type}` | `num_type` 1=单抽 / 2=连抽 | `startTreasure(type, num)`（`:1271420`）|
 * | S→C `R30602` | `res, msg, type, num_type, item_list[{base_id, box_index}], record_list[], stop_base_id, luck` | `sd30602Hdr`（`:1274187`）|
 * | C→S `S30603 {luck_id}` | 领幸运值里程碑 | 视图 `cp1/cpI[t]` 的红点点击（`:3098561`）|
 * | S→C `R30603` | `res, msg, luck_id, luck, luck_list[]` | `sd30603Hdr`（`:1274925`）|
 * | C→S `S30604 {type}` | ⚠️ 字段名叫 `type`，客户端传的却是**格子序号** `_selIndex+1`（`:3097575`，按钮 `cp8` = 免费刷新）| 视图 |
 * | S→C `R30604` | `res, msg, type, item_list[{base_id, num, box_index}], next_time` | `sd30604Hdr`（`:1275301`）|
 *
 * ## ★ `is_reward` 的方向（很容易搞反）
 *
 * - `R30601`：`is_reward = 1` 表示这一格**还没被抽走**（客户端画成正常宝物）；
 * - `R30602`：客户端把本次抽到的格子置 `is_reward = 0`（`o.box_index == l.box_index && (o.is_reward = 0)`）；
 * - `R30604`：刷新后客户端把该页签的 `item_list` **整体替换**成新列表（`is_reward = 1`）。
 *
 * ⇒ 服务端语义：**`is_reward = 1` = 可抽，`0` = 已抽走**。
 *
 * ============================================================================
 * 二、配置 `treasure_data`（5 张分表，全部实测 dump 过）
 * ============================================================================
 *
 * | 分表 | 行数 | 字段 | 用途 |
 * |---|---|---|---|
 * | `#1` | 5 | `id, type, level_lower, level_upper, total=8, refresh_consume{gold 30}, single, multiple, times, reward{explore 10}, notice_id, reward_ids` | **档位**：`type`(1 幸运/2 高级) × 等级段 |
 * | `#2` | 10 | `id, type, luck_value, award` | 幸运值里程碑（100/300/500/700/1000，每 type 5 档）|
 * | `#3` | 49 | 键=位置，值 `{base_id, color}` | **奖池道具表**（按 JSON 行序，1-based）|
 * | `#4` | 40 | `id, box, weight, group, repeat_items, no_repeat_items` | 每个 reward id 落在**第几格** + 权重 |
 *
 * ## ★★★ 奖池是怎么对上道具的（这一步最容易卡住）
 *
 * `#4` 里**没有道具字段**，`#3` 的键又是 `base_id` 不是 1..40。对上它们的办法：
 * - `#1.reward_ids` 是**位置串**：`1,2,3,4,5,6,7,8`（1 档）/ `9..16` / `17..24` / `25..32` / `33..40`；
 * - 位置 i ⇒ 道具 = **`#3` 的第 i 行**（JSON 行序，1-based），格子 = `#4[i].box`，权重 = `#4[i].weight`；
 * - 自检：1 档 8 个权重 `10+100+55+285+30+280+90+150 = **1000**` ✓（每档都是 1000，正是权重分母）；
 * - 1 档 8 个道具依次是「5星随机碎片 / 5星魏国碎片 / 5星蜀国碎片 / 5星吴国碎片 / 5星群雄碎片 /
 *   4星随机碎片 / 4星魏国碎片 / 4星蜀国碎片」——低权重的第 1 格正是最稀有的 5 星随机碎片 ✓
 *   ⇒ 顺序解释成立（不是巧合）。
 *
 * ## 消耗（`#1`）
 *
 * | type | 单抽 `single` | 连抽 `multiple` | 连抽次数 `times` |
 * |---|---|---|---|
 * | 1 幸运寻宝 | 幸运藏宝图 `1000100` ×1 | ×12 | **15** |
 * | 2 高级寻宝 | 高级藏宝图 `1000090` ×1 | ×10 | **10** |
 *
 * 每次寻宝还给 `reward.explore`（寻宝积分 ×10，`attrs.ts` 里 `explore` = 资源 attr 8）。
 *
 * ============================================================================
 * 三、本实现的口径（配置没写清的地方标 ⏳）
 * ============================================================================
 *
 * - ⏳ **幸运值增长**：每次抽中一格 `luck + 1`（配置里没有"每次加多少"的键，取最小口径）；
 * - ⏳ **免费刷新周期**：`FREE_REFRESH_SEC = 3600`（`R30604.next_time = now + 3600`）。
 *   客户端「下次免费刷新」是倒计时；实测截图是 `00:00:00` ⇒ 首次进面板 `next_free = 0`（立刻可免费用）；
 * - ⏳ **刷新（`30604`）语义**：把**该格**的道具按权重重新抽一个（配置没写"刷新做什么"，
 *   但按钮 `cp8` 紧挨着"免费刷新"倒计时、且收费 30 元宝，重抽单格是唯一自洽的解释）；
 * - ⏳ **`stop_base_id`**：客户端只把它当事件参数传出去（`sendEvent(XunBConst.EVT4, stop_base_id)`），
 *   没有配置依据 ⇒ 这里发本次抽到的**最后一个** `base_id`；
 * - `S30604.type` 实际是**格子序号** ⇒ 服务端用"玩家当前页签"（`curType`，默认 1，抽奖时更新）定位棋盘。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { canAfford, costByDesc, grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { addRes } from '../services/wallet.ts';

const TABLE = 'treasure_data';
/** 幸运寻宝 */
const TYPE_LUCK = 1;
/** 高级寻宝 */
const TYPE_ADV = 2;
/** ⏳ 免费刷新间隔（秒）—— 配置无键，见文件头 §三 */
const FREE_REFRESH_SEC = 3600;
/** 寻宝记录最多留几条 */
const RECORD_MAX = 20;
/** 资源 attr：寻宝积分（`attrs.ts` 的 `explore`） */
const RES_EXPLORE = 8;

interface Box {
  base_id: number;
  /** 1 = 可抽，0 = 已抽走（见文件头 §一） */
  is_reward: number;
}

interface Board {
  boxes: Box[];
  luck: number;
  /** 已领的幸运值里程碑 id（`#2.id`） */
  luckList: number[];
  /** 下次免费刷新的时间戳（0 = 现在就能免费用） */
  nextFree: number;
  records: { type: number; name: string; base_id: number }[];
  /** 铺这张棋盘时用的 `#1.id`（等级段变了要重铺） */
  bandId?: number;
}

interface TreasureSave {
  boards?: Record<string, Board>;
  /** 玩家当前页签（`S30604` 只给格子序号，靠它定位棋盘） */
  curType?: number;
  /**
   * ★★★ **累计寻宝次数**（抽到的**格数**，只增不减）—— 2026-10-11 补，
   * 给「**开服七日目标**」`#79~#84`「寻宝10/20/30/40/60/80次」用
   * （`task_type 39 / trigger_type 104`）。
   *
   * ## 为什么不能用 `boards[].records`（那个 20 条上限是**故意**的）
   * `records` 是**给客户端看的寻宝记录列表**（`R30601.record_list`），
   * 上限 `RECORD_MAX = 20`，超出就 `splice` 掉最老的 —— 那是**展示需求**，
   * **不要**为了任务去动它 ✗（改大了客户端列表会溢出，改小/改语义更糟）。
   *
   * ## 口径
   * 单抽 +1、连抽 +`drawn.length`（幸运 15 / 高级 10，即**按抽到的格数**算）——
   * 与 `recruit.ts`/`general.ts`「十连算 10 次」的既有口径一致（用户实测要求过）。
   * ⚠️ 老存档没有这个键 ⇒ `saveOf()` 里 `?? 0` 兜底，**从今天开始累计**（不假装有历史）。
   */
  accDraw?: number;
}

type Row = Record<string, unknown>;
const num = (v: unknown, d = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

/* ------------------------------------------------------------------ */
/* 配置读取                                                            */
/* ------------------------------------------------------------------ */

function rows(ctx: GameContext, sheet: string): Row[] {
  return ctx.world.deps.data.records<Row>(TABLE, sheet);
}

/** 玩家等级落在哪个档（`#1`：type + 等级段） */
function bandOf(ctx: GameContext, type: number, lev: number): Row | undefined {
  return rows(ctx, '1').find(
    (r) =>
      num(r.type) === type && lev >= num(r.level_lower, 1) && lev <= num(r.level_upper, 999)
  );
}

/**
 * 档位 → 8 个格子（`{box, base_id, weight}`）。
 *
 * 位置 i（1-based，来自 `#1.reward_ids`）⇒ 道具取 `#3` 的第 i 行、格子/权重取 `#4` 的 `id == i`。
 * 见文件头 §二 的"奖池是怎么对上道具的"。
 */
function poolOf(ctx: GameContext, band: Row | undefined): { box: number; base_id: number; weight: number; color: number }[] {
  if (!band) return [];
  const items = rows(ctx, '3');
  const slots = new Map<number, Row>();
  for (const r of rows(ctx, '4')) slots.set(num(r.id), r);
  const out: { box: number; base_id: number; weight: number; color: number }[] = [];
  const ids = String(band.reward_ids ?? '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((n) => n > 0);
  for (const pos of ids) {
    const item = items[pos - 1];
    const slot = slots.get(pos);
    if (!item) continue;
    out.push({
      box: num(slot?.box, out.length + 1),
      base_id: num(item.base_id),
      weight: Math.max(1, num(slot?.weight, 1)),
      color: num(item.color, 1),
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 存档                                                                */
/* ------------------------------------------------------------------ */

function saveOf(player: Player): TreasureSave {
  const s = player.get<TreasureSave>('treasure', () => ({}));
  s.boards ??= {};
  s.curType ??= TYPE_LUCK;
  /** ★ 老存档兜底：`accDraw` 是 2026-10-11 新加的累计计数（见 `TreasureSave.accDraw`）*/
  s.accDraw = Math.max(0, num(s.accDraw));
  return s;
}

/** 新铺一张棋盘：每格取该档 `box == i` 的道具；没有就用第 i 个 */
function freshBoard(ctx: GameContext, band: Row | undefined): Board {
  const pool = poolOf(ctx, band);
  const total = Math.max(1, num(band?.total, 8));
  const boxes: Box[] = [];
  for (let i = 1; i <= total; i++) {
    const hit = pool.find((p) => p.box === i) ?? pool[(i - 1) % Math.max(1, pool.length)];
    boxes.push({ base_id: hit?.base_id ?? 0, is_reward: 1 });
  }
  return { boxes, luck: 0, luckList: [], nextFree: 0, records: [] };
}

/** 取（必要时重铺）某页签的棋盘 —— 等级段变了会整盘重铺（老棋盘的道具不再适用） */
function boardOf(ctx: GameContext, player: Player, save: TreasureSave, type: number): Board {
  const band = bandOf(ctx, type, num(player.row.lev, 1));
  const key = String(type);
  const bandId = num(band?.id);
  let b = save.boards![key];
  /** ⚠️ 只在**换档**时重铺；同一档内保留玩家已抽/未抽的状态（换档后道具池完全不同） */
  if (!b || b.boxes.length === 0 || (bandId > 0 && num(b.bandId, -1) !== bandId)) {
    b = freshBoard(ctx, band);
    b.bandId = bandId;
    save.boards![key] = b;
  }
  b.boxes ??= [];
  b.luckList ??= [];
  b.records ??= [];
  b.nextFree = num(b.nextFree);
  b.luck = num(b.luck);
  /** 棋盘格子数跟配置对齐（`total` 改了也能自愈） */
  const total = Math.max(1, num(band?.total, 8));
  const pool = poolOf(ctx, band);
  while (b.boxes.length < total) {
    const i = b.boxes.length + 1;
    const hit = pool.find((p) => p.box === i) ?? pool[(i - 1) % Math.max(1, pool.length)];
    b.boxes.push({ base_id: hit?.base_id ?? 0, is_reward: 1 });
  }
  return b;
}

/* ------------------------------------------------------------------ */
/* 模块                                                                */
/* ------------------------------------------------------------------ */

export class TreasureModule implements GameModule {
  readonly name = 'treasure';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S30601, (ctx) => this.pushPanel(ctx));
    reg.on(NProto.S30602, (ctx) => this.onDraw(ctx));
    reg.on(NProto.S30603, (ctx) => this.onClaimLuck(ctx));
    reg.on(NProto.S30604, (ctx) => this.onRefresh(ctx));
  }

  /** `S30601` → `R30601` 面板全量 */
  private pushPanel(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = saveOf(player);
    const b1 = boardOf(ctx, player, save, TYPE_LUCK);
    const b2 = boardOf(ctx, player, save, TYPE_ADV);
    /** 里程碑已领列表：两个页签的 `luck_id` 不重号，合并成一条即可（客户端按 `getLkCfg(id)` 反查 type） */
    const luckList = [...b1.luckList, ...b2.luckList].sort((a, b) => a - b).map((id) => ({ luck_id: id }));
    player.markDirty('treasure');
    ctx.session.send(NProto.R30601, {
      luck_val: b1.luck,
      advance_luck_val: b2.luck,
      luck_list: luckList,
      treasure_list: [this.treasureEntry(TYPE_LUCK, b1), this.treasureEntry(TYPE_ADV, b2)],
      left_luck_time: b1.nextFree,
      left_advance_time: b2.nextFree,
      record_list: [...b1.records].slice(-RECORD_MAX),
    });
  }

  private treasureEntry(type: number, b: Board): Record<string, unknown> {
    return {
      type,
      item_list: b.boxes.map((x, i) => ({
        base_id: x.base_id,
        is_reward: x.is_reward,
        num: 1,
        box_index: i + 1,
      })),
    };
  }

  /**
   * `S30602 {type, num_type}` → `R30602`
   *
   * `num_type` 1 = 单抽（1 格）/ 2 = 连抽（`#1.times` 格：幸运 15、高级 10）。
   * 消耗取 `#1.single` / `#1.multiple`（藏宝图）。
   */
  private onDraw(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = saveOf(player);
    const type = num(ctx.data.type, TYPE_LUCK);
    const numType = num(ctx.data.num_type, 1);
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R30602, { res: 0, msg, type, num_type: numType, item_list: [], record_list: [], stop_base_id: 0, luck: 0 });
    };
    if (type !== TYPE_LUCK && type !== TYPE_ADV) return fail('该寻宝类型不存在');
    const band = bandOf(ctx, type, num(player.row.lev, 1));
    if (!band) return fail('当前等级没有可用的寻宝档位');
    const cost = (numType === 2 ? band.multiple : band.single) as Record<string, unknown> | undefined;
    /**
     * ⚠️ `canAfford()` 返回的是 **`{ok, lack?}` 对象**，不是布尔 ——
     * 第一版我写成 `if (!canAfford(...))` ⇒ 对象恒为真 ⇒ **消耗检查形同虚设**
     * （`treasureTest` 的"没有藏宝图也要被拦"当场抓到）。
     */
    if (!canAfford(player, cost).ok) return fail('藏宝图不足');
    const board = boardOf(ctx, player, save, type);
    save.curType = type;

    const drawTimes = numType === 2 ? Math.max(1, num(band.times, 1)) : 1;
    const pool = poolOf(ctx, band);
    const drawn: { base_id: number; box_index: number }[] = [];
    const granted: { base_id: number; num: number }[] = [];
    for (let k = 0; k < drawTimes; k++) {
      /** 全抽完 ⇒ 自动重铺（客户端把抽走的格子标 `is_reward=0`，8 格都 0 时没有可抽的了） */
      if (!board.boxes.some((b) => b.is_reward === 1)) this.reshuffle(board, pool);
      const idx = this.pickBox(board, pool);
      if (idx < 0) break;
      const box = board.boxes[idx];
      box.is_reward = 0;
      drawn.push({ base_id: box.base_id, box_index: idx + 1 });
      granted.push({ base_id: box.base_id, num: 1 });
      /** ⏳ 幸运值每次 +1（见文件头 §三） */
      board.luck += 1;
      board.records.push({ type, name: String(player.row.name ?? ''), base_id: box.base_id });
      if (board.records.length > RECORD_MAX) board.records.splice(0, board.records.length - RECORD_MAX);
    }
    if (drawn.length === 0) return fail('寻宝盘异常，请重试');
    if (cost) costByDesc(player, cost);
    /**
     * ★★★ **累计寻宝次数 += 本次抽到的格数**（2026-10-11 补，给「开服七日目标」`#79~#84`）。
     *
     * 位置：**消耗已扣、抽奖已成功之后**（上面刚过 `drawn.length === 0` 的兜底）——
     * 失败分支（藏宝图不足/档位缺失/盘异常）在上面就 `return` 了，**不会**误加 ✗。
     * 口径见 `TreasureSave.accDraw` 的注释（按格数算；**不动** `RECORD_MAX = 20`）。
     */
    save.accDraw = num(save.accDraw) + drawn.length;
    /** 真正发货：逐件 `grantByDesc`（保持 `addItem` 的合并/推送链路） */
    const real = { items: [] as { base_id: number; num: number }[], assets: [] as { label: string; num: number }[] };
    for (const g of granted) {
      const one = grantByDesc(player, { 0: { type: 'gain', label: 'item', base_id: g.base_id, bind: 1, num: g.num } });
      real.items.push(...one.items);
      real.assets.push(...one.assets);
    }
    /** `#1.reward` = 寻宝积分（`explore`）×10 */
    const reward = band.reward as Record<string, { label?: unknown; num?: unknown }> | undefined;
    const exp = reward ? reward['0'] ?? reward[Object.keys(reward)[0] ?? ''] : undefined;
    if (String(exp?.label ?? '') === 'explore' && num(exp?.num) > 0) {
      addRes(player, RES_EXPLORE, num(exp?.num));
    }
    player.markDirty('treasure');
    pushGainPopup(ctx.session, real);
    ctx.session.send(NProto.R30602, {
      res: 1,
      msg: '',
      type,
      num_type: numType,
      item_list: drawn,
      record_list: [...board.records].slice(-drawn.length),
      /** ⏳ 客户端只把它当事件参数传出去，取本次最后一格（见文件头 §三） */
      stop_base_id: drawn[drawn.length - 1]?.base_id ?? 0,
      luck: board.luck,
    });
    ctx.world.log.info(
      `寻宝 rid=${player.rid} type=${type} num_type=${numType} 抽 ${drawn.length} 格 → ${drawn.map((d) => `${d.base_id}@${d.box_index}`).join(',')}`
    );
  }

  /** `S30603 {luck_id}` → `R30603` 领幸运值里程碑 */
  private onClaimLuck(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = saveOf(player);
    const luckId = num(ctx.data.luck_id);
    const row = rows(ctx, '2').find((r) => num(r.id) === luckId);
    const fail = (msg: string): void => {
      const b = boardOf(ctx, player, save, num(row?.type, TYPE_LUCK));
      ctx.session.send(NProto.R30603, { res: 0, msg, luck_id: luckId, luck: b.luck, luck_list: [] });
    };
    if (!row) return fail('该幸运值奖励不存在');
    const type = num(row.type, TYPE_LUCK);
    const board = boardOf(ctx, player, save, type);
    if (board.luckList.includes(luckId)) return fail('该幸运值奖励已领取');
    const need = num(row.luck_value);
    if (board.luck < need) return fail(`幸运值不足（需要 ${need}，当前 ${board.luck}）`);
    const got = grantByDesc(player, row.award);
    board.luck -= need;
    board.luckList.push(luckId);
    player.markDirty('treasure');
    const b1 = boardOf(ctx, player, save, TYPE_LUCK);
    const b2 = boardOf(ctx, player, save, TYPE_ADV);
    pushGainPopup(ctx.session, got);
    ctx.session.send(NProto.R30603, {
      res: 1,
      msg: '',
      luck_id: luckId,
      luck: board.luck,
      luck_list: [...b1.luckList, ...b2.luckList].sort((a, b) => a - b).map((id) => ({ luck_id: id })),
    });
    ctx.world.log.info(`寻宝幸运值领取 rid=${player.rid} type=${type} luck_id=${luckId} 扣 ${need} 余 ${board.luck}`);
  }

  /**
   * `S30604 {type}` → `R30604` —— ⚠️ 这里的 `type` 是**格子序号**（客户端 `_selIndex+1`）。
   *
   * 棋盘用"玩家当前页签"（`save.curType`）定位；免费则 `nextFree <= now`，否则扣 30 元宝
   * （`#1.refresh_consume`）。
   */
  private onRefresh(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = saveOf(player);
    const boxIndex = num(ctx.data.type);
    const type = num(save.curType, TYPE_LUCK) === TYPE_ADV ? TYPE_ADV : TYPE_LUCK;
    const board = boardOf(ctx, player, save, type);
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R30604, { res: 0, msg, type, item_list: [], next_time: board.nextFree });
    };
    if (boxIndex < 1 || boxIndex > board.boxes.length) return fail('格子不存在');
    const band = bandOf(ctx, type, num(player.row.lev, 1));
    const now = Math.floor(ctx.world.now());
    if (board.nextFree > now) {
      const consume = band?.refresh_consume as Record<string, unknown> | undefined;
      /** ⚠️ 同 `onDraw`：`canAfford` 返回对象，必须取 `.ok` */
      if (!canAfford(player, consume).ok) return fail('元宝不足（刷新需要 30 元宝）');
      if (consume) costByDesc(player, consume);
    }
    /** ⏳ 重抽该格的道具（按权重）—— 见文件头 §三 */
    const pool = poolOf(ctx, band);
    const pick = this.weightedPick(pool);
    if (pick) board.boxes[boxIndex - 1] = { base_id: pick.base_id, is_reward: 1 };
    board.nextFree = now + FREE_REFRESH_SEC;
    player.markDirty('treasure');
    ctx.session.send(NProto.R30604, {
      res: 1,
      msg: '',
      type,
      item_list: board.boxes.map((x, i) => ({ base_id: x.base_id, num: 1, box_index: i + 1 })),
      next_time: board.nextFree,
    });
    ctx.world.log.info(`寻宝刷新 rid=${player.rid} type=${type} 格子=${boxIndex} → ${pick?.base_id ?? 0}`);
  }

  /* ------------------------- 内部 ------------------------- */

  /** 按权重抽一个格子（返回下标，-1 = 没有可抽的） */
  private pickBox(board: Board, pool: { box: number; base_id: number; weight: number }[]): number {
    const cands: { idx: number; weight: number }[] = [];
    board.boxes.forEach((b, i) => {
      if (b.is_reward !== 1) return;
      const hit = pool.find((p) => p.base_id === b.base_id);
      cands.push({ idx: i, weight: Math.max(1, num(hit?.weight, 1)) });
    });
    if (cands.length === 0) return -1;
    const total = cands.reduce((s, c) => s + c.weight, 0);
    let roll = Math.random() * total;
    for (const c of cands) {
      roll -= c.weight;
      if (roll <= 0) return c.idx;
    }
    return cands[cands.length - 1].idx;
  }

  private weightedPick<T extends { weight: number }>(pool: T[]): T | undefined {
    if (pool.length === 0) return undefined;
    const total = pool.reduce((s, p) => s + Math.max(1, num(p.weight, 1)), 0);
    let roll = Math.random() * total;
    for (const p of pool) {
      roll -= Math.max(1, num(p.weight, 1));
      if (roll <= 0) return p;
    }
    return pool[pool.length - 1];
  }

  /** 重铺棋盘（8 格全部恢复为可抽，道具按权重重抽） */
  private reshuffle(board: Board, pool: { base_id: number; weight: number }[]): void {
    board.boxes = board.boxes.map(() => {
      const pick = this.weightedPick(pool);
      return { base_id: pick?.base_id ?? 0, is_reward: 1 };
    });
  }
}
