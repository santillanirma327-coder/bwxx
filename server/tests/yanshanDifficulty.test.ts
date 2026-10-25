import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { YanshanModule, getYanshanSave, yanshanConditionMet } from '../src/game/modules/yanshan.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { countItem } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'yanshan-difficulty', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Difficulty', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.set('hero', { heroes: [105010, 105020, 105030, 105040, 105050, 105060, 105070, 105080, 105130, 105140, 105150, 105160].map((id, i) => {
    assert.ok(Number(data.record<any>('hero_data', 'heroBase', id)?.max_star) >= 15);
    return { ...createHero(id, i + 1, 330, 15), stage: 6, wake_lev: 1 };
  }), next_id: 13, max_num: 200, buy_count: 0 });
  const teams = [48, 49].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: i * 6 + pos })) }));
  player.set('formation', { pos: { '1': 1 } }); player.set('yanshan', { difficulty: 0, rounds: {}, teams, perfect: 0, notice: 0, needReset: 0, opened: 1 });
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1795000000, log: { info() {}, warn() {}, error() {}, debug() {} }, invalidateRank() {} };
  const session: any = { world, player, send: (cmd: number, payload: any) => packets.push({ cmd, data: structuredClone(payload) }) };
  new YanshanModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  return { player, world, call, prepare: () => { player.markDirty('yanshan'); assert.equal(player.flush(true), true); }, cold: () => new Player(repo, repo.getRole(player.rid)!) };
}
const emptyTeams: any = { '48': [], '49': [] };
function battle(round = 3, dead = 0, hp = 100) {
  const heroes = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, hp_max: 100 }));
  return { result: 1, round, hero_stat: heroes.map(h => ({ id: h.id, group: 1, is_live: h.id <= dead ? 0 : 1 })),
    role_list: [{ group: 1, hero_list: heroes }], our_hp_left: Object.fromEntries(heroes.map(h => [String(h.id), h.id <= dead ? 0 : hp])) };
}
test('round condition uses both actual battle round counts inclusively', () => {
  assert.equal(yanshanConditionMet(data, emptyTeams, 100, [battle(3), battle(2)]), true);
  assert.equal(yanshanConditionMet(data, emptyTeams, 100, [battle(4), battle(2)]), false);
  assert.equal(yanshanConditionMet(data, emptyTeams, 100, [battle(0), battle(2)]), false);
});
test('total-death and per-team-death conditions are distinct and include exact limits', () => {
  assert.equal(yanshanConditionMet(data, emptyTeams, 200, [battle(3, 2), battle()]), true);
  assert.equal(yanshanConditionMet(data, emptyTeams, 300, [battle(3, 2), battle()]), false);
  assert.equal(yanshanConditionMet(data, emptyTeams, 300, [battle(3, 1), battle(3, 1)]), true);
  assert.equal(yanshanConditionMet(data, emptyTeams, 200, [battle(3, 2), battle(3, 1)]), false);
});
test('HP condition requires each team strictly above the threshold without rounding or averaging the teams', () => {
  const above = battle(3, 0, 50); above.our_hp_left['1'] = 51;
  assert.equal(yanshanConditionMet(data, emptyTeams, 400, [above, above]), true);
  assert.equal(yanshanConditionMet(data, emptyTeams, 400, [battle(3, 0, 50), battle()]), false);
  assert.equal(yanshanConditionMet(data, emptyTeams, 400, [battle(3, 0, 49), battle()]), false);
});
test('combat conditions never award missing malformed or lost battle records', () => {
  for (const id of [100, 200, 300, 400]) {
    assert.equal(yanshanConditionMet(data, emptyTeams, id, []), false);
    assert.equal(yanshanConditionMet(data, emptyTeams, id, [battle()]), false);
    assert.equal(yanshanConditionMet(data, emptyTeams, id, [battle(), { ...battle(), result: 0 }]), false);
  }
  assert.equal(yanshanConditionMet(data, emptyTeams, 400, [battle(), { ...battle(), our_hp_left: {} }]), false);
});
test('all thirty difficulties preview two complete opponents, preserving original early levels and using increasing local late strength', t => {
  const f = fixture(t); let previous = 0;
  for (let difficulty = 0; difficulty < 30; difficulty++) {
    getYanshanSave(f.player).difficulty = difficulty;
    const out = f.call(11332, { barriers_id: 1 }); assert.equal(out.res, 1, `Difficulty ${difficulty + 1}`);
    assert.equal(out.enemy_index_list.length, 2);
    for (const group of out.enemy_index_list) { assert.equal(group.enemy_list.length, 6); assert.ok(group.fc > 0); }
    const levels = out.enemy_index_list[0].enemy_list.map((h: any) => h.lev); assert.ok(levels.every((n: number) => n === levels[0])); assert.ok(levels[0] > previous);
    if (difficulty < 9) assert.equal(levels[0], [10, 27, 48, 76, 102, 126, 145, 163, 180][difficulty]);
    else assert.equal(levels[0], 195 + (difficulty - 9) * 10);
    previous = levels[0];
  }
});
test('each star slot uses its corresponding configured pool and includes all four combat conditions', t => {
  const f = fixture(t), row: any = data.record('dungeon_flame_path_data', '3', 1), second = row.conditions_2.split(',').map(Number), third = row.conditions_3.split(',').map(Number), found = new Set();
  f.call(11330); const save = getYanshanSave(f.player);
  for (let b = 1; b <= 10; b++) {
    if (b > 1) save.rounds['0'].stars[String(b - 1)] = 1;
    const out = f.call(11332, { barriers_id: b }); assert.equal(out.res, 1);
    assert.deepEqual(out.cond_list.map((c: any) => c.condition_id), [1, second[(b - 1) % second.length], third[(b - 1) % third.length]]);
    found.add(out.cond_list[2].condition_id);
  }
  assert.deepEqual([...found], [100, 200, 300, 400]);
});
for (const difficulty of [9, 29]) test(`late difficulty ${difficulty + 1} uses real combat and grants rewards only for an actual win`, t => {
  const f = fixture(t); getYanshanSave(f.player).difficulty = difficulty; f.prepare();
  const out = f.call(11331, { barriers_id: 1 }); assert.equal(out.res, 1); assert.equal(out.is_all_win, difficulty === 9 ? 1 : 0);
  assert.ok(out.index_list.every((g: any) => g.t_hero_list.length === 6 && g.hero_stat.some((h: any) => h.group === 2 && h.total_dmg >= 0)));
  if (difficulty === 29) {
    assert.deepEqual(out.award, []); assert.equal(countItem(f.cold(), 1000140), 0);
    assert.equal(getYanshanSave(f.cold()).rounds['29'].firstGot['1'], undefined); return;
  }
  const expected = Number((data.record<any>('dungeon_flame_path_data', '2', difficulty + 1).award['0']).num);
  assert.equal(countItem(f.cold(), 1000140), expected); assert.equal(getYanshanSave(f.cold()).rounds[String(difficulty)].firstGot['1'], 1);
  assert.deepEqual(f.call(11331, { barriers_id: 1 }).award, []); assert.equal(countItem(f.cold(), 1000140), expected);
});

