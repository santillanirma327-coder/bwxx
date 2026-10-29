/** 业务模块接口与上下文 */
import type { Session } from './session.ts';
import type { World } from './world.ts';

export interface GameContext {
  session: Session;
  cmd: number;
  data: Record<string, unknown>;
  world: World;
  /** Network dispatch may coalesce read-only requests; direct module calls stay synchronous. */
  deferReadQueries?: boolean;
  /** 回一条 recv 协议 */
  reply(cmd: number, data?: Record<string, unknown>): void;
}

export type GameHandler = (ctx: GameContext) => void | Promise<void>;

export interface ModuleRegistrar {
  /** 注册一个 客户端->服务端 协议的处理函数 */
  on(cmd: number, handler: GameHandler): void;
}

export interface GameModule {
  /** 模块名，也是存档的 module key */
  readonly name: string;
  register(reg: ModuleRegistrar): void;
  /** 玩家进入游戏时调用（下发初始数据），可选 */
  onEnter?(ctx: GameContext): void | Promise<void>;
  /** Coalesced owning-session changes; inspect current presence after synchronous takeover completes. */
  onPresenceChanged?(world: World, rids: readonly number[]): void;
  /** Durable role identity changed; observers may project current profile without saving it. */
  onRoleProfileChanged?(world: World, rids: readonly number[]): void;
}

/** 常用错误码: 与客户端 NNetConst.errorCode 对齐（0=失败 1=成功） */
export const ErrCode = {
  fail: 0,
  success: 1,
} as const;

/** 统一的成功/失败回包辅助 */
export function ok(ctx: GameContext, cmd: number, extra: Record<string, unknown> = {}): void {
  ctx.reply(cmd, { code: ErrCode.success, ...extra });
}

export function fail(ctx: GameContext, cmd: number, msg = '', extra: Record<string, unknown> = {}): void {
  ctx.reply(cmd, { code: ErrCode.fail, msg, ...extra });
}

/** 部分协议用 res 而不是 code */
export function okRes(ctx: GameContext, cmd: number, extra: Record<string, unknown> = {}): void {
  ctx.reply(cmd, { res: ErrCode.success, ...extra });
}

export function failRes(ctx: GameContext, cmd: number, msg = '', extra: Record<string, unknown> = {}): void {
  ctx.reply(cmd, { res: ErrCode.fail, msg, ...extra });
}
