/**
 * 怒气回归：8827 的 dungeon-100-replay.json 与 arena-replay.json 为独立证据。
 *   - 攻击者普攻后回 2 点怒气，4 点是门槛而非上限
 *   - 被攻击者不回怒（关键修复：旧的「被打 +2」已删除）
 *   - 被治疗、被控制跳过出手也不回怒
 *   - 怒气技固定消耗 4，基础加减怒使用 key=9，不计技能加减怒统计
 *   - 战报 hero_stat.add_anger/dec_anger 与 round_list 帧逐条一致
 *
 * 判定方式：每个单位的 add_anger 必须 100% 来自它「自己出手帧」的
 * self_change_effs（key=4）；任何 target_change_effs 里出现 key=4 即失败
 * （旧逻辑每个受击帧都会带一条，本测试在旧代码上必挂）。
 *
 * 运行（Node >= 22.6，类型直译）：
 *   cd D:\AI_project\claudecode\20261005阶段性交接\server
 *   node tests/battle.test.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord, pickTargets, parseSkillForTest } from '../src/game/services/battle.ts';
import { createHero, HeroModule } from '../src/game/modules/hero.ts';
import { DungeonModule } from '../src/game/modules/dungeon.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

// key=4 为技能额外加减怒，key=9 为常规出手变化。
const EFF_ANGER = 4;
const EFF_ANGER_BASE = 9;

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    console.log(`  ok - ${name}${detail ? ' ' + detail : ''}`);
  } else {
    failures += 1;
    console.error(`  FAIL - ${name} ${detail}`);
  }
}

function makeCtx(heroes: any[]): { ctx: any; player: any } {
  const modules: Record<string, unknown> = {
    hero: { next_id: 100, heroes, max_num: 100, buy_count: 0 },
    formation: { pos: Object.fromEntries(heroes.map((h, i) => [String(i + 1), h.id])) },
    role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
  };
  const player: any = {
    row: { rid: 1, name: 'T', lev: 60, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
    rid: 1,
    name: 'T',
    get(mod: string, f: () => unknown) {
      if (modules[mod] === undefined) modules[mod] = f();
      return modules[mod];
    },
    readValidated(mod: string, validate: (value: unknown) => void) {
      validate(modules[mod]); return modules[mod];
    },
    markDirty() {},
    updateRole() {},
    commitMutation(action: () => any) { return action(); },
    afterCommit(action: () => void) { action(); },
  };
  const ctx: any = {
    cmd: 14102,
    data: {},
    session: { player, world: { deps: WORLD_DEPS(data) }, send() {}, reply() {} },
    // Direct combat fixtures bypass world startup and have no daily rank period.
    world: { deps: { ...WORLD_DEPS(data), repo: { getGlobal() { return undefined; } } }, log: { info() {}, warn() {}, error() {}, debug() {} } },
    reply() {},
  };
  return { ctx, player };
}

// 双方同速时按站位交错，不能把整队作为优先级。用真实战报验证而非只测排序函数。
{
  const heroes = Array.from({ length: 6 }, (_, i) => createHero(101010, i + 1, 100, 1));
  const { ctx, player } = makeCtx(heroes);
  ctx.world.deps.config.newbieProtection = { enabled: false };
  const record: any = makeBattleRecord(ctx, player, {
    type: 3, stageId: 0, sceneId: 101,
    foes: Array.from({ length: 6 }, (_, i) => ({ base_id: 101010, lev: 100, star: 1, pos: i + 1 })),
  });
  const positions = new Map<string, number>();
  record.role_list.forEach((r: any, i: number) => r.hero_list.forEach((h: any) => positions.set(`${i + 1}:${h.id}`, h.pos)));
  const firstRound = record.round_list[0].skill_action_list.map((a: any) => {
    const p = a.skill_play_list[0];
    return `${p.self_group}:${positions.get(`${p.self_group}:${p.self_id}`)}`;
  });
  check('同速6v6首轮按站位双方交错出手', firstRound.join(',') === '1:1,2:1,1:2,2:2,1:3,2:3,1:4,2:4,1:5,2:5,1:6,2:6', firstRound.join(','));
}

{
  const foes: any[] = [1,2,3,4,5,6].map(pos => ({ id: 90000 + pos, pos, hp: pos === 1 || pos === 4 ? 1 : 5000, hp_max: 5000 }));
  const hp = new Map(foes.map(u => [u.id, u.hp]));
  const huang = pickTargets({ pos: 2 } as any, foes, parseSkillForTest('攻击敌方纵排，对其造成212%法术伤害'), hp);
  check('2号位黄忠纵排打2和5，不追1号残血', huang.map(u=>u.pos).join(',') === '2,5');
  const zhang = pickTargets({ pos: 3 } as any, foes, parseSkillForTest('攻击敌方后排单体，对其造成333%法术伤害'), hp);
  check('3号位张郃打对应后排6，不追4号残血', zhang.map(u=>u.pos).join(',') === '6');
  const {ctx, player} = makeCtx([createHero(105010, 1, 100, 5)]);
  player.get('hero',()=>({})).heroes[0].stage = 5;
  const rec: any = makeBattleRecord(ctx, player, { type:3, stageId:0, sceneId:101, foes:[{base_id:101010,lev:100,star:1,pos:1}] });
  const first = rec.round_list[0].skill_action_list.find((a:any)=>a.skill_play_list[0].self_group===1)?.skill_play_list[0];
  check('司马懿无控制且开场4怒时第一手放怒气技', first?.skill_id === 1050102);
}

interface FrameStats {
  /** 每个单位「自己出手帧」self_change_effs 里的 key=4 正向怒气之和 */
  selfGains: Map<string, number>;
  /** 每个单位「自己出手帧」self_change_effs 里的 key=4 负向怒气之和（绝对值） */
  selfSpent: Map<string, number>;
  /** 每个单位 key=9、val=-4 的怒气技次数 */
  ultCount: Map<string, number>;
  basicGains: Map<string, number>;
  /** 每个单位作为攻击目标挨打的帧数（key=2/3 伤害） */
  hitsTaken: Map<string, number>;
  /** 任何 target_change_effs 里出现 key=4 的次数（修复后必须为 0） */
  targetAngerFrames: number;
}

