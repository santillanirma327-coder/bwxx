import type { GameContext } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import { previewPlayer } from './previewPlayer.ts';
import { getExattr, setExattr } from './item.ts';
import { canAfford, costByDesc, grantByDesc } from './rewards.ts';
export class SealMutationError extends Error {
}
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
function fail(msg: string): never { throw new SealMutationError(msg); }
function int(v: unknown, min = 1, max = 0x7fffffff): number {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
        fail('宝器参数或存档数值异常');
    return v;
}
function item(data: GameData, base: number): any {
    const row = data.record<any>('item_data', 'get_data', base);
    if (!row || row.group !== 22 || ![1, 2].includes(row.type))
        fail('宝器配置异常');
    return row;
}
function attrs(entry: any): void {
    if (entry.bind !== undefined && ![0, 1].includes(entry.bind))
        fail('宝器绑定存档异常');
    if (entry.lev !== undefined)
        int(entry.lev, 0, 0x7fff);
    if (entry.exattr === undefined)
        return;
    if (!Array.isArray(entry.exattr) || entry.exattr.length > 100)
        fail('宝器属性存档异常');
    const seen = new Set<number>();
    for (const a of entry.exattr) {
        if (!object(a))
            fail('宝器属性存档异常');
        const type = int(a.type, 1, 0x7fff);
        if (seen.has(type))
            fail('宝器属性重复');
        seen.add(type);
        int(a.value ?? 0, -2147483648);
        int(a.target ?? 0, -2147483648);
        if (a.desc !== undefined && (typeof a.desc !== 'string' || a.desc.length > 4096))
            fail('宝器属性描述异常');
    }
    for (const type of [3, 4, 11])
        int(getExattr(entry.exattr, type), 0, 0x7fff);
}
function shape(data: GameData, roster: any, bag: any, wallet: any): void {
    if (roster !== undefined && (!object(roster) || !Array.isArray(roster.heroes)))
        fail('武将存档异常');
    const heroes = roster?.heroes ?? [], heroIds = new Set<number>(), worn = new Set<number>(), other = new Set<number>();
    for (const h of heroes) {
        if (!object(h))
            fail('武将存档异常');
        const id = int(h.id);
        if (heroIds.has(id))
            fail('武将编号重复');
        heroIds.add(id);
        if (h.seal_list !== undefined && !Array.isArray(h.seal_list))
            fail('宝器孔位存档异常');
        const slots = new Set<number>();
        for (const e of h.seal_list ?? []) {
            if (!object(e))
                fail('宝器孔位存档异常');
            const eid = int(e.id), pos = int(e.pos, 1, 2);
            int(e.base_id);
            attrs(e);
            if (item(data, e.base_id).type !== pos || slots.has(pos) || worn.has(eid))
                fail('宝器孔位或归属异常');
            slots.add(pos);
            worn.add(eid);
        }
        if (h.dragon_seal_list !== undefined && !Array.isArray(h.dragon_seal_list))
            fail('宝器孔位培养存档异常');
        const growth = new Set<number>();
        for (const e of h.dragon_seal_list ?? []) {
            if (!object(e))
                fail('宝器孔位培养存档异常');
            const pos = int(e.pos, 1, 2);
            if (growth.has(pos))
                fail('宝器孔位培养重复');
            growth.add(pos);
            int(e.dragon_seal_lev, 0, 0x7fff);
            int(e.dragon_destiny_lev, 0, 0x7fff);
        }
        for (const [key, list] of Object.entries(h))
            if (key !== 'seal_list' && key.endsWith('_list') && Array.isArray(list))
                for (const e of list)
                    if (object(e) && Number.isSafeInteger(e.id) && e.id > 0)
                        other.add(e.id);
    }
    const bagIds = new Set<number>(), sealIds = new Set<number>();
    if (bag !== undefined) {
        if (!object(bag) || !Array.isArray(bag.items))
            fail('背包存档异常');
        int(bag.next_id);
        for (const e of bag.items) {
            if (!object(e))
                fail('背包实例异常');
            const id = int(e.id);
            int(e.base_id);
            int(e.num);
            if (bagIds.has(id) || worn.has(id))
                fail('宝器或背包实例归属重复');
            bagIds.add(id);
            if (data.record<any>('item_data', 'get_data', e.base_id)?.group === 22) {
                item(data, e.base_id);
                attrs(e);
                sealIds.add(id);
            }
        }
    }
    for (const id of [...worn, ...sealIds])
        if (other.has(id))
            fail('宝器实例被其他装备引用');
    if (wallet !== undefined) {
        if (!object(wallet) || !object(wallet.res))
            fail('资源存档异常');
        for (const [key, value] of Object.entries(wallet.res))
            int(value, 0, key === '-2' || key === '-3' ? 0xffffffff : Number.MAX_SAFE_INTEGER);
    }
}
function info(data: GameData, base: number): any {
    const row = data.record<any>('hero_seal_data', '1', base);
    if (!row)
        fail('宝器培养配置缺失');
    int(row.max_lev);
    int(row.max_refine_lev);
    int(row.resolve_soul, 0);
    return row;
}
function config(data: GameData, base: number, sheet: string, level: number): any {
    const row = item(data, base), cfg = data.record<any>('hero_seal_data', sheet, row.type * 10000 + row.color * 1000 + level);
    if (!cfg)
        fail('宝器培养配置缺失');
    return cfg;
}
function descriptors(data: GameData, raw: unknown, type: 'loss' | 'gain', empty = false): void {
    if (empty && (raw === '' || raw === undefined))
        return;
    if (!object(raw) || (!empty && Object.keys(raw).length === 0))
        fail('宝器消耗或返还配置异常');
    for (const value of Object.values(raw)) {
        if (!object(value) || value.type !== type || value.label !== 'item')
            fail('宝器消耗或返还配置异常');
        const base = int(value.base_id);
        int(value.num);
        if (!data.record('item_data', 'get_data', base))
            fail('宝器材料配置缺失');
    }
}
const trained = (e: any) => [3, 4, 11].some(t => getExattr(e.exattr, t) !== 0);
function pairs(raw: unknown): {
    color: number;
    num: number;
}[] {
    if (raw === '')
        return [];
    if (typeof raw !== 'string' || !/^\{\d+,\d+\}(,\{\d+,\d+\})*$/.test(raw))
        fail('宝器同款材料配置异常');
    return [...raw.matchAll(/\{(\d+),(\d+)\}/g)].map(m => ({ color: int(Number(m[1]), 1, 5), num: int(Number(m[2])) }));
}
function mapped(data: GameData, base: number, color: number): number {
    const to = int(data.record<any>('hero_seal_data', '6', base * 10 + color)?.to_bid);
    if (item(data, to).type !== item(data, base).type || item(data, to).color !== color)
        fail('宝器同款映射异常');
    return to;
}
/** Detached candidate: no callbacks, real dirty markers or SQL writes. */
export function sealMutationPlan(ctx: GameContext) {
    const p = ctx.session.player!, repo = ctx.world.deps.repo, data = ctx.world.deps.data;
    const keys = ['hero', 'bag', 'wallet'], durable = keys.map(key => {
        const v = repo.loadModule<any>(p.rid, key, undefined);
        if (v === undefined && repo.listModules(p.rid).includes(key))
            fail('宝器相关持久存档无法读取');
        return v;
    });
    shape(data, ...durable as [
        any,
        any,
        any
    ]);
    const cached = keys.map(key => p.read<any>(key));
    shape(data, ...cached as [
        any,
        any,
        any
    ]);
    let high = 999;
    const findHigh = (roster: any, bag: any) => {
        for (const e of bag?.items ?? [])
            high = Math.max(high, e.id);
        for (const h of roster?.heroes ?? [])
            for (const [key, list] of Object.entries(h))
                if (key.endsWith('_list') && Array.isArray(list))
                    for (const e of list)
                        if (object(e) && Number.isSafeInteger(e.id))
                            high = Math.max(high, e.id);
    };
    findHigh(cached[0], cached[1]);
    const before = { hero: cached[0] ?? { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }, bag: cached[1] ?? { items: [], next_id: high + 1 }, wallet: cached[2] ?? { res: {} } };
    const view = previewPlayer(p, before), roster = view.read<any>('hero'), bag = view.read<any>('bag');
    const allocate = () => {
        high = 999;
        findHigh(roster, bag);
        const id = int(bag.next_id);
        if (id <= high || id >= 0x7fffffff)
            fail('背包实例编号冲突或已满');
        bag.next_id++;
        return id;
    };
    const gain = (raw: any) => {
        descriptors(data, raw, 'gain', true);
        for (const d of Object.values(raw || {}) as any[]) {
            if (data.record<any>('item_data', 'get_data', d.base_id)?.group === 22)
                bag.items.push({ id: allocate(), base_id: d.base_id, num: d.num, bind: d.bind ?? 1, lev: 0, exattr: [] });
            else {
                // grantByDesc may need an item ID; enforce the allocator before it can create one.
                high = 999;
                findHigh(roster, bag);
                if (bag.next_id <= high || bag.next_id >= 0x7fffffff)
                    fail('背包实例编号冲突或已满');
                grantByDesc(view, { 0: d });
            }
        }
    };
    const consumeFresh = (base: number, num: number) => {
        const available = bag.items.filter((e: any) => e.base_id === base && !trained(e));
        if (available.reduce((sum: number, e: any) => sum + e.num, 0) < num)
            fail('未培养的同款宝器不足');
        let left = num;
        for (const e of available) {
            const n = Math.min(left, e.num);
            e.num -= n;
            left -= n;
            if (!left)
                break;
        }
        bag.items = bag.items.filter((e: any) => e.num > 0);
    };
    // Slot growth is the authoritative equipped projection. Carry it back to the
    // instance and clear the empty slot, so a refund cannot leave free growth.
    const returnWorn = (hero: any, entry: any) => {
        const { pos, ...saved } = structuredClone(entry);
        const dragon = hero.dragon_seal_list?.find((e: any) => e.pos === pos);
        if (dragon) {
            saved.exattr ??= [];
            setExattr(saved.exattr, 3, dragon.dragon_seal_lev);
            setExattr(saved.exattr, 11, dragon.dragon_destiny_lev);
            dragon.dragon_seal_lev = 0;
            dragon.dragon_destiny_lev = 0;
        }
        bag.items.push({ ...saved, num: 1, bind: saved.bind ?? 1 });
    };
    const installGrowth = (hero: any, pos: number, entry: any) => {
        hero.dragon_seal_list ??= [];
        let dragon = hero.dragon_seal_list.find((e: any) => e.pos === pos);
        if (!dragon) {
            dragon = { pos };
            hero.dragon_seal_list.push(dragon);
        }
        dragon.dragon_seal_lev = getExattr(entry.exattr, 3);
        dragon.dragon_destiny_lev = getExattr(entry.exattr, 11);
    };
    let ack: Record<string, unknown>;
    if (ctx.cmd === 20044) {
        const list = ctx.data.list;
        if (!Array.isArray(list) || list.length === 0)
            fail('请选择有效分解材料');
        // The native selector expands a stack into cards with different tags but
        // the same instance ID. Aggregate these cards before checking stock.
        const quantities = new Map<number, number>();
        for (const selected of list) {
            if (!object(selected))
                fail('分解参数异常');
            const id = int(selected.id), num = int(selected.num);
            quantities.set(id, int((quantities.get(id) ?? 0) + num));
        }
        const selections = [...quantities].map(([id, num]) => {
            const entry = bag.items.find((e: any) => e.id === id);
            if (!entry || num > entry.num)
                fail('分解材料缺失或总数量不足');
            item(data, entry.base_id);
            const row = info(data, entry.base_id);
            return { entry, row, num };
        });
        for (const { entry, row, num } of selections) {
            if (!trained(entry)) {
                entry.num -= num;
                bag.items = bag.items.filter((e: any) => e.num > 0);
                gain({ 0: { type: 'gain', label: 'item', base_id: 20, num: int(row.resolve_soul * num), bind: 1 } });
            }
            else {
                if (num !== 1 || entry.num !== 1)
                    fail('带培养的宝器堆叠异常');
                const star = getExattr(entry.exattr, 3), refine = getExattr(entry.exattr, 4), destiny = getExattr(entry.exattr, 11);
                if (star > row.max_lev || refine > row.max_refine_lev)
                    fail('宝器培养等级异常');
                const s = config(data, entry.base_id, '2', star), r = config(data, entry.base_id, '3', refine);
                gain(s.back);
                gain(r.back);
                for (const need of pairs(r.return_num))
                    gain({ 0: { type: 'gain', label: 'item', base_id: mapped(data, entry.base_id, need.color), num: need.num, bind: 1 } });
                const color = item(data, entry.base_id).color, d = data.record<any>('hero_seal_destiny_data', '3', color * 10000 + destiny);
                if (!d)
                    fail('天命返还配置缺失');
                gain(d.return);
                entry.exattr ??= [];
                for (const type of [3, 4, 11])
                    setExattr(entry.exattr, type, 0);
                entry.lev = 0;
            }
        }
        ack = { res: 1, msg: '' };
    }
    else {
        const heroId = int(ctx.data.hero_id), hero = roster.heroes.find((h: any) => h.id === heroId);
        if (!hero)
            fail('武将不存在');
        if (ctx.cmd === 20040) {
            const id = int(ctx.data.item_id), index = bag.items.findIndex((e: any) => e.id === id), entry = bag.items[index];
            if (!entry)
                fail('没有这件宝器');
            const equipment = item(data, entry.base_id), realm = data.record<any>('hero_data', 'heroBase', hero.base_id)?.realm;
            info(data, entry.base_id);
            if (!Number.isSafeInteger(realm) || equipment.realm !== realm)
                fail('宝器所属阵营与武将不符');
            const pos = equipment.type;
            let chosen = structuredClone(entry);
            if (entry.num > 1) {
                if ((entry.exattr ?? []).some((a: any) => a.value !== 0) || (entry.lev ?? 0) !== 0)
                    fail('带培养的宝器堆叠异常');
                chosen.id = allocate();
                chosen.num = 1;
                entry.num--;
            }
            else
                bag.items.splice(index, 1);
            const old = hero.seal_list?.find((e: any) => e.pos === pos);
            if (old)
                returnWorn(hero, old);
            const { num, ...saved } = chosen;
            hero.seal_list = [...(hero.seal_list ?? []).filter((e: any) => e.pos !== pos), { ...saved, pos }];
            installGrowth(hero, pos, chosen);
            ack = { res: 1, msg: '', hero_id: heroId };
        }
        else {
            const pos = int(ctx.data.pos, 1, 2), entry = hero.seal_list?.find((e: any) => e.pos === pos);
            if (!entry)
                fail('该位置没有宝器');
            if (ctx.cmd === 20041) {
                returnWorn(hero, entry);
                hero.seal_list = hero.seal_list.filter((e: any) => e.pos !== pos);
                ack = { res: 1, msg: '', hero_id: heroId };
            }
            else if (ctx.cmd === 20042) {
                const count = ctx.data.up_num === undefined ? 1 : int(ctx.data.up_num, 1, 0x7fff), row = info(data, entry.base_id);
                const dragon = hero.dragon_seal_list?.find((e: any) => e.pos === pos), current = dragon?.dragon_seal_lev ?? getExattr(entry.exattr, 3);
                let level = current;
                if (level >= row.max_lev)
                    fail('强化等级已满');
                for (let n = 0; n < count && level < row.max_lev; n++) {
                    const cfg = config(data, entry.base_id, '2', level);
                    config(data, entry.base_id, '2', level + 1);
                    descriptors(data, cfg.loss, 'loss');
                    if (!canAfford(view, cfg.loss).ok)
                        break;
                    if (!costByDesc(view, cfg.loss))
                        fail('材料或铜钱不足');
                    level++;
                }
                if (level === current)
                    fail('材料或铜钱不足');
                entry.exattr ??= [];
                setExattr(entry.exattr, 3, level);
                hero.dragon_seal_list ??= [];
                if (dragon)
                    dragon.dragon_seal_lev = level;
                else
                    hero.dragon_seal_list.push({ pos, dragon_seal_lev: level, dragon_destiny_lev: 0 });
                ack = { res: 1, msg: '', hero_id: heroId, pos, new_lev: level };
            }
            else if (ctx.cmd === 20043) {
                const level = getExattr(entry.exattr, 4);
                if (level >= info(data, entry.base_id).max_refine_lev)
                    fail('精炼等级已满');
                const cfg = config(data, entry.base_id, '3', level);
                config(data, entry.base_id, '3', level + 1);
                descriptors(data, cfg.loss, 'loss');
                for (const need of pairs(cfg.num))
                    consumeFresh(mapped(data, entry.base_id, need.color), need.num);
                if (!costByDesc(view, cfg.loss))
                    fail('材料或铜钱不足');
                entry.exattr ??= [];
                setExattr(entry.exattr, 4, level + 1);
                ack = { res: 1, msg: '', hero_id: heroId, pos };
            }
            else
                fail('宝器操作不存在');
        }
    }
    shape(data, roster, bag, view.read('wallet'));
    return { view, before: before as Record<string, unknown>, ack };
}
