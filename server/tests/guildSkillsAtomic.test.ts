import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GuildModule, loadGuilds, findGuild } from '../src/game/modules/guild.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture(file = ':memory:') {
  const db = new Db(file), repo = new Repo(db), a = repo.findOrCreateAccount({ account: 'guild-skill-proof', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'SkillProof', lev: 160, career: 1, sex: 1, realm: 0, gold: 0 }));
  player.updateRole({ guild_id: 6301 }); player.set('wallet', { res: { '-2': 100000000, '-49': 1000000 } }); player.flush(true);
  const fresh: any = { id: 6301, name: 'SkillProof', lev: 1, exp: 0, board: '', banner: '', flagId: 0, joinType: 0, joinLev: 0,
    leaderId: player.rid, createTime: 1, members: { [player.rid]: { rid: player.rid, post: 2, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 } }, applies: [], skills: {}, logs: [] };
  repo.saveGuild(fresh);
  const packets: any[] = [], world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Math.floor(Date.now() / 1000), log: { info() {}, warn() {}, error() {} } };
  world.getOnline = () => undefined;
  const session: any = { world, player, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const ctx: any = { world, session, data: {} }; loadGuilds(ctx);
  const g: any = findGuild(6301)!; for (const k of Object.keys(g)) delete g[k]; Object.assign(g, fresh);
  const handlers = new Map<number, any>(); new GuildModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) });
  const call = (cmd: number, payload: any = {}) => { packets.length = 0; handlers.get(cmd)({ ...ctx, cmd, data: payload }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const saved = () => ({ guild: repo.allGuilds()[0], wallet: repo.loadModule(player.rid, 'wallet', {}), row: repo.getRole(player.rid) });
  const wallet = (coin: number, contribution: number) => { player.set('wallet', { res: { '-2': coin, '-49': contribution } }); player.flush(true); };
  return { db, repo, player, ctx, g, call, packets, saved, wallet };
}
const costs = (pos: number, lev: number) => Object.fromEntries(Object.values(data.records<any>('guild_skill_data', '2').find(r => r.pos === pos && r.lev === lev).loss).map((d: any) => [d.label, d.num]));

test('native guild skill upgrade cannot partially deduct the other resource when one is insufficient', () => {
  for (const cmd of [18031]) for (const resource of ['coin', 'contribution']) {
    const f = fixture(); try {
      f.wallet(resource === 'coin' ? 0 : 100000000, resource === 'contribution' ? 0 : 1000000);
      const before = f.saved(), guild = structuredClone(f.g);
      const balances = [getByLabel(f.player, 'coin'), getByLabel(f.player, 'contribution')];
      assert.equal(f.call(cmd, { career: 1, type: 1, lev: 1 }).res, 0);
      assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
      assert.deepEqual([getByLabel(f.player, 'coin'), getByLabel(f.player, 'contribution')], balances);
      assert.equal(f.packets.some(p => [18024, 18030, 17021].includes(p.cmd)), false);
    } finally { f.db.close(); }
  }
});

test('native skill upgrade chooses the next slot and single level even when the caller supplies unrelated type and lev fields', () => {
  const f = fixture(); try {
    assert.equal(f.call(18031, { career: 1, type: 6, lev: 40 }).res, 1);
    assert.deepEqual(f.g.skills, { '1:1': 1 });
    assert.equal(f.call(18031, { career: 1, type: 1, lev: 40 }).res, 1);
    assert.deepEqual(f.g.skills, { '1:1': 1, '1:2': 1 });
    assert.equal(getByLabel(f.player, 'coin'), 100000000 - costs(1, 1).coin - costs(2, 1).coin);
    assert.equal(getByLabel(f.player, 'contribution'), 1000000 - costs(1, 1).contribution - costs(2, 1).contribution);
  } finally { f.db.close(); }
});

test('native skill upgrade and reset restore guild, wallet, role and notifications after partial SQL writes, then retry once', () => {
  for (const cmd of [18031, 18032]) for (const target of ['guild', 'wallet']) {
    const f = fixture(); try {
      if (cmd === 18032) { f.g.skills['1:1'] = 1; f.repo.saveGuild(f.g); }
      const before = f.saved(), guild = structuredClone(f.g);
      const saveGuild = f.repo.saveGuild.bind(f.repo), saveModule = f.repo.saveModule.bind(f.repo);
      if (target === 'guild') f.repo.saveGuild = g => { saveGuild(g); throw Error('injected partial guild SQL'); };
      else f.repo.saveModule = (rid, name, value) => { saveModule(rid, name, value); if (name === 'wallet') throw Error('injected partial wallet SQL'); };
      assert.equal(f.call(cmd, { career: 1, type: 1, lev: 1 }).res, 0);
      assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
      assert.equal(f.packets.some(p => [18024, 18030, 17021, 12011].includes(p.cmd)), false);
      f.repo.saveGuild = saveGuild; f.repo.saveModule = saveModule;
      assert.equal(f.call(cmd, { career: 1, type: 1, lev: 1 }).res, 1);
      const cost = costs(1, 1), sign = cmd === 18032 ? 1 : -1;
      assert.equal(getByLabel(f.player, 'coin'), 100000000 + sign * cost.coin);
      assert.equal(getByLabel(f.player, 'contribution'), 1000000 + sign * cost.contribution);
    } finally { f.db.close(); }
  }
});

test('skill upgrades retain six-slot order and independent pages; reset refunds exact cumulative costs and persists the cap through cold startup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-skill-cold-')), file = join(dir, 'game.db'), f = fixture(file);
  try {
    for (let i = 0; i < 7; i++) assert.equal(f.call(18031, { career: 1 }).res, 1);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(pos => f.g.skills['1:' + pos]), [2, 1, 1, 1, 1, 1]);
    assert.equal(f.call(18031, { career: 2 }).res, 1); assert.equal(f.g.skills['2:1'], 1);
    f.g.skillReset = 2; f.repo.saveGuild(f.g);
    assert.equal(f.call(18032, { career: 1 }).res, 1);
    const other = costs(1, 1);
    assert.equal(getByLabel(f.player, 'coin'), 100000000 - other.coin);
    assert.equal(getByLabel(f.player, 'contribution'), 1000000 - other.contribution);
    assert.equal(f.g.skills['2:1'], 1); assert.equal(f.call(18030).reset_count, 0);
    assert.equal((f.repo.allGuilds()[0] as any).skill_reset, 3); f.db.close();
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'; import {Db} from './src/db/db.ts'; import {Repo} from './src/db/repo.ts';
      import {Player} from './src/game/player.ts'; import {GameData} from './src/data/configLoader.ts';
      import {GuildModule,loadGuilds,findGuild} from './src/game/modules/guild.ts';
      const db=new Db(process.argv[1]),repo=new Repo(db),player=new Player(repo,repo.getRole(Number(process.argv[2]))), packets=[];
      const ctx={world:{deps:{repo,data:new GameData('data/config')},log:{info(){},warn(){},error(){}}},session:{player,send(cmd,data){packets.push({cmd,data})}},data:{career:2}};
      loadGuilds(ctx); assert.equal(findGuild(6301).skillReset,3); const before=repo.loadModule(player.rid,'wallet',{});
      const handlers=new Map();new GuildModule().register({on:(cmd,h)=>handlers.set(cmd,h)});handlers.get(18032)(ctx);
      assert.equal(packets.find(p=>p.cmd===18032).data.res,0);assert.deepEqual(repo.loadModule(player.rid,'wallet',{}),before);db.close();
    `, file, String(f.player.rid)], { encoding: 'utf8' });
    assert.equal(probe.status, 0, probe.stderr);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('missing or malformed skill costs cannot grant free upgrades or destroy skills during refund', () => {
  for (const cmd of [18031, 18032]) for (const kind of ['missing', 'invalid']) {
    const f = fixture(); try {
      if (cmd === 18032) { f.g.skills['1:1'] = 1; f.repo.saveGuild(f.g); }
      const records = data.records.bind(data);
      f.ctx.world.deps.data = { records: (name: string, sheet: string) => name === 'guild_skill_data' && sheet === '2'
        ? kind === 'missing' ? [] : [{ pos: 1, lev: 1, loss: { '0': { type: 'loss', label: 'coin', num: -1 } } }] : records(name, sheet) };
      const before = f.saved(), guild = structuredClone(f.g);
      assert.equal(f.call(cmd, { career: 1, type: 1, lev: 1 }).res, 0); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
    } finally { f.db.close(); }
  }
});

test('malformed skill ids, levels and reset counters are rejected without charging or repairing state', () => {
  for (const cmd of [18031, 18032]) for (const career of [NaN, 1.5, Infinity, 0, 5]) {
    const f = fixture(); try {
      const before = f.saved(); assert.equal(f.call(cmd, { career }).res, 0); assert.deepEqual(f.saved(), before);
    } finally { f.db.close(); }
  }
  for (const used of [-1, null, NaN, 0.5, '0']) {
    const f = fixture(); try {
      f.g.skills['1:1'] = 1; f.g.skillReset = used;
      const before = f.saved(), guild = structuredClone(f.g);
      assert.equal(f.call(18032, { career: 1 }).res, 0); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
    } finally { f.db.close(); }
  }
});

test('unsafe refund balances cannot consume reset quota or delete skills', () => {
  const f = fixture(); try {
    f.g.skills['1:1'] = 1; f.repo.saveGuild(f.g); f.wallet(Number.MAX_SAFE_INTEGER, 0);
    const before = f.saved(), guild = structuredClone(f.g);
    assert.equal(f.call(18032, { career: 1 }).res, 0); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
  } finally { f.db.close(); }
});

test('unsafe saved skill levels cannot be upgraded, refunded or silently repaired', () => {
  for (const value of [-1, 0.5, NaN, 41, '1', null]) for (const cmd of [18031, 18032]) {
    const f = fixture(); try {
      f.g.skills['1:1'] = value;
      const before = f.saved(), guild = structuredClone(f.g);
      assert.equal(f.call(cmd, { career: 1, type: 1, lev: 1 }).res, 0);
      assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
    } finally { f.db.close(); }
  }
});

test('legacy guild schema adds a zero reset count without changing skills or active claim history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-skill-migrate-')), file = join(dir, 'game.db'), f = fixture(file);
  let reopened: Db | undefined;
  try {
    f.g.skills['1:1'] = 3; f.g.activeClaimed = { [f.player.rid]: 2 }; f.repo.saveGuild(f.g);
    const before: any = f.repo.allGuilds()[0]; f.db.close();
    const raw = new DatabaseSync(file); raw.exec('ALTER TABLE guild DROP COLUMN skill_reset'); raw.close();
    reopened = new Db(file); const after: any = new Repo(reopened).allGuilds()[0];
    assert.equal(after.skill_reset, 0); delete before.skill_reset; delete after.skill_reset; assert.deepEqual(after, before);
  } finally { f.db.close(); reopened?.close(); rmSync(dir, { recursive: true, force: true }); }
});