test('HP threshold comparison stays exact when team totals exceed safe multiplication range', () => {
  const r = battle();
  for (const h of r.role_list[0].hero_list) { h.hp_max = Number.MAX_SAFE_INTEGER; r.our_hp_left[String(h.id)] = Math.floor(h.hp_max / 2); }
  assert.equal(yanshanConditionMet(data, emptyTeams, 400, [r, r]), false);
  for (const h of r.role_list[0].hero_list) r.our_hp_left[String(h.id)]++;
  assert.equal(yanshanConditionMet(data, emptyTeams, 400, [r, r]), true);
});
test('unknown enemy IDs and missing combat pools still refuse instead of silently substituting local enemies or stars', t => {
  const f = fixture(t), adapter: any = Object.create(data);
  adapter.sheet = (table: string, sheet: string) => { const rows = data.sheet<any>(table, sheet); return table === 'dungeon_flame_path_data' && sheet === '2'
    ? { ...rows, '1': { ...rows['1'], unit_id_1: 999999999 } } : rows; };
  f.world.deps.data = adapter; assert.equal(f.call(11332, { barriers_id: 1 }).res, 0); assert.equal(f.call(11331, { barriers_id: 1 }).res, 0);
  adapter.sheet = (table: string, sheet: string) => { const rows = data.sheet<any>(table, sheet); return table === 'dungeon_flame_path_data' && sheet === '3'
    ? { ...rows, '1': { ...rows['1'], conditions_3: '' } } : rows; };
  assert.equal(f.call(11332, { barriers_id: 1 }).res, 0); assert.equal(f.call(11331, { barriers_id: 1 }).res, 0);
});
