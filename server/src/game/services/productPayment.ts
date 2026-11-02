import type { Player } from '../player.ts';
import { costRes } from './wallet.ts';
import { RES_ATTR } from './attrs.ts';
import { WelfarePurchaseError } from './welfareState.ts';

/** All twelve ordinary charge_data rows have gold / price = 10; bonuses are rewards. */
export const PRODUCT_GOLD_PER_YUAN = 10;

export function productGoldCost(price: number, quantity = 1): number {
  const cost = price * PRODUCT_GOLD_PER_YUAN * quantity;
  if (!Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0
    || !Number.isSafeInteger(cost) || cost <= 0 || cost > 0xffffffff)
    throw new WelfarePurchaseError('商品元宝价格或数量异常');
  return cost;
}

/** Debit the full price before granting any rebate, inside the caller's player transaction. */
export function payProductGold(player: Player, price: number, quantity = 1): number {
  const cost = productGoldCost(price, quantity);
  const balance = player.read<{res?: Record<string, unknown>}>('wallet')?.res?.[String(RES_ATTR.gold)] ?? 0;
  if (typeof balance !== 'number' || !Number.isSafeInteger(balance) || balance < 0 || balance > 0xffffffff)
    throw new WelfarePurchaseError('元宝余额异常或超出上限');
  if (!costRes(player, RES_ATTR.gold, cost)) throw new WelfarePurchaseError(`元宝不足（需${cost}元宝）`);
  return cost;
}
