import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { YanshanModule, getYanshanSave } from '../src/game/modules/yanshan.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { countItem, getBag } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
const teamArgs = () => ({ list: [48, 49].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) })) });
const round = (p: Player) => getYanshanSave(p).rounds['0']!;
const state = (p: Player) => ({ save: structuredClone(getYanshanSave(p)), heroes: structuredClone(getHeroes(p)), bag: structuredClone(getBag(p)),
  method1: countItem(p, 1000140), method2: countItem(p, 1000141) });
function fixture(t: TestContext, level = 220) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'yanshan-settlement', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Settlement', lev: 220, career: 0, sex: 1, realm: 0, gold: 0 }));
  const ids = [105090, 105100, 105110, 105120, 105060, 105070, 205090, 205100, 205110, 205120, 205060, 205070];
  player.set('hero', { heroes: ids.map((id, i) => createHero(id, i + 1, level, level === 1 ? 1 : 9)), next_id: 13, max_num: 200, buy_count: 0 });
  player.set('formation', { pos: { '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6 } });
  player.set('yanshan', { difficulty: 0, rounds: { '0': { cond: {}, stars: {}, passed: {}, firstGot: {}, starClaimed: [], passClaimed: 0 } }, teams: [], perfect: 0, notice: 0, needReset: 0, opened: 1 });
  const packets: any[] = [], logs: string[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1795000000, log: { info: (s: string) => logs.push(s), error() {}, warn() {}, debug() {} }, invalidateRank() {} };
  let onSend: ((cmd: number, payload: any) => void) | undefined;
  const session: any = { world, player, send: (cmd: number, payload: any) => { packets.push({ cmd, data: structuredClone(payload) }); onSend?.(cmd, payload); } };
  new YanshanModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; logs.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); };
  const prepare = () => { state(player); player.markDirty('yanshan'); assert.equal(player.flush(true), true); };
  return { player, repo, world, packets, logs, call, prepare, cold: () => new Player(repo, repo.getRole(player.rid)!), last: (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data,
    onSend: (fn: typeof onSend) => { onSend = fn; } };
}
const scenarios = [
  { name: 'initial panel', cmd: 11330, setup(p: Player) { getYanshanSave(p).opened = 0; return {}; }, verify(p: Player) { assert.equal(getYanshanSave(p).opened, 1); } },
  { name: 'save both teams', cmd: 11333, setup() { return teamArgs(); }, verify(p: Player) { assert.deepEqual(getYanshanSave(p).teams, teamArgs().list); } },
  { name: 'first clear', cmd: 11331, setup(p: Player) { getYanshanSave(p).teams = teamArgs().list; return { barriers_id: 1 }; }, verify(p: Player) { assert.equal(round(p).firstGot['1'], 1); assert.equal(round(p).passed['1'], 1); assert.equal(countItem(p, 1000140), 600); } },
  { name: 'ten-star reward', cmd: 11336, setup(p: Player) { for (let b = 1; b <= 4; b++) round(p).stars[b] = 3; return { star: 10 }; }, verify(p: Player) { assert.deepEqual(round(p).starClaimed, [10]); assert.equal(countItem(p, 1000140), 500); } },
  { name: 'all-clear reward', cmd: 11336, setup(p: Player) { for (let b = 1; b <= 10; b++) round(p).passed[b] = 1; return { star: 9999 }; }, verify(p: Player) { assert.equal(round(p).passClaimed, 1); assert.equal(countItem(p, 1000141), 500); } },
  { name: 'read notice without a response', cmd: 11337, setup(p: Player) { getYanshanSave(p).notice = 1; return {}; }, verify(p: Player) { assert.equal(getYanshanSave(p).notice, 0); } },
];
for (const s of scenarios) {
  test(`${s.name} is durable before its first acknowledgement without another flush`, t => {
    const f = fixture(t), args = s.setup(f.player); f.prepare();
    f.onSend((cmd, value) => { if (cmd === s.cmd && value.res !== 0) s.verify(f.cold()); });
    f.call(s.cmd, args); s.verify(f.player); s.verify(f.cold());
    if (s.cmd === 11337) assert.deepEqual(f.packets, []); else assert.ok(f.last(s.cmd));
  });
  test(`${s.name} rolls back a partial SQLite write, suppresses success effects, and retries once`, t => {
    const f = fixture(t), args = s.setup(f.player); f.prepare(); const before = state(f.player), write = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (...args) => { write(...args); writes++; throw Error('partial yanshan save'); };
    assert.doesNotThrow(() => f.call(s.cmd, args)); assert.ok(writes > 0, 'Immediate persistence must be attempted');
    assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before); assert.deepEqual(f.logs, []);
    if ([11330, 11337].includes(s.cmd)) assert.deepEqual(f.packets, []);
    else { assert.equal(f.last(s.cmd)?.res, 0); assert.equal(f.packets.length, 1); }
    f.repo.saveModule = write; f.call(s.cmd, args); s.verify(f.player); s.verify(f.cold());
  });
}

