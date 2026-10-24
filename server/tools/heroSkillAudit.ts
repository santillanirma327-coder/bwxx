/**
 * 全武将技能审计 —— 100 个武将 × (普攻/怒气) 逐个检查，找出会在客户端出问题的技能。
 *
 *   node server/tools/heroSkillAudit.ts
 *
 * 检查项（每一项对应一个已知的卡死/失效风险）：
 *   1. skill_id 是否存在于 skill_data.skillData（缺失 → 客户端 move 状态 TypeError 卡死）
 *   2. skill_act 动作名是否在客户端 BONES_ACTION_GROUP 里（stand/move/hit/dead/attack1/attack2）
 *   3. act_type / frame_count / frame_type 是否合法
 *   4. 特效 id（atk_eft_group / hit_eft_group）能否在 effect_data.skillEffectData 里查到
 *   5. desc 能否被 parseSkill 正确解析（倍率、射程、治疗/吸血）
 *   6. desc 里出现但服务端**还没结算**的机制（眩晕/燃烧/麻痹…）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

const heroBase = data.sheet<Record<string, unknown>>('hero_data', 'heroBase');
const skillTable = data.sheet<Record<string, unknown>>('skill_data', 'skillData');
const effectTable = data.sheet<Record<string, unknown>>('effect_data', 'skillEffectData');

/** 客户端 EntityConst.BONES_ACTION_GROUP（bundle 偏移 ~4724853） */
const BONE_ACTIONS = new Set(['stand', 'move', 'hit', 'dead', 'attack1', 'attack2']);

/** desc 里出现、但服务端还没结算的机制 */
const UNIMPLEMENTED = [
  ['眩晕', /眩晕/], ['麻痹', /麻痹/], ['燃烧', /燃烧/], ['沉默', /沉默/], ['冰冻', /冰冻/],
  ['中毒', /中毒/], ['放逐', /放逐/], ['护盾', /护盾/], ['免疫', /免疫/], ['驱散', /驱散/],
  ['怒气', /怒气/], ['暴击', /暴击/], ['命中', /命中/], ['闪避', /闪避/], ['吸血', /吸收为生命/],
  ['复活', /复活/], ['嘲讽', /嘲讽/], ['减防', /降低.*防御/], ['增伤', /提升.*伤害/],
];

interface Issue { hero: string; base: number; skill: number; kind: string; detail: string }
const issues: Issue[] = [];
const actNames = new Map<string, number>();
const mechCount = new Map<string, number>();
let skillsChecked = 0;
let healSkills = 0;
let parsedOk = 0;
let parsedBad = 0;

/** 与 battle.ts 的 parseSkill 同构（这里独立实现以便审计，逻辑必须一致） */
function parse(desc: string): { rate: number; scope: string; heal: boolean; healRate: number; drain: number; healTarget: string } {
  const d = desc || '';
  let rate = 10000;
  const m = d.match(/造成\s*([\d.]+)\s*%/);
  if (m) rate = Math.round(parseFloat(m[1]) * 100);
  let healRate = 0;
  const h = d.match(/恢复\s*([\d.]+)\s*%/) ?? d.match(/生命恢复\s*([\d.]+)\s*%/);
  if (h) healRate = Math.round(parseFloat(h[1]) * 100);
  let drain = 0;
  const dr = d.match(/其中\s*([\d.]+)\s*%/);
  if (dr) drain = Math.round(parseFloat(dr[1]) * 100);
  const healsParty = /治疗己方|治疗友方|为友方|己方.*恢复|恢复.*己方/.test(d);
  const healsSelf = /自己.*恢复|恢复.*自己|自身.*恢复/.test(d);
  const heal = !!h && !m && (healsParty || healsSelf);
  let scope = 'single';
  if (!heal) {
    if (/敌方全体|敌方所有/.test(d)) scope = 'all';
    else if (/随机\s*\d+\s*人/.test(d)) scope = 'random3';
    else if (/敌方纵排/.test(d)) scope = 'row';
    else if (/敌方前排/.test(d)) scope = 'front';
    else if (/敌方后排/.test(d)) scope = 'back';
  }
  return {
    rate: heal ? 0 : rate,
    scope,
    heal,
    healRate,
    drain,
    healTarget: heal ? (healsParty ? (/全体/.test(d) ? 'all' : 'lowest') : 'self') : (m && healsSelf ? 'self' : 'none'),
  };
}

/** 服务端已实现的机制 → 判定一个技能是否"已完全按 desc 结算" */
function implemented(p: ReturnType<typeof parse>, desc: string): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  for (const [label, re] of UNIMPLEMENTED) {
    // 吸血/自身恢复已经算实现了（见 battle.ts 的 healTarget=self 分支）
    if (label === '吸血' && p.drain > 0) continue;
    // 怒气加成已实现（battle.ts 解析 selfAnger/teamAnger 并在动作里下发 key=4）
    if (label === '怒气' && (/自己怒气增加/.test(desc) || /己方.*怒气增加/.test(desc))) continue;
    if (re.test(desc)) missing.push(label);
  }
  return { ok: missing.length === 0, missing };
}

