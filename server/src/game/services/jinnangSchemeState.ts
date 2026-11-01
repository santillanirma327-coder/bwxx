import type { GameContext } from '../types.ts';
import { previewPlayer } from './previewPlayer.ts';
import { assertJinnangState, JinnangStateError } from './jinnangState.ts';
import { SchemeError, schemeState } from './jinnangSchemes.ts';
/** Cache remains authoritative for pending changes; unreadable existing rows are not absence. */
export function schemeQueryPlayer(ctx: GameContext) {
    const p = ctx.session.player!, keys = ['hero', 'bag', 'jinnangSchemes'], values = p.readMany(keys);
    const missing = keys.filter(key => values.get(key) === undefined);
    if (missing.length) {
        const present = new Set(ctx.world.deps.repo.listModules(p.rid));
        if (missing.some(key => present.has(key)))
            throw new SchemeError('方案相关持久存档无法读取');
    }
    return previewPlayer(p, Object.fromEntries(values));
}
/** Validate both durable records and the current pending view before any preset mutation. */
export function assertSchemeWriteState(ctx: GameContext): void {
    const p = ctx.session.player!, data = ctx.world.deps.data, repo = ctx.world.deps.repo;
    try {
        assertJinnangState(ctx, [12906, 12908, 12909, 12911].includes(ctx.cmd) ? ['hero', 'bag', 'wallet'] : ['hero', 'bag']);
    }
    catch (error) {
        if (error instanceof JinnangStateError)
            throw new SchemeError(error.message);
        throw error;
    }
    const raw = repo.loadModule<unknown>(p.rid, 'jinnangSchemes', undefined);
    if (raw === undefined && repo.listModules(p.rid).includes('jinnangSchemes'))
        throw new SchemeError('方案持久存档无法读取');
    schemeState(data, previewPlayer(p, { jinnangSchemes: raw }));
    schemeState(data, previewPlayer(p));
}
