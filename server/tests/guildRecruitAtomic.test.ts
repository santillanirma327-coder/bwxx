import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GuildModule } from '../src/game/modules/guild.ts';
import { ChatModule } from '../src/game/modules/chat.ts';
import { guilds } from '../src/game/services/guildState.ts';
import { guildRecruitKey, guildRecruitHistoryKey, readGuildRecruitCounter, readGuildRecruitHistory } from '../src/game/services/guildRecruitState.ts';
import { loadProtocol } from '../src/net/protocol.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config'), proto = loadProtocol({ protocolDir: 'data/protocol' } as never);
const NOW = Date.parse('2026-10-30T12:00:00+08:00') / 1000;
function fixture(file = ':memory:') {
  guilds.clear(); const db = new Db(file), repo = new Repo(db), deps: any = WORLD_DEPS(data); deps.repo = repo; deps.config.platform = 'release';
  const world = new World(deps), packets: any[] = []; let now = NOW; world.now = () => now;
  const players = Array.from({ length: 5 }, (_, i) => {
    const zone = i === 4 ? 2 : 1, a = repo.findOrCreateAccount({ account: 'recruit-guild-' + i, zoneId: zone });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: zone, name: 'Recruit' + i, lev: 160, career: 1, sex: 1, realm: 1, gold: 0 }));
    if (i < 3) p.updateRole({ guild_id: 8001, guild_name: '招募验证', guild_job: 2 - i }); p.set('wallet', { res: { '-3': 3000 } }); p.flush(true); return p;
  });
  const sessions = players.map(p => ({ player: p, world, isClosed: false, send(cmd: number, value: any) { packets.push({ rid: p.rid, cmd, data: structuredClone(value) }); } }));
  sessions.forEach(s => world.onlineByRid.set(s.player.rid, s as any));
  const g: any = { id: 8001, name: '招募验证', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 1, joinLev: 20, leaderId: players[0].rid, createTime: 1,
    members: Object.fromEntries(players.slice(0, 3).map((p, i) => [p.rid, { rid: p.rid, post: 2 - i, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 }])),
    applies: [{ rid: players[3].rid, name: players[3].name, lev: 160, fc: 0, time: NOW }], skills: {}, logs: [] };
  repo.saveGuild(g); guilds.set(g.id, g); const handlers = new Map<number, any>();
  for (const module of [new GuildModule(), new ChatModule()]) module.register({ on: (cmd, handler) => { assert.equal(handlers.has(cmd), false); handlers.set(cmd, handler); } });
  const call = (cmd: number, payload: any = {}, who = 0) => { packets.length = 0; handlers.get(cmd)({ world, session: sessions[who], cmd, data: payload }); return packets.findLast(p => p.rid === players[who].rid && p.cmd === cmd)?.data; };
  const counterKey = () => guildRecruitKey(1, g.id, g.createTime);
  const counter = () => readGuildRecruitCounter(repo, 1, g.id, g.createTime, world.now());
  const saved = () => ({ guilds: repo.allGuilds(), globals: db.all('SELECT k,v FROM global_kv ORDER BY k'), wallets: players.map(p => repo.loadModule(p.rid, 'wallet', null)) });
  return { db, repo, world, players, sessions, g, packets, call, saved, counter, counterKey, time: (value: number) => { now = value; } };
}

test('18020 first guild publication is free, durable before acknowledgement and visible in the native same-zone world channel', () => {
  const f = fixture(); try {
    assert.equal(f.call(18000).recruit_count, 0); const send = f.sessions[0].send;
    f.sessions[0].send = (cmd, value) => { if (cmd === 18020 && value.res === 1) { assert.equal(f.counter().count, 1); assert.equal(readGuildRecruitHistory(f.repo, 1).length, 1); } send(cmd, value); };
    assert.equal(f.call(18020).res, 1); assert.equal(f.counter().count, 1); assert.equal(f.players[0].read<any>('wallet')!.res['-3'], 3000);
    const chats = f.packets.filter(p => p.cmd === 10413).map(p => ({ ...p, data: p.data.arr1[0] })); assert.deepEqual(chats.map(p => p.rid), f.players.slice(0, 4).map(p => p.rid));
    assert.ok(chats.every(p => p.data.channel === 1 && p.data.zone_id === 1 && p.data.msg.includes('招募验证') && p.data.msg.includes('20')));
    const missing: string[] = []; encodeFrame(10413, proto.recvSchema(10413)!, f.packets.find(p => p.cmd === 10413).data, { onMissing: p => missing.push(p) }); assert.deepEqual(missing, []);
    assert.equal(f.g.dungeon, undefined); assert.equal(f.g.applies.length, 1); assert.equal(f.call(18000).recruit_count, 1);
  } finally { f.db.close(); }
});

