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
import { guilds } from '../src/game/services/guildState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture(file = ':memory:') {
  guilds.clear();
  const db = new Db(file), repo = new Repo(db), world = new World({ ...WORLD_DEPS(data), repo } as any), packets: any[] = [];
  const players = Array.from({ length: 4 }, (_, i) => {
    const a = repo.findOrCreateAccount({ account: 'join-setting-' + i, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Setting' + i, lev: i === 3 ? 10 : 30, career: 1, sex: 1, realm: 0, gold: 0 }));
    if (i < 3) p.updateRole({ guild_id: 7801, guild_name: '设置验证', guild_job: i === 0 ? 2 : i === 1 ? 1 : 0 });
    p.set('wallet', { res: { '-3': 3000, '-2': 100000000, '-49': 1000000 } }); p.flush(true); return p;
  });
  const sessions = players.map(p => ({ player: p, world, isClosed: false, send(cmd: number, value: any) { packets.push({ rid: p.rid, cmd, data: structuredClone(value) }); } }));
  sessions.forEach(s => world.onlineByRid.set(s.player.rid, s as any));
  const g: any = { id: 7801, name: '设置验证', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 0, joinLev: 1,
    leaderId: players[0].rid, createTime: 1, members: Object.fromEntries(players.slice(0, 3).map((p, i) => [p.rid, { rid: p.rid, post: 2 - i, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 }])),
    applies: [], skills: { '1:1': 1 }, logs: [] };
  repo.saveGuild(g); guilds.set(g.id, g);
  const handlers = new Map<number, any>(); new GuildModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, payload: any = {}, who = 0) => { packets.length = 0; handlers.get(cmd)({ world, session: sessions[who], cmd, data: payload }); return packets.findLast(p => p.rid === players[who].rid && p.cmd === cmd)?.data; };
  const saved = () => ({ guild: repo.allGuilds(), roles: players.map(p => repo.getRole(p.rid)), wallets: players.map(p => repo.loadModule(p.rid, 'wallet', null)) });
  return { db, repo, world, players, sessions, g, call, saved, packets };
}

test('native18013 changes approval mode and level before success, keeps skills and every wallet, and refreshes both online administrators', () => {
  const f = fixture(); try {
    const before = f.saved(), send = f.sessions[0].send;
    f.sessions[0].send = (cmd, value) => { if (cmd === 18013 && value.res === 1) { const [g] = f.repo.allGuilds(); assert.equal(g.join_type, 1); assert.equal(g.join_lev, 20); } send(cmd, value); };
    assert.deepEqual(f.call(18013, { type: 2, lev: 20 }), { res: 1, msg: '', type: 2, lev: 20 });
    assert.deepEqual(f.g.skills, { '1:1': 1 }); assert.deepEqual(f.saved().wallets, before.wallets); assert.deepEqual(f.saved().roles, before.roles);
    for (const i of [0, 1]) assert.ok(f.packets.some(p => p.rid === f.players[i].rid && p.cmd === 18000 && p.data.join_type === 2 && p.data.join_lev === 20));
  } finally { f.db.close(); }
});

test('saving native free1 level1 never spends skill resources or creates a skill level', () => {
  const f = fixture(); try {
    f.g.skills = {}; f.g.joinType = 1; f.g.joinLev = 20; f.repo.saveGuild(f.g); const before = f.saved();
    assert.equal(f.call(18013, { type: 1, lev: 1 }).res, 1); assert.equal(f.g.joinType, 0); assert.equal(f.g.joinLev, 1);
    assert.deepEqual(f.g.skills, {}); assert.deepEqual(f.saved().wallets, before.wallets); assert.equal(f.g.active, undefined);
  } finally { f.db.close(); }
});

test('a vice leader can select free1 up to native level60, ordinary members and nonguild roles cannot change requirements', () => {
  const f = fixture(); try {
    for (const who of [2, 3]) { const before = f.saved(); assert.equal(f.call(18013, { type: 1, lev: 10 }, who).res, 0); assert.deepEqual(f.saved(), before); }
    assert.equal(f.call(18013, { type: 2, lev: 60 }, 1).res, 1); assert.equal(f.g.joinLev, 60);
    assert.equal(f.call(18013, { type: 1, lev: 10 }, 1).res, 1); assert.equal(f.g.joinType, 0); assert.equal(f.g.joinLev, 10);
  } finally { f.db.close(); }
});

