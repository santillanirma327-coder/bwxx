import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { OlGiftModule, settleOnlineGift } from '../src/game/modules/olgift.ts';
import { getWallet, getRes } from '../src/game/services/wallet.ts';
import { getBag, countItem } from '../src/game/services/item.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'online-gift-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'OnlineProof', lev: 100, career: 0, sex: 1, realm: 0, gold: 0 });
  let player = new Player(repo, row), now = Date.parse('2026-10-21T12:00:00+08:00') / 1000;
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { now: () => now, deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player, world, send(cmd: number, value: any) {
    encodeFrame(cmd, schemas[cmd], value, { fillDefaults: true }); packets.push({ cmd, data: structuredClone(value) });
  } };
  const module = new OlGiftModule(); module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  getWallet(player); getBag(player); module.onEnter({cmd:0,data:{},session,world} as any); player.flush(true);
  const state = (p = player) => Object.fromEntries(['olGift', 'wallet', 'bag'].map(k => [k, structuredClone(p.get(k, () => ({})))]));
  return { db, repo, data, packets, call, state, get player() { return player; },
    advance: (seconds: number) => now += seconds, now: () => now,
    reload: () => state(new Player(repo, repo.getRole(player.rid)!)),
    reconnect() { settleOnlineGift(player, now, true); player.flush(true); player = new Player(repo, repo.getRole(player.rid)!); session.player = player; call(30110); } };
}

test('online gift first three native IDs unlock at cumulative 60/120/180 seconds with exact resource rewards', () => {
  const f = fixture(); try {
    assert.equal(f.call(30110).ol_gift_id, 100001); assert.equal(f.call(30110).online_time, 0);
    assert.equal(f.call(30111, { ol_gift_id: 100001 }).res, 0);
    f.advance(59); assert.equal(f.call(30111, { ol_gift_id: 100001 }).res, 0);
    f.advance(1); assert.equal(f.call(30111, { ol_gift_id: 100001 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), 50);
    assert.equal(f.call(30110).ol_gift_id, 100002); assert.equal(f.call(30110).online_time, 60);
    assert.equal(f.call(30111, { ol_gift_id: 100002 }).res, 0);
    f.advance(60); assert.equal(f.call(30111, { ol_gift_id: 100002 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.coin), 50000);
    f.advance(60); assert.equal(f.call(30111, { ol_gift_id: 100003 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.hero_exp), 50000);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('unknown zero negative fractional repeated and out-of-order online IDs never mint fallback rewards', () => {
  const f = fixture(); try {
    f.advance(20000); f.call(30110); const before = f.state();
    for (const id of [0, -1, 1, 999999, 100001.5, 100012, 100002]) {
      assert.equal(f.call(30111, { ol_gift_id: id }).res, 0); assert.deepEqual(f.state(), before);
      assert.equal(f.packets.some(p => p.cmd === 17021), false);
    }
    for (let id = 100001; id <= 100012; id++) assert.equal(f.call(30111, { ol_gift_id: id }).res, 1);
    const final = f.state(); assert.equal(final.olGift.claimed.length, 12);
    assert.equal(getRes(f.player, RES_ATTR.gold), 350); assert.equal(countItem(f.player, 1000080), 5);
    assert.equal(countItem(f.player, 1001010), 1); assert.equal(countItem(f.player, 1001020), 1);
    assert.equal(f.call(30111, { ol_gift_id: 100012 }).res, 0); assert.deepEqual(f.state(), final);
    f.advance(300); f.call(30110); assert.deepEqual(f.state(), final);
    f.reconnect(); assert.deepEqual(f.state(), final);
    assert.deepEqual(f.reload(), final);
  } finally { f.db.close(); }
});

test('connection settlement persists online seconds while days offline never unlock the next reward', () => {
  const f = fixture(); try {
    f.advance(35); settleOnlineGift(f.player, f.now(), true); f.player.flush(true);
    assert.equal(f.state().olGift.onlineTime, 35);
    f.advance(7 * 86400); f.reconnect(); assert.equal(f.call(30110).online_time, 35);
    assert.equal(f.call(30111, { ol_gift_id: 100001 }).res, 0);
    f.advance(25); assert.equal(f.call(30111, { ol_gift_id: 100001 }).res, 1);
    f.advance(-1000); assert.equal(f.call(30110).online_time, 60);
    f.advance(1000); assert.equal(f.call(30110).online_time, 60);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('old guessed online gift IDs are retained for audit but never count as real native claims', () => {
  const f = fixture(); try {
    settleOnlineGift(f.player, f.now(), true);
    f.player.set('olGift', { loginTime: 0, lastTick: 0, onlineTime: 100, claimed: [1, 1, 0, 999999, 100001] }); f.player.flush(true);
    const before=f.state(); const info = f.call(30110); assert.deepEqual(f.state(),before); assert.deepEqual(info.reward_id_list, [{ id: 100001 }]);
    assert.equal(info.ol_gift_id, 100002); assert.equal(info.online_time, 100);
    assert.equal(f.state().olGift.legacyClaimed, undefined); // Query projects migration without changing the real legacy save.
    assert.equal(f.call(30111, { ol_gift_id: 100001 }).res, 0);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('online reward timer marker wallet bag and success packets roll back on durable write failure', () => {
  const f = fixture(); try {
    f.advance(60); const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('online-gift-write-failure'); });
    assert.equal(f.call(30111, { ol_gift_id: 100001 }).res, 0);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before); assert.deepEqual(f.packets.map(p => p.cmd), [30111]);
    f.repo.transaction = transaction; assert.equal(f.call(30111, { ol_gift_id: 100001 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), 50); assert.equal(f.call(30110).online_time, 60);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});