for (const [baseStr, hero] of Object.entries(heroBase)) {
  const base = Number(baseStr);
  const name = String(hero.name ?? '?');
  for (const [kind, key] of [['普攻', 'normal_skill'], ['怒气', 'anger_skill'], ['合击', 'combo_skill']] as const) {
    const raw = hero[key];
    if (raw === undefined || raw === null || raw === '' || Number(raw) === 0) continue;
    const sid = Number(raw);
    skillsChecked++;
    const row = skillTable[String(sid)];
    if (!row) {
      issues.push({ hero: name, base, skill: sid, kind, detail: `${kind}技能 ${sid} 不在 skill_data 里 → 客户端会卡死` });
      continue;
    }
    const act = String(row.skill_act ?? '');
    actNames.set(act, (actNames.get(act) ?? 0) + 1);
    if (act && !BONE_ACTIONS.has(act)) {
      issues.push({ hero: name, base, skill: sid, kind, detail: `骨骼动作 "${act}" 不在 BONES_ACTION_GROUP → 可能停在 atk 状态` });
    }
    const actType = Number(row.act_type ?? 0);
    if (![1, 2, 3, 4, 5, 6].includes(actType)) {
      issues.push({ hero: name, base, skill: sid, kind, detail: `act_type=${actType} 未知` });
    }
    if (!Number(row.frame_count ?? 0)) {
      issues.push({ hero: name, base, skill: sid, kind, detail: `frame_count 缺失/0` });
    }
    // 特效 id
    for (const [tag, groupRaw] of [['atk', row.atk_eft_group], ['hit', row.hit_eft_group]] as const) {
      const g = String(groupRaw ?? '');
      if (!g) continue;
      for (const eid of g.split(';').filter(Boolean)) {
        if (!effectTable[eid]) {
          issues.push({ hero: name, base, skill: sid, kind, detail: `${tag} 特效 ${eid} 不在 effect_data（客户端会静默跳过，不卡死）` });
        }
      }
    }
    // desc 解析
    const desc = String(row.desc ?? '');
    const p = parse(desc);
    if (p.heal) healSkills++;
    if (p.rate === 0 && !p.heal) parsedBad++;
    else parsedOk++;
    if (/造成/.test(desc) && p.rate === 10000 && !/100%/.test(desc)) {
      issues.push({ hero: name, base, skill: sid, kind, detail: `desc 有"造成"但解析出的倍率是默认 100%：${desc.slice(0, 40)}` });
    }
    if (p.heal && !/恢复/.test(desc)) {
      issues.push({ hero: name, base, skill: sid, kind, detail: '判定为治疗但没有"恢复"字样' });
    }
    // 未实现机制
    for (const [label, re] of UNIMPLEMENTED) {
      if (re.test(desc)) mechCount.set(label, (mechCount.get(label) ?? 0) + 1);
    }
  }
}

console.log(`审计了 ${skillsChecked} 个技能（含合击），其中治疗类 ${healSkills} 个`);
console.log(`desc 解析：正常 ${parsedOk}，异常 ${parsedBad}`);
console.log('\n骨骼动作分布:', [...actNames.entries()].map(([k, v]) => `"${k}"×${v}`).join('  '));
console.log('\n=== 问题清单 ===');
if (issues.length === 0) console.log(' 无');
const byKind = new Map<string, Issue[]>();
for (const it of issues) {
  const key = it.detail.replace(/技能 \d+/, '技能 N').replace(/特效 \d+/, '特效 N').replace(/"[^"]+"/, '"X"');
  if (!byKind.has(key)) byKind.set(key, []);
  byKind.get(key)!.push(it);
}
for (const [key, list] of [...byKind.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(` ${String(list.length).padStart(3)} 个: ${key}`);
  for (const it of list.slice(0, 4)) console.log(`        ${it.hero}(${it.base}) ${it.kind} ${it.skill}`);
  if (list.length > 4) console.log(`        … 其余 ${list.length - 4} 个`);
}

console.log('\n=== desc 里出现但服务端还没结算的机制（按技能数） ===');
for (const [label, n] of [...mechCount.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(` ${String(n).padStart(3)} 个技能提到「${label}」`);
}

/* ---- 覆盖率：多少技能已按 desc 完全结算 ---- */
let fullOk = 0;
let partial = 0;
const missingCount = new Map<string, number>();
const partialSamples: string[] = [];
for (const [baseStr, hero] of Object.entries(heroBase)) {
  const name = String(hero.name ?? '?');
  for (const [kind, key] of [['普攻', 'normal_skill'], ['怒气', 'anger_skill']] as const) {
    const raw = hero[key];
    if (!raw || Number(raw) === 0) continue;
    const row = skillTable[String(Number(raw))];
    if (!row) continue;
    const desc = String(row.desc ?? '');
    const p = parse(desc);
    const imp = implemented(p, desc);
    if (imp.ok) fullOk++;
    else {
      partial++;
      for (const m of imp.missing) missingCount.set(m, (missingCount.get(m) ?? 0) + 1);
      if (partialSamples.length < 8 && p.heal) partialSamples.push(`${name} ${kind}: 缺 ${imp.missing.join('/')}`);
    }
  }
}
const total = fullOk + partial;
console.log(`\n=== 覆盖率（按 desc 完全结算的技能数）===`);
console.log(` 完全结算: ${fullOk} / ${total}  (${((fullOk / total) * 100).toFixed(1)}%)`);
console.log(` 部分结算: ${partial}  ← 这些技能的伤害/治疗已按 desc 生效，缺的是附加效果`);
for (const [m, n] of [...missingCount.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`    缺「${m}」的技能: ${n} 个`);
}
