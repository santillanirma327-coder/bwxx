import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { DungeonModule, getDungeonSave } from '../src/game/modules/dungeon.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { getWallet } from '../src/game/services/wallet.ts';
import { getBag } from '../src/game/services/item.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { FormationModule, getFormation } from '../src/game/modules/formation.ts';
import { World } from '../src/game/world.ts';
import { RankModule } from '../src/game/modules/rank.ts';
import { clearedEndlessFloors } from '../src/game/services/progress.ts';
import { DailyTaskModule, getDailyTaskSave, DAILY_TASK } from '../src/game/modules/dailyTask.ts';

const data = new GameData('data/config');

test('trial wave 901 preserves the actual awakened enemy configuration in its playable report', () => {
  const f = fixture(900);
  try {
    f.call(11031, { buff_id: 0 });
    assert.equal(f.last(11031).res, 1);
    assert.equal(f.last(11031).ids[0].id, 901);
    f.call(11034, { id: 901 });
    assert.equal(f.last(11034).res, 1);
    const enemies = f.last(14002).role_list[1].hero_list;
    assert.equal(enemies.length, 6);
    assert.deepEqual(enemies.map((h: any) => [h.pos, h.wake_lev]), [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1]]);
    assert.ok(enemies.every((h: any) => h.hp_max > 0 && h.atk > 0));
  } finally { f.db.close(); }
});
function fixture(cleared = 0) {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'Tower settlement', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Tower settlement',
    career: 0, sex: 1, realm: 0, lev: 200, gold: 1000 }));
  player.set('hero', { heroes: [createHero(101010, 1, 600, 1), createHero(201010, 2, 600, 1)], next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '1': 1, '2': 2 } });
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => Date.parse('2026-10-22T15:59:59Z')/1000,
    log: { info() {}, error() {}, warn() {} }, getOnline() { return null; }, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>();
  new DungeonModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new FormationModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const dungeon = getDungeonSave(player, world.now());
  dungeon.trial = {best: cleared, start: 1, next: cleared + 1, status: cleared ? 2 : 1, passed: Array.from({length:cleared},(_,i)=>i+1)};
  player.markDirty('dungeon'); getWallet(player); getBag(player);
  assert.equal(player.flush(true), true);
  const snapshot = (p = player) => structuredClone({ wallet: getWallet(p), bag: getBag(p), dungeon: getDungeonSave(p),
    daily: p.get('dailyTask', () => ({})) });
  const call = (cmd: number, value: Record<string, unknown> = {}) => {
    packets.length = 0; handlers.get(cmd)({ cmd, data: value, world, session });
  };
  const last = (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data;
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  const inject = (at = 2) => {
    const save = repo.saveModule.bind(repo); let writes = 0;
    repo.saveModule = (rid, module, value) => { save(rid, module, value); if (++writes === at) throw new Error('injected partial tower write'); };
    return { writes: () => writes, restore: () => { repo.saveModule = save; } };
  };
  return { db, repo, player, world, session, packets, call, last, snapshot, reload, inject };
}

test('trial team is separate from main team and stays locked across waves and relogin until quit', () => {
  const f = fixture();
  try {
    f.call(14010, { type: 7, sign: 0, list: [{ pos: 3, id: 1 }, { pos: 6, id: 2 }] });
    assert.equal(f.last(14010).res, 1);
    assert.deepEqual(getFormation(f.player).pos, { '1': 1, '2': 2 });
    assert.deepEqual(getFormation(f.reload()).trial, { '3': 1, '6': 2 });
    f.call(11033); assert.deepEqual(f.last(11033).hero_list.map((h: any) => h.id), [1, 2]);
    f.call(11031, { buff_id: 10001 }); assert.equal(f.last(11031).is_win, 1);
    const locked = structuredClone(getDungeonSave(f.player).endlessRun!);
    assert.deepEqual(locked.positions, { '3': 1, '6': 2 });
    assert.ok(locked.hpMax!['1'] > 0);
    f.call(14010, { type: 7, sign: 0, list: [{ pos: 1, id: 1 }] });
    assert.equal(f.last(14010).res, 0); assert.match(f.last(14010).msg, /锁定/);
    assert.deepEqual(getDungeonSave(f.player).endlessRun, locked);
    f.call(14010, { type: 1, sign: 0, list: [{ pos: 2, id: 2 }] }); assert.equal(f.last(14010).res, 1);
    f.call(14012, { type: 7, sign: 0 });
    assert.deepEqual(f.last(14012).pos_list, [{ pos: 3, id: 1 }, { pos: 6, id: 2 }]);
    const hp = f.last(14012).hp_list.find((h: any) => h.id === 1);
    assert.equal(hp.rid, f.player.rid);
    assert.equal(hp.hp, Math.max(1, Math.round(locked.hp['1'] / locked.hpMax!['1'] * 10000)));
    f.session.player = f.reload();
    f.call(14010, { type: 7, sign: 0, list: [{ pos: 2, id: 2 }] }); assert.equal(f.last(14010).res, 0);
    f.call(11031, { buff_id: 10004 }); assert.equal(f.last(11031).is_win, 1);
    f.call(11034, { id: 6 });
    assert.deepEqual(f.last(14002).role_list[0].hero_list.map((h: any) => [h.id, h.pos]), [[1, 3], [2, 6]]);
    f.call(11035); assert.equal(f.last(11035).res, 1);
    f.call(14010, { type: 7, sign: 0, list: [{ pos: 2, id: 2 }] }); assert.equal(f.last(14010).res, 1);
    assert.deepEqual(getFormation(f.reload()).pos, { '2': 2 });
    assert.deepEqual(getFormation(f.reload()).trial, { '2': 2 });
  } finally { f.db.close(); }
});

