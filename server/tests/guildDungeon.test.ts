import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GuildModule, loadGuilds, findGuild } from '../src/game/modules/guild.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { DailyTaskModule } from '../src/game/modules/dailyTask.ts';
import { MailModule } from '../src/game/modules/mail.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { getByLabel, addByLabel } from '../src/game/services/wallet.ts';
import { countItem } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture() {
  const db = new Db(':memory:'); const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'guild-dungeon', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'GuildProof', career: 0, sex: 1, realm: 0, lev: 160, gold: 10000 });
  const player = new Player(repo, row); player.updateRole({ guild_id: 6001 });
  addByLabel(player, 'gold', 10000);
  const now = 1800000000; const today = new Date(now * 1000).toISOString().slice(0, 10);
  const fresh: any = { id: 6001, name: 'TestGuild', lev: 1, exp: 0, board: '', banner: '', flagId: 0, joinType: 0, joinLev: 0,
    leaderId: player.rid, createTime: now, members: { [player.rid]: { rid: player.rid, post: 2, value: 0, dailyValue: 0, enterTime: now, lastLogin: now } },
    applies: [], skills: {}, logs: [], dungeon: { chapter: 1, hurt: 0, used: 0, deploy: {}, finalReward: 0, day: today, gwCount: 0, hurtBy: {}, bestHurt: {} } };
  repo.saveGuild(fresh);
  const packets: any[] = [];
  const deps: any = { ...WORLD_DEPS(data), repo }; deps.config.newbieProtection = { enabled: false };
  const world: any = { deps, now: () => now, log: { info() {}, warn() {}, error() {} }, invalidateRank() {} };
  const session: any = { world, player, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  world.getOnline = (rid: number) => rid === player.rid ? session : undefined;
  const ctx: any = { world, session, data: {}, reply: session.send }; loadGuilds(ctx);
  const g = findGuild(6001)!; for (const key of Object.keys(g)) delete (g as any)[key]; Object.assign(g, fresh);
  player.set('hero', { heroes: [createHero(105060, 1, 100, 5), createHero(101010, 2, 1, 1)], next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '1': 2 }, bySign: { '4': { '1': 1 }, '10': { '1': 2 } } }); player.flush(true);
  const mod: any = new GuildModule(); const handlers = new Map<number, any>(); mod.register({ on: (cmd: number, h: any) => handlers.set(cmd, h) });
  new DailyTaskModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) });
  new MailModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) });
  new AchieveModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) });
  mod.gdState(ctx, g);
  // Battle attribute reads initialize the optional active state before settlement.
  const d = new Date(); const day = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  const monday = new Date(d); monday.setDate(d.getDate() - (d.getDay() + 6) % 7);
  g.active = { day, today: 0, week: 0, weekDay: monday.getFullYear() * 10000 + (monday.getMonth() + 1) * 100 + monday.getDate(), tasks: {} };
  repo.saveGuild(g);
  mod.gdBudget(ctx, player, g.dungeon!); repo.saveGuild(g);
  const call = (cmd: number, payload: any = {}) => { packets.length = 0; handlers.get(cmd)({ ...ctx, cmd, data: payload }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const member = (name: string) => {
    const a = repo.findOrCreateAccount({ account: name, zoneId: 1 });
    const r = repo.createRole({ accountId: a.id, zoneId: 1, name, career: 0, sex: 1, realm: 0, lev: 160, gold: 0 });
    const p = new Player(repo, r); p.updateRole({ guild_id: g.id }); addByLabel(p, 'gold', 1000);
    g.members[p.rid] = { rid: p.rid, post: 0, value: 0, dailyValue: 0, enterTime: now, lastLogin: now };
    const c = (cmd: number, payload: any = {}) => { packets.length = 0; handlers.get(cmd)({ ...ctx, session: { ...session, player: p }, cmd, data: payload }); return packets.findLast(x => x.cmd === cmd)?.data; };
    return { player: p, call: c };
  };
  return { db, repo, player, world, ctx, g, mod, call, packets, member };
}

const achievement = (f: ReturnType<typeof fixture>, id: number) => f.call(12501).achieve_list.find((r: any) => r.id === id);

test('guild dungeon achievements count settled challenges and sweeps, including zero damage, but never rejected attempts', () => {
  const f = fixture(); try {
    assert.equal(achievement(f, 2101).progress, 0);
    assert.equal(f.call(18054, { id: 1 }).res, 0);
    assert.equal(f.call(18053, { id: 2 }).res, 0);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, 0, false, true);
    assert.equal(achievement(f, 2101).progress, 1);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, 10, false, true);
    assert.equal(f.call(18054, { id: 1 }).res, 0);
    assert.equal(f.call(18057, { type: 0 }).res, 1);
    assert.equal(f.call(18054, { id: 1 }).res, 1);
    assert.equal(achievement(f, 2101).progress, 3);
    assert.equal(achievement(f, 2201).progress, 0);
    assert.equal((f.player.get('dailyTask', () => ({ tasks: {} })) as any).tasks[7].progress, 2);
    const saved = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal((saved.get('gameplayAchievementProgress', () => ({})) as any).guildDungeonChallenges, 3);
  } finally { f.db.close(); }
});

