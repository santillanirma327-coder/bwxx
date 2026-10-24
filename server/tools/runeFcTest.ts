/**
 * **符文**（`hero_rune_data`）离线 fc 实测。
 *
 *   node server/tools/runeFcTest.ts
 *
 * 配置事实：
 * - `hero_rune_data#2`（24 行）：`{rune_id, quality, name, fight, attr, skill}`，例 `fight = 120000`；
 * - `hero_rune_data#5`（220 行）：`{soul_id, group, level, quality, attr, realm, power}`，例 `power = 15000`；
 * - `hero_rune_data#4`（9 行）：图鉴 `{handbook_name, rune_id_list, attr{11,13}, power}`；
 * - `hero.rune_id` + `hero.soul_list[{pos, soul_base_id}]`（`R20001` 同名下发）。
 *
 * 符文对 fc 的贡献是**配置直给的固定战力**（`fight`/`power`），不是属性权重 ⇒ 走 fcBonus 通道。
 */
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroFightCapacity, runeFcBonusOf } from '../src/game/services/fighting.ts';

process.chdir(path.resolve('.'));
const data = new GameData(loadConfig().configDir);

let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${n}${d ? '  ' + d : ''}`);
};

const hero = { base_id: 105010, lev: 100, star: 5, stage: 0 };
const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
if (!base) {
  console.log(`heroBase 里没有 ${hero.base_id}`);
  process.exit(1);
}

/* ---------------- ① 配置自检 ---------------- */
console.log('=== ① 配置事实 ===');
const runes = data.records<Record<string, unknown>>('hero_rune_data', '2');
const souls = data.records<Record<string, unknown>>('hero_rune_data', '5');
const runeSample = runes[0];
const soulSample = souls[0];
console.log(`   符文样例: rune_id=${runeSample?.rune_id} fight=${runeSample?.fight} name=${runeSample?.name}`);
console.log(`   符石样例: soul_id=${soulSample?.soul_id} power=${soulSample?.power} attr=${JSON.stringify(soulSample?.attr)}`);
const maxFight = Math.max(...runes.map((r) => Number(r.fight ?? 0) || 0));
const maxPower = Math.max(...souls.map((r) => Number(r.power ?? 0) || 0));
check('符文表有 fight 字段', runes.every((r) => r.fight !== undefined), `最大 ${maxFight}`);
check('符石表有 power 字段', souls.every((r) => r.power !== undefined), `最大 ${maxPower}`);
/**
 * ★ 图鉴加成（`#4`）：`rune_id_list` 命中就额外给 `power`
 *   —— 实测「游鱼走兽」命中 9003001 → +16000，所以期望值必须算上它。
 */
const hbBonus = (id: number): number =>
  data
    .records<Record<string, unknown>>('hero_rune_data', '4')
    .filter((h) => String(h.rune_id_list ?? '').split(',').map((x) => Number(x.trim()) || 0).includes(id))
    .reduce((a, h) => a + (Number(h.power ?? 0) || 0), 0);

/* ---------------- ② runeFcBonusOf ---------------- */
console.log('\n=== ② runeFcBonusOf ===');
const zero = runeFcBonusOf(data, { rune_id: 0, soul_list: [] });
check('没有符文时固定战力 = 0', zero === 0, `${zero}`);

const runeId = Number(runeSample?.rune_id ?? 0);
const soulId = Number(soulSample?.soul_id ?? 0);
const one = runeFcBonusOf(data, { rune_id: runeId, soul_list: [] });
check(
  `佩戴符文 ${runeId} → fight ${runeSample?.fight} + 图鉴 ${hbBonus(runeId)}`,
  one === Number(runeSample?.fight ?? 0) + hbBonus(runeId),
  `${one}`
);

const withSoul = runeFcBonusOf(data, { rune_id: runeId, soul_list: [{ pos: 1, soul_base_id: soulId }] });
check(
  `再加 1 颗符石 ${soulId} → +${soulSample?.power}`,
  withSoul === one + Number(soulSample?.power ?? 0),
  `${withSoul}`
);

/* 图鉴：找一条 rune_id_list 命中的符文 */
const hb = data.records<Record<string, unknown>>('hero_rune_data', '4').find((h) => String(h.rune_id_list ?? '').trim().length > 0);
if (hb) {
  const firstId = Number(String(hb.rune_id_list).split(',')[0].trim()) || 0;
  const withHb = runeFcBonusOf(data, { rune_id: firstId, soul_list: [] });
  const runeFight = Number(data.record<{ fight?: unknown }>('hero_rune_data', '2', firstId)?.fight ?? 0) || 0;
  check(
    `图鉴「${hb.handbook_name}」命中 rune_id=${firstId} → 额外 +${hb.power}`,
    withHb === runeFight + (Number(hb.power ?? 0) || 0),
    `${withHb} = ${runeFight} + ${hb.power}`
  );
}

/* ---------------- ③ fc 前后对比 ---------------- */
console.log('\n=== ③ fc 前后对比（100级/5星样本）===');
const fcNo = heroFightCapacity(data, { ...hero, rune_id: 0, soul_list: [] }, base);
const fcRune = heroFightCapacity(data, { ...hero, rune_id: runeId, soul_list: [{ pos: 1, soul_base_id: soulId }] }, base);
console.log(`   无符文 fc=${fcNo} → 符文${runeId}+1颗符石 fc=${fcRune}（+${fcRune - fcNo}）`);
check(
  '★★ 符文让 fc 增加 = fight + 图鉴 + power（配置直给）',
  fcRune - fcNo === Number(runeSample?.fight ?? 0) + hbBonus(runeId) + Number(soulSample?.power ?? 0),
  `+${fcRune - fcNo}`
);

/** 多颗符石（6 颗）应线性叠加 */
const sixSouls = souls.slice(0, 6).map((r, i) => ({ pos: i + 1, soul_base_id: Number(r.soul_id ?? 0) }));
const fcSix = heroFightCapacity(data, { ...hero, rune_id: runeId, soul_list: sixSouls }, base);
const expectSix =
  Number(runeSample?.fight ?? 0) + hbBonus(runeId) + souls.slice(0, 6).reduce((a, r) => a + (Number(r.power ?? 0) || 0), 0);
check(`6 颗符石 → +${expectSix}`, fcSix - fcNo === expectSix, `实际 +${fcSix - fcNo}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