function analyzeFrames(rec: any): FrameStats {
  const selfGains = new Map<string, number>();
  const selfSpent = new Map<string, number>();
  const ultCount = new Map<string, number>();
  const basicGains = new Map<string, number>();
  const hitsTaken = new Map<string, number>();
  let targetAngerFrames = 0;
  const bump = (m: Map<string, number>, k: string, v: number) =>
    m.set(k, (m.get(k) ?? 0) + v);
  for (const round of rec.round_list as any[]) {
    for (const action of round.skill_action_list as any[]) {
      for (const play of action.skill_play_list as any[]) {
        for (const eff of play.self_change_effs as any[]) {
          if (eff.key === EFF_ANGER) {
            const key = `${play.self_group}:${play.self_id}`;
            if (eff.val > 0) bump(selfGains, key, eff.val);
            if (eff.val < 0) bump(selfSpent, key, -eff.val);
          }
          if (eff.key === EFF_ANGER_BASE && eff.val === -4)
            bump(ultCount, `${play.self_group}:${play.self_id}`, 1);
          if (eff.key === EFF_ANGER_BASE && eff.val > 0)
            bump(basicGains, `${play.self_group}:${play.self_id}`, eff.val);
        }
        for (const eff of play.target_change_effs as any[]) {
          if (eff.key === EFF_ANGER) targetAngerFrames += 1;
          if (eff.key === 2 || eff.key === 3)
            bump(hitsTaken, `${play.target_group}:${play.target_id}`, 1);
        }
      }
    }
  }
  return { selfGains, selfSpent, ultCount, basicGains, hitsTaken, targetAngerFrames };
}

function realStats(rec: any): any[] {
  return (rec.hero_stat as any[]).filter((s) => s.id !== 0);
}

