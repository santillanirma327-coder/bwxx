/**
 * ★★★ MIGRATE-2.1 技能目标选择审计（离线，不需要服务端）。
 *
 *   node server/tools/skillTargetsTest.ts
 *
 * ## 与 Python 对齐
 * 逐条复刻 `D:/AI_project/kimi/bwxx/server/tests/test_skill_targets.py` 的
 * `test_all_primary_descriptions_against_explicit_oracle`：
 *   - 同一套测试阵容（hp/anger/atk/sex 逐位设置）；
 *   - 同一套「描述 → 期望站位」oracle 表；
 *   - 遍历配置表全部武将的普攻/怒气技，用**真实描述**的第一分句对照 oracle。
 * 另补充性别回退 / 排空回退 / 后排单体 / 死亡过滤 / 同步帧（sub_order=1）用例。
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseSkillForTest, pickTargets, type SkillInfo } from '../src/game/services/battle.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
process.chdir(ROOT);

let pass = 0;
let fail = 0;
/** ★ 用 ASCII [OK]/[NG] —— emoji 过 PowerShell 管道会被吃掉（见 HANDOFF §4 第 8 条） */
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`);
}

/* ------------------------------------------------------------------ */
/* 测试阵容 —— 与 Python test_skill_targets.py: team() 完全一致            */
/* ------------------------------------------------------------------ */
interface TUnit {
  id: number;
  base_id: number;
  pos: number;
  hp: number;
  hp_max: number;
  anger: number;
  atk: number;
  sex: number;
  buffs: Map<number, unknown>;
}

const HP = [1000, 4000, 3000, 2000, 5000, 6000];
const ANGER = [3, 2, 3, 2, 0, 1];
const ATK = [10, 20, 30, 40, 50, 60];

function team(group = 2): TUnit[] {
  return [1, 2, 3, 4, 5, 6].map((p) => ({
    id: group * 100 + p,
    base_id: 201010,
    pos: p,
    hp: HP[p - 1],
    hp_max: p === 5 ? 20000 : 10000,
    anger: ANGER[p - 1],
    atk: ATK[p - 1],
    sex: [1, 2, 2, 1, 2, 1][p - 1], // pos2/3/5 = 女性（显式字段，优先于性别表）
    buffs: new Map(),
  }));
}

/** 用「真实描述」跑目标选择，返回被选中目标的站位（按返回顺序） */
function picks(desc: string, caster: TUnit, enemies: TUnit[], allies: TUnit[] = []): number[] {
  const info: SkillInfo = parseSkillForTest(desc, 1);
  const isHeal = info.isHeal;
  const pool = isHeal ? allies : enemies;
  const hpMap = new Map<number, number>();
  for (const u of [...enemies, ...allies, caster]) hpMap.set(u.id, u.hp);
  const confused = new Set<number>(
    [...enemies, ...allies].filter((u) => [...u.buffs.keys()].includes(26)).map((u) => u.id)
  );
  if (isHeal) {
    // 治疗走 buildAction 的友方分支口径（lowest = hp 升序取 N / all = 全体）
    const alive = pool.filter((u) => u.hp > 0);
    if (info.healTarget === 'all') return alive.map((u) => u.pos);
    return alive
      .sort((a, b) => a.hp - b.hp || a.pos - b.pos || a.id - b.id)
      .slice(0, Math.max(1, info.healCount))
      .map((u) => u.pos);
  }
  return pickTargets(caster as never, pool as never, info, hpMap, confused).map((u) => u.pos);
}

const caster = (): TUnit => ({ ...team(1)[0], id: 1, pos: 1 });

console.log('\n=== ① 描述 → 期望站位（Python oracle 全表） ===');
{
  const c = caster();
  const foes = team(2);
  const ours = team(1);
  const oracle: [string, number[]][] = [
    ['攻击敌方单体', [1]],
    ['攻击敌方前排', [1, 2, 3]],
    ['攻击敌方后排', [4, 5, 6]],
    ['攻击敌方后排单体', [4]],
    ['攻击敌方全体', [1, 2, 3, 4, 5, 6]],
    ['攻击敌方纵排', [1, 4]],
    ['攻击敌方两纵排（优先选择目标多的纵排）', [1, 2, 4, 5]],
    ['攻击敌方及其周边目标', [1, 2, 4]],
    ['攻击敌方生命最少的1名单位', [1]],
    ['攻击敌方生命最少的3名单位', [1, 4, 3]],
    ['攻击敌方生命百分比最少的1名单位', [1]],
    ['攻击敌方生命百分比最少的1名武将', [1]],
    ['攻击敌方生命百分比最少的2名单位', [1, 4]],
    ['攻击敌方生命百分比最少的3名单位', [1, 4, 5]],
    ['攻击敌方怒气最少的1名单位', [5]],
    ['攻击敌方怒气最少的2名单位', [5, 6]],
    ['攻击敌方攻击最高的2名单位', [6, 5]],
    ['攻击敌方单体女性武将', [3]],
    ['攻击敌方单体男性武将', [1]],
    ['攻击敌方全体未混乱的女性武将', [2, 3, 5]],
    ['攻击敌方全体男性武将', [1, 4, 6]],
    ['治疗己方生命最少的1名单位，为其恢复90%攻击的生命', [1]],
    ['治疗己方生命最少的3名单位，为其恢复175%攻击的生命', [1, 4, 3]],
    ['治疗己方全体，为其恢复90%攻击的生命', [1, 2, 3, 4, 5, 6]],
  ];
  for (const [desc, want] of oracle) {
    const got = picks(desc, c, foes, ours);
    check(`「${desc}」→ [${want.join(',')}]`, JSON.stringify(got) === JSON.stringify(want), `实际 [${got.join(',')}]`);
  }
}

console.log('\n=== ② 随机类：3 名互不相同；「攻击最高」锚点第一位 ===');
{
  const c = caster();
  const foes = team(2);
  for (const desc of ['攻击敌方随机3名单位', '攻击敌方攻击最高的1单位和随机2名其他单位']) {
    const got = picks(desc, c, foes);
    check(
      `「${desc}」→ 3 个互不相同的站位`,
      got.length === 3 && new Set(got).size === 3 && got.every((p) => p >= 1 && p <= 6),
      `实际 [${got.join(',')}]`
    );
    if (desc.includes('攻击最高')) {
      check(`「${desc}」→ 第一位是攻击最高者（pos 6）`, got[0] === 6, `实际 [${got.join(',')}]`);
    }
  }
}

console.log('\n=== ③ 死亡目标不选；排空回退 ===');
{
  const c = caster();
  const foes = team(2);
  foes[0].hp = 0; // pos1 阵亡（后续用例都在这个状态下跑）
  check('单体跳过阵亡单位 → 其余前排最低血pos3（8827回放）', JSON.stringify(picks('攻击敌方单体', c, foes)) === '[3]', `[${picks('攻击敌方单体', c, foes).join(',')}]`);
  check('前排全空 → 回退全阵（Python：front or scoped，全量返回）', JSON.stringify(picks('攻击敌方前排', c, [foes[3], foes[4], foes[5]])) === '[4,5,6]', `[${picks('攻击敌方前排', c, [foes[3], foes[4], foes[5]]).join(',')}]`);
  check('后排全空且对位阵亡→其余前排最低血pos3', JSON.stringify(picks('攻击敌方后排单体', c, [foes[0], foes[1], foes[2]])) === '[3]', `[${picks('攻击敌方后排单体', c, [foes[0], foes[1], foes[2]]).join(',')}]`);
  check('全员阵亡 → 不选目标', picks('攻击敌方全体', c, []).length === 0);
}

console.log('\n=== ④ 性别回退（Python 同口径） ===');
{
  const c = caster();
  // 全男性阵容 → 「女性武将」无匹配 → 回退男性，按 hp 选 1 名
  const males = team(2).map((u) => ({ ...u, sex: 1 }));
  check('无女性 → 回退男性 hp 最低', JSON.stringify(picks('攻击敌方单体女性武将', c, males)) === '[1]', `[${picks('攻击敌方单体女性武将', c, males).join(',')}]`);
  // 全女性阵容 → 「男性武将」无匹配 → 回退女性
  const females = team(2).map((u) => ({ ...u, sex: 2 }));
  check('无男性 → 回退女性 hp 最低', JSON.stringify(picks('攻击敌方单体男性武将', c, females)) === '[1]', `[${picks('攻击敌方单体男性武将', c, females).join(',')}]`);
  // 「未混乱」过滤：把全部女性混乱 → 剩男性
  const mixed = team(2);
  for (const u of [mixed[1], mixed[2], mixed[4]]) u.buffs.set(26, {});
  // Python：性别+未混乱无匹配 → 回退对方性别并把 scope 改为 priority/hp（选 1 名最低血）
  const got = picks('攻击敌方全体未混乱的女性武将', c, mixed);
  check('女性全混乱 → 回退男性按 hp 选 1 名 [1]（Python 同口径）', JSON.stringify(got) === '[1]', `[${got.join(',')}]`);
}

console.log('\n=== ⑤ 显式性别字段优先于性别表 ===');
{
  const c = caster();
  // base_id 201010 在性别表里是男性，但显式 sex=2 覆盖
  const overridden = team(2).map((u) => ({ ...u, sex: u.pos === 1 ? 2 : 1 }));
  check('显式 sex=2 覆盖性别表（女性 hp 最低 = pos1）', JSON.stringify(picks('攻击敌方单体女性武将', c, overridden)) === '[1]', `[${picks('攻击敌方单体女性武将', c, overridden).join(',')}]`);
}

/* ------------------------------------------------------------------ */
console.log('\n=== ⑥ 全配置表审计：200 个技能描述逐条对照（真实 skill_data） ===');
{
  const skillData = JSON.parse(fs.readFileSync('data/config/config/skill_data.json', 'utf8')).skillData as Record<string, { desc?: string }>;
  const heroBase = JSON.parse(fs.readFileSync('data/config/config/hero_data.json', 'utf8')).heroBase as Record<string, { name?: string; normal_skill?: number; anger_skill?: number }>;
  const c = caster();
  const foes = team(2);
  const ours = team(1);

  // 与 Python 相同的 oracle（按第一分句）
  const oracle = new Map<string, number[]>([
    ['攻击敌方单体', [1]], ['攻击敌方前排', [1, 2, 3]], ['攻击敌方后排', [4, 5, 6]],
    ['攻击敌方后排单体', [4]], ['攻击敌方全体', [1, 2, 3, 4, 5, 6]], ['攻击敌方纵排', [1, 4]],
    ['攻击敌方两纵排（优先选择目标多的纵排）', [1, 2, 4, 5]], ['攻击敌方及其周边目标', [1, 2, 4]],
    ['攻击敌方生命最少的1名单位', [1]], ['攻击敌方生命最少的3名单位', [1, 4, 3]],
    ['攻击敌方生命百分比最少的1名单位', [1]], ['攻击敌方生命百分比最少的1名武将', [1]],
    ['攻击敌方生命百分比最少的2名单位', [1, 4]], ['攻击敌方生命百分比最少的3名单位', [1, 4, 5]],
    ['攻击敌方怒气最少的1名单位', [5]], ['攻击敌方怒气最少的2名单位', [5, 6]],
    ['攻击敌方攻击最高的2名单位', [6, 5]],
    ['攻击敌方单体女性武将', [3]], ['攻击敌方单体男性武将', [1]],
    ['攻击敌方全体未混乱的女性武将', [2, 3, 5]], ['攻击敌方全体男性武将', [1, 4, 6]],
    ['治疗己方生命最少的1名单位', [1]], ['治疗己方生命最少的3名单位', [1, 4, 3]],
    ['治疗己方全体', [1, 2, 3, 4, 5, 6]],
  ]);

  let audited = 0;
  let matched = 0;
  let randomAudited = 0;
  let randomOk = 0;
  const unknown = new Map<string, string>();
  for (const base of Object.values(heroBase)) {
    for (const field of ['normal_skill', 'anger_skill'] as const) {
      const sid = Number(base[field] ?? 0);
      if (!sid) continue;
      const row = skillData[String(sid)];
      if (!row?.desc) continue;
      const clause = row.desc.split('，', 1)[0];
      if (clause.includes('随机')) {
        // 随机：3 名互不相同；若带「攻击最高」第一位是 pos6
        const got = picks(row.desc, c, foes, ours);
        randomAudited++;
        const okShape = got.length >= 1 && new Set(got).size === got.length && got.every((p) => p >= 1 && p <= 6);
        const okAnchor = !clause.includes('攻击最高') || got[0] === 6;
        if (okShape && okAnchor) randomOk++;
        else unknown.set(`${base.name}.${field}`, `${clause} → [${got.join(',')}]`);
        continue;
      }
      const want = oracle.get(clause);
      if (!want) continue; // oracle 之外的描述（如「使自己…」辅助句）不在主目标审计范围
      audited++;
      const got = picks(row.desc, c, foes, ours);
      if (JSON.stringify(got) === JSON.stringify(want)) matched++;
      else unknown.set(`${base.name}.${field}`, `${clause} → [${got.join(',')}]（期望 [${want.join(',')}]）`);
    }
  }
  check(`oracle 内主目标描述全部命中（${matched}/${audited}）`, audited > 0 && matched === audited,
    [...unknown.entries()].slice(0, 5).map(([k, v]) => `\n      ${k}: ${v}`).join(''));
  check(`随机类描述结构合法（${randomOk}/${randomAudited}）`, randomAudited > 0 && randomOk === randomAudited);
}

console.log('\n=== ⑦ 诸葛亮（205020）专项：后排 3 人同时命中 ===');
{
  const heroBase = JSON.parse(fs.readFileSync('data/config/config/hero_data.json', 'utf8')).heroBase as Record<string, { name?: string; normal_skill?: number; anger_skill?: number }>;
  const skillData = JSON.parse(fs.readFileSync('data/config/config/skill_data.json', 'utf8')).skillData as Record<string, { desc?: string }>;
  const zgl = heroBase['205020'];
  const angerDesc = skillData[String(zgl.anger_skill)]?.desc ?? '';
  console.log(`  诸葛亮怒气技 ${zgl.anger_skill}：${angerDesc.split('，')[0]}`);
  const c = caster();
  const got = picks(angerDesc, c, team(2));
  check('诸葛亮怒气技命中敌方 4、5、6（后排 3 人）', JSON.stringify(got) === '[4,5,6]', `[${got.join(',')}]`);
  const normalGot = picks(skillData[String(zgl.normal_skill)]?.desc ?? '', c, team(2));
  check('诸葛亮普攻同样命中后排 3 人', JSON.stringify(normalGot) === '[4,5,6]', `[${normalGot.join(',')}]`);
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