test('guild kill achievement belongs only to the actual finisher and survives claim, duplicate rejection and cold load', () => {
  const f = fixture(); try {
    const other = f.member('AchievementContributor');
    const need = f.mod.gdNeedHurt(f.ctx, 1);
    f.mod.commitGdDamage({ ...f.ctx, session: { ...f.ctx.session, player: other.player } }, other.player, f.g, f.g.dungeon!, 1, false, true);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, need, false, true);
    assert.equal(achievement(f, 2201).progress, 1);
    assert.equal(other.call(12501).achieve_list.find((r: any) => r.id === 2201).progress, 0);
    const coin = getByLabel(f.player, 'coin'), contribution = getByLabel(f.player, 'contribution');
    assert.equal(f.call(12503, { id: 2201 }).res, 1);
    assert.equal(getByLabel(f.player, 'coin') - coin, 100000);
    assert.equal(getByLabel(f.player, 'contribution') - contribution, 200);
    assert.equal(f.call(12503, { id: 2201 }).res, 0);
    assert.equal(achievement(f, 2202).progress, 1);
    assert.equal(achievement(f, 2202).status, 0);
    const saved = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal((saved.get('gameplayAchievementProgress', () => ({})) as any).guildDungeonKills, 1);
    assert.equal((saved.get('achieve', () => ({ entries: {} })) as any).entries[2201].status, 2);
    assert.equal(f.call(18054, { id: 1 }).res, 0);
    assert.equal(achievement(f, 2202).progress, 1);
  } finally { f.db.close(); }
});

test('guild sweep can finish a chapter and records exactly one kill without requiring a replay', () => {
  const f = fixture(); try {
    const need = f.mod.gdNeedHurt(f.ctx, 1);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, Math.ceil(need / 2), false, true);
    assert.equal(f.call(18054, { id: 1 }).res, 1);
    assert.equal(f.g.dungeon!.chapter, 2);
    assert.equal(achievement(f, 2101).progress, 2);
    assert.equal(achievement(f, 2201).progress, 1);
    assert.equal(f.call(18054, { id: 1 }).res, 0);
    assert.equal(achievement(f, 2201).progress, 1);
  } finally { f.db.close(); }
});