test('the vice shares the first free slot and every subsequent publication costs exactly20 from its actual publisher', () => {
  const f = fixture(); try {
    assert.equal(f.call(18020).res, 1); f.time(NOW + 1); assert.equal(f.call(18020, {}, 1).res, 1);
    assert.equal(f.counter().count, 2); assert.equal(f.players[0].read<any>('wallet')!.res['-3'], 3000); assert.equal(f.players[1].read<any>('wallet')!.res['-3'], 2980);
    const history = f.call(10413, {}, 3).arr1.filter((p: any) => p.channel === 1); assert.equal(history.length, 2); assert.deepEqual(history.map((p: any) => Number(p.rid)), f.players.slice(0, 2).map(p => p.rid));
    assert.equal(f.call(10413, {}, 4).arr1.some((p: any) => p.channel === 1), false);
  } finally { f.db.close(); }
});

test('ordinary members, nonguild roles and stale SQL ownership cannot publish or consume the shared daily count', () => {
  for (const kind of ['member', 'none', 'SQL', 'missingGuild']) {
    const f = fixture(); try {
      if (kind === 'SQL') f.repo.updateRoleFields(f.players[0].rid, { guild_id: 9999 }); if (kind === 'missingGuild') f.repo.deleteGuild(f.g.id);
      const before = f.saved(), g = structuredClone(f.g), who = kind === 'member' ? 2 : kind === 'none' ? 3 : 0;
      assert.equal(f.call(18020, {}, who).res, 0); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, g); assert.equal(f.packets.some(p => p.cmd === 10413), false);
    } finally { f.db.close(); }
  }
});

for (const target of ['counter', 'history', 'guild', 'wallet']) test(`partial ${target} write rolls back paid recruitment and every notification, then retries exactly once`, () => {
  const f = fixture(); try {
    assert.equal(f.call(18020).res, 1); const before = f.saved(), g = structuredClone(f.g), set = f.repo.setGlobal.bind(f.repo), save = f.repo.saveGuild.bind(f.repo), module = f.repo.saveModule.bind(f.repo); let hit = false;
    if (target === 'counter' || target === 'history') f.repo.setGlobal = (key, value) => { set(key, value); if (key === (target === 'counter' ? f.counterKey() : guildRecruitHistoryKey(1))) { hit = true; throw Error('partial recruit global'); } };
    else if (target === 'guild') f.repo.saveGuild = guild => { save(guild); hit = true; throw Error('partial recruit guild'); };
    else f.repo.saveModule = (rid, key, value) => { module(rid, key, value); if (key === 'wallet') { hit = true; throw Error('partial recruit wallet'); } };
    assert.equal(f.call(18020).res, 0); assert.equal(hit, true); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, g);
    assert.equal(f.players[0].read<any>('wallet')!.res['-3'], 3000); assert.equal(f.packets.some(p => [10413, 18000].includes(p.cmd)), false);
    f.repo.setGlobal = set; f.repo.saveGuild = save; f.repo.saveModule = module;
    assert.equal(f.call(18020).res, 1); assert.equal(f.counter().count, 2); assert.equal(f.players[0].read<any>('wallet')!.res['-3'], 2980);
  } finally { f.db.close(); }
});

test('paid recruitment with insufficient gold cannot publish, advance the counter or mutate shared guild state', () => {
  const f = fixture(); try {
    assert.equal(f.call(18020).res, 1); f.players[1].set('wallet', { res: { '-3': 19 } }); f.players[1].flush(true); const before = f.saved();
    assert.equal(f.call(18020, {}, 1).res, 0); assert.deepEqual(f.saved(), before); assert.equal(f.packets.some(p => p.cmd === 10413), false);
  } finally { f.db.close(); }
});

