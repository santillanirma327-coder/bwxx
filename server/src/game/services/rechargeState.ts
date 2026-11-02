/** rechargeState: extracted domain helpers; protocol registration stays in modules/recharge.ts. */
import { VIP_MAX, vipLevelReadOnly } from './vipAttributes.ts';
import type { Player } from '../player.ts';
import type { GameContext } from '../types.ts';
import { addRes, costRes, getRes, ResType } from './wallet.ts';
import { RES_ATTR } from './attrs.ts';
import { markSystemDirty } from './systemSync.ts';
import { assertEconomicState } from './welfareValidation.ts';


/** VIP 等级上限（`vip_data#1` 共 14 档，0~13） */
/** 累计充值金额（元）→ VIP 等级的阈值表（`charge_data` 没有，按官方"充 1 元 = 1 点 VIP 经验"的常见做法） */
const VIP_EXP_PER_YUAN = 1;

/**
 * ★ 特权 id（`privilege_data#1`）—— 其它模块用它判断特权是否生效。
 *
 * | id | 名称 | 期限 | 效果 |
 * |---|---|---|---|
 * | 71 | 招贤令礼包 | 7 天 | 召唤礼包 |
 * | **72** | **快速战斗礼包** | 30 天 | **每天 3 次免费快速战斗** |
 * | 73 | 九州秘境礼包 | 30 天 | 每天 +2 次免费 |
 * | **74** | **搜寻神器礼包** | 15 天 | **每天 +3 次免费搜寻** |
 * | 75 | 玉石开采礼包 | 30 天 | 额外激活 2 个 |
 * | 101/102 | 游历高级/豪华礼包 | — | 元宝 980 / 1980 |
 */
export const PRIVILEGE = {
  recruit: 71,
  fastBattle: 72,
  jiuzhou: 73,
  artifact: 74,
  jade: 75,
  travelHigh: 101,
  travelLuxury: 102,
} as const;

/**
 * 特权是否生效（`recharge.privilege[giftId]` 是**到期时间戳**，秒）。
 * 其它模块（神器搜寻 / 快速战斗 / 九州）用它加减免费次数。
 */
export function hasPrivilege(player: Player, giftId: number): boolean {
  const save = player.get<RechargeSave>('recharge', () => emptySave());
  const exp = Number(save.privilege?.[String(giftId)] ?? 0);
  return exp > Math.floor(Date.now() / 1000);
}

/**
 * 直接发放特权（GM / 后台补偿用）。
 * 已有未到期特权时**累加**天数，不会覆盖。
 */
export function grantPrivilege(player: Player, giftId: number, days: number): number {
  const save = player.get<RechargeSave>('recharge', () => emptySave());
  const now = Math.floor(Date.now() / 1000);
  const base = Math.max(now, Number(save.privilege?.[String(giftId)] ?? 0));
  const exp = base + Math.max(1, days) * 86400;
  save.privilege[String(giftId)] = exp;
  player.markDirty('recharge');
  markSystemDirty(player, 'recharge');
  return exp;
}

function emptySave(): RechargeSave {
  return {
    total_yuan: 0,
    reward_his: [],
    is_reward_dfc: 0,
    six_time: 0,
    hundred_time: 0,
    gift_bought: [],
    privilege: {},
    task_taken: [],
    vip_gift_bought: [],
  };
}

export interface RechargeSave {
  /** 累计充值金额（元） */
  total_yuan: number;
  /** Shanghai date owning every_day_charge and the daily eighteen-yuan claim. */
  daily_date?: string;
  /** 已领取的充值奖励 id（`charge_first_acc_data`） */
  reward_his: number[];
  /** 是否领取过首充奖励 */
  is_reward_dfc: number;
  /** Cumulative six-yuan tier unlock timestamp, as consumed by RechargeModel. */
  six_time: number;
  /** Cumulative hundred-yuan tier unlock timestamp. */
  hundred_time: number;
  /** 限时礼包：已购买 */
  gift_bought: number[];
  /** 特权商城：gift_id -> 到期时间戳（秒） */
  privilege: Record<string, number>;
  /** Legacy mirror of row.vip_lev, maintained for saved progress; never an independent attribute authority. */
  vip_ach_lev?: number;
  /**
   * 特权商城**购买次数**（`privilege_data#1.limit` 限购用）。
   * `gift_id -> 已买次数`。★ 老存档没有这个字段，读的时候要 `??= {}` 兜底。
   */
  privilege_bought?: Record<string, number>;
  /**
   * ★★ **VIP 任务累计计数**（`vip_data#3`，52 个任务 / 阈值逐级递增）。
   *
   * 任务阈值全是**历史累计**语义（"通关征战关卡20关"的人必然满足"通关3关"），
   * 所以必须**累积**，不能只看当前值 —— 否则老玩家会显示 0 进度。
   *
   * 能直接从玩家状态算的（等级/战力/武将等级/星级/通关数）**不在这里**，
   * 由 `vipTaskValue()` 现算；这里只放**没法反推**的累计次数。
   */
  vip_cum?: {
    /** `trigger_type=120` 名将招募次数 */
    recruitFamous: number;
    /** `trigger_type=131` 橙色及以上游历次数 */
    travelOrange: number;
    /** `trigger_type=50` 擂台挑战次数 */
    arenaFight: number;
    /** `trigger_type=116` 军团副本挑战次数 */
    guildDungeon: number;
    /** `trigger_type=123` 合成 5 星武将次数 */
    heroStar5: number;
  };
  /** VIP 任务已领奖 task_id */
  task_taken: number[];
  /** 购买过的 VIP 礼包 gift_id */
  vip_gift_bought: number[];
}