test('trial clears do not unlock normal floors, VIP normal-floor progress or normal daily tasks; rankings stay independent', () => {
  const f = fixture();
  try {
    const daily = new DailyTaskModule(); daily.register({on(){}}); daily.onEnter({world:f.world,session:f.session} as any);
    f.player.flush(true);
    f.call(11031, { buff_id: 10001 }); assert.equal(f.last(11031).is_win, 1);
    const save = getDungeonSave(f.player);
    assert.deepEqual(save.his, {}); assert.deepEqual(save.todayPass, {});
    assert.equal(save.trial.best, 5); assert.equal(clearedEndlessFloors(f.player), 0);
    assert.equal(getDailyTaskSave(f.player).tasks[String(DAILY_TASK.endless)], undefined);
    assert.equal(getDailyTaskSave(f.player).tasks[String(DAILY_TASK.guardJingzhou)].progress, 1);
    f.call(11004, { type: 1 }); assert.deepEqual(f.last(11004).his_list, []);
    const runtime = new World(f.world.deps);
    f.world.rankEntries = runtime.rankEntries.bind(runtime);
    const rank = new RankModule(), handlers = new Map<number, any>();
    rank.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
    const query = (type: number) => { f.packets.length = 0; handlers.get(15001)({ world: f.world, session: f.session, data: { type } }); return f.last(15001); };
    assert.equal(query(4).total, 0); assert.equal(query(5).self_val1, 5);
    f.call(11001, { dungeon_id: 1010001 }); assert.equal(f.last(11001).res, 1);
    assert.equal(save.trial.best, 5); assert.equal(save.trial.next, 6);
    assert.equal(clearedEndlessFloors(f.player), 1);
    runtime.invalidateRank(); assert.equal(query(4).self_val1, 1); assert.equal(query(5).self_val1, 5);
  } finally { f.db.close(); }
});

test('trial state is ready/fighting/ended regardless of sign; restart retains daily award ledger and grants no duplicate', () => {
  const f = fixture();
  try {
    for (const sign of [0, 1]) { f.call(11030, { sign }); assert.equal(f.last(11030).status, 1); }
    f.call(11031, { buff_id: 10001 }); assert.equal(f.last(11031).is_win, 1);
    assert.equal(f.last(11030).status, 2); assert.equal(f.last(11030).today_max_count, 5);
    assert.deepEqual(f.last(11030).today_pass_ids.map((r: any) => r.id), [1,2,3,4,5]);
    const wallet = structuredClone(getWallet(f.player)), bag = structuredClone(getBag(f.player));
    f.call(11035); assert.equal(f.last(11030).status, 3);
    f.session.player = f.reload(); f.call(11030, { sign: 1 }); assert.equal(f.last(11030).status, 3);
    f.call(11033); assert.equal(f.last(11033).enter_id, 1);
    assert.ok(f.last(11033).hero_list.every((h: any) => h.hp === h.hp_max));
    f.call(11031, { buff_id: 10001 }); assert.equal(f.last(11031).is_win, 1);
    assert.deepEqual(getWallet(f.session.player), wallet); assert.deepEqual(getBag(f.session.player), bag);
    assert.equal(f.last(17021), undefined); assert.equal(f.last(11030).today_max_count, 5);
    assert.deepEqual(getDungeonSave(f.reload()).trial.passed, [1,2,3,4,5]);
  } finally { f.db.close(); }
});

