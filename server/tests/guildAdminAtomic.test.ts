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
import { getByLabel } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture(file = ':memory:') {
  const db = new Db(file), repo = new Repo(db), world = new World({ ...WORLD_DEPS(data), repo } as any), packets: any[] = [];
  const roles = Array.from({ length: 4 }, (_, i) => {
    const a = repo.findOrCreateAccount({ account: 'guild-admin-' + i, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Admin' + i, lev: 160, career: 1, sex: 1, realm: 0, gold: 0 }));
    p.updateRole({ guild_id: 7101, guild_name: '原军团', guild_job: i === 0 ? 2 : i === 1 ? 1 : 0 });
    p.set('wallet', { res: { '-3': 10000 } }); p.flush(true); return p;
  });
  const sessions = roles.map(p => ({ player: p, world, isClosed: false, send(cmd: number, value: any) { packets.push({ rid: p.rid, cmd, data: structuredClone(value) }); } }));
  world.onlineByRid.set(roles[0].rid, sessions[0] as any); world.onlineByRid.set(roles[1].rid, sessions[1] as any);
  roles[3].set('renamePending', { value: 9 }); world.retainUnsavedPlayer(roles[3]);
  const fresh: any = { id: 7101, name: '原军团', lev: 1, exp: 0, board: '原公告', banner: '', flagId: 1, joinType: 0, joinLev: 0,
    leaderId: roles[0].rid, createTime: 1, members: Object.fromEntries(roles.map((p, i) => [p.rid, { rid: p.rid, post: i === 0 ? 2 : i === 1 ? 1 : 0, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 }])),
    applies: [], skills: {}, logs: [] };
  repo.saveGuild(fresh); const ctx: any = { world, session: sessions[0], data: {} }; loadGuilds(ctx);
  const g: any = findGuild(7101)!; for (const key of Object.keys(g)) delete g[key]; Object.assign(g, fresh);
  const handlers = new Map<number, any>(); new GuildModule().register({ on: (c, h) => handlers.set(c, h) });
  const call = (cmd: number, payload: any, who = 0) => { packets.length = 0; handlers.get(cmd)({ world, session: sessions[who], cmd, data: payload }); return packets.findLast(p => p.rid === roles[who].rid && p.cmd === cmd)?.data; };
  const saved = () => ({ guild: repo.allGuilds()[0], roles: roles.map(p => repo.getRole(p.rid)), wallet: repo.loadModule(roles[0].rid, 'wallet', null) });
  // Preserve pending state without flushing it as part of test cleanup.
  return { db, repo, world, roles, sessions, packets, g, call, saved };
}

test('rename commits displayed fee, guild, log and every online/offline/retained member name before success', () => {
  const f = fixture(); try {
    const send = f.sessions[0].send; f.sessions[0].send = (cmd, value) => {
      if (cmd === 18019 && value.res === 1) {
        const s: any = f.saved(); assert.equal(s.guild.name, '新军团'); assert.equal(s.wallet.res['-3'], 9800);
        assert.ok(s.roles.every((row: any) => row.guild_name === '新军团')); assert.match(JSON.parse(s.guild.logs).at(-1).content, /新军团/);
      } send(cmd, value);
    };
    assert.equal(f.call(18019, { name: '新军团' }).res, 1);
    assert.equal(getByLabel(f.roles[0], 'gold'), 9800); assert.equal(f.roles[1].row.guild_name, '新军团'); assert.equal(f.roles[3].row.guild_name, '新军团');
    assert.deepEqual(f.roles[3].peek('renamePending'), { value: 9 }); assert.equal(f.roles[3].dirtyCount, 1);
    assert.equal(f.repo.listModules(f.roles[3].rid).includes('renamePending'), false);
    const saved = f.saved(); assert.equal(f.call(18019, { name: '新军团' }).res, 0); assert.deepEqual(f.saved(), saved);
  } finally { f.db.close(); }
});

for (const target of ['guild', 'wallet', 'member']) test(`rename partial ${target} SQL failure restores fee, all names, log and caches before retry`, () => {
  const f = fixture(); try {
    const before = f.saved(), guild = structuredClone(f.g), rows = f.roles.map(p => structuredClone(p.row));
    const saveGuild = f.repo.saveGuild.bind(f.repo), saveModule = f.repo.saveModule.bind(f.repo), update = f.repo.updateRoleFields.bind(f.repo);
    if (target === 'guild') f.repo.saveGuild = g => { saveGuild(g); throw Error('partial guild name'); };
    else if (target === 'wallet') f.repo.saveModule = (rid, module, value) => { saveModule(rid, module, value); if (module === 'wallet') throw Error('partial rename wallet'); };
    else f.repo.updateRoleFields = (rid, fields) => { update(rid, fields); if (rid === f.roles[1].rid) throw Error('partial member name'); };
    assert.equal(f.call(18019, { name: '失败更名' }).res, 0); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
    f.roles.forEach((p, i) => assert.deepEqual({ ...p.row }, rows[i])); assert.equal(getByLabel(f.roles[0], 'gold'), 10000);
    assert.equal(f.packets.some(p => [12011, 18000, 18010].includes(p.cmd)), false);
    f.repo.saveGuild = saveGuild; f.repo.saveModule = saveModule; f.repo.updateRoleFields = update;
    assert.equal(f.call(18019, { name: '成功更名' }).res, 1); assert.equal(getByLabel(f.roles[0], 'gold'), 9800);
  } finally { f.db.close(); }
});

test('unauthorized, unchanged, invalid or unaffordable rename never writes the guild or changes any name', () => {
  const f = fixture(); try {
    const before = f.saved(), save = f.repo.saveGuild.bind(f.repo); let writes = 0;
    f.repo.saveGuild = g => { writes++; save(g); };
    assert.equal(f.call(18019, { name: '越权更名' }, 1).res, 0);
    for (const name of ['原军团', '一', '超过八个字的军团名称']) assert.equal(f.call(18019, { name }).res, 0);
    assert.deepEqual(f.saved(), before); assert.equal(writes, 0);
    f.roles[0].set('wallet', { res: { '-3': 199 } }); f.roles[0].flush(true); const poor = f.saved();
    assert.equal(f.call(18019, { name: '不够元宝' }).res, 0); assert.deepEqual(f.saved(), poor); assert.equal(writes, 0);
  } finally { f.db.close(); }
});

test('board and its notice log commit together, partial save rolls back without notifications, and ordinary member has no write access', () => {
  const f = fixture(); try {
    const save = f.repo.saveGuild.bind(f.repo), before = f.saved(), guild = structuredClone(f.g);
    f.repo.saveGuild = g => { save(g); throw Error('partial board'); };
    assert.equal(f.call(18012, { content: '失败公告' }).res, 0); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
    assert.equal(f.packets.some(p => [18000, 18010].includes(p.cmd)), false);
    f.repo.saveGuild = save;
    assert.equal(f.call(18012, { content: '新公告' }, 1).res, 1);
    const stored: any = f.repo.allGuilds()[0]; assert.equal(stored.board, '新公告'); assert.match(JSON.parse(stored.logs).at(-1).content, /公告/);
    const saved = f.saved(); assert.equal(f.call(18012, { content: '越权公告' }, 2).res, 0); assert.deepEqual(f.saved(), saved);
  } finally { f.db.close(); }
});

test('inconsistent member ownership or unsafe configured fee refuses rename before charging or saving', () => {
  for (const kind of ['ownership', 'fraction', 'infinity']) {
    const f = fixture(); try {
      if (kind === 'ownership') f.repo.updateRoleFields(f.roles[2].rid, { guild_id: 9999 });
      else {
        const adapter: any = Object.create(data), records = data.records.bind(data);
        adapter.records = (table: string, sheet: string) => table === 'guild_data' && sheet === 'cfg'
          ? [{ remark: '军团改名需要元宝', val: kind === 'fraction' ? .5 : Infinity }] : records(table, sheet);
        f.world.deps.data = adapter;
      }
      const saved = f.saved(), guild = structuredClone(f.g);
      assert.equal(f.call(18019, { name: '不能更名' }).res, 0); assert.deepEqual(f.saved(), saved); assert.deepEqual(f.g, guild);
    } finally { f.db.close(); }
  }
});

test('postcommit peer notification failure never refunds a completed rename or duplicates its fee and log', () => {
  const f = fixture(); try {
    f.sessions[1].send = () => { throw Error('peer disconnected after commit'); };
    assert.equal(f.call(18019, { name: '已提交名' }).res, 1); assert.equal(getByLabel(f.roles[0], 'gold'), 9800);
    assert.equal(f.roles[1].row.guild_name, '已提交名'); assert.equal(f.roles[3].row.guild_name, '已提交名');
    const saved = f.saved(); assert.equal(JSON.parse(saved.guild.logs).length, 1);
    assert.equal(f.call(18019, { name: '已提交名' }).res, 0); assert.deepEqual(f.saved(), saved);
  } finally { f.db.close(); }
});

test('board truncation and its forty-entry notice limit are durable before acknowledgement with one guild write', () => {
  const f = fixture(); try {
    f.g.logs = Array.from({ length: 40 }, (_, i) => ({ type: 2, time: i, content: 'old-' + i })); f.repo.saveGuild(f.g);
    let writes = 0; const save = f.repo.saveGuild.bind(f.repo); f.repo.saveGuild = g => { writes++; save(g); };
    const send = f.sessions[0].send;
    f.sessions[0].send = (cmd, value) => { if (cmd === 18012 && value.res === 1) {
      const g = f.repo.allGuilds()[0]; assert.equal(g.board.length, 200); const logs = JSON.parse(g.logs);
      assert.equal(logs.length, 40); assert.equal(logs[0].content, 'old-1'); assert.equal(logs.at(-1).content, '军团公告已更新');
    } send(cmd, value); };
    assert.equal(f.call(18012, { content: '公'.repeat(300) }).res, 1); assert.equal(writes, 1);
  } finally { f.db.close(); }
});

test('renamed guild, board, exact charge and offline role columns survive a separate process cold load', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-admin-')), file = join(dir, 'game.db'), f = fixture(file);
  try {
    assert.equal(f.call(18019, { name: '冷存更名' }).res, 1); assert.equal(f.call(18012, { content: '冷存公告' }).res, 1); f.db.close();
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'; import {Db} from './src/db/db.ts'; import {Repo} from './src/db/repo.ts';
      import {loadGuilds,findGuild} from './src/game/modules/guild.ts'; const db=new Db(process.argv[1]),repo=new Repo(db);
      loadGuilds({world:{deps:{repo},log:{info(){},warn(e){throw Error(e)}}}});
      const g=findGuild(7101);assert.equal(g.name,'冷存更名');assert.equal(g.board,'冷存公告');
      assert.ok(repo.allRoles(1).every(r=>r.guild_name==='冷存更名')); assert.equal(repo.loadModule(repo.allRoles(1)[0].rid,'wallet',null).res['-3'],9800);db.close();
    `, file], { encoding: 'utf8' }); assert.equal(child.status, 0, child.stderr);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});