test('guild achievement counters roll back on partial guild save and player module save failures, then retry once', () => {
  for (const target of ['guild', 'player']) {
    const f = fixture(); try {
      f.call(12501); f.player.flush(true);
      const before = structuredClone(f.g), coin = getByLabel(f.player, 'coin');
      const saveGuild = f.repo.saveGuild.bind(f.repo), saveModule = f.repo.saveModule.bind(f.repo);
      if (target === 'guild') f.repo.saveGuild = g => { saveGuild(g); throw Error('injected partial guild save'); };
      else f.repo.saveModule = (rid, name, value) => { saveModule(rid, name, value); if (name === 'gameplayAchievementProgress') throw Error('injected action module save'); };
      assert.equal(f.call(18053, { id: 1 }).res, 0);
      assert.deepEqual(f.g, before); assert.equal(getByLabel(f.player, 'coin'), coin);
      assert.equal(f.packets.some(p => [12501, 12502, 14002, 17021].includes(p.cmd)), false);
      assert.equal(achievement(f, 2101).progress, 0); assert.equal(achievement(f, 2201).progress, 0);
      const saved = new Player(f.repo, f.repo.getRole(f.player.rid)!);
      assert.equal((saved.get('gameplayAchievementProgress', () => ({})) as any).guildDungeonChallenges ?? 0, 0);
      assert.equal(f.repo.listMails(f.player.rid).length, 0);
      f.repo.saveGuild = saveGuild; f.repo.saveModule = saveModule;
      assert.equal(f.call(18053, { id: 1 }).res, 1);
      assert.equal(achievement(f, 2101).progress, 1); assert.equal(achievement(f, 2201).progress, 1);
    } finally { f.db.close(); }
  }
});

test('guild achievement does not invent old action history from chapter, shared damage or daily budget', () => {
  const f = fixture(); try {
    f.g.dungeon!.chapter = 30; f.g.dungeon!.hurtBy = { [f.player.rid]: 100000 };
    f.g.dungeon!.roleBudget![f.player.rid].used = 6;
    f.player.set('gameplayAchievementProgress', { generalDraws: 12, travelOrange: 2, travelRed: 1, sacrificedHeroes: 10 });
    assert.equal(achievement(f, 2101).progress, 0); assert.equal(achievement(f, 2201).progress, 0);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, 1, false, true);
    assert.equal(achievement(f, 2101).progress, 1);
    assert.equal(achievement(f, 1702).progress, 12);
  } finally { f.db.close(); }
});

test('guild dungeon settles actual enemy HP loss and uses native sign four rather than main or four-country sign ten', () => {
  const f = fixture(); try {
    const res = f.call(18053, { id: 0 }); assert.equal(res.res, 1);
    const record = f.packets.find(p => p.cmd === 14002).data;
    assert.deepEqual(record.role_list[0].hero_list.map((h: any) => h.id), [1]);
    const raw = record.role_list[1].hero_list.reduce((s: number, h: any) => s + Math.max(0, h.hp - record.foe_hp_left[h.id]), 0);
    assert.ok(raw > 0); assert.equal(Number(res.hurt), raw);
    assert.equal(f.g.dungeon!.roleBudget![f.player.rid].used, 1);
    assert.equal((new Player(f.repo, f.repo.getRole(f.player.rid)!).get('dailyTask', () => ({})) as any).tasks[7].progress, 1);
    const stored = JSON.parse(f.repo.allGuilds()[0].dungeon); assert.equal(stored.roleBudget[f.player.rid].used, 1);
  } finally { f.db.close(); }
});

test('guild dungeon rejects future chapters and an explicitly empty native sign four without consuming rewards or attempts', () => {
  const f = fixture(); try {
    assert.equal(f.call(18053, { id: 2 }).res, 0); assert.equal(f.g.dungeon!.chapter, 1);
    f.player.set('formation', { pos: { '1': 2 }, bySign: { '4': {}, '10': { '1': 1 } } });
    assert.equal(f.call(18053, { id: 0 }).res, 0); assert.equal(f.g.dungeon!.used, 0);
    assert.equal(f.packets.some(p => p.cmd === 14002), false);
  } finally { f.db.close(); }
});

