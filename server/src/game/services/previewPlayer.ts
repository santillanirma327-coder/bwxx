/** Detached module reads for derived-attribute previews. No save, dirty marker or side effect reaches the real player. */
import type { Player } from '../player.ts';
import { types } from 'node:util';
import { clonePlainSave } from './clonePlainSave.ts';

/** SQLite rows contain scalars. Keep structuredClone semantics for extensions. */
function cloneRow(row: Player['row']): Player['row'] {
  if (row === null || typeof row !== 'object' || types.isProxy(row)) return structuredClone(row);
  const prototype = Object.getPrototypeOf(row);
  if (prototype !== Object.prototype && prototype !== null) return structuredClone(row);
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(row)) {
    // Inspect descriptors without running getters before the native fallback.
    const property = Object.getOwnPropertyDescriptor(row, key)!;
    if (!('value' in property) || key === '__proto__') return structuredClone(row);
    const value = property.value, kind = typeof value;
    if (value !== null && (kind === 'object' || kind === 'function' || kind === 'symbol')) return structuredClone(row);
    result[key] = value;
  }
  return result as unknown as Player['row'];
}

export function previewPlayer(player: Player, overrides?: Record<string, unknown>, batchModules?: readonly string[], batchTrigger?: string): Player {
  const values = new Map<string, unknown>(overrides === undefined ? [] : Object.entries(structuredClone(overrides)));
  let batch: Map<string, unknown> | undefined;
  const view = Object.create(player);
  const read = (key: string) => {
    if (!values.has(key)) {
      // Only explicitly selected synchronous projections batch reads. The batch
      // dies with this view; next request queries missing modules again.
      if (!batch && batchModules && (batchModules.includes(key) || key === batchTrigger)) {
        // Include a dependency only when it is actually requested. A different
        // first batch reader must not pull an unused dependency into the view.
        const modules = key === batchTrigger && !batchModules.includes(key) ? [key, ...batchModules] : batchModules;
        batch = player.readMany(modules.filter(name => !values.has(name)));
      }
      const value = batch?.has(key) ? batch.get(key) : player.read(key);
      // Missing modules have no mutable data to clone. Cache absence only in this
      // detached view; a new request must observe modules created since this read.
      values.set(key, value === undefined ? undefined : key === 'dungeon' || key === 'hero' ? clonePlainSave(value) : structuredClone(value));
    }
    return values.get(key);
  };
  Object.defineProperty(view, 'row', { value: cloneRow(player.row) });
  view.read = read;
  view.peek = read;
  // Derived previews validate their detached snapshot without another SQL read
  // or installing a save validator on the authoritative repository. Reward
  // eligibility callers must validate their real sources before creating a view.
  view.readValidated = (key: string, validate: (value: unknown) => void) => {
    const value = read(key); validate(value); return value;
  };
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
