import type { GameContext } from '../types.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { jadeInventory, jadeInt, JadeEquipmentError } from './jadeEquipment.ts';
import { previewPlayer } from './previewPlayer.ts';
import { getExattr } from './item.ts';
import { heroLinkEffective } from './heroLinkState.ts';
import { jadeTypeOf, maxStarOf, stepExp, poolIdsFor, jadePoolAttr, dustIdOf, JADE_ADVANCED_LEVEL } from './jadeRules.ts';
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
function fail(message: string): never { throw new JadeEquipmentError(message); }
function wallet(raw: unknown): void {
    if (raw === undefined)
        return;
    if (!object(raw) || !object(raw.res))
        fail('资源存档异常');
    for (const [key, value] of Object.entries(raw.res))
        jadeInt(value, 0, key === '-2' || key === '-3' ? 0xffffffff : Number.MAX_SAFE_INTEGER);
}
function item(data: GameData, base: number): any {
    const row = data.record<any>('item_data', 'get_data', base);
    if (!row)
        fail('玉石或材料配置缺失');
    return row;
}
/** Check cultivation semantics without normalizing legacy fields or consuming anything. */
function progress(data: GameData, entry: any): void {
    const row = item(data, entry.base_id), value = (type: number) => jadeInt(getExattr(entry.exattr, type), 0);
    const star = value(7), exp = value(8), rank = value(17), tl = value(15), tlExp = value(16);
    const max = maxStarOf(data, row.type, row.color), type = jadeTypeOf(data, row.type);
    if (max <= 0 || star > max || rank > 5)
        fail('玉石星级或阶数异常');
    if (star === max ? exp !== 0 : stepExp(data, type, row.color, star) <= exp)
        fail('玉石强化经验异常');
    if ((rank > 0 && (row.color !== 6 || type !== 1)) || (rank === 0 && (tl !== 0 || tlExp !== 0)))
        fail('玉石升阶存档异常');
    if (rank > 0) {
        const cap = jadeInt(data.record<any>('hero_jade_data', '11', rank)?.extract_lev);
        if (tl > cap || (tl === cap ? tlExp !== 0 : jadeInt(data.record<any>('hero_jade_data', '10', tl)?.exp) <= tlExp))
            fail('玉石提炼经验异常');
    }
    let lines = 0;
    const pool = poolIdsFor(row.type);
    for (let i = 0; i < 5; i++) {
        const live = entry.exattr?.find((a: any) => a.type === 20 + i), candidate = entry.exattr?.find((a: any) => a.type === 25 + i);
        if (live) {
            if (i !== lines++ || lines > rank)
                fail('玉石属性档位异常');
        }
        if (candidate && !live)
            fail('玉石候选属性缺少对应档位');
        for (const attr of [live, candidate])
            if (attr && (!pool.includes(attr.value) || !jadePoolAttr(data, tl, attr.value)))
                fail('玉石属性池存档异常');
    }
}
function singleLoss(data: GameData, sheet: string, key: number): any {
    const raw = data.record<any>('hero_jade_data', sheet, key)?.loss;
    if (!object(raw))
        fail('玉石消耗配置缺失');
    const list = Object.values(raw);
    if (list.length !== 1 || !object(list[0]) || list[0].type !== 'loss' || list[0].label !== 'item')
        fail('玉石消耗配置异常');
    jadeInt(list[0].base_id);
    jadeInt(list[0].num);
    return list[0];
}
function materialExperience(data: GameData, material: any): number {
    const row = item(data, material.base_id);
    progress(data, material);
    if (material.num > 1 && ((material.lev ?? 0) !== 0 || (material.exattr ?? []).some((a: any) => (a.value ?? 0) !== 0)))
        fail('带培养的玉石堆叠异常');
    const key = jadeTypeOf(data, row.type) * 1000 + row.color * 100 + getExattr(material.exattr, 7);
    return jadeInt(data.record<any>('hero_jade_data', 'hero_jade_lev', key)?.back_exp, 0) + getExattr(material.exattr, 8);
}
export interface JadeCultivationPreview {
    view: Player;
    before: Record<string, unknown>;
    validate(): void;
}
/** All request/config/save checks run on detached state. No rejected action flushes pending work. */
export function jadeCultivationPreview(ctx: GameContext): JadeCultivationPreview {
    const p = ctx.session.player!, data = ctx.world.deps.data, repo = ctx.world.deps.repo;
    const inventory = jadeInventory(ctx), durable = repo.loadModule<unknown>(p.rid, 'wallet', undefined);
    if (durable === undefined && repo.listModules(p.rid).includes('wallet'))
        fail('资源持久存档无法读取');
    wallet(durable);
    wallet(p.read('wallet'));
    const before = { hero: inventory.roster, bag: inventory.bag, wallet: p.read('wallet') ?? { res: {} } };
    const view = previewPlayer(p, before), hero = view.read<any>('hero').heroes.find((h: any) => h.id === jadeInt(ctx.data.hero_id));
    const pos = jadeInt(ctx.data.pos, 1, 8), entry = hero?.jade_list?.find((e: any) => e.pos === pos);
    if (!hero || !entry)
        fail('武将或玉石孔位不存在');
    const row = item(data, entry.base_id), slot = data.record<any>('hero_jade_data', 'hero_jade_pos', pos);
    if (!slot || jadeInt(slot.need_type) !== row.type || p.lev < jadeInt(slot.need_role_lev) || Number(heroLinkEffective(data, view, hero).star) < jadeInt(slot.need_star, 0))
        fail('玉石孔位尚未解锁');
    progress(data, entry);
    const durableHero = repo.loadModule<any>(p.rid, 'hero', undefined)?.heroes?.find((h: any) => h.id === hero.id);
    const durableEntry = durableHero?.jade_list?.find((e: any) => e.id === entry.id);
    if (durableEntry) progress(data, durableEntry);
    const rank = getExattr(entry.exattr, 17), tl = getExattr(entry.exattr, 15);
    if (ctx.cmd !== 20054) {
        if (p.lev < JADE_ADVANCED_LEVEL || jadeTypeOf(data, row.type) !== 1)
            fail(`${JADE_ADVANCED_LEVEL} 级开启属性玉石培养`);
        if (ctx.cmd !== 20070 && (row.color !== 6 || rank < 1))
            fail('该玉石需要先完成首次升阶');
        for (const id of poolIdsFor(row.type))
            if (!jadePoolAttr(data, tl, id))
                fail('玉石属性池配置缺失');
    }
    const bag = view.read<any>('bag');
    if (ctx.cmd === 20054 || ctx.cmd === 20072) {
        if (ctx.cmd === 20054) {
            const max = maxStarOf(data, row.type, row.color);
            for (let level = getExattr(entry.exattr, 7); level < max; level++)
                jadeInt(stepExp(data, jadeTypeOf(data, row.type), row.color, level));
        }
        else {
            const cap = jadeInt(data.record<any>('hero_jade_data', '11', rank)?.extract_lev);
            for (let level = tl; level < cap; level++)
                jadeInt(data.record<any>('hero_jade_data', '10', level)?.exp);
        }
        if (!Array.isArray(ctx.data.item_list) || ctx.data.item_list.length === 0 || ctx.data.item_list.length > bag.items.length)
            fail('请选择有效培养材料');
        const seen = new Set<number>();
        let fuel = 0;
        for (const selected of ctx.data.item_list) {
            if (!object(selected))
                fail('培养材料参数异常');
            const id = jadeInt(selected.item_id), num = jadeInt(selected.num), material = bag.items.find((e: any) => e.id === id);
            if (!material || seen.has(id) || num > material.num)
                fail('材料重复、缺失或数量不足');
            seen.add(id);
            const m = item(data, material.base_id);
            let per = 0;
            if (ctx.cmd === 20072) {
                if (m.group !== 26 || m.type !== 9)
                    fail('请选择提炼石');
                per = jadeInt(data.record<any>('hero_jade_data', '14', material.base_id)?.exp);
            }
            else {
                if (m.type !== row.type)
                    fail('强化材料类型不符');
                if (m.group === 26)
                    per = jadeInt(data.record<any>('hero_jade_data', 'hero_jade_exp', material.base_id)?.exp);
                else if (m.group === 25 && m.color !== 6)
                    per = materialExperience(data, material);
                else
                    fail('该材料不能用于强化');
            }
            fuel = jadeInt(fuel + per * num, 1);
        }
    }
    if (ctx.cmd === 20070 || ctx.cmd === 20071) {
        const first = ctx.cmd === 20070, cfgKey = first ? entry.base_id : row.type * 100 + rank;
        if (first ? row.color !== 5 || rank !== 0 : rank >= 5)
            fail('该玉石不能继续升阶');
        const loss = singleLoss(data, first ? '7' : '8', cfgKey), m = item(data, loss.base_id);
        if (loss.num !== 1 || m.group !== 25 || m.color !== 5 || m.type !== row.type)
            fail('升阶材料配置异常');
        if (first) {
            const target = item(data, jadeInt(data.record<any>('hero_jade_data', '7', cfgKey)?.id2));
            if (target.group !== 25 || target.color !== 6 || target.type !== row.type)
                fail('升阶目标配置异常');
        }
        const mat = bag.items.filter((e: any) => e.base_id === loss.base_id).sort((a: any, b: any) => getExattr(a.exattr, 7) - getExattr(b.exattr, 7))[0];
        if (!mat)
            fail('升阶材料不足');
        const refund = Math.floor(materialExperience(data, mat) / 10), dust = dustIdOf(data, row.type);
        if (refund > 0) {
            const d = item(data, jadeInt(dust));
            if (d.group !== 26 || d.type !== row.type)
                fail('返还材料配置异常');
            const existing = bag.items.find((e: any) => e.base_id === dust && e.bind === 1);
            if (existing)
                jadeInt(existing.num + refund);
            else {
                let high = 0;
                for (const e of bag.items) high = Math.max(high, e.id);
                for (const h of inventory.roster.heroes)
                    for (const [key, list] of Object.entries(h))
                        if (key.endsWith('_list') && Array.isArray(list))
                            for (const e of list)
                                if (object(e) && Number.isSafeInteger(e.id))
                                    high = Math.max(high, e.id);
                if (bag.next_id <= high || bag.next_id >= 0x7fffffff)
                    fail('返还材料实例编号冲突或已满');
            }
        }
    }
    if (ctx.cmd === 20073) {
        const loss = singleLoss(data, '12', rank);
        if (loss.base_id !== 2)
            fail('洗炼元宝配置异常');
        if (!entry.exattr?.some((a: any) => a.type >= 20 && a.type <= 24))
            fail('没有可洗炼的属性');
    }
    return { view, before, validate() {
            // Recheck generated state and all IDs before installing the candidate modules.
            jadeInventory({ ...ctx, session: { ...ctx.session, player: view } } as GameContext);
            wallet(view.read('wallet'));
            progress(data, entry);
        } };
}