test('pending applications survive setting changes, fresh level checks prevent admission, and query flags are personal and read only', () => {
  const f = fixture(); try {
    assert.equal(f.call(18013, { type: 2, lev: 10 }).res, 1); assert.equal(f.call(18004, { id: f.g.id }, 3).res, 1);
    const pending = structuredClone(f.g.applies); assert.equal(f.call(18013, { type: 2, lev: 20 }).res, 1); assert.deepEqual(f.g.applies, pending);
    const before = f.saved(); assert.equal(f.call(18006, {}, 3).guild_list[0].in_apply, 1); assert.equal(f.call(18002, { name: f.g.name }, 3).guild_list[0].in_apply, 1);
    assert.equal(f.call(18006, {}, 0).guild_list[0].in_apply, 0); assert.deepEqual(f.saved(), before);
    assert.equal(f.call(18015, { role_id: f.players[3].rid, type: 1 }).res, 0); assert.equal(f.players[3].row.guild_id, 0); assert.deepEqual(f.g.applies, pending);
    assert.equal(f.call(18013, { type: 1, lev: 10 }).res, 1); assert.equal(f.players[3].row.guild_id, 0); // Changing mode never silently admits waiting roles.
    assert.equal(f.call(18004, { id: f.g.id }, 3).res, 1); assert.equal(f.players[3].row.guild_id, f.g.id); assert.deepEqual(f.g.applies, []);
  } finally { f.db.close(); }
});

for (const target of ['guild', 'pending']) test(`settings partial ${target} SQL failure restores all requirements and actor pending modules, then retries without skill charges`, () => {
  const f = fixture(); try {
    f.players[0].set('settingPending', { value: 9 }); const before = f.saved(), guild = structuredClone(f.g), dirty = f.players[0].dirtyCount;
    const save = f.repo.saveGuild.bind(f.repo), module = f.repo.saveModule.bind(f.repo); let injected = false;
    if (target === 'guild') f.repo.saveGuild = g => { save(g); injected = true; throw Error('partial settings guild'); };
    else f.repo.saveModule = (rid, name, value) => { module(rid, name, value); if (name === 'settingPending') { injected = true; throw Error('partial pending setting'); } };
    assert.equal(f.call(18013, { type: 2, lev: 20 }).res, 0); assert.equal(injected, true); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
    assert.equal(f.players[0].dirtyCount, dirty); assert.deepEqual(f.players[0].peek('settingPending'), { value: 9 });
    assert.equal(f.packets.some(p => [12011, 18000, 18024, 18030, 17021].includes(p.cmd)), false);
    f.repo.saveGuild = save; f.repo.saveModule = module; assert.equal(f.call(18013, { type: 2, lev: 20 }).res, 1); assert.deepEqual(f.saved().wallets, before.wallets);
  } finally { f.db.close(); }
});

test('legacy raw mode2 can be repaired through an authorized explicit setting without rewriting ambiguous stored1 or granting membership', () => {
  const f = fixture(); try {
    f.g.joinType = 2; f.repo.saveGuild(f.g); assert.equal(f.call(18013, { type: 2, lev: 1 }).res, 1); assert.equal(f.g.joinType, 1);
    const before = f.saved(); assert.equal(f.call(18000).join_type, 2); assert.equal(f.call(18006, {}, 3).guild_list[0].join_type, 2); assert.deepEqual(f.saved(), before);
  } finally { f.db.close(); }
});

test('malformed settings and old skill-style codes cannot change requirements or spend skill resources', () => {
  for (const value of [{ type: 0, lev: 1 }, { type: 3, lev: 1 }, { type: 6, lev: 1 }, { type: NaN, lev: 1 }, { type: 1.5, lev: 1 },
    { type: 1, lev: 0 }, { type: 1, lev: 61 }, { type: 1, lev: NaN }, { type: 1, lev: 1.5 }]) {
    const f = fixture(); try {
      const before = f.saved(), g = structuredClone(f.g); assert.equal(f.call(18013, value).res, 0); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, g);
    } finally { f.db.close(); }
  }
});

