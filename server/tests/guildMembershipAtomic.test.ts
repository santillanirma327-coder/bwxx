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
import { GuildModule, loadGuilds, findGuild } from '../src/game/modules/guild.ts';
import { guilds } from '../src/game/services/guildState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture(file = ':memory:') {
  const db = new Db(file), repo = new Repo(db), world = new World({ ...WORLD_DEPS(data), repo } as any), packets: any[] = [];
  const players = Array.from({ length: 6 }, (_, i) => {
    const a = repo.findOrCreateAccount({ account: 'membership-' + i, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Member' + i, lev: 160, career: 1, sex: 1, realm: 0, gold: 0 }));
    if ([0, 1, 2, 5].includes(i)) p.updateRole({ guild_id: 7501, guild_name: '进退验证', guild_job: i === 0 ? 2 : i === 2 ? 1 : 0 });
    p.set('wallet', { res: { '-3': 5000 } }); p.flush(true); return p;
  });
  const sessions = players.map(p => ({ player: p, world, isClosed: false, send(cmd: number, value: any) { packets.push({ rid: p.rid, cmd, data: structuredClone(value) }); } }));
  for (const i of [0, 1, 2, 3]) world.onlineByRid.set(players[i].rid, sessions[i] as any);
  players[5].set('membershipPending', { value: 11 }); world.retainUnsavedPlayer(players[5]);
  const g: any = { id: 7501, name: '进退验证', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 1, joinLev: 0,
    leaderId: players[0].rid, createTime: 1, members: Object.fromEntries([0, 1, 2, 5].map(i => [players[i].rid, { rid: players[i].rid, post: i === 0 ? 2 : i === 2 ? 1 : 0, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 }])),
    applies: [3, 4].map(i => ({ rid: players[i].rid, name: players[i].name, lev: 160, fc: 0, time: 1 })), skills: {}, logs: [] };
  repo.saveGuild(g); loadGuilds({ world } as any); guilds.set(g.id, g);
  const handlers = new Map<number, any>(); new GuildModule().register({ on: (c, h) => handlers.set(c, h) });
  const call = (cmd: number, payload: any = {}, who = 0) => { packets.length = 0; handlers.get(cmd)({ world, session: sessions[who], cmd, data: payload }); return packets.findLast(p => p.rid === players[who].rid && p.cmd === cmd)?.data; };
  const saved = () => JSON.stringify({ guild: repo.allGuilds(), rows: players.map(p => repo.getRole(p.rid)), wallets: players.map(p => repo.loadModule(p.rid, 'wallet', null)) });
  return { db, repo, world, players, sessions, g, packets, call, saved };
}

test('18015 approves the selected offline applicant, preserves other requests and actual leader, and publishes durable membership before success', () => {
  const f = fixture(); try {
    const rid = f.players[4].rid, send = f.sessions[0].send;
    f.sessions[0].send = (cmd, value) => { if (cmd === 18015 && value.res === 1) {
      assert.equal(f.repo.getRole(rid)!.guild_id, 7501); assert.ok(JSON.parse(f.repo.allGuilds()[0].members)[rid]);
      assert.deepEqual(JSON.parse(f.repo.allGuilds()[0].applies).map((a: any) => a.rid), [f.players[3].rid]);
    } send(cmd, value); };
    assert.equal(f.call(18015, { role_id: rid, type: 1 }).res, 1);
    assert.equal(f.g.leaderId, f.players[0].rid); assert.equal(f.repo.getRole(rid)!.guild_job, 0);
    const saved = f.saved(); assert.equal(f.call(18015, { role_id: rid, type: 1 }).res, 0); assert.equal(f.saved(), saved);
    assert.equal(f.call(18015, { role_id: f.players[3].rid, type: 1 }, 2).res, 1); assert.equal(f.players[3].row.guild_id, 7501);
  } finally { f.db.close(); }
});

test('18015 rejects only the selected application and refuses ordinary members, malformed actions or nonexistent requests', () => {
  const f = fixture(); try {
    const saved = f.saved();
    for (const type of [0, 1]) assert.equal(f.call(18015, { role_id: f.players[4].rid, type }, 1).res, 0);
    for (const type of [-1, 2, NaN, .5]) assert.equal(f.call(18015, { role_id: f.players[4].rid, type }).res, 0);
    assert.equal(f.saved(), saved); assert.equal(f.call(18015, { role_id: f.players[4].rid, type: 0 }).res, 1);
    assert.deepEqual(f.g.applies.map((a: any) => a.rid), [f.players[3].rid]); assert.equal(f.repo.getRole(f.players[4].rid)!.guild_id, 0);
    assert.equal(f.call(18015, { role_id: 9999, type: 1 }).res, 0);
  } finally { f.db.close(); }
});

test('native 18005 member exit removes only self and never approves a waiting applicant', () => {
  for (const who of [1, 2]) {
    const f = fixture(); try {
      const pending = structuredClone(f.g.applies); assert.equal(f.call(18005, {}, who).res, 1);
      assert.equal(f.players[who].row.guild_id, 0); assert.equal(f.repo.getRole(f.players[who].rid)!.guild_id, 0);
      assert.equal(f.g.members[f.players[who].rid], undefined); assert.deepEqual(f.g.applies, pending);
      assert.equal(f.players[3].row.guild_id, 0); assert.equal(f.g.leaderId, f.players[0].rid);
      const saved = f.saved(); assert.equal(f.call(18005, {}, who).res, 0); assert.equal(f.saved(), saved);
    } finally { f.db.close(); }
  }
});

test('native leader 18005 disbands once, clears online/offline/retained role identities and never consumes an application', () => {
  const f = fixture(); try {
    assert.equal(f.call(18005).res, 1); assert.equal(findGuild(7501), undefined); assert.equal(f.repo.allGuilds().length, 0);
    for (const i of [0, 1, 2, 5]) {
      const row = f.repo.getRole(f.players[i].rid)!; assert.equal(row.guild_id, 0); assert.equal(row.guild_name, ''); assert.equal(row.guild_job, 0);
      assert.equal(f.players[i].row.guild_id, 0);
    }
    assert.equal(f.players[3].row.guild_id, 0); assert.equal(f.repo.getRole(f.players[4].rid)!.guild_id, 0);
    assert.deepEqual(f.players[5].peek('membershipPending'), { value: 11 }); assert.equal(f.players[5].dirtyCount, 1);
    const saved = f.saved(); assert.equal(f.call(18005).res, 0); assert.equal(f.saved(), saved);
  } finally { f.db.close(); }
});

test('offline retained kick clears durable identity and cached identity, while vice cannot kick a peer or self', () => {
  const f = fixture(); try {
    assert.equal(f.call(18009, { role_id: f.players[5].rid }).res, 1);
    assert.equal(f.repo.getRole(f.players[5].rid)!.guild_id, 0); assert.equal(f.players[5].row.guild_id, 0);
    assert.equal(f.g.members[f.players[5].rid], undefined); assert.deepEqual(f.players[5].peek('membershipPending'), { value: 11 });
    const saved = f.saved(); assert.equal(f.call(18009, { role_id: f.players[2].rid }, 2).res, 0); assert.equal(f.saved(), saved);
    f.g.members[f.players[1].rid].post = 1; f.players[1].updateRole({ guild_job: 1 }); f.repo.saveGuild(f.g);
    const sameRank = f.saved(); assert.equal(f.call(18009, { role_id: f.players[1].rid }, 2).res, 0); assert.equal(f.saved(), sameRank);
  } finally { f.db.close(); }
});

test('direct join and approval request are durable before success, and duplicate requests do not write extra notices', () => {
  for (const mode of [0, 1]) {
    const f = fixture(); try {
      f.g.joinType = mode; f.g.applies = []; f.repo.saveGuild(f.g);
      const send = f.sessions[3].send;
      f.sessions[3].send = (cmd, value) => { if (cmd === 18004 && value.res === 1) {
        const row = f.repo.allGuilds()[0];
        if (mode === 0) { assert.equal(f.repo.getRole(f.players[3].rid)!.guild_id, 7501); assert.ok(JSON.parse(row.members)[f.players[3].rid]); }
        else assert.deepEqual(JSON.parse(row.applies).map((a: any) => a.rid), [f.players[3].rid]);
      } send(cmd, value); };
      assert.equal(f.call(18004, { id: 7501 }, 3).res, 1);
      if (mode === 1) { const saved = f.saved(); assert.equal(f.call(18004, { id: 7501 }, 3).res, 1); assert.equal(f.saved(), saved); }
    } finally { f.db.close(); }
  }
});

function operation(f: ReturnType<typeof fixture>, kind: string) {
  if (kind === 'request' || kind === 'free') { f.g.joinType = kind === 'free' ? 0 : 1; f.g.applies = []; f.repo.saveGuild(f.g); }
  const who = kind === 'request' || kind === 'free' ? 3 : kind === 'quit' ? 1 : 0;
  const cmd = kind === 'approve' ? 18015 : kind === 'request' || kind === 'free' ? 18004 : kind === 'kick' ? 18009 : 18005;
  const payload = kind === 'approve' ? { role_id: f.players[4].rid, type: 1 } : kind === 'kick' ? { role_id: f.players[5].rid } : { id: 7501 };
  return { who, cmd, payload };
}

for (const kind of ['approve', 'request', 'free', 'quit', 'kick', 'disband']) for (const failure of ['guild', 'module'])
test(`${kind} partial ${failure} SQL failure restores all identities, requests, guild map and actor pending state before retry`, () => {
  const f = fixture(); try {
    const op = operation(f, kind), actor = f.players[op.who]; actor.set('membershipSentinel', { value: 5 });
    const before = f.saved(), guild = structuredClone(f.g), rows = f.players.map(p => ({ ...p.row })), dirty = actor.dirtyCount;
    const save = f.repo.saveGuild.bind(f.repo), drop = f.repo.deleteGuild.bind(f.repo), module = f.repo.saveModule.bind(f.repo); let injected = false;
    if (failure === 'module') f.repo.saveModule = (rid, name, value) => { module(rid, name, value); if (name === 'membershipSentinel') { injected = true; throw Error('partial actor module'); } };
    else if (kind === 'disband') f.repo.deleteGuild = id => { drop(id); injected = true; throw Error('partial delete guild'); };
    else f.repo.saveGuild = g => { save(g); injected = true; throw Error('partial guild'); };
    assert.equal(f.call(op.cmd, op.payload, op.who).res, 0); assert.equal(injected, true);
    assert.equal(f.saved(), before); assert.deepEqual(f.g, guild); assert.equal(findGuild(7501), f.g);
    f.players.forEach((p, i) => assert.deepEqual({ ...p.row }, rows[i])); assert.equal(actor.dirtyCount, dirty);
    assert.deepEqual(actor.peek('membershipSentinel'), { value: 5 }); assert.equal(f.repo.listModules(actor.rid).includes('membershipSentinel'), false);
    assert.equal(f.packets.some(p => [12011, 18000, 18001, 18010, 18014].includes(p.cmd)), false);
    f.repo.saveGuild = save; f.repo.deleteGuild = drop; f.repo.saveModule = module;
    assert.equal(f.call(op.cmd, op.payload, op.who).res, 1);
    if (kind === 'disband') assert.equal(findGuild(7501), undefined);
  } finally { f.db.close(); }
});

for (const kind of ['approve', 'free', 'quit', 'kick', 'disband'])
test(`${kind} partial member column write cannot publish or retain half a membership`, () => {
  const f = fixture(); try {
    const op = operation(f, kind), before = f.saved(), guild = structuredClone(f.g), rows = f.players.map(p => ({ ...p.row }));
    const target = kind === 'approve' ? 4 : kind === 'free' ? 3 : kind === 'quit' ? 1 : kind === 'kick' ? 5 : 2;
    const update = f.repo.updateRoleFields.bind(f.repo); let injected = false;
    f.repo.updateRoleFields = (rid, fields) => { update(rid, fields); if (rid === f.players[target].rid) { injected = true; throw Error('partial member identity'); } };
    assert.equal(f.call(op.cmd, op.payload, op.who).res, 0); assert.equal(injected, true);
    assert.equal(f.saved(), before); assert.deepEqual(f.g, guild); assert.equal(findGuild(7501), f.g);
    f.players.forEach((p, i) => assert.deepEqual({ ...p.row }, rows[i]));
    assert.equal(f.packets.some(p => [12011, 18000, 18001, 18010].includes(p.cmd)), false);
    f.repo.updateRoleFields = update; assert.equal(f.call(op.cmd, op.payload, op.who).res, 1);
  } finally { f.db.close(); }
});

test('stale ownership, full capacity, insufficient real level and malformed state cannot approve or join', () => {
  for (const kind of ['alreadyMember', 'foreign', 'foreignGuild', 'full', 'level', 'requests', 'member', 'leader', 'mode']) {
    const f = fixture(); try {
      let rid = f.players[4].rid;
      if (kind === 'alreadyMember') { rid = f.players[1].rid; f.g.applies.push({ rid, name: 'stale', lev: 160, fc: 0, time: 1 }); }
      else if (kind === 'foreign') f.repo.updateRoleFields(rid, { guild_id: 9999 });
      else if (kind === 'foreignGuild') f.db.run('UPDATE role SET zone_id=2 WHERE rid=?', f.players[0].rid);
      else if (kind === 'full') {
        const original = data.records.bind(data), adapter: any = Object.create(data);
        adapter.records = (table: string, sheet: string) => table === 'guild_data' && sheet === '4' ? [{ exp: 2000, member_num: 4 }] : original(table, sheet);
        f.world.deps.data = adapter;
      } else if (kind === 'level') { f.g.joinLev = 100; f.repo.updateRoleFields(rid, { lev: 1 }); }
      else if (kind === 'requests') f.g.applies = null;
      else if (kind === 'member') f.g.members[f.players[1].rid].post = null;
      else if (kind === 'leader') f.g.members[f.players[1].rid].post = 2;
      else f.g.joinType = 99;
      f.repo.saveGuild(f.g); const saved = f.saved(), guild = structuredClone(f.g); let writes = 0;
      const save = f.repo.saveGuild.bind(f.repo); f.repo.saveGuild = g => { writes++; save(g); };
      assert.equal(f.call(18015, { role_id: rid, type: 1 }).res, 0, kind);
      assert.equal(f.saved(), saved); assert.deepEqual(f.g, guild); assert.equal(writes, 0);
      if (['foreignGuild', 'full', 'requests', 'member', 'leader', 'mode'].includes(kind)) assert.equal(f.call(18004, { id: 7501 }, 3).res, 0, kind);
      assert.equal(f.saved(), saved); assert.equal(writes, 0);
    } finally { f.db.close(); }
  }
});

test('ordinary members cannot read applications, and the old 18017 exit remains a compatible atomic path', () => {
  const f = fixture(); try {
    assert.deepEqual(f.call(18014, {}, 1).list, []); assert.equal(f.call(18014, {}, 0).list.length, 2);
    assert.equal(f.call(18017, {}, 1).res, 1); assert.equal(f.players[1].row.guild_id, 0);
    assert.equal(f.repo.getRole(f.players[1].rid)!.guild_id, 0); assert.equal(f.g.applies.length, 2);
  } finally { f.db.close(); }
});

test('a peer disconnect after committed disband cannot restore the deleted guild or leave any durable membership', () => {
  const f = fixture(); try {
    f.sessions[1].send = () => { throw Error('peer disconnected'); };
    assert.equal(f.call(18005).res, 1); assert.equal(findGuild(7501), undefined); assert.equal(f.repo.allGuilds().length, 0);
    for (const i of [0, 1, 2, 5]) { assert.equal(f.players[i].row.guild_id, 0); assert.equal(f.repo.getRole(f.players[i].rid)!.guild_id, 0); }
    const saved = f.saved(); assert.equal(f.call(18005).res, 0); assert.equal(f.saved(), saved);
  } finally { f.db.close(); }
});

test('approval, exit, removal and final disband survive separate-process SQLite loads without reviving membership', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-membership-')), file = join(dir, 'game.db'), f = fixture(file);
  const probe = (removed: boolean) => {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';
      import {loadGuilds,findGuild} from './src/game/modules/guild.ts';const db=new Db(process.argv[1]),repo=new Repo(db);
      loadGuilds({world:{deps:{repo},log:{info(){},warn(e){throw Error(e)}}}});const rows=repo.allRoles(1),gone=process.argv[2]==='true';
      if(gone){assert.equal(findGuild(7501),undefined);assert.ok(rows.every(r=>r.guild_id===0));}
      else{const g=findGuild(7501);assert.deepEqual(Object.keys(g.members).map(Number).sort(),[rows[0].rid,rows[2].rid,rows[4].rid]);
       assert.deepEqual(g.applies.map(a=>a.rid),[rows[3].rid]);assert.equal(g.logs.length,3);assert.deepEqual(rows.map(r=>r.guild_id),[7501,0,7501,0,7501,0]);}
      assert.ok(rows.every(r=>repo.loadModule(r.rid,'wallet',null).res['-3']===5000));db.close();
    `, file, String(removed)], { encoding: 'utf8' }); assert.equal(child.status, 0, child.stderr);
  };
  try {
    assert.equal(f.call(18015, { role_id: f.players[4].rid, type: 1 }).res, 1);
    assert.equal(f.call(18005, {}, 1).res, 1); assert.equal(f.call(18009, { role_id: f.players[5].rid }).res, 1); probe(false);
    assert.equal(f.call(18005).res, 1); f.db.close(); probe(true);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('explicit exit repairs an old deleted-guild reference atomically, preserves live guilds and retries after partial role SQL', () => {
  const f = fixture(); try {
    delete f.g.members[f.players[1].rid]; f.repo.saveGuild(f.g); f.players[1].updateRole({ guild_id: 7999, guild_name: '旧已解散', guild_job: 0 });
    const before = f.saved(), row = { ...f.players[1].row }, guild = structuredClone(f.g), update = f.repo.updateRoleFields.bind(f.repo);
    f.repo.updateRoleFields = (rid, fields) => { update(rid, fields); if (rid === f.players[1].rid) throw Error('partial orphan repair'); };
    assert.equal(f.call(18005, {}, 1).res, 0); assert.equal(f.saved(), before); assert.deepEqual({ ...f.players[1].row }, row);
    assert.equal(f.packets.some(p => p.cmd === 12011), false); f.repo.updateRoleFields = update;
    assert.equal(f.call(18005, {}, 1).res, 1); assert.equal(f.players[1].row.guild_id, 0); assert.equal(f.repo.getRole(f.players[1].rid)!.guild_id, 0);
    assert.deepEqual(f.g, guild); assert.equal(f.repo.loadModule<any>(f.players[1].rid, 'wallet', null).res['-3'], 5000);
    assert.equal(f.call(18005, {}, 1).res, 0);
  } finally { f.db.close(); }
});

test('missing only a live guild cache or a conflicting member record never authorizes orphan cleanup', () => {
  for (const kind of ['cache', 'membership']) {
    const f = fixture(); try {
      if (kind === 'cache') guilds.delete(7501);
      else f.players[1].updateRole({ guild_id: 7999, guild_name: '悬空冲突', guild_job: 0 });
      const before = f.saved(); assert.equal(f.call(18005, {}, 1).res, 0); assert.equal(f.saved(), before);
    } finally { guilds.set(7501, f.g); f.db.close(); }
  }
});

test('orphan repair survives a separate process without deleting an unrelated valid guild', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-orphan-')), file = join(dir, 'game.db'), f = fixture(file);
  try {
    delete f.g.members[f.players[1].rid]; f.repo.saveGuild(f.g); f.players[1].updateRole({ guild_id: 7999, guild_name: '旧已解散', guild_job: 0 });
    assert.equal(f.call(18005, {}, 1).res, 1); f.db.close();
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';
      const db=new Db(process.argv[1]),repo=new Repo(db),row=repo.allRoles(1)[1];
      assert.equal(row.guild_id,0);assert.equal(row.guild_name,'');assert.equal(repo.allGuilds().length,1);assert.equal(repo.allGuilds()[0].guild_id,7501);db.close();
    `, file], { encoding: 'utf8' }); assert.equal(child.status, 0, child.stderr);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});
