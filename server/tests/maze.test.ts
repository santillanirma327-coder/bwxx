import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { MazeModule, getMaze } from '../src/game/modules/activity/secret.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { addItem, countItem } from '../src/game/services/item.ts';
import { addRes, getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { FormationModule } from '../src/game/modules/formation.ts';

function fixture() {
  const db = new Db(':memory:'); const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'maze-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'MazeProof', career: 0, sex: 1, realm: 0, lev: 30, gold: 1000 });
  const player = new Player(repo, row);
  player.set('hero', { heroes: [createHero(101010, 1, 30, 5), createHero(205010, 2, 30, 5)], next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '1': 1, '2': 2 } });
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(new GameData('data/config')), repo }, now: () => 1800000000,
    log: { info() {}, error() {} }, invalidateRank() {} };
  const session: any = { player, world, send(cmd: number, data: any) { packets.push({ cmd, data: structuredClone(data) }); } };
  const ctx: any = { world, session, data: {} };
  const handlers = new Map<number, any>();
  new MazeModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new FormationModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, data: any = {}) => { packets.length = 0; handlers.get(cmd)({ ...ctx, data }); };
  const last = (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data;
  return { db, repo, player, world, ctx, call, last, packets, mz: () => getMaze(ctx, player) };
}

test('seven-day maze events count final completion once rather than battle preview, pending relic or failed SQL',()=>{
  const f=fixture();try {
    f.world.modules=[{name:'sevenGoal'}];f.world.now=()=>f.player.row.created_at+1;
    f.call(20210,{index:14});const hero=f.last(20210).hero_list[0].id;
    f.call(20202,{index:14,op_type:3,arg_list:[{arg:hero}]});assert.equal(f.last(20202).res,1);assert.equal(f.player.read('sevenGoal'),undefined);
    const original=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('goal maze partial SQL');};
    f.call(20205,{index:14});assert.equal(f.last(20205).res,0);assert.equal(new Player(f.repo,f.repo.getRole(f.player.rid)!).read('sevenGoal'),undefined);
    f.repo.saveModule=original;f.call(20205,{index:14});assert.equal(f.last(20205).res,1);assert.equal(f.player.read<any>('sevenGoal').counters.mazeEvents,1);
    f.call(20205,{index:14});assert.equal(f.last(20205).res,0);assert.equal(f.player.read<any>('sevenGoal').counters.mazeEvents,1);
    f.call(20202,{index:23,op_type:1});
    assert.equal(new Player(f.repo,f.repo.getRole(f.player.rid)!).read<any>('sevenGoal').counters.mazeEvents,1);
  }finally{f.db.close();}
});

test('maze generates every event cell, enforces branching and cannot reroll a floor', () => {
  const f = fixture();
  try {
    const mz = f.mz(); assert.equal(Object.keys(mz.events).length, 23);
    const before = structuredClone(mz);
    f.call(20205, { index: 12 }); assert.equal(f.last(20205).res, 0); assert.deepEqual(f.mz(), before);
    f.call(20202, { index: 108, op_type: 1 }); assert.equal(f.last(20202).res, 0);
    f.call(20204, { is_diff: 0 }); assert.equal(f.last(20204).res, 0); assert.deepEqual(f.mz(), before);
    f.call(20202, { index: 12, op_type: 1 }); assert.equal(f.last(20202).res, 1);
    assert.equal(mz.events[14].status, 4);
    f.call(20202, { index: 21, op_type: 1 }); assert.equal(f.last(20202).res, 0);
    f.call(20203, { index: 108 }); assert.equal(f.last(20203).res, 0);
  } finally { f.db.close(); }
});