test('guild damage preserves zero, caps at remaining HP and never amplifies a stored sweep score twice', () => {
  const f = fixture(); try {
    const st = f.g.dungeon!; st.gwCount = 10; st.gwEndTime = f.world.now() + 1800;
    assert.equal(f.mod.commitGdDamage(f.ctx, f.player, f.g, st, 0, false, true), 0);
    assert.equal(st.hurt, 0); assert.equal(st.bestHurt![f.player.rid], 0);
    st.roleBudget![f.player.rid].used = 0;
    assert.equal(f.mod.commitGdDamage(f.ctx, f.player, f.g, st, 100, false, true), 100);
    assert.equal(f.call(18054, { id: 1 }).res, 1); assert.equal(st.hurt, 200);
    st.hurt = f.mod.gdNeedHurt(f.ctx, st.chapter) - 50; assert.equal(f.mod.commitGdDamage(f.ctx, f.player, f.g, st, 100, false), 50);
    st.chapter = 65; st.hurt = f.mod.gdNeedHurt(f.ctx, 65);
    const before = structuredClone(f.g);
    assert.throws(() => f.mod.commitGdDamage(f.ctx, f.player, f.g, st, 100, false));
    assert.deepEqual(f.g, before);
  } finally { f.db.close(); }
});

test('guild challenge and purchase budgets belong to each member and reset at local midnight', () => {
  const f = fixture(); try {
    const st = f.g.dungeon!; const first = f.call(18052);
    assert.equal(first.max_count, 2); assert.equal(first.fight_count, 0);
    assert.equal(f.call(18057, { type: 0 }).res, 1); assert.equal(f.call(18052).max_count, 3);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, st, 1, false);
    const second: any = { rid: 1234 };
    assert.deepEqual(f.mod.gdBudget(f.ctx, second, st), { day: st.roleBudget![f.player.rid].day, used: 0, buy: 0 });
    assert.equal(st.roleBudget![f.player.rid].used, 1); assert.equal(st.roleBudget![f.player.rid].buy, 1);
    const clock = new Date(f.world.now() * 1000); clock.setHours(0,0,0,0); clock.setDate(clock.getDate()+1);
    f.world.now = () => Math.floor(clock.getTime()/1000);
    assert.deepEqual(f.mod.gdBudget(f.ctx, f.player, st), { day: `${clock.getFullYear()}-${String(clock.getMonth()+1).padStart(2,'0')}-${String(clock.getDate()).padStart(2,'0')}`, used: 0, buy: 0 });
  } finally { f.db.close(); }
});

test('guild purchase save failure restores gold and personal budget, and malformed types cannot buy', () => {
  const f = fixture(); try {
    const before = structuredClone(f.g); const gold = getByLabel(f.player, 'gold');
    assert.equal(f.call(18057, { type: 99 }).res, 0);
    const save = f.repo.saveGuild.bind(f.repo); f.repo.saveGuild = g => { save(g); throw new Error('injected purchase failure'); };
    assert.equal(f.call(18057, { type: 0 }).res, 0);
    assert.deepEqual(f.g, before); assert.equal(getByLabel(f.player, 'gold'), gold);
    assert.equal(getByLabel(new Player(f.repo, f.repo.getRole(f.player.rid)!), 'gold'), gold);
  } finally { f.db.close(); }
});

test('guild save failure rolls back shared memory, player rewards and database state without a success battle', () => {
  const f = fixture(); try {
    const before = structuredClone(f.g); const coin = getByLabel(f.player, 'coin');
    const persist = f.repo.saveGuild.bind(f.repo); f.repo.saveGuild = g => { persist(g); throw new Error('injected guild save failure'); };
    assert.equal(f.call(18053, { id: 0 }).res, 0);
    assert.deepEqual(f.g, before); assert.equal(getByLabel(f.player, 'coin'), coin);
    assert.equal(JSON.parse(f.repo.allGuilds()[0].dungeon).used, 0);
    assert.equal(f.packets.some(p => [14002,17021,18024].includes(p.cmd)), false);
    const saved = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal(Number((saved.get('dailyTask', () => ({ tasks: {} })) as any).tasks[7]?.progress ?? 0), 0);
  } finally { f.db.close(); }
});

