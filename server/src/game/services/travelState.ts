import type { GameContext } from '../types.ts';
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown, min = 0, max = 0x7fffffff) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
export class TravelStateError extends Error {}
function assertTravel(raw: Record<string, any>): void {
  const fail = () => { throw new TravelStateError('游历进度存档异常'); };
  if (!Array.isArray(raw.events) || !Array.isArray(raw.finished) || !integer(raw.seq, 1)
    || raw.freeUsed !== undefined && !integer(raw.freeUsed, 0, 2)
    || !integer(raw.lastRefresh) || raw.finished.some((id: unknown) => !integer(id, 1))) fail();
  if (raw.day !== undefined && raw.day !== '') {
    if (typeof raw.day !== 'string' || !/^\d{4}-\d{1,2}-\d{1,2}$/.test(raw.day)) fail();
    const [year, month, day] = raw.day.split('-').map(Number), expected = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const stamp = Date.parse(expected + 'T00:00:00Z');
    if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== expected) fail();
  }
  const ids = new Set<number>();
  for (const e of raw.events) {
    if (!object(e) || !integer(e.id, 1) || ids.has(e.id) || e.id >= raw.seq || !integer(e.base_id, 1) || !integer(e.rare_id, 1, 6)
      || !Array.isArray(e.hero_ids) || e.hero_ids.some((id: unknown) => !integer(id, 1)) || new Set(e.hero_ids).size !== e.hero_ids.length
      || e.accept_time !== undefined && !integer(e.accept_time) || !integer(e.finish_time) || typeof e.done !== 'boolean'
      || e.cond_ids !== undefined && (!Array.isArray(e.cond_ids) || e.cond_ids.some((id: unknown) => !integer(id, 1)))) fail();
    ids.add(e.id);
  }
}
/** Read-only consumers validate the complete event ledger instead of treating malformed history as zero. */
export function assertTravelProgressSave(raw:unknown):void {
  if(raw===undefined)return;
  if(!object(raw))throw new TravelStateError('游历进度存档异常');
  assertTravel(raw);
  const done=new Set(raw.finished);
  if(done.size!==raw.finished.length||raw.finished.some((id:number)=>id>=raw.seq)||raw.events.some((e:any)=>done.has(e.id)))throw new TravelStateError('游历完成历史异常');
}
/** Check the actual command's durable and pending dependencies without normalizing either. */
export function assertTravelState(ctx: GameContext, modules?: readonly ('travel' | 'wallet' | 'hero' | 'bag')[]): void {
  const p = ctx.session.player!, repo = ctx.world.deps.repo;
  const keys = modules ?? ['travel', 'wallet', ...(ctx.cmd === 30202 ? ['hero'] : []), ...([30203, 30204, 30205].includes(ctx.cmd) ? ['bag'] : [])];
  const present = new Set(repo.listModules(p.rid));
  for (const durable of [true, false]) for (const key of keys) {
    const raw = durable ? repo.loadModule<unknown>(p.rid, key, undefined) : p.read<unknown>(key);
    if (durable && raw === undefined && present.has(key)) throw new TravelStateError('游历相关持久存档无法读取');
    if (raw === undefined) continue;
    if (!object(raw)) throw new TravelStateError('游历相关存档异常');
    if (key === 'travel') assertTravel(raw);
    if (key === 'wallet' && (!object(raw.res) || Object.values(raw.res).some(v => !integer(v, 0, Number.MAX_SAFE_INTEGER)))) throw new TravelStateError('资源存档异常');
    if (key === 'hero' && (!Array.isArray(raw.heroes) || raw.heroes.some((h: unknown) => !object(h) || !integer(h.id, 1) || !integer(h.base_id, 1) || !integer(h.star)))) throw new TravelStateError('武将存档异常');
    if (key === 'bag' && (!Array.isArray(raw.items) || !integer(raw.next_id, 1) || raw.items.some((e: unknown) => !object(e) || !integer(e.id, 1) || !integer(e.base_id, 1) || !integer(e.num, 1, 0xffffffff)))) throw new TravelStateError('背包存档异常');
  }
}
