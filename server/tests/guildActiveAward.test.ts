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
  const db = new Db(file), repo = new Repo(db);
  const a = repo.findOrCreateAccount({ account: 'guild-active-proof', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'ActiveProof', lev: 160, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.updateRole({ guild_id: 6101 }); player.set('wallet', { res: {} }); player.flush(true);
  const d = new Date(), monday = new Date(d); monday.setDate(d.getDate() - (d.getDay() + 6) % 7);
  const day = (t: Date) => t.getFullYear() * 10000 + (t.getMonth() + 1) * 100 + t.getDate();
  const first = data.records<any>('guild_active_data', '2').sort((a, b) => a.exp - b.exp)[1];
  const fresh: any = { id: 6101, name: 'ActiveProof', lev: 1, exp: 0, board: '', banner: '', flagId: 0, joinType: 0, joinLev: 0,
    leaderId: player.rid, createTime: 1, members: { [player.rid]: { rid: player.rid, post: 2, value: 0, dailyValue: 0, enterTime: 1, lastLogin: 1 } },
    applies: [], skills: {}, logs: [], active: { day: day(d), today: first.exp, week: first.exp, weekDay: day(monday), tasks: { '3': 1 } } };
  repo.saveGuild(fresh);
  const packets: any[] = [], deps: any = { ...WORLD_DEPS(data), repo };
  const world: any = { deps, now: () => Math.floor(Date.now() / 1000), log: { info() {}, warn() {}, error() {} } };
  const session: any = { player, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const ctx: any = { world, session, data: {} }; loadGuilds(ctx);
  const g: any = findGuild(6101)!; for (const k of Object.keys(g)) delete g[k]; Object.assign(g, fresh);
  const handlers = new Map<number, any>(); new GuildModule().register({ on: (cmd: number, h: any) => handlers.set(cmd, h) });
  const call = (cmd = 18026) => { packets.length = 0; handlers.get(cmd)({ ...ctx, cmd }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const saved = () => ({ guild: repo.allGuilds()[0], wallet: repo.loadModule(player.rid, 'wallet', {}) });
  return { db, repo, player, g, ctx, packets, call, saved, first };
}

test('guild active reward commits member marker and exact wallet before success, rejects duplicate and survives real database reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-guild-active-')), file = join(dir, 'game.db');
  const f = fixture(file);
  try {
    const send = f.ctx.session.send;
    f.ctx.session.send = (cmd: number, value: any) => {
      if (cmd === 18026 && value.res === 1) {
        const row: any = f.repo.allGuilds()[0];
        assert.equal(JSON.parse(row.active_claimed).roles[f.player.rid], 2);
        const p = new Player(f.repo, f.repo.getRole(f.player.rid)!);
        assert.equal(getByLabel(p, 'coin'), 10000); assert.equal(getByLabel(p, 'contribution'), 100);
      }
      send(cmd, value);
    };
    assert.equal(f.call().res, 1);
    assert.equal(getByLabel(f.player, 'coin'), 10000); assert.equal(getByLabel(f.player, 'contribution'), 100);
    const saved = f.saved(); assert.equal(f.call().res, 0); assert.deepEqual(f.saved(), saved);
    f.db.close();
    // A new process exercises loadGuilds' actual startup path, with no shared singleton/cache.
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { Db } from './src/db/db.ts'; import { Repo } from './src/db/repo.ts';
      import { loadGuilds, findGuild } from './src/game/modules/guild.ts';
      const db = new Db(process.argv[1]), repo = new Repo(db);
      loadGuilds({world:{deps:{repo},log:{info(){},warn(message){throw Error(message)}}}});
      const g = findGuild(6101);
      assert.deepEqual(g.active, JSON.parse(process.argv[2]));
      assert.equal(g.activeClaimed.roles[process.argv[3]], 2); db.close();
    `, file, JSON.stringify(f.g.active), String(f.player.rid)], { encoding: 'utf8' });
    assert.equal(probe.status, 0, probe.stderr);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('guild active reward rolls back SQL, memory and notifications after either partial guild or wallet write, then retries once', () => {
  for (const target of ['guild', 'wallet']) {
    const f = fixture();
    try {
      const before = f.saved(), guild = structuredClone(f.g);
      const saveGuild = f.repo.saveGuild.bind(f.repo), saveModule = f.repo.saveModule.bind(f.repo);
      if (target === 'guild') f.repo.saveGuild = g => { saveGuild(g); throw Error('injected after guild SQL write'); };
      else f.repo.saveModule = (rid, name, value) => { saveModule(rid, name, value); if (name === 'wallet') throw Error('injected after wallet SQL write'); };
      assert.equal(f.call().res, 0);
      assert.deepEqual(f.g, guild); assert.deepEqual(f.saved(), before);
      assert.equal(getByLabel(f.player, 'coin'), 0); assert.equal(getByLabel(f.player, 'contribution'), 0);
      assert.equal(f.packets.some(p => [17021, 12011, 18025].includes(p.cmd)), false);
      f.repo.saveGuild = saveGuild; f.repo.saveModule = saveModule;
      assert.equal(f.call().res, 1); assert.equal(f.call().res, 0);
      assert.equal(getByLabel(f.player, 'coin'), 10000); assert.equal(getByLabel(f.player, 'contribution'), 100);
    } finally { f.db.close(); }
  }
});

test('guild active reward refuses malformed member markers, invalid progress and incomplete awards without consuming eligibility', () => {
  for (const kind of ['null', 'array', 'negative', 'nan', 'null-entry', 'fraction', 'string', 'progress', 'missing', 'partial']) {
    const f = fixture();
    try {
      if (kind === 'null') f.g.activeClaimed = null;
      else if (kind === 'array') f.g.activeClaimed = [];
      else if (['negative', 'nan', 'null-entry', 'fraction', 'string'].includes(kind)) f.g.activeClaimed = { [f.player.rid]: ({ negative: -1, nan: NaN, 'null-entry': null, fraction: 0.5, string: '0' } as any)[kind] };
      else if (kind === 'progress') f.g.active.week = Infinity;
      else {
        const records = data.records.bind(data);
        f.ctx.world.deps.data = { records: (name: string, sheet: string) => name === 'guild_active_data' && sheet === '2'
          ? [{ exp: f.first.exp, award: kind === 'missing' ? undefined : { '0': { type: 'gain', label: 'coin', num: 10000 }, '1': { broken: true } } }]
          : records(name, sheet) };
      }
      const before = f.saved(), guild = structuredClone(f.g);
      assert.equal(f.call().res, 0, kind); assert.deepEqual(f.saved(), before, kind); assert.deepEqual(f.g, guild, kind);
      assert.equal(getByLabel(f.player, 'coin'), 0, kind);
      assert.equal(f.packets.some(p => [17021, 12011, 18025].includes(p.cmd)), false, kind);
    } finally { f.db.close(); }
  }
});

test('guild active explicit empty first tier remains valid and member markers stay independent', () => {
  const f = fixture();
  try {
    f.g.active.week = 5; f.repo.saveGuild(f.g);
    assert.equal(f.call().res, 1); assert.equal(f.g.activeClaimed.roles[f.player.rid], 1);
    assert.equal(getByLabel(f.player, 'coin'), 0); assert.equal(f.call().res, 0);
    f.g.active.week = f.first.exp;
    // Another member's higher tier cannot consume this player's entitlement.
    f.g.activeClaimed.roles['9999'] = 50; f.repo.saveGuild(f.g);
    assert.equal(f.call().res, 1); assert.equal(f.g.activeClaimed.roles[f.player.rid], 2);
    assert.equal(f.g.activeClaimed.roles['9999'], 50); assert.equal(getByLabel(f.player, 'coin'), 10000);
  } finally { f.db.close(); }
});

test('guild active unsafe resource total rolls back both reward resources and the member marker', () => {
  const f = fixture();
  try {
    f.player.set('wallet', { res: { '-2': Number.MAX_SAFE_INTEGER, '-49': 0 } }); f.player.flush(true);
    const before = f.saved(), guild = structuredClone(f.g);
    assert.equal(f.call().res, 0); assert.deepEqual(f.saved(), before); assert.deepEqual(f.g, guild);
    assert.equal(getByLabel(f.player, 'coin'), Number.MAX_SAFE_INTEGER); assert.equal(getByLabel(f.player, 'contribution'), 0);
    assert.equal(f.packets.some(p => [17021, 12011].includes(p.cmd)), false);
  } finally { f.db.close(); }
});

test('active panel exposes a personal claim gate without changing shared tier, progress or another member entitlement', () => {
  const f = fixture(); try {
    const before = f.call(18025); assert.equal(before.lev, 2); assert.equal(before.exp, 10); assert.equal(before.week_exp, 10);
    assert.equal(f.call().res, 1); const saved = f.saved(), after = f.call(18025);
    assert.equal(after.lev, 2); assert.equal(after.exp, 0); assert.equal(after.week_exp, 10); assert.equal(after.daily_exp, 10);
    assert.deepEqual(f.saved(), saved);
    delete f.g.activeClaimed.roles[f.player.rid]; f.g.activeClaimed.roles['9999'] = 2;
    assert.equal(f.call(18025).exp, 10);
  } finally { f.db.close(); }
});

test('opening an expired or absent active panel projects current progress without resetting the shared stored state', () => {
  const f = fixture(); try {
    for (const absent of [false, true]) {
      f.g.active = absent ? undefined : { ...f.g.active, day: 20000101, weekDay: 20000101, week: 4000, today: 300, tasks: { '3': 3 } };
      const guild = structuredClone(f.g), saved = f.saved();
      const info = f.call(18025); assert.equal(info.week_exp, 0); assert.equal(info.exp, 0); assert.equal(info.lev, 0);
      assert.deepEqual(f.g, guild); assert.deepEqual(f.saved(), saved);
    }
  } finally { f.db.close(); }
});

test('damaged personal markers never advertise a claimable panel or overwrite the bad record', () => {
  const f = fixture(); try {
    for (const bad of [null, [], { [f.player.rid]: null }, { [f.player.rid]: -1 }, { [f.player.rid]: '0' }]) {
      f.g.activeClaimed = bad; const guild = structuredClone(f.g);
      const info = f.call(18025); assert.equal(info.exp, 0); assert.equal(info.week_exp, 10); assert.equal(info.lev, 2);
      assert.deepEqual(f.g, guild);
    }
  } finally { f.db.close(); }
});

test('broken nonempty claim JSON remains blocked through cold load and later guild saves', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-guild-corrupt-')), file = join(dir, 'game.db');
  const f = fixture(file);
  try {
    f.db.run('UPDATE guild SET active_claimed = ? WHERE guild_id = ?', '{broken', 6101); f.db.close();
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { Db } from './src/db/db.ts'; import { Repo } from './src/db/repo.ts';
      import { Player } from './src/game/player.ts'; import { GameData } from './src/data/configLoader.ts';
      import { GuildModule, loadGuilds, findGuild } from './src/game/modules/guild.ts';
      const db = new Db(process.argv[1]), repo = new Repo(db), player = new Player(repo, repo.getRole(Number(process.argv[2])));
      const replies = [], ctx = { world: { deps: {repo,data:new GameData('data/config')}, log:{info(){},warn(){},error(){}} },
        session:{player,send(cmd,data){replies.push({cmd,data})}} };
      loadGuilds(ctx); const g = findGuild(6101); assert.equal(g.activeClaimed, null);
      repo.saveGuild(g); assert.equal(repo.allGuilds()[0].active_claimed, 'null');
      const handlers = new Map(); new GuildModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
      handlers.get(18026)(ctx); assert.equal(replies.find(p=>p.cmd===18026).data.res,0);
      assert.deepEqual(repo.loadModule(player.rid,'wallet',{}),{res:{}}); db.close();
    `, file, String(f.player.rid)], { encoding: 'utf8' });
    assert.equal(probe.status, 0, probe.stderr);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('old guild schema gains empty active columns while retaining existing guild, dungeon and boss records', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-guild-migration-')), file = join(dir, 'game.db');
  let db: Db | undefined;
  try {
    const original = fixture(file); const before: any = original.repo.allGuilds()[0]; original.db.close();
    const raw = new DatabaseSync(file);
    const names = (raw.prepare('PRAGMA table_info(guild)').all() as any[]).map(r => r.name);
    for (const name of ['active', 'active_claimed']) if (names.includes(name)) raw.exec(`ALTER TABLE guild DROP COLUMN ${name}`);
    raw.close(); db = new Db(file);
    const after: any = new Repo(db).allGuilds()[0];
    assert.equal(after.active, ''); assert.equal(after.active_claimed, '');
    delete before.active; delete before.active_claimed; delete after.active; delete after.active_claimed;
    assert.deepEqual(after, before);
  } finally { db?.close(); rmSync(dir, { recursive: true, force: true }); }
});