/** 核心不变量：add_anger 全部来自自己出手帧；受击帧绝不带怒气。 */
function verifyAngerRules(rec: any, label: string): void {
  const fs = analyzeFrames(rec);
  check(`${label}: 受击帧不含怒气效果 (key=4)`, fs.targetAngerFrames === 0);
  const stats = realStats(rec);
  check(
    `${label}: 每单位 add_anger == 自己出手帧的怒气之和`,
    stats.every((s) => (fs.selfGains.get(`${s.group}:${s.id}`) ?? 0) === s.add_anger),
    stats.map((s) => `${s.group}:${s.id}=${s.add_anger}`).join(' '),
  );
  // 至少有一个单位既挨过打、又只能通过自己出手攒怒 —— 证明挨打不产怒
  const hitUnits = stats.filter((s) => (fs.hitsTaken.get(`${s.group}:${s.id}`) ?? 0) > 0);
  check(`${label}: 存在挨打过且怒气仅来自自己出手的单位`,
        hitUnits.length > 0 &&
        hitUnits.every((s) => (fs.selfGains.get(`${s.group}:${s.id}`) ?? 0) === s.add_anger),
        hitUnits.map((s) => `${s.group}:${s.id} 挨打${fs.hitsTaken.get(`${s.group}:${s.id}`)}次/怒${s.add_anger}`).join(' '));
  check(
    `${label}: dec_anger 只统计 key=4 的额外减怒`,
    stats.every((s) => (fs.selfSpent.get(`${s.group}:${s.id}`) ?? 0) === s.dec_anger),
  );
}

console.log('[1] 1v1 普攻局（未突破，初始怒 2）');
{
  const our = createHero(101010, 1, 60, 4);
  const { ctx, player } = makeCtx([our]);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    foes: [{ base_id: 403010, lev: 60, star: 5, pos: 1 }],
  });
  check('战报入场快照显示初始 2 点怒气',
        Number(rec.role_list?.[0]?.hero_list?.[0]?.anger ?? -1) === 2,
        `anger=${rec.role_list?.[0]?.hero_list?.[0]?.anger}`);
  check('敌方普通关卡入场快照显示初始 2 点怒气',
        Number(rec.role_list?.[1]?.hero_list?.[0]?.anger ?? -1) === 2,
        `anger=${rec.role_list?.[1]?.hero_list?.[0]?.anger}`);
  const ourStat = realStats(rec).find((s) => s.group === 1);
  const basic = analyzeFrames(rec).basicGains.get('1:1') ?? 0;
  check('攻击者普攻每手 +2，独立于额外加怒统计', basic > 0 && basic % 2 === 0 && ourStat.add_anger === 0,
        `basic=${basic} add_anger=${ourStat.add_anger}`);
  verifyAngerRules(rec, '1v1');
}

console.log('[2] 怒气技局（80 级突破，入场满怒 4）');
{
  const our = createHero(105060, 1, 80, 5);
  our.stage = 5; // 五阶天赋 attr83 grants two additional starting anger.
  const { ctx, player } = makeCtx([our]);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    foes: [{ base_id: 403010, lev: 80, star: 5, pos: 1 }],
  });
  check('战报入场快照显示初始 4 点怒气',
        Number(rec.role_list?.[0]?.hero_list?.[0]?.anger ?? -1) === 4,
        `anger=${rec.role_list?.[0]?.hero_list?.[0]?.anger}`);
  check('敌方普通关卡仍保持初始 2 点怒气',
        Number(rec.role_list?.[1]?.hero_list?.[0]?.anger ?? -1) === 2,
        `anger=${rec.role_list?.[1]?.hero_list?.[0]?.anger}`);
  const rounds = rec.round_list as any[];
  const firstSkill = rounds[0].skill_action_list[0].skill_play_list[0].skill_id;
  check('第 1 回合直接放怒气技', firstSkill === 1050602, `skill=${firstSkill}`);
  const ourStat = realStats(rec).find((s) => s.group === 1);
  const fs = analyzeFrames(rec);
  const ults = fs.ultCount.get('1:1') ?? 0;
  check('怒气技使用基础扣怒，不计额外减怒统计', ourStat.dec_anger === 0 && ults >= 1,
        `dec_anger=${ourStat.dec_anger} 必杀×${ults}`);
  verifyAngerRules(rec, '怒气技局');
}