test('maze taverns persist previews, limit each tavern and restore leased formation with HP', () => {
  const f = fixture();
  try {
    f.call(20210, { index: 14 });
    const preview = structuredClone(f.last(20210));
    assert.equal(preview.hero_list.length, 4);
    const reload = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.deepEqual(getMaze(f.ctx, reload).pub[14], f.mz().pub[14]);
    f.call(20202, { index: 14, op_type: 3 }); assert.equal(f.last(20202).res, 0);
    const id = preview.hero_list[0].id;
    f.call(20202, { index: 14, op_type: 3, arg_list: [{ arg: id }] }); assert.equal(f.last(20202).res, 1);
    f.call(20202, { index: 14, op_type: 3, arg_list: [{ arg: preview.hero_list[1].id }] }); assert.equal(f.last(20202).res, 0);
    assert.equal(f.mz().rent.length, 1);
    f.call(20205, { index: 14 }); assert.equal(f.last(20205).res, 1);
    f.call(20210, { index: 23 });
    const second = f.last(20210).hero_list[0].id;
    f.call(20202, { index: 23, op_type: 3, arg_list: [{ arg: second }] }); assert.equal(f.last(20202).res, 1);
    assert.equal(f.mz().rent.length, 2); assert.notEqual(id, second);
    f.call(20216, { embattle_rent_list: [null] }); assert.equal(f.last(20216).res, 0);
    f.call(20216, { embattle_rent_list: [{ pos: 3, id }, { pos: 3, id: second }] }); assert.equal(f.last(20216).res, 0);
    f.call(20216, { embattle_rent_list: [{ pos: 3, id }, { pos: 4, id: second }] }); assert.equal(f.last(20216).res, 1);
    f.mz().hp = { '1': 0, [id]: 4200, [second]: 0 }; f.player.markDirty('maze'); f.player.flush(true);
    f.call(14012, { type: 25, sign: 14 });
    const payload = f.last(14012);
    assert.deepEqual(payload.assist_list.map((h: any) => [h.pos, h.id]), [[3, id]]);
    assert.deepEqual(payload.hp_list.find((h: any) => h.id === id), { rid: 0, id, hp: 4200 });
    assert.equal(payload.hp_list.find((h: any) => h.id === 1).hp, 0);
    const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
    assert.ok(encodeFrame(14012, schemas[14012], payload, { fillDefaults: false }).length > 6);
    f.call(14012, { type: 1, sign: 1 }); assert.deepEqual(f.last(14012).assist_list, []);
    f.call(20216, { embattle_rent_list: [{ pos: 4, id: second }] }); assert.equal(f.last(20216).res, 0);
  } finally { f.db.close(); }
});

test('maze final right-hand herb leads to boss using the native c-2 cursor rule', () => {
  const f = fixture();
  try {
    const mz = f.mz(); mz.events[94].status = 1;
    f.call(20215, { index: 94, use: 1 }); assert.equal(f.last(20215).res, 1);
    assert.equal(mz.index, 27);
    f.call(20202, { index: 108, op_type: 1 }); assert.equal(f.last(20202).res, 1);
    f.call(20202, { index: 12, op_type: 1 }); assert.equal(f.last(20202).res, 0);
  } finally { f.db.close(); }
});

test('maze challenge creates real wire battle, awards only victory and rejects duplicate claims', () => {
  const f = fixture();
  try {
    f.call(20202, { index: 12, op_type: 1 }); f.call(20206, { index: 12 });
    const preview = f.last(20206);
    assert.ok(preview.enemy_hero_list.every((u: any) => u.hp_max > 0 && u.fc > 0));
    f.mz().events[12].enemy!.scale = .001;
    f.call(20205, { index: 12 });
    const battle = f.last(14002);
    assert.equal(f.last(20205).res, 1); assert.equal(battle.type, 22); assert.equal(battle.result, 1);
    assert.ok(battle.round_list.length > 0); assert.equal(f.mz().wins, 1);
    assert.equal(f.mz().events[12].status, 2);
    const coins = getRes(f.player, RES_ATTR.exploit);
    assert.ok(coins > 0);
    f.call(20205, { index: 12 }); assert.equal(f.last(20205).res, 0); assert.equal(getRes(f.player, RES_ATTR.exploit), coins);
    f.call(20212, { index: 12, relic_index: 1 }); assert.equal(f.last(20212).res, 1);
    const relics = structuredClone(f.mz().relics);
    f.call(20212, { index: 12, relic_index: 2 }); assert.equal(f.last(20212).res, 0); assert.deepEqual(f.mz().relics, relics);
    f.call(20202, { index: 25, op_type: 1 }); assert.equal(f.last(20202).res, 0);
    const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
    assert.ok(encodeFrame(14002, schemas[14002], battle, { fillDefaults: false }).length > 6);
    assert.ok(encodeFrame(20206, schemas[20206], preview, { fillDefaults: false }).length > 6);
  } finally { f.db.close(); }
});

test('maze loss is provisional until confirmation, which commits enemy HP and kills the fielded team', () => {
  const f = fixture();
  try {
    f.call(20202, { index: 12, op_type: 1 }); f.call(20206, { index: 12 });
    f.mz().events[12].enemy!.scale = 100;
    f.call(20205, { index: 12 }); assert.equal(f.last(14002).result, 0);
    assert.deepEqual(f.mz().hp, {}); assert.equal(getRes(f.player, RES_ATTR.exploit), 0);
    const pending = structuredClone(f.mz().pending!); assert.equal(pending.index, 12);
    f.call(20207, { index: 21 }); assert.equal(f.last(20207).res, 0);
    f.call(20207, { index: 12 }); assert.equal(f.last(20207).res, 1);
    assert.equal(f.mz().hp[1], 0); assert.equal(f.mz().hp[2], 0);
    assert.deepEqual(f.mz().events[12].enemy_hp, pending.enemy_hp);
    f.call(20207, { index: 12 }); assert.equal(f.last(20207).res, 0);
    f.call(20205, { index: 12 }); assert.equal(f.last(20205).res, 0); assert.equal(f.last(14002), undefined);
    addItem(f.player, 4100000, 1);
    f.call(20218); assert.equal(f.last(20218).res, 1); assert.equal(countItem(f.player, 4100000), 0);
    assert.equal(f.mz().hp[1], 10000); assert.equal(f.mz().hp[2], 10000);
  } finally { f.db.close(); }
});

