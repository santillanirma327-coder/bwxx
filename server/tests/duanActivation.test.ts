import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createModules} from '../src/game/modules/index.ts';
import {pushWorldInfo} from '../src/game/modules/role.ts';
import {createHero} from '../src/game/services/heroState.ts';
import {configureMirrorOccurrence} from '../src/game/services/duanMirrorState.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const anchor = 1793635200;
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  t.after(() => db.close());
  let now = anchor + 9 * 86400 + 3600;
  function role(name: string, level: number) {
    const account = repo.findOrCreateAccount({account: name, zoneId: 1});
    const row = repo.createRole({accountId: account.id, zoneId: 1, name, lev: 160, career: 0, sex: 1, realm: 0, gold: 0});
    const player = new Player(repo, row, () => now);
    player.set('hero', {heroes: [createHero(105010, 1, level, level === 100 ? 6 : 1)], next_id: 2, max_num: 100, buy_count: 0});
    player.set('formation', {pos: {1: 1}});
    player.set('wallet', {res: {'-3': 1280}});
    player.set('bag', {items: [], next_id: 1000});
    assert.ok(player.flush(true));
    return player;
  }
  let player = role('默认段位主攻', 100);
  role('默认段位防守', 1);
  const packets: {cmd: number; data: any}[] = [];
  const modules = createModules(), handlers = new Map<number, any>(), owners = new Map<number, string[]>();
  const world: any = {
    deps: {...WORLD_DEPS(data), repo, config: {...WORLD_DEPS(data).config, openTime: anchor, worldLevel: 160}},
    modules, now: () => now, getOnline() {}, log: {error() {}},
  };
  const session: any = {world, get player() {return player;}, send(cmd: number, value: any) {packets.push({cmd, data: structuredClone(value)});}};
  for (const module of modules) module.register({on(cmd, handler) {
    owners.set(cmd, [...(owners.get(cmd) ?? []), module.name]);
    handlers.set(cmd, handler);
  }});
  const ctx = (cmd: number, args: any = {}) => ({world, session, cmd, data: args, reply: session.send});
  return {
    world, repo, packets, modules, owners, ctx,
    get player() {return player;},
    call(cmd: number, args: any = {}) {packets.length = 0; handlers.get(cmd)?.(ctx(cmd, args)); return packets.findLast(p => p.cmd === cmd)?.data;},
    advance() {now += 3;},
    cold() {player = new Player(new Repo(db), repo.getRole(player.rid)!, () => now); world.deps.repo = player.repo;},
    sql: () => ({modules: db.all('SELECT * FROM role_module ORDER BY rid,module'), records: db.all('SELECT * FROM battle_record ORDER BY id'), globals: db.all('SELECT * FROM global_kv ORDER BY k')}),
  };
}

test('default registry installs ranked, order and mirror exactly once and retains DragonArena14318 ownership', t => {
  const f = fixture(t);
  for (const name of ['kfLol', 'duanOrder', 'kfLolMirror']) assert.equal(f.modules.filter(m => m.name === name).length, 1);
  for (const cmd of [14301,14302,14303,14304,14307,14308,14310,14311,14312,14313,14314,14315,14316,14317,14319,14326,14327,14328,14329,19158,19160]) assert.equal(f.owners.get(cmd)?.length, 1, String(cmd));
  assert.deepEqual(f.owners.get(14318), ['dragonArena']);
});

test('default world status follows the original100-level threshold and rejects invalid world levels', t => {
  const f = fixture(t);
  for (const [level, expected] of [[99,0],[100,1],[160,1],[NaN,0],[100.5,0]] as const) {
    f.world.deps.config.worldLevel = level;
    pushWorldInfo(f.ctx(0).session);
    assert.equal(f.packets.at(-1)!.data.kfdan_status, expected, String(level));
  }
});

test('default low-level login cannot create ranked rights or expose an active order', t => {
  const f = fixture(t), before = f.sql();
  f.player.row.lev = 99;
  for (const module of f.modules.filter(m => ['kfLol','duanOrder'].includes(m.name))) module.onEnter?.(f.ctx(10006) as any);
  assert.equal(f.call(19158).status, 0);
  assert.equal(f.call(14313, {sys_type: 1}).res, 0);
  assert.deepEqual(f.sql(), before);
});

test('default handlers complete a real match, award one bundle, activate1302 and cold-claim earned order once', t => {
  const f = fixture(t);
  assert.equal(f.call(14302, {sys_type: 1, type: 0, is_skip: 0})?.res, 1);
  f.advance();
  assert.equal(f.call(14301, {sys_type: 1}).rank, 1);
  assert.deepEqual(f.packets.find(p => p.cmd === 14306)!.data.award, [{base_id:63,num:2000},{base_id:20,num:20},{base_id:62,num:20}]);
  assert.equal(f.call(19158).win_num, 1);
  assert.equal(f.call(12302, {type: 0, reward_id: 1302}).res, 1);
  f.cold();
  assert.equal(f.call(19160, {win_num: 1}).res, 1);
  const before = f.sql();
  assert.equal(f.call(19160, {win_num: 1}).res, 0);
  assert.equal(f.call(12302, {type: 0, reward_id: 1302}).res, 0);
  assert.deepEqual(f.sql(), before);
  assert.deepEqual([-77,-76,-80].map(key => f.player.read<any>('wallet').res[key]), [2000,20,20]);
});

test('registering mirror never repeats the historical event; an explicit new occurrence alone opens it', t => {
  const f = fixture(t), before = f.sql();
  assert.equal(f.call(14326).status, 0);
  assert.equal(f.call(14313, {sys_type: 2}).res, 0);
  assert.deepEqual(f.sql().modules, before.modules);
  assert.equal(f.player.read('kfLolMirror'), undefined);
  configureMirrorOccurrence(f.world, {id: 'activation-test', start: f.world.now() - 60, end: f.world.now() + 86400});
  assert.equal(f.call(14326).status, 1);
  assert.equal(f.call(14301, {sys_type: 2}).sys_type, 2);
});
