import {VIP_MAX, vipLevelReadOnly} from '../services/vipAttributes.ts';
import {syncVipAttributes} from '../services/vipAttributeSync.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
/**
 * 充值 + VIP + 特权商城 —— 协议 123xx / 124xx / 310xx。
 *
 * ★ 这套系统原来**完全没做**，导致：
 *   - 挂机「快速作战」的「前往激活」按钮点了没反应
 *     （客户端 `if (0==s && 0==r) return 0==is_active ? showRechargeView(privilegeShop) : ...`
 *       —— 它要打开的正是充值面板）
 *   - VIP 面板一片空白
 *
 * 协议：
 *   - `S12301 {}` → `R12301 { reward_his[{reward_id}], is_reward_dfc, six_time, hundred_time }`  充值概况
 *   - `S12302 { type, reward_id }` → `R12302 { res, msg, reward_id }`   **执行充值**（reward_id 就是 charge_data 的商品 id）
 *   - `S12310 {}` → `R12310 { is_show, status, record_id, list[{item_id,num}], is_alert, end_time }`  限时礼包
 *   - `S12311 {}` → `R12311 { res, msg }`  购买限时礼包
 *   - `S12401 {}` → `R12401 { vip_lv, task_list[{task_id,progress,status}], buy_list[{gift_id}] }`  VIP 面板
 *   - `S12403 { task_id }` → `R12403 { res, msg, task_id }`  VIP 任务领奖
 *   - `S31001 {}` → `R31001 { privilege_list[{gift_id, expire_date}] }`   特权商城
 *   - `S31002 { gift_id }` → `R31002 { res, msg, gift_id, expire_date }`  购买特权
 *
 * 配置：
 *   - `charge_data#product`（292 行）：`id / price / gift / gold / name / type / ios_id`
 *     （充值 N 元 → 得 `gift` 元宝 + 额外 `gold`，VIP 等级按 `price` 累计）
 *   - `vip_data#1`（14 行）：`lev / attr / task_num / task_list`  ← VIP 等级属性（全体生命 11 / 攻击 13）
 *   - `vip_data#2`（239 行）：等级特权文案 + 数值（`type / lev / value`）
 *   - `vip_data#3`（52 行）：VIP 任务（`task_id / type / name / value / award`）
 *   - `vip_data#4`（14 行）：VIP 礼包（`gift_id / vip_lev / loss / award`）
 *   - `privilege_data#1`（7 行）：特权商品（`id / name / lev / day / loss / award`）
 *
 * ===================================================================
 * ★★★ VIP 等级口径（2026-10-04 统一，用户实测反馈驱动）
 * ===================================================================
 *
 * ## 用户原话
 *
 * > 「然后把 VIP 等级和我实际状况不匹配修复一下，我每次一买东西或者是点击一些按钮就会变化」
 * > 「我上面是大将军下面是郎中令前一档，希望你能好好修好」
 *
 * ## 根因：曾经有**两套 VIP**，各自通过不同协议下发，客户端**都当"VIP 等级"显示**
 *
 * | 值 | 存档字段 | 旧口径 | 旧下发点 |
 * |---|---|---|---|
 * | 充值 VIP | `player.row.vip_lev` | 按累计充值额 `total_yuan` 查表（只增不减） | `R12011.vip_lev`（**角色大圈**）、`R10004`、聊天、榜单 |
 * | VIP 官职等级 | `save.vip_ach_lev` | 领完 4 个 VIP 任务升 1 级（0~13） | **`R12401.vip_lv`**（VIP 面板）、R12301 |
 *
 * 买完东西走 `R12011` 推充值 VIP；一开面板走 `R12401` 又是官职等级 ⇒ **两个数字来回跳** ✗
 *
 * ## 客户端依据（原文片段，逐条可复核）
 *
 * ① **面板大字显示的是"下一档"预览**，任务条用的是**当前档**（`main.beautified.js:35681`）：
 * ```js
 * e.prototype.updateScmd12401 = function(t) {
 *     ...
 *     var i = this.getLevelConfigByLev(t.vip_lv),
 *         s = this.getLevelConfigByLev(t.vip_lv + 1),
 *         r = {};
 *     r.vip_lv = t.vip_lv, r.next_level = s ? t.vip_lv + 1 : t.vip_lv, r.task_num = "" == i.task_num ? 0 : i.task_num;
 *     var n = [], o = i.task_list.split(",");          // ← 任务取 **t.vip_lv** 那一行
 * ```
 * ② **`R12401.vip_lv == next_level` 才是"满级/已激活"**（`main.beautified.js:74798`）：
 * ```js
 * this.vipInfo.vip_lv == this.vipInfo.next_level ? (i = this.vipInfo.vip_lv, this.rightBtn.$setVisible(!1))
 *     : (this.rightBtn.$setVisible(!0), i = this.vipInfo.vip_lv + 1),
 * this.vipLevBm.text = i.toString(), ...          // ← 面板上的"VIP N"大字
 * ```
 * ③ **`vip_data#1[lev]` 的「官职徽章 + 4 个任务 + attr」是同一级的东西**（`main.beautified.js:89196`）：
 * ```js
 * e.prototype.getTaskConfig  = function() { ... var t = this.m_vipConfig[3]; return t }   // vip_data#3
 * e.prototype.getTqConfig    = function() { ... var t = this.m_vipConfig[2]; return t }   // vip_data#2
 * e.prototype.getLevelConfig = function() { ... var t = this.m_vipConfig[1]; return t }   // vip_data#1
 * ```
 * ④ ★★ **`vip_data#2` 在官服里是按 `R12011.vip_lev` 索引的**（`main.beautified.js:138691`）：
 * ```js
 * var n = VipCtrl.gInst().getTqCfg(i.vip_lev, "goldpointing_pro");    // i = RoleCtrl.getRoleInfo()
 * n && n.value > 0 && (r += "(VIP" + i.vip_lev + "加成" + n.value / 100 + "%)")
 * ```
 * ⇒ 官服口径里 `vip_data#1/#2` 的"等级"**就是 `R12011.vip_lev` 这一个值**，
 *    根本不存在第二套"官职等级"。⑤ 角色大圈也是它（`main.beautified.js:60216`）：
 * ```js
 * for (var f in u.looks) u.looks[f].key == SettingConst.lookType.vip && (g += u.looks[f].val);
 * this.nameLabel.style = "newfontStyle" + g.toString();
 * var y = "office/" + (g - 119) + ".png";            // ← 服务端 role.ts 给的就是 row.vip_lev
 * ```
 * ⑥ 客户端还留了**显式升级协议** `S12405 {vip_lev}`（`main.beautified.js:35734` + 点"激活" `74782`）：
 * ```js
 * e.prototype.send12405 = function(t) { var e = {}; e.vip_lev = t; NetMgr.gInst().sendMsg(NProtoNum.S12405, e) }
 * ...
 * } else t.currentTarget == this.activationBtn && (this.firstRequest = !0, this.m_curCtrl.send12405(this.vipInfo.vip_lv + 1))
 * ```
 * ⚠️ 服务端**从来没注册 S12405** ⇒ 玩家点「激活 VIPn」毫无反应。
 *
 * ## 实测复现（读用户真实存档 rid=100000000027「牧冬」，只读副本）
 *
 * ```
 * role.vip_lev         = 13      ← 大圈「大将军」/ R12011
 * recharge.total_yuan  = 30008   → vipLevelOf(30008) = 13  ✓
 * recharge.vip_ach_lev = 3       ← 旧 R12401.vip_lv
 * vip_data#1[3].task_list = 4,17,30,43   ← 与用户截图里那 4 个任务**完全一致**
 * task_taken = [16,42,29,3,17,30,43]     ← 已领 7 个 = 第1档3个 + 第2档4个
 * ```
 * 面板大字 `VIP4 = vip_ach_lev + 1`、进度 `0/4` —— 两个值差 **10**，
 * 这就是用户看到的「上面大将军、下面郎中令」。✗
 *
 * ## 统一后的规则（**只有一个 VIP 等级**）
 *
 * ★ **权威值 = `player.row.vip_lev`**（客户端 3 处都读它，见上）。
 * `vip_data#1[lev]`（官职徽章 + 4 任务 + 属性）、`vip_data#2[lev]`（特权/加成）、
 * `vip_data#4`（VIP 礼包）**全部按这同一个等级索引**。
 *
 * 升级有**两条腿，都只涨不降**：
 * 1. **充值**：`vipLevelOf(total_yuan)` —— 等级 N 需 `10*N*(N+1)/2` 元（1级10、2级30、3级60…）
 * 2. **做任务**：本档（当前等级那一行）的 4 个任务**全部领取** → **升 1 级**
 *    （对应客户端「当前进度 x/4 → 激活 VIPn」那条体验）
 *
 * `save.vip_ach_lev` 降级为**内部进度镜像**，不再单独下发；
 * 所有下发点统一走 `vipLevel(player)` 取值，不允许再各处 `save.vip_ach_lev` / `row.vip_lev` 乱取。
 */
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { costByDesc, grantByDesc, pushGainPopup, parseDescriptors } from '../services/rewards.ts';
import { addRes, costRes, getRes, ResType } from '../services/wallet.ts';
/**
 * ★ 累计充值要写到 `money` / `every_day_charge` 这两个**资源属性**上
 *   （客户端 `roleInfo.money` 读的就是它，见 `role.ts` 的 `pushRoleData`）。
 */
