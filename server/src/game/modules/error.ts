/**
 * 错误码推送通道（MIGRATE-3.1，移植 Python `errcode.push_shop_error`）。
 *
 *   R12199 {code} —— 商店/通用错误：客户端 `ShopCtrl.on12199` → 弹 error_code_data 文案
 *   R17099 {code} —— 背包通用错误：客户端 `scmd17099` 同样弹文案
 *
 * 码的定义与校验在 `core/errorCode.ts`；这里只负责「校验 + 回退 + 发包」。
 * code <= 0 不发送（对齐 Python：0 不是合法提示，客户端会显示「未知错误」）。
 */
import type { GameContext } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { ErrorCode, sanitizeErrorCode, currencyShortCode } from '../../core/errorCode.ts';

function push(ctx: GameContext, cmd: number, code: number): void {
  const n = Math.trunc(Number(code) || 0);
  if (n <= 0) return;
  const data = ctx.world.deps.data;
  ctx.session.send(cmd, { code: sanitizeErrorCode(data, n) });
}

/** 商店/通用错误提示（R12199），客户端弹 error_code_data[code] 文案 */
export function sendError(ctx: GameContext, code: number): void {
  push(ctx, NProto.R12199, code);
}

/** 背包通用错误提示（R17099） */
export function sendBagError(ctx: GameContext, code: number): void {
  push(ctx, NProto.R17099, code);
}

/** 货币不足：按 label 查「XX不足」码（未映射回退「物品数量不足」） */
export function sendCurrencyShort(ctx: GameContext, label: string): void {
  sendError(ctx, currencyShortCode(label, ctx.world.deps.data));
}

/* ------------------------- 便捷函数 ------------------------- */

export function sendLevelShort(ctx: GameContext): void {
  sendError(ctx, ErrorCode.LEVEL_SHORT);
}

export function sendVipShort(ctx: GameContext): void {
  sendError(ctx, ErrorCode.VIP_SHORT);
}

export function sendCountShort(ctx: GameContext): void {
  sendError(ctx, ErrorCode.COUNT_SHORT);
}

export function sendLimitReached(ctx: GameContext): void {
  sendError(ctx, ErrorCode.LIMIT_REACHED);
}

export function sendItemMissing(ctx: GameContext): void {
  sendError(ctx, ErrorCode.ITEM_MISSING);
}

export function sendItemShort(ctx: GameContext): void {
  sendError(ctx, ErrorCode.ITEM_SHORT);
}

export function sendBagFull(ctx: GameContext): void {
  sendError(ctx, ErrorCode.BAG_FULL);
}

export function sendBadParam(ctx: GameContext): void {
  sendError(ctx, ErrorCode.BAD_PARAM);
}
