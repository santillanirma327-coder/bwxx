import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RankModule} from '../src/game/modules/rank.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {computeFightCapacity} from '../src/game/modules/role.ts';
import {previewPlayer} from '../src/game/services/previewPlayer.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {GUILD_POST, postToClient} from '../src/game/services/guildState.ts';

const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), world = new World({...WORLD_DEPS(data), repo} as never);
  t.after(() => {world.stop(); db.close();});
  const players = ['军团查询者', '军团团长', '外区团长'].map((name, i) => {
    const zoneId = i === 2 ? 2 : 1, account = repo.findOrCreateAccount({account: 'guild-projection-' + i, zoneId});
    const player = world.createPlayer(repo.createRole({accountId: account.id, zoneId, name, lev: 220, career: 1, sex: 1, realm: 1, gold: 0}));
    player.set('hero', {heroes: [createHero(105010, 10, 40 + i * 10, 10)], next_id: 11, max_num: 100, buy_count: 0});
    player.set('formation', {pos: {1: 10}}); assert.ok(player.flush(true)); return player;
  });
  const [own, leader, foreign] = players, packets: {cmd: number; data: any}[] = [], handlers = new Map<number, Function>();
  const guild = (id: number, members: Player[], chief = members[0], lev = 1) => {
    for (const member of members) member.updateRole({guild_id: id, guild_name: '实际军团' + id,
      guild_job: postToClient(member === chief ? GUILD_POST.leader : GUILD_POST.member)});
    repo.saveGuild({id, name: '实际军团' + id, lev, exp: 0, board: '', banner: '', flagId: 1, joinType: 0, joinLev: 18,
      leaderId: chief.rid, createTime: world.now(), members: Object.fromEntries(members.map(p => [p.rid, {rid: p.rid,
        post: p === chief ? GUILD_POST.leader : GUILD_POST.member, value: 0, dailyValue: 0, enterTime: world.now(), lastLogin: world.now()}])), applies: [], skills: {}, logs: []});
  };
  guild(10, [own, leader], leader); guild(20, [foreign]);
  for (const player of players) assert.ok(player.flush(true));
  const session: any = {player: own, world, send: (cmd: number, value: any) => packets.push({cmd, data: structuredClone(value)})};
  world.onlineByRid.set(own.rid, session); world.onlineByRid.set(leader.rid, {player: leader} as never);
  new RankModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const call = (cmd = 15001, args: object = {type: 6, page: 1, num: 20}) => {
    packets.length = 0; handlers.get(cmd)!({cmd, data: args, session, world}); return packets.findLast(p => p.cmd === cmd)?.data;
  };
  const power = (members: Player[] = [own, leader]) => members.reduce((n, p) => n + computeFightCapacity(previewPlayer(p), data), 0);
  const state = () => structuredClone({roles: db.all('SELECT * FROM role ORDER BY rid'), modules: db.all('SELECT * FROM role_module ORDER BY rid,module'),
    guilds: db.all('SELECT * FROM guild ORDER BY guild_id'), globals: db.all('SELECT * FROM global_kv ORDER BY k'), dirty: players.map(p => p.dirtyCount)});
  const queue = (type: number) => handlers.get(15001)!({cmd: 15001, data: {type, page: 1, num: 20}, session, world, deferReadQueries: true});
  return {db, repo, world, own, leader, foreign, players, session, packets, guild, call, queue, power, state};
}

test('healthy guild member sees exact real guild power when the leader has unrelated damaged dungeon history', t => {
  const f = fixture(t), expected = f.power();
  f.leader.set('dungeon', {his: 'damaged', todayPass: {}, day: '', buyCount: {}, firstAward: [], endlessAward: [],
    trial: {best: 0, start: 1, next: 1, status: 1, passed: []}});
  assert.equal(f.power(), expected); const before = f.state(), reply = f.call();
  assert.equal(reply.total, 1); assert.equal(reply.self_rank, 1); assert.equal(reply.self_val1, expected);
  assert.equal(reply.list[0].id, 10); assert.equal(reply.list[0].role_id, f.leader.rid); assert.equal(reply.list[0].val3, 2);
  assert.equal(reply.list[0].val1, expected); assert.deepEqual(f.state(), before);
});

test('guild power packets never read unrelated dungeon campaign arena or flame progress', t => {
  const f = fixture(t), expected = f.power(), read = f.leader.read.bind(f.leader), batch = f.leader.readMany.bind(f.leader);
  const forbidden = ['dungeon', 'hangup', 'arena', 'rgman', 'yanshan'];
  f.leader.read = ((key: string) => {assert.ok(!forbidden.includes(key), key); return read(key);}) as Player['read'];
  f.leader.readMany = keys => {assert.ok(!keys.some(key => forbidden.includes(key))); return batch(keys);};
  const before = f.state(), reply = f.call();
  assert.equal(reply.total, 1); assert.equal(reply.list[0].val1, expected); assert.equal(reply.self_val1, expected); assert.deepEqual(f.state(), before);
});

