import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HorseModule, grantHorse } from '../src/game/modules/horse.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { addItem, countItem, getBag, getExattr } from '../src/game/services/item.ts';
import { addByLabel, getByLabel, getWallet } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'horse-economy', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Horse', career: 0, sex: 1, realm: 0, lev: 160, gold: 0 }));
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, warn() {}, error() {} }, getOnline() { return session; } };
  const session: any = { world, player, send(cmd: number, payload: any) { packets.push({ cmd, data: structuredClone(payload) }); } };
  const handlers = new Map<number, any>(); new HorseModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  player.set('hero', { next_id: 2, heroes: [createHero(105010, 1, 100, 12)], max_num: 100, buy_count: 0 });
  addByLabel(player, 'gold', 1000);
  const call = (cmd: number, payload: any) => { packets.length = 0; handlers.get(cmd)({ cmd, data: payload, world, session }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const save = (p = player) => structuredClone({ bag: getBag(p), wallet: getWallet(p), hero: getHeroes(p) });
  const reload = () => save(new Player(repo, repo.getRole(player.rid)!));
  const balance = (label: string) => getByLabel(player, label);
  return { db, repo, data, player, packets, handlers, call, save, reload, balance };
}

test('horse resolve rejects excessive inventory and invalid quantities without creating resources', () => {
  for (const base of [7000101, 7001101]) for (const num of [2, 0, -1, 1.5, NaN]) {
    const f = fixture(); try {
      const id = base === 7000101 ? grantHorse(f.player, base).id : addItem(f.player, base, 1).id;
      f.save(); f.player.flush(true); const before = f.save();
      assert.equal(f.call(20061, { list: [{ id, num }] }).res, 0, `${base}/${num}`);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
    } finally { f.db.close(); }
  }
});

test('horse resolve gives the configured reward for every consumed fragment and persists it immediately', () => {
  const f = fixture(); try {
    const id = addItem(f.player, 7001101, 10).id;
    assert.equal(f.call(20061, { list: [{ id, num: 3 }] }).res, 1);
    assert.equal(countItem(f.player, 7001101), 7); assert.equal(f.balance('horse_soul'), 18);
    assert.deepEqual(f.reload(), f.save());
  } finally { f.db.close(); }
});

test('native repeated selections of a horse stack consume the aggregate once and charge per horse', () => {
  for (const cmd of [20061, 20062]) {
    const f = fixture(); try {
      const id = addItem(f.player, 7000101, 3).id;
      assert.equal(f.call(cmd, { list: [{ id, num: 1 }, { id, num: 1 }] }).res, 1);
      assert.equal(countItem(f.player, 7000101), 1);
      assert.equal(f.balance('gold'), cmd === 20062 ? 900 : 1000);
      if (cmd === 20062) assert.equal(countItem(f.player, 7001101), 40);
      else assert.equal(f.balance('horse_soul'), 240);
      assert.deepEqual(f.reload(), f.save());
    } finally { f.db.close(); }
  }
});

test('missing star refund or fragment config rejects the complete batch before consuming a valid first horse', () => {
  for (const mode of ['star', 'piece']) {
    const f = fixture(); try {
      const first = grantHorse(f.player, 7000101).id, second = grantHorse(f.player, 7000301).id;
      f.save(); f.player.flush(true); const before = f.save(), record = f.data.record.bind(f.data);
      f.data.record = ((table: string, sheet: string, id: number) => {
        if (table === 'hero_horse_data' && (mode === 'star' ? sheet === 'hero_horse_star' && id === 4000 : sheet === 'hero_horse_piece' && id === 7001301)) return undefined;
        return record(table, sheet, id);
      }) as any;
      assert.equal(f.call(20061, { list: [{ id: first, num: 1 }, { id: second, num: 1 }] }).res, 0);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
    } finally { f.db.close(); }
  }
});

test('horse batches prevalidate every entry and reject duplicate IDs before any deletion or charge', () => {
  for (const cmd of [20061, 20062]) for (const mode of ['missing', 'duplicate', 'wrong-group', 'null']) {
    const f = fixture(); try {
      const id = grantHorse(f.player, 7000101, 7, 2).id;
      const wrong = addItem(f.player, 1000050, 1).id;
      f.save(); f.player.flush(true); const before = f.save();
      const second = mode === 'null' ? null : { id: mode === 'duplicate' ? id : mode === 'missing' ? 99999 : wrong, num: 1 };
      assert.equal(f.call(cmd, { list: [{ id, num: 1 }, second] }).res, 0, `${cmd}/${mode}`);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
    } finally { f.db.close(); }
  }
});

test('horse recycling follows BWXX star and stage refund rows and refunds all level grass', () => {
  for (const cmd of [20061, 20062]) for (const [base, star, stage, pieces, soul] of [
    [7000101, 2, 0, 80, 6], [7000201, 3, 0, 210, 24], [7000301, 1, 4, 212, 120],
  ]) {
    const f = fixture(); try {
      const id = grantHorse(f.player, base, 7, star, stage).id;
      const pieceId = base + 1000;
      const grass = Number((f.data.record<any>('hero_horse_data', 'hero_horse_lev_data', (base === 7000101 ? 2000 : base === 7000201 ? 3000 : 4000) + 7)!['return'] as any)[0].num);
      assert.equal(f.call(cmd, { list: [{ id, num: 1 }] }).res, 1, `${cmd}/${base}`);
      assert.equal(getBag(f.player).items.some(i => i.id === id), false, 'the recycled mount disappears');
      assert.equal(f.balance('horse_exp'), grass);
      assert.equal(f.balance('gold'), cmd === 20062 ? 950 : 1000);
      if (cmd === 20062) assert.equal(countItem(f.player, pieceId), pieces);
      else assert.equal(f.balance('horse_soul'), pieces * soul);
      assert.deepEqual(f.reload(), f.save());
      const after = f.save(); assert.equal(f.call(cmd, { list: [{ id, num: 1 }] }).res, 0);
      assert.deepEqual(f.save(), after, 'retry cannot return materials twice');
    } finally { f.db.close(); }
  }
});

test('equipped horses must be removed before destructive recycling', () => {
  for (const cmd of [20061, 20062]) {
    const f = fixture(); try {
      const id = grantHorse(f.player, 7000101, 7, 2).id;
      assert.equal(f.call(20055, { hero_id: 1, pos: 1, item_id: id }).res, 1);
      const before = f.save(); assert.equal(f.call(cmd, { list: [{ id, num: 1 }] }).res, 0);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
    } finally { f.db.close(); }
  }
});

test('horse reborn rejects invalid numbers and insufficient gold without losing any item', () => {
  for (const num of [0, -1, 2, 1.5]) {
    const f = fixture(); try {
      const id = grantHorse(f.player, 7000101).id; f.save(); f.player.flush(true); const before = f.save();
      assert.equal(f.call(20062, { list: [{ id, num }] }).res, 0); assert.deepEqual(f.save(), before);
    } finally { f.db.close(); }
  }
  const f = fixture(); try {
    const id = grantHorse(f.player, 7000101).id; addByLabel(f.player, 'gold', -951);
    f.save(); f.player.flush(true); const before = f.save();
    assert.equal(f.call(20062, { list: [{ id, num: 1 }] }).res, 0); assert.deepEqual(f.save(), before);
    assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('horse recycling rolls back deleted instances, rewards and gold after a partial durable write and can retry', () => {
  for (const cmd of [20061, 20062]) {
    const f = fixture(); try {
      const id = grantHorse(f.player, 7000101, 7, 2).id; f.save(); f.player.flush(true); const before = f.save();
      const saveModule = f.repo.saveModule.bind(f.repo); let injected = false;
      f.repo.saveModule = (rid, key, value) => { saveModule(rid, key, value); if (key === 'bag' && !injected) { injected = true; throw new Error('injected write failure'); } };
      const payload = { list: [{ id, num: 1 }] };
      assert.equal(f.call(cmd, payload).res, 0); assert.equal(injected, true);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.packets.filter(p => p.cmd === cmd && p.data.res === 1).length, 0);
      assert.equal(f.call(cmd, payload).res, 1); assert.deepEqual(f.reload(), f.save());
      assert.equal(f.balance('gold'), cmd === 20062 ? 950 : 1000);
    } finally { f.db.close(); }
  }
});

test('red horse ascension follows all thirty configured stages before reaching three stars', () => {
  const f = fixture(); try {
    const id = grantHorse(f.player, 7000302).id; addItem(f.player, 7001302, 480);
    assert.equal(f.call(20055, { hero_id: 1, pos: 1, item_id: id }).res, 1);
    let spent = 0;
    for (let step = 0; step < 30; step++) {
      const row = f.data.record<any>('hero_horse_data', 'hero_horse_star', 4000 + Math.floor(step / 10) * 100 + step % 10)!;
      spent += Number(row.loss_other.pieces);
      assert.equal(f.call(20060, { hero_id: 1, pos: 1 }).res, 1, `step ${step}`);
      const item = getBag(f.player).items.find(i => i.id === id)!;
      assert.equal(getExattr(item.exattr, 10), Math.floor((step + 1) / 10), `star ${step}`);
      assert.equal(getExattr(item.exattr, 14), (step + 1) % 10, `stage ${step}`);
      assert.equal(countItem(f.player, 7001302), 480 - spent);
      assert.deepEqual(f.reload(), f.save());
    }
    assert.equal(spent, 480); const before = f.save();
    assert.equal(f.call(20060, { hero_id: 1, pos: 1 }).res, 0); assert.deepEqual(f.save(), before);
    assert.equal(f.call(20056, { hero_id: 1, pos: 1 }).res, 1);
    assert.equal(f.call(20062, { list: [{ id, num: 1 }] }).res, 1);
    assert.equal(countItem(f.player, 7001302), 560, 'refund is initial eighty shards plus all four hundred eighty invested');
  } finally { f.db.close(); }
});

test('blue and purple horses ascend to the next star without inventing intermediate stages', () => {
  for (const base of [7000101, 7000201]) {
    const f = fixture(); try {
      const id = grantHorse(f.player, base).id; addItem(f.player, base + 1000, 1000);
      f.call(20055, { hero_id: 1, pos: 1, item_id: id });
      for (let star = 1; star <= 3; star++) {
        assert.equal(f.call(20060, { hero_id: 1, pos: 1 }).res, 1);
        const item = getBag(f.player).items.find(i => i.id === id)!;
        assert.equal(getExattr(item.exattr, 10), star); assert.equal(getExattr(item.exattr, 14), 0);
        assert.deepEqual(f.reload(), f.save());
      }
    } finally { f.db.close(); }
  }
});

test('horse cultivation rejects malformed slots and does not register the seal destiny protocol', () => {
  const f = fixture(); try {
    const id = grantHorse(f.player, 7000101).id; addItem(f.player, 7001101, 200); addByLabel(f.player, 'horse_exp', 1000000);
    f.call(20055, { hero_id: 1, pos: 1, item_id: id }); const before = f.save();
    for (const cmd of [20059, 20060]) for (const pos of [0, -1, 1.5, 3]) {
      assert.equal(f.call(cmd, { hero_id: 1, pos, up_num: 1 }).res, 0); assert.deepEqual(f.save(), before);
    }
    assert.equal(f.handlers.has(20065), false);
    assert.equal(f.call(20059, { hero_id: 1, pos: 1 }).res, 1);
    assert.equal(getExattr(getBag(f.player).items.find(i => i.id === id)!.exattr, 9), 1);
    assert.equal(f.balance('horse_exp'), 994000); assert.deepEqual(f.reload(), f.save());
  } finally { f.db.close(); }
});

test('horse cultivation atomically persists all costs and rolls back after a partial SQLite write', () => {
  for (const cmd of [20059, 20060]) {
    const f = fixture(); try {
      const id = grantHorse(f.player, 7000101).id; addItem(f.player, 7001101, 100); addByLabel(f.player, 'horse_exp', 1000000);
      f.call(20055, { hero_id: 1, pos: 1, item_id: id }); const before = f.save();
      const original = f.repo.saveModule.bind(f.repo); let failed = false;
      f.repo.saveModule = (rid, key, value) => { original(rid, key, value); if (key === 'bag' && !failed) { failed = true; throw new Error('injected cultivation write'); } };
      const payload = { hero_id: 1, pos: 1, up_num: 3 };
      assert.equal(f.call(cmd, payload).res, 0); assert.equal(failed, true);
      assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.call(cmd, payload).res, 1); assert.deepEqual(f.reload(), f.save());
    } finally { f.db.close(); }
  }
});

test('horse ascension cannot lose fragments when an additional cost is unaffordable', () => {
  const f = fixture(); try {
    const id = grantHorse(f.player, 7000101).id; addItem(f.player, 7001101, 100);
    f.call(20055, { hero_id: 1, pos: 1, item_id: id }); const before = f.save();
    const original = f.data.record.bind(f.data);
    f.data.record = ((table: string, sheet: string, key: number) => {
      const row = original(table, sheet, key);
      return table === 'hero_horse_data' && sheet === 'hero_horse_star' && key === 2000
        ? { ...row, item_loss: { 0: { type: 'loss', label: 'gold', num: 1001 } } } : row;
    }) as any;
    assert.equal(f.call(20060, { hero_id: 1, pos: 1 }).res, 0);
    assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('wearing a stacked horse separates one cultivated instance from the remaining untrained horses', () => {
  const f = fixture(); try {
    const id = addItem(f.player, 7000101, 3).id; addByLabel(f.player, 'horse_exp', 6000);
    assert.equal(f.call(20055, { hero_id: 1, pos: 1, item_id: id }).res, 1);
    assert.equal(f.call(20059, { hero_id: 1, pos: 1 }).res, 1);
    const mounts = getBag(f.player).items.filter(i => i.base_id === 7000101);
    assert.equal(mounts.length, 2); assert.equal(mounts.reduce((n, i) => n + i.num, 0), 3);
    const equipped = getHeroes(f.player).heroes[0].horse_list[0];
    assert.equal(mounts.find(i => i.id === equipped.id)!.num, 1);
    assert.equal(getExattr(mounts.find(i => i.id === equipped.id)!.exattr, 9), 1);
    assert.equal(getExattr(mounts.find(i => i.id !== equipped.id)!.exattr, 9), 0);
    assert.deepEqual(f.reload(), f.save());
  } finally { f.db.close(); }
});

test('new horse rewards never merge into a cultivated or equipped instance', () => {
  for (const trained of [false, true]) {
    const f = fixture(); try {
      const id = grantHorse(f.player, 7000101, trained ? 7 : 0, trained ? 1 : 0).id;
      f.call(20055, { hero_id: 1, pos: 1, item_id: id });
      const received = addItem(f.player, 7000101, 2);
      assert.notEqual(received.id, id);
      assert.equal(getBag(f.player).items.find(i => i.id === id)!.num, 1);
      assert.equal(getExattr(received.exattr, 9), 0); assert.equal(getExattr(received.exattr, 10), 0);
    } finally { f.db.close(); }
  }
});
