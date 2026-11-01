import type { Player } from '../player.ts';
import type { GameContext } from '../types.ts';
import type { JinnangSave } from '../modules/jinnang.ts';
import { previewPlayer } from './previewPlayer.ts';
import { schemeInventory } from './jinnangSchemes.ts';
import type { BagSave } from '../modules/initialSave.ts';
import type { GameData } from '../../data/configLoader.ts';
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
export class JinnangStateError extends Error {
}
export function jinnangWishLimit(data: GameData, quality: number): number {
    const text = String(data.record<{
        val: unknown;
    }>('hero_jinnang_data', 'costCfg', 'special_wish_count')?.val ?? '');
    const match = [...text.matchAll(/\{(\d+),(\d+)\}/g)].find(m => Number(m[1]) === quality), max = Number(match?.[2]);
    if (!Number.isSafeInteger(max) || max <= 0 || max > 127)
        throw new JinnangStateError('幸运重铸配置无效');
    return max;
}
/** Called inside the real mutation, so legacy bag creation rolls back on rejection. */
export function jinnangBag(player: Player): BagSave {
    return player.get<BagSave>('bag', () => {
        let max = 999;
        for (const hero of player.read<any>('hero')?.heroes ?? [])
            for (const [key, rows] of Object.entries(hero))
                if (key !== 'field_list' && key.endsWith('_list') && Array.isArray(rows))
                    for (const row of rows)
                        if (object(row) && integer(row.id, 1, 0x7fffffff))
                            max = Math.max(max, row.id);
        if (max >= 0x7fffffff)
            throw new JinnangStateError('背包实例编号已满');
        return { next_id: max + 1, items: [] };
    });
}
export function splitJinnangId(player: Player, bag: BagSave): number {
    let max = 0;
    for (const item of bag.items)
        max = Math.max(max, item.id);
    for (const hero of player.read<any>('hero')?.heroes ?? [])
        for (const [key, rows] of Object.entries(hero))
            if (key !== 'field_list' && key.endsWith('_list') && Array.isArray(rows))
                for (const row of rows)
                    if (object(row) && integer(row.id, 1, 0x7fffffff))
                        max = Math.max(max, row.id);
    if (!integer(bag.next_id, max + 1, 0x7ffffffe))
        throw new JinnangStateError('背包实例编号冲突或已满');
    return bag.next_id++;
}
/** Query defaults are detached projections, never writable replacements for bad saves. */
export function queryJinnangSave(player: Player): JinnangSave {
    const raw = player.read<any>('jinnang');
    return {
        skills: object(raw) && Array.isArray(raw.skills) ? raw.skills.filter((v: unknown) => integer(v, 1, 0x7fffffff)) : [],
        recastDate: object(raw) && typeof raw.recastDate === 'string' ? raw.recastDate : '',
        recastCount: object(raw) && integer(raw.recastCount) ? raw.recastCount : 0,
        recastProgress: object(raw) && object(raw.recastProgress) ? structuredClone(raw.recastProgress) : {},
    };
}
/** Guard only the modules used by the requested mutation, both SQL and cached state. */
export function assertJinnangWriteState(ctx: GameContext): void {
    const p = ctx.session.player!, repo = ctx.world.deps.repo, data = ctx.world.deps.data;
    const keys = ctx.cmd === 20037 ? ['jinnang'] : ctx.cmd === 20034 ? ['hero', 'bag', 'wallet', 'jinnang'] : ['hero', 'bag'];
    const present = new Set(repo.listModules(p.rid));
    for (const durable of [true, false]) {
        const values: Record<string, any> = {};
        for (const key of keys) {
            const raw = durable ? repo.loadModule<any>(p.rid, key, undefined) : p.read<any>(key);
            if (durable && raw === undefined && present.has(key))
                throw new JinnangStateError('锦囊相关持久存档无法读取');
            if (raw !== undefined && !object(raw))
                throw new JinnangStateError('锦囊相关存档异常');
            if (key === 'hero' && raw !== undefined && !Array.isArray(raw.heroes))
                throw new JinnangStateError('武将存档异常');
            if (key === 'bag' && raw !== undefined && !Array.isArray(raw.items))
                throw new JinnangStateError('背包存档异常');
            if (key === 'bag' && raw !== undefined && (!integer(raw.next_id, 1, 0x7fffffff) || raw.items.some((e: unknown) => !object(e) || !integer(e.id, 1, 0x7fffffff) || !integer(e.base_id, 1, 0x7fffffff) || !integer(e.num, 1, 0xffffffff))))
                throw new JinnangStateError('背包编号或实例数量异常');
            if (key === 'wallet' && raw !== undefined) {
                if (!object(raw.res) || Object.entries(raw.res).some(([key, value]) => !integer(value, 0, key === '-2' || key === '-3' ? 0xffffffff : Number.MAX_SAFE_INTEGER)))
                    throw new JinnangStateError('资源存档异常');
            }
            if (key === 'jinnang' && raw !== undefined) {
                if (raw.skills !== undefined && (!Array.isArray(raw.skills) || raw.skills.length > 4 || raw.skills.some((id: unknown) => !integer(id, 1, 0x7fffffff))))
                    throw new JinnangStateError('锦囊技能存档异常');
                if (raw.recastDate !== undefined && (typeof raw.recastDate !== 'string' || raw.recastDate.length > 32))
                    throw new JinnangStateError('锦囊日期存档异常');
                if (raw.recastCount !== undefined && !integer(raw.recastCount))
                    throw new JinnangStateError('锦囊次数存档异常');
                if (raw.recastProgress !== undefined && (!object(raw.recastProgress) || ['3', '4'].some(key => raw.recastProgress[key] !== undefined && !integer(raw.recastProgress[key], 0, jinnangWishLimit(data, Number(key))))))
                    throw new JinnangStateError('锦囊幸运进度存档异常');
            }
            values[key] = raw;
        }
        if (keys.includes('hero')) {
            const view = previewPlayer(p, values), roster = view.read<any>('hero');
            if (roster)
                for (const hero of roster.heroes) {
                    if (!object(hero))
                        throw new JinnangStateError('武将存档异常');
                    if (hero.jinnang_list === undefined)
                        hero.jinnang_list = [];
                }
            const inventory = schemeInventory(data, view);
            for (const { entry } of inventory.owned.values()) {
                const seen = new Set<number>();
                for (const a of entry.exattr ?? []) {
                    if (!integer(a.type, 1, 0x7fff) || seen.has(a.type))
                        throw new JinnangStateError('锦囊属性词条异常');
                    seen.add(a.type);
                }
            }
        }
    }
}
