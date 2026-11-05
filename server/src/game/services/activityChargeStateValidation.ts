import type {Player} from '../player.ts';

function fail(): never { throw Error('累计充值天数存档异常，请联系管理员修复'); }
function count(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= 0x7fffffff;
}
function day(value: unknown): value is string {
  if (value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const stamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === value;
}
type Charge = {cycle: number; days: number; last: string; his: number[]};
/** Historical login claims seed only the first charge cycle; keep the migration evidence. */
export function assertLegacyLoginActivitySave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const login = (value as {login?: Omit<Charge,'cycle'>}).login;
    if (login !== undefined && (!login || typeof login !== 'object' || Array.isArray(login) || !count(login.days)
      || !day(login.last) || !Array.isArray(login.his) || !login.his.every(id=>count(id,1)))) fail();
  }
  const before = (previous as {login?: Omit<Charge,'cycle'>} | undefined)?.login;
  const after = (raw as {login?: Omit<Charge,'cycle'>} | undefined)?.login;
  if (before && ((after?.days ?? 0) < before.days || (after?.last ?? '') < before.last || before.his.some(id=>!after?.his.includes(id)))) fail();
}
/** Only a new charge cycle may reset that cycle's qualifying days and claimed tiers. */
export function assertChargeActivitySave(raw: unknown, previous?: unknown): void {
  assertLegacyLoginActivitySave(raw, previous);
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const charge = (value as {charge?: Partial<Charge>}).charge;
    if (charge !== undefined && (!charge || typeof charge !== 'object' || Array.isArray(charge) || !count(charge.cycle,1)
      || !count(charge.days) || !day(charge.last) || !Array.isArray(charge.his) || !charge.his.every(id=>count(id,1)))) fail();
  }
  const before = (previous as {charge?: Charge} | undefined)?.charge;
  if (!before) return;
  const after = (raw as {charge?: Charge} | undefined)?.charge;
  if (!after || after.cycle < before.cycle || after.last < before.last) return fail();
  if (after.cycle === before.cycle && (after.days < before.days || before.his.some(id=>!after.his.includes(id)))) fail();
}

export function assertChargeAuthority(player: Player): void {
  const durable = player.repo.loadModule<unknown>(player.rid,'activity',undefined);
  if (durable === undefined && player.repo.listModules(player.rid).includes('activity')) fail();
  assertChargeActivitySave(durable);
  assertChargeActivitySave(player.read('activity'),durable);
}

/**
 * Minimal validator installed when a Player is created. Legacy activity
 * records may intentionally omit unrelated child modules; the ownership
 * guard must still protect login/charge evidence without forcing those old
 * partial shapes to be materialized before their feature is used.
 */
export function assertActivitySourceSave(raw: unknown, previous?: unknown): void {
  assertLegacyLoginActivitySave(raw, previous);
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const charge = (value as {charge?: Partial<Charge>}).charge;
    if (charge !== undefined && (!charge || typeof charge !== 'object' || Array.isArray(charge) || !count(charge.cycle, 1)
      || !count(charge.days) || !day(charge.last) || !Array.isArray(charge.his) || !charge.his.every(id => count(id, 1)))) fail();
  }
  const before = (previous as {charge?: Charge} | undefined)?.charge;
  if (!before) return;
  const after = (raw as {charge?: Charge} | undefined)?.charge;
  if (!after || after.cycle < before.cycle || after.last < before.last) return fail();
  if (after.cycle === before.cycle && (after.days < before.days || before.his.some(id => !after.his.includes(id)))) fail();
}