test('four cleared trial stages do not light or unlock the fifth-stage first-clear reward', () => {
  const f = fixture(4);
  try {
    f.call(11030, {sign: 1}); assert.equal(f.last(11030).max_id, 4);
    f.call(11032, {id: 5}); assert.equal(f.last(11032).res, 0);
    assert.equal(f.last(17021), undefined); assert.deepEqual(getDungeonSave(f.player).endlessAward, []);
  } finally { f.db.close(); }
});

test('Shanghai midnight resets at best minus ten, clears frozen team and old replay, never resets on rollback or pure reads', () => {
  const f = fixture(15);
  try {
    f.call(11031, { buff_id: 0 }); assert.equal(f.last(11031).is_win, 1);
    f.call(11034, { id: 16 }); assert.equal(f.last(11034).res, 1);
    f.world.now = () => Date.parse('2026-10-22T16:00:00Z')/1000;
    f.call(11030, { sign: 1 }); const panel = f.last(11030);
    assert.equal(panel.status, 1); assert.equal(panel.start_id, 10); assert.equal(panel.max_id, 20);
    assert.equal(panel.today_max_count, 0); assert.deepEqual(panel.today_pass_ids, []);
    assert.equal(getDungeonSave(f.player).endlessRun, undefined);
    f.call(11034, { id: 16 }); assert.equal(f.last(11034).res, 0);
    f.call(14010, { type: 7, sign: 0, list: [{ pos: 6, id: 1 }] }); assert.equal(f.last(14010).res, 1);
    f.call(11031, { buff_id: 0 }); assert.equal(f.last(11031).is_win, 1);
    assert.deepEqual(f.last(11031).ids.map((r: any) => r.id), [10,11,12,13,14]);
    const after = structuredClone(getDungeonSave(f.player));
    f.world.now = () => Date.parse('2026-10-22T15:59:59Z')/1000;
    f.call(11030, { sign: 1 }); assert.equal(f.last(11030).status, 2);
    assert.deepEqual(getDungeonSave(f.player), after);
    assert.deepEqual(getDungeonSave(f.reload()), after);
  } finally { f.db.close(); }
});

test('trial defeat is durably ended and unlocks the team without advancing either game', () => {
  const f = fixture();
  try {
    f.player.set('hero', { heroes: [createHero(101010, 1, 1, 1)], next_id: 2, max_num: 100, buy_count: 0 });
    f.player.set('formation', { pos: { '1': 1 } });
    getDungeonSave(f.player).endlessRun = {buffId: 0, buffUntil: 0, hp: {'1': 1}};
    f.call(11031, { buff_id: 0 }); assert.equal(f.last(11031).is_win, 0);
    assert.equal(f.last(11030).status, 3); assert.equal(getDungeonSave(f.reload()).trial.best, 0);
    assert.deepEqual(getDungeonSave(f.reload()).his, {});
    assert.equal(getDungeonSave(f.reload()).endlessRun?.positions, undefined);
    f.call(14010, { type: 7, sign: 0, list: [{ pos: 6, id: 1 }] }); assert.equal(f.last(14010).res, 1);
  } finally { f.db.close(); }
});

test('trial enemies come from trial data even when normal dungeon config is absent', () => {
  const f = fixture();
  try {
    const altered = new GameData('data/config');
    const base = altered.sheet<any>('dungeon_data', 'baseConfig'); for (const key of Object.keys(base)) delete base[key];
    f.world.deps.data = altered;
    f.call(11031, { buff_id: 0 }); assert.equal(f.last(11031).res, 1);
    f.call(11034, { id: 1 }); assert.equal(f.last(11034).res, 1);
    assert.deepEqual(f.last(14002).role_list[1].hero_list.map((h: any) => h.base_id), [105100,105110,105010,305020,305040,305070]);
    assert.ok(f.last(14002).role_list[1].hero_list.every((h: any) => h.lev === 25 && h.star === 5));
  } finally { f.db.close(); }
});