for (const star of [10, 9999]) test(`invalid or partial reward ${star} never consumes a claim marker or grants a partial wallet`, t => {
  const valid = { type: 'gain', label: 'item', base_id: 1000140, num: 500 };
  for (const invalid of [{}, { '0': { ...valid, num: 0 } }, { '0': { ...valid, num: -5 } }, { '0': { ...valid, num: 0.5 } },
    { '0': { ...valid, base_id: 999999999 } }, { '0': { ...valid, label: 'unknown-resource' } }, { '0': valid, '1': { base_id: 1000140, num: 1 } }]) {
    const f = fixture(t); for (let b = 1; b <= 10; b++) { round(f.player).passed[b] = 1; round(f.player).stars[b] = 3; }
    f.prepare(); const before = state(f.player), adapter: any = Object.create(data);
    adapter.sheet = (table: string, sheet: string) => { const rows = data.sheet<any>(table, sheet); return table === 'dungeon_flame_path_data' && sheet === '3'
      ? { ...rows, '1': { ...rows['1'], [star === 10 ? 'ten_star_award' : 'pass_award']: invalid } } : rows; };
    f.world.deps.data = adapter; f.call(11336, { star }); assert.equal(f.last(11336)?.res, 0);
    assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
  }
});

test('a repeated clear or reward claim cannot grant its reward twice after cold reload', t => {
  const f = fixture(t); getYanshanSave(f.player).teams = teamArgs().list; f.prepare();
  f.call(11331, { barriers_id: 1 }); assert.equal(f.last(11331).is_all_win, 1);
  f.call(11331, { barriers_id: 1 }); assert.deepEqual(f.last(11331).award, []); assert.equal(countItem(f.cold(), 1000140), 600);
  for (let b = 1; b <= 4; b++) round(f.player).stars[b] = 3; f.prepare();
  f.call(11336, { star: 10 }); f.call(11336, { star: 10 }); assert.equal(f.last(11336).res, 0);
  assert.equal(countItem(f.cold(), 1000140), 1100);
});

test('a genuinely lost battle never grants a first-clear reward or persistent stars', t => {
  const f = fixture(t, 1); getYanshanSave(f.player).teams = teamArgs().list; getYanshanSave(f.player).difficulty = 8; f.prepare();
  f.call(11331, { barriers_id: 1 }); assert.equal(f.last(11331).is_all_win, 0); assert.equal(f.last(11331).index_list.length, 2);
  assert.deepEqual(f.last(11331).award, []); assert.deepEqual(getYanshanSave(f.cold()).rounds['8'].stars, {}); assert.equal(countItem(f.cold(), 1000140), 0);
});

for (const invalid of ['same-hero', 'same-position', 'cross-team-hero', 'same-type', 'missing-hero', 'position-zero', 'position-seven', 'only-unknown-type']) {
  test(`invalid saved team ${invalid} refuses without replacing either previous roster`, t => {
    const f = fixture(t); getYanshanSave(f.player).teams = teamArgs().list; f.prepare(); const before = state(f.player), args = teamArgs();
    if (invalid === 'same-hero') args.list[0].pos_list[1].id = 1;
    if (invalid === 'same-position') args.list[0].pos_list[1].pos = 1;
    if (invalid === 'cross-team-hero') args.list[1].pos_list[0].id = 1;
    if (invalid === 'same-type') args.list[1].type = 48;
    if (invalid === 'missing-hero') args.list[1].pos_list[0].id = 999999;
    if (invalid === 'position-zero') args.list[0].pos_list[0].pos = 0;
    if (invalid === 'position-seven') args.list[0].pos_list[0].pos = 7;
    if (invalid === 'only-unknown-type') args.list = [{ type: 99, pos_list: [] }];
    f.call(11333, args); assert.equal(f.last(11333).res, 0); assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
  });
}