test('list projection treats malformed pending data as no usable application without repairing its stored value', () => {
  for (const applies of [null, 'bad', [null]]) {
    const f = fixture(); try {
      f.g.applies = applies; f.repo.saveGuild(f.g); const before = f.saved();
      assert.equal(f.call(18006, {}, 3).guild_list[0].in_apply, 0); assert.equal(f.call(18002, { name: f.g.name }, 3).guild_list[0].in_apply, 0);
      assert.deepEqual(f.saved(), before); assert.deepEqual(f.g.applies, applies);
    } finally { f.db.close(); }
  }
});

test('stale actor ownership, missing SQL guild and conflicting settings refuse writes rather than revive or overwrite', () => {
  for (const kind of ['role', 'zone', 'deleted', 'leader', 'mode', 'level', 'badMember', 'badMode']) {
    const f = fixture(); try {
      if (kind === 'role') f.repo.updateRoleFields(f.players[0].rid, { guild_id: 7999 });
      else if (kind === 'zone') f.db.run('UPDATE role SET zone_id=2 WHERE rid=?', f.players[0].rid);
      else if (kind === 'deleted') f.repo.deleteGuild(f.g.id);
      else if (kind === 'leader') f.db.run('UPDATE guild SET leader_id=? WHERE guild_id=?', f.players[1].rid, f.g.id);
      else if (kind === 'mode') f.db.run('UPDATE guild SET join_type=1 WHERE guild_id=?', f.g.id);
      else if (kind === 'level') f.db.run('UPDATE guild SET join_lev=30 WHERE guild_id=?', f.g.id);
      else if (kind === 'badMember') f.g.members[String(f.players[0].rid)].rid = -1;
      else f.g.joinType = 99;
      const before = f.saved(), g = structuredClone(f.g); assert.equal(f.call(18013, { type: 2, lev: 20 }).res, 0, kind); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, g);
    } finally { f.db.close(); }
  }
});

test('unchanged settings acknowledge without another log or flushing unrelated pending modules', () => {
  const f = fixture(); try {
    assert.equal(f.call(18013, { type: 2, lev: 20 }).res, 1); f.players[0].set('settingPending', { value: 9 });
    const before = f.saved(), g = structuredClone(f.g), dirty = f.players[0].dirtyCount; f.repo.saveGuild = () => { throw Error('unchanged settings must not save'); };
    assert.equal(f.call(18013, { type: 2, lev: 20 }).res, 1); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, g);
    assert.equal(f.repo.listModules(f.players[0].rid).includes('settingPending'), false); assert.equal(f.players[0].dirtyCount, dirty);
  } finally { f.db.close(); }
});

test('explicit legacy repair and new level gate survive a separate process without changing skills or wallets', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-join-setting-')), file = join(dir, 'game.db'), f = fixture(file);
  try {
    f.g.joinType = 2; f.repo.saveGuild(f.g); assert.equal(f.call(18013, { type: 2, lev: 20 }).res, 1);
    const before = f.saved(); f.db.close();
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';
      import {Player} from './src/game/player.ts';import {GameData} from './src/data/configLoader.ts';
      import {GuildModule,loadGuilds,findGuild} from './src/game/modules/guild.ts';
      const db=new Db(process.env.SETTINGS_DB),repo=new Repo(db),packets=[],data=new GameData('data/config');
      const row=repo.allRoles(1).find(r=>r.name==='Setting3'),p=new Player(repo,row),world={deps:{repo,data},log:{info(){},warn(){},error(){}}};
      loadGuilds({world});const g=findGuild(7801);assert.equal(g.joinType,1);assert.equal(g.joinLev,20);assert.deepEqual(g.skills,{'1:1':1});
      const handlers=new Map();new GuildModule().register({on:(n,h)=>handlers.set(n,h)});
      handlers.get(18004)({world,session:{player:p,send:(cmd,value)=>packets.push({cmd,value})},data:{id:7801}});
      assert.equal(packets.find(p=>p.cmd===18004).value.res,0);assert.equal(repo.getRole(p.rid).guild_id,0);
      assert.ok(repo.allRoles(1).every(r=>repo.loadModule(r.rid,'wallet',null).res['-3']===3000));db.close();
    `], { cwd: process.cwd(), env: { ...process.env, SETTINGS_DB: file }, encoding: 'utf8' });
    assert.equal(probe.status, 0, probe.stdout + probe.stderr);
    const db = new Db(file); try { const repo = new Repo(db); assert.deepEqual(repo.allGuilds(), before.guild); } finally { db.close(); }
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});