test('UTC+8 midnight grants the next shared free slot as a read-only projection, while clock rollback never grants another', () => {
  const f = fixture(); try {
    const end = Date.parse('2026-10-30T23:59:59+08:00') / 1000; f.time(end); assert.equal(f.call(18020).res, 1); const before = f.saved();
    f.time(end + 1); assert.equal(f.call(18000).recruit_count, 0); assert.deepEqual(f.saved(), before);
    assert.equal(f.call(18020, {}, 1).res, 1); assert.equal(f.counter().count, 1); assert.equal(f.counter().day, '2026-10-31');
    assert.ok(f.players.every(p => p.read<any>('wallet')!.res['-3'] === 3000)); const paid = f.saved();
    f.time(end); assert.equal(f.call(18000).recruit_count, 255); assert.equal(f.call(18020).res, 0); assert.deepEqual(f.saved(), paid);
  } finally { f.db.close(); }
});

test('reusing a guild id with a different creation time cannot inherit the previous guild daily count', () => {
  const f = fixture(); try {
    assert.equal(f.call(18020).res, 1); const oldKey = f.counterKey(); f.repo.deleteGuild(f.g.id); f.g.createTime = 2; f.repo.saveGuild(f.g);
    assert.equal(f.call(18000).recruit_count, 0); assert.equal(f.call(18020).res, 1); assert.equal(f.counter().count, 1);
    assert.notEqual(f.counterKey(), oldKey); assert.equal(JSON.parse(f.repo.getGlobal(oldKey)!).count, 1); assert.equal(f.players[0].read<any>('wallet')!.res['-3'], 3000);
  } finally { f.db.close(); }
});

test('counter wire projection saturates at255 while paid publications retain the exact durable larger count', () => {
  const f = fixture(); try {
    f.repo.setGlobal(f.counterKey(), JSON.stringify({ version: 1, createdAt: 1, day: '2026-10-30', count: 255 }));
    assert.equal(f.call(18020).res, 1); assert.equal(f.counter().count, 256); assert.equal(f.players[0].read<any>('wallet')!.res['-3'], 2980);
    const info = f.call(18000); assert.equal(info.recruit_count, 255); const missing: string[] = [];
    encodeFrame(18000, proto.recvSchema(18000)!, info, { onMissing: p => missing.push(p) }); assert.deepEqual(missing, []);
  } finally { f.db.close(); }
});

test('bad daily counters and histories are preserved and cannot be replaced by a free successful announcement', () => {
  for (const [key, value] of [['counter', 'not-json'], ['counter', JSON.stringify({ version: 1, createdAt: 1, day: '2026-02-30', count: 0 })],
    ['counter', JSON.stringify({ version: 1, createdAt: 99, day: '2026-10-30', count: 0 })], ['counter', JSON.stringify({ version: 1, createdAt: 1, day: '2026-10-30', count: -1 })],
    ['history', JSON.stringify({ version: 1, posts: [null] })]]) {
    const f = fixture(); try {
      f.repo.setGlobal(key === 'counter' ? f.counterKey() : guildRecruitHistoryKey(1), value); const before = f.saved();
      if (key === 'counter') assert.equal(f.call(18000).recruit_count, 255);
      assert.equal(f.call(18020).res, 0); assert.deepEqual(f.saved(), before); assert.equal(f.packets.some(p => p.cmd === 10413), false);
      if (key === 'history') { assert.deepEqual(f.call(10413, {}, 3).arr1, []); assert.deepEqual(f.saved(), before); }
    } finally { f.db.close(); }
  }
});

test('unexpected configured price cannot charge a different amount from the confirmed20-gold dialog', () => {
  const f = fixture(); try {
    const adapter: any = Object.create(data), records = data.records.bind(data); adapter.records = (name: string, sheet: string) => name === 'guild_data' && sheet === 'cfg'
      ? [{ remark: '军团招募消耗', val: 30 }] : records(name, sheet); f.world.deps.data = adapter;
    const before = f.saved(); assert.equal(f.call(18020).res, 0); assert.deepEqual(f.saved(), before);
  } finally { f.db.close(); }
});