test('guild sweep follows the last challenge including a weaker or zero result, never the historical maximum', () => {
  const f = fixture(); try {
    const st = f.g.dungeon!;
    f.mod.commitGdDamage(f.ctx, f.player, f.g, st, 1000, false, true);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, st, 100, false, true);
    assert.equal(Number(f.call(18052).max_hurt), 100);
    assert.equal(f.call(18057, { type: 0 }).res, 1);
    assert.equal(f.call(18054, { id: 1 }).res, 1);
    assert.equal(st.hurt, 1200); assert.equal(st.bestHurt![f.player.rid], 100);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, st, 0, false, true);
    assert.equal(Number(f.call(18052).max_hurt), 0);
    assert.equal(f.call(18054, { id: 1 }).res, 0);
  } finally { f.db.close(); }
});

test('guild challenge and sweep reject malformed chapter IDs without spending an attempt', () => {
  const f = fixture(); try {
    f.g.dungeon!.bestHurt![f.player.rid] = 100;
    for (const id of [-1, 1.5, 66, NaN, Infinity]) {
      assert.equal(f.call(18053, { id }).res, 0);
      assert.equal(f.call(18054, { id }).res, 0);
    }
    assert.equal(f.g.dungeon!.roleBudget![f.player.rid].used, 0);
  } finally { f.db.close(); }
});

test('guild aid counters and final chests are personal; completed requests disappear and repeated creation cannot farm slots', () => {
  const f = fixture(); try {
    const b = f.member('AidMember');
    assert.equal(b.call(18041, { pos: 1, base_id: 100030 }).res, 1);
    assert.equal(b.call(18041, { pos: 1, base_id: 100040 }).res, 0);
    assert.equal(b.call(18041, { pos: 2, base_id: 100030 }).res, 0);
    assert.equal(b.call(18041, { pos: 2, base_id: 100040 }).res, 1);
    const gold = getByLabel(f.player, 'gold'); const contribution = getByLabel(f.player, 'contribution');
    for (let pos = 1; pos <= 2; pos++) for (let n = 0; n < 5; n++)
      assert.equal(f.call(18042, { id: b.player.rid, pos }).res, 1);
    assert.equal(f.call(18040).count, 7); assert.equal(f.call(18040).vip_count, 3);
    assert.equal(b.call(18040).count, 0); assert.equal(b.call(18040).vip_count, 0);
    assert.equal(getByLabel(f.player, 'gold'), gold - 30); assert.equal(getByLabel(f.player, 'contribution'), contribution + 300);
    assert.equal(f.call(18040).list.length, 0);
    assert.equal(b.call(18043, { pos: 1 }).res, 1); assert.equal(b.call(18043, { pos: 2 }).res, 1);
    assert.equal(countItem(b.player, 100030), 5); assert.equal(countItem(b.player, 100040), 5);
    assert.equal(b.call(18043, { pos: 1 }).res, 0); assert.equal(b.call(18044).res, 1); assert.equal(b.call(18044).res, 0);
    assert.equal(f.call(18040).is_final_reward, 0);
    assert.equal(f.call(18041, { pos: 1, base_id: 100050 }).res, 1);
    assert.equal(b.call(18042, { id: f.player.rid, pos: 1 }).res, 1);
    assert.equal(b.call(18040).count, 1); assert.equal(f.call(18040).count, 7);
    const saved = new Player(f.repo, f.repo.getRole(b.player.rid)!);
    assert.deepEqual(saved.get('guildAid', () => ({})), b.player.get('guildAid', () => ({})));
  } finally { f.db.close(); }
});

