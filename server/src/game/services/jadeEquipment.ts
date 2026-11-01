import type { GameContext } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import type { HeroSave, HeroEntity, EquipEntry } from './heroState.ts';
import type { BagSave, ItemStack } from '../modules/initialSave.ts';
import { heroLinkEffective } from './heroLinkState.ts';
export class JadeEquipmentError extends Error {
}
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export function jadeInt(v: unknown, min = 1, max = 0x7fffffff): number {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
        throw new JadeEquipmentError('玉石参数或存档编号异常');
    return v;
}
function jade(data: GameData, base: number): {
    group: number;
    type: number;
} {
    const row = data.record<{
        group: number;
        type: number;
    }>('item_data', 'get_data', base);
    if (!row || row.group !== 25)
        throw new JadeEquipmentError('该实例不是有效玉石');
    return row;
}
function cultivation(e: EquipEntry | ItemStack): void {
    if (e.bind !== undefined && e.bind !== 0 && e.bind !== 1)
        throw new JadeEquipmentError('玉石绑定存档异常');
    if (e.lev !== undefined)
        jadeInt(e.lev, 0, 0x7fff);
    if (e.exattr === undefined)
        return;
    if (!Array.isArray(e.exattr) || e.exattr.length > 100)
        throw new JadeEquipmentError('玉石培养存档异常');
    const types = new Set<number>();
    for (const a of e.exattr) {
        if (!object(a))
            throw new JadeEquipmentError('玉石培养词条异常');
        jadeInt(a.type, 1, 0x7fff);
        jadeInt(a.target ?? 0, -2147483648);
        jadeInt(a.value ?? 0, -2147483648);
        if (types.has(a.type) || (a.desc !== undefined && (typeof a.desc !== 'string' || a.desc.length > 4096)))
            throw new JadeEquipmentError('玉石培养词条重复或异常');
        types.add(a.type);
    }
}
function shapes(data: GameData, roster: unknown, bag: unknown): void {
    if (roster !== undefined && (!object(roster) || !Array.isArray(roster.heroes)))
        throw new JadeEquipmentError('武将存档异常');
    const heroes = (roster as HeroSave | undefined)?.heroes ?? [], heroIds = new Set<number>(), wornIds = new Set<number>(), otherIds = new Set<number>();
    for (const h of heroes) {
        if (!object(h))
            throw new JadeEquipmentError('武将存档异常');
        const id = jadeInt(h.id);
        if (heroIds.has(id))
            throw new JadeEquipmentError('武将编号重复');
        heroIds.add(id);
        if (h.jade_list !== undefined && !Array.isArray(h.jade_list))
            throw new JadeEquipmentError('玉石孔位存档异常');
        const slots = new Set<number>();
        for (const e of h.jade_list ?? []) {
            if (!object(e))
                throw new JadeEquipmentError('玉石孔位存档异常');
            const id = jadeInt(e.id), pos = jadeInt(e.pos, 1, 8);
            jadeInt(e.base_id);
            cultivation(e);
            if (jade(data, e.base_id).type !== pos || slots.has(pos) || wornIds.has(id))
                throw new JadeEquipmentError('玉石孔位或归属异常');
            slots.add(pos);
            wornIds.add(id);
        }
        for (const [key, list] of Object.entries(h))
            if (key !== 'jade_list' && key.endsWith('_list') && Array.isArray(list)) {
                for (const e of list)
                    if (object(e) && Number.isSafeInteger(e.id) && e.id > 0)
                        otherIds.add(e.id);
            }
    }
    const bagIds = new Set<number>(), bagJades = new Set<number>();
    if (bag !== undefined) {
        if (!object(bag) || !Array.isArray(bag.items))
            throw new JadeEquipmentError('背包存档异常');
        jadeInt(bag.next_id);
        for (const e of bag.items) {
            if (!object(e))
                throw new JadeEquipmentError('背包实例存档异常');
            const id = jadeInt(e.id);
            jadeInt(e.base_id);
            jadeInt(e.num);
            if (bagIds.has(id) || wornIds.has(id))
                throw new JadeEquipmentError('玉石或背包实例归属重复');
            bagIds.add(id);
            if (data.record<{
                group: number;
            }>('item_data', 'get_data', e.base_id)?.group === 25) {
                cultivation(e as ItemStack);
                bagJades.add(id);
            }
        }
    }
    for (const id of [...wornIds, ...bagJades])
        if (otherIds.has(id))
            throw new JadeEquipmentError('玉石实例被其他装备引用');
}
export function jadeInventory(ctx: GameContext): {
    roster: HeroSave;
    bag: BagSave;
} {
    const p = ctx.session.player!, repo = ctx.world.deps.repo, data = ctx.world.deps.data;
    const durable = ['hero', 'bag'].map(key => {
        const value = repo.loadModule<unknown>(p.rid, key, undefined);
        if (value === undefined && repo.listModules(p.rid).includes(key))
            throw new JadeEquipmentError('玉石相关持久存档无法读取');
        return value;
    });
    shapes(data, durable[0], durable[1]);
    const hero = p.read<HeroSave>('hero'), bag = p.read<BagSave>('bag');
    shapes(data, hero, bag);
    const roster = structuredClone(hero ?? { heroes: [], next_id: 1, max_num: 100, buy_count: 0 });
    let max = 999;
    for (const h of roster.heroes)
        for (const [key, rows] of Object.entries(h))
            if (key.endsWith('_list') && Array.isArray(rows)) {
                for (const e of rows)
                    if (object(e) && Number.isSafeInteger(e.id) && e.id > max)
                        max = e.id;
            }
    if (!bag && max >= 0x7fffffff)
        throw new JadeEquipmentError('背包实例编号已满');
    return { roster, bag: structuredClone(bag ?? { next_id: max + 1, items: [] }) };
}
function place(ctx: GameContext, h: HeroEntity, pos: number, base: number): void {
    const data = ctx.world.deps.data, p = ctx.session.player!;
    const cfg = data.record<{
        need_type: number;
        need_role_lev: number;
        need_star: number;
    }>('hero_jade_data', 'hero_jade_pos', pos);
    if (!cfg || ![cfg.need_type, cfg.need_role_lev, cfg.need_star].every(v => Number.isSafeInteger(v) && v >= 0))
        throw new JadeEquipmentError('玉石孔位配置异常');
    if (jade(data, base).type !== cfg.need_type)
        throw new JadeEquipmentError('玉石类型与孔位不符');
    if (p.lev < cfg.need_role_lev)
        throw new JadeEquipmentError(`主角等级需达到 ${cfg.need_role_lev} 级`);
    if (Number(heroLinkEffective(data, p, h).star) < cfg.need_star)
        throw new JadeEquipmentError(`武将需 ${cfg.need_star} 星`);
}
/** Plan only: no Player mutation, allocator repair, notifications or SQL writes. */
export function jadeEquipmentPlan(ctx: GameContext): {
    roster: HeroSave;
    bag: BagSave;
    bagChanged: boolean;
} {
    const { roster, bag } = jadeInventory(ctx), args = ctx.data;
    const hero = (raw: unknown) => { const id = jadeInt(raw), h = roster.heroes.find(h => h.id === id); if (!h)
        throw new JadeEquipmentError('武将不存在'); return h; };
    const list = (h: HeroEntity) => h.jade_list ?? [];
    const returnItem = (e: EquipEntry) => { const { pos, ...item } = e; bag.items.push({ ...item, num: 1, bind: item.bind ?? 1 }); };
    let bagChanged = false;
    if (ctx.cmd === 20050) {
        const h = hero(args.hero_id), pos = jadeInt(args.pos, 1, 8), id = jadeInt(args.item_id), index = bag.items.findIndex(e => e.id === id), item = bag.items[index];
        if (!item)
            throw new JadeEquipmentError('没有这件玉石');
        place(ctx, h, pos, item.base_id);
        let chosen = structuredClone(item);
        if (item.num > 1) {
            if ((item.lev ?? 0) !== 0 || (item.exattr ?? []).some(a => (a.value ?? 0) !== 0))
                throw new JadeEquipmentError('带培养的玉石堆叠异常');
            const occupied = new Set<number>(bag.items.map(e => e.id));
            for (const h of roster.heroes)
                for (const [key, rows] of Object.entries(h))
                    if (key.endsWith('_list') && Array.isArray(rows))
                        for (const e of rows)
                            if (object(e) && e.id > 0)
                                occupied.add(e.id);
            let high = 0;
            for (const id of occupied)
                high = Math.max(high, id);
            if (bag.next_id <= high || bag.next_id >= 0x7fffffff)
                throw new JadeEquipmentError('背包实例编号冲突或已满');
            chosen = { ...chosen, id: bag.next_id++, num: 1 };
            item.num--;
        }
        else
            bag.items.splice(index, 1);
        const old = list(h).find(e => e.pos === pos);
        if (old)
            returnItem(old);
        const { num, ...entry } = chosen;
        h.jade_list = [...list(h).filter(e => e.pos !== pos), { ...entry, pos }];
        bagChanged = true;
    }
    else if (ctx.cmd === 20051) {
        const h = hero(args.hero_id), pos = jadeInt(args.pos, 1, 8), old = list(h).find(e => e.pos === pos);
        if (!old)
            throw new JadeEquipmentError('该位置没有玉石');
        returnItem(old);
        h.jade_list = list(h).filter(e => e.pos !== pos);
        bagChanged = true;
    }
    else if (ctx.cmd === 20052) {
        const src = hero(args.src_hero_id), tar = hero(args.tar_hero_id), sp = jadeInt(args.src_pos, 1, 8), tp = jadeInt(args.tar_pos, 1, 8);
        if (src.id === tar.id && sp === tp)
            throw new JadeEquipmentError('交换位置相同');
        const s = list(src).find(e => e.pos === sp), t = list(tar).find(e => e.pos === tp);
        if (!s && !t)
            throw new JadeEquipmentError('两边都没有可交换的玉石');
        if (s)
            place(ctx, tar, tp, s.base_id);
        if (t)
            place(ctx, src, sp, t.base_id);
        src.jade_list = list(src).filter(e => e.pos !== sp && (src !== tar || e.pos !== tp));
        if (src !== tar)
            tar.jade_list = list(tar).filter(e => e.pos !== tp);
        if (t)
            src.jade_list.push({ ...t, pos: sp });
        if (s)
            tar.jade_list.push({ ...s, pos: tp });
    }
    else
        throw new JadeEquipmentError('玉石操作不存在');
    shapes(ctx.world.deps.data, roster, bag);
    return { roster, bag, bagChanged };
}
