/** Detached module reads for derived-attribute previews. No save, dirty marker or side effect reaches the real player. */
import type { Player } from '../player.ts';

export function previewPlayer(player: Player, overrides?: Record<string, unknown>): Player {
  const values = new Map<string, unknown>(overrides === undefined ? [] : Object.entries(structuredClone(overrides)));
  const view = Object.create(player);
  const read = (key: string) => {
    if (!values.has(key)) {
      const value = player.read(key);
      // Missing modules have no mutable data to clone. Cache absence only in this
      // detached view; a new request must observe modules created since this read.
      values.set(key, value === undefined ? undefined : structuredClone(value));
    }
    return values.get(key);
  };
  Object.defineProperty(view, 'row', { value: structuredClone(player.row) });
  view.read = read;
  view.peek = read;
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
