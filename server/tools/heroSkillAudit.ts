/** Current configuration wiring audit; run from server/: node tools/heroSkillAudit.ts [--json].
 * Uses live ourUnits snapshots and battleTalentsOf, without claiming complete semantic parity. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { WORLD_DEPS } from './testEnv.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = new GameData(path.join(root, 'data', 'config'));
const heroes = data.sheet<any>('hero_data', 'heroBase');
const effects = data.sheet<any>('effect_data', 'skillEffectData');
const boneActions = new Set(['stand', 'move', 'hit', 'dead', 'attack1', 'attack2']);
const issues: { hero: number; skill: number; severity: 'error' | 'warning'; detail: string }[] = [];
const skills: { hero: number; name: string; kind: string; id: number; desc: string; snapshot: unknown }[] = [];
const emptyTalents = battleTalentsOf(data, { base_id: 0 });
const talents: { hero: number; name: string; level: number; wake: number; desc: string; mappedFields: string[];
  attributeKeys: string[]; attributeChecks: { clause: string; key: number; expected: number; actual: number; matched: boolean }[];
  unclassifiedClauses: string[]; review: string }[] = [];
// Independent description-to-configuration checks for rows handled by attributes or party auras.
const attributeRules: [RegExp, number][] = [
  [/^技能伤害(?:提升|\+)([\d.]+)%$/,98], [/^普攻伤害(?:提升|\+)([\d.]+)%$/,100],
  [/^技能治疗量提升([\d.]+)%$/,99], [/^被治疗量提升([\d.]+)%$/,85], [/^生命\+([\d.]+)%$/,51],
  [/^阵上武将攻击\+([\d.]+)%$/,89], [/^阵上武将生命\+([\d.]+)%$/,88],
  [/^阵上武将伤害\+([\d.]+)%$/,96], [/^阵上武将免伤\+([\d.]+)%$/,97], [/^阵上武将暴击概率\+([\d.]+)%$/,90],
  [/^阵上魏国武将伤害\+([\d.]+)%$/,126], [/^阵上蜀国武将免伤\+([\d.]+)%$/,128], [/^阵上群雄武将伤害\+([\d.]+)%$/,129],
  [/^阵上输出\/控制武将攻击\+([\d.]+)%$/,136], [/^阵上辅助\/肉盾武将生命\+([\d.]+)%$/,137],
  [/^阵上输出\/控制武将伤害\+([\d.]+)%$/,138], [/^阵上辅助\/肉盾武将免伤\+([\d.]+)%$/,139],
];
const deps = WORLD_DEPS(data);

for (const [key, base] of Object.entries(heroes)) {
  const hero = createHero(Number(key), 1, 100, 10); hero.stage = 5; hero.wake_lev = 1;
  const modules: Record<string, any> = { hero: { heroes: [hero] }, formation: { pos: { '1': 1 } } };
  const player: any = { rid: 1, name: 'Skill audit', row: { rid: 1, lev: 190 },
    get(k: string, init: () => unknown) { return modules[k] ??= init(); }, markDirty() {} };
  const world = { deps }, ctx: any = { world, session: { world, player, send() {} } };
  const unit = ourUnits(ctx, player)[0];
  for (const [kind, field] of [['normal', 'normal_skill'], ['anger', 'anger_skill'], ['combo', 'combo_skill']] as const) {
    const id = Number(base[field] ?? 0); if (!id) continue;
    const row = data.record<any>('skill_data', 'skillData', id);
    const problem = (severity: 'error' | 'warning', detail: string) => issues.push({ hero: Number(key), skill: id, severity, detail });
    if (!row) { problem('error', 'Missing skill_data row'); continue; }
    const snapshot = kind === 'normal' ? unit?.normal_info : kind === 'anger' ? unit?.anger_info : undefined;
    if (kind !== 'combo' && (!snapshot || unit?.[field] !== id)) problem('error', 'Live combat snapshot does not match configured skill');
    if (snapshot && (!Number.isFinite(snapshot.rate) || snapshot.rate < 0)) problem('error', 'Invalid live damage rate');
    const action = String(row.skill_act ?? '');
    if (action && !boneActions.has(action)) problem('warning', `Unverified bone action: ${action}`);
    if (![1, 2, 3, 4, 5, 6].includes(Number(row.act_type))) problem('error', `Unknown act_type: ${row.act_type}`);
    if (!(Number(row.frame_count) > 0)) problem('error', 'Missing or zero frame_count');
    for (const field of ['atk_eft_group', 'hit_eft_group']) for (const id of String(row[field] ?? '').split(';').filter(Boolean))
      if (!effects[id]) problem('warning', `Missing ${field} effect_data row: ${id}`);
    skills.push({ hero: Number(key), name: String(base.name ?? key), kind, id, desc: String(row.desc ?? ''), snapshot: snapshot ?? null });
  }
}

// Isolate each performance row so another unlocked talent cannot hide its missing mapping.
for (const row of data.records<any>('hero_talent_data', 'talent')) {
  if (!row.performance || Number(row.level) < 6 || Number(row.level) > 10) continue;
  for (const wake of [0, 1]) {
    const isolated: GameData = Object.create(data);
    isolated.record = ((table: string, sheet: string | number | undefined, key: number | string) =>
      table === 'hero_talent_data' && sheet === 'talent'
        ? Number(key) === Number(row.base_id) * 100 + Number(row.level) ? row : undefined
        : data.record(table, sheet, key)) as GameData['record'];
    const parsed = battleTalentsOf(isolated, { base_id: Number(row.base_id), star: 10, stage: 5, wake_lev: wake });
    const mappedFields = (Object.keys(parsed) as (keyof typeof parsed)[])
      .filter(field => JSON.stringify(parsed[field]) !== JSON.stringify(emptyTalents[field]));
    const desc=String(wake ? row.waked_dec || row.dec : row.dec).replace(/<[^>]*>/g, '');
    const attr=wake ? row.wake_attr ?? row.attr ?? {} : row.attr ?? {};
    const attributeChecks: (typeof talents)[number]['attributeChecks']=[],unclassifiedClauses:string[]=[];
    if(!mappedFields.length)for(const clause of (desc.split('激活：')[1] ?? '').split('，')) {
      const rule=attributeRules.find(([pattern])=>pattern.test(clause));
      if(!rule){unclassifiedClauses.push(clause);continue;}
      const expected=Number(clause.match(rule[0])![1])*100,actual=Number(attr[rule[1]] ?? 0);
      attributeChecks.push({clause,key:rule[1],expected,actual,matched:expected===actual});
    }
    talents.push({ hero: Number(row.base_id), name: String(heroes[String(row.base_id)]?.name ?? row.base_id),
      level: Number(row.level), wake, desc, mappedFields, attributeKeys: Object.keys(attr),attributeChecks,unclassifiedClauses,
      review: mappedFields.length ? 'field-mapping-only' : 'attribute-description-values-only' });
  }
}

const report = { kind: 'configuration-wiring-only', heroes: Object.keys(heroes).length, skills: skills.length,
  liveSnapshots: skills.filter(skill => skill.snapshot !== null).length, talentContexts: talents.length,
  talentEventMappings: talents.filter(talent => talent.mappedFields.length).length,
  talentAttributeOrAuraReview: talents.filter(talent => !talent.mappedFields.length).length,
  attributeClausesChecked:talents.reduce((n,t)=>n+t.attributeChecks.length,0),
  attributeValueMismatches:talents.flatMap(t=>t.attributeChecks.filter(c=>!c.matched).map(c=>({hero:t.hero,level:t.level,wake:t.wake,...c}))),
  unclassifiedAttributeClauses:talents.flatMap(t=>t.unclassifiedClauses.map(clause=>({hero:t.hero,level:t.level,wake:t.wake,clause}))),
  issues, passed: !issues.some(issue => issue.severity === 'error') && talents.every(t=>t.attributeChecks.every(c=>c.matched)) };
if (process.argv.includes('--json')) console.log(JSON.stringify({ ...report, skillDetails: skills, talentDetails: talents }));
else {
  console.log(JSON.stringify(report));
  console.log('技能详情取自当前战斗快照；天赋逐条隔离检测字段映射，未映射事件字段的条目需核属性/光环路径。');
  console.log('这不是完整语义覆盖率；关键词出现、字段存在及资源元数据通过，都不能证明实战或原服一致。');
  console.log('使用 --json 查看逐技能快照、天赋原文及映射字段。');
}
if (!report.passed) process.exitCode = 1;
