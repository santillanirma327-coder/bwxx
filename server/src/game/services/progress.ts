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
  return endlessFloorsFromSave(peekSave<DungeonLike>(player, 'dungeon'));
}

/** Scalar-only projection: never normalize or expose the source history. */
export function endlessFloorsFromSave(save: DungeonLike | undefined): number {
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

/** Kept for existing callers; the role row is the shared VIP authority. */
export {vipAchAttr} from './vipAttributes.ts';
