import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GuildModule, loadGuilds, findGuild } from '../src/game/modules/guild.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({ ...WORLD_DEPS(data), repo } as any), packets: any[] = [];
  const players = Array.from({ length: 4 }, (_, i) => {
    const a = repo.findOrCreateAccount({ account: 'member-protocol-' + i, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Member' + i, lev: 160, career: 1, sex: 1, realm: 0, gold: 0 }));
    p.updateRole({ guild_id: 7301, guild_name: '成员验证', guild_job: i === 0 ? 2 : 0 }); p.set('wallet', { res: { '-3': 1000 } }); p.flush(true); return p;
  });
  const sessions = players.map(p => ({ player: p, world, isClosed: false, send(cmd: number, value: any) { packets.push({ rid: p.rid, cmd, data: structuredClone(value) }); } }));
  world.onlineByRid.set(players[0].rid, sessions[0] as any); world.onlineByRid.set(players[1].rid, sessions[1] as any);
  players[3].set('memberPending', { value: 7 }); world.retainUnsavedPlayer(players[3]);
  const fresh: any = { id: 7301, name: '成员验证', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 0, joinLev: 0, leaderId: players[0].rid,
    createTime: 1, members: Object.fromEntries(players.map((p, i) => [p.rid, { rid: p.rid, post: i === 0 ? 2 : 0, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 }])), applies: [], skills: {}, logs: [] };
  repo.saveGuild(fresh); loadGuilds({ world } as any); const g: any = findGuild(7301)!;
  for (const key of Object.keys(g)) delete g[key]; Object.assign(g, fresh);
  const handlers = new Map<number, any>(); new GuildModule().register({ on: (c, h) => handlers.set(c, h) });
  const call = (cmd: number, value: any, who = 0) => { packets.length = 0; handlers.get(cmd)({ world, session: sessions[who], cmd, data: value }); return packets.findLast(p => p.rid === players[who].rid && p.cmd === cmd)?.data; };
  const saved = () => ({ guild: repo.allGuilds()[0], rows: players.map(p => repo.getRole(p.rid)), modules: players.map(p => repo.listModules(p.rid).map(m => [m, repo.loadModule(p.rid, m, null)])) });
  return { db, repo, world, players, sessions, g, packets, call, saved };
}

test('native post80 promotes and post10 demotes with exact role columns and fresh full member views', () => {
  const f = fixture(); try {
    for (const [wire, internal] of [[80, 1], [10, 0], [60, 1]]) {
      assert.equal(f.call(18008, { role_id: f.players[1].rid, post: wire }).res, 1);
      assert.equal(f.g.members[f.players[1].rid].post, internal); assert.equal(f.repo.getRole(f.players[1].rid)!.guild_job, internal);
      assert.equal(f.players[1].row.guild_job, internal);
      const view = f.packets.findLast(p => p.rid === f.players[1].rid && p.cmd === 18001)?.data;
      assert.ok(view); assert.equal(view.members.find((m: any) => Number(m.role_id) === f.players[1].rid).post, internal === 1 ? 80 : 10);
    }
  } finally { f.db.close(); }
});

test('native post changes cannot alter the leader, assign a leader code, accept internal/invalid codes or run without leader authority', () => {
  const f = fixture(); try {
    const saved = f.saved();
    for (const post of [0, 1, 2, 11, 100, NaN, 10.5]) assert.equal(f.call(18008, { role_id: f.players[1].rid, post }).res, 0);
    assert.equal(f.call(18008, { role_id: f.players[0].rid, post: 10 }).res, 0);
    assert.equal(f.call(18008, { role_id: f.players[2].rid, post: 80 }, 1).res, 0);
    assert.deepEqual(f.saved(), saved);
  } finally { f.db.close(); }
});

for (const cmd of [18008, 18021]) for (const target of ['guild', 'role']) test(`${cmd} partial ${target} save rolls back guild, role and cache then safely retries`, () => {
  const f = fixture(); try {
    const saved = f.saved(), guild = structuredClone(f.g), jobs = f.players.map(p => p.row.guild_job);
    const save = f.repo.saveGuild.bind(f.repo), update = f.repo.updateRoleFields.bind(f.repo);
    if (target === 'guild') f.repo.saveGuild = g => { save(g); throw Error('partial member guild'); };
    else f.repo.updateRoleFields = (rid, fields) => { update(rid, fields); if (rid === f.players[1].rid) throw Error('partial member role'); };
    const request = { role_id: f.players[1].rid, post: 80 };
    assert.equal(f.call(cmd, request).res, 0); assert.deepEqual(f.saved(), saved); assert.deepEqual(f.g, guild);
    assert.deepEqual(f.players.map(p => p.row.guild_job), jobs); assert.equal(f.packets.some(p => [12011, 18000, 18001, 18010].includes(p.cmd)), false);
    f.repo.saveGuild = save; f.repo.updateRoleFields = update; assert.equal(f.call(cmd, request).res, 1);
  } finally { f.db.close(); }
});

test('native 18021 transfers actual authority and both posts before success, old leader cannot transfer again', () => {
  const f = fixture(); try {
    const send = f.sessions[0].send; f.sessions[0].send = (cmd, value) => {
      if (cmd === 18021 && value.res === 1) {
        assert.equal(f.repo.allGuilds()[0].leader_id, f.players[1].rid);
        assert.equal(f.repo.getRole(f.players[0].rid)!.guild_job, 0); assert.equal(f.repo.getRole(f.players[1].rid)!.guild_job, 2);
      } send(cmd, value);
    };
    assert.equal(f.call(18021, { role_id: f.players[1].rid }).res, 1); assert.equal(f.g.leaderId, f.players[1].rid);
    assert.equal(f.players[0].row.guild_job, 0); assert.equal(f.players[1].row.guild_job, 2);
    const saved = f.saved(); assert.equal(f.call(18021, { role_id: f.players[2].rid }).res, 0); assert.deepEqual(f.saved(), saved);
    assert.equal(f.call(18008, { role_id: f.players[2].rid, post: 80 }, 1).res, 1);
  } finally { f.db.close(); }
});

test('transfer to offline or retained player updates durable authority while preserving unrelated pending modules', () => {
  for (const index of [2, 3]) {
    const f = fixture(); try {
      assert.equal(f.call(18021, { role_id: f.players[index].rid }).res, 1);
      assert.equal(f.repo.getRole(f.players[index].rid)!.guild_job, 2); assert.equal(f.repo.allGuilds()[0].leader_id, f.players[index].rid);
      if (index === 3) assert.equal(f.players[index].row.guild_job, 2);
      assert.deepEqual(f.players[3].peek('memberPending'), { value: 7 }); assert.equal(f.players[3].dirtyCount, 1);
      assert.equal(f.repo.listModules(f.players[3].rid).includes('memberPending'), false);
      assert.equal(new Player(f.repo, f.repo.getRole(f.players[index].rid)!).row.guild_job, 2);
    } finally { f.db.close(); }
  }
});

test('18021 rejects self, foreign ownership and malformed/nonmember targets without creating a successful notice', () => {
  const f = fixture(); try {
    for (const role_id of [0, NaN, 1.5, 9999, f.players[0].rid]) { const saved = f.saved(); assert.equal(f.call(18021, { role_id }).res, 0); assert.deepEqual(f.saved(), saved); }
    f.repo.updateRoleFields(f.players[2].rid, { guild_id: 9999 }); const saved = f.saved();
    assert.equal(f.call(18021, { role_id: f.players[2].rid }).res, 0); assert.deepEqual(f.saved(), saved);
  } finally { f.db.close(); }
});
