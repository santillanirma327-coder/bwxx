import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HangupModule, getHangup } from '../src/game/modules/hangup.ts';
import { DailyTaskModule, getDailyTaskSave } from '../src/game/modules/dailyTask.ts';
import { getRoleSave } from '../src/game/modules/role.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { getWallet, addRes } from '../src/game/services/wallet.ts';
import { getBag } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { getRechargeSave, PRIVILEGE } from '../src/game/modules/recharge.ts';
import fs from 'node:fs';
import { encodeFrame } from '../src/net/codec.ts';

function fixture() {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'hangup-economy', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Hangup', career: 0, sex: 1, realm: 0, lev: 1, gold: 0 });
  const player = new Player(repo, row);
  const data = new GameData('data/config');
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    log: { info() {}, error() {}, warn() {} }, getOnline() { return session; }, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>();
  for (const module of [new HangupModule(), new DailyTaskModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  player.set('hero', { heroes: [createHero(101010, 1, 600, 1)], next_id: 2, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '2': 1 } });
  addRes(player, RES_ATTR.gold, 10000);
  getHangup(player).last_time = world.now();
  getDailyTaskSave(player);
  getRoleSave(player);
  getBag(player);
  handlers.get(30501)({ cmd: 30501, data: {}, world, session });
  assert.equal(player.flush(true), true);
  const snapshot = (p = player) => structuredClone({ row: p.row, role: getRoleSave(p), wallet: getWallet(p),
    bag: getBag(p), hangup: getHangup(p), daily: getDailyTaskSave(p) });
  const call = (cmd: number, value: Record<string, unknown> = {}) => {
    packets.length = 0;
    handlers.get(cmd)({ cmd, data: value, world, session });
  };
  return { db, repo, player, world, call, snapshot, packets, last: (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data };
}

for (const scenario of [
  { name: 'mainline reward and record', cmd: 14102, prepare(f: ReturnType<typeof fixture>) {} },
  { name: 'hangup claim and role level', cmd: 14103, prepare(f: ReturnType<typeof fixture>) { getHangup(f.player).last_time -= 120 * 60; } },
  { name: 'free fast battle and daily task', cmd: 14105, prepare(f: ReturnType<typeof fixture>) {} },
  { name: 'paid fast battle and daily task', cmd: 14105, prepare(f: ReturnType<typeof fixture>) { getHangup(f.player).free_used = 1; } },
  { name: 'milestone reward and marker', cmd: 14104, value: { id: 5 }, prepare(f: ReturnType<typeof fixture>) { getHangup(f.player).cur_id = 6; } },
]) {
  test(`${scenario.name}: partial write failure restores state; retry persists immediately`, () => {
    const f = fixture();
    try {
      scenario.prepare(f);
      f.player.markDirty('hangup');
      assert.equal(f.player.flush(true), true);
      const before = f.snapshot();
      const save = f.repo.saveModule.bind(f.repo);
      let writes = 0;
      f.repo.saveModule = (rid, module, value) => {
        save(rid, module, value);
        if (++writes === 2) throw new Error('injected failure after partial write');
      };
      f.call(scenario.cmd, scenario.value);
      assert.equal(writes, 2, 'must reach the transaction writes');
      assert.equal(f.last(scenario.cmd).res, 0);
      for (const cmd of [14002, 17021, 12075, 30502, 14106]) assert.equal(f.last(cmd), undefined, `failed operation cannot push ${cmd}`);
      assert.deepEqual(f.snapshot(), before);
      assert.deepEqual(f.snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), before);
      assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 0);
      f.repo.saveModule = save;
      f.call(scenario.cmd, scenario.value);
      assert.equal(f.last(scenario.cmd).res, 1);
      const after = f.snapshot();
      assert.notDeepEqual(after, before);
      assert.deepEqual(f.snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), after);
      if (scenario.cmd === 14102) {
        assert.equal(f.packets.filter(p => p.cmd === 14102).length, 1, 'one acceptance response per challenge');
        assert.equal(f.last(14002).result, 1);
        assert.equal(after.hangup.cur_id, 2);
        assert.ok(after.hangup.last_record_id! > 0);
        assert.deepEqual(f.repo.getBattleRecord(1, after.hangup.last_record_id!)?.round_list, f.last(14002).round_list);
      } else if (scenario.cmd === 14103) {
        assert.ok(after.row.lev > before.row.lev, 'exercise role SQL update inside transaction');
        assert.equal(f.last(12075).new_lev, after.row.lev);
        f.call(14103);
        assert.equal(f.last(14103).res, 0);
        assert.deepEqual(f.snapshot(), after);
      } else if (scenario.cmd === 14105) {
        assert.equal(after.daily.tasks['5'].progress, 1);
        assert.equal(f.last(30502).progress, 1);
        assert.equal(after.hangup.last_time, before.hangup.last_time);
        assert.equal(after.wallet.res[RES_ATTR.hero_exp] - (before.wallet.res[RES_ATTR.hero_exp] ?? 0), 3000);
        assert.equal(after.wallet.res[RES_ATTR.travel] - (before.wallet.res[RES_ATTR.travel] ?? 0), 1200);
        assert.equal(f.last(14106).res, 7200);
        assert.equal(f.last(14106).type, 2);
        assert.equal(after.wallet.res[RES_ATTR.gold], before.wallet.res[RES_ATTR.gold] - (before.hangup.free_used >= 1 ? 50 : 0));
      } else {
        assert.ok(after.hangup.reward_ids.includes(5));
        f.call(14104, { id: 5 });
        assert.equal(f.last(14104).res, 0);
        assert.deepEqual(f.snapshot(), after);
      }
    } finally { f.db.close(); }
  });
}