test('legacy mixed history migrates once without revoking progress or letting already cleared stages award again today', () => {
  const f = fixture();
  try {
    const legacy: any = getDungeonSave(f.player); delete legacy.trial;
    legacy.day = '2026-10-22';
    for (let i=1;i<=15;i++) legacy.his[1010000+i] = {dungeon_id:1010000+i,count:1,first_time:1,is_pass_award:1};
    legacy.endlessAward = [5,10];
    f.player.markDirty('dungeon'); f.player.flush(true);
    const migrated = getDungeonSave(f.player, f.world.now());
    assert.equal(migrated.trial.best, 15); assert.equal(migrated.trial.start, 5);
    assert.equal(clearedEndlessFloors(f.player), 15); assert.deepEqual(migrated.endlessAward, [5,10]);
    f.player.flush(true); const before = structuredClone(getWallet(f.player));
    f.call(11031, { buff_id: 0 }); assert.equal(f.last(11031).res, 1);
    assert.deepEqual(getWallet(f.player), before); assert.equal(migrated.trial.best, 15);
    migrated.his['1010020'] = {dungeon_id:1010020,count:1,first_time:1,is_pass_award:1};
    assert.equal(getDungeonSave(f.player).trial.best, 15, 'migration cannot repeat after independent progress exists');
  } finally { f.db.close(); }
});

test('trial formation write failure preserves both teams and empty trial cannot silently auto-fill a hero', () => {
  const f = fixture();
  try {
    const before = structuredClone(getFormation(f.player)), fault = f.inject(1);
    f.call(14010, { type: 7, sign: 0, list: [{ pos: 6, id: 2 }] });
    assert.equal(fault.writes(), 1); assert.equal(f.last(14010).res, 0);
    assert.deepEqual(getFormation(f.player), before); assert.deepEqual(getFormation(f.reload()), before);
    fault.restore(); f.call(14010, { type: 7, sign: 0, list: [] }); assert.equal(f.last(14010).res, 1);
    f.call(11031, { buff_id: 10001 }); assert.equal(f.last(11031).res, 0); assert.equal(f.last(17021), undefined);
    assert.equal(Object.keys(getDungeonSave(f.player).his).length, 0);
  } finally { f.db.close(); }
});

test('tower challenge commits five clears, rewards and inherited life together; failed writes publish no replay', () => {
  const f = fixture();
  try {
    const before = f.snapshot(), fault = f.inject();
    f.call(11031, { buff_id: 10001 });
    assert.equal(fault.writes(), 2); assert.equal(f.last(11031).res, 0);
    assert.equal(f.last(17021), undefined); assert.equal(f.last(14002), undefined);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
    f.call(11034, { id: 1 }); assert.equal(f.last(11034).res, 0); assert.equal(f.last(14002), undefined);
    fault.restore(); f.call(11031, { buff_id: 10001 });
    assert.equal(f.last(11031).res, 1); assert.equal(f.last(11031).is_win, 1);
    assert.deepEqual(f.last(11031).ids.map((r: any) => r.id), [1, 2, 3, 4, 5]);
    assert.ok(f.last(17021)); const after = f.snapshot(); assert.notDeepEqual(after.wallet, before.wallet);
    assert.deepEqual(f.snapshot(f.reload()), after);
    for (let i = 1; i <= 5; i++) {
      assert.ok(after.dungeon.trial.passed.includes(i));
      assert.equal(after.dungeon.his[String(1010000 + i)], undefined);
      f.call(11034, { id: i }); assert.equal(f.last(11034).res, 1);
      assert.equal(f.last(14002).type, 5); assert.equal(f.last(14002).result, 1);
    }
    assert.deepEqual(f.snapshot(), after, 'reading per-stage reports cannot award again');
    f.call(11034, { id: 6 }); assert.equal(f.last(11034).res, 0);
  } finally { f.db.close(); }
});

test('tower first-clear reward rolls back its marker and resources, then persists exactly once without panel prefetch', () => {
  const f = fixture(5);
  try {
    const before = f.snapshot(), fault = f.inject();
    f.call(11032, { id: 5 }); assert.equal(fault.writes(), 2); assert.equal(f.last(11032).res, 0);
    assert.equal(f.last(17021), undefined); assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
    fault.restore(); f.call(11032, { id: 5 }); assert.equal(f.last(11032).res, 1);
    const after = f.snapshot(); assert.deepEqual(after.dungeon.endlessAward, [5]); assert.notDeepEqual(after, before);
    assert.deepEqual(f.snapshot(f.reload()), after);
    f.call(11032, { id: 5 }); assert.equal(f.last(11032).res, 0); assert.equal(f.last(17021), undefined);
    assert.deepEqual(f.snapshot(), after);
  } finally { f.db.close(); }
});