test('guild membership counts only current same-zone members and keeps own identity outside the requested page', t => {
  const f = fixture(t);
  const saved = JSON.parse(f.repo.allGuilds().find(g => g.guild_id === 10)!.members);
  saved[String(f.foreign.rid)] = {rid: f.foreign.rid}; saved['999999'] = {rid: 999999};
  f.db.run('UPDATE guild SET members=? WHERE guild_id=10', JSON.stringify(saved));
  assert.equal(f.call().self_val1, f.power()); assert.equal(f.call().self_val3, 2);
  const page = f.call(15001, {type: 6, page: 2, num: 1});
  assert.deepEqual(page.list, []); assert.equal(page.self_rank, 1); assert.equal(page.self_val1, f.power());
  f.own.updateRole({guild_id: 0});
  const before = f.state(), reply = f.call();
  assert.equal(reply.total, 1); assert.equal(reply.list[0].val3, 1); assert.equal(reply.list[0].val1, f.power([f.leader]));
  assert.equal(reply.self_rank, 0); assert.equal(reply.self_val1, 0); assert.equal(reply.desc, ''); assert.deepEqual(f.state(), before);
});

test('guild power retains required hero validation and immediately recovers a legitimately repaired leader', t => {
  const f = fixture(t), hero = structuredClone(f.leader.read('hero'));
  f.leader.set('hero', {heroes: 'damaged'}); const before = f.state();
  assert.equal(f.call().total, 0); assert.deepEqual(f.state(), before);
  f.leader.set('hero', hero); const repaired = f.state(), reply = f.call();
  assert.equal(reply.total, 1); assert.equal(reply.self_val1, f.power()); assert.deepEqual(f.state(), repaired);
});

test('guild power follows direct online growth and retained failed saves through successful SQL release', t => {
  const f = fixture(t), first = f.call().self_val1;
  f.leader.read<any>('hero').heroes[0].lev = 80;
  const before = f.state(); assert.equal(f.call().self_val1, f.power()); assert.ok(f.power() > first); assert.deepEqual(f.state(), before);
  f.leader.markDirty('hero'); f.world.onlineByRid.delete(f.leader.rid); f.world.retainUnsavedPlayer(f.leader);
  const save = f.repo.saveModule.bind(f.repo); let unavailable = true;
  f.repo.saveModule = (rid, module, value) => {if (unavailable && rid === f.leader.rid && module === 'hero') throw Error('guild save unavailable'); save(rid, module, value);};
  (f.world as any).tick(); assert.equal(f.repo.loadModule<any>(f.leader.rid, 'hero', undefined).heroes[0].lev, 50);
  const pending = f.state(); assert.equal(f.call().self_val1, f.power()); assert.deepEqual(f.state(), pending);
  unavailable = false; (f.world as any).tick(); const persisted = f.state();
  assert.equal(f.repo.loadModule<any>(f.leader.rid, 'hero', undefined).heroes[0].lev, 80); assert.equal(f.call().self_val1, f.power()); assert.deepEqual(f.state(), persisted);
});

test('offline guild power keeps the thirty-second snapshot and refreshes saved SQL on expiry', t => {
  const f = fixture(t); f.world.onlineByRid.delete(f.leader.rid); t.mock.method(Date, 'now', () => 1800000000000);
  const first = f.call().self_val1, hero = f.repo.loadModule<any>(f.leader.rid, 'hero', undefined); hero.heroes[0].lev = 80;
  f.repo.saveModule(f.leader.rid, 'hero', hero); assert.equal(f.call().self_val1, first);
  t.mock.method(Date, 'now', () => 1800000030000);
  const current = f.call().self_val1; assert.ok(current > first);
  assert.equal(current, f.power([f.own]) + computeFightCapacity(previewPlayer(new Player(f.repo, f.repo.getRole(f.leader.rid)!)), data));
});

test('concurrent FC and guild requests share one projection while later requests observe current unsaved growth', async t => {
  const f = fixture(t), original = f.world.rankEntries.bind(f.world), scopes: unknown[] = [];
  f.world.rankEntries = ((...args: unknown[]) => {scopes.push(args[0]); return Reflect.apply(original, f.world, args);}) as World['rankEntries'];
  const work = [f.queue(2), f.queue(6), f.queue(6)]; assert.equal(f.packets.length, 0);
  f.leader.read<any>('hero').heroes[0].lev = 80; const before = f.state(); await Promise.all(work);
  assert.deepEqual(scopes, ['fc']); assert.equal(f.packets.length, 3);
  assert.equal(f.packets[0].data.list[0].val1, f.power([f.leader]));
  for (const packet of f.packets.slice(1)) {assert.equal(packet.data.self_val1, f.power()); assert.equal(packet.data.self_rank, 1);}
  assert.deepEqual(f.state(), before); const first = f.packets[1].data.self_val1;
  f.leader.read<any>('hero').heroes[0].lev = 100; await f.queue(6);
  assert.ok(f.packets.at(-1)!.data.self_val1 > first); assert.equal(f.packets.at(-1)!.data.self_val1, f.power()); assert.deepEqual(scopes, ['fc', 'fc']);
});
