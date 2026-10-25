import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { getMingzhaoSave } from '../src/game/modules/mingzhao.ts';
const { MingzhaoModule } = await import(process.env.MINGZHAO_MODULE || '../src/game/modules/mingzhao.ts');
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { getByLabel, addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { heroFightCapacity } from '../src/game/services/fighting.ts';
import { MINGZHAO_LOCAL, mingzhaoScore, mingzhaoAwards, mingzhaoFloorRule } from '../src/game/services/mingzhaoRules.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture(t: TestContext, weak = false) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'mz-playable', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Playable', lev: 220, career: 0, sex: 1, realm: 0, gold: 0 }));
  const bases = [105090, 105100, 105110, 105120, 105060, 105070, 205090, 205100, 205110, 205120, 205060, 205070];
  p.set('hero', { heroes: bases.map((id, i) => createHero(id, i + 1, weak ? 1 : 220, weak ? 1 : 9)), next_id: 13, max_num: 200, buy_count: 0 });
  addRes(p, RES_ATTR.gold, 600); const handlers = new Map<number, any>(), packets: any[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Date.parse('2026-10-19T12:00:00+08:00') / 1000, log: { info() {}, error() {} }, invalidateRank() {} };
  const session: any = { player: p, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  new MingzhaoModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  call(11150); const s = getMingzhaoSave(p); s.teams = [46, 47].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) }));
  if (weak) for (let floor = 1; floor < 24; floor++) s.floors[1000 + floor] = 1;
  p.markDirty('mingzhao'); p.flush(true);
  return { p, repo, world, call, packets, cold: () => new Player(repo, repo.getRole(p.rid)!) };
}

test('local numeric provenance and exact condition/round bonus boundaries remain explicit', () => {
  assert.match(MINGZHAO_LOCAL.source, /not recovered 8827/);
  assert.deepEqual(mingzhaoScore(1001, 0, 1, 500), { total: 195, round: 95 });
  assert.deepEqual(mingzhaoScore(1001, 3, 1, 500), { total: 224, round: 109 });
  assert.deepEqual(mingzhaoScore(1024, 0, 20, 500), { total: 2400, round: 0 });
  assert.deepEqual(mingzhaoScore(1024, 0, 30, 500), { total: 2400, round: 0 });
  assert.equal(mingzhaoAwards(1001, 0, 500)[0].num, 225); assert.equal(mingzhaoAwards(1001, 2, 500)[0].num, 247);
  assert.equal(mingzhaoAwards(1024, 3, 500)[0].num, 920);
  for (const floor of [1, 1000, 1025, 8001, 1001.5]) assert.throws(() => mingzhaoFloorRule(floor));
  for (const rounds of [0, 31, 1.5, NaN]) assert.throws(() => mingzhaoScore(1001, 0, rounds, 500));
  for (const conditions of [-1, 4, 0.5]) assert.throws(() => mingzhaoAwards(1001, conditions, 500));
});

test('all 168 floors preview six known guards per team with actual independent power and rising levels', t => {
  const f = fixture(t);
  for (let day = 1; day <= 7; day++) {
    let previous = 0;
    for (let floor = 1; floor <= 24; floor++) {
      const r = f.call(11152, { floor_id: day * 1000 + floor }); assert.equal(r.res, 1); assert.equal(r.enemy_index_list.length, 2);
      assert.deepEqual(r.award, mingzhaoAwards(day * 1000 + floor, 0, 500).map(a => ({ base_id: a.base_id, quantity: a.num })));
      for (const [index, enemy] of r.enemy_index_list.entries()) {
        assert.equal(enemy.enemy_list.length, 6); assert.ok(enemy.fc > previous);
        for (const hero of enemy.enemy_list) {
          assert.ok(data.record('hero_data', 'heroBase', hero.base_id)); assert.equal(hero.lev, 100 + (floor - 1) * 8 + index * 5);
          assert.ok(hero.star >= 6 && hero.star <= 9); if (floor === 1) assert.equal(hero.star, 6); if (floor === 24) assert.equal(hero.star, 9);
        }
        assert.equal(enemy.fc, enemy.enemy_list.reduce((sum: number, h: any) => sum + heroFightCapacity(data, { ...h, wake_lev: h.weak_lev }, data.record('hero_data', 'heroBase', h.base_id)), 0));
      }
      previous = r.enemy_index_list[0].fc;
    }
  }
  const before = f.call(11152, { floor_id: 1001 }).enemy_index_list;
  for (const h of getHeroes(f.p).heroes) h.lev = 330;
  f.p.markDirty('hero'); f.p.flush(true); assert.deepEqual(f.call(11152, { floor_id: 1001 }).enemy_index_list, before);
});

test('actual victory grants configured condition-adjusted fruit, round score and credential experience durably', t => {
  const f = fixture(t), r = f.call(11151, { floor_id: 1001 }); assert.equal(r.is_all_win, 1);
  assert.ok(r.round > 0); assert.ok(r.round_score > 0); assert.ok(r.score > 1);
  const fruit = r.award.find((a: any) => a.base_id === 88); assert.ok(fruit.quantity >= 225);
  assert.equal(fruit.quantity, mingzhaoAwards(1001, r.cond_num, 500)[0].num);
  assert.equal(r.score, mingzhaoScore(1001, r.cond_num, r.round, 500).total);
  assert.equal(getByLabel(f.cold(), 'nether_fruit'), fruit.quantity);
  assert.equal(getMingzhaoSave(f.cold()).zlExp, 1); assert.ok(f.packets.some(p => p.cmd === 20920 && p.data.exp === 1));
  const before = structuredClone(getMingzhaoSave(f.p)); assert.equal(f.call(11151, { floor_id: 1001 }).res, 0);
  assert.deepEqual(getMingzhaoSave(f.cold()), before); assert.equal(getByLabel(f.cold(), 'nether_fruit'), fruit.quantity);
});

