/** Detached module reads for derived-attribute previews. No save, dirty marker or side effect reaches the real player. */
import type { Player } from '../player.ts';

export function previewPlayer(player: Player, overrides?: Record<string, unknown>, batchModules?: readonly string[]): Player {
  const values = new Map<string, unknown>(overrides === undefined ? [] : Object.entries(structuredClone(overrides)));
  let batch: Map<string, unknown> | undefined;
  const view = Object.create(player);
  const read = (key: string) => {
    if (!values.has(key)) {
      // Only explicitly selected synchronous projections batch reads. The batch
      // dies with this view; next request queries missing modules again.
      if (!batch && batchModules?.includes(key)) batch = player.readMany(batchModules.filter(name => !values.has(name)));
      const value = batch?.has(key) ? batch.get(key) : player.read(key);
      // Missing modules have no mutable data to clone. Cache absence only in this
      // detached view; a new request must observe modules created since this read.
      values.set(key, value === undefined ? undefined : structuredClone(value));
    }
    return values.get(key);
  };
  Object.defineProperty(view, 'row', { value: structuredClone(player.row) });
  view.read = read;
  view.peek = read;
  // Never inherit the real Player's cache-reading method into a detached view.
  view.readMany = (keys: readonly string[]) => new Map([...new Set(keys)].map(key => [key, read(key)]));
  view.get = (key: string, factory: () => unknown) => {
    const value = read(key);
    if (value !== undefined) return value;
    const fresh = factory();
    values.set(key, fresh);
    return fresh;
  };
  view.set = (key: string, value: unknown) => values.set(key, structuredClone(value));
  view.markDirty = () => {};
  view.afterCommit = () => {};
  view.flush = () => { throw Error('Attribute previews cannot save'); };
  // Inherited saveAll would dirty the source cache before reaching flush;
  // inherited updateRole writes directly to the authoritative repository.
  view.saveAll = view.flush;
  view.updateRole = () => { throw Error('Attribute previews cannot update roles'); };
  view.commitMutation = () => { throw Error('Attribute previews cannot transact'); };
  return view;
}
