/** Offline rune/soul/book diagnostic using the current manual-activation contract.
 * Run from either repository root or server/: node server/tools/runeFcTest.ts. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroFightCapacity, heroAttrs, attrMapToList, fightCapacity, runeFcBonusOf, runeHandbookOf } from '../src/game/services/fighting.ts';
import { slotRealms } from '../src/game/services/runeRules.ts';
process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const data = new GameData(loadConfig().configDir);
let pass = 0, fail = 0;
const check = (name: string, ok: boolean, detail = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`); };
const runes = data.records<any>('hero_rune_data', '2'), souls = data.records<any>('hero_rune_data', '5');
const rune = data.record<any>('hero_rune_data', '2', 9003001), soul = data.record<any>('hero_rune_data', '5', 8110101), book = data.record<any>('hero_rune_data', '4', 1);
if (!rune || !soul || !book)
    throw Error('Missing configured diagnostic samples');
console.log('=== Equipped fixed power, attribute power and activated books ===');
check('兵符表包含固定fight', runes.length > 0 && runes.every(r => Number.isFinite(Number(r.fight))));
check('魂石表包含固定power', souls.length > 0 && souls.every(s => Number.isFinite(Number(s.power))));
check('无兵符固定战力为0', runeFcBonusOf(data, { rune_id: 0, soul_list: [] }) === 0);
const equipped = { rune_id: 9003001, soul_list: [] as {
        pos: number;
        soul_base_id: number;
    }[] };
check('佩戴兵符只取得本身固定战力，不自动激活图鉴', runeFcBonusOf(data, equipped) === Number(rune.fight));
const one = { ...equipped, soul_list: [{ pos: 1, soul_base_id: 8110101 }] };
check('一颗合法魂石固定战力单独累计', runeFcBonusOf(data, one) === Number(rune.fight) + Number(soul.power));
const handbook = (books: number[]) => runeHandbookOf(data, { get() { return { runes: [9003001, 9003002], books }; } } as never);
check('集齐未激活仍无图鉴加成', handbook([]).fcBonus === 0 && Object.keys(handbook([]).flat).length === 0);
const active = handbook([1]);
check('手动激活的玩家图鉴取得配置固定power', active.fcBonus === Number(book.power));
check('图鉴属性单独累计', Object.entries(book.attr).every(([key, value]) => active.flat[key] === Number(value)));
const hero = { base_id: 105010, lev: 100, star: 5, stage: 0 }, base = data.record<any>('hero_data', 'heroBase', hero.base_id);
if (!base)
    throw Error('Missing hero diagnostic sample');
const bare = { ...hero, rune_id: 0, soul_list: [] }, bareFc = heroFightCapacity(data, bare, base), bareAttrFc = fightCapacity(attrMapToList(heroAttrs(data, bare, base)));
const verifyTotal = (name: string, equipment: typeof one, fixed: number, extra?: {
    flat: Record<string, number>;
    fcBonus: number;
}) => {
    const target = { ...hero, ...equipment, extraFlat: extra?.flat, extraFcBonus: extra?.fcBonus ?? 0 };
    const attributeDelta = fightCapacity(attrMapToList(heroAttrs(data, target, base))) - bareAttrFc;
    const actual = heroFightCapacity(data, target, base) - bareFc, expected = fixed + (extra?.fcBonus ?? 0) + attributeDelta;
    check(name, actual === expected, `属性${attributeDelta} + 固定${fixed + (extra?.fcBonus ?? 0)} = ${actual}`);
};
verifyTotal('完整战力同时包含装备属性和固定战力', one, Number(rune.fight) + Number(soul.power));
// Construct legal distinct-group souls for the actual configured slot realms.
const groups = new Set<number>();
const legal = slotRealms(data, 9003001).map((realm, index) => {
    const row = souls.find(s => Number(s.level) === 1 && !groups.has(Number(s.group)) && (realm === 0 || Number(s.realm) === realm));
    if (!row)
        throw Error('No legal diagnostic soul for slot ' + (index + 1));
    groups.add(Number(row.group));
    return { pos: index + 1, soul_base_id: Number(row.soul_id) };
});
const legalFixed = Number(rune.fight) + legal.reduce((sum, s) => sum + Number(data.record<any>('hero_rune_data', '5', s.soul_base_id).power), 0);
check('实际槽数和不同组魂石正确累计固定战力', runeFcBonusOf(data, { rune_id: 9003001, soul_list: legal }) === legalFixed, `${legal.length}槽，${legalFixed}`);
verifyTotal('多槽合法装备的完整战力', { rune_id: 9003001, soul_list: legal }, legalFixed);
const repeated = Array.from({ length: 6 }, (_, i) => ({ pos: i + 1, soul_base_id: 8110101 + i }));
check('同组重复和越界魂石不增加固定战力', runeFcBonusOf(data, { rune_id: 9003001, soul_list: repeated }) === Number(rune.fight) + Number(soul.power));
verifyTotal('激活图鉴后额外包含玩家图鉴属性和power', one, Number(rune.fight) + Number(soul.power), active);
console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exitCode = fail ? 1 : 0;
