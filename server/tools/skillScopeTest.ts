/**
 * 技能范围 / 帧结构自检（**离线**，不用连服务端）。
 *
 * ## 为什么有它（2026-10-04 用户实测）
 * > 我打主线的时候发现你这个武将战斗做的不对啊，群攻武将怎么是打一个一个的，
 * > 然后放大招的时候也是打一个放一次动画，不应该一次动画就应该打好几个吗，
 * > 武将打人很多并没有根据他的文本来
 *
 * 两条都要在这里守住：
 * 1. **按文本选目标**：`skill_data.desc` 写「攻击敌方前排」就得打前排那一列 3 个，
 *    写「单体」就只打 1 个，写「治疗己方全体」就奶全队（不能只看 `act_type` 猜）。
 * 2. **一次动画打多个**：同一次出手的所有 `skill_play` 必须**共用 `sub_order = 1`** ——
 *    客户端按 `(order, sub_order)` 归帧（`main.beautified.js:141890-141984`）：
 *    同帧多条 ⇒ 一次动画 + 每个目标各自掉血/飘字；
 *    每个目标占一个 sub_order ⇒ 每 100ms 放一次动画（就是用户看到的现象）。
 *
 * 用法: node server/tools/skillScopeTest.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, detail = ''): void => {
  if (ok) {
    pass++;
    console.log(`  ✅ ${name}${detail ? '  ' + detail : ''}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}${detail ? '  ' + detail : ''}`);
  }
};

/** 六个武将：怒气技分别覆盖 全体 / 前排 / 纵排 / 随机3 / 治疗全体 / 单体 */
const TEAM: { baseId: number; name: string; desc: string; want: number | 'all' }[] = [
  { baseId: 105010, name: '司马懿', desc: '攻击敌方全体', want: 'all' },
  { baseId: 104010, name: '乐进', desc: '攻击敌方前排', want: 3 },
  { baseId: 101010, name: '曹休', desc: '攻击敌方纵排', want: 2 },
  { baseId: 104030, name: '少年曹操', desc: '攻击敌方随机3名单位', want: 3 },
  { baseId: 205030, name: '刘备', desc: '治疗己方全体', want: 'all' },
  { baseId: 103020, name: '庞德', desc: '攻击敌方单体', want: 1 },
];