test('tower quit cannot discard replays or reset saved life until its reset is durable', () => {
  const f = fixture();
  try {
    f.call(11031, { buff_id: 10001 }); assert.equal(f.last(11031).res, 1);
    const before = f.snapshot(), fault = f.inject(1);
    f.call(11035); assert.equal(fault.writes(), 1); assert.equal(f.last(11035).res, 0); assert.equal(f.last(11030), undefined);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
    f.call(11034, { id: 5 }); assert.equal(f.last(11034).res, 1); assert.ok(f.last(14002));
    fault.restore(); f.call(11035); assert.equal(f.last(11035).res, 1);
    assert.deepEqual(getDungeonSave(f.player).endlessRun, { buffId: 0, buffUntil: 0, hp: {} });
    assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    f.call(11034, { id: 5 }); assert.equal(f.last(11034).res, 0); assert.equal(f.last(14002), undefined);
  } finally { f.db.close(); }
});

test('tower rejects unoffered bonuses without progressing or granting anything', () => {
  const f = fixture();
  try {
    f.call(11033); assert.deepEqual(f.last(11033).buff_list.map((r: any) => r.id), [10001, 10002, 10003]);
    const before = f.snapshot();
    for (const id of [10007, 10010, -1, 10001.5, NaN]) {
      f.call(11031, { buff_id: id }); assert.equal(f.last(11031).res, 0); assert.equal(f.last(17021), undefined);
      assert.deepEqual(f.snapshot(), before);
    }
  } finally { f.db.close(); }
});

test('tower rejects an incomplete wave before changing life, team, progress or rewards', () => {
  for (const missing of ['middle-unit', 'middle-hero', 'middle-trial']) {
    const f = fixture();
    try {
      const altered = new GameData('data/config');
      const base = altered.sheet<any>('trial_data', '2');
      if (missing === 'middle-unit') base['3'] = { ...base['3'], unit_id: 999999999 };
      if (missing === 'middle-hero') {
        const uid = Number(base['3'].unit_id);
        for (const [key, row] of Object.entries(altered.sheet<any>('unit_data', 'hero'))) {
          if (Number(row.id) === uid) altered.sheet<any>('unit_data', 'hero')[key] = { ...row, hero_base_id: 999999999 };
        }
      }
      if (missing === 'middle-trial') delete altered.sheet<any>('trial_data', '2')['3'];
      f.world.deps.data = altered;
      const before = f.snapshot();
      f.call(11031, { buff_id: 10001 });
      assert.equal(f.last(11031).res, 0, missing);
      assert.match(f.last(11031).msg, /配置缺失/, missing);
      assert.deepEqual(f.last(11031).ids, [], missing);
      assert.equal(f.last(14002), undefined); assert.equal(f.last(17021), undefined);
      assert.deepEqual(f.snapshot(), before, missing); assert.deepEqual(f.snapshot(f.reload()), before, missing);
      f.call(11034, { id: 1 }); assert.equal(f.last(11034).res, 0); assert.equal(f.last(14002), undefined);
      f.world.deps.data = data;
      f.call(11031, { buff_id: 10001 }); assert.equal(f.last(11031).res, 1, missing);
      assert.deepEqual(f.last(11031).ids.map((r: any) => r.id), [1, 2, 3, 4, 5], missing);
    } finally { f.db.close(); }
  }
});

test('tower new-wave recovery is applied once to inherited living life; reentry and a later zero bonus do not reuse it', () => {
  for (const reuse of [false, true]) {
    const f = fixture(10);
    try {
      const units = ourUnits({ world: f.world, session: f.session } as any, f.player);
      const initial = Math.round(units[0].hp_max * .5);
      const save = getDungeonSave(f.player);
      save.endlessRun = { buffId: reuse ? 10007 : 10006, buffUntil: reuse ? 15 : 10, hp: { '1': initial, '2': 0 } };
      f.player.markDirty('dungeon'); f.player.flush(true);
      f.call(11033); assert.equal(f.last(11033).hero_list[0].hp, initial);
      f.call(11031, { buff_id: 10007 }); assert.equal(f.last(11031).res, 1);
      f.call(11034, { id: 11 }); const heroes = f.last(14002).role_list[0].hero_list;
      assert.equal(heroes[0].hp_max, units[0].hp_max);
      assert.equal(heroes[0].hp, initial + (reuse ? 0 : Math.round(units[0].hp_max * .1)));
      assert.equal(heroes[1].hp, 0);
      assert.ok(getDungeonSave(f.player).trial.passed.includes(15));
      f.call(11031, { buff_id: 0 }); assert.equal(f.last(11031).res, 1); assert.equal(f.last(11031).buff_id, 0);
      assert.equal(getDungeonSave(f.player).endlessRun!.buffId, 0);
      assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    } finally { f.db.close(); }
  }
});
