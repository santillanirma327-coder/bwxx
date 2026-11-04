import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { BossModule, getBossSave, settleGuildBoss } from '../src/game/modules/boss.ts';
import { loadGuilds, findGuild } from '../src/game/modules/guild.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture() {
  const db = new Db(':memory:'); const repo = new Repo(db);
  let now = Math.floor(new Date(2026, 9, 20, 10, 0).getTime() / 1000);
  const players: Player[] = []; const sessions = new Map(); const packets: any[] = [];
  for (const name of ['First', 'Enemy', 'Ally']) {
    const account = repo.findOrCreateAccount({ account: name, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name, career: 0, sex: 1, realm: 0, lev: 2, gold: 0 });
    const p = new Player(repo, row);
    p.updateRole({ guild_id: name === 'Enemy' ? 6102 : 6101 });
    p.set('hero', { heroes: [createHero(105060, 1, name === 'Enemy' ? 1 : 100, 5), createHero(101010, 2, 1, 1)], next_id: 3, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '1': 2 }, bySign: { '5': { '2': 1 }, '6': { '3': 1 }, '14': { '4': 2 }, '15': { '5': 2 } } });
    p.flush(true); players.push(p);
  }
  for (const id of [6101, 6102]) repo.saveGuild({ id, name: `Guild${id}`, lev: 1, exp: 0, board: '', banner: '', flagId: 0, joinType: 0, joinLev: 0,
    leaderId: id === 6101 ? players[0].rid : players[1].rid, createTime: now,
    members: Object.fromEntries(players.filter(p => p.row.guild_id === id).map(p => [p.rid, { rid: p.rid, post: 2, value: 0, dailyValue: 0, enterTime: now, lastLogin: now }])),
    applies: [], skills: {}, logs: [] } as any);
  const deps: any = { ...WORLD_DEPS(data), repo }; deps.config.newbieProtection = { enabled: false };
  const world: any = { deps, now: () => now, getOnline: (rid: number) => sessions.get(rid), createPlayer: (row: any) => new Player(repo, row),
    log: { info() {}, warn() {}, error() {} }, invalidateRank() {} };
  for (const player of players) sessions.set(player.rid, { player, world, send: (cmd: number, value: any) => packets.push({ rid: player.rid, cmd, data: structuredClone(value) }) });
  const ctx: any = { world, session: sessions.get(players[0].rid), data: {}, reply: sessions.get(players[0].rid).send }; loadGuilds(ctx);
  for (const id of [6101, 6102]) { const g = findGuild(id)!; const row = repo.allGuilds().find(r => r.guild_id === id)!;
    const fresh = { ...g, members: JSON.parse(row.members), boss: undefined }; Object.assign(g, fresh); }
  const handlers = new Map(); const mod = new BossModule(); mod.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, value: any = {}, p = players[0]) => { packets.length = 0; const session = sessions.get(p.rid) ?? { player: p, world, send: ctx.session.send };
    handlers.get(cmd)({ ...ctx, session, cmd, data: value }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const setTime = (hour: number, minute = 0, day = 20) => { now = Math.floor(new Date(2026, 9, day, hour, minute).getTime() / 1000); };
  for (const p of players) { call(31201, {}, p); p.flush(true); }
  return { db, repo, players, packets, call, setTime, world, sessions, ctx };
}

test('guild boss sends used counters and local schedule, then resets both cooldowns at local midnight', () => {
  const f = fixture(); try {
    const p = f.players[0]; const s = getBossSave(p); let r = f.call(31201);
    assert.equal(r.boss_times, 0); assert.equal(r.snatch_times, 0);
    assert.equal(new Date(r.challenge_stime * 1000).getHours(), 8);
    assert.equal(new Date(r.snatch_stime * 1000).getHours(), 14);
    s.bossUsed = 3; s.snatchUsed = 2; s.lastBossAt = f.world.now(); s.lastSnatchAt = f.world.now();
    r = f.call(31201); assert.equal(r.boss_times, 3); assert.equal(r.snatch_times, 2);
    f.setTime(0, 0, 21); r = f.call(31201);
    assert.equal(r.boss_times, 0); assert.equal(r.snatch_times, 0); assert.equal(s.lastBossAt, 0); assert.equal(s.lastSnatchAt, 0);
  } finally { f.db.close(); }
});

test('guild boss real combat uses native sign five, configured HP and five rounds; score matches damage conversion', () => {
  const f = fixture(); try {
    const r = f.call(31204); assert.equal(r.res, 1);
    const battle = f.packets.find(p => p.cmd === 14002).data;
    assert.equal(battle.type, 9); assert.equal(battle.max_round, 5); assert.equal(battle.round_list.length, 5);
    assert.deepEqual(battle.role_list[0].hero_list.map((h: any) => h.id), [1]);
    assert.deepEqual(battle.role_list[0].hero_list.map((h: any) => h.pos), [2]);
    const boss = battle.role_list[1].hero_list[0]; assert.equal(Number(boss.hp_max), 99999999999);
    const lost = Number(boss.hp) - battle.foe_hp_left[boss.id];
    assert.ok(lost > 0); assert.equal(Number(r.damage), lost); assert.equal(Number(r.get_boss_score), Math.floor(lost / 100));
    assert.equal(getBossSave(f.players[0]).bossScore, Number(r.get_boss_score));
    assert.equal(r.boss_times, 1); assert.equal(new Player(f.repo, f.repo.getRole(f.players[0].rid)!).get<any>('boss', () => ({})).bossUsed, 1);
    assert.equal(f.call(31204).res, 0);
  } finally { f.db.close(); }
});

test('guild boss rejects closed phase and empty formation without consuming attempts', () => {
  const f = fixture(); try {
    f.setTime(7, 59); assert.equal(f.call(31204).res, 0);
    f.setTime(14); assert.equal(f.call(31204).res, 0);
    f.setTime(10); f.players[0].set('formation', { pos: { '1': 2 }, bySign: { '5': {}, '14': { '1': 1 } } });
    assert.equal(f.call(31204).res, 0); assert.equal(getBossSave(f.players[0]).bossUsed, 0);
    assert.equal(f.packets.some(p => p.cmd === 14002), false);
  } finally { f.db.close(); }
});

test('guild boss save failure restores player, guild and database and sends no battle success', () => {
  const f = fixture(); try {
    const p = f.players[0]; const before = structuredClone(getBossSave(p)); const g = findGuild(6101)!; const gb = structuredClone(g);
    const save = f.repo.saveGuild.bind(f.repo); f.repo.saveGuild = row => { save(row); throw Error('injected guild save'); };
    assert.equal(f.call(31204).res, 0); assert.deepEqual(getBossSave(p), before); assert.deepEqual(g, gb);
    assert.deepEqual(new Player(f.repo, f.repo.getRole(p.rid)!).get('boss', () => ({})), before);
    assert.equal(f.packets.some(p => p.cmd === 14002 || p.cmd === 31212), false);
  } finally { f.db.close(); }
});

test('guild boss snatch list shows other guilds real formations including offline scores', () => {
  const f = fixture(); try {
    const enemy = f.players[1]; getBossSave(enemy).bossScore = 1000; getBossSave(enemy).snatchScore = 200; enemy.markDirty('boss'); enemy.flush(true);
    f.sessions.delete(enemy.rid);
    const r = f.call(31205); assert.equal(r.snatch_list.length, 1);
    const row = r.snatch_list[0]; assert.equal(Number(row.id), enemy.rid); assert.equal(row.hero_list[0].id, 1);
    assert.deepEqual(row.pos_list, [{ pos: 3, id: 1 }]);
    assert.equal(Number(row.boss_score), 1000); assert.equal(Number(row.snatch_score), 200); assert.ok(row.fc > 0);
    assert.equal(Number(f.call(31202).rank_list[0].score), 1200);
  } finally { f.db.close(); }
});

test('guild boss snatch only transfers floor twenty-five percent on a real victory and persists both accounts', () => {
  const f = fixture(); try {
    f.setTime(15); const [p, foe] = f.players; const fs = getBossSave(foe); fs.bossScore = 100; fs.snatchScore = 903; foe.markDirty('boss'); foe.flush(true);
    const r = f.call(31206, { id: foe.rid }); assert.equal(r.res, 1); assert.equal(Number(r.get_snatch_score), 250);
    const b = f.packets.find(p => p.cmd === 14002).data; assert.equal(b.type, 10); assert.equal(b.result, 1); assert.equal(b.max_round, 20);
    assert.deepEqual(b.role_list[0].hero_list.map((h: any) => h.id), [1]); assert.equal(b.role_list[1].hero_list[0].base_id, 105060);
    assert.deepEqual(b.role_list.map((r: any) => r.hero_list.map((h: any) => h.pos)), [[3], [3]]);
    assert.equal(getBossSave(foe).bossScore + getBossSave(foe).snatchScore, 753);
    assert.equal(getBossSave(p).snatchScore, 250); assert.equal(r.snatch_times, 1);
    assert.deepEqual(getBossSave(p).logs.map(l => [l.log_type, l.name]), [[1, foe.name]]);
    assert.deepEqual(getBossSave(foe).logs.map(l => [l.log_type, l.name]), [[3, p.name]]);
    for (const role of [p, foe]) assert.deepEqual(new Player(f.repo, f.repo.getRole(role.rid)!).get('boss', () => ({})), getBossSave(role));
    assert.equal(f.call(31206, { id: foe.rid }).res, 0);
  } finally { f.db.close(); }
});

test('guild boss snatch loss consumes one chance but neither creates nor steals score', () => {
  const f = fixture(); try {
    f.setTime(15); const [weak, strong] = f.players;
    // Battle-strength fixtures replace the roster, not its already-issued ID sequence.
    strong.set('hero', { heroes: [createHero(105060, 1, 200, 10)], next_id: 3, max_num: 100, buy_count: 0 });
    weak.set('hero', { heroes: [createHero(101010, 1, 1, 1)], next_id: 3, max_num: 100, buy_count: 0 });
    getBossSave(strong).bossScore = 1000;
    const r = f.call(31206, { id: strong.rid }); assert.equal(r.res, 1); assert.equal(Number(r.get_snatch_score), 0);
    assert.equal(f.packets.find(p => p.cmd === 14002).data.result, 0); assert.equal(getBossSave(strong).bossScore, 1000);
    assert.equal(getBossSave(weak).snatchUsed, 1); assert.equal(f.packets.find(p => p.cmd === 31209).data.result, 0);
    assert.deepEqual(getBossSave(weak).logs.map(l => [l.log_type, l.name]), [[2, strong.name]]);
    assert.deepEqual(getBossSave(strong).logs.map(l => [l.log_type, l.name]), [[4, weak.name]]);
  } finally { f.db.close(); }
});

test('guild boss snatch includes offline defender artifacts and their actual opening anger effects', () => {
  const f = fixture(); try {
    f.setTime(15); const foe = f.players[1]; foe.updateRole({ lev: 160 });
    foe.set('artifact', { owned: { '13040040': 1 }, equips: { '1': { id: 13040040, help_id: 0, lev: 1, star: 5, change_lev: 0 } } });
    foe.flush(true); f.sessions.delete(foe.rid);
    assert.equal(f.call(31206, { id: foe.rid }).res, 1);
    const battle = f.packets.find(p => p.cmd === 14002).data;
    assert.deepEqual(battle.role_list[1].ga_list, [{ id: 1, base_id: 13040040, change_lev: 0 }]);
    assert.ok(battle.ga_stat.some((s: any) => s.group === 2 && s.base_id === 13040040 && s.dec_anger >= 2));
    const opening = battle.round_list[0].skill_action_list.flatMap((a: any) => a.skill_play_list)
      .filter((p: any) => p.self_type === 2 && p.self_group === 2);
    assert.ok(opening.length); assert.ok(opening.every((p: any) => p.target_group === 1));
    assert.ok(opening.some((p: any) => p.target_change_effs.some((e: any) => e.key === 4 && e.val < 0)));
  } finally { f.db.close(); }
});

test('guild boss snatch rejects self, own guild, malformed ids, closed phase and empty team', () => {
  const f = fixture(); try {
    const [p, enemy, ally] = f.players; assert.equal(f.call(31206, { id: enemy.rid }).res, 0); f.setTime(15);
    for (const id of [p.rid, ally.rid, 0, -1, 1.5, NaN, Infinity, 999999]) assert.equal(f.call(31206, { id }).res, 0);
    p.set('formation', { pos: { '1': 2 }, bySign: { '6': {}, '15': { '1': 1 } } }); assert.equal(f.call(31206, { id: enemy.rid }).res, 0);
    assert.equal(getBossSave(p).snatchUsed, 0);
  } finally { f.db.close(); }
});

test('guild boss zero-score target creates no score even on a victory', () => {
  const f = fixture(); try {
    f.setTime(15); const r = f.call(31206, { id: f.players[1].rid }); assert.equal(r.res, 1);
    assert.equal(Number(r.get_snatch_score), 0); assert.equal(getBossSave(f.players[0]).snatchScore, 0);
  } finally { f.db.close(); }
});

test('guild boss snatch database failure rolls back both scores, chance, logs and success notifications', () => {
  const f = fixture(); try {
    f.setTime(15); const [p, foe] = f.players; getBossSave(foe).bossScore = 1000; foe.markDirty('boss'); foe.flush(true);
    const before = [p, foe].map(p => structuredClone(getBossSave(p)));
    const save = f.repo.saveModule.bind(f.repo); f.repo.saveModule = (rid, module, value) => { save(rid, module, value); if (rid === p.rid && module === 'boss') throw Error('injected second participant failure'); };
    assert.equal(f.call(31206, { id: foe.rid }).res, 0);
    for (let i = 0; i < 2; i++) { const role = [p, foe][i]; assert.deepEqual(getBossSave(role), before[i]);
      assert.deepEqual(new Player(f.repo, f.repo.getRole(role.rid)!).get('boss', () => ({})), before[i]); }
    assert.equal(f.packets.some(p => p.cmd === 14002 || p.cmd === 31209 || p.cmd === 31210), false);
  } finally { f.db.close(); }
});

test('guild boss sends daily personal and guild ranking mails after twenty, includes offline members and never duplicates', () => {
  const f = fixture(); try {
    const [first, enemy, ally] = f.players;
    for (const [p, score] of [[first, 1000], [enemy, 500]] as const) { const s = getBossSave(p); s.bossUsed = 1; s.bossScore = score; p.markDirty('boss'); p.flush(true); }
    f.setTime(20); settleGuildBoss(f.world); assert.equal(f.repo.listMails(first.rid).length, 0);
    f.sessions.delete(enemy.rid); f.setTime(20, 1); settleGuildBoss(f.world);
    assert.equal(f.repo.listMails(first.rid).length, 2); assert.equal(f.repo.listMails(enemy.rid).length, 2); assert.equal(f.repo.listMails(ally.rid).length, 1);
    const personal = f.repo.listMails(first.rid).find(m => m.title.includes('个人'))!;
    const rankAward: any = data.records('guild_boss_data', '3')[0].award;
    assert.ok(JSON.parse(personal.items).items.length > 0); assert.ok(rankAward);
    assert.match(personal.content, /第1名/);
    settleGuildBoss(f.world); f.call(31201); assert.equal(f.repo.listMails(first.rid).length, 2);
    assert.ok(f.repo.getGlobal('guildBoss:settled:2026-10-20'));
  } finally { f.db.close(); }
});

test('guild boss catches up previous day before rollover resets scores and counters', () => {
  const f = fixture(); try {
    const p = f.players[0]; const s = getBossSave(p); s.bossUsed = 1; s.bossScore = 500; p.markDirty('boss'); p.flush(true);
    f.setTime(8, 0, 21); assert.equal(f.call(31201).boss_times, 0);
    assert.equal(getBossSave(p).bossScore, 0); assert.equal(f.repo.listMails(p.rid).length, 2);
    assert.ok(f.repo.getGlobal('guildBoss:settled:2026-10-20'));
  } finally { f.db.close(); }
});

test('guild boss failed mail insert rolls back all daily awards and marker and can retry safely', () => {
  const f = fixture(); try {
    const p = f.players[0]; const s = getBossSave(p); s.bossUsed = 1; s.bossScore = 500; p.markDirty('boss'); p.flush(true);
    f.setTime(20, 1); const add = f.repo.addMail.bind(f.repo); let count = 0;
    f.repo.addMail = m => { const id = add(m); if (++count === 2) throw Error('injected second award'); return id; };
    const notices = f.packets.length; assert.throws(() => settleGuildBoss(f.world));
    assert.equal(f.repo.listMails(p.rid).length, 0); assert.equal(f.repo.getGlobal('guildBoss:settled:2026-10-20'), undefined);
    assert.equal(f.packets.length, notices); f.repo.addMail = add; settleGuildBoss(f.world);
    assert.equal(f.repo.listMails(p.rid).length, 2);
  } finally { f.db.close(); }
});

test('guild boss enforces configured opening day when a server opening timestamp is available', () => {
  const f = fixture(); try {
    f.world.deps.config.openTime = Math.floor(new Date(2026, 9, 20, 1).getTime() / 1000);
    assert.equal(f.call(31204).res, 0); assert.equal(getBossSave(f.players[0]).bossUsed, 0);
    f.setTime(10, 0, 21); assert.equal(f.call(31204).res, 1);
  } finally { f.db.close(); }
});

test('guild boss limits both modes to three actual attempts, including zero score victories', () => {
  const f = fixture(); try {
    for (const minute of [0, 2, 4]) { f.setTime(10, minute); assert.equal(f.call(31204).res, 1); }
    f.setTime(10, 6); assert.equal(f.call(31204).res, 0); assert.equal(getBossSave(f.players[0]).bossUsed, 3);
    for (const minute of [0, 2, 4]) { f.setTime(15, minute); assert.equal(f.call(31206, { id: f.players[1].rid }).res, 1); }
    f.setTime(15, 6); assert.equal(f.call(31206, { id: f.players[1].rid }).res, 0); assert.equal(getBossSave(f.players[0]).snatchUsed, 3);
  } finally { f.db.close(); }
});

test('guild boss personal preview and rank list agree on participation and ties', () => {
  const f = fixture(); try {
    assert.equal(f.call(31208).self_nth, 0); assert.equal(f.call(31203).self_nth, 0);
    for (const p of f.players) { const s = getBossSave(p); s.bossUsed = 1; s.bossScore = 100; }
    for (let i = 0; i < f.players.length; i++) {
      assert.equal(f.call(31208, {}, f.players[i]).self_nth, i + 1);
      assert.equal(f.call(31203, {}, f.players[i]).self_nth, i + 1);
    }
  } finally { f.db.close(); }
});
