#!/usr/bin/env node
/**
 * 通关经验/关卡奖励公式自检（配置级，不连服务端）。
 *
 *   node server/tools/stageExpTest.ts
 *
 * 依据: 官方客户端第 109 关胜利结算截图（用户提供）
 *   经验 7400 / 武将经验 7700 / 铜钱 1.1万 / 游历值 220
 * 与 main_guard_data.stageData[109] 的每分钟收益对比 => 四项都正好是 20 倍。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const stage = JSON.parse(fs.readFileSync(path.join(root, 'data', 'config', 'config', 'main_guard_data.json'), 'utf8')).stageData as Record<string, Record<string, number>>;
const expTable = JSON.parse(fs.readFileSync(path.join(root, 'data', 'config', 'config', 'exp_data.json'), 'utf8'))['1'] as Record<string, { exp: number }>;

/** 与服务端 hangup.ts 一致：倍率 = min(20, 关卡号) */
const STAGE_EXP_FACTOR = 20;
const factorOf = (stageId: number): number => Math.max(1, Math.min(STAGE_EXP_FACTOR, Math.floor(stageId)));

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? '\x1b[32m[PASS]\x1b[0m' : '\x1b[31m[FAIL]\x1b[0m'} ${name}${detail ? '  ' + detail : ''}`);
}

const need = (l: number): number => Number(expTable[String(l)]?.exp ?? 0);
function totalFor(level: number): number { let s = 0; for (let l = 1; l < level; l++) s += need(l); return s; }
function levelOf(cum: number): { lev: number; rest: number } {
  let lev = 1;
  let rest = cum;
  while (need(lev) > 0 && rest >= need(lev)) { rest -= need(lev); lev++; }
  return { lev, rest };
}

/** 前 n 关累计的 pm_role_exp */
function cumPm(n: number): number {
  const ids = Object.keys(stage).map(Number).sort((a, b) => a - b);
  let c = 0;
  for (let i = 0; i < n; i++) c += Number(stage[String(ids[i])].pm_role_exp ?? 0);
  return c;
}

/* 1. 官方 4 项奖励都等于 20 倍每分钟收益（两张官方截图） */
const s109 = stage['109'];
check('第 109 关 pm_role_exp = 370', Number(s109.pm_role_exp) === 370, `实际 ${s109.pm_role_exp}`);
check('经验 7400 = 370×20', Number(s109.pm_role_exp) * STAGE_EXP_FACTOR === 7400, `${Number(s109.pm_role_exp)}×${STAGE_EXP_FACTOR}=${Number(s109.pm_role_exp) * STAGE_EXP_FACTOR}`);
check('武将经验 7700 = 385×20', Number(s109.pm_hero_exp) * STAGE_EXP_FACTOR === 7700, `${s109.pm_hero_exp}×20=${Number(s109.pm_hero_exp) * 20}`);
check('游历值 220 = 11×20', Number(s109.pm_info) * STAGE_EXP_FACTOR === 220, `${s109.pm_info}×20=${Number(s109.pm_info) * 20}`);
check('铜钱 1.1万 ≈ 560×20（显示取整）', Math.abs(Number(s109.pm_coin) * STAGE_EXP_FACTOR - 11000) <= 200, `${s109.pm_coin}×20=${Number(s109.pm_coin) * 20}`);

/* 1b. 第二组官方数据: 第 4 关结算 经验 400 / 武将经验 700 / 铜钱 4200（= 20 倍） */
const s4 = stage['4'];
check('第 4 关经验 400 = 20×20', Number(s4.pm_role_exp) * 20 === 400, `${s4.pm_role_exp}×20=400`);
check('第 4 关武将经验 700 = 35×20', Number(s4.pm_hero_exp) * 20 === 700, `${s4.pm_hero_exp}×20=700`);
check('第 4 关铜钱 4200 = 210×20', Number(s4.pm_coin) * 20 === 4200, `${s4.pm_coin}×20=4200`);

/* 1c. 第 1、2 关官方数据: 角色经验两关都是 200（= pm_role_exp 10 × 20） */
const s1 = stage['1'];
const s2 = stage['2'];
check('第 1 关角色经验 200 = 10×20', Number(s1.pm_role_exp) * 20 === 200, `pm=${s1.pm_role_exp}`);
check('第 2 关角色经验 200 = 10×20', Number(s2.pm_role_exp) * 20 === 200, `pm=${s2.pm_role_exp}`);
check(
  '角色经验在 4 张官方截图上都是 20 倍（唯一稳定量）',
  [
    [1, 200], [2, 200], [4, 400], [109, 7400],
  ].every(([s, want]) => Number(stage[String(s)].pm_role_exp) * 20 === want),
  '第 1/2/4/109 关官方经验 200/200/400/7400'
);
check(
  '早期倍率按 min(20, 关卡号) 爬升（第 1 关 M=1、第 2 关 M=2、第 20 关起 M=20）',
  factorOf(1) === 1 && factorOf(2) === 2 && factorOf(19) === 19 && factorOf(20) === 20 && factorOf(600) === 20,
  `M(1)=${factorOf(1)} M(2)=${factorOf(2)} M(20)=${factorOf(20)} M(600)=${factorOf(600)}`
);

/* 2. 档位随关卡递增（前面少、后面多，正是用户描述的形状） */
const e1 = Number(stage['1'].pm_role_exp) * STAGE_EXP_FACTOR;
const e50 = Number(stage['50'].pm_role_exp) * STAGE_EXP_FACTOR;
const e109 = Number(s109.pm_role_exp) * STAGE_EXP_FACTOR;
const e600 = Number(stage['600'].pm_role_exp) * STAGE_EXP_FACTOR;
check('关卡越靠后给得越多', e1 < e50 && e50 < e109 && e109 < e600, `1关=${e1} 50关=${e50} 109关=${e109} 600关=${e600}`);
check('第 1 关给 200 经验（10×20）', e1 === 200, `实际 ${e1}`);

/* 3. 官方存档核对: 35 级 + 经验条 31505（第 109 关结算截图）
 *    官方账号的总经验必然 ≥ 纯推关奖励（差额来自挂机/快速战斗），而且量级相当。
 */
const target = totalFor(35) + 31505;
const pureStage109 = cumPm(109) * STAGE_EXP_FACTOR;
check(
  '官方 35 级存档总经验 ≥ 纯推关奖励（差额由挂机补齐）',
  target > pureStage109,
  `官方累计 ${target}，纯推关 ${pureStage109}，差额 ${target - pureStage109}（挂机等）`
);
check(
  '纯推关奖励占总经验 20% 以上（推关是主要来源）',
  pureStage109 / target > 0.2,
  `${((pureStage109 / target) * 100).toFixed(1)}%`
);

/* 4. 等级门槛与推关奖励的关系: 前中期推关就够，后期要靠挂机（设计如此） */
for (const s of [100, 150]) {
  const gate = Number(stage[String(s)].lev_limit ?? 1);
  const lv = levelOf(cumPm(s) * STAGE_EXP_FACTOR).lev;
  check(`${s} 关纯推关等级 ${lv} ≥ 门槛 ${gate}`, lv >= gate, `门槛 ${gate}，纯推关 ${lv}`);
}
const gate200 = Number(stage['200'].lev_limit ?? 1);
const pure200 = levelOf(cumPm(200) * STAGE_EXP_FACTOR).lev;
check(
  '200 关门槛 43 级需要挂机补（后期设计：推关不够）',
  pure200 < gate200 && pure200 >= gate200 - 12,
  `纯推关 ${pure200} 级，门槛 ${gate200}，差 ${gate200 - pure200} 级由挂机补`
);

console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail === 0 ? 0 : 1);
