/**
 * ★★★ **VIP 权益读取**（`vip_data#2`）—— 2026-10-05 抽取。
 *
 * ## 为什么需要这个文件
 *
 * `vip_data.json` 里 `#2` 有 **239 行**权益，长这样：
 * ```json
 * {"key":101,"lev":1,"remark":"离线挂机收益时长<font color=#8bff70>+2小时</font>",
 *  "type":"onhook_duration","value":14,"logo":1}
 * ```
 * ⚠️ **`type` / `value` 才是机器可读的**，`remark` 只是给玩家看的文案
 *   （`value` 是**绝对值**：lev1 是 14 小时 = 基准 12 + 2，**不是加成值 2**）。
 *   一开始只看了前 4 行（那几行 `type` 是空的），差点去**正则解析文案** —— 别这么干。
 *
 * ## 完整的权益清单（实测 dump 出来的，14 档 0~13）
 * | `type` | 含义 | 数值 |
 * |---|---|---|
 * | `onhook_duration` | **离线挂机收益时长（小时）** | 0:12 → 13:34 |
 * | `onhook_exp_pro` | 挂机**人物经验**加成（**万分比**） | lev4+: 1000 → 10000（= +10% → +100%） |
 * | `onhook_coin_pro` | 挂机**铜钱**加成 | 同上 |
 * | `onhook_hero_exp_pro` | 挂机**武将经验**加成 | 同上 |
 * | `exp/gold/hero/weapon/rune_dungeon_buy` | 日常副本购买次数 | lev2+: +1、lev6+: +2、lev10+: +3 |
 * | `hero_bag_num` | **武将背包上限** | 0:100 → 13:280 |
 * | `shilian_dungeon_buy` / `jiuzhou_dungeon_buy` / `zhenying_dungeon_buy` | 试炼 / 九州 / 阵营副本购买次数 | 固定 3 / 2 / … |
 * | `goldpointing_pro` | 点将台加成 | lev3+: 2000 → 22000 |
 * | `famous_call_free` | 名将招募免费次数 | 全 0（配置如此） |
 */
import type { GameData } from '../../data/configLoader.ts';

/**
 * 从 `vip_data#2` 里按 `type` 取「该 VIP 等级下生效的最大 value」。
 *
 * ⚠️ **`data.sheet()` 返回的是对象（`{id: row}`），不是数组** ——
 *    必须 `Object.values()` 之后再遍历，直接 `for (const row of data.sheet(...))`
 *    会抛 `TypeError: ... is not iterable`（2026-10-05 踩过：挂在 `hangup.ts` 里，
 *    异常被网关吞掉 ⇒ 客户端表现是"挂机面板打不开"）。
 */
export function vipPrivilege(data: GameData, vipLev: number, type: string, fallback = 0): number {
  const vip = Math.max(0, Math.trunc(Number(vipLev) || 0));
  let val = fallback;
  let hit = false;
  for (const row of Object.values(
    data.sheet<{ lev?: unknown; type?: unknown; value?: unknown }>('vip_data', '2')
  )) {
    if (String(row.type ?? '') !== type) continue;
    if (Number(row.lev ?? 0) > vip) continue;
    const v = Number(row.value ?? 0);
    if (!Number.isFinite(v)) continue;
    /** ★ 取 `max`（同 type 的档位是**单调递增**的，取最大值即可），与 `dungeon.ts` 同口径 */
    if (!hit || v > val) {
      val = v;
      hit = true;
    }
  }
  return val;
}

/** 离线挂机收益时长上限（**小时**）。`vip_data#2.type = onhook_duration`，lev0 = 12 小时 */
export function vipOnhookHours(data: GameData, vipLev: number): number {
  return vipPrivilege(data, vipLev, 'onhook_duration', 12);
}

/** 离线挂机收益时长上限（**分钟**）—— `hangup.ts` 的 `MAX_MINUTE` 换成这个 */
export function vipOnhookMinutes(data: GameData, vipLev: number): number {
  return Math.max(1, Math.round(vipOnhookHours(data, vipLev) * 60));
}

/**
 * 挂机收益倍率（**含基准 1.0**）。
 *
 * `vip_data#2` 的 `onhook_exp_pro` / `onhook_coin_pro` / `onhook_hero_exp_pro`
 * 是**万分比**：lev4 = 1000 ⇒ **×1.1**，lev13 = 10000 ⇒ **×2.0**。
 *
 * @param type `'onhook_exp_pro'` | `'onhook_coin_pro'` | `'onhook_hero_exp_pro'`
 */
export function vipOnhookRate(data: GameData, vipLev: number, type: string): number {
  const per = vipPrivilege(data, vipLev, type, 0);
  return 1 + per / 10000;
}

/** 武将背包上限（`vip_data#2.type = hero_bag_num`，lev0 = 100） */
export function vipHeroBagNum(data: GameData, vipLev: number): number {
  return vipPrivilege(data, vipLev, 'hero_bag_num', 100);
}