test('maze herbs preserve corpses, doctor revives and potion rollback preserves inventory and HP', () => {
  const f = fixture();
  try {
    const mz = f.mz(); mz.hp = { '1': 2000, '2': 0 };
    mz.events[52].status = 1;
    f.call(20215, { index: 52, use: 1 }); assert.equal(f.last(20215).res, 1);
    assert.equal(mz.hp[1], 7000); assert.equal(mz.hp[2], 0);
    f.call(20215, { index: 52, use: 1 }); assert.equal(f.last(20215).res, 0);
    mz.events[92].status = 1;
    f.call(20215, { index: 92, use: 1 }); assert.equal(mz.hp[2], 10000);
    addItem(f.player, 4100000, 1); f.player.flush(true);
    const before = structuredClone(f.mz());
    const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { original(...args); throw new Error('injected write failure'); };
    f.call(20218); assert.equal(f.last(20218).res, 0); assert.deepEqual(f.mz(), before);
    assert.equal(countItem(f.player, 4100000), 1); assert.equal(f.last(20217), undefined);
    f.repo.saveModule = original;
    const reloaded = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.deepEqual(getMaze(f.ctx, reloaded), before);
  } finally { f.db.close(); }
});

test('maze chest does not advance floor, claiming twice and difficulty rerolls are rejected', () => {
  const f = fixture();
  try {
    const mz = f.mz(); mz.events[108].status = 3;
    f.call(20219); assert.equal(f.last(20219).res, 1); assert.equal(mz.layer, 1); assert.equal(mz.boss, 1);
    const coins = getRes(f.player, RES_ATTR.exploit);
    f.call(20219); assert.equal(f.last(20219).res, 0); assert.equal(getRes(f.player, RES_ATTR.exploit), coins);
    f.call(20204, { is_diff: 1 }); assert.equal(f.last(20204).res, 0);
    f.call(20204, { is_diff: 0 }); assert.equal(f.last(20204).res, 1); assert.equal(mz.layer, 2);
    assert.equal(Object.keys(mz.events).length, 23);
    f.call(20204, { is_diff: 0 }); assert.equal(f.last(20204).res, 0); assert.equal(mz.layer, 2);
    mz.events[108].status = 3; f.call(20219); f.call(20204, { is_diff: 1 }); assert.equal(f.last(20204).res, 0);
    f.call(20204, { is_diff: 0 }); assert.equal(mz.layer, 3);
    mz.events[108].status = 3; f.call(20219); assert.equal(mz.passed, 1); assert.equal(mz.total_pass, 1); assert.equal(mz.open_diff, 0);
  } finally { f.db.close(); }
});

function shopFixture() {
  const f = fixture();
  f.mz().events[108].status = 3; f.call(20219); f.call(20204, { is_diff: 0 });
  const mz = f.mz();
  const shop = Object.values(f.world.deps.data.sheet('maze_data', 'maze_event_data')).find((r: any) => r.layer === 2 && r.type === 7) as any;
  mz.events[12] = { id: shop.id, type: 7, status: 0, relics: [] };
  return f;
}

