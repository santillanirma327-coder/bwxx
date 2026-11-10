import type {GameContext} from '../types.ts';
import type {World} from '../world.ts';
import {settleRankTitles} from './rankTitles.ts';

type Query = (context: GameContext) => void;
interface Pending {
  context: GameContext;
  player: GameContext['session']['player'];
  generation: number;
  query: Query;
  resolve(): void;
  reject(error: unknown): void;
}
type Kind = 'rank' | 'titles';
interface Batch { kind: Kind; requests: Pending[]; timer?: NodeJS.Immediate | NodeJS.Timeout; cancelTimer?(): void; worldSettlement?: boolean }
const pending = new WeakMap<World, Partial<Record<Kind, Batch>>>();
const MAX_PENDING = 1024;

function flush(world: World, batch: Batch): void {
  batch.cancelTimer?.();
  const groups = pending.get(world);
  if (groups) {delete groups[batch.kind]; if (!groups.rank && !groups.titles) pending.delete(world);}
  // Only this synchronous read batch shares projections. No score survives it,
  // and the event loop cannot run growth/settlement between these readers.
  const entries = new Map<string, unknown>();
  const view: World = batch.kind === 'rank' ? Object.create(world) : world;
  if (batch.kind === 'rank') view.rankEntries = ((...args: [] | ['profile'] | ['fc'] | ['arena'] | ['campaign'] | ['trial'] | ['hardTower'] | ['country'] | ['runningMan'] | ['yanshan']) => {
    const key = args[0] ?? 'full';
    if (!entries.has(key)) entries.set(key, Reflect.apply(world.rankEntries, world, args));
    return entries.get(key);
  }) as World['rankEntries'];
  const active: Pending[] = [];
  for (const request of batch.requests) {
    const {context, player} = request;
    const current = player && world.getOnline(player.rid);
    if (!player || context.session.isClosed || context.session.player !== player || context.session.entryGeneration !== request.generation || (current && current !== context.session)) {
      request.resolve();
      continue;
    }
    active.push(request);
  }
  // World invalidation and querying sessions share this one transaction. Remove
  // the batch first so grants can still queue a fresh post-attribute settlement.
  if (batch.kind === 'titles' && (active.length || batch.worldSettlement)) {
    const focus = new Set(active.map(r => r.player!));
    if (batch.worldSettlement) for (const session of world.onlineByRid.values()) {
      if (!session.isClosed && session.player) focus.add(session.player);
    }
    const recipients = new Set(active.map(r => r.context.session));
    let settled = settleRankTitles(world, [...focus], undefined, recipients);
    // The old world timer and query batch failed independently. A failed
    // nonrequester's renewal must not suppress an otherwise healthy query.
    if (!settled && batch.worldSettlement && active.length)
      settled = settleRankTitles(world, active.map(r => r.player!), undefined, recipients);
    if (!settled) {
      active.forEach(request => request.resolve()); return;
    }
  }
  for (const request of active) {
    const {context} = request;
    try { request.query({...context, world: view}); request.resolve(); }
    catch (error) { request.reject(error); }
  }
}

/** Coalesce network read requests at the next event-loop turn; never defer writes. */
export function enqueueRankQuery(context: GameContext, query: Query): Promise<void> {
  return enqueue(context, query, 'rank');
}

export function enqueueTitleQuery(context: GameContext, query: Query): Promise<void> {
  return enqueue(context, query, 'titles');
}

/** Reconcile the original online focus together with any queued network lists. */
export function enqueueWorldTitleSettlement(world: World): void {
  const batch = batchFor(world, 'titles', true);
  batch.worldSettlement = true;
  if (!batch.requests.length) batch.timer?.unref();
}

/** Shutdown must resolve abandoned readers and leave no deferred title writes. */
export function cancelTitleSettlement(world: World): void {
  const groups = pending.get(world), batch = groups?.titles;
  if (!groups || !batch) return;
  batch.cancelTimer?.();
  delete groups.titles;
  if (!groups.rank) pending.delete(world);
  for (const request of batch.requests) request.resolve();
}

function batchFor(world: World, kind: Kind, worldSettlement = false): Batch {
  let groups = pending.get(world);
  if (!groups) {groups = {}; pending.set(world, groups);}
  let batch = groups[kind];
  if (!batch) {
    batch = {kind, requests: []};
    groups[kind] = batch;
    const current = batch;
    if (worldSettlement) {
      // Preserve the original system timer, including prompt post-grant work
      // when no network read references an immediate in the next event-loop turn.
      const timer = setTimeout(() => flush(world, current), 0);
      batch.timer = timer; batch.cancelTimer = () => clearTimeout(timer);
    } else {
      const timer = setImmediate(() => flush(world, current));
      batch.timer = timer; batch.cancelTimer = () => clearImmediate(timer);
    }
  }
  return batch;
}

function enqueue(context: GameContext, query: Query, kind: Kind): Promise<void> {
  const world = context.world, current = batchFor(world, kind);
  // A system-only batch is unreferenced; an awaited network read must keep it alive.
  current.timer?.ref();
  const result = new Promise<void>((resolve, reject) => {
    current.requests.push({context: {...context, data: {...context.data}}, player: context.session.player, generation: context.session.entryGeneration, query, resolve, reject});
  });
  if (current.requests.length >= MAX_PENDING) flush(world, current);
  return result;
}
