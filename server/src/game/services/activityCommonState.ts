import type { GameContext } from '../types.ts';
import {assertActivityDrawSave} from './activityDrawStateValidation.ts';
import {assertConsumeActivitySave} from './activityConsumeStateValidation.ts';
import {assertUpLevelActivitySave} from './activityUpLevelStateValidation.ts';
import {assertChargeActivitySave} from './activityChargeStateValidation.ts';
import {assertWeekendActivitySave} from './activityWeekendStateValidation.ts';
/** Validate the existing common-activity fields without repairing shared draw state. */
export class ActivityCommonSaveError extends Error {
}
function object(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
function count(value: unknown, minimum = 0): boolean {
    return Number.isSafeInteger(value) && Number(value) >= minimum && Number(value) <= 0x7fffffff;
}
function ids(value: unknown): boolean {
    return Array.isArray(value) && value.every(id => count(id, 1));
}
function day(value: unknown): boolean {
    if (value === '')
        return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const stamp = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value;
}
export function assertCommonActivitySave(raw: unknown): void {
    if (raw === undefined)
        return;
    if (!object(raw))
        throw new ActivityCommonSaveError('活动存档根结构异常');
    const invalid = () => { throw new ActivityCommonSaveError('活动进度或领奖记录异常'); };
    if (raw.up_level !== undefined && !ids(raw.up_level))
        invalid();
    if (raw.login !== undefined) {
        const v = raw.login;
        if (!object(v) || !count(v.days) || !day(v.last) || !ids(v.his))
            invalid();
    }
    if (raw.charge !== undefined) {
        const v = raw.charge;
        if (!object(v) || !count(v.cycle, 1) || !count(v.days) || !day(v.last) || !ids(v.his))
            invalid();
    }
    if (raw.weekend !== undefined) {
        const v = raw.weekend;
        if (!object(v) || !day(v.date) || !ids(v.ids) || (v.ids as number[]).some(id => id > 3))
            invalid();
    }
    if (raw.consume !== undefined) {
        const v = raw.consume;
        if (!object(v) || !count(v.total) || !ids(v.claimed))
            invalid();
    }
}
/** The same activity module is written by claims, draws and qualifying payments. */
export function assertCommonActivityAuthority(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player)
        return;
    try {
        const repo = player.repo, durable = repo.loadModule<unknown>(player.rid, 'activity', undefined);
        if (durable === undefined && repo.listModules(player.rid).includes('activity'))
            throw new ActivityCommonSaveError('活动持久存档无法读取');
        assertCommonActivitySave(durable);
        const pending = player.read('activity');
        assertCommonActivitySave(pending);
        assertConsumeActivitySave(pending, durable);
        assertUpLevelActivitySave(pending, durable);
        assertChargeActivitySave(pending, durable);
        assertWeekendActivitySave(pending, durable);
    } finally { player.repo.setModuleValidator('activity', assertActivityDrawSave); }
}
export class ActivityRequestRejected extends Error {
    readonly payload: Record<string, unknown>;
    constructor(payload: Record<string, unknown>) {
        super('Activity request rejected');
        this.payload = payload;
    }
}