test('each actual battle uses its own saved team rather than the main formation', t => {
  const f = fixture(t), teams = teamArgs().list;
  for (const team of teams) team.pos_list.reverse().forEach((p, i) => { p.pos = i + 1; });
  getYanshanSave(f.player).teams = teams; f.player.set('formation', { pos: { '1': 1 } }); f.prepare();
  f.call(11331, { barriers_id: 1 }); assert.equal(f.last(11331).is_all_win, 1);
  for (let i = 0; i < 2; i++) {
    const battle = f.last(11331).index_list[i];
    assert.deepEqual(battle.hero_stat.filter((h: any) => h.group === 1 && h.id > 0).map((h: any) => h.id), teams[i].pos_list.map(p => p.id));
    assert.deepEqual(battle.s_hero_list.map((h: any) => [h.pos, h.base_id]), teams[i].pos_list.map(p => [p.pos, getHeroes(f.player).heroes.find(h => h.id === p.id)!.base_id]));
  }
  assert.deepEqual(f.player.peek('formation'), { pos: { '1': 1 } });
});

for (const malformed of ['duplicate-position', 'shared-hero']) test(`legacy ${malformed} cannot start a two-team battle`, t => {
  const f = fixture(t), teams = teamArgs().list;
  if (malformed === 'duplicate-position') teams[0].pos_list[1].pos = 1; else teams[1].pos_list[0].id = 1;
  getYanshanSave(f.player).teams = teams; f.prepare(); const before = state(f.player);
  f.call(11331, { barriers_id: 1 }); assert.equal(f.last(11331).res, 0); assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
});

for (const field of ['unit_id_1', 'unit_id_2', 'award']) test(`missing stage ${field} cannot create a phantom clear or consume a first-clear marker`, t => {
  const f = fixture(t); getYanshanSave(f.player).teams = teamArgs().list; f.prepare(); const before = state(f.player), adapter: any = Object.create(data);
  adapter.sheet = (table: string, sheet: string) => { const rows = data.sheet<any>(table, sheet); return table === 'dungeon_flame_path_data' && sheet === '2'
    ? { ...rows, '1': { ...rows['1'], [field]: field === 'award' ? {} : 999999999 } } : rows; };
  f.world.deps.data = adapter; f.call(11331, { barriers_id: 1 }); assert.equal(f.last(11331).res, 0);
  assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
});

test('fully claimed perfect round advances durably once and a partial save preserves its pending reset', t => {
  const f = fixture(t); for (let b = 1; b <= 10; b++) { round(f.player).stars[b] = 3; round(f.player).passed[b] = 1; }
  round(f.player).starClaimed = [10, 20, 30]; round(f.player).passClaimed = 1; getYanshanSave(f.player).perfect = 1;
  f.prepare(); const before = state(f.player), write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); throw Error('partial rollover'); };
  f.call(11330); assert.deepEqual(f.packets, []); assert.deepEqual(state(f.player), before); assert.deepEqual(state(f.cold()), before);
  f.repo.saveModule = write; f.call(11330); assert.equal(f.last(11330).difficulty, 1); assert.equal(f.last(11330).is_reset, 1);
  assert.equal(getYanshanSave(f.cold()).difficulty, 1); assert.equal(getYanshanSave(f.cold()).needReset, 0);
  f.call(11330); assert.equal(f.last(11330).difficulty, 1); assert.equal(f.last(11330).is_reset, 0);
});

test('challenge preview has both real six-hero opponents and nonzero configured power', t => {
  const f = fixture(t); f.prepare(); f.call(11332, { barriers_id: 1 });
  const detail = f.last(11332); assert.equal(detail.res, 1); assert.equal(detail.enemy_index_list.length, 2);
  for (const group of detail.enemy_index_list) { assert.ok(group.fc > 0); assert.equal(group.enemy_list.length, 6);
    assert.deepEqual(group.enemy_list.map((h: any) => h.pos), [1, 2, 3, 4, 5, 6]); assert.ok(group.enemy_list.every((h: any) => h.base_id > 0 && h.lev > 0)); }
});