test('mainline record insert failure rolls back rewards and permits retry', () => {
  const f = fixture();
  try {
    const before = f.snapshot();
    const insert = f.repo.insertBattleRecord.bind(f.repo);
    f.repo.insertBattleRecord = (...args) => { insert(...args); throw new Error('injected failure after record insert'); };
    f.call(14102);
    assert.equal(f.last(14102).res, 0);
    assert.equal(f.last(14002), undefined);
    assert.equal(f.last(17021), undefined);
    assert.deepEqual(f.snapshot(), before);
    assert.equal(f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM battle_record')!.n, 0);
    f.repo.insertBattleRecord = insert;
    f.call(14102);
    assert.equal(f.last(14102).res, 1);
    assert.equal(getHangup(f.player).cur_id, 2);
  } finally { f.db.close(); }
});

test('configured clear rewards grant actual role experience once and chapter activation cannot rewind', () => {
  const f = fixture();
  try {
    f.call(14104, { id: 1 });
    assert.equal(f.last(14104).res, 0, 'uncleared current stage is not a claimable milestone');
    f.call(14102);
    assert.equal(f.last(14102).res, 1);
    assert.equal(f.player.lev, 2);
    assert.equal(getRoleSave(f.player).exp, 80, 'configured 200 experience minus level 1 threshold 120');
    assert.equal(getWallet(f.player).res[RES_ATTR.exp] ?? 0, 0, 'no unused wallet experience');
    assert.equal(getWallet(f.player).res[RES_ATTR.coin], 2000);
    assert.equal(getWallet(f.player).res[RES_ATTR.hero_exp], 10);
    assert.equal(getWallet(f.player).res[RES_ATTR.travel], 100);
    f.call(14104, { id: 1 });
    assert.equal(f.last(14104).res, 1);
    const before = f.snapshot();
    f.call(14108, { chapter_id: 1 });
    assert.equal(f.last(14108).next_id, 2);
    assert.deepEqual(f.snapshot(), before);
    f.call(14108, { chapter_id: 2 });
    assert.equal(f.last(14108).res, 0);
    assert.deepEqual(f.snapshot(), before);
    f.call(14102);
    assert.equal(getHangup(f.player).cur_id, 3);
    assert.equal(getRoleSave(f.player).exp, 280);
    assert.equal(getWallet(f.player).res[RES_ATTR.coin] - before.wallet.res[RES_ATTR.coin], 400);
    assert.equal(getWallet(f.player).res[RES_ATTR.hero_exp] - before.wallet.res[RES_ATTR.hero_exp], 500);
    assert.deepEqual(f.snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), f.snapshot());
  } finally { f.db.close(); }
});

