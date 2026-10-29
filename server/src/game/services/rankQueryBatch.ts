import type {GameContext} from '../types.ts';
import type {World} from '../world.ts';

type Query = (context: GameContext) => void;
interface Pending {
  context: GameContext;
  player: GameContext['session']['player'];
  generation: number;
  query: Query;
  resolve(): void;
  reject(error: unknown): void;
}
interface Batch { requests: Pending[]; timer?: NodeJS.Immediate }
const pending = new WeakMap<World, Batch>();
const MAX_PENDING = 1024;

function flush(world: World, batch: Batch): void {
  if (batch.timer) clearImmediate(batch.timer);
  pending.delete(world);
  // Only this synchronous read batch shares projections. No score survives it,
  // and the event loop cannot run growth/settlement between these readers.
  const entries = new Map<string, unknown>();
  const view: World = Object.create(world);
  view.rankEntries = ((...args: [] | ['fc'] | ['arena'] | ['runningMan']) => {
    const key = args[0] ?? 'full';
    if (!entries.has(key)) entries.set(key, Reflect.apply(world.rankEntries, world, args));
    return entries.get(key);
  }) as World['rankEntries'];
  for (const request of batch.requests) {
    const {context, player} = request;
    const current = player && world.getOnline(player.rid);
    if (!player || context.session.isClosed || context.session.player !== player || context.session.entryGeneration !== request.generation || (current && current !== context.session)) {
      request.resolve();
      continue;
    }
    try { request.query({...context, world: view}); request.resolve(); }
    catch (error) { request.reject(error); }
  }
}

/** Coalesce network read requests at the next event-loop turn; never defer writes. */
export function enqueueRankQuery(context: GameContext, query: Query): Promise<void> {
  const world = context.world;
  let batch = pending.get(world);
  if (!batch) {
    batch = {requests: []};
    pending.set(world, batch);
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
