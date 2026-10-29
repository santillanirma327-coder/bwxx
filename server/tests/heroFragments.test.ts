import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HeroModule, createHero, getHeroes, heroCapacity } from '../src/game/modules/hero.ts';
import { GeneralModule, getGeneralSave } from '../src/game/modules/general.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { getRes, getWallet } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const schema = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'))[17051];
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'hero-fragments-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Fragments', lev: 160, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(repo, row), handlers = new Map<number, any>(), packets: any[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1792500000, log: { info() {}, error() {} }, getOnline: () => session };
  const session: any = { player, world, send(cmd: number, value: any) {
    if (cmd === 17051) encodeFrame(cmd, schema, value); packets.push({ cmd, data: structuredClone(value) });
  } };
  const register = { on: (cmd, handler) => handlers.set(cmd, handler) }; new HeroModule().register(register); new GeneralModule().register(register);
  player.set('hero', { heroes: [createHero(105010, 1, 1, 5)], next_id: 2, max_num: 100, buy_count: 0 });
  const state = (subject = player) => structuredClone({ hero: getHeroes(subject), bag: getBag(subject), general: getGeneralSave(subject), wallet: getWallet(subject) });
  const reload = () => state(new Player(repo, repo.getRole(player.rid)!));
  const call = (args: any) => { packets.length = 0; handlers.get(17051)({ cmd: 17051, data: args, session, world }); return packets.findLast(p => p.cmd === 17051)?.data; };
  const recruit = () => { packets.length = 0; handlers.get(30301)({ cmd: 30301, data: { realm_id: 1, times: 10 }, session, world }); return packets.findLast(p => p.cmd === 30301).data; };
  return { db, repo, player, packets, state, reload, call, recruit };
}

test('every configured named fragment produces its exact hero at configured star and consumes exact groups', () => {
  const f = fixture(); try {
    getHeroes(f.player).max_num = 300; f.player.markDirty('hero');
    for (const [id, row] of Object.entries(data.sheet<any>('comb_data', '2')).filter(([, r]) => r.hero_id)) {
      const baseId = Number(id), count = Number(row.num); addItem(f.player, baseId, count * 2 + 1);
      const before = getHeroes(f.player).heroes.length, result = f.call({ id: baseId, num: 2 });
      assert.equal(result.res, 1); assert.deepEqual(result.ids, [{ base_id: Number(row.hero_id) }, { base_id: Number(row.hero_id) }]);
      assert.equal(countItem(f.player, baseId), 1); assert.equal(getHeroes(f.player).heroes.length, before + 2);
      for (const hero of getHeroes(f.player).heroes.slice(-2)) {
        assert.equal(hero.base_id, Number(row.hero_id)); assert.equal(hero.star, Number(data.record<any>('hero_data', 'heroBase', hero.base_id).star)); assert.equal(hero.lev, 1);
      }
      const packet = f.packets.findIndex(p => p.cmd === 20000); assert.ok(packet >= 0 && packet < f.packets.findIndex(p => p.cmd === 17051));
      assert.deepEqual(f.reload(), f.state());
    }
  } finally { f.db.close(); }
});

test('all random and elite fragment types enforce their configured realm, initial star and elite ceiling', () => {
  const f = fixture(); try {
    for (const [id, row] of Object.entries(data.sheet<any>('comb_data', '2')).filter(([, r]) => !r.hero_id)) {
      const baseId = Number(id), item = data.record<any>('item_data', 'get_data', baseId);
      addItem(f.player, baseId, Number(row.num) * 4); const result = f.call({ id: baseId, num: 4 });
      assert.equal(result.res, 1); assert.equal(result.ids.length, 4); assert.equal(countItem(f.player, baseId), 0);
      for (const hero of getHeroes(f.player).heroes.slice(-4)) {
        const base = data.record<any>('hero_data', 'heroBase', hero.base_id);
        assert.equal(hero.star, Number(item.star)); if (Number(item.realm)) assert.equal(Number(base.realm), Number(item.realm));
        assert.ok(Number(base.realm) >= 1 && Number(base.realm) <= 4); if (/精英/.test(item.name)) assert.ok(Number(base.max_star) >= 10);
      }
      assert.deepEqual(f.reload(), f.state());
    }
  } finally { f.db.close(); }
});

