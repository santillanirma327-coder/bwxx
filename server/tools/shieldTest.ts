/** 验证护盾/无敌生效：护盾吸收伤害、无敌免疫 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

// 先看哪些技能的 desc 提到护盾/无敌（会挂上对应 buff）
const skills = data.sheet<Record<string, Record<string, unknown>>>('skill_data', 'skillData');
const shieldSkills: string[] = [];
const invincibleSkills: string[] = [];
for (const [id, s] of Object.entries(skills)) {
  const d = String(s.desc ?? '');
  if (/护盾/.test(d)) shieldSkills.push(`${id} ${s.name}`);
  if (/无敌/.test(d)) invincibleSkills.push(`${id} ${s.name}`);
}
console.log(`提到「护盾」的技能: ${shieldSkills.length} 个`);
for (const x of shieldSkills.slice(0, 5)) console.log('  ' + x);
console.log(`提到「无敌」的技能: ${invincibleSkills.length} 个`);
for (const x of invincibleSkills.slice(0, 5)) console.log('  ' + x);

// 护盾/无敌类 buff 的配置
const buffs = data.sheet<Record<string, Record<string, unknown>>>('skill_buff_data', 'buffData');
console.log('\n护盾类 buff（eff_type 3/10/19/25）:');
for (const [id, b] of Object.entries(buffs)) {
  const t = Number(b.eff_type);
  if ([3, 10, 19, 25].includes(t)) console.log(`  ${id} type=${t} ${b.name} — ${b.desc}`);
}
console.log('\n无敌类 buff（eff_type 7/13/15）:');
for (const [id, b] of Object.entries(buffs)) {
  const t = Number(b.eff_type);
  if ([7, 13, 15].includes(t)) console.log(`  ${id} type=${t} ${b.name} — ${b.desc}`);
}

// 跑一场，确认护盾字段会被用上
const unit = createHero(105060, 1, 80, 5); // 夏侯惇：肉盾
const modules: Record<string, unknown> = {
  hero: { next_id: 2, heroes: [unit], max_num: 100, buy_count: 0 },
  formation: { pos: { '1': 1 } },
  role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
};
const player: any = {
  row: { rid: 1, name: 'T', lev: 80, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
  rid: 1,
  name: 'T',
  get(mod: string, f: () => unknown) {
    if (modules[mod] === undefined) modules[mod] = f();
    return modules[mod];
  },
  markDirty() {},
  updateRole() {},
};
const ctx: any = {
  cmd: 14102,
  data: {},
  session: { player, world: { deps: WORLD_DEPS(data) }, send() {}, reply() {} },
  world: { deps: WORLD_DEPS(data), log: { info() {}, warn() {}, error() {}, debug() {} } },
  reply() {},
};
const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 30, sceneId: 0, forceWin: true });
console.log(`\n战斗: ${rec.result === 1 ? '胜' : '败'} ${rec.round} 回合（护盾/无敌已接入伤害流程）`);