const heroes = TEAM.map((t, i) => ({ ...t, hero: createHero(t.baseId, 1, 80, 5), pos: i + 1 }));
const modules: Record<string, unknown> = {
  hero: { next_id: heroes.length + 1, heroes: heroes.map((h, i) => ({ ...h.hero, id: i + 1 })), max_num: 100, buy_count: 0 },
  formation: { pos: Object.fromEntries(heroes.map((h, i) => [String(i + 1), String(i + 1)])) },
  role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
};
const player: any = {
  row: { rid: 1, name: 'T', lev: 120, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
  rid: 1,
  name: 'T',
  get(mod: string, f: () => unknown) {
    if (modules[mod] === undefined) modules[mod] = f();
    return modules[mod];
  },
  peek(mod: string) {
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

/** 收集多场战斗的动作 —— 单场往往打不到 2 回合（我方会被秒），多种几个关卡才能覆盖到全部怒气技 */
const STAGES = [300, 280, 260, 240, 220, 200, 180, 150, 120, 100, 80, 60];
const records: { stage: number; rec: ReturnType<typeof makeBattleRecord>; rounds: number }[] = [];
for (const stage of STAGES) {
  const r = makeBattleRecord(ctx, player, { type: 1, stageId: stage, sceneId: 0 });
  const rounds = ((r.round_list ?? []) as unknown[]).length;
  records.push({ stage, rec: r, rounds });
}
console.log('\n抽样关卡（回合数 / 结果）:');
for (const x of records) console.log(`  第 ${x.stage} 关: ${x.rounds} 回合 ${x.rec.result === 1 ? '胜' : '败'}`);

/* ------------------------------------------------------------------ */
console.log('\n=== ① 每次出手的所有 skill_play 必须共用同一个 sub_order（= 一次动画）===');
type Play = {
  sub_order: number;
  skill_id: number;
  self_id: number;
  self_group: number;
  target_id: number;
  target_group: number;
  self_change_effs?: unknown[];
  target_change_effs?: { key: number; val: number }[];
};
type Action = { order: number; skill_play_list: Play[] };
type Round = { round: number; skill_action_list: Action[] };
/** 把所有战斗的回合拼在一起看（`order`/`round` 都是局部编号，这里只关心每次出手内部的结构） */
const rounds: Round[] = records.flatMap((x) => (x.rec.round_list ?? []) as Round[]);

const skillDesc = new Map<number, string>();
const skillRows = JSON.parse(
  (await import('node:fs')).readFileSync(path.join(root, 'data/config/config/skill_data.json'), 'utf8')
).skillData as Record<string, { desc: string }>;
for (const [id, r] of Object.entries(skillRows)) skillDesc.set(Number(id), String(r.desc));

const heroBase = JSON.parse(
  (await import('node:fs')).readFileSync(path.join(root, 'data/config/config/hero_data.json'), 'utf8')
).heroBase as Record<string, { name: string; normal_skill?: number; anger_skill?: number }>;

let badSubOrder = 0;
let multiFrames = 0;
let actionCount = 0;
const seen: string[] = [];
for (const r of rounds) {
  for (const a of r.skill_action_list ?? []) {
    actionCount++;
    const subs = new Set((a.skill_play_list ?? []).map((p) => Number(p.sub_order)));
    if (subs.size !== 1) {
      badSubOrder++;
      if (seen.length < 5) seen.push(`回合${r.round} order=${a.order}: sub_order=${[...subs].join(',')}`);
    }
    if ((a.skill_play_list ?? []).length > 1) multiFrames++;
  }
}
check(
  '★★ 每次出手只占一个 sub_order（一次动画打多个目标）',
  badSubOrder === 0,
  badSubOrder === 0 ? `共 ${actionCount} 次出手，其中 ${multiFrames} 次是多目标` : seen.join(' | ')
);
check('★★ 确实存在"多目标一次出手"的帧（不是每次都只打一个）', multiFrames > 0, `${multiFrames} 次`);

/* ------------------------------------------------------------------ */
console.log('\n=== ② 目标个数必须与技能文本一致 ===');
/** 我方怒气技：{ skillId: 期望目标数 } —— 由 TEAM 的 base_id 查 hero_data.anger_skill 得到 */
const wantBySkill = new Map<number, { name: string; desc: string; want: number | 'all' }>();
for (const t of TEAM) {
  const row = heroBase[String(t.baseId)];
  const aid = Number(row?.anger_skill ?? 0);
  if (aid > 0) wantBySkill.set(aid, { name: t.name, desc: t.desc, want: t.want });
}
/**
 * ★ 取"这一技能出现过的**最大**目标数"来判定：
 *   残局时纵排/前排可能只剩 1~2 个人站着（那是**正确**行为），
 *   所以只在"人多的时候"核对上限；单体技能则要求**永远 ≤1**（强不变式）。
 */
const maxTargets = new Map<number, number>();
const hitsBySkill = new Map<number, number>();
for (const r of rounds) {
  for (const a of r.skill_action_list ?? []) {
    const plays = a.skill_play_list ?? [];
    if (plays.length === 0) continue;
    const skillId = Number(plays[0].skill_id);
    if (!wantBySkill.has(skillId)) continue;
    const targets = new Set(plays.map((p) => Number(p.target_id))).size;
    hitsBySkill.set(skillId, (hitsBySkill.get(skillId) ?? 0) + 1);
    maxTargets.set(skillId, Math.max(maxTargets.get(skillId) ?? 0, targets));
  }
}
for (const [skillId, want] of wantBySkill) {
  const got = maxTargets.get(skillId);
  const hits = hitsBySkill.get(skillId) ?? 0;
  if (got === undefined) {
    check(`★★ ${want.name}「${want.desc}」出现过`, false, '这场样本里没放到这个技能');
    continue;
  }
  const ok = want.want === 'all' ? got >= 3 : want.want === 1 ? got === 1 : got === want.want;
  check(
    `★★ ${want.name}「${want.desc}」→ 最多一次打 ${got} 个（期望 ${want.want}）`,
    ok,
    `出现 ${hits} 次，skill=${skillId}`
  );
}
check('★ 我方 6 个怒气技都在战报里出现过（样本足够）', maxTargets.size === wantBySkill.size, `覆盖 ${maxTargets.size}/${wantBySkill.size} 个`);

/* ------------------------------------------------------------------ */
console.log('\n=== ③ 治疗技能：一次动画奶全队（每个目标一条 play，同一 sub_order）===');
let healFrames = 0;
let healBadSub = 0;
let healTargetsMax = 0;
let healFullTeam = 0;
const healDescSeen = new Set<string>();
for (const r of rounds) {
  for (const a of r.skill_action_list ?? []) {
    const plays = a.skill_play_list ?? [];
    if (plays.length === 0) continue;
    const desc = skillDesc.get(Number(plays[0].skill_id)) ?? '';
    if (!desc.startsWith('治疗己方')) continue;
    healFrames++;
    healDescSeen.add(desc.split('，')[0]);
    if (new Set(plays.map((p) => Number(p.sub_order))).size !== 1) healBadSub++;
    const n = new Set(plays.map((p) => Number(p.target_id))).size;
    healTargetsMax = Math.max(healTargetsMax, n);
    if (n >= 3) healFullTeam++;
  }
}
check('★★ 所有治疗帧都是"一帧多目标"（同一 sub_order）', healFrames > 0 && healBadSub === 0, `${healFrames} 帧，异常 ${healBadSub} 帧`);
check('★★ 「治疗己方全体」真的能一次奶到 ≥3 个队友', healFullTeam > 0, `最多一帧奶 ${healTargetsMax} 个`);
check('★ 治疗技出现过', healFrames > 0, `文本: ${[...healDescSeen].join(' / ')}`);

/* ------------------------------------------------------------------ */
console.log('\n=== ④ 抽样打印（前 2 回合的动作结构）===');
for (const r of rounds.slice(0, 2)) {
  console.log(`  第 ${r.round} 回合：`);
  for (const a of (r.skill_action_list ?? []).slice(0, 4)) {
    const plays = a.skill_play_list ?? [];
    const desc = skillDesc.get(Number(plays[0]?.skill_id)) ?? '';
    const who = heroes.find((_, i) => i + 1 === Number(plays[0]?.self_id))?.name ?? `#${plays[0]?.self_id}`;
    const tgts = plays.map((p) => `${p.target_id}(group${p.target_group})`).join(' ');
    console.log(`    order=${a.order} ${who} 技能${plays[0]?.skill_id}「${desc.slice(0, 12)}」 sub=${plays[0]?.sub_order} → ${plays.length} 个目标: ${tgts}`);
  }
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail > 0 ? 1 : 0);