test('fragment requests reject invalid amounts, wrong item type, insufficient pieces and full roster without spending', () => {
  const f = fixture(); try {
    addItem(f.player, 105010, 99); addItem(f.player, 1000130, 200); f.state(); f.player.flush(true); const before = f.state();
    for (const args of [{ id: 105010, num: 0 }, { id: 105010, num: -1 }, { id: 105010, num: 1.5 },
      { id: 105010, num: 32768 }, { id: 105010, num: 2 }, { id: 1000130, num: 1 }, { id: 9999999, num: 1 }, { id: 105010.5, num: 1 }]) {
      assert.equal(f.call(args).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.packets.length, 1);
    }
    /**
     * ★ 2026-10-29 **上限口径改了**（见 `heroCapacity` 的注释）：
     * 从"直接读存档 `max_num`"改成"VIP 基础容量 + 已购买"，
     * 而**基础容量最低就是 100** ⇒ 再靠 `max_num = 1` 造不出"背包满"了 ✗
     *
     * 语义不变（测的是"满了要拒绝、且不消耗"），只是**构造方式**要跟着改：
     * 直接把武将**填到上限** ✓
     */
    const capSave = getHeroes(f.player);
    while (capSave.heroes.length < heroCapacity(f.player)) {
      capSave.heroes.push(createHero(105010, capSave.next_id++, 1, 1));
    }
    f.player.markDirty('hero'); f.player.flush(true); const full = f.state();
    assert.equal(f.call({ id: 105010, num: 1 }).err_code, 2160001); assert.deepEqual(f.state(), full); assert.deepEqual(f.reload(), full);
    /** 腾出一个格子 ⇒ 应当能合成（与原来 `max_num = 2` 的语义相同）*/
    getHeroes(f.player).heroes.pop(); f.player.markDirty('hero'); assert.equal(f.call({ id: 105010, num: 1 }).res, 1);
    assert.equal(countItem(f.player, 105010), 49); const after = f.state(); assert.equal(f.call({ id: 105010, num: 1 }).res, 0); assert.deepEqual(f.state(), after);
  } finally { f.db.close(); }
});

test('fragment synthesis rolls back all storage writes and notification on failure, then retries without duplicates', () => {
  const f = fixture(); try {
    addItem(f.player, 105010, 100); f.state(); f.player.flush(true); const before = f.state();
    const transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('fragment-persist-failure'); });
    const failed = f.call({ id: 105010, num: 2 }); assert.equal(failed.res, 0); assert.equal(f.packets.length, 1);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    f.repo.transaction = transaction; assert.equal(f.call({ id: 105010, num: 2 }).res, 1);
    assert.equal(getHeroes(f.player).heroes.length, 3); assert.equal(countItem(f.player, 105010), 0); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('general recruitment fragments reach the real synthesis endpoint with exact guaranteed rewards intact', () => {
  const f = fixture(); try {
    addItem(f.player, 1000120, 10); const random = Math.random; Math.random = () => 0;
    try { assert.equal(f.recruit().res, 1); } finally { Math.random = random; }
    assert.equal(countItem(f.player, 100030), 150); assert.equal(countItem(f.player, 1000130), 200); assert.equal(getRes(f.player, RES_ATTR.jade), 10);
    assert.equal(f.call({ id: 100030, num: 3 }).res, 1); assert.equal(countItem(f.player, 100030), 0);
    for (const hero of getHeroes(f.player).heroes.slice(1)) {
      assert.equal(hero.star, 5); assert.equal(Number(data.record<any>('hero_data', 'heroBase', hero.base_id).realm), 1);
    }
    assert.equal(countItem(f.player, 1000130), 200); assert.equal(getRes(f.player, RES_ATTR.jade), 10); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});
