/**
 * ★★★ **神兵（hero_weapon_data）战力回归**（离线，不需要服务端）
 *
 *   node server/tools/weaponFcTest.ts
 *
 * ## 配置依据
 * - `hero_weapon_data#base_info`: `{weapon_id, need_star}` —— 神兵就是 `item_data` 里 **group=11** 的道具
 *   （例：`11105010` = 九幽墨羽扇(司马懿专属)，本体 attr = 3000/450/150/150）
 * - `hero_weapon_data#strengthen[lev].attr`（**逐级绝对值，不是累计**）：
 *   `+1 → 280/42/14/14`、`+5 → 1400/210/70/70`、`+25 → 12800/1920/640/640`、
 *   `+50 → 42800/6420/2140/2140`、`+100 → 224300/33645/11215/11215`
 * - 装在哪：`hero.weapon_list`（`EquipEntry { id, base_id, pos, lev }`）
 *
 * ## fc 权重（客户端 `getAttrCoef`，已核对）
 * `攻击×1 + 物防×3 + 法防×3 + 生命×0.15`（`fightFactor = 1`）
 */
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroAttrs, heroFightCapacity, weaponAttrOf } from '../src/game/services/fighting.ts';

process.chdir(path.resolve('.'));
const cfg = loadConfig();
const data = new GameData(cfg.configDir);

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, detail = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`);
};

/** 用司马懿（有专属神兵 11105010）做样本 */
const base = data.record<{ career?: unknown; attr?: unknown; star?: unknown; name?: unknown }>('hero_data', 'heroBase', 105010);
check('样本武将 = 司马懿(105010)', String(base?.name ?? '').includes('司马懿'), `name=${base?.name} career=${base?.career}`);

const heroBase = { base_id: 105010, lev: 100, star: 6, stage: 0 };
const fcNoWeapon = heroFightCapacity(data, heroBase, base);
console.log(`\n无神兵：fc = ${fcNoWeapon}`);

/** 逐级验证：+1 / +5 / +25 / +50 / +100 */
const rows: [number, number, number, number, number][] = [
  [1, 280, 42, 14, 14],
  [5, 1400, 210, 70, 70],
  [25, 12800, 1920, 640, 640],
  [50, 42800, 6420, 2140, 2140],
  [100, 224300, 33645, 11215, 11215],
];
console.log('\n=== ① strengthen[lev].attr 与我们读出来的是否一致 ===');
for (const [lev, hp, atk, pdef, sdef] of rows) {
  const attrs = weaponAttrOf(data, [{ id: 1, base_id: 11105010, pos: 0, lev }]);
  /** 注意：weaponAttrOf 里也含本体 attr(3000/450/150/150)，所以比 strengthen 行大 */
  const expectHp = hp + 3000;
  const expectAtk = atk + 450;
  check(
    `+${lev} 级：生命 ${expectHp} / 攻击 ${expectAtk} / 双防 ${pdef + 150}`,
    attrs['11'] === expectHp && attrs['13'] === expectAtk && attrs['29'] === pdef + 150 && attrs['30'] === sdef + 150,
    `实际 ${JSON.stringify(attrs)}`
  );
}

console.log('\n=== ② 装上神兵后 fc 必须变大（且与手算一致）===');
for (const [lev, hp, atk] of rows) {
  const fc = heroFightCapacity(data, { ...heroBase, weapon_list: [{ id: 1, base_id: 11105010, pos: 0, lev }] }, base);
  /** 手算增量：Δ(hp)×0.15 + Δ(atk)×1 + Δ(双防)×3 + 本体 attr 同样计入 */
  const attrMap = heroAttrs(data, { ...heroBase, weapon_list: [{ id: 1, base_id: 11105010, pos: 0, lev }] }, base);
  const dHp = attrMap.get(11)! - heroAttrs(data, heroBase, base).get(11)!;
  const dAtk = attrMap.get(13)! - heroAttrs(data, heroBase, base).get(13)!;
  const dDef = attrMap.get(29)! - heroAttrs(data, heroBase, base).get(29)!;
  const raw = dHp * 0.15 + dAtk * 1 + dDef * 3 * 2;
  const lo = Math.floor(raw * 0.9);
  const hi = Math.ceil(raw * 1.1);
  check(`+${lev} 后 fc ${fcNoWeapon} → ${fc}（增量 ${fc - fcNoWeapon}）`, fc > fcNoWeapon && fc - fcNoWeapon >= lo && fc - fcNoWeapon <= hi, `手算≈${Math.round(raw)}（±10%）`);
}

console.log('\n=== ③ 边界：没神兵 / 未强化 / 未知 base_id 都不能出错 ===');
check('weapon_list 为空 → 不加属性', Object.keys(weaponAttrOf(data, [])).length === 0, '');
check('未知 base_id → 不加属性', Object.keys(weaponAttrOf(data, [{ id: 1, base_id: 999999, pos: 0, lev: 100 }])).length === 0, '');
const zero = weaponAttrOf(data, [{ id: 1, base_id: 11105010, pos: 0, lev: 0 }]);
check('lev=0（未强化）→ 只有本体属性', zero['11'] === 3000 && zero['13'] === 450, JSON.stringify(zero));
check('非数组入参不崩', Object.keys(weaponAttrOf(data, null)).length === 0, '');

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
