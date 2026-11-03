import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { DailyTaskModule, getDailyTaskSave } from '../src/game/modules/dailyTask.ts';
import { getWallet } from '../src/game/services/wallet.ts';
import { getBag } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture() {
  const db = new Db(':memory:');
  const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'daily-economy', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Daily', career: 0, sex: 1, realm: 0, lev: 200, gold: 0 });
  const player = new Player(repo, row);
  const data = new GameData('data/config');
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo },
    now: () => Date.parse('2026-10-17T15:59:59Z') / 1000,
    log: { info() {}, error() {}, warn() {} }, getOnline: () => session, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>();
  const daily = new DailyTaskModule();
  daily.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, value: Record<string, unknown> = {}) => {
    packets.length = 0;
    handlers.get(cmd)({ cmd, data: value, world, session });
  };
  call(30501);
  for (const id of [1, 2, 3, 4, 5]) {
    const target = Number(data.record<any>('daily_task_data', 'daily_task', id).value);
    daily.progress(player, id, target);
  }
  for (const id of [2, 3, 4]) call(30503, { task_id: id });
  getWallet(player);
  getBag(player);
  player.flush(true);
  const snapshot = (p = player) => structuredClone({ daily: getDailyTaskSave(p), wallet: getWallet(p), bag: getBag(p) });
  return { db, repo, player, daily, world, data, call, snapshot, last: (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data };
}

for (const [cmd, value] of [[30503, { task_id: 1 }], [30504, { index: 1 }]] as const) {
  test(`daily ${cmd}: reward and marker roll back on partial save, retry is durable and duplicate is rejected`, () => {
    const f = fixture();
    try {
      const before = f.snapshot();
      const save = f.repo.saveModule.bind(f.repo);
      let writes = 0;
      f.repo.saveModule = (...args) => {
        save(...args);
        if (++writes === 2) throw new Error('injected daily reward partial save failure');
      };
      f.call(cmd, value);
      assert.equal(writes, 2);
      assert.equal(f.last(cmd).res, 0);
      assert.equal(f.last(17021), undefined);
      assert.deepEqual(f.snapshot(), before);
      assert.deepEqual(f.snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), before);
      f.repo.saveModule = save;
      f.call(cmd, value);
      assert.equal(f.last(cmd).res, 1);
      assert.equal(f.last(17021).notice_type, 1);
      const after = f.snapshot();
      assert.notDeepEqual(after, before);
      assert.deepEqual(f.snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), after);
      f.call(cmd, value);
      assert.equal(f.last(cmd).res, 0);
      assert.equal(f.last(17021), undefined);
      assert.deepEqual(f.snapshot(), after);
    } finally { f.db.close(); }
  });
}

test('Shanghai midnight invalidates old task and box claims without requiring a panel query', () => {
  const f = fixture();
  try {
    assert.equal(getDailyTaskSave(f.player).day, '2026-10-17');
    const before = f.snapshot();
    f.world.now = () => Date.parse('2026-10-17T16:00:00Z') / 1000;
    for (const [cmd, value] of [[30503, { task_id: 1 }], [30504, { index: 1 }]] as const) {
      f.call(cmd, value);
      assert.equal(f.last(cmd).res, 0);
      assert.equal(f.last(17021), undefined);
    }
    assert.deepEqual(getDailyTaskSave(f.player), before.daily, 'refused rewards leave yesterday\'s ledger intact');
    f.call(30501);
    assert.equal(f.last(30501).active, 0, 'the read-only panel still projects the new day');
    assert.deepEqual(getDailyTaskSave(f.player), before.daily);
    assert.deepEqual(f.snapshot().wallet, before.wallet);
    assert.deepEqual(f.snapshot().bag, before.bag);
    f.daily.progress(f.player, 5, 1);
    assert.equal(getDailyTaskSave(f.player).tasks['5'].progress, 1);
    assert.equal(f.player.flush(true), true);
    assert.deepEqual(f.snapshot(new Player(f.repo, f.repo.getRole(f.player.rid)!)), f.snapshot());
  } finally { f.db.close(); }
});

test('daily task and activity claims survive backwards clock without resetting or repeating rewards', () => {
  const f=fixture();try{
    f.call(30503,{task_id:1});assert.equal(f.last(30503).res,1);
    f.call(30504,{index:1});assert.equal(f.last(30504).res,1);
    const before=f.snapshot();f.world.now=()=>Date.parse('2026-10-16T16:00:00Z')/1000;
    f.call(30501);assert.deepEqual(f.snapshot(),before);
    f.world.now=()=>Date.parse('2026-10-16T15:59:59Z')/1000;
    f.call(30503,{task_id:1});assert.equal(f.last(30503).res,0);f.call(30504,{index:1});assert.equal(f.last(30504).res,0);assert.deepEqual(f.snapshot(),before);
    f.world.now=()=>Date.parse('2026-10-17T16:00:00Z')/1000;f.call(30501);
    assert.equal(f.last(30501).active,0);assert.deepEqual(f.snapshot(),before,'new-day queries do not edit the old ledger');
    f.daily.progress(f.player,5,1);
    assert.equal(getDailyTaskSave(f.player).day,'2026-10-18');
    assert.deepEqual(getDailyTaskSave(f.player).tasks,{'5':{progress:1,status:0}});
  }finally{f.db.close();}
});

test('activity uses configured claimed rewards, not completion count, and never creates bag item 19', () => {
  const f = fixture();
  try {
    assert.equal(getDailyTaskSave(f.player).tasks['1'].status, 1);
    f.call(30501);
    assert.equal(f.last(30501).active, 30, 'claimed tasks 2/3/4 grant 5+10+15; completed 1/5 grant zero until claimed');
    const before = structuredClone(getDailyTaskSave(f.player));
    f.daily.progress(f.player, 1, 1);
    assert.deepEqual(getDailyTaskSave(f.player), before);
    f.call(30504, { index: 2 });
    assert.equal(f.last(30504).res, 0, '50-point box is not claimable at 30');
    f.call(30503, { task_id: 1 });
    assert.equal(f.last(30501).active, 35);
    f.call(30503, { task_id: 5 });
    assert.equal(f.last(30501).active, 50);
    assert.equal(getBag(f.player).items.some(it => it.base_id === 19), false);
    f.call(30504, { index: 2 });
    assert.equal(f.last(30504).res, 1);
    assert.deepEqual(getDailyTaskSave(f.player).boxes, [1]);
    for (let id = 6; id <= 16; id++) {
      const target = Number(f.data.record<any>('daily_task_data', 'daily_task', id).value);
      f.daily.progress(f.player, id, target);
      f.call(30503, { task_id: id });
      assert.equal(f.last(30503).res, 1);
    }
    assert.equal(f.last(30501).active, 100);
    f.call(30504, { index: 4 });
    assert.equal(f.last(30504).res, 1);
    f.call(30504, { index: 0 });
    assert.equal(f.last(30504).res, 0);
  } finally { f.db.close(); }
});