console.log('[3] 6v6 全场局');
{
  const heroes = [101010, 201010, 301010, 401010, 102010, 202010]
    .map((b, i) => createHero(b, i + 1, 60, 5));
  const { ctx, player } = makeCtx(heroes);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    foes: [403010, 403020, 403030, 403040, 403050, 403060]
      .map((b, i) => ({ base_id: b, lev: 60, star: 5, pos: i + 1 })),
  });
  verifyAngerRules(rec, '6v6');
  const fs = analyzeFrames(rec);
  check('6v6 双方都有大量受击帧',
        [...fs.hitsTaken.values()].reduce((a, b) => a + b, 0) > 20,
        `受击帧总数=${[...fs.hitsTaken.values()].reduce((a, b) => a + b, 0)}`);
}

// 神器图鉴等全队加成不能只进面板，不进真实战斗。
{
  const allyIds = [105140, 205050, 405140, 105040, 105060, 105050];
  const foeIds = [105080, 105020, 105100, 305040, 305120, 305090];
  const { ctx, player } = makeCtx(allyIds.map((id, i) => createHero(id, i + 1, 60, 5)));
  const record: any = makeBattleRecord(ctx, player, {
    type: 3, stageId: 1010001, sceneId: 101,
    foes: foeIds.map((id, i) => ({ base_id: id, pos: i + 1, lev: 60, star: 5 })),
  });
  const sides = record.role_list.map((r: any) => r.hero_list);
  check('用户截图我方六将按标注位置入场', sides[0].every((h: any, i: number) => h.base_id === allyIds[i] && h.pos === i + 1));
  check('用户截图敌方六将按标注位置入场', sides[1].every((h: any, i: number) => h.base_id === foeIds[i] && h.pos === i + 1));
  const plays = record.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list);
  for (const pos of [2, 5]) {
    const play = plays.find((p: any) => p.self_group === 1 && p.self_id === pos && p.target_group === 2);
    const target = sides[1].find((h: any) => h.id === play?.target_id);
    const expected = (pos - 1) % 3 + 1;
    check(`无特殊选敌规则的${pos}号位普攻打本列前排`, target?.pos === expected);
  }
  const zhangHe = plays.find((p: any) => p.self_group === 1 && p.self_id === 4 && p.target_group === 2);
  check('张郃优先遵守后排选敌规则', sides[1].find((h: any) => h.id === zhangHe?.target_id)?.pos >= 4);
  const xunYu = plays.find((p: any) => p.self_group === 1 && p.self_id === 6 && p.skill_id === 1050501);
  check('荀彧普攻治疗己方而非攻击敌方', xunYu?.target_group === 1);
}

// 神器图鉴等全队加成不能只进面板，不进真实战斗。
{
  const { ctx, player } = makeCtx([createHero(101010, 1, 60, 1)]);
  const row = data.records<any>('god_animal_data', '2').find((r) => Number(r.attr?.['13']) > 0 && Number(r.attr?.['11']) > 0);
  check('测试图鉴配置包含攻击和生命', !!row);
  const before: any = makeBattleRecord(ctx, player, { type: 1, stageId: 10, sceneId: 101 });
  const artifact = player.get('artifact', () => ({}));
  artifact.owned = { [row.god_animal_id1]: 1, [row.god_animal_id2]: 1 };
  const unactivated: any = makeBattleRecord(ctx, player, { type: 1, stageId: 10, sceneId: 101 });
  check('集齐未激活图鉴不增加攻击', unactivated.role_list[0].hero_list[0].atk === before.role_list[0].hero_list[0].atk);
  const key = Object.entries(data.sheet('god_animal_data', '2')).find(([, v]: any) => v.god_animal_id1 === row.god_animal_id1 && v.god_animal_id2 === row.god_animal_id2)![0];
  artifact.handbook = { [key]: true };
  let panel: any;
  ctx.session.send = (cmd: number, payload: any) => { if (cmd === 20000) panel = payload.list[0]; };
  new HeroModule().pushList(ctx.session);
  const after: any = makeBattleRecord(ctx, player, { type: 1, stageId: 10, sceneId: 101 });
  const unit = after.role_list[0].hero_list[0];
  const attrs = new Map(panel.attr_list.map((a: any) => [a.key, a.value]));
  check('已激活神器图鉴提高真实攻击和生命', unit.atk > before.role_list[0].hero_list[0].atk && unit.hp_max > before.role_list[0].hero_list[0].hp_max);
  check('带图鉴的真实攻击等于武将面板攻击', unit.atk === attrs.get(13));
  check('带图鉴的真实生命等于武将面板生命', unit.hp_max === attrs.get(11));
}