import { RES_ATTR } from '../services/attrs.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
/** ★ 充值发货：商品内容在 `welfare_data#3`，由福利模块按 `charge_data.type` 匹配 */
import { deliverChargeProduct, noteChargeDay, validateFundPurchase, validateChargeGiftPurchase, applyMonthCardCharge, WelfarePurchaseError } from './welfare.ts';
import { recordActivityCharge } from './activity/common.ts';
import { purchaseMineOrder } from './jadeMine.ts';
import { purchaseMingzhaoOrder, MingzhaoOrderError } from '../services/mingzhaoOrder.ts';
/**
 * ★★ VIP 任务进度要现算「总战力」「武将最高等级」—— 与成就系统同一套算法
 *    （`achieve.ts` 也是这么取的，别另写一份免得两边不一致）。
 */
import { getHeroes } from './hero.ts';
import { computeFightCapacity } from './role.ts';
/**
 * ★★ VIP 升级后要把 `R12011`（角色全量数据）推下去 —— 大圈徽章 / 面板 / 副本上限都读它。
 *   `role.ts` 只被**读**（`computeFightCapacity` / `pushRoleData`），没有循环依赖问题。
 */
import { pushRoleData } from './role.ts';
/**
 * ★ VIP 任务 `trigger_type=130`「过关斩将通关 N 层」要读**真实的通关层数**。
 *
 * 原来读的是 `adv.bestLayer` —— **那个字段根本不存在**，于是永远显示 `1/10`，
 * **VIP2 的任务永远完不成 → 官职/属性加成/副本次数全卡住**（用户实测：
 * 「我上面大将军了，这里还是绿的，实际上的增益也没有」）。
 *
 * 走 `services/progress.ts` 的只读实现（不 import `dungeon.ts`，避免循环依赖炸 `PRIVILEGE`）。
 */
import { clearedEndlessFloors } from '../services/progress.ts';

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