test('guild aid rolls back paid aid, claims, chest markers, daily progress and partial database writes', () => {
  const f = fixture(); try {
    const b = f.member('AidRollback'); b.call(18041, { pos: 1, base_id: 100030 });
    f.call(18040); const budget: any = f.player.get('guildAid', () => ({})); budget.used = 7; f.player.markDirty('guildAid'); f.player.flush(true);
    const before = structuredClone(f.g); const gold = getByLabel(f.player, 'gold'); const contribution = getByLabel(f.player, 'contribution');
    const save = f.repo.saveGuild.bind(f.repo); f.repo.saveGuild = g => { save(g); throw new Error('injected aid failure'); };
    assert.equal(f.call(18042, { id: b.player.rid, pos: 1 }).res, 0);
    assert.deepEqual(f.g, before); assert.equal(getByLabel(f.player, 'gold'), gold); assert.equal(getByLabel(f.player, 'contribution'), contribution);
    assert.equal((f.player.get('guildAid', () => ({})) as any).paid, 0);
    const saved = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal(Number((saved.get('dailyTask', () => ({ tasks: {} })) as any).tasks[12]?.progress ?? 0), 0);
    f.repo.saveGuild = save;
    assert.equal(f.call(18042, { id: b.player.rid, pos: 1 }).res, 1);
    const beforeClaim = structuredClone(f.g); f.repo.saveGuild = g => { save(g); throw new Error('injected claim failure'); };
    assert.equal(b.call(18043, { pos: 1 }).res, 0); assert.deepEqual(f.g, beforeClaim); assert.equal(countItem(b.player, 100030), 0);
    f.repo.saveGuild = save; assert.equal(b.call(18043, { pos: 1 }).res, 1);
    f.g.dungeon!.deploy[b.player.rid] = [{ pos: 1, base_id: 100030, beCount: 5, maxCount: 5, rewardCount: 5 }, { pos: 2, base_id: 100040, beCount: 5, maxCount: 5, rewardCount: 5 }];
    b.call(18040); const beforeChest = structuredClone(f.g); const coin = getByLabel(b.player, 'coin');
    f.repo.saveGuild = g => { save(g); throw new Error('injected chest failure'); };
    assert.equal(b.call(18044).res, 0); assert.deepEqual(f.g, beforeChest); assert.equal(getByLabel(b.player, 'coin'), coin);
    assert.equal((b.player.get('guildAid', () => ({})) as any).finalReward, 0);
    assert.equal(f.packets.some(p => p.cmd === 17021), false);
  } finally { f.db.close(); }
});

test('guild daily aid clears both received and claimed progress at local midnight and cannot help departed members', () => {
  const f = fixture(); try {
    const b = f.member('AidReset');
    b.call(18041, { pos: 1, base_id: 100030 });
    assert.equal(f.call(18042, { id: b.player.rid, pos: 1 }).res, 1);
    assert.equal(b.call(18043, { pos: 1 }).res, 1);
    const d = new Date(f.world.now() * 1000); d.setHours(0,0,0,0); d.setDate(d.getDate() + 1); f.world.now = () => Math.floor(d.getTime() / 1000);
    assert.equal(b.call(18040).my_list.length, 0); assert.equal(f.call(18040).count, 0);
    assert.equal(b.call(18041, { pos: 1, base_id: 100030 }).res, 1);
    delete f.g.members[b.player.rid];
    assert.equal(f.call(18040).list.length, 0);
    assert.equal(f.call(18042, { id: b.player.rid, pos: 1 }).res, 0);
    assert.equal(f.call(18040).count, 0);
  } finally { f.db.close(); }
});

test('guild challenge grants the configured contribution once and keeps roster totals consistent', () => {
  const f = fixture(); try {
    const before = getByLabel(f.player, 'contribution'); const me = f.g.members[f.player.rid]; const value = me.value;
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, 10, false, true);
    assert.equal(getByLabel(f.player, 'contribution'), before + 10);
    assert.equal(f.player.row.contribution, before + 10); assert.equal(me.value, value + 10);
    assert.equal(f.call(18054, { id: 1 }).res, 1);
    assert.equal(getByLabel(f.player, 'contribution'), before + 20); assert.equal(me.value, value + 20);
  } finally { f.db.close(); }
});

