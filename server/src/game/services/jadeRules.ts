import type { GameData } from '../../data/configLoader.ts';
import { EquipAttrType, setExattr, type Exattr } from './item.ts';
/** Native HeroConst.HYS_SGC. */
export const JADE_ADVANCED_LEVEL = 155;
/** `hero_jade_type[type].jade_type`：1~4 → 1（属性玉石），5~8 → 2（四象玉石） */
export function jadeTypeOf(data: GameData, type: number): number {
    return Math.trunc(Number(data.record<{
        jade_type?: number;
    }>('hero_jade_data', 'hero_jade_type', type)?.jade_type ?? 0));
}
/**
 * 星级上限：`hero_jade_limit` 里 `{type,color}` 相同的行的**最大 `stren_lev`**。
 *
 * ⚠️ 这张表的主键是 `type*1000 + color*100 + stren_lev`（例如 `1102` = type1/color1/上限2），
 *   所以**不能**直接用 `type*1000+color*100` 去查（会永远查不到 → 上限 0 → 强化永远"已满级"）。
 */
export function maxStarOf(data: GameData, type: number, color: number): number {
    let best = 0;
    for (const row of data.records<{
        type?: number;
        color?: number;
        stren_lev?: number;
    }>('hero_jade_data', 'hero_jade_limit')) {
        if (Number(row.type) !== Number(type) || Number(row.color) !== Number(color))
            continue;
        best = Math.max(best, Math.trunc(Number(row.stren_lev ?? 0)));
    }
    return best;
}
/** 从 star 升到 star+1 需要的经验（`999999` = 满星哨兵 ⇒ 返回 0） */
export function stepExp(data: GameData, jadeType: number, color: number, star: number): number {
    const need = Math.trunc(Number(data.record<{
        exp?: number;
    }>('hero_jade_data', 'hero_jade_lev', jadeType * 1000 + color * 100 + star)?.exp ?? 0));
    return need >= 999999 ? 0 : need;
}
/** 洗炼属性池：type 2/3 → id 1..5；type 1/4 → id 6..10；四象(5~8) → 空 */
export function poolIdsFor(type: number): number[] {
    if (type === 2 || type === 3)
        return [1, 2, 3, 4, 5];
    if (type === 1 || type === 4)
        return [6, 7, 8, 9, 10];
    return [];
}
/** 洗炼属性池 → 真实属性：`"13"[100000 + 100*tlLev + poolId].attr` */
export function jadePoolAttr(data: GameData, tlLev: number, poolId: number): Record<string, number> | undefined {
    if (poolId <= 0)
        return undefined;
    return data.record<{
        attr?: Record<string, number>;
    }>('hero_jade_data', '13', 100000 + 100 * Math.max(0, Math.trunc(tlLev)) + poolId)?.attr;
}
/** 给玉石**追加**一条随机洗炼属性（升 1 阶加 1 条，上限 5 条），返回池 id */
export function rollNewAttr(data: GameData, entry: {
    exattr?: unknown;
}, type: number, tlLev: number): number | null {
    const ex = asExattr(entry);
    let used = 0;
    for (let i = 0; i < 5; i++) {
        if (ex.some((e) => Number(e.type) === EquipAttrType.ysAttr1 + i))
            used += 1;
    }
    if (used >= 5)
        return null;
    const pool = poolIdsFor(type);
    if (pool.length === 0)
        return null;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    setExattr(ex, EquipAttrType.ysAttr1 + used, pick);
    /** 提炼等级只影响数值，不在这里体现；保留参数便于将来加"按 tlLev 过滤池"的规则 */
    void tlLev;
    void data;
    return pick;
}
/** 玉石强化等级/经验一起写（`exattr` 7/8） */
export function applyJadeLevel(entry: {
    exattr?: unknown;
    lev?: number;
}, star: number, exp: number): void {
    const ex = asExattr(entry);
    setExattr(ex, EquipAttrType.ysLev, star);
    setExattr(ex, EquipAttrType.ysExp, exp);
    /** ★ 顶层 `lev` 是历史遗留（`jadeAttrOf` 老代码读它）—— 一并写，避免两处口径不一致 */
    entry.lev = star;
}
/** 该类型玉石对应的粉尘 base_id（`hero_jade_exp` 的 8 行，type 1..8） */
export function dustIdOf(data: GameData, type: number): number {
    for (const row of data.records<{
        exp_id?: number;
        type?: number;
    }>('hero_jade_data', 'hero_jade_exp')) {
        if (Number(row.type) === Number(type))
            return Number(row.exp_id ?? 0);
    }
    return 0;
}
function asExattr(entry: {
    exattr?: unknown;
}): Exattr[] {
    if (!Array.isArray(entry.exattr))
        entry.exattr = [];
    return entry.exattr as Exattr[];
}
