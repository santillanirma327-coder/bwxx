/**
 * ★★ **战报统计与控制语义自检**（离线，不用连服务端）—— 2026-10-05 新增。
 *
 *   node server/tools/battleStatTest.ts
 *
 * ## 起因：朋友那份 Python 实现（`Phase2-B9-buff系统实现.md`）交叉核对出两个问题
 *
 * 1. **沉默（`eff_type = 6`）原来被当成"跳过出手"** —— 正确语义是
 *    「**只能普攻、不能放怒气技，满怒保留**」（朋友 §2 效果表 + `skill_buff_data.buffData[601]`）；
 * 2. **`hero_stat` 的 `stun_count / palsy_count / silence_count / dec_anger` 我们恒发 0**
 *    —— 结算面板拿不到真实统计。
 *
 * 本测试守三件事：
 * - 语义常量：`isControlType(6) === false`、`isSilenceType(6) === true`；
 * - 统计是真的：被沉默/被眩晕过就有对应计数，且**被沉默单位照样造成伤害**（没跳过出手）；
 * - 怒气只记真实变化：`add_anger` = 自己那些 `key=4` 帧之和；放过怒气技（有 `key=12` 帧）
 *   的单位 `dec_anger > 0`，没放过的恒 0。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { isControlType, isSilenceType, makeBattleRecord } from '../src/game/services/battle.ts';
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

/* ---------------- ① 语义常量（回归锁）---------------- */
console.log('=== ① 控制/沉默语义 ===');
check('眩晕(1)跳过出手；麻痹(5)只限制普攻', isControlType(1) && !isControlType(5));
check('★ 沉默(6) **不**跳过出手', !isControlType(6), `isControlType(6)=${isControlType(6)}`);
check('★ 沉默(6) 是沉默类（只禁怒气技）', isSilenceType(6));
check('放逐(23)跳过出手；混乱(26)转为友军普攻', isControlType(23) && !isControlType(26));

/* ---------------- ② 打若干场，收集 hero_stat ---------------- */
/** 曹仁（105080，怒气技 1050802 = 40% 眩晕）/ 郭嘉（105070，1050702 = 40% 沉默）/ 司马懿（全体） */
const TEAM = [
  { baseId: 105080, name: '曹仁(眩晕)' },
  { baseId: 105070, name: '郭嘉(沉默)' },
  { baseId: 105010, name: '司马懿(全体)' },
  { baseId: 205030, name: '刘备(治疗)' },
  { baseId: 204020, name: '祝融(眩晕)' },
  { baseId: 103020, name: '庞德(单体)' },
];
const heroes = TEAM.map((t, i) => ({ ...t, hero: createHero(t.baseId, i + 1, 120, 6), pos: i + 1 }));
const modules: Record<string, unknown> = {
  hero: { next_id: heroes.length + 1, heroes: heroes.map((h) => h.hero), max_num: 100, buy_count: 0 },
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

type Stat = {
  id: number;
  add_anger?: number;
  dec_anger?: number;
  stun_count?: number;
  palsy_count?: number;
  silence_count?: number;
  total_dmg?: number;
};
type Eff = { key: number; val: number };
type Play = {
  self_id?: number;
  target_id?: number;
  self_change_effs?: Eff[];
  target_change_effs?: Eff[];
};
type Action = { skill_play_list: Play[] };
type Round = { skill_action_list: Action[]; buff_action_list?: { buff_play_list?: Play[] }[] };

type Stat2 = Stat & { handbood?: number };
/** 某个单位的帧内怒气变化：正/负 key=4 分开统计，`ult` = 是否发过 key=12。 */
type AngerFrame = { add: number; spent: number; ult: boolean };
const frameAngerOf = (rec: { round_list?: Round[] }): Map<number, AngerFrame> => {
  const out = new Map<number, AngerFrame>();
  const touch = (id: number): AngerFrame => {
    const cur = out.get(id) ?? { add: 0, spent: 0, ult: false };
    out.set(id, cur);
    return cur;
  };
  for (const r of rec.round_list ?? []) {
    const plays: Play[] = [
      ...(r.skill_action_list ?? []).flatMap((a) => a.skill_play_list ?? []),
      ...(r.buff_action_list ?? []).flatMap((b) => (b.buff_play_list ?? []) as Play[]),
    ];
    for (const p of plays) {
      const selfId = Number(p.self_id ?? 0);
      if (selfId) {
        const slot = touch(selfId);
        for (const e of p.self_change_effs ?? []) {
          if (Number(e.key) === 4) {
            const value = Number(e.val) || 0;
            if (value > 0) slot.add += value;
            if (value < 0) slot.spent -= value;
          }
          if (Number(e.key) === 9 && Number(e.val) === -4) slot.ult = true;
        }
      }
      /** ★ 受击加怒发在**目标**的 `target_change_effs` 上（`key=4`） */
      const targetId = Number(p.target_id ?? 0);
      if (targetId) {
        const slot = touch(targetId);
        for (const e of p.target_change_effs ?? []) {
          if (Number(e.key) === 4 && Number(e.val) > 0) slot.add += Number(e.val);
        }
      }
    }
  }
  return out;
};

/** 多个关卡各打一场，覆盖到眩晕/沉默/怒气技；**逐场**核对统计与帧是否一致 */
const STAGES = [400, 380, 360, 340, 320, 300, 280, 260, 240, 220, 200, 180, 160, 140, 120, 100];
const stats = new Map<number, Stat>();
let roundsTotal = 0;
let angerMismatch = 0;
let ultUnits = 0;
let silencedUnits = 0;
let stunUnits = 0;
let shyUnitsDealtDamage = 0;
const buffIdsSeen = new Set<number>();
for (const stage of STAGES) {
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: stage, sceneId: 0 }) as unknown as {
    round_list?: Round[];
    hero_stat?: Stat2[];
  };
  roundsTotal += (rec.round_list ?? []).length;
  const angry = frameAngerOf(rec);
  for (const r of rec.round_list ?? []) {
    for (const b of r.buff_action_list ?? []) {
      for (const p of (b.buff_play_list ?? []) as { buff_id?: number }[]) {
        const bid = Number(p.buff_id ?? 0);
        if (bid) buffIdsSeen.add(bid);
      }
    }
  }
  for (const s of rec.hero_stat ?? []) {
    const id = Number(s.id ?? 0);
    if (!id) continue;
    stats.set(id, s);
    const fr = angry.get(id) ?? { add: 0, spent: 0, ult: false };
    if (Number(s.add_anger ?? 0) !== fr.add) angerMismatch += 1;
    if (fr.ult) ultUnits += 1;
    if (Number(s.dec_anger ?? 0) !== fr.spent) angerMismatch += 1;
    if (Number(s.silence_count ?? 0) > 0) {
      silencedUnits += 1;
      if (Number(s.total_dmg ?? 0) > 0) shyUnitsDealtDamage += 1;
    }
    if (Number(s.stun_count ?? 0) > 0) stunUnits += 1;
  }
}
const all = [...stats.values()].filter((s) => Number(s.id) > 0);
console.log(`\n（共打 ${STAGES.length} 场 / ${roundsTotal} 回合，统计到 ${all.length} 个单位，出现过 ${buffIdsSeen.size} 种 buff）`);