test('maze merchant previews four durable slots without selecting a route, and only sells advertised goods', () => {
  const f = shopFixture();
  try {
    addRes(f.player, RES_ATTR.exploit, 1000);
    f.call(20213, { index: 12 });
    const goods = structuredClone(f.last(20213).goods_list);
    assert.equal(goods.length, 4); assert.equal(new Set(goods.map((g: any) => g.shop_id)).size, 4);
    assert.equal(f.mz().events[12].status, 0); assert.equal(f.mz().events[14].status, 0);
    const reload = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.deepEqual(getMaze(f.ctx, reload).shop_shelves![12], goods);
    f.call(20214, { index: 12, shop_id: goods[0].shop_id, num: 1 }); assert.equal(f.last(20214).res, 0);
    f.call(20202, { index: 12, op_type: 4 }); assert.equal(f.last(20202).res, 1);
    const unlisted = Object.values(f.world.deps.data.sheet('maze_data', 'maze_shop')).find((r: any) => r.layer === 2 && !goods.some((g: any) => g.shop_id === r.id)) as any;
    const before = getRes(f.player, RES_ATTR.exploit);
    f.call(20214, { index: 12, shop_id: unlisted.id, num: 1 }); assert.equal(f.last(20214).res, 0);
    f.call(20214, { index: 12, shop_id: goods[0].shop_id, num: 2 }); assert.equal(f.last(20214).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.exploit), before);
    f.call(20214, { index: 12, shop_id: goods[0].shop_id, num: 1 }); assert.equal(f.last(20214).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.exploit), before - goods[0].consume_num);
    const bought = structuredClone(f.last(20213).goods_list);
    assert.equal(bought[0].left_num, 0); assert.deepEqual(bought.slice(1), goods.slice(1));
    f.call(20214, { index: 12, shop_id: goods[0].shop_id, num: 1 }); assert.equal(f.last(20214).res, 0);
    f.call(20213, { index: 12 }); assert.deepEqual(f.last(20213).goods_list, bought);
    const saved = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.deepEqual(getMaze(f.ctx, saved).shop_shelves![12], bought);
    const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
    assert.ok(encodeFrame(20213, schemas[20213], f.last(20213), { fillDefaults: false }).length > 6);
    f.call(20205, { index: 12 }); assert.equal(f.last(20205).res, 1); assert.equal(f.mz().events[12].status, 3);
    f.call(20214, { index: 12, shop_id: goods[1].shop_id, num: 1 }); assert.equal(f.last(20214).res, 0);
  } finally { f.db.close(); }
});

test('maze merchant rolls back money, award, inventory and notices together on a partial write failure', () => {
  const f = shopFixture();
  try {
    addRes(f.player, RES_ATTR.exploit, 1000); f.call(20213, { index: 12 }); f.call(20202, { index: 12, op_type: 4 });
    const good = f.mz().shop_shelves![12][0]; const before = structuredClone(f.mz());
    const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { original(...args); throw new Error('injected merchant write failure'); };
    const coins = getRes(f.player, RES_ATTR.exploit);
    f.call(20214, { index: 12, shop_id: good.shop_id, num: 1 });
    assert.equal(f.last(20214).res, 0); assert.equal(getRes(f.player, RES_ATTR.exploit), coins);
    assert.deepEqual(f.mz(), before); assert.equal(f.last(20213), undefined); assert.equal(f.last(17021), undefined);
    f.repo.saveModule = original;
    const reload = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.deepEqual(getMaze(f.ctx, reload), before); assert.equal(getRes(reload, RES_ATTR.exploit), coins);
    f.call(20214, { index: 12, shop_id: good.shop_id, num: 1 }); assert.equal(f.last(20214).res, 1);
  } finally { f.db.close(); }
});

test('maze order persists over exploration resets, has a fixed deadline and atomically claims rewards', () => {
  const f = fixture();
  try {
    f.call(20232, { exp: 0 }); assert.equal(f.last(20232).res, 0);
    f.player.updateRole({ lev: 75 }); f.call(20230);
    const order = f.last(20230); assert.equal(order.end_time, f.world.now() + 45 * 86400);
    f.mz().zl.exp = 100; f.mz().reset_time = 0;
    f.call(20230); assert.equal(f.last(20230).exp, 100); assert.equal(f.last(20230).end_time, order.end_time);
    f.player.markDirty('maze'); f.player.flush(true);
    const before = structuredClone(f.mz()); const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { original(...args); throw new Error('injected order write failure'); };
    f.call(20232, { exp: 0 }); assert.equal(f.last(20232).res, 0);
    assert.equal(f.last(20231), undefined); assert.equal(f.last(17021), undefined); assert.deepEqual(f.mz(), before);
    f.repo.saveModule = original;
    f.call(20232, { exp: .5 }); assert.equal(f.last(20232).res, 0);
    f.call(20232, { exp: 0 }); assert.equal(f.last(20232).res, 1);
    assert.equal(f.last(20231).exp_award.find((a: any) => a.exp === 0).is_reward, 1);
    f.call(20232, { exp: 0 }); assert.equal(f.last(20232).res, 0);
    const reload = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.deepEqual(getMaze(f.ctx, reload).zl.awards, [0]);
    f.mz().reset_time = 0; f.call(20230); assert.equal(f.last(20230).count_award[0].is_reward, 1);
    f.world.now = () => order.end_time + 1; f.call(20230);
    assert.equal(f.last(20230).id, 2); assert.equal(f.last(20230).exp, 0);
    assert.equal(f.last(20230).end_time, order.end_time + 45 * 86400);
  } finally { f.db.close(); }
});