test('guild panel HP is the configured boss HP, carries shared wounds into combat and advances on the actual kill', () => {
  const f = fixture(); try {
    const panel = f.call(18051, { id: 1 }); assert.ok(Number(panel.hp_max) > 0); assert.notEqual(Number(panel.hp_max), 500000);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, 100, false, true);
    assert.equal(Number(f.call(18051, { id: 1 }).hp), Number(panel.hp_max) - 100);
    const response = f.call(18053, { id: 1 }); assert.equal(response.res, 1);
    const rec = f.packets.find(p => p.cmd === 14002).data; const boss = rec.role_list[1].hero_list[0];
    assert.equal(boss.hp_max, Number(panel.hp_max)); assert.equal(boss.hp, Number(panel.hp_max) - 100);
    assert.equal(Number(response.hurt), boss.hp); assert.equal(f.g.dungeon!.chapter, 2);
    assert.equal(f.call(18051, { id: 1 }).is_fin, 1); assert.equal(Number(f.call(18051, { id: 1 }).hp), 0);
  } finally { f.db.close(); }
});

test('guild legacy linear HP progress migrates proportionally without granting an unearned kill or retaining incompatible sweep scores', () => {
  const f = fixture(); try {
    const st = f.g.dungeon!; st.hpModelVersion = 0; st.hurt = 250000; st.hurtBy = { [f.player.rid]: 250000 }; st.bestHurt = { [f.player.rid]: 1000 };
    const need = f.mod.gdNeedHurt(f.ctx, 1); f.mod.gdState(f.ctx, f.g);
    assert.equal(st.hurt, Math.floor(need / 2)); assert.equal(st.hurtBy![f.player.rid], Math.floor(need / 2)); assert.deepEqual(st.bestHurt, {});
    const once = structuredClone(st); f.mod.gdState(f.ctx, f.g); assert.deepEqual(st, once);
    st.hpModelVersion = 0; st.hurt = 499999; f.mod.gdState(f.ctx, f.g); assert.ok(st.hurt < need);
  } finally { f.db.close(); }
});

test('guild cheer charges and publishes only on durable commit, and attack bonus actually expires', () => {
  const f = fixture(); try {
    const gold = getByLabel(f.player, 'gold'); const before = structuredClone(f.g); const save = f.repo.saveGuild.bind(f.repo);
    f.repo.saveGuild = g => { save(g); throw new Error('injected cheer failure'); };
    assert.equal(f.call(18055).res, 0); assert.deepEqual(f.g, before); assert.equal(getByLabel(f.player, 'gold'), gold);
    assert.equal(f.packets.some(p => p.cmd === 18024), false);
    f.repo.saveGuild = save; assert.equal(f.call(18055).res, 1);
    assert.equal(getByLabel(f.player, 'gold'), gold - 20);
    assert.equal(f.call(18052).gw_count, 1); assert.equal(f.g.dungeon!.gwEndTime, f.world.now() + 1800);
    const now = f.world.now(); f.world.now = () => now + 1800;
    assert.equal(f.call(18052).gw_count, 0); assert.equal(f.g.dungeon!.gwEndTime, 0);
    assert.equal(f.call(18055).res, 1); assert.equal(f.call(18052).gw_count, 1);
  } finally { f.db.close(); }
});

test('guild kill mails configured ranking awards exactly once and never alters the independent guild boss', () => {
  const f = fixture(); try {
    const b = f.member('RankMember'); const need = f.mod.gdNeedHurt(f.ctx, 1);
    f.g.boss = { curId: 1, rounds: { '1': { hp: 9999999, isFin: 0 } }, hurt: {}, used: 0, buyCount: 0, maxHurt: 0, day: '' };
    const boss = structuredClone(f.g.boss);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, 100, false, true);
    f.mod.commitGdDamage({ ...f.ctx, session: { ...f.ctx.session, player: b.player } }, b.player, f.g, f.g.dungeon!, need, false, true);
    assert.deepEqual(f.g.boss, boss); assert.equal(f.g.dungeon!.chapter, 2);
    const first = f.repo.listMails(b.player.rid); const second = f.repo.listMails(f.player.rid);
    assert.equal(first.length, 1); assert.equal(second.length, 1);
    assert.deepEqual(JSON.parse(first[0].items).assets.map((a: any) => a.val), [300, 75000]);
    assert.deepEqual(JSON.parse(second[0].items).assets.map((a: any) => a.val), [280, 70000]);
    assert.equal(getByLabel(b.player, 'contribution'), 210); assert.equal(f.g.members[b.player.rid].value, 210);
    f.mod.commitGdDamage(f.ctx, f.player, f.g, f.g.dungeon!, 1, false, true);
    assert.equal(f.repo.listMails(f.player.rid).length, 1); assert.equal(f.repo.listMails(b.player.rid).length, 1);
  } finally { f.db.close(); }
});