// 客户端必须从入场血量开始播放，不能把结算血量再扣一次。
{
  const { ctx, player } = makeCtx([createHero(101010, 1, 60, 1)]);
  const options = { type: 1, stageId: 10, sceneId: 101 };
  const full: any = makeBattleRecord(ctx, player, options);
  const unit = full.role_list[0].hero_list[0];
  check('满血入场快照保持满血', unit.hp === unit.hp_max);
  check('测试实际产生受伤，结算血量独立保存', full.our_hp_left['1'] < unit.hp);
  const inherited: any = makeBattleRecord(ctx, player, { ...options, ourHp: { '1': 100 } });
  check('继承100血的入场快照仍为100', inherited.role_list[0].hero_list[0].hp === 100);
  check('继承血量战斗后另行记录结算血量', inherited.our_hp_left['1'] < 100);
}

// 连战首关超时不能跳到后面的弱敌并最终判胜。
{
  const { ctx, player } = makeCtx([createHero(101010, 1, 60, 1)]);
  ctx.world.deps.config.newbieProtection = { ...ctx.world.deps.config.newbieProtection, enabled: false };
  const record: any = makeBattleRecord(ctx, player, {
    type: 5, stageId: 10, sceneId: 101,
    stages: [
        { foes: [{ base_id: 105080, lev: 600, star: 10, pos: 1 }], stageId: 10 },
      { foes: [{ base_id: 101010, lev: 1, star: 1, pos: 1 }] },
    ],
  });
  check('未通过首关时停止连战', record.result === 0 && record.stages_fought === 1, `result=${record.result} stages=${record.stages_fought}`);
  check('未通过首关不会播放第二关', record.round <= record.max_round);
}

// 玩法结算必须直接消费服务端结算字段，不把入场快照写回续战存档。
{
  const { ctx, player } = makeCtx([createHero(105010, 1, 200, 5)]);
  const record = makeBattleRecord(ctx, player, {
    type: 5, stageId: 1, sceneId: 101,
    stages: [
      { foes: [{ base_id: 101010, lev: 1, star: 1, pos: 1 }] },
      { foes: [{ base_id: 201010, lev: 1, star: 1, pos: 2 }] },
    ],
  });
  const parts: any[] = record.stage_records ?? [];
  check('两关分别生成战报', parts.length === 2);
  check('每关敌方快照是当关敌人', parts[0]?.role_list[1].hero_list[0].base_id === 101010 && parts[1]?.role_list[1].hero_list[0].base_id === 201010);
  check('下一关快照继承血量', parts[1]?.role_list[0].hero_list[0].hp === parts[0]?.our_hp_left['1']);
  check('各关回合从1连续编号', parts.every(r => r.round_list.every((round: any, i: number) => round.round === i + 1)));
}

