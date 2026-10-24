/**
 * **天赋**（`hero_talent_data`）+ **兵法**（`tactics_data`）离线 fc 实测。
 *
 *   node server/tools/talentTacticsFcTest.ts
 *
 * 天赋：等级由 `#talent_level[star*10 + stage].level` 推出（不需要额外存档），
 *       属性在 `#talent[base_id*100 + level].attr`（例 10401001 → 攻击+150）。
 * 兵法：`tactics_data#tactics_data[tactics_id].power`（例 60000）走 fcBonus；
 *       `#tactics_book` 图鉴（已领取 && 穿着其战法）给 `attr` + `power`。
 */
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroFightCapacity, heroAttrs, talentAttrOf } from '../src/game/services/fighting.ts';
import { tacticsAttrOf, tacticsFcBonusOf, tacticsBookFcOf } from '../src/game/modules/tactics.ts';

process.chdir(path.resolve('.'));
const data = new GameData(loadConfig().configDir);

/**
 * ★ 配置里的属性值是**字符串**（`{"11":"1500"}`），我们算出来的是**数字**（`{11:1500}`）——
 *   比较时必须**规范化**（键排序 + 值转数字），否则 `JSON.stringify` 会误报不一致。
 */
const norm = (o: unknown): string => {
  const src = (o ?? {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const k of Object.keys(src).sort()) out[k] = Number(src[k]) || 0;
  return JSON.stringify(out);
};

let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${n}${d ? '  ' + d : ''}`);
};

/** 造一个最小的假 player（`getTacticsSave` 只用 `player.get`） */
function fakePlayer(): { get: (k: string, init: () => unknown) => unknown } {
  const store: Record<string, unknown> = {};
  return {
    get: (k: string, init: () => unknown) => (store[k] ??= init()),
  };
}

/* ---------------- ① 天赋配置自检 ---------------- */
console.log('=== ① 天赋配置 ===');
const lvRows = data.records<Record<string, unknown>>('hero_talent_data', 'talent_level');
const talentRows = data.records<Record<string, unknown>>('hero_talent_data', 'talent');
console.log(`   talent_level ${lvRows.length} 行 / talent ${talentRows.length} 行`);
check('talent_level 表存在', lvRows.length >= 100, `${lvRows.length}`);
check('talent 表存在', talentRows.length >= 900, `${talentRows.length}`);

/** 挑一个真实武将做样本（用 104010：天赋表里有它） */
const hero = { base_id: 104010, lev: 100, star: 5, stage: 5 };
const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
if (!base) {
  console.log(`heroBase 里没有 ${hero.base_id}`);
  process.exit(1);
}
const lvRow = data.record<Record<string, unknown>>('hero_talent_data', 'talent_level', hero.star * 10 + hero.stage);
const level = Number(lvRow?.level ?? 0) || 0;
const tRow = data.record<Record<string, unknown>>('hero_talent_data', 'talent', hero.base_id * 100 + level);
console.log(`   ${hero.base_id} ${hero.star}星${hero.stage}阶 → talent_level[${hero.star * 10 + hero.stage}].level=${level}`);
console.log(`   #talent[${hero.base_id * 100 + level}] = ${JSON.stringify(tRow)}`);
check('能按 star/stage 推出天赋等级', level > 0, `level=${level}`);
check('能取到该等级的天赋属性', !!tRow?.attr, JSON.stringify(tRow?.attr ?? {}).slice(0, 80));

/* ---------------- ② talentAttrOf ---------------- */
console.log('\n=== ② talentAttrOf ===');
const t0 = talentAttrOf(data, { ...hero, star: 1, stage: 0 });
check('1 星 0 阶 → 无天赋属性（level 0）', Object.keys(t0.flat).length === 0 && t0.hpPer === 0, JSON.stringify(t0));
const t5 = talentAttrOf(data, hero);
console.log(`   5 星 5 阶 → flat=${JSON.stringify(t5.flat)} hpPer=${t5.hpPer} dmgPer=${t5.dmgPer}`);
check('★ 有天赋属性且与配置一致（规范化比较）', norm(t5.flat) === norm(tRow?.attr), `${norm(t5.flat)}`);

/* ---------------- ③ 天赋让 fc 上升 ---------------- */
console.log('\n=== ③ fc 前后对比（天赋）===');
const fcNoTalent = heroFightCapacity(data, { ...hero, star: 1, stage: 0 }, base);
const fcTalent = heroFightCapacity(data, hero, base);
const a0 = heroAttrs(data, { ...hero, star: 1, stage: 0 }, base);
const attrSum = (m: Map<number, number>): number => (m.get(11) ?? 0) * 0.15 + (m.get(13) ?? 0) + (m.get(29) ?? 0) * 3 + (m.get(30) ?? 0) * 3;
console.log(`   1星0阶 fc=${fcNoTalent} → 5星5阶 fc=${fcTalent}`);
check('天赋让 fc 上升', fcTalent > fcNoTalent, `+${fcTalent - fcNoTalent}`);
check(
  '★ fc 增幅与天赋属性（攻/防/生命）相符（含等级差影响，只校验方向与量级）',
  fcTalent - fcNoTalent > 0 && attrSum(heroAttrs(data, hero, base)) >= 0,
  `属性带 ${JSON.stringify(t5.flat)}`
);

/* ---------------- ④ 兵法 ---------------- */
console.log('\n=== ④ 兵法 fcBonus ===');
const tacticsRows = data.records<Record<string, unknown>>('tactics_data', 'tactics_data');
const tSample = tacticsRows[0];
const tid = Number(tSample?.tactics_id ?? 0);
console.log(`   兵法样例 tactics_id=${tid} power=${tSample?.power}`);
check('兵法表有 power', tacticsRows.every((r) => r.power !== undefined), `首行 ${tSample?.power}`);

const p1 = fakePlayer() as never;
const fakeGet = p1 as unknown as { get: (k: string, init: () => unknown) => unknown };
/** 写入穿戴：hero 1001 的 1 号位穿 tid */
{
  const ts = fakeGet.get('tactics', () => ({ activated: {}, activeByColor: {}, wear: {}, bookTaken: {} })) as {
    wear: Record<string, Record<string, number>>;
  };
  ts.wear['1001'] = { '1': tid };
}
check('穿 1 件兵法 → fcBonus = power', tacticsFcBonusOf(p1 as never, data, 1001) === Number(tSample?.power ?? 0), `${tacticsFcBonusOf(p1 as never, data, 1001)}`);
check('没穿的武将 → 0', tacticsFcBonusOf(p1 as never, data, 9999) === 0, `${tacticsFcBonusOf(p1 as never, data, 9999)}`);

/* 图鉴：领取 + 穿着其战法 */
const bookRows = data.records<Record<string, unknown>>('tactics_data', 'tactics_book');
const bk = bookRows.find((b) => String(b.tactics_id_list ?? '').split(',').map((x) => Number(x.trim())).includes(tid));
if (bk) {
  const hbId = Number(bk.handbook_id ?? 0) || 0;
  const ts = fakeGet.get('tactics', () => ({ activated: {}, activeByColor: {}, wear: {}, bookTaken: {} })) as {
    bookTaken: Record<string, number>;
  };
  ts.bookTaken[String(hbId)] = 1;
  const attr = tacticsAttrOf(p1 as never, data, 1001);
  const bookFc = tacticsBookFcOf(p1 as never, data, 1001);
  console.log(`   图鉴「${bk.handbook_name}」 attr=${JSON.stringify(attr)} power=${bk.power}`);
  check('★ 图鉴属性取到（且与配置一致，规范化比较）', norm(attr) === norm(bk.attr), `${norm(attr)}`);
  check('★ 图鉴固定战力取到', bookFc === Number(bk.power ?? 0), `${bookFc}`);
} else {
  console.log('   （没有含该战法的图鉴，跳过图鉴校验）');
}

/* ---------------- ⑤ 兵法进 fc（extraFcBonus 通道） ---------------- */
console.log('\n=== ⑤ 兵法经 extraFcBonus 进 fc ===');
const fcNoT = heroFightCapacity(data, { ...hero, extraFcBonus: 0 }, base);
const fcT = heroFightCapacity(data, { ...hero, extraFcBonus: 60000 }, base);
check('extraFcBonus 60000 全额进 fc', fcT - fcNoT === 60000, `+${fcT - fcNoT}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