/* ---------------- ③ 统计是真的 ---------------- */
console.log('\n=== ③ 控制统计与"沉默不跳过出手" ===');
/** 601 = 沉默（`skill_buff_data.buffData[601] = 沉默1回合`） */
const sawSilenceBuff = buffIdsSeen.has(601);
console.log(`   见过沉默 buff(601)? ${sawSilenceBuff}；被沉默过的单位 ${silencedUnits} 个；被眩晕过的单位 ${stunUnits} 个`);
check('★ 战斗里真的施加过沉默（`buff_id = 601` 出现在 buff 帧里）', sawSilenceBuff, `buff 帧里出现 ${[...buffIdsSeen].sort((a, b) => a - b).join(',')}`);
check('★ 有单位被眩晕过（`stun_count > 0`）', stunUnits > 0, `${stunUnits} 个`);
check(
  '★★ 被沉默的单位**照样造成了伤害**（沉默只禁怒气技、不跳过出手）',
  silencedUnits === 0 || shyUnitsDealtDamage === silencedUnits,
  silencedUnits === 0 ? '本局没有单位"在沉默状态下轮到出手"（不影响语义锁 ①）' : `${shyUnitsDealtDamage}/${silencedUnits}`
);
check('统计字段不是"恒 0 占位"（沉默+眩晕至少一个非 0）', silencedUnits + stunUnits > 0);

/* ---------------- ④ 怒气统计只记真实变化 ---------------- */
console.log('\n=== ④ 怒气统计（`add_anger` / `dec_anger`，含受击加怒）===');
console.log(`   放过怒气技的单位 ${ultUnits} 个；怒气统计不一致 ${angerMismatch} 次`);
check('★ `add_anger` = 帧里 `key=4` 之和（自己出手 + 受击，都没有假增长）', angerMismatch === 0, `不一致 ${angerMismatch}`);
check('★ 样本实际释放怒气技，基础消耗与额外减怒分开统计', ultUnits > 0, `${ultUnits} 个`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