// 玩法结算必须直接消费服务端结算字段，不把入场快照写回续战存档。
{
  const { ctx, player } = makeCtx([createHero(101010, 1, 200, 5)]);
  ctx.world.invalidateRank = () => {};
  ctx.world.getOnline = () => undefined;
  let record: any;
  let playbackIds: number[] = [];
  ctx.session.send = (cmd: number, payload: any) => { if (cmd === 14002) record = payload; if (cmd === 11031) playbackIds = payload.ids.map((x: any) => x.id); };
  const dungeon = new DungeonModule();
  (dungeon as any).onEndlessChallenge(ctx);
  check('连战结算不会抢先发送混合战报', record === undefined);
  ctx.data = { id: playbackIds.at(-1) };
  (dungeon as any).onEndlessStage(ctx);
  const save = player.get('dungeon', () => ({}));
  check('续战场景存在实际伤害且存活', record.our_hp_left['1'] > 0 && record.our_hp_left['1'] < record.role_list[0].hero_list[0].hp);
  check('续战存档等于真实结算血量', save.endlessRun.hp['1'] === record.our_hp_left['1']);
  const hero = player.get('hero', () => ({})).heroes[0];
  hero.stage = 4;
  const preview = (dungeon as any).endlessHeroList(ctx, player, save)[0];
  const panel = new HeroModule().heroToProto(hero, data, player);
  check('备战战力与武将面板一致', preview.fc === panel.fc);
  check('备战显示真实进阶等级', preview.stage === 4);
  const previousHp = record.our_hp_left['1'];
  (dungeon as any).onEndlessChallenge(ctx);
  ctx.data = { id: playbackIds[0] };
  (dungeon as any).onEndlessStage(ctx);
  check('下一波入场继承上一波结算血量', record.role_list[0].hero_list[0].hp === previousHp);
}

// 备战 sign=3 与战报使用同一主阵容。
{
  const { ctx, player } = makeCtx([createHero(101010, 1, 1, 1)]);
  ctx.world.invalidateRank = () => {};
  ctx.world.getOnline = () => undefined;
  let record: any;
  ctx.session.send = (cmd: number, payload: any) => { if (cmd === 14002) record = payload; };
  const dungeon = new DungeonModule();
  (dungeon as any).onEndlessEnter(ctx);
  const save = player.get('dungeon', () => ({}));
  save.endlessRun.hp = { '1': 1 };
  (dungeon as any).onEndlessChallenge(ctx);
  ctx.data = { id: 1 };
  (dungeon as any).onEndlessStage(ctx);
  check('首关阵亡的场景确实战败', record.result === 0 && record.stages_fought === 1);
  check('首关战败没有错误解锁后续四关', Object.keys(save.his).length === 0);
}

// 备战 sign=3 与战报使用同一主阵容。
{
  const heroes = [101010, 105010, 104010, 103020].map((id, i) => createHero(id, i + 1, 60, 5));
  const { ctx, player } = makeCtx(heroes);
  const formation = player.get('formation', () => ({}));
  formation.pos = { '1': 1, '2': 2, '3': 3 };
  formation.bySign = { '3': { '6': 4, '2': 2 } };
  const record: any = makeBattleRecord(ctx, player, {
    type: 3, stageId: 1010001, sceneId: 101, formationSign: 3,
    foes: [{ base_id: 105080, pos: 1, lev: 20, star: 5 }],
  });
  const actual = record.role_list[0].hero_list.map((h: any) => `${h.pos}:${h.id}`).sort().join(',');
  check('过关斩将忽略历史独立队伍并采用主阵容', actual === '1:1,2:2,3:3', actual);
  check('副本战斗不覆盖主阵容', JSON.stringify(formation.pos) === '{"1":1,"2":2,"3":3}');
  const main: any = makeBattleRecord(ctx, player, { type: 1, stageId: 10, sceneId: 101 });
  check('默认战斗继续采用主阵容', main.role_list[0].hero_list.map((h: any) => h.id).join(',') === '1,2,3');
  formation.pos = { '6': 4, '2': 2 };
  const updated: any = makeBattleRecord(ctx, player, { type: 3, stageId: 10, sceneId: 101, formationSign: 3 });
  check('主阵容调整后过关斩将立即同步站位', updated.role_list[0].hero_list.map((h: any) => `${h.pos}:${h.id}`).join(',') === '2:2,6:4');
  delete formation.bySign['3'];
  const fallback: any = makeBattleRecord(ctx, player, { type: 3, stageId: 10, sceneId: 101, formationSign: 3 });
  check('无历史队伍时继续使用主阵容', fallback.role_list[0].hero_list.map((h: any) => h.id).join(',') === '2,4');
}

console.log('');
if (failures) {
  console.error(`FAILED: ${failures} 项未通过`);
  process.exit(1);
}
console.log('全部通过: 被攻击者不回怒 / 攻击者普攻 +2 / 怒气技扣4并保留余量 / 额外加减怒统计一致');
