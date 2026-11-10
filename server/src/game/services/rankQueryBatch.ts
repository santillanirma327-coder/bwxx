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
interface Batch { kind: Kind; requests: Pending[]; timer?: NodeJS.Immediate }
const pending = new WeakMap<World, Partial<Record<Kind, Batch>>>();
const MAX_PENDING = 1024;

function flush(world: World, batch: Batch): void {
  if (batch.timer) clearImmediate(batch.timer);
  const groups = pending.get(world);
  if (groups) {delete groups[batch.kind]; if (!groups.rank && !groups.titles) pending.delete(world);}
  // Only this synchronous read batch shares projections. No score survives it,
  // and the event loop cannot run growth/settlement between these readers.
  const entries = new Map<string, unknown>();
  const view: World = batch.kind === 'rank' ? Object.create(world) : world;
  if (batch.kind === 'rank') view.rankEntries = ((...args: [] | ['profile'] | ['fc'] | ['arena'] | ['campaign'] | ['trial'] | ['runningMan'] | ['yanshan']) => {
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
  // Title-list queries already reconcile ownership. Coalesce that existing
  // work into one atomic transaction, suppressing duplicate list replies.
  if (batch.kind === 'titles' && active.length && !settleRankTitles(world, active.map(r => r.player!), undefined,
    new Set(active.map(r => r.context.session)))) {
    active.forEach(request => request.resolve()); return;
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

function enqueue(context: GameContext, query: Query, kind: Kind): Promise<void> {
  const world = context.world;
  let groups = pending.get(world);
  if (!groups) {groups = {}; pending.set(world, groups);}
  let batch = groups[kind];
  if (!batch) {
    batch = {kind, requests: []};
    groups[kind] = batch;
    const current = batch;
    batch.timer = setImmediate(() => flush(world, current));
  }
  const current = batch;
  const result = new Promise<void>((resolve, reject) => {
    current.requests.push({context: {...context, data: {...context.data}}, player: context.session.player, generation: context.session.entryGeneration, query, resolve, reject});
  });
  if (current.requests.length >= MAX_PENDING) flush(world, current);
  return result;
}
