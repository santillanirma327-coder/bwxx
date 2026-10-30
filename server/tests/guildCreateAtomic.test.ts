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
import { guilds, allocateGuildId } from '../src/game/services/guildState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture(file = ':memory:') {
  guilds.clear();
  const db = new Db(file), repo = new Repo(db), world = new World({ ...WORLD_DEPS(data), repo } as any), packets: any[] = [];
  world.now = () => 1793330000;
  const players = Array.from({ length: 2 }, (_, i) => {
    const a = repo.findOrCreateAccount({ account: 'guild-create-' + i, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Create' + i, lev: 160, career: 1, sex: 1, realm: 0, gold: 0 }));
    p.set('wallet', { res: { '-3': 3000 } }); p.set('recharge', { total_yuan: 30 }); p.flush(true); return p;
  });
  const sessions = players.map(p => ({ player: p, world, isClosed: false, send(cmd: number, value: any) { packets.push({ rid: p.rid, cmd, data: structuredClone(value) }); } }));
  sessions.forEach(s => world.onlineByRid.set(s.player.rid, s as any));
  const handlers = new Map<number, any>(); new GuildModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const payload = { name: '创建验证', board: '验证公告', join_type: 2, need_lev: 1, flag_id: 1, banner: '创建' };
  const call = (cmd = 18003, value: any = payload, who = 0) => { packets.length = 0; handlers.get(cmd)({ world, session: sessions[who], cmd, data: value }); return packets.findLast(p => p.rid === players[who].rid && p.cmd === cmd)?.data; };
  const saved = () => ({ guilds: repo.allGuilds(), roles: players.map(p => repo.getRole(p.rid)), wallets: players.map(p => repo.loadModule(p.rid, 'wallet', null)) });
  return { db, repo, world, players, sessions, packets, payload, call, saved };
}

test('native creation commits exactly 100 gold, leader identity and guild before success; retry cannot create or charge twice', () => {
  const f = fixture(); try {
    const send = f.sessions[0].send; f.sessions[0].send = (cmd, value) => {
      if (cmd === 18003 && value.res === 1) {
        const [g] = f.repo.allGuilds(); assert.ok(g); assert.equal(f.repo.getRole(f.players[0].rid)!.guild_id, g.guild_id);
        assert.equal(f.repo.loadModule<any>(f.players[0].rid, 'wallet', null).res['-3'], 2900);
        assert.equal(guilds.get(g.guild_id)?.leaderId, f.players[0].rid);
      } send(cmd, value);
    };
    assert.equal(f.call().res, 1); const [g] = f.repo.allGuilds(); assert.equal(g.create_time, f.world.now());
    assert.equal(g.join_type, 1); assert.equal(JSON.parse(g.members)[f.players[0].rid].post, 2); assert.equal(JSON.parse(g.logs).length, 1);
    const saved = f.saved(); assert.equal(f.call().res, 0); assert.deepEqual(f.saved(), saved);
  } finally { f.db.close(); }
});

for (const failure of ['guild', 'role', 'wallet', 'pending']) test(`creation partial ${failure} SQL failure restores gold, role, guild map and pending cache before retry`, () => {
  const f = fixture(); try {
    const p = f.players[0]; p.set('creationPending', { value: 7 }); const dirty = p.dirtyCount, before = f.saved(), row = { ...p.row };
    const save = f.repo.saveGuild.bind(f.repo), update = f.repo.updateRoleFields.bind(f.repo), module = f.repo.saveModule.bind(f.repo); let injected = false;
    if (failure === 'guild') f.repo.saveGuild = g => { save(g); injected = true; throw Error('partial guild insert'); };
    else if (failure === 'role') f.repo.updateRoleFields = (rid, fields) => { update(rid, fields); injected = true; throw Error('partial leader identity'); };
    else f.repo.saveModule = (rid, name, value) => { module(rid, name, value); if (name === (failure === 'wallet' ? 'wallet' : 'creationPending')) { injected = true; throw Error('partial module'); } };
    assert.equal(f.call().res, 0); assert.equal(injected, true); assert.deepEqual(f.saved(), before); assert.deepEqual({ ...p.row }, row);
    assert.equal(guilds.size, 0); assert.equal(p.dirtyCount, dirty); assert.deepEqual(p.peek('creationPending'), { value: 7 });
    assert.equal(p.read<any>('wallet')!.res['-3'], 3000); assert.equal(f.repo.listModules(p.rid).includes('creationPending'), false);
    assert.equal(f.packets.some(p => [12011, 18000, 18001].includes(p.cmd)), false);
    f.repo.saveGuild = save; f.repo.updateRoleFields = update; f.repo.saveModule = module;
    assert.equal(f.call().res, 1); assert.equal(f.repo.allGuilds().length, 1); assert.equal(p.read<any>('wallet')!.res['-3'], 2900);
  } finally { f.db.close(); }
});

test('native create modes 1 free and 2 approval map to existing stored 0/1, and queries project the native modes', () => {
  for (const mode of [0, 1, 2]) {
    const f = fixture(); try {
      assert.equal(f.call(18003, { ...f.payload, join_type: mode }).res, 1);
      const [g] = f.repo.allGuilds(); assert.equal(g.join_type, mode === 2 ? 1 : 0);
      assert.equal(f.call(18000, {}).join_type, mode === 2 ? 2 : 1);
      assert.equal(f.call(18006, {}, 1).guild_list[0].join_type, mode === 2 ? 2 : 1);
      assert.equal(f.call(18004, { id: g.guild_id }, 1).res, 1);
      assert.equal(f.repo.getRole(f.players[1].rid)!.guild_id, mode === 2 ? 0 : g.guild_id);
      assert.deepEqual(JSON.parse(f.repo.allGuilds()[0].applies).map((a: any) => a.rid), mode === 2 ? [f.players[1].rid] : []);
    } finally { f.db.close(); }
  }
});

test('creation preserves the thirty-yuan gate, rejects invalid charge or wallet values, and never creates defaults for a rejected role', () => {
  for (const [kind, value] of [['charge', 29], ['charge', NaN], ['charge', Infinity], ['gold', 99], ['gold', NaN], ['gold', Infinity], ['gold', -1], ['gold', 100.5]] as const) {
    const f = fixture(); try {
      f.players[0].set(kind === 'charge' ? 'recharge' : 'wallet', kind === 'charge' ? { total_yuan: value } : { res: { '-3': value } });
      const dirty = f.players[0].dirtyCount, before = f.saved();
      assert.equal(f.call().res, 0, `${kind}:${value}`); assert.deepEqual(f.saved(), before); assert.equal(guilds.size, 0); assert.equal(f.players[0].dirtyCount, dirty);
    } finally { f.db.close(); }
  }
  const f = fixture(); try {
    const fresh = new Player(f.repo, f.repo.getRole(f.players[0].rid)!); f.db.run('DELETE FROM role_module WHERE rid=?', fresh.rid);
    f.sessions[0].player = fresh; assert.equal(f.call().res, 0); assert.equal(fresh.dirtyCount, 0); assert.deepEqual(f.repo.listModules(fresh.rid), []);
  } finally { f.db.close(); }
});

test('invalid creation parameters cannot consume gold or publish a guild', () => {
  for (const payload of [{ join_type: 3 }, { join_type: .5 }, { need_lev: NaN }, { need_lev: -1 }, { need_lev: 1.5 }, { need_lev: 161 },
    { flag_id: -1 }, { flag_id: 256 }, { name: 'a' }, { name: '123456789' }, { board: 'a'.repeat(201) }, { banner: 'abc' }]) {
    const f = fixture(); try {
      const before = f.saved(); assert.equal(f.call(18003, { ...f.payload, ...payload }).res, 0); assert.deepEqual(f.saved(), before); assert.equal(guilds.size, 0);
    } finally { f.db.close(); }
  }
});

test('invalid configured creation fees fail closed and a valid configured fee is exact', () => {
  for (const cost of [-1, 0, 1.5, NaN, Infinity, 150]) {
    const f = fixture(); try {
      const adapter: any = Object.create(data), records = data.records.bind(data);
      adapter.records = (table: string, section: string) => table === 'guild_data' && section === 'cfg' ? [{ remark: '创建军团需要元宝', val: cost }] : records(table, section);
      f.world.deps.data = adapter; const before = f.saved(); assert.equal(f.call().res, cost === 150 ? 1 : 0);
      if (cost === 150) assert.equal(f.repo.loadModule<any>(f.players[0].rid, 'wallet', null).res['-3'], 2850);
      else { assert.deepEqual(f.saved(), before); assert.equal(guilds.size, 0); }
    } finally { f.db.close(); }
  }
});

test('stale role ownership, uncached duplicate names and SQL membership prevent a second guild', () => {
  for (const kind of ['row', 'zone', 'orphan', 'name', 'member', 'badMembers']) {
    const f = fixture(); try {
      if (kind === 'row') f.repo.updateRoleFields(f.players[0].rid, { guild_id: 7998 });
      else if (kind === 'zone') f.db.run('UPDATE role SET zone_id=2 WHERE rid=?', f.players[0].rid);
      else if (kind === 'orphan') f.players[0].updateRole({ guild_id: 7999 });
      else {
        assert.equal(f.call(18003, { ...f.payload, name: kind === 'name' ? f.payload.name : '已有军团' }, 1).res, 1);
        const [g] = f.repo.allGuilds(); if (kind === 'member') f.db.run('UPDATE guild SET members=? WHERE guild_id=?', JSON.stringify({ [f.players[0].rid]: { post: 0 } }), g.guild_id);
        if (kind === 'badMembers') f.db.run('UPDATE guild SET members=? WHERE guild_id=?', '{bad', g.guild_id);
        guilds.clear();
      }
      const before = f.saved(), map = structuredClone(guilds); assert.equal(f.call().res, 0, kind); assert.deepEqual(f.saved(), before); assert.deepEqual(guilds, map);
    } finally { f.db.close(); }
  }
});

test('an uncached occupied guild ID is never overwritten by the staged creation', () => {
  const f = fixture(); try {
    const id = allocateGuildId() + 1, rid = f.players[1].rid;
    f.repo.saveGuild({ id, name: '编号保留', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 0, joinLev: 0,
      leaderId: rid, createTime: 1, members: { [rid]: { rid, post: 2 } }, applies: [], skills: {}, logs: [] });
    const original = f.repo.allGuilds()[0]; assert.equal(f.call().res, 1); assert.equal(f.repo.getRole(f.players[0].rid)!.guild_id, id + 1);
    assert.deepEqual(f.repo.allGuilds().find(g => g.guild_id === id), original);
  } finally { f.db.close(); }
});

test('committed creation survives a profile notification failure and retains its one-time charge', () => {
  const f = fixture(); try {
    f.world.notifyRoleProfileChanged = () => { throw Error('disconnected observer'); };
    assert.equal(f.call().res, 1); assert.equal(f.repo.allGuilds().length, 1); assert.equal(guilds.size, 1);
    const before = f.saved(); assert.equal(f.call().res, 0); assert.deepEqual(f.saved(), before);
  } finally { f.db.close(); }
});

test('a separate process observes no failed creation, then reloads both successful native modes without duplicate charges', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-create-')), file = join(dir, 'game.db'), f = fixture(file);
  try {
    const save = f.repo.saveGuild.bind(f.repo); f.repo.saveGuild = g => { save(g); throw Error('partial insert before cold'); };
    assert.equal(f.call().res, 0); f.repo.saveGuild = save;
    const probe = (done: boolean) => {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict'; import {Db} from './src/db/db.ts'; import {Repo} from './src/db/repo.ts';
        import {loadGuilds,guilds} from './src/game/services/guildState.ts';
        const db=new Db(process.env.CREATE_DB),repo=new Repo(db);loadGuilds({world:{deps:{repo},log:{info(){},warn(){}}}});
        const done=process.env.CREATE_DONE==='1',rows=repo.allRoles(1);assert.equal(guilds.size,done?2:0);
        for(const row of rows){assert.equal(repo.loadModule(row.rid,'wallet',null).res['-3'],done?2900:3000);
          if(done){const g=guilds.get(row.guild_id);assert.ok(g);assert.equal(g.leaderId,row.rid);assert.equal(g.members[row.rid].post,2);}
          else assert.equal(row.guild_id,0);}
        if(done)assert.deepEqual([...guilds.values()].map(g=>g.joinType).sort(),[0,1]);db.close();
      `], { cwd: process.cwd(), env: { ...process.env, CREATE_DB: file, CREATE_DONE: done ? '1' : '0' }, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stdout + result.stderr);
    };
    probe(false); assert.equal(f.call().res, 1); assert.equal(f.call(18003, { ...f.payload, name: '自由验证', join_type: 1 }, 1).res, 1);
    f.db.close(); probe(true);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});