export function getRechargeSave(player: Player): RechargeSave {
  const s = player.get<RechargeSave>('recharge', () => ({
    total_yuan: 0,
    reward_his: [],
    is_reward_dfc: 0,
    six_time: 0,
    hundred_time: 0,
    gift_bought: [],
    privilege: {},
    privilege_bought: {},
    task_taken: [],
    vip_gift_bought: [],
  }));
  /**
   * ★ 老存档兜底：`player.get()` 的工厂**只在首次建存档时跑**，
   *   已存在的存档不会有新加的 `privilege_bought`（踩过这个坑）。
   */
  s.privilege_bought ??= {};
  /** ★ VIP 任务等级（老存档没有）—— 从 0（屯长）开始 */
  s.vip_ach_lev ??= 0;
  s.vip_cum ??= {
    recruitFamous: 0,
    travelOrange: 0,
    arenaFight: 0,
    guildDungeon: 0,
    heroStar5: 0,
  };
  return s;
}

function chargeDate(now: number): string {
  return new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

export function rollRechargeDay(ctx: GameContext): RechargeSave {
  assertEconomicState(ctx, ['wallet', 'recharge']);
  const player = ctx.session.player!, save = getRechargeSave(player), today = chargeDate(ctx.world.now());
  if (!save.daily_date || save.daily_date < today) {
    const amount = getRes(player, RES_ATTR.every_day_charge);
    if (amount > 0) costRes(player, RES_ATTR.every_day_charge, amount);
    save.daily_date = today; save.is_reward_dfc = 0;
    const dailyIds = new Set(ctx.world.deps.data.records<Record<string, unknown>>('charge_first_acc_data', '2')
      .filter(row => Number(row.type) === 3).map(row => Number(row.id)));
    save.reward_his = save.reward_his.filter(id => !dailyIds.has(id));
    player.markDirty('recharge');
  }
  // Old versions stored counters here, but the native client parses UNIX seconds.
  for (const [threshold, key] of [[6, 'six_time'], [100, 'hundred_time']] as const) {
    if (save.total_yuan >= threshold && (!Number.isSafeInteger(save[key]) || save[key] < 946684800)) {
      save[key] = ctx.world.now(); player.markDirty('recharge');
    }
  }
  return save;
}

/**
 * ★★ **VIP 任务累计计数 +1** —— 供各玩法模块调用。
 *
 * 用法示例（名将招募成功时）：
 * ```ts
 * import { bumpVipTask } from './recharge.ts';
 * bumpVipTask(player, 'recruitFamous');
 * ```
 *
 * 为什么集中在这里：计数器要落进 `recharge` 存档（VIP 任务归它管），
 * 但触发点在 recruit / travel / arena / guild / hero 五个模块 ——
 * 给一个函数比让它们各自摸存档结构安全。
 */
export function bumpVipTask(
  player: Player,
  key: keyof NonNullable<RechargeSave['vip_cum']>,
  delta = 1
): void {
  const save = getRechargeSave(player);
  save.vip_cum ??= {
    recruitFamous: 0,
    travelOrange: 0,
    arenaFight: 0,
    guildDungeon: 0,
    heroStar5: 0,
  };
  save.vip_cum[key] = (save.vip_cum[key] ?? 0) + delta;
  player.markDirty('recharge');
  markSystemDirty(player, 'recharge');
}

/** 按累计充值算 VIP 等级（`vip_data#1` 的 `lev` 就是门槛序号） */
export function vipLevelOf(save: RechargeSave): number {
  const exp = save.total_yuan * VIP_EXP_PER_YUAN;
  // 阈值：等级 N 需要 10 * N * (N+1) / 2 元的累计充值（1级10元、2级30元、3级60元…）
  let lv = 0;
  for (let n = 1; n <= VIP_MAX; n++) {
    const need = (10 * n * (n + 1)) / 2;
    if (exp >= need) lv = n;
    else break;
  }
  return lv;
}

/* ------------------------------------------------------------------ */
/* ★★★ VIP 等级：唯一权威取值 + 唯一落库口                              */
/* ------------------------------------------------------------------ */

/**
 * ★★★ **唯一的 VIP 等级取值口** —— 全项目所有下发点都必须走它。
 *
 * 返回值 = `player.row.vip_lev`（客户端大圈 / VIP 面板 / `vip_data#2` 特权 都读它）。
 *
 * ⚠️ 之所以要包一层：以前 `R12401` 取 `save.vip_ach_lev`、`R12011` 取 `row.vip_lev`、
 *    `gm.ts` 又单独写 `row.vip_lev`，三个来源各写各的 → 数字乱跳（用户实测）。
 *    现在**只允许从这里取**，以后要改口径只改这一个函数。
 *
 * 上限 `VIP_MAX`(13)：`vip_data#1` 只有 0~13 共 14 档，超出的值在表里查不到行，
 * 客户端 `office/14.png` 也不存在 → 必须夹住（历史脏数据里出现过 15）。
 */
export function vipLevel(player: Player): number {
  return vipLevelReadOnly(player);
}

/**
 * ★★★ **唯一的 VIP 等级落库口** —— 只涨不降，写 `player.row.vip_lev`。
 *
 * 为什么只涨不降：`vipLevelOf` 是累计充值算出来的（`total_yuan` 只增），
 * 任务腿也是"集齐 4 个才 +1" —— 两条腿都单调不减 ✓。
 * 不降级还能防住"灵时数据把 13 写回 0"这类事故（用户号曾经是 13）。
 *
 * @returns 是否真的变了（变了才需要 `pushRoleData`）
 */
export function setVipLevel(player: Player, lev: number): boolean {
  const next = Math.max(0, Math.min(VIP_MAX, Math.trunc(Number(lev) || 0)));
  if (next <= Number(player.row.vip_lev ?? 0)) return false;
  player.updateRole({ vip_lev: next });
  player.afterCommit(() => markSystemDirty(player, 'vipAttributes'));
  return true;
}

/**
 * ★★ **强制设置 VIP 等级（可以降级）—— 只给 GM 调试指令用**。
 *
 * 为什么需要它：正常玩法那两条腿（充值 / 领完本档 4 个任务）**只涨不降**，
 * 这是正确的口径；但**验收**时必须能任意跳到某一档去看面板：
 * 用户要点开 VIP 面板看 `vip_data#1[lev]` 的任务、`rgmanTest` 的
 * 「设VIP官职 1」也要从 `一键角色` 的 VIP13 降下来才能验证任务 41。
 *
 * ⚠️ **除 `gm.ts` 外任何地方都不许调用** —— 所有下发点仍旧统一读 `vipLevel(player)`，
 *    所以降级后面板 / 大圈 / 特权 / 副本上限会一起变，不会分叉。
 */
export function forceVipLevel(player: Player, lev: number): number {
  const next = Math.max(0, Math.min(VIP_MAX, Math.trunc(Number(lev) || 0)));
  player.updateRole({ vip_lev: next });
  player.afterCommit(() => markSystemDirty(player, 'vipAttributes'));
  return next;
}

/**
 * ★ 我们需要的**最小只读配置接口**（`GameData` 的 $vip_data 子集）。
 *
 * ⚠️ 之前这里写成结构化的 `record(t, s, k)` 签名，被 TypeScript 从实参**推断**后坏掉了：
 *    `data.record(...)` 的方法提取丢失 `this` → 运行时 `Cannot read properties of undefined (reading 'sheet')`
 *    → `R12401` **整条包都没发出去**（客户端拿不到就保持旧值 ⇒ 又变成"两个数不一致"）。
 *    所以显式声明接口，别让编译器猜。
 */
export interface VipData {
  record<T = Record<string, unknown>>(name: string, sheetKey: string | number | undefined, id: number | string): T | undefined;
  records<T = Record<string, unknown>>(name: string, sheetKey?: string | number): T[];
}

/**
 * ★ **当前分档表 `vip_data#1` 的原始行**（按 VIP 等级取）。
 * `vip_data#1[lev]` 同时管着「官职徽章（`office/lev.png`）+ 4 个任务 + 属性加成」。
 */
export function vipRowOf(data: VipData, lev: number): Record<string, unknown> {
  return data.record<Record<string, unknown>>('vip_data', '1', lev) ?? {};
}

/** `vip_data#1[lev].task_list` → 任务 id 数组 */
export function vipTaskIdsOf(data: VipData, lev: number): number[] {
  return String(vipRowOf(data, lev).task_list ?? '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((x) => x > 0);
}

/** `vip_data#1` 的最大 `lev`（经验上是 13）。满级档 `task_list` 为空。 */
export function vipMaxLev(data: VipData): number {
  return data
    .records('vip_data', '1')
    .reduce((a, r) => Math.max(a, Number(r.lev ?? 0)), 0);
}

/*
 * ★★★ 这里曾经有一个 `vipTaskLevel(data, save, lev)`：返回"**还有未领任务的最低档**"，
 * 用它当 `R12401.vip_lv`。**已删除，不要再加回来**（2026-10-04 口径统一）。
 *
 * 为什么错：面板档位**必须**等于权威等级 `player.row.vip_lev`。
 * 客户端 `updateScmd12401`（`reference/main.beautified.js:35681`）是**拿这个 `vip_lv`
 * 去查它自己的 `vip_data#1[vip_lv]`** 取 `task_list` / `task_num` 的：
 * ```js
 * var i = this.getLevelConfigByLev(t.vip_lv);
 * r.vip_lv = t.vip_lv, r.next_level = s ? t.vip_lv + 1 : t.vip_lv, r.task_num = i.task_num;
 * var o = i.task_list.split(",");        // ← 任务 id 来自【客户端配置】的这一档
 * var c = this.getTaskDataByTaskId(h);   // ← 服务端的 R12401.task_list 只提供 progress/status
 * ```
 * ⇒ 服务端如果发 `vip_lv=0`（最老未完成档），界面就永远显示「VIP1 / 0/4」，
 *   而大圈（`R12011.vip_lev`）显示的是真实的 13 —— 用户报的
 *   「上面是大将军，下面是郎中令前一档」正是这个分叉。
 * ⇒ 现在两条腿都在推同一个 `row.vip_lev`（充值 + 领完本档 4 个任务），
 *   所以面板档位就是 `vipLevel(player)`，不需要任何"回退找档"逻辑。
 */

/** `vipTaskIdsOf` 的对外只读版（测试/其它模块要按等级查任务用） */
export function vipTaskIds(data: VipData, lev: number): number[] {
  return vipTaskIdsOf(data, lev);
}

/**
 * 执行一笔充值（**GM 指令与 `S12302` 共用**）。
 *
 * 按金额在 `charge_data#product` 里找最接近的商品（取 `gold + gift` 作为到账元宝）；
 * 找不到就按「1 元 = 10 元宝」的通用汇率发放。返回发放结果，供调用方回执。
 */
export function doRecharge(
  player: Player,
  yuan: number,
  data?: { records: (t: string, s: string) => Record<string, unknown>[] }
): { gold: number; totalYuan: number; vipLev: number } {
  const save = getRechargeSave(player);
  /** 找金额匹配的商品（可能有多档，取第一个）；否则用通用汇率 */
  let gold = yuan * 10;
  let extra = 0;
  if (data) {
    const rows = data.records('charge_data', 'product');
    const hit = rows.find((r) => Number(r.price ?? 0) === yuan);
    if (hit) {
      gold = Number(hit.gift ?? 0);
      extra = Number(hit.gold ?? 0);
    }
  }
  const totalGold = gold + extra;
  if (totalGold > 0) addRes(player, ResType.gold, totalGold);
  save.total_yuan += yuan;
  if (yuan === 6) save.six_time += 1;
  if (yuan === 100) save.hundred_time += 1;
  /**
   * ★ 充值腿：按累计充值算等级。`setVipLevel` 只涨不降 ⇒
   *   这里**不会**把任务腿升上来的等级压回去（用户报的"数字来回跳"就是被这个压回去的）。
   */
  const lv = vipLevelOf(save);
  setVipLevel(player, lv);
  syncAchLev(player, save);
  player.markDirty('recharge');
  markSystemDirty(player, 'recharge');
  return { gold: totalGold, totalYuan: save.total_yuan, vipLev: vipLevel(player) };
}

/**
 * ★ 把内部进度字段 `vip_ach_lev` 同步成权威等级（**只写存档，不下发**）。
 *
 * `vip_ach_lev` 现在只作内部进度镜像（老存档迁移 + 调试可读性），
 * **任何下发点都不许再读它** —— 一律走 `vipLevel(player)`。
 */
export function syncAchLev(player: Player, save: RechargeSave): void {
  const lv = vipLevel(player);
  if (Number(save.vip_ach_lev ?? 0) !== lv) {
    save.vip_ach_lev = lv;
    player.markDirty('recharge');
  }
}
