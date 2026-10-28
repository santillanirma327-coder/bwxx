/**
 * ★★★ **半价抢购**（客户端 `BnqdCtrl`，协议 `19360` / `19361`）—— 2026-10-09 新增。
 *
 * > 用户报：「朔月观星」那屏中间叠着 5 行 **「活动已结束」**。
 * > 根因不在朔月观星本身 —— 是 **`19360` 整块没实现**：
 * > `BnqdCtrl.reqDataBeforeEnter`（`main.min:185513`）**每次登录都发 `S19360`**，
 * > 没人注册 ⇒ 网关 `defaultReply` 回**全零** ⇒ `end_time = 0`
 * > ⇒ 客户端 `sd19360Hdr`（`:1482755`）里 `e.eTime - now < 0` 恒成立
 * > ⇒ 那些行全渲染成「剩余时间：活动已结束」。
 *
 * ## 一、协议（对着客户端读出来的）
 *
 * | 协议 | C→S | S→C | 客户端读法 |
 * |---|---|---|---|
 * | `19360` | 空 | `end_time:int32, status:uint8, reward_status:uint8, gift:[{base_id:int32, quantity:int32}]` | `on19360`：`eTime/status/rewSta` + `giftList`（`name` 取自 `item_data`）+ **主城按钮 `halfGift`**（`addAcivityBtn` + `setAcivityBtnTime(eTime)`）|
 * | `19361` | 空 | `res:int8, msg:string` | 「领取」；`res==1` ⇒ `rewSta=1` + 去掉主城按钮；否则 `showErrorMsg(msg)` |
 *
 * ★ 红点规则（客户端原文）：`this.redStatus = i >= 50 && 0 == r.rewSta`
 *   ⇒ **主公等级 ≥ 50 且本期没领过**才亮红点。
 *
 * ## 二、配置（`activity_gift_snap_up_data`，礼包抢购）
 *
 * | 分表 | 行数 | 字段 | 用途 |
 * |---|---|---|---|
 * | `#1` | 5 | `activity_id, name, delay, lower, upper, gift_id_list` | **按开服天数选档**（`lower<=day<=upper`），`gift_id_list` 是本档的礼包 id |
 * | `#2` | 22 | `id, activity_id, sort, name, gift_id, gift_type, old_price, price, purchase_time, lev, award` | 每个礼包的名字/价格/限购/等级门槛/奖励描述符 |
 *
 * 实测本服：开服天数落到 `lower:1, upper:7` 那一档 ⇒ `gift_id_list` = `100001..100005`
 * ⇒ **正好 5 个礼包**（= 用户截图里那 5 行）。
 *
 * ## 三、本模块的口径（配置没写清的部分按下面处理，标 ⏳）
 *
 * - `end_time` ⏳：`activity_data` 里**没有** `activity_id=5` 的实例行（实测 0 条）⇒ 无配置窗口，
 *   按本项目同类活动（观星 `elrEndTime()`）的周节奏取 **下周一 0 点**；
 * - `gift[]` ⏳：配置给的是 `award` 描述符，而协议要的是 `{base_id, quantity}`（客户端按 `item_data` 取名字）
 *   ⇒ 取该礼包**第一条奖励**当"代表物"；
 * - `S19361` 领取 ⏳：配置里没有"免费领取"的字段（只有 `price`/`purchase_time`）
 *   ⇒ 实现成**本期一次的免费领取**（发第一个礼包的整份 `award`），与客户端「领取」按钮 + `reward_status` 语义一致；
 * - 存档：`role_module['halfGift'] = { period, claimed }`，按 **周期键自重置**（不写 cron）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';

const TABLE = 'activity_gift_snap_up_data';
const SHEET_TERM = '1';
const SHEET_GIFT = '2';
/** 客户端红点/可领门槛：`i >= 50 && 0 == rewSta`（`:186098`） */
const MIN_LEV = 50;
const DAY = 86400;

interface HalfGiftSave {
  /** 已领取的周期键（`YYYY-MM-DD` = 那周的周一） */
  period?: string;
  claimed?: number;
}

function saveOf(player: Player): HalfGiftSave {
  const s = player.get<HalfGiftSave>('halfGift', () => ({ claimed: 0 }));
  s.claimed = Number(s.claimed) || 0;
  return s;
}

/**
 * 开服天数 —— ★ **必须与客户端 `NetMgr.getTheServerDay()` 同口径**。
 *
 * 客户端原文（`main.min_e2686cb9.js:4435900`）：
 * ```js
 * getTheServerDay = function () { var t = this.time_diff - this.open_time, e = Math.floor(t / 86400) + 1; return e }
 * ```
 * `time_diff` 是**服务器与本地的时差**（不是 unix 时间戳），`open_time` 来自 `R10012.open_time`。
 * 本服 `config.json` 没配开服时间（`openTime = 0`）⇒ `time_diff ≈ 0`、`open_time = 0`
 * ⇒ 客户端算出来是 **第 1 天** ⇒ 落在 `activity_gift_snap_up_data#1` 的
 * `lower:1, upper:7` 那一档 ⇒ `gift_id_list` = `100001..100005`（**5 个**，正是用户截图那 5 行）。
 *
 * ⚠️ 所以这里**不能**在 `openTime<=0` 时返回一个大数（那会落到最后一档 16 个礼包，和客户端对不上）。
 */
