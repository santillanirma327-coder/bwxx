/**
 * 跨模块的**只读进度读数**。
 *
 * ## 为什么要单独一个文件
 *
 * `过关斩将已通关层数` 同时被三个地方用到：
 * ```
 * dungeon.ts    —— 面板/统计
 * world.ts      —— 排行榜 type=4/5（过关斩将 / 试练塔）的 val1
 * recharge.ts   —— ★ VIP 任务 trigger_type=130「过关斩将通关 N 层」
 * ```
 * 直接 `import { … } from './dungeon.ts'` 会形成
 * `dungeon.ts ⇄ recharge.ts` 的**循环依赖**，而 `dungeon.ts` 顶层有
 * `const PRIVILEGE_OF_FLAG = { jiuzhou_dungeon_buy: PRIVILEGE.jiuzhou }`
 * —— 实测会炸 `Cannot access 'PRIVILEGE' before initialization`。
 *
 * 所以这里只做**最小只读**：`player.peek('dungeon')`（已加载才读，**不创建存档**），
 * 不 import 任何业务模块 ⇒ 谁都能安全引用。
 */
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';

/** `dungeon` 模块存档里我们关心的那一小块 */
interface DungeonLike {
  his?: Record<string, { count?: number } | undefined>;
}

/** 过关斩将（普通）的关卡 id 前缀：`dungeon_data` type=1 = `1010000 + 层号`（1~1200） */
const ENDLESS_BASE = 1010000;
const ENDLESS_MAX = 1200;

/**
 * 只读一个模块的存档 —— **不创建**。
 *
 * ⚠️ `player.peek` 是正式 `Player` 的方法；但离线自检脚本（`battleSim` / `battleBalance`）
 *    用的是手写 mock，可能没这个方法 —— 早先直接 `player.peek(...)` 会把它们全弄崩
 *    （`player.peek is not a function`），所以统一走这个安全入口 ✓。
 */
function peekSave<T>(player: Player, module: string): T | undefined {
  const p = player as unknown as { peek?: (m: string) => unknown };
  if (typeof p.peek !== 'function') return undefined;
  try {
    return p.peek(module) as T | undefined;
  } catch {
    return undefined;
  }
}

/**
 * 过关斩将（普通）**已通关层数** = type=1 里通关的最高层。
 *
 * 关卡 id 连续（1010001…1011200）⇒「最高层」就是「通关层数」。
 * 存档没加载过（玩家没碰过副本）时按 0 算 ✓ —— 不要为了读一个数字去创建存档。
 */
export function clearedEndlessFloors(player: Player): number {
  const save = peekSave<DungeonLike>(player, 'dungeon');
  const his = save?.his;
  if (!his) return 0;
  let best = 0;
  for (const [idStr, h] of Object.entries(his)) {
    const id = Number(idStr);
    if (!Number.isFinite(id) || id <= ENDLESS_BASE || id > ENDLESS_BASE + ENDLESS_MAX) continue;
    if (Number(h?.count ?? 0) <= 0) continue;
    const floor = id - ENDLESS_BASE;
    if (floor > best) best = floor;
  }
  return best;
}

/** `recharge` 模块存档里我们关心的那一小块 */
interface RechargeLike {
  vip_ach_lev?: number;
}

/**
 * ★★★ **VIP 等级属性加成**（`vip_data#1[VIP等级].attr`）—— 2026-10-03 补上，2026-10-04 跟随口径统一。
 *
 * ## 原来为什么"加了官职却一点属性没涨"
 *
 * `recharge.ts` 里 `pushVipAttr()` 的注释写着：
 * 「VIP 等级带来的全体属性由 `heroAttrs()` 汇总时读取（见 `vipAttrBonus`）」
 * —— 但**全项目根本不存在 `vipAttrBonus` 这个函数**（`grep` 只匹配到那句注释）。
 * 于是面板上写着「获得官职 [令史] 全体攻击+180 全体生命+1800」，
 * 实际战斗/战力里**一分都没算**（用户实测："实际上的增益也没有" ✓ 他说得对）。
 *
 * ## 规则
 *
 * `vip_data#1` 的 `attr` 是**该等级的绝对加成**（不是累加）：
 * ```
 * lev 1 → {11: 900,  13: 90}      11 = 生命, 13 = 攻击
 * lev 2 → {11: 1800, 13: 180}
 * …
 * lev 13→ {11: 45000, 13: 4500, 86: 1000, 87: 1000}
 * ```
 * 所以直接取**当前 VIP 等级**那一行 ✓（等级越高数值越大，本身就代表累计）。
 * 与 `titleAttrBonus` 同款返回 `Map<attrId, value>`，由 `battle.ts` 的 `ourUnits()`
 * 和武将属性展示一起相加。
 *
 * ## ★★ 2026-10-04：取值从 `vip_ach_lev` 改成权威等级
 *
 * 「VIP 官职加成」和「充值 VIP」**本来就是同一个等级**（见 `recharge.ts` 顶部口径说明）：
 * 客户端 `main.beautified.js:138691` 是用 `RoleInfo.vip_lev`（= `R12011.vip_lev`）
 * 去查 `vip_data#2` 的加成的：
 * ```js
 * var n = VipCtrl.gInst().getTqCfg(i.vip_lev, "goldpointing_pro");
 * ```
 * 所以这里也必须读同一个数，否则面板写着"VIP13 全体攻击+4500"、实际按 `vip_ach_lev=3` 只加 +300 ✗
 *
 * ⚠️ 用 `peekSave`（**只读、不创建存档**）→ 不能 import `recharge.ts`（那里有 `PRIVILEGE` 之类的
 *    顶层初始化，会形成循环依赖）。所以这里**自算**一遍等级，公式与
 *    `recharge.ts: vipLevelOf()` **必须完全一致**（`10*n*(n+1)/2`，1级10元、2级30元…）。
 */
export function vipAchAttr(player: Player, data: GameData): Map<number, number> {
  const out = new Map<number, number>();
  const save = peekSave<RechargeLike & { total_yuan?: number }>(player, 'recharge');
  /**
   * 权威等级口径（与 `recharge.ts` 完全一致，**不要在这里另立一套**）：
   *   ① 充值腿 `vipLevelOf(total_yuan)` —— 等级 n 需 10*n*(n+1)/2 元
   *   ② 官职腿（`vip_ach_lev`，内部镜像，已与 `row.vip_lev` 同步）
   *   取**两者较大值**，只增不减。
   */
  const totalYuan = Math.max(0, Number(save?.total_yuan ?? 0));
  let byCharge = 0;
  for (let n = 1; n <= 13; n++) {
    if (totalYuan >= (10 * n * (n + 1)) / 2) byCharge = n;
    else break;
  }
  const lev = Math.max(0, Math.min(13, Math.max(byCharge, Number(save?.vip_ach_lev ?? 0))));
  if (lev <= 0) return out;
  const row =
    data.record<{ attr?: Record<string, unknown> }>('vip_data', '1', lev) ??
    data.record<{ attr?: Record<string, unknown> }>('vip_data', '1', String(lev));
  const attr = row?.attr;
  if (!attr || typeof attr !== 'object') return out;
  for (const [k, v] of Object.entries(attr)) {
    const attrId = Number(k);
    const val = Number(v);
    if (!Number.isFinite(attrId) || !Number.isFinite(val)) continue;
    out.set(attrId, (out.get(attrId) ?? 0) + val);
  }
  return out;
}