test('published appearance is a durable snapshot, preserves other players pending modules and escapes guild markup in the message', () => {
  const f = fixture(); try {
    f.g.name = 'A<团>'; f.repo.saveGuild(f.g); for (const p of f.players.slice(0, 3)) p.updateRole({ guild_name: f.g.name });
    f.players[0].set('look', { cur: { head: 100002, bubble: 20000001 } }); f.players[1].set('look', { cur: { head: 100003 } });
    assert.equal(f.call(18020).res, 1); assert.equal(f.repo.loadModule(f.players[1].rid, 'look', null), null); assert.ok(f.players[1].dirtyCount > 0);
    const post = readGuildRecruitHistory(f.repo, 1)[0]; assert.match(post.msg, /A&lt;团&gt;/); assert.equal(post.looks.find(l => l.key === 1)!.val, 100002);
    f.players[0].read<any>('look')!.cur.head = 100001; const before = f.saved(), again = f.call(10413, {}, 3).arr1[0];
    assert.equal(again.looks.find((l: any) => l.key === 1).val, 100002); assert.deepEqual(f.saved(), before);
  } finally { f.db.close(); }
});

test('publication is durable even if a live observer throws; history recovers it without repeating the charge', () => {
  const f = fixture(); try {
    const send = f.sessions[3].send; f.sessions[3].send = (cmd, value) => { if (cmd === 10413) throw Error('disconnected observer'); send(cmd, value); };
    assert.equal(f.call(18020).res, 1); f.time(NOW + 1); assert.equal(f.call(18020).res, 1);
    assert.equal(f.counter().count, 2); assert.equal(f.players[0].read<any>('wallet')!.res['-3'], 2980); f.sessions[3].send = send;
    assert.equal(f.call(10413, {}, 3).arr1.filter((m: any) => m.channel === 1).length, 2);
  } finally { f.db.close(); }
});

test('two paid publications in the same second retain distinct announcements with the canonical persisted timestamp', () => {
  const f = fixture(); try {
    assert.equal(f.call(18020).res, 1); assert.equal(f.call(18020).res, 1); const posts = readGuildRecruitHistory(f.repo, 1);
    assert.equal(posts.length, 2); assert.equal(posts[0].sendtime, NOW); assert.equal(posts[1].sendtime, NOW); assert.notEqual(posts[0].msg, posts[1].msg);
    assert.match(posts[0].msg, /今日第1次/); assert.match(posts[1].msg, /今日第2次/); assert.equal(f.players[0].read<any>('wallet')!.res['-3'], 2980);
  } finally { f.db.close(); }
});

test('a separate process reloads both shared count and recruitment history without another free slot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-guild-recruit-')), file = join(dir, 'game.db'), f = fixture(file);
  try {
    assert.equal(f.call(18020).res, 1); f.time(NOW + 1); assert.equal(f.call(18020, {}, 1).res, 1); f.db.close();
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';import {Player} from './src/game/player.ts';
      import {GameData} from './src/data/configLoader.ts';import {GuildModule,loadGuilds} from './src/game/modules/guild.ts';import {ChatModule} from './src/game/modules/chat.ts';
      const db=new Db(process.env.RECRUIT_DB),repo=new Repo(db),packets=[],p=new Player(repo,repo.getRole(${f.players[1].rid})),data=new GameData('data/config');
      const world={deps:{repo,data,config:{zoneId:1,platform:'release'}},now:()=>${NOW + 2},log:{info(){},error(){},warn(){}},getOnline:()=>undefined,broadcast(){}};
      loadGuilds({world});const handlers=new Map();for(const module of [new GuildModule(),new ChatModule()])module.register({on:(cmd,h)=>handlers.set(cmd,h)});
      const call=cmd=>{packets.length=0;handlers.get(cmd)({cmd,world,session:{player:p,send:(cmd,value)=>packets.push({cmd,value})},data:{}});return packets.find(p=>p.cmd===cmd).value;};
      assert.equal(call(18000).recruit_count,2);assert.equal(call(10413).arr1.filter(p=>p.channel===1).length,2);
      assert.equal(call(18020).res,1);assert.equal(call(18000).recruit_count,3);assert.equal(repo.loadModule(p.rid,'wallet',null).res['-3'],2960);db.close();
    `], { cwd: process.cwd(), env: { ...process.env, RECRUIT_DB: file }, encoding: 'utf8' });
    assert.equal(probe.status, 0, probe.stdout + probe.stderr);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});