test('guild rank mail partial insert failure rolls back all chapter rewards, shared HP and mail rows', () => {
  const f = fixture(); try {
    const b = f.member('RankRollback'); const st = f.g.dungeon!; st.hurtBy = { [b.player.rid]: 1 };
    const before = structuredClone(f.g); const contribution = getByLabel(f.player, 'contribution');
    const add = f.repo.addMail.bind(f.repo); let inserts = 0; f.repo.addMail = mail => { const id = add(mail); if (++inserts === 2) throw new Error('injected second rank mail failure'); return id; };
    assert.equal(f.call(18053, { id: 1 }).res, 0);
    assert.deepEqual(f.g, before); assert.equal(getByLabel(f.player, 'contribution'), contribution);
    assert.equal(f.repo.listMails(f.player.rid).length, 0); assert.equal(f.repo.listMails(b.player.rid).length, 0);
    assert.equal(f.packets.some(p => [16005,14002,17021].includes(p.cmd)), false);
  } finally { f.db.close(); }
});

test('guild rank mail claims persist rewards and claim flags atomically and cannot be replayed', () => {
  const f = fixture(); try {
    assert.equal(f.call(18053, { id: 1 }).res, 1);
    const mail = f.repo.listMails(f.player.rid)[0]; assert.ok(mail);
    const before = getByLabel(f.player, 'contribution');
    const update = f.repo.updateMailStatus.bind(f.repo);
    f.repo.updateMailStatus = (...args) => { update(...args); throw new Error('injected claim marker failure'); };
    assert.equal(f.call(16004, { id: mail.id }).code, 0);
    assert.equal(getByLabel(f.player, 'contribution'), before); assert.equal(f.repo.getMail(mail.id, f.player.rid)!.status, 0);
    assert.equal(f.packets.some(p => p.cmd === 17021), false);
    f.repo.updateMailStatus = update;
    assert.equal(f.call(16004, { id: mail.id }).code, 1);
    assert.equal(getByLabel(f.player, 'contribution'), before + 300);
    assert.equal(f.call(16004, { id: mail.id }).code, 1); assert.equal(getByLabel(f.player, 'contribution'), before + 300);
    assert.equal(getByLabel(new Player(f.repo, f.repo.getRole(f.player.rid)!), 'contribution'), before + 300);
  } finally { f.db.close(); }
});

test('mail claim-all rolls back earlier rewards and flags when a later row update fails', () => {
  const f = fixture(); try {
    for (let i = 0; i < 2; i++) f.repo.addMail({ rid: f.player.rid, title: 'Atomic mail', content: '', sender: '系统', items: JSON.stringify({ assets: [{ type: -49, val: 30 }], items: [{ base_id: 100030, bind: 1, quantity: 2 }] }), created_at: f.world.now(), expire_at: f.world.now() + 86400 });
    const update = f.repo.updateMailStatus.bind(f.repo); let calls = 0;
    f.repo.updateMailStatus = (...args) => { update(...args); if (++calls === 2) throw new Error('injected second claim failure'); };
    assert.equal(f.call(16007).error_code, 2); assert.equal(getByLabel(f.player, 'contribution'), 0); assert.equal(countItem(f.player, 100030), 0);
    assert.ok(f.repo.listMails(f.player.rid).every(m => m.status === 0));
    f.repo.updateMailStatus = update; assert.equal(f.call(16007).error_code, 1);
    assert.equal(getByLabel(f.player, 'contribution'), 60); assert.equal(countItem(f.player, 100030), 4);
    assert.equal(f.call(16007).error_code, 1); assert.equal(countItem(f.player, 100030), 4);
  } finally { f.db.close(); }
});
