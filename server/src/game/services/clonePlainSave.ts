import { types } from 'node:util';

const nativeFallback = Symbol('native clone required');

/** Clone plain save graphs without serialization; exotic data keeps native semantics. */
export function clonePlainSave<T>(source: T): T {
  const seen = new Map<object, object>();
  const copy = (value: unknown, depth: number): unknown => {
    const kind = typeof value;
    if (kind === 'function' || kind === 'symbol') throw nativeFallback;
    if (value === null || kind !== 'object') return value;
    const object = value as object;
    if (types.isProxy(object)) throw nativeFallback;
    if (seen.has(object)) return seen.get(object);
    if (depth > 64) throw nativeFallback;
    const prototype = Object.getPrototypeOf(object), array = Array.isArray(object);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) throw nativeFallback;
    const result: Record<string, unknown> | unknown[] = array ? new Array((value as unknown[]).length) : {};
    seen.set(object, result);
    for (const key of Object.keys(object)) {
      // Never invoke a getter before falling back: it may mutate later fields.
      const property = Object.getOwnPropertyDescriptor(object, key)!;
      if (!('value' in property) || key === '__proto__') throw nativeFallback;
      (result as Record<string, unknown>)[key] = copy(property.value, depth + 1);
    }
    return result;
  };
  try {
    return copy(source, 0) as T;
  } catch (error) {
    if (error !== nativeFallback) throw error;
    // Restart from the root to preserve aliases and getter side-effect order.
    return structuredClone(source);
  }
}
