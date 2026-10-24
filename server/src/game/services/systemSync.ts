/**
 * ★★ 系统状态自动同步（通用「改了数据就推给客户端」机制）
 *
 * ## 解决的问题
 *
 * 客户端手上持有一份各系统的数据快照（背包 / 武将 / 神器 / 战法 / 布阵…）。
 * 服务端改了数据但**忘了推协议**，玩家就必须**刷新页面**才看得见 ——
 * 这正是「获得道具后背包里没有」「铜钱还是 0」这类问题的根因。
 *
 * 全项目有 50 多处直接改数据的地方，逐个加推送调用既容易漏、又难维护。
 *
 * ## 做法
 *
 * 各模块**声明**「我改了数据要推哪个协议」，由本服务统一：
 *   1. 合并同一 tick 内的多次变更（一次发奖可能同时改背包+武将+资源）
 *   2. 用 `world.getOnline(rid)` 找会话（模块不用自己拿 ctx）
 *   3. 只推在线玩家（离线时改了数据，下次登录会全量下发）
 *
 * ```ts
 * // 模块的 register() 里声明一次即可
 * registerSystemPush('hero', (session, player) =>
 *   session.send(NProto.R20000, { list: buildHeroList(player) }));
 *
 * // 任何地方改完武将数据后
 * markSystemDirty(player, 'hero');   // ← 自动合并 + 推送
 * ```
 *
 * ## 为什么用「延迟 + 合并」而不是立即推
 *
 * 一次奖励常常要改多个系统（背包加道具 + 钱包加钱 + 武将加经验），
 * 立即推会连发 3~4 个全量包，既浪费带宽又可能让客户端闪烁。
 * 用 `setTimeout(0)` 合并到本轮同步代码结束后统一推。
 */
import type { Player } from '../player.ts';
import type { Session } from '../session.ts';
import type { World } from '../world.ts';
import type { GameContext } from '../types.ts';

/** 推送函数：把某个系统的**全量**状态发给客户端 */
export type SystemPusher = (session: Session, player: Player) => void;

/** 系统名 -> 推送函数 */
const pushers = new Map<string, SystemPusher>();

/** 待推送队列：玩家 -> 脏系统集合 */
const pending = new Map<Player, Set<string>>();
let scheduled = false;

/**
 * `world` 引用 —— 由 `bootstrapSystemSync(world)` 注入。
 *
 * 各模块不会自己持有 world（它们在 `onEnter` 里才拿到 `ctx`），
 * 而改数据的地方常常没有 `ctx`（例如 `recruit.ts` 抽卡时只有 player）。
 */
let worldRef: World | null = null;

/** 启动时注入 world（`main.ts` / 模块装配处调用一次） */
export function bootstrapSystemSync(world: World): void {
  worldRef = world;
}

/**
 * 声明一个系统的推送方式。在模块的 `register()` 里调一次。
 *
 * @param system 系统名（唯一，例如 `'hero'` / `'bag'`）
 * @param push   把该系统全量状态发给客户端的函数
 */
export function registerSystemPush(system: string, push: SystemPusher): void {
  pushers.set(system, push);
}

/** 某个系统是否已声明推送（调试用） */
export function hasSystemPush(system: string): boolean {
  return pushers.has(system);
}

/** 已声明的系统列表（调试/测试用） */
export function registeredSystems(): string[] {
  return [...pushers.keys()].sort();
}

/**
 * 把 `Session` 包一个**最小的 `GameContext`**出来。
 *
 * 各模块现成的推送函数签名都是 `pushXxx(ctx: GameContext)`（因为要
 * `ctx.world.deps.data` 查配置），而自动推送这里只有 `session`。
 * 与其改十几个函数签名，不如在这里造一个够用的 ctx。
 *
 * 只填推送真正会用到的字段（`session` / `world`）；`cmd` / `data` 给默认值，
 * `reply` 给一个空实现 —— 推送函数不会用到它们。
 */
export function qctx(session: Session): GameContext {
  return {
    session,
    world: session.world,
    cmd: 0,
    data: {},
    reply: () => {
      /* 推送场景用不到回包 */
    },
  };
}

/**
 * 标记某玩家的某个系统数据已变更 → 稍后自动推送。
 *
 * 同一 tick 内对同一系统标记多次只会推一次。
 */
export function markSystemDirty(player: Player, system: string): void {
  let set = pending.get(player);
  if (!set) {
    set = new Set();
    pending.set(player, set);
  }
  set.add(system);
  if (scheduled) return;
  scheduled = true;
  /** `setTimeout(0)` = 当前同步代码跑完再推，天然实现合并 */
  setTimeout(flushSystemPush, 0);
}

/** 立即推送（不等合并）—— 用在需要「马上就见」的场景，例如打开面板 */
export function flushSystemPushNow(player: Player, systems?: string[]): void {
  const world = worldRef;
  if (!world) return;
  const session = world.getOnline(player.rid);
  if (!session) return;
  const list = systems ?? [...(pending.get(player) ?? [])];
  for (const sys of list) {
    const fn = pushers.get(sys);
    if (!fn) continue;
    try {
      fn(session, player);
    } catch {
      /* 单个系统推送失败不影响其它 */
    }
  }
  pending.delete(player);
}

function flushSystemPush(): void {
  scheduled = false;
  const snapshot = [...pending.entries()];
  pending.clear();
  const world = worldRef;
  if (!world) return;
  for (const [player, systems] of snapshot) {
    /** 只推在线玩家 */
    const session = world.getOnline(player.rid);
    if (!session) continue;
    for (const sys of systems) {
      const fn = pushers.get(sys);
      if (!fn) continue;
      try {
        fn(session, player);
      } catch (err) {
        /**
         * ★ 推送失败**不能影响业务**（数据已经改了），
         *   但要留日志 —— 否则又是一个「静默不同步」的坑。
         */
        world.log.warn(`系统推送失败 system=${sys} rid=${player.rid}: ${String(err)}`);
      }
    }
  }
}
