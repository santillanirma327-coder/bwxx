/**
 * ★★★ **每日/每周重置的统一时间口径**（2026-10-05 新增）。
 *
 * ## 为什么要有这个文件
 * 客户端所有"每日重置"文案写的都是「**每日0点重置**」（`guild_data#cfg`、
 * `dungeon_data`、擂台、军团副本…），而服务端原来有 **6 处**用了
 * `new Date().toISOString().slice(0, 10)` —— **`toISOString()` 永远是 UTC**。
 *
 * 服务器跑在 UTC+8（中国）时，UTC 日期要到**北京时间早上 8:00** 才翻篇，
 * 于是 **每天 0:00~8:00 这段时间所有"跨天重置"都不会发生**：
 *
 * | 受影响 | 文件 | 用户能感觉到的现象 |
 * |---|---|---|
 * | 军团副本次数 | `guild.ts` | 「免费次数和可购买次数也应该重置」 |
 * | **军团 BOSS** | `boss.ts:128` | 「大家都是 0、无法打」 |
 * | **商店刷新** | `shop.ts:97` | 「商店里的东西都是乱七八糟的」 |
 * | 日常任务 | `dailyTask.ts:119` | 任务进度不刷新 |
 * | 排行榜 | `rank.ts:117/227` | 榜单日期错位 |
 *
 * 同类问题在同一份代码里出现 6 次，所以抽成共用工具，**以后一律走这里**。
 *
 * ## 用法
 * ```ts
 * import { todayStr, todayNum, weekKey } from '../services/time.ts';
 *
 * // 跨天就把存档里的 day 更新掉，然后做重置
 * if (save.day !== todayStr()) { save.day = todayStr(); …重置… }
 * ```
 *
 * ⚠️ **绝对不要**再用 `toISOString()` 取"今天是几号" ——
 *    它只适合做"绝对时间戳"（例如日志里的 ISO 时间），不适合做"自然日"判断。
 */

/** 补零 */
function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 今天（**服务器本地时区**）的 `YYYY-MM-DD`。
 *
 * 这是"自然日"的标准口径，等价于玩家手机上看到的日期。
 */
export function todayStr(now?: number): string {
  const d = now === undefined ? new Date() : new Date(now * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 今天（**本地时区**）的 `YYYYMMDD` 数字形式。
 *
 * 有些老存档字段（例如军团祭祀 `fete.day`）存的是数字，配套提供。
 */
export function todayNum(now?: number): number {
  const d = now === undefined ? new Date() : new Date(now * 1000);
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

/**
 * 本周标识 `YYYY-Www`（**周一为一周之首**，本地时区）。
 *
 * 用途：擂台那排宝箱是**周奖励**（`arena_data#targetreward` = 10/20/35/…/120 次），
 * 累计与重置都必须按周走。
 */
export function weekKey(now?: number): string {
  const d = now === undefined ? new Date() : new Date(now * 1000);
  /** 退到本周一（`getDay()` 里周日是 0，得当成 7） */
  const dow = d.getDay() === 0 ? 7 : d.getDay();
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (dow - 1));
  const jan1 = new Date(monday.getFullYear(), 0, 1);
  const week = Math.ceil(((monday.getTime() - jan1.getTime()) / 86400000 + jan1.getDay() + 1) / 7);
  return `${monday.getFullYear()}-W${pad(week)}`;
}

/** 现在是否是新的一天（用于"上次记录的日子"对比） */
export function isNewDay(lastDay: string | undefined, now?: number): boolean {
  return lastDay !== todayStr(now);
}

/**
 * ★★★ **本地时区下"今天 0 点"的 Unix 秒**（2026-10-05 新增）。
 *
 * ## 为什么要它（军团 BOSS 的活动时段）
 * `boss.ts` 原来这么算"当天 0 点"：
 * ```ts
 * const dayStart = Math.floor(now / 86400) * 86400;   // ❌ 这是 **UTC** 0 点
 * challenge_stime: dayStart + cfg.bossStartTime      // 配置是 28800 = 08:00
 * ```
 * 服务器在 UTC+8 时，`dayStart` 比本地 0 点**早了 8 小时**，
 * 于是「08:00~14:00 挑战 / 14:00~20:00 抢夺」在玩家眼里变成
 * **16:00~22:00 / 22:00~次日 04:00** —— 白天上线一律被客户端拦下：
 * > 「每天08:00-14:00为军团boss挑战阶段」
 * 用户实测反馈：「**军团boss……大家都是 0？然后无法打也没办法抢夺**」。
 *
 * `Math.floor(now / 86400) * 86400` 这种"用纪元天数取整"的写法
 * **永远是 UTC 边界**，判断"自然日"时一律不能用。
 */
export function dayStartTs(now?: number): number {
  const d = now === undefined ? new Date() : new Date(now * 1000);
  /** 用本地年月日构造 0 点，让 `Date` 自己处理时区与夏令时 */
  return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000);
}

/**
 * ★★ **本地时区的"第几天"序号**（从 1970-01-01 本地时间为准，整数）。
 *
 * 用途：需要"每 N 天一轮"的玩法（例：`adventure.ts` 游历天下「每 2 天开启一轮」）。
 *
 * 原来 `adventure.ts` 写的是 `Math.floor(now / 86400 / 2)` —— 同样是 **UTC 纪元天数**，
 * 轮次切换点落在**北京时间 8:00**（用户看到的是"说好的 0 点重置没发生"）。
 * 这里改成"先取本地 0 点，再除以一天"，边界就落在本地 0 点。
 */
export function dayNumber(now?: number): number {
  return Math.floor(dayStartTs(now) / 86400);
}

/**
 * ★★ **以"每 `periodDays` 天"为周期的轮次号**（本地 0 点为边界）。
 *
 * `periodDays` 必须 ≥ 1（传 0/负数会被夹到 1，避免除零）。
 */
export function periodIndex(periodDays: number, now?: number): number {
  const n = Math.max(1, Math.floor(periodDays) || 1);
  return Math.floor(dayNumber(now) / n);
}

/**
 * ★★ **当前周期的结束时刻（Unix 秒，本地 0 点为边界）**。
 *
 * 与 `periodIndex()` 配套：客户端要显示"本轮剩余时间"时给这个。
 */
export function periodEndTs(periodDays: number, now?: number): number {
  const n = Math.max(1, Math.floor(periodDays) || 1);
  const idx = periodIndex(n, now);
  const startDay = (idx + 1) * n;
  /** 先把"目标那天的本地 0 点"还原出来，再交给 Date 处理时区 */
  const base = dayStartTs(now) - dayNumber(now) * 86400;
  return base + startDay * 86400;
}