test('three real wins unlock the next credential step; losing cannot supply drops, points or experience', t => {
  const f = fixture(t); let fruits = 0;
  for (let floor = 1; floor <= 3; floor++) {
    if (floor === 3) assert.equal(f.call(11153).res, 1);
    const r = f.call(11151, { floor_id: 1000 + floor }); assert.equal(r.is_all_win, 1, JSON.stringify({ floor, res: r.res, msg: r.msg, wins: r.index_list?.map((b: any) => b.is_win) })); fruits += r.award.find((a: any) => a.base_id === 88).quantity;
  }
  assert.equal(getMingzhaoSave(f.cold()).zlExp, 3); assert.equal(f.call(20922, { exp: 3 }).res, 1);
  assert.equal(getByLabel(f.cold(), 'nether_fruit'), fruits + 300); assert.equal(f.call(20922, { exp: 3 }).res, 0);
  const weak = fixture(t, true), result = weak.call(11151, { floor_id: 1024 }); assert.equal(result.is_all_win, 0);
  assert.equal(result.score, 0); assert.equal(result.round_score, 0); assert.deepEqual(result.award, []);
  assert.equal(getMingzhaoSave(weak.cold()).zlExp, 0); assert.equal(getByLabel(weak.cold(), 'nether_fruit'), 0);
});

test('partial victory persistence rolls back drops, points, experience and attempt as one transaction', t => {
  const f = fixture(t), before = structuredClone(getMingzhaoSave(f.p)), write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); throw Error('partial playable victory'); };
  assert.equal(f.call(11151, { floor_id: 1001 }).res, 0); assert.equal(f.packets.length, 1);
  assert.deepEqual(getMingzhaoSave(f.p), before); assert.deepEqual(getMingzhaoSave(f.cold()), before); assert.equal(getByLabel(f.cold(), 'nether_fruit'), 0);
  f.repo.saveModule = write; assert.equal(f.call(11151, { floor_id: 1001 }).is_all_win, 1); assert.ok(getByLabel(f.cold(), 'nether_fruit') >= 225);
});

test('credential experience caps at its configured last step without losing normal victory rewards', t => {
  const f = fixture(t), s = getMingzhaoSave(f.p); s.zlExp = 90; f.p.markDirty('mingzhao'); f.p.flush(true);
  assert.equal(f.call(11151, { floor_id: 1001 }).is_all_win, 1); assert.equal(getMingzhaoSave(f.cold()).zlExp, 90); assert.ok(getByLabel(f.cold(), 'nether_fruit') > 0);
});

test('a newly unlocked level-175 nine-star roster can genuinely win the local first floor', t => {
  const f = fixture(t); f.p.updateRole({ lev: 175 }); for (const hero of getHeroes(f.p).heroes) hero.lev = 175;
  f.p.markDirty('hero'); f.p.flush(true); assert.equal(f.call(11151, { floor_id: 1001 }).is_all_win, 1);
});

test('each day opens its own category while an off-day battle cannot spend or earn anything', t => {
  const f = fixture(t); f.world.now = () => Date.parse('2026-10-20T12:00:00+08:00') / 1000;
  assert.equal(f.call(11150).cur_id, 2001); const before = structuredClone(getMingzhaoSave(f.p));
  assert.equal(f.call(11151, { floor_id: 1001 }).res, 0); assert.deepEqual(getMingzhaoSave(f.cold()), before);
  assert.equal(getByLabel(f.cold(), 'nether_fruit'), 0); assert.equal(f.call(11151, { floor_id: 2001 }).res, 1);
});

test('next difficulty requires a true prior clear and category unlocks survive weekly score reset', t => {
  const f = fixture(t); assert.equal(f.call(11151, { floor_id: 1002 }).res, 0);
  assert.equal(getMingzhaoSave(f.cold()).fightTimes, 2); assert.equal(f.call(11151, { floor_id: 1001 }).is_all_win, 1);
  const currentWeek = getMingzhaoSave(f.p).weekStart; f.world.now = () => currentWeek + 7 * 86400 + 12 * 3600;
  const panel = f.call(11150); assert.equal(panel.week_score, 0); assert.equal(panel.cur_id, 1002);
  assert.equal(getMingzhaoSave(f.cold()).floors['1001'], 1); assert.equal(f.call(11151, { floor_id: 1003 }).res, 0);
  assert.equal(f.call(11151, { floor_id: 1002 }).is_all_win, 1);
});

test('settlement formation metadata retains each owned hero stage, awakening and real faction in its own zone', t => {
  const f = fixture(t); f.p.updateRole({ zone_id: 23 });
  for (const h of getHeroes(f.p).heroes) { h.stage = h.id % 7; h.wake_lev = h.id % 2; }
  f.p.markDirty('hero'); f.p.flush(true);
  const r = f.call(11151, { floor_id: 1001 }); assert.equal(r.res, 1);
  for (const [index, team] of r.index_list.entries()) {
    assert.equal(team.s_zone_id, 23); assert.equal(team.t_zone_id, 23);
    for (const slot of team.s_hero_list) {
      const h = getHeroes(f.p).heroes.find(h => h.id === slot.pos + index * 6)!;
      assert.equal(slot.stage, h.stage); assert.equal(slot.weak_lev, h.wake_lev);
      assert.equal(slot.realm, data.record<any>('hero_data', 'heroBase', h.base_id).realm);
    }
    assert.ok(team.t_hero_list.every((h: any) => h.realm === data.record<any>('hero_data', 'heroBase', h.base_id).realm));
  }
});
