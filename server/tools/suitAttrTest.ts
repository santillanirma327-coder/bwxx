/**
 * 套装属性（\`hero_eqm_data#suitAttr\`）离线回归：按件数档位给万分比加成，并体现在 fc 上。
 *   node server/tools/suitAttrTest.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroAttrs, heroFightCapacity, suitPerOf } from '../src/game/services/fighting.ts';

process.chdir(path.resolve('.'));
const data = new GameData(loadConfig().configDir);

let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${n}${d ? '  ' + d : ''}`);
};

/**
 * `suitMap` 的**键**就是装备 `base_id`，而 `data.records()` 只给行值、不给键 ⇒
 * 这里**直接读配置文件**取键（生产代码走 `data.record('hero_eqm_data','suitMap', baseId)` 按键查，没问题）。
 */
const rawSuitMap = (
  JSON.parse(fs.readFileSync(path.join(loadConfig().configDir, 'config/hero_eqm_data.json'), 'utf8')) as {
    suitMap: Record<string, { suit_id?: number }>;
  }
).suitMap;
const suitId = 101;
const pieces: number[] = [];
for (const [k, v] of Object.entries(rawSuitMap)) {
  if (Number(v?.suit_id) === suitId) pieces.push(Number(k));
}
console.log('suit101 的装备 base_id:', pieces.join(', '));
const attrRows = data
  .records<Record<string, unknown>>('hero_eqm_data', 'suitAttr')
  .filter((r) => Number(r.suit_id) === suitId);
console.log('suit101 的档位:', JSON.stringify(attrRows));

const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', 105010);
const hero0 = { base_id: 105010, lev: 100, star: 6, stage: 0 };
const mk = (n: number) => ({
  ...hero0,
  eqm_list: pieces.slice(0, n).map((base_id, i) => ({ id: i + 1, base_id, pos: i })),
});

check('件数不足（1 件）时套装 per = 0', suitPerOf(data, mk(1).eqm_list).hpPer === 0 && suitPerOf(data, mk(1).eqm_list).dmgPer === 0, JSON.stringify(suitPerOf(data, mk(1).eqm_list)));

const per2 = suitPerOf(data, mk(2).eqm_list);
const per3 = suitPerOf(data, mk(3).eqm_list);
const per4 = suitPerOf(data, mk(4).eqm_list);
console.log('2 件 per:', JSON.stringify(per2), ' 3 件:', JSON.stringify(per3), ' 4 件:', JSON.stringify(per4));
check('2 件触发 {51:200} → hpPer=200', per2.hpPer === 200, JSON.stringify(per2));
check('3 件再触发 {53:300} → dmgPer=300 且 hpPer 仍 200', per3.dmgPer === 300 && per3.hpPer === 200, JSON.stringify(per3));
check('4 件再叠加 {51:100} → hpPer=300', per4.hpPer === 300, JSON.stringify(per4));

const fc0 = heroFightCapacity(data, hero0, base);
const fc4 = heroFightCapacity(data, mk(4), base);
console.log(`fc: 无套装 ${fc0} → 4 件套装 ${fc4}`);
check('★★ fc 变大（生命 +3% / 攻击 +3% 已按末尾放大生效）', fc4 > fc0, `+${fc4 - fc0}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