test('quick battle pays current-stage rewards immediately despite a full offline timer; capped travel is reported honestly', () => {
  const f = fixture();
  try {
    const save = getHangup(f.player);
    save.cur_id = 3; // stage 3 hero experience differs from stage 2
    save.last_time -= 720 * 60;
    addRes(f.player, RES_ATTR.travel, 21900);
    f.player.markDirty('hangup');
    f.player.flush(true);
    const time = save.last_time;
    f.call(14105);
    assert.equal(f.last(14105).res, 1);
    assert.equal(getWallet(f.player).res[RES_ATTR.hero_exp], 4200);
    assert.equal(getWallet(f.player).res[RES_ATTR.travel], 22000);
    assert.equal(getHangup(f.player).last_time, time);
    assert.equal(f.last(14106).list.find((r: any) => r.base_id === 14).num, 100);
    f.call(14103);
    assert.equal(f.last(14103).res, 1);
    assert.equal(getWallet(f.player).res[RES_ATTR.hero_exp], 4200 + 35 * 720);
    assert.equal(f.last(14106).type, 1);
    assert.equal(f.last(14106).res, 720 * 60);
    assert.equal(f.last(14106).list.some((r: any) => r.base_id === 14), false);
  } finally { f.db.close(); }
});

test('quick battle quota resets at Shanghai midnight with read-only preview and atomic failed retry', () => {
  const f = fixture();
  try {
    let now = Date.parse('2026-10-17T15:59:59Z') / 1000;
    f.world.now = () => now;
    Object.assign(getHangup(f.player), { free_used: 5, buy_used: 20, fast_day: '2026-10-17' });
    f.player.markDirty('hangup');
    f.player.flush(true);
    f.call(14105);
    assert.equal(f.last(14105).res, 0);
    now++;
    const before = f.snapshot();
    f.call(14101);
    assert.equal(f.last(14101).left_free_count, 1);
    assert.equal(f.last(14101).next_cost, 0);
    assert.deepEqual(f.snapshot(), before, 'a quota query does not overwrite old usage');
    const write = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = () => { throw new Error('injected midnight save failure'); };
    f.call(14105);
    assert.equal(f.last(14105).res, 0);
    assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(f.snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), before);
    f.repo.saveModule = write;
    f.call(14105);
    assert.equal(f.last(14105).res, 1);
    assert.equal(getHangup(f.player).fast_day, '2026-10-18');
    assert.equal(getHangup(f.player).free_used, 1);
    assert.equal(getHangup(f.player).buy_used, 0);
    assert.equal(getWallet(f.player).res[RES_ATTR.gold], before.wallet.res[RES_ATTR.gold]);
  } finally { f.db.close(); }
});

test('timed reward packets encode without default fields and unavailable growth rewards fail honestly', () => {
  const f = fixture();
  try {
    const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
    f.call(14105);
    for (const cmd of [14101, 14105, 14106]) {
      assert.ok(encodeFrame(cmd, schemas[cmd], f.last(cmd), { fillDefaults: false }).length > 6);
    }
    getHangup(f.player).last_time -= 60;
    f.call(14103);
    for (const cmd of [14103, 14106]) {
      assert.ok(encodeFrame(cmd, schemas[cmd], f.last(cmd), { fillDefaults: false }).length > 6);
    }
    const before = f.snapshot();
    f.call(14122, { id: 1 });
    assert.equal(f.last(14122).res, 0);
    assert.deepEqual(f.snapshot(), before);
  } finally { f.db.close(); }
});

test('quick battle free quota follows active privilege expiry and never invents extra free uses', () => {
  const f = fixture();
  try {
    f.call(14101);
    assert.equal(f.last(14101).left_free_count, 1);
    assert.equal(f.last(14101).is_active, 0);
    const recharge = getRechargeSave(f.player);
    recharge.privilege[String(PRIVILEGE.fastBattle)] = f.world.now() + 30;
    f.call(14101);
    assert.equal(f.last(14101).left_free_count, 3);
    assert.equal(f.last(14101).is_active, 1);
    for (let i = 0; i < 3; i++) f.call(14105);
    assert.equal(f.last(14105).left_free_count, 0);
    assert.equal(getWallet(f.player).res[RES_ATTR.gold], 10000);
    f.call(14105);
    assert.equal(getWallet(f.player).res[RES_ATTR.gold], 9950);
    f.world.now = () => recharge.privilege[String(PRIVILEGE.fastBattle)];
    f.call(14101);
    assert.equal(f.last(14101).is_active, 0, 'expiry is exclusive');
    assert.equal(f.last(14101).left_free_count, 0, 'expiry does not refresh consumed free uses');
  } finally { f.db.close(); }
});
