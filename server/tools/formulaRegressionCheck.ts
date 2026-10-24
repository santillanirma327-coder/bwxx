/**
 * MIGRATE-1.2 回归对照：第 10 关 6 人队 0% 胜率是否由新公式引入。
 * 手工实现「旧公式」（减法防御 + 随机浮动），在**同一批单位**上模拟两种公式各 N 场。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { enemyUnits, ourUnits } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

const ctx: any = { world: { deps: WORLD_DEPS(data), log: { info() {}, warn() {}, error() {}, debug() {} } } };
const save = [101010, 102020, 103030, 104040, 105050, 106060].map((b, i) => createHero(b, i + 1, 1, 1));
const modules: Record<string, unknown> = {
  hero: { next_id: 7, heroes: save, max_num: 100, buy_count: 0 },
  formation: { pos: Object.fromEntries(save.map((h, i) => [String(i + 1), h.id])) },
  role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
};
const player: any = {
  row: { rid: 1, name: 'T', lev: 1, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
  rid: 1, name: 'T',
  get(mod: string, factory: () => unknown) { if (modules[mod] === undefined) modules[mod] = factory(); return modules[mod]; },
  markDirty() {}, updateRole() {},
};
const ourHpTotal = 0;

const ours = ourUnits(ctx, player);
const foes = enemyUnits(ctx, 10, 5, ours.length, ourHpTotal);
console.log(`我方 ${ours.length} 人: 总血=${ours.reduce((a, u) => a + u.hp_max, 0)} 总攻=${ours.reduce((a, u) => a + u.atk, 0)}`);
console.log(`敌方 ${foes.length} 人: 总血=${foes.reduce((a, u) => a + u.hp_max, 0)} 总攻=${foes.reduce((a, u) => a + u.atk, 0)} 防=${foes.map((f) => f.def).join(',')} 法防=${foes.map((f) => f.spellDef).join(',')}`);

const SCALE = 0.45;
const CRIT = 0.15;

function battle(formula: 'old' | 'new', seed: number): 'win' | 'lose' {
  const hpO = ours.map((u) => u.hp_max);
  const hpF = foes.map((u) => u.hp_max);
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let round = 0; round < 20; round++) {
    // 我方每人出手一次（普攻 rate=10000，简化：都按普攻算）
    for (let i = 0; i < ours.length; i++) {
      const t = hpF.findIndex((h) => h > 0);
      if (t < 0) return 'win';
      const a = ours[i]!;
      const f = foes[t]!;
      let dmg: number;
      if (formula === 'old') {
        const variance = 0.9 + ((round + 1) * 37) % 40 / 100;
        const crit = rnd() < CRIT ? 1.5 : 1;
        dmg = Math.max(1, Math.round((a.atk * variance - f.def * 0.5) * 1.0 * SCALE * crit));
      } else {
        const crit = rnd() < CRIT ? 1.5 : 1;
        const red = Math.min(0.75, Math.max(0, f.def * 0.001));
        dmg = Math.max(1, Math.round(a.atk * 1.0 * (1 - red) * crit * SCALE));
      }
      hpF[t] = Math.max(0, hpF[t] - dmg);
    }
    if (!hpF.some((h) => h > 0)) return 'win';
    for (let i = 0; i < foes.length; i++) {
      const t = hpO.findIndex((h) => h > 0);
      if (t < 0) return 'lose';
      const f = foes[i]!;
      const o = ours[t]!;
      let dmg: number;
      if (formula === 'old') {
        const variance = 0.9 + ((round + 1) * 37) % 40 / 100;
        const crit = rnd() < CRIT ? 1.5 : 1;
        dmg = Math.max(1, Math.round((f.atk * variance - o.def * 0.5) * SCALE * crit));
      } else {
        const crit = rnd() < CRIT ? 1.5 : 1;
        const red = Math.min(0.75, Math.max(0, o.def * 0.001));
        dmg = Math.max(1, Math.round(f.atk * (1 - red) * crit * SCALE));
      }
      hpO[t] = Math.max(0, hpO[t] - dmg);
    }
    if (!hpO.some((h) => h > 0)) return 'lose';
  }
  return 'lose';
}

const N = 2000;
for (const formula of ['old', 'new'] as const) {
  let win = 0;
  for (let i = 0; i < N; i++) if (battle(formula, i + 1) === 'win') win++;
  console.log(`${formula === 'old' ? '旧公式(减法防御)' : '新公式(双防分离)'} 第10关 6人队 胜率: ${(win / N * 100).toFixed(1)}%`);
}