function serverDay(ctx: GameContext): number {
  const openTime = Number((ctx.world.deps.config as { openTime?: unknown }).openTime ?? 0) || 0;
  if (openTime <= 0) return 1;
  return Math.floor((Math.floor(ctx.world.now()) - openTime) / DAY) + 1;
}

/** 下周一 0 点（= 本周日 24:00；`wday` 为 1~7） */
function weekEndTs(now: number): number {
  const d = new Date(now * 1000);
  const dayStart = Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000);
  const wday = d.getDay() === 0 ? 7 : d.getDay();
  return Math.trunc(dayStart + (8 - wday) * DAY);
}

function weekKey(now: number): string {
  const d = new Date(now * 1000);
  const wday = d.getDay() === 0 ? 7 : d.getDay();
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (wday - 1));
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${monday.getFullYear()}-${p(monday.getMonth() + 1)}-${p(monday.getDate())}`;
}

/** 本档的礼包 id 列表（按开服天数选 `#1` 那一行） */
function giftIdsOf(ctx: GameContext): number[] {
  const day = serverDay(ctx);
  const rows = Object.values(
    ctx.world.deps.data.sheet<Record<string, unknown>>(TABLE, SHEET_TERM)
  ) as Record<string, unknown>[];
  const hit =
    rows.find((r) => day >= Number(r.lower ?? 1) && day <= Number(r.upper ?? 9999)) ??
    rows[rows.length - 1];
  return String(hit?.gift_id_list ?? '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/** `#2` 里按 id 取礼包行 */
function giftRow(ctx: GameContext, id: number): Record<string, unknown> | undefined {
  return (
    Object.values(ctx.world.deps.data.sheet<Record<string, unknown>>(TABLE, SHEET_GIFT)) as Record<
      string,
      unknown
    >[]
  ).find((r) => Number(r.id) === id);
}

/** 礼包 → 协议要的 `{base_id, quantity}`（取第一条奖励当代表物，见文件头 ⏳） */
function giftProto(row: Record<string, unknown> | undefined): { base_id: number; quantity: number } | undefined {
  const aw = row?.award as Record<string, { base_id?: unknown; num?: unknown }> | undefined;
  if (!aw) return undefined;
  const first = aw['0'] ?? aw[Object.keys(aw)[0] ?? ''];
  const baseId = Number(first?.base_id ?? 0);
  if (!(baseId > 0)) return undefined;
  return { base_id: baseId, quantity: Math.max(1, Number(first?.num ?? 1)) };
}

export class HalfGiftModule implements GameModule {
  readonly name = 'halfGift';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S19360, (ctx) => this.onBase(ctx));
    reg.on(NProto.S19361, (ctx) => this.onClaim(ctx));
  }

  private onBase(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = saveOf(player);
    const now = Math.floor(ctx.world.now());
    const gift = giftIdsOf(ctx)
      .map((id) => giftProto(giftRow(ctx, id)))
      .filter((g): g is { base_id: number; quantity: number } => !!g);
    ctx.session.send(NProto.R19360, {
      /** ★ 原来这里是兜底 0 ⇒ 界面所有「剩余时间」都变成「活动已结束」 */
      end_time: weekEndTs(now),
      status: 1,
      reward_status: save.period === weekKey(now) && save.claimed ? 1 : 0,
      gift,
    });
  }

  private onClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const now = Math.floor(ctx.world.now());
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R19361, { res: 0, msg });
    };
    if (player.lev < MIN_LEV) return fail(`主公等级 ${MIN_LEV} 级才能领取`);
    const save = saveOf(player);
    const key = weekKey(now);
    if (save.period === key && save.claimed) return fail('本期已领取');
    const firstId = giftIdsOf(ctx)[0];
    const row = firstId ? giftRow(ctx, firstId) : undefined;
    const award = row?.award;
    if (!award) return fail('礼包配置缺失');
    const got = grantByDesc(player, award);
    save.period = key;
    save.claimed = 1;
    player.markDirty('halfGift');
    if (got.items.length > 0 || got.assets.length > 0) pushGainPopup(ctx.session, got);
    ctx.session.send(NProto.R19361, { res: 1, msg: '' });
    ctx.world.log.info(
      `半价抢购领取 rid=${player.rid} 礼包=${String(row?.name ?? firstId)} 周期=${key} → 道具${got.items.length}种/资源${got.assets.length}种`
    );
  }
}