function rollRechargeDay(ctx: GameContext): RechargeSave {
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
function vipRowOf(data: VipData, lev: number): Record<string, unknown> {
  return data.record<Record<string, unknown>>('vip_data', '1', lev) ?? {};
}

/** `vip_data#1[lev].task_list` → 任务 id 数组 */
function vipTaskIdsOf(data: VipData, lev: number): number[] {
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

export class RechargeModule implements GameModule {
  readonly name = 'recharge';

  register(reg: ModuleRegistrar): void {
    const base = reg;
    reg = { on: (cmd, handler) => base.on(cmd, ctx => {
      const player = ctx.session.player;
      if (cmd === NProto.S12302 && ctx.world.deps.config.simulatedChargeMode === 'disabled' && !this.firstAwardRequest(ctx)) {
        ctx.session.send(NProto.R12302, {res: 0, msg: '本服已关闭客户端模拟充值', reward_id: Number(ctx.data.reward_id ?? 0)});
        return;
      }
      if (![NProto.S12301, NProto.S12302].includes(cmd) || !player) return handler(ctx);
      const session = Object.create(ctx.session);
      session.send = (response: number, payload: Record<string, unknown>) => player.afterCommit(() => ctx.session.send(response, payload));
      try { player.commitMutation(() => {
        handler({ ...ctx, session });
        player.afterCommit(() => pushRoleData(ctx.session));
      }); } catch (error) {
        ctx.world.log.error(`充值发货保存失败: ${String(error)}`);
        if (cmd === NProto.S12301) {
          const saved = getRechargeSave(player);
          ctx.session.send(NProto.R12301, { reward_his: saved.reward_his.map(reward_id => ({ reward_id })),
            is_reward_dfc: saved.is_reward_dfc, six_time: saved.six_time, hundred_time: saved.hundred_time });
        } else ctx.session.send(NProto.R12302, { res: 0, msg: error instanceof WelfarePurchaseError || error instanceof MingzhaoOrderError ? error.message : '发货保存失败，请重试', reward_id: Number(ctx.data.reward_id ?? 0) });
      }
    }) };
    registerSystemPush('vipAttributes', session => syncVipAttributes(session, {force: true}));
    registerSystemPush('recharge', (session) => this.pushInfo(qctx(session)));
    reg.on(NProto.S12301, (ctx) => this.pushInfo(ctx));
    reg.on(NProto.S12302, (ctx) => this.onCharge(ctx));
    /**
     * ★★ `S12406` → `R12406 {reward_list:[{id}]}` —— **充值面板每档的"赠送元宝"**。
     *
     * 客户端 `RechargeCtrl.reqRechargeGiftStatus()` 进充值面板时**必发**这条：
     *
     * ```js
     * reqRechargeGiftStatus = function(){ sendMsg(NProtoNum.S12406) },
     * recvRechargeGiftStatus = function(t){
     *   for (this.m_rechargeGifts = {}; e.reward_list.length > 0;) {
     *     var s = e.reward_list.pop();
     *     this.m_rechargeGifts[s.id] = i.getProductGiftMoney(s.id);   // = charge_data[id].gift
     *   }
     *   this.updateRechargeGift();      // → sendEvent(RECHARGE_EVT1, m_rechargeGifts)
     * }
     * ```
     *
     * 监听者是充值面板本体（`RechargeMoneyUiSkin`）：
     *
     * ```js
     * aDEvtLit(RechargeConst.RECHARGE_EVT1, this.updateStatus, this);
     * for (var e = 1; 7 >= e; e++) { …getChildByName("rechargeBtn"+e)… }   // 恰好 7 档
     * // updateStatus 里：
     * void 0 != h && (p = false, l.text = h.toString());   // giveValue<档>.text
     * ```
     *
     * **服务端原来完全没注册这条** → `m_rechargeGifts` 永远是空的 →
     * `giveValue1..7` 不显示数字 → 充值面板上看不到每档赠送多少元宝。
     */
    reg.on(NProto.S12406, (ctx) => this.onGiftStatus(ctx));
    reg.on(NProto.S12310, (ctx) => this.onTimeLimitGift(ctx));
    reg.on(NProto.S12311, (ctx) => this.onBuyTimeLimitGift(ctx));
    reg.on(NProto.S12401, (ctx) => this.onVipInfo(ctx));
    reg.on(NProto.S12403, (ctx) => this.onVipTaskTake(ctx));
    /**
     * ★★ `S12405 {vip_lev}` —— 客户端 VIP 面板的「**激活 VIPn**」按钮。
     *
     * 原来**没注册**：玩家看到 4/4 全领完、按钮亮着，点下去**毫无反应**
     * （服务端没有这条 handler，网关直接吞掉）。见 `onVipActivate` 的注释。
     */
    reg.on(NProto.S12405, (ctx) => this.onVipActivate(ctx));
    reg.on(NProto.S31001, (ctx) => this.onPrivilegeList(ctx));
    reg.on(NProto.S31002, (ctx) => this.onBuyPrivilege(ctx));
  }

  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try { player.commitMutation(() => rollRechargeDay(ctx)); this.pushInfo(ctx); syncVipAttributes(ctx.session); }
    catch (error) { ctx.world.log.error(`充值每日状态保存失败: ${String(error)}`); }
  }

  /* ------------------------- 充值概况 ------------------------- */

  /**
   * `S12406` → `R12406 {reward_list:[{id}]}`
   *
   * **只返回"有赠送"的档位**（`charge_data.gift > 0`）。
   * 客户端对不在列表里的档位会走 `void 0 == h` 分支（只显示标题、不显示数字），
   * 正好对应"没有赠送"的正常档位。
   *
   * 实测 `charge_data`：292 个商品里只有 **7 个** `gift > 0`，
   * 全是 `type=0` 的普通充值档（id 1~7），赠送额 `gift` = 6/58/138/258/398/658/1298。
   * 而充值面板恰好也是 **7 档**（`for (var e = 1; 7 >= e; e++)`）—— 完全对应。
   */
  private onGiftStatus(ctx: GameContext): void {
    const rows = ctx.world.deps.data.records<Record<string, unknown>>('charge_data', 'product');
    const reward_list = rows
      .filter((r) => Number(r.gift ?? 0) > 0)
      .map((r) => ({ id: Number(r.id) }))
      .sort((a, b) => a.id - b.id);
    ctx.session.send(NProto.R12406, { reward_list });
    ctx.world.log.info(`充值赠送档位: ${reward_list.length} 个（${reward_list.map((r) => r.id).join(',')}）`);
  }

  private pushInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = rollRechargeDay(ctx);
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R12301, {
      reward_his: save.reward_his.map((id) => ({ reward_id: id })),
      is_reward_dfc: save.is_reward_dfc,
      six_time: save.six_time,
      hundred_time: save.hundred_time,
    });
  }

  /**
   * 执行充值（`S12302 { type, reward_id }`）。
   *
   * ★ 这是**私服**，没有真实支付渠道，所以「充值」= 直接按商品配置发放元宝，
   *   并累计 `total_yuan`（用于算 VIP 等级）。客户端面板上的每个商品按钮都会走这里。
   */
  private firstAwardRequest(ctx: GameContext): boolean {
    const row = ctx.world.deps.data.records<Record<string, unknown>>('charge_first_acc_data', '1')
      .find(row => Number(row.type) === Number(ctx.data.type ?? 0));
    return !!row && String(row.award_id ?? '').split(',').map(Number).includes(Number(ctx.data.reward_id));
  }

  private onCharge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = rollRechargeDay(ctx);
    const rewardId = Number(ctx.data.reward_id ?? 0);
    const chargeType = Number(ctx.data.type ?? 0);

    /**
     * ★★★ **`chargeType` 1/2/3 = 首充/连充奖励，不是充值商品！**
     *
     * 用户实测（截图 + 服务端诊断日志）抓到：
     * ```
     * 点「领取」→ [诊断] ← S12302 [已实现] type=3 reward_id=7
     * ```
     *
     * 客户端 `RechargeFirstUi.btnClick`（`RechargeFirstUiSkin`）：
     * ```js
     * var e = this.m_curModel.getRechargeConfigByType(RechargeConst.chargeType.type3);
     * this.m_curCtrl.send12302(RechargeConst.chargeType.type3, e.award_id)
     * ```
     * 而 `RechargeConst.chargeType = { type1:1, type2:2, type3:3 }`
     * —— **这里的 `type` 是"首充奖励档位"，和 `charge_data.type` 是两个东西！**
     *
     * 配置 `charge_first_acc_data#1`：
     * | type | charge（今日需充） | award_id | 说明 |
     * |---|---|---|---|
     * | 1 | 6 元 | `"1,2,3"` | 三天奖励（`#2`） |
     * | 2 | 100 元 | `"4,5,6"` | 三天奖励 |
     * | 3 | 18 元 | `7` | `#2` 的 id=7 |
     *
     * ⚠️ **`reward_id=7` 恰好撞上 `charge_data` 的商品 `id=7`（普通充值 648 元）**
     * → 原实现把它当"购买 ¥648"处理 → **玩家每点一次「领取」就真买一次 648 元**，
     * 元宝 +7778、累计充值 +648（用户报的"领的元宝""充值额又变多了"就是这个）。
     *
     * ## ★★ 判据不能只看 `type`（这里踩过一次）
     *
     * 第一版修法是"`type ∈ 1..3` 就拦"，**过头了** —— `welfareTest` 立刻抓到：
     * ```
     * 买每周礼包(12302 type=2 id=21 ¥30) → res=0「请领取第 3 天奖励」
     * ```
     * 因为客户端**买礼包**也发 `S12302 {type: <gift_type>, reward_id: <商品id>}`，
     * 而 `gift_type` 的值域和 `chargeType` 重叠（如 2）。
     *
     * 所以判据必须是 **`(type, reward_id)` 这对是否真的命中首充配置**：
     * `reward_id` 落在该 `type` 档 `charge_first_acc_data#1.award_id` 列表里才算。
     * 命中不了就**继续走正常商品购买**。
     */
    const fcRow = data
      .records<Record<string, unknown>>('charge_first_acc_data', '1')
      .find((r) => Number(r.type) === chargeType);
    const fcIds = String(fcRow?.award_id ?? '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => n > 0);
    if (fcRow && fcIds.includes(rewardId)) {
      this.onFirstChargeAward(ctx, player, chargeType, rewardId);
      return;
    }
    this.deliverProduct(ctx, rewardId);
  }

  /** Shared fulfillment for product buttons and charge cards; caller owns the transaction. */
  deliverProduct(ctx: GameContext, rewardId: number, quantity = 1): boolean {
    const player = ctx.session.player;
    if (!player) return false;
    const data = ctx.world.deps.data, save = rollRechargeDay(ctx);
    const product = data.record<Record<string, unknown>>('charge_data', 'product', rewardId);
    if (!product) {
      ctx.session.send(NProto.R12302, { res: 0, msg: '商品不存在', reward_id: rewardId });
      return false;
    }
    const price = Number(product.price ?? 0);
    const gift = Number(product.gift ?? 0);
    const extraGold = Number(product.gold ?? 0);
    const totalGold = (gift + extraGold) * quantity;
    if (!Number.isSafeInteger(rewardId) || rewardId <= 0 || !Number.isFinite(price) || price <= 0
      || !Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isSafeInteger(price * quantity)
      || !Number.isSafeInteger(totalGold) || totalGold < 0) {
      ctx.session.send(NProto.R12302, { res: 0, msg: '充值商品参数无效', reward_id: rewardId }); return false;
    }

    /** 发元宝（`charge_data.gift` + `gold`） */
    if (Number(product.type) === 5) {
      if (quantity !== 1) throw new Error('成长基金每档只能购买一次');
      validateFundPurchase(ctx, player, rewardId);
    }
    validateChargeGiftPurchase(ctx, player, Number(product.type ?? 0), rewardId, price, quantity);
    const mineOrderGrant = rewardId === 1303 ? purchaseMineOrder(ctx, quantity) : undefined;
    const mingzhaoOrderGrant = rewardId === 1306 ? purchaseMingzhaoOrder(ctx, quantity) : undefined;
    if (totalGold > 0) addRes(player, ResType.gold, totalGold);
    /**
     * ★★ **累计充值金额 —— 必须同时加到 `money` 资源上。**
     *
     * 客户端读的是 **`roleInfo.money`**（`role.ts` 的 `pushRoleData`：
     * `money: getRes(player, RES_ATTR.money)`），而不是 `recharge` 存档的 `total_yuan`。
     *
     * 原来只加 `save.total_yuan`，**从来没加 `money`** → 客户端里累计充值永远是 0 →
     * 成长礼包面板 `getGrowGiftList(money)` 的 `t >= show_price` 全不满足 →
     * 界面显示「累计充值0元」、什么都买不了（用户实测反馈）。
     *
     * `every_day_charge`（当日累计充值）同理，签到/充值奖励要用。
     * （`bag.ts` 用充值卡时**两件都加了**，这里漏了 —— 两条路要对齐。）
     */
    addRes(player, RES_ATTR.money, price * quantity);
    addRes(player, RES_ATTR.every_day_charge, price * quantity);
    save.total_yuan += price * quantity;
    for (const [threshold, key] of [[6, 'six_time'], [100, 'hundred_time']] as const)
      if (save.total_yuan >= threshold && !save[key]) save[key] = ctx.world.now();
    player.markDirty('recharge');
    markSystemDirty(player, 'recharge');

    /**
     * ★★ **充值发货 + 「恭喜获得」弹窗**（用户要求：买了就直接进包、看得见）。
     *
     * 商品内容不在 `charge_data` 里（那张表只有 `id/price/gift/gold/name/type`），
     * 真正的道具在 `welfare_data#3`，按 `charge_data.type` → `gift_type` + `price` 对应。
     * 具体映射见 `welfare.ts` 的 `deliverChargeProduct`。
     */
    const extra: { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } = { items: [], assets: [] };
    for (let i = 0; i < quantity; i++) {
      const got = mineOrderGrant ?? mingzhaoOrderGrant ?? deliverChargeProduct(ctx, player, Number(product.type ?? 0), rewardId, price);
      extra.items.push(...got.items); extra.assets.push(...got.assets);
    }
    const includedCards = Number(product.type) === 8
      ? data.records<Record<string, unknown>>('charge_fund_data', '1').filter(row => Number(row.price) === price).map(row => Number(row.month_id)) : [];
    applyMonthCardCharge(ctx, player, price * quantity, includedCards);
    /** 记录"今天充值了"（累计充值天数奖励 `30104` 用） */
    noteChargeDay(player, ctx.world.now());
    recordActivityCharge(ctx, price);

    /** VIP 等级可能提升 -> 推送角色数据（客户端读 `vip_lev`） */
    const lv = vipLevelOf(save);
    if (setVipLevel(player, lv)) {
      syncAchLev(player, save);
      this.pushVipAttr(ctx);
    }
    ctx.session.send(NProto.R12302, { res: 1, msg: '', reward_id: rewardId });
    /**
     * ★ 弹「恭喜获得」：元宝 + 商品自带的道具/资源。
     *   放在 `R12302` **之后**发，避免和购买结果包抢顺序。
     */
    pushGainPopup(
      ctx.session,
      { items: extra.items, assets: [...extra.assets, ...(totalGold > 0 ? [{ label: 'gold', num: totalGold }] : [])] }
    );
    this.pushInfo(ctx);
    player.afterCommit(() => ctx.world.log.info(
      `充值 rid=${player.rid} ${String(product.name ?? '')} ¥${price} → 元宝+${totalGold}` +
        `${extra.items.length || extra.assets.length ? ` 道具${extra.items.length}种/资源${extra.assets.length}种` : ''}` +
        `，累计 ¥${save.total_yuan}，VIP${lv}`
    ));
    return true;
  }

  /**
   * ★★★ **首充 / 连充奖励领取**（`S12302 {type:1|2|3, reward_id}`，**不是充值**）。
   *
   * 详见 `onCharge` 顶部的说明 —— 这里的关键是**不能当购买处理**。
   *
   * ## 两步奖励模型（`charge_first_acc_data`）
   *
   * | 分表 | 内容 |
   * |---|---|
   * | `#1` | 3 档：`{type, charge(今日需充元), award_id("1,2,3" 逗号分隔), mail_id}` |
   * | `#2` | 奖励明细：`{id, type, day, award}` —— **同一个 `type` 有 day=1/2/3 三条** |
   *
   * 所以 `award_id` 是**一串** `#2` 的 id（对应第 1/2/3 天），客户端传的
   * `reward_id` 是**这一串里的某一个**（`RechargeFirstUi` 传 `e.award_id`，
   * 而配置里 type3 的 `award_id` 是裸的 `7`）。
   *
   * ## 校验（按用户要求"没充够不该能给"）
   *
   * ① 该档存在 ② **今日累计充值 `every_day_charge` ≥ `charge`** ③ 这条 `#2` 记录**没领过**
   * ④ `reward_id` 必须属于该档（防越权领高档）
   */
  claimDailyReward(ctx: GameContext, response = NProto.R12302): void {
    if (!ctx.session.player) return;
    rollRechargeDay(ctx);
    const session = Object.create(ctx.session);
    session.send = (cmd: number, data: Record<string, unknown>) =>
      ctx.session.send(cmd === NProto.R12302 ? response : cmd, data);
    const row = ctx.world.deps.data.records<Record<string, unknown>>('charge_first_acc_data', '1').find(r => Number(r.type) === 3);
    this.onFirstChargeAward({ ...ctx, session }, ctx.session.player, 3, Number(row?.award_id ?? 0));
    this.pushInfo(ctx);
  }

  private onFirstChargeAward(
    ctx: GameContext,
    player: Player,
    chargeType: number,
    rewardId: number
  ): void {
    const data = ctx.world.deps.data;
    const save = getRechargeSave(player);
    const cfgRow = data
      .records<Record<string, unknown>>('charge_first_acc_data', '1')
      .find((r) => Number(r.type) === chargeType);
    const fail = (msg: string): void => {
      ctx.session.send(NProto.R12302, { res: 0, msg, reward_id: rewardId });
    };
    if (!cfgRow) return fail('该充值奖励档位不存在');

    /** Daily eighteen-yuan reward uses today's amount; six/hundred tiers use lifetime money. */
    const need = Number(cfgRow.charge ?? 0);
    const todayCharged = chargeType === 3 ? getRes(player, RES_ATTR.every_day_charge) : save.total_yuan;
    if (todayCharged < need) {
      return fail(`${chargeType === 3 ? '今日' : ''}累计充值需满 ${need} 元（当前 ${todayCharged} 元）`);
    }

    /** 该档允许领的 `#2` 记录 id 列表 */
    const allowed = String(cfgRow.award_id ?? '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => n > 0);
    if (allowed.length === 0) return fail('该档位没有配置奖励');
    /** ★ 越权校验：只允许领本档列出的 id */
    if (!allowed.includes(rewardId)) return fail('奖励不属于该档位');
    const wantId = rewardId;

    const row = data
      .records<Record<string, unknown>>('charge_first_acc_data', '2')
      .find((r) => Number(r.id) === wantId);
    if (!row) return fail('奖励配置缺失');

    /** ③ 去重：`reward_his` 里记已领的 `#2` id */
    if (save.reward_his.includes(wantId)) {
      /** 该档还有没领的天数就提示还剩几天，否则说已领完 */
      const left = allowed.filter((id) => !save.reward_his.includes(id));
      return fail(left.length > 0 ? `请领取第 ${allowed.indexOf(left[0]) + 1} 天奖励` : '该充值奖励已全部领取');
    }
    if (chargeType !== 3) {
      const unlock = chargeType === 1 ? save.six_time : save.hundred_time;
      const elapsed = Math.floor((ctx.world.now() + 8 * 3600) / 86400) - Math.floor((unlock + 8 * 3600) / 86400);
      if (elapsed + 1 < Number(row.day)) return fail(`第${row.day}天奖励尚未开放`);
      if (allowed.slice(0, allowed.indexOf(wantId)).some(id => !save.reward_his.includes(id))) return fail('请先领取前一天奖励');
    }

    const got = row.award ? grantByDesc(player, row.award) : { items: [], assets: [] };
    save.reward_his.push(wantId);
    if (chargeType === 3) save.is_reward_dfc = 1;
    player.markDirty('recharge');
    markSystemDirty(player, 'recharge');

    ctx.session.send(NProto.R12302, { res: 1, msg: '', reward_id: wantId });
    pushGainPopup(ctx.session, got);
    this.onVipInfo(ctx);
    ctx.world.log.info(
      `首充奖励领取 rid=${player.rid} type=${chargeType} 记录=${wantId}` +
        `（今日已充 ${todayCharged}/${need} 元）→ 道具${got.items.length}种/资源${got.assets.length}种`
    );
  }

  /* ------------------------- 限时礼包 ------------------------- */

  /** 12310/12311 belong to DbGiftUi (double-charge claim), not paid cultivation products.
   * No matching double-charge event configuration exists in the extracted data.
   * Keep its entry hidden until a real entitlement and reward source is available.
   */
  private onTimeLimitGift(ctx: GameContext): void {
    if (!ctx.session.player) return;
    ctx.session.send(NProto.R12310, { is_show: 0, status: 0, record_id: 0, list: [], is_alert: 0, end_time: 0 });
  }

  private onBuyTimeLimitGift(ctx: GameContext): void {
    if (!ctx.session.player) return;
    ctx.session.send(NProto.R12311, { res: 0, msg: '暂无可领取的双倍充值赠礼' });
  }

  /* ------------------------- VIP ------------------------- */

  /**
   * ★★ **算某个 VIP 任务的当前进度值**。
   *
   * ## 之前的 bug（用户实测反馈）
   *
   * ```ts
   * progress: save.task_taken.includes(tid) ? target : 0,   // ← 没领过永远 0
   * status:   save.task_taken.includes(tid) ? 1 : 0,        // ← 永远 0 → 客户端显示"可领取"
   * ```
   *
   * 完全没有统计玩家做了什么 → 4 个任务进度全 0、却全带可领取标记（用户截图里那排绿色箭头）。
   *
   * ## 现在怎么算
   *
   * 照 `achieve.ts` 的成熟模式（两者 type 编码相同：1/2/5/9 一致）：
   * - **能直接从玩家状态算的**现算：角色等级 / 总战力 / 武将最高等级 / 最高星级 / 通关数
   * - **没法反推的累计次数**读 `save.vip_cum`（由各玩法调 `bumpVipTask` 累加）
   *
   * @returns 当前值（**不裁剪**，由调用方和目标值比）：算不出来返回 `null`
   */
  private vipTaskValue(
    ctx: GameContext,
    player: Player,
    type: number,
    triggerType: number,
    target: number
  ): number | null {
    void type;
    const data = ctx.world.deps.data;
    const save = getRechargeSave(player);
    const cum = save.vip_cum ?? {
      recruitFamous: 0,
      travelOrange: 0,
      arenaFight: 0,
      guildDungeon: 0,
      heroStar5: 0,
    };

    /**
     * ★★ **两种任务形态，别混**（`vip_data#3` 实测）
     *
     * | 形态 | 例子 | `value` | `target` | 返回 |
     * |---|---|---|---|---|
     * | **值型** | 「角色等级达到5级」`t9` | 5 | 5 | 当前值（等级） |
     * | **值型** | 「通关征战关卡3关」`t138` | 3 | 3 | 当前值（已通关数） |
     * | **值型** | 「总战力达到10万」`t11` | 100000 | 100000 | 当前值（战力） |
     * | **计数型** | 「1个武将**达到**20级」`t122` | **1** | **20** | 满足条件的**个数** |
     *
     * ⚠️ 我第一版把计数型也当值型，直接返回"武将最高等级" →
     *    1 级新号得到 `1 >= 1`（`value=1`）**直接判定可领**，实测复现。
     *    正确做法：条件阈值看 **`target`**，返回**达标个数**（0 或 1 …）。
     */
    switch (triggerType) {
      /** 138 = 通关征战关卡数（值型） */
      case 138: {
        const hangup = player.get<{ passCount?: number }>('hangup', () => ({}));
        return Number(hangup.passCount ?? 0);
      }
      /** 9 = 角色等级（值型） */
      case 9:
        return Number(player.row.lev ?? 0);
      /** 11 = 总战力（值型） */
      case 11:
        return computeFightCapacity(player, data);
      /**
       * 122 = 单个武将等级（**计数型**）：
       * 统计「等级 ≥ `target`」的武将个数。
       */
      case 122: {
        const heroes = getHeroes(player).heroes;
        const need = Number(target ?? 0);
        if (need <= 0) return 0;
        return heroes.filter((h) => Number(h.lev ?? 0) >= need).length;
      }
      /**
       * 123 = 合成 5 星武将（**计数型**）：
       * 统计「星级 ≥ `target`」的武将个数（`target` 实测 = 1，即"有没有 5 星"）。
       */
      case 123: {
        const heroes = getHeroes(player).heroes;
        const need = Number(target ?? 5);
        const star = need >= 5 ? 5 : need;
        return heroes.filter((h) => Number(h.star ?? 0) >= star).length;
      }
      /** 130 = 过关斩将层数（值型）：用 `dungeon` 里 type=1 的通关最高层（与排行榜同源） */
      case 130:
        return clearedEndlessFloors(player);
      /** 120 = 名将招募次数（计数型，累计） */
      case 120:
        return cum.recruitFamous ?? 0;
      /** 131 = 橙色及以上游历次数（计数型，累计） */
      case 131:
        return cum.travelOrange ?? 0;
      /** 50 = 擂台挑战次数（计数型，累计） */
      case 50:
        return cum.arenaFight ?? 0;
      /** 116 = 军团副本挑战次数（计数型，累计） */
      case 116:
        return cum.guildDungeon ?? 0;
      /** 123 之外的累计兜底（保留字段，暂未用到） */
      case 0:
        return cum.heroStar5 ?? 0;
      /**
       * 其它 `trigger_type` 暂未接 —— 返回 `null`（进度保持 0），
       * 但**不会**再错误地标成"可领取"。
       */
      default:
        void type;
        return null;
    }
  }

  /**
   * `S12401 {}` → `R12401 {vip_lv, task_list[{task_id,progress,status}], buy_list}`
   *
   * ## `status` 语义（只回未领取项；原端以缺失任务计已领取/激活进度）
   *
   * `0` = 进行中（灰色，显示 `progress/target`）
   * `1` = **可领取**（玩家自己点 —— 服务端**不代领**）
   * `2` = 已领取
   *
   * ## ★★★ `vip_lv` 现在就是**唯一权威等级** `player.row.vip_lev`
   *
   * 见本文件顶部「VIP 等级口径」整段。要点：
   * - 客户端面板大字画的是 `vip_lv + 1`（下一档预览），进度条是**当前档** 4 个任务 —— 原文见顶部 ①②
   * - 任务列表按 `vip_lv`（不是 `vip_ach_lev`）取 `vip_data#1[vip_lv].task_list`
   * - 满级档（13）`task_list` 为空 ⇒ 客户端走 `vip_lv == next_level` 显示满级图标 ✓
   * - 但**老档位没领完的任务不能丢** ⇒ 不再需要"回退找档"：
   *   两条腿（充值 + 领完本档 4 个任务）都在推同一个 `row.vip_lev`，
   *   逐档往上走本身就是玩法（见 `onVipTaskTake` 的升级判定）
   *
   * ⚠️ 历史坑（用户实测两轮）：
   * 1. 第一版 `vip_lv = vipLevelOf(save)`（**按累计充值额**）→ 充值多的号 `vip_lv=13`
   *    → 任务列表变成 13 档（空的）→ 进度条 `0/4`、一个都领不了
   * 2. 第二版改成 `save.vip_ach_lev`（**独立的官职体系**）→ 与大圈/`R12011` 不一致
   *    → 用户看到「上面大将军(V13)、下面郎中令(V1前档)」，且"一买东西数字就跳"
   * 3. **本版**：两者统一成 `row.vip_lev` ⇒ 大圈、面板、副本购买上限、`vip_data#2` 特权全部同一个数 ✓
   */
  private onVipInfo(ctx: GameContext): void {
    if (!ctx.session.player) return;
    // All legacy defaults and derived task reads stay detached, including cold SQL-backed progress.
    const player = previewPlayer(ctx.session.player), data = ctx.world.deps.data;
    const save = getRechargeSave(player), lv = vipLevel(player);
    /**
     * ★★★ **面板档位 = 权威等级本身**（`vip_data#1[lev]`）。
     *
     * 曾经的写法（**已废弃，别再改回去**）是 `vipTaskLevel()` 的"最老未完成档"，
     * 它一上来就把面板钉在第 0 档、与大圈不一致。原因见本文件上方那段注释
     * （客户端 `updateScmd12401` 用它自己的 `vip_data#1[vip_lv]` 取任务 id）。
     */
    const taskLev = lv;
    const reportLev = lv;
    /** VIP 任务列表（`vip_data#1`，按 `taskLev` 取 `task_list`） */
    const cfg = vipRowOf(data, taskLev);
    const ids = vipTaskIdsOf(data, taskLev);
    const taskRows = data.records<Record<string, unknown>>('vip_data', '3');
    const taskList = ids
      .map((tid) => {
        // Original VipCtrl counts a missing configured task as taken; explicit status2 leaves num at0.
        if (save.task_taken.includes(tid)) return null;
        const row = taskRows.find((r) => Number(r.task_id ?? 0) === tid);
        if (!row) return null;
        const target = Math.max(1, Number(row.value ?? 1));
        /**
         * ★ 真实进度（算不出来则 0）。
         *   注意传的是 **`row.value`**（计数目标）与 **`row.target`**（条件阈值），
         *   计数型任务两者含义不同 —— 见 `vipTaskValue` 的表格。
         */
        const value = this.vipTaskValue(
          ctx,
          player,
          Number(row.type ?? 0),
          Number(row.trigger_type ?? 0),
          Number(row.target ?? 0)
        );
        const progress = Math.min(target, Math.max(0, value ?? 0));
        /** 未领任务按真实进度给0/1；已领取项已在上方省略。 */
        const status = progress >= target ? 1 : 0;
        return { task_id: tid, progress, status };
      })
      .filter((x): x is { task_id: number; progress: number; status: number } => x !== null);
    void cfg;
    ctx.session.send(NProto.R12401, {
      vip_lv: reportLev,
      task_list: taskList,
      buy_list: save.vip_gift_bought.map((gift_id) => ({ gift_id })),
    });
  }

  /**
   * `S12405 {vip_lev}` → `R12405 {res, msg}` —— **「激活 VIPn」按钮**。
   *
   * 客户端 `main.beautified.js:35734` / `74782`：
   * ```js
   * e.prototype.send12405 = function(t) { var e = {}; e.vip_lev = t; NetMgr.gInst().sendMsg(NProtoNum.S12405, e) }
   * ...
   * } else t.currentTarget == this.activationBtn && (this.first_request = !0, this.m_curCtrl.send12405(this.vipInfo.vip_lv + 1))
   * ```
   * ★ 服务端**从来没注册这条** → 玩家点「激活 VIPn」毫无反应。
   *
   * ## 官服语义：**激活 ≠ 白送**，条件是"本档 4 个任务全部领取"
   *
   * 客户端只有在 `vipInfo.task_num == vipInfo.num`（4/4 都领完）时才把 `activationBtn` 显示出来
   * （`74815`：`this.vipInfo.task_num == this.vipInfo.num` 分支），
   * 按钮文案是 `"激活 VIP[0]"` 且参数是 `vip_lv + 1` ⇒ 这一下就是"**确认晋升下一档**"。
   * 所以服务端校验同一条规则：本档 4 个任务 `task_taken` 全中 → `+1` 级；否则拒绝。
   */
  private onVipActivate(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const want = Number(ctx.data.vip_lev), cur = vipLevel(player);
    const fail = (msg: string): void => ctx.session.send(NProto.R12405, {res: 0, msg, vip_lev: vipLevel(player)});
    if (cur >= VIP_MAX) return fail('已经是最高 VIP 等级');
    if (!Number.isSafeInteger(want) || want !== cur + 1) return fail(`只能激活 VIP${cur + 1}`);
    const save = getRechargeSave(previewPlayer(player)), needIds = vipTaskIdsOf(ctx.world.deps.data, cur);
    if (!needIds.length) return fail('当前等级没有可激活的任务');
    const left = needIds.filter(id => !save.task_taken.includes(id));
    if (left.length) return fail(`还有 ${left.length} 个任务未领取，领完才能激活 VIP${cur + 1}`);
    try {
      player.commitMutation(() => {
        setVipLevel(player, want);
        syncAchLev(player, getRechargeSave(player));
        player.markDirty('recharge');
        player.afterCommit(() => markSystemDirty(player, 'recharge'));
      });
    } catch (error) {
      ctx.world.log.error(`VIP激活保存失败 rid=${player.rid}: ${String(error)}`);
      return fail('官职保存失败，请重试');
    }
    ctx.session.send(NProto.R12405, {res: 1, msg: '', vip_lev: vipLevel(player)});
    this.onVipInfo(ctx);
    ctx.world.log.info(`VIP 激活 rid=${player.rid} VIP${cur} → VIP${want}`);
  }

  /** Validate on a detached reader, then commit the reward, claim and optional level in one transaction. */
  private onVipTaskTake(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const taskId = Number(ctx.data.task_id), data = ctx.world.deps.data;
    const fail = (msg: string): void => ctx.session.send(NProto.R12403, {
      res: 0, msg, task_id: Number.isSafeInteger(taskId) && taskId >= 0 ? taskId : 0});
    const row = data.records<Record<string, unknown>>('vip_data', '3').find(r => Number(r.task_id) === taskId);
    if (!Number.isSafeInteger(taskId) || !row) return fail('任务不存在');
    const probe = previewPlayer(player), saved = getRechargeSave(probe), current = vipLevel(player);
    if (saved.task_taken.includes(taskId)) return fail('该任务奖励已领取');
    const needIds = vipTaskIdsOf(data, current);
    if (!needIds.includes(taskId)) return fail('该任务不属于当前官职档位');
    const target = Math.max(1, Number(row.value ?? 1));
    const value = this.vipTaskValue(ctx, probe, Number(row.type ?? 0), Number(row.trigger_type ?? 0), Number(row.target ?? 0));
    if ((value ?? 0) < target) return fail(`任务未完成（${Math.min(target, Math.max(0, value ?? 0))}/${target}）`);
    try {
      player.commitMutation(() => {
        // All original52 VIP task rewards are gold. Guard their full sum against the native uint32 balance.
        const descriptors = parseDescriptors(row.award);
        if (!descriptors.length || descriptors.some(d => d.type !== 'gain' || d.label !== 'gold' || !Number.isSafeInteger(Number(d.num)) || Number(d.num) <= 0))
          throw Error('VIP任务奖励配置无效');
        const gain = descriptors.reduce((sum, d) => sum + Number(d.num), 0);
        const balance = Number(player.read<{res?: Record<string, number>}>('wallet')?.res?.[String(RES_ATTR.gold)] ?? 0);
        if (!Number.isSafeInteger(balance) || balance < 0 || !Number.isSafeInteger(balance + gain) || balance + gain > 0xffffffff)
          throw Error('元宝超出上限');
        const save = getRechargeSave(player);
        save.task_taken.push(taskId);
        player.markDirty('recharge');
        grantByDesc(player, row.award);
        if (needIds.every(id => save.task_taken.includes(id)) && current < vipMaxLev(data)) {
          setVipLevel(player, current + 1);
          syncAchLev(player, save);
        }
        player.afterCommit(() => markSystemDirty(player, 'recharge'));
      });
    } catch (error) {
      ctx.world.log.error(`VIP任务保存失败 rid=${player.rid}: ${String(error)}`);
      return fail(error instanceof Error && error.message === '元宝超出上限' ? error.message : '官职奖励保存失败，请重试');
    }
    ctx.session.send(NProto.R12403, {res: 1, msg: '', task_id: taskId});
    this.onVipInfo(ctx);
  }

  /** Attributes use vipAttrFlat; setVipLevel queues the committed hero/profile refresh. */
  private pushVipAttr(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    player.markDirty('recharge');
    markSystemDirty(player, 'recharge');
  }

  /* ------------------------- 特权商城（310xx） ------------------------- */

  /** 特权商城列表：`R31001 { privilege_list[{gift_id, expire_date}] }` */
  private onPrivilegeList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getRechargeSave(player);
    const now = Math.floor(Date.now() / 1000);
    const list = Object.entries(save.privilege)
      .filter(([, exp]) => exp > now)
      .map(([giftId, exp]) => ({ gift_id: Number(giftId), expire_date: exp }));
    ctx.session.send(NProto.R31001, { privilege_list: list });
  }

  /**
   * 购买特权（`S31002 { gift_id }`）—— 挂机「快速作战」的「前往激活」最终走这里。
   * `privilege_data#1`：`id / name / lev / day / limit / loss / award`
   *
   * ## ★★ `limit` / `day` 的语义（用户实测反馈，截图=特权商店）
   *
   * | id | name | lev | `day` | `limit` |
   * |---|---|---|---|---|
   * | 71 | 招贤令礼包 | 1 | 7 | 1 |
   * | 72 | 快速战斗礼包 | 1 | 30 | 2 |
   * | 73 | 九州秘境礼包 | 75 | 30 | 2 |
   * | 74 | 搜寻神器礼包 | 80 | 15 | 3 |
   * | 75 | 玉石开采礼包 | 125 | 30 | 2 |
   * | **101** | **游历高级礼包** | 1 | **0** | **0** |
   * | **102** | **游历豪华礼包** | 1 | **0** | **0** |
   *
   * - `limit > 0` = **周期性限购次数**。`desc` 里写「每周限购一次」，
   *   所以按 `day` 长度分桶：同一档期内已买满 `limit` 次就拒绝。
   * - `limit = 0` + `day = 0` = **永久特权 + 一个号只能买一次**
   *   （用户原话：「底下两个是永久限购的，泛游那边一个号就只能购买一次，
   *   而不是每次都刷新哦」）。
   *
   * ### 原来错在哪（两个 bug）
   *
   * 1. **完全没读 `limit`** → 所有特权都能无限买。
   * 2. `const days = Math.max(1, Number(row.day ?? 1))` ——
   *    **`day=0`（永久）被 `Math.max(1,…)` 硬抬成 1 天** →
   *    101/102 这两个"永久"特权变成"可以无限买的 1 天特权"。
   */
  private onBuyPrivilege(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = getRechargeSave(player);
    const giftId = Number(ctx.data.gift_id ?? 0);
    const row = data.record<Record<string, unknown>>('privilege_data', '1', giftId);
    if (!row) {
      ctx.session.send(NProto.R31002, { res: 0, msg: '特权不存在', gift_id: giftId, expire_date: 0 });
      return;
    }

    const now = Math.floor(Date.now() / 1000);
    const day = Math.max(0, Number(row.day ?? 0));
    const limit = Math.max(0, Number(row.limit ?? 0));
    const isPermanent = day <= 0;
    const boughtKey = String(giftId);
    const boughtSoFar = save.privilege_bought?.[boughtKey] ?? 0;
    const curExpire = Number(save.privilege[boughtKey] ?? 0);

    /**
     * 限购判定。
     *
     * - **永久档（`limit=0` 且 `day=0`）**：买过就拒绝（"一个号只能买一次"）。
     * - **`limit>0`**：按 `day` 长度分桶算当前档期买了多少次。
     *
     * 档期桶用「购买时刻 ÷ day」推出，所以同一档期内买满 `limit` 次就拦；
     * 跨档期后桶号变化 → 自然重置。
     */
    const bucket = day > 0 ? Math.floor(now / (day * 86400)) : 0;
    const boughtThisPeriod =
      (save.privilege_bought as Record<string, number>)[`${giftId}#${bucket}`] ?? 0;
    const limitHit = isPermanent && limit === 0
      ? boughtSoFar > 0 || curExpire > 0
      : limit > 0 && boughtThisPeriod >= limit;
    if (limitHit) {
      const msg = isPermanent && limit === 0
        ? '该礼包永久限购一次，已经购买过了'
        : `本期限购 ${limit} 次已买满`;
      ctx.session.send(NProto.R31002, { res: 0, msg, gift_id: giftId, expire_date: curExpire });
      ctx.world.log.warn(`购买特权被拒 rid=${player.rid} ${String(row.name ?? '')}(${giftId}) —— ${msg}`);
      return;
    }

    /** 消耗 `loss`（一般是元宝）；没写 loss 就免费送（私服便利） */
    const loss = row.loss;
    if (loss !== undefined && loss !== '' && !costByDescSafe(player, loss)) {
      ctx.session.send(NProto.R31002, { res: 0, msg: '元宝不足', gift_id: giftId, expire_date: 0 });
      return;
    }

    /**
     * ★ `day=0` = **永久**，用一个远期时间戳表示。
     *
     * ⚠️ 协议里 `expire_date` 是 **`int32`**（`recv.json` 的 `31001/31002`），
     * 所以**最大只能到 2147483647（2038-01-19）** —— 写更大的值会被编码截断。
     * 功能上没影响：客户端 `getPrivilegeGiftSats()` 只判断
     * "`gift_id` 在不在 `privilege_list` 里"，不拿它算剩余时间。
     *
     * 所以这里直接用 int32 上限，语义就是"永久"。
     */
    const PERMANENT = 2147483647; // int32 max ≈ 2038-01-19，表示"永久"
    const base = Math.max(now, curExpire);
    save.privilege[boughtKey] = isPermanent ? PERMANENT : base + day * 86400;
    save.privilege_bought ??= {};
    save.privilege_bought[boughtKey] = boughtSoFar + 1;
    if (day > 0) save.privilege_bought[`${giftId}#${bucket}`] = boughtThisPeriod + 1;
    player.markDirty('recharge');
    markSystemDirty(player, 'recharge');
    if (row.award) grantByDesc(player, row.award);
    ctx.session.send(NProto.R31002, {
      res: 1,
      msg: '',
      gift_id: giftId,
      expire_date: save.privilege[boughtKey],
    });
    this.onPrivilegeList(ctx);
    ctx.world.log.info(
      `购买特权 rid=${player.rid} ${String(row.name ?? '')}(${giftId}) ` +
        `${isPermanent ? '永久' : day + ' 天'}（第 ${boughtSoFar + 1} 次）`
    );
  }
}

/** 扣消耗（`privilege_data.loss`，一般是元宝） */
function costByDescSafe(player: Player, raw: unknown): boolean {
  return costByDesc(player, raw);
}
