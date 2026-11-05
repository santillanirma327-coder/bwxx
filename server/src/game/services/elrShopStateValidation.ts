import type {Player} from '../player.ts';
import {assertElrGateSave} from './elrGateStateValidation.ts';
import {assertElrResourceSave} from './elrResourceStateValidation.ts';
import {assertElrGridSave} from './elrGridStateValidation.ts';

type Save = {layer?: number; money?: number; shop?: Record<string,number>};
function fail(): never { throw Error('幻境商店存档异常，请联系管理员修复'); }
function count(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= 0x7fffffff;
}
/** Existing reset operations keep shop purchases; retired safe shop IDs remain evidence. */
export function assertElrShopSave(raw: unknown, previous?: unknown): void {
  assertElrGridSave(raw,previous);
  assertElrResourceSave(raw,previous);
  assertElrGateSave(raw,previous);
  for (const value of [raw,previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const save = value as Save;
    if ((save.layer !== undefined && !count(save.layer,1)) || (save.money !== undefined && !count(save.money))) fail();
    if (save.shop !== undefined) {
      if (!save.shop || typeof save.shop !== 'object' || Array.isArray(save.shop)) return fail();
      for (const [id,amount] of Object.entries(save.shop))
        if (!/^[1-9]\d*$/.test(id) || !count(Number(id),1) || !count(amount)) fail();
    }
  }
  const before = previous as Save | undefined, after = raw as Save | undefined;
  if (before?.shop && Object.entries(before.shop).some(([id,amount])=>(after?.shop?.[id] ?? 0)<amount)) fail();
}

export function assertElrShopState(player: Player): void {
  player.repo.setModuleValidator('elr',assertElrShopSave);
  const durable = player.repo.loadModule<unknown>(player.rid,'elr',undefined);
  if (durable === undefined && player.repo.listModules(player.rid).includes('elr')) fail();
  assertElrShopSave(durable);
  assertElrShopSave(player.read('elr'),durable);
}
