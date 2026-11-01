import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { ActivityDrawModule } from '../src/game/modules/activity/draw.ts';
import { getActivitySave } from '../src/game/modules/activity/common.ts';
import { grantPairsCtx, newGrantAcc } from '../src/game/modules/activity/util.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { addRes, getRes, getWallet,getByLabel } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import {horseDrawSchedule} from '../src/game/services/horseDrawSchedule.ts';

const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const account = repo.findOrCreateAccount({ account: 'activity-draw-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'DrawProof', lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(repo, row), packets: any[] = [], handlers = new Map<number, any>();
  player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 1, buy_count: 0 });
  player.set('formation', { pos: { '6': 1 } });
  let now = Date.parse('2026-10-20T10:00:00+08:00') / 1000;
  const world: any = { now: () => now, deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, warn() {}, error() {} } };
  const session: any = { player, world, send(cmd: number, value: any) {
    encodeFrame(cmd, schemas[cmd], value, { fillDefaults: true }); packets.push({ cmd, data: structuredClone(value) });
  } };
  new ActivityDrawModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  // Seed legacy draw state explicitly; panel reads no longer create fixture data.
  const activity = getActivitySave(player);
  activity.pjsets = { wish: 0, had: {}, remain: 60, free_at: 0, gold_date: '', gold_used: 0, first_red: 0 };
  activity.charger = { total: 0, claimed: [], free_at: 0, gold_date: '', gold_used: 0 };
  activity.jade = { wish: {}, total: 0, claimed: [], free_at: 0, gold_date: '', gold_used: 0, first_red: 0 };
  player.markDirty('activity');
  call(30607); call(30611); call(19305); getBag(player); getWallet(player); player.flush(true); packets.length = 0;
  const state = (subject = player) => structuredClone({ activity: getActivitySave(subject), wallet: getWallet(subject), bag: getBag(subject), hero: getHeroes(subject) });
  return { db, repo, data, player, call, packets, session, world, state, reload: () => state(new Player(repo, repo.getRole(player.rid)!)), setNow: (value: number) => now = value };
}

function randomSequence<T>(values: number[], action: () => T): T {
  const original = Math.random; let index = 0;
  Math.random = () => values[index++ % values.length];
  try { return action(); } finally { Math.random = original; }
}

test('activity item rewards preserve exact named-fragment quantities even when the hero roster is full', () => {
  const f = fixture(); try {
    const acc = newGrantAcc();
    f.player.commitMutation(() => grantPairsCtx({ session: f.session, world: f.world } as any, f.player, [{ base_id: 105130, num: 50 }, { base_id: 105130, num: 30 }], acc));
    assert.equal(countItem(f.player, 105130), 80); assert.equal(getHeroes(f.player).heroes.length, 1);
    assert.equal(acc.heroes, 0); assert.equal(acc.rewards.get(105130), 80); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('point-hero draw respects the two-percent library weight and grants fifty configured wish fragments at pity', () => {
  const f = fixture(); try {
    const info = f.call(30607), wish = info.wish_show_list[0].base_id;
    assert.equal(f.call(30608, { base_id: wish }).res, 1);
    addItem(f.player,1000400,1);f.player.flush(true);
    // 0.9 lies in the ordinary hero-fragment library, not the 0.98+ wish library.
    assert.equal(randomSequence([0.9, 0], () => f.call(30609, { times: 1 })).res, 1);
    assert.equal(countItem(f.player, wish), 0); assert.equal(getHeroes(f.player).heroes.length, 1);
    const save: any = getActivitySave(f.player).pjsets; save.remain = 1;
    addItem(f.player, 1000400, 1); f.player.markDirty('activity'); f.player.flush(true);
    const result = randomSequence([0, 0], () => f.call(30609, { times: 1 }));
    assert.equal(result.res, 1); assert.equal(result.remain_stage, 60); assert.equal(result.had_times, 1);
    assert.equal(countItem(f.player, wish), 50); assert.equal(countItem(f.player, 1000400), 0);
    assert.equal(getHeroes(f.player).heroes.length, 1);
    assert.equal(f.packets.find(p => p.cmd === 17021).data.notice_type, 11);
    assert.equal(f.packets.find(p => p.cmd === 17021).data.list.find((p: any) => p.base_id === wish).num, 50);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('jade wishes expose nine real material libraries, separate red-jade families and reject synthetic demon choices atomically', () => {
  const f = fixture(); try {
    const libs = f.call(19306).wish_show_list; assert.equal(libs.length, 9); assert.ok(libs.every((l: any) => l.lib_id !== 990001));
    assert.ok(libs.every((l: any) => l.items.length === 4), 'native TgysWishItem has exactly four item controls');
    const red = libs.filter((l: any) => l.lib_name.includes('红玉石'));
    assert.equal(red.length, 5); assert.ok(red.every((l: any) => l.items.length === 4));
    assert.equal(new Set(red.flatMap((l: any) => l.items.map((i: any) => i.base_id))).size, 20);
    assert.equal(f.call(19307, { wish_show_list: [{ lib_id: 1001002, base_id: 4000102 }] }).res, 1);
    const before = f.state();
    for (const wish_show_list of [[{ lib_id: 990001, base_id: 505010 }], [{ lib_id: 1001005, base_id: 4000511 }],
      [{ lib_id: 1001002, base_id: 4000202 }, { lib_id: 1001002, base_id: 4000302 }]]) {
      assert.equal(f.call(19307, { wish_show_list }).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
    }
    assert.equal(f.call(19307, { wish_show_list: [{ lib_id: 1001002, base_id: 0 }] }).res, 1);
    assert.equal((getActivitySave(f.player).jade!.wish as any)['1001002'], undefined);
  } finally { f.db.close(); }
});

test('jade wish doubles selection weight rather than guaranteeing its reward and ignores old fake demon pity', () => {
  const f = fixture(); try {
    f.call(19307, { wish_show_list: [{ lib_id: 1001002, base_id: 4000102 }] });
    const jade: any = getActivitySave(f.player).jade; jade.pity = 29; f.player.markDirty('activity');
    addItem(f.player, 1000380, 1); f.player.flush(true);
    // Blue library at 0.5, wished share is 2/5: 0.5 selects the next jade, not the wish.
    let result = randomSequence([0.5, 0.5], () => f.call(19308, { times: 1 }));
    assert.equal(result.res, 1); assert.equal(result.item_list[0].base_id, 4000202);
    result = randomSequence([0.5, 0.3], () => f.call(19308, { times: 1 }));
    assert.equal(result.item_list[0].base_id, 4000102); assert.equal(countItem(f.player, 4000102), 1);
    assert.equal(countItem(f.player, 4000202), 1); assert.equal(getHeroes(f.player).heroes.length, 1);
    assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

for (const [cmd, fragment] of [[30609, 'pjsets'], [30612, 'charger'], [19308, 'jade']] as const) {
  test(`draw ${cmd} rejects malformed batches without free-use, payment, reward or state changes`, () => {
    const f = fixture(); try {
      const before = f.state();
      for (const times of [0, -1, 2, 1.5, 11, 256, NaN]) {
        assert.equal(f.call(cmd, { times }).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
        assert.equal(f.packets.some(p => p.cmd === 17021), false);
      }
    } finally { f.db.close(); }
  });
  test(`draw ${cmd} rolls back partial database writes, free marker, resources, pity and consumption before retry`, () => {
    const f = fixture(); try {
      addRes(f.player, RES_ATTR.gold, 10000); f.player.flush(true);
      const transaction = f.repo.transaction.bind(f.repo);
      for (const times of [1, 10]) {
        const before = f.state();
        f.repo.transaction = action => transaction(() => { action(); throw Error('draw-write-failure'); });
        assert.equal(f.call(cmd, { times }).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
        assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
        f.repo.transaction = transaction; assert.equal(f.call(cmd, { times }).res, 1);
        assert.deepEqual(f.reload(), f.state()); assert.ok(f.packets.some(p => p.cmd === 17021));
      }
      assert.equal((getActivitySave(f.player)[fragment] as any).gold_used, cmd===30609?11:10);
    } finally { f.db.close(); }
  });
}

for (const [cmd, fragment] of [[30613, 'charger'], [19309, 'jade']] as const) {
  test(`stage ${cmd} commits its reward and claim marker together and rejects duplicates after re-login`, () => {
    const f = fixture(); try {
      (getActivitySave(f.player)[fragment] as any).total = 10; f.player.markDirty('activity'); f.player.flush(true);
      const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
      f.repo.transaction = action => transaction(() => { action(); throw Error('stage-write-failure'); });
      assert.equal(f.call(cmd, { stage: 10 }).res, 0); assert.deepEqual(f.state(), before); assert.deepEqual(f.reload(), before);
      assert.equal(f.packets.some(p => p.cmd === 17021), false);
      f.repo.transaction = transaction; assert.equal(f.call(cmd, { stage: 10 }).res, 1); assert.deepEqual(f.reload(), f.state());
      const claimed = f.state(); assert.equal(f.call(cmd, { stage: 10 }).res, 0); assert.deepEqual(f.state(), claimed);
    } finally { f.db.close(); }
  });
}

test('draw gold allowance uses Shanghai world midnight and paid batches preserve the free single draw', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.gold, 100000); f.player.flush(true);
    f.setNow(Date.parse('2026-10-20T23:59:59+08:00') / 1000);
    for (let i = 0; i < 2; i++) assert.equal(f.call(30612, { times: 10 }).res, 1);
    const before = f.state(); assert.equal(f.call(30612, { times: 10 }).res, 0); assert.deepEqual(f.state(), before);
    assert.equal(f.call(30611).left_free_times, 1);
    assert.equal(f.call(30612, { times: 1 }).res, 1); assert.equal(getRes(f.player, RES_ATTR.gold), 96000);
    f.setNow(Date.parse('2026-10-21T00:00:00+08:00') / 1000);
    assert.equal(f.call(30611).remain_draw_num, 20); assert.equal(f.call(30612, { times: 10 }).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), 94000); assert.deepEqual(f.reload(), f.state());
  } finally { f.db.close(); }
});

test('horse event expiry is fixed,real140-level gate rejects both draw and stage claim',()=>{
 const f=fixture();try{const first=f.call(30611);f.setNow(f.world.now()+1800);assert.equal(f.call(30611).end_time,first.end_time);
  const save:any=getActivitySave(f.player).charger;save.total=10;f.player.markDirty('activity');f.player.row.lev=139;f.player.flush(true);
  const before=f.state();assert.equal(f.call(30611).status,0);assert.equal(f.call(30612,{times:1}).res,0);assert.equal(f.call(30613,{stage:10}).res,0);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
});
test('horse paid daily allowance cannot be replenished by moving world clock backwards',()=>{
 const f=fixture();try{addRes(f.player,RES_ATTR.gold,100000);f.player.flush(true);f.call(30612,{times:10});
  f.setNow(Date.parse('2026-10-21T10:00:00+08:00')/1000);f.call(30612,{times:10});assert.equal(f.call(30611).remain_draw_num,10);
  f.setNow(Date.parse('2026-10-20T10:00:00+08:00')/1000);assert.equal(f.call(30611).remain_draw_num,10);
  assert.equal(f.call(30612,{times:10}).res,1);assert.equal(f.call(30611).remain_draw_num,0);assert.equal(f.call(30612,{times:10}).res,0);
  f.setNow(Date.parse('2026-10-21T10:00:00+08:00')/1000);assert.equal(f.call(30611).remain_draw_num,0);
 }finally{f.db.close();}
});

test('horse six real terms rotate weekly,preserve free cooldown and reset only period rewards with rollback rejection',()=>{
 const f=fixture();try{const initial=f.call(30611);assert.equal(initial.term_id,1);assert.equal(initial.end_time,Date.parse('2026-10-26T00:00:00+08:00')/1000-1);
  assert.equal(f.call(30612,{times:10}).res,0); // no gold,tickets,or free ten
  assert.equal(f.call(30612,{times:1}).res,1);const old:any=getActivitySave(f.player).charger;old.total=30;old.claimed=[10];f.player.markDirty('activity');f.player.flush(true);
  const cooldown=old.free_at;f.setNow(Date.parse('2026-10-26T00:00:00+08:00')/1000);const next=f.call(30611);assert.equal(next.term_id,2);assert.equal(next.cur_stage,0);assert.ok(next.stage_list.every((r:any)=>r.status===0));
  assert.equal(f.call(30612,{times:1}).res,1);const current:any=getActivitySave(f.player).charger;assert.equal(current.term_id,2);assert.equal(current.total,1);assert.deepEqual(current.claimed,[]);assert.ok(current.free_at>cooldown);
  const before=f.state();f.setNow(Date.parse('2026-10-20T10:00:00+08:00')/1000);assert.equal(f.call(30611).status,0);assert.equal(f.call(30612,{times:1}).res,0);assert.equal(f.call(30613,{stage:10}).res,0);assert.deepEqual(f.state(),before);
  for(let n=0;n<7;n++){f.setNow(Date.parse('2026-10-19T00:00:00+08:00')/1000+n*7*86400);assert.equal(horseDrawSchedule(f.world).config.term_id,n%6+1);}
 }finally{f.db.close();}
});
test('horse legacy save migration preserves cumulative,claims,cooldown and limits;new-period write failure restores old period',()=>{
 const f=fixture();try{const act=getActivitySave(f.player);act.charger={total:30,claimed:[10],free_at:f.world.now()+100,gold_date:'2026-10-20',gold_used:7};f.player.markDirty('activity');addItem(f.player,1000410,10);f.player.flush(true);
  const query=f.call(30611);assert.equal(query.cur_stage,30);assert.equal(query.left_free_times,0);assert.equal(query.remain_draw_num,13);assert.equal(query.stage_list[0].status,2);
  assert.equal(f.call(30612,{times:10}).res,1);const save:any=getActivitySave(f.player).charger;assert.equal(save.total,40);assert.deepEqual(save.claimed,[10]);assert.equal(save.gold_used,7);assert.equal(save.term_id,1);
  f.setNow(Date.parse('2026-10-26T12:00:00+08:00')/1000);const before=f.state(),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{write(...args);throw Error('new term partial write');};
  assert.equal(f.call(30612,{times:1}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.reload(),before);f.repo.saveModule=write;assert.equal(f.call(30612,{times:1}).res,1);assert.equal((getActivitySave(f.player).charger as any).total,1);
 }finally{f.db.close();}
});
test('horse real server-day8 boundary follows Shanghai midnight and rejects before opening',()=>{
 const f=fixture();try{f.world.deps.config.openTime=Date.parse('2026-10-20T18:00:00+08:00')/1000;
  f.setNow(Date.parse('2026-10-26T23:59:59+08:00')/1000);assert.equal(f.call(30611).status,0);assert.equal(f.call(30612,{times:1}).res,0);
  f.setNow(Date.parse('2026-10-27T00:00:00+08:00')/1000);assert.equal(f.call(30611).status,1);assert.equal(f.call(30612,{times:1}).res,1);
 }finally{f.db.close();}
});
test('horse gold confirmation delivers promised5000 grass per paid draw while free/tickets grant pool only',()=>{
 const f=fixture();try{addRes(f.player,RES_ATTR.gold,10000);addItem(f.player,1000410,1);f.player.flush(true);
  const grass=()=>getByLabel(f.player,'horse_exp');const initial=grass();
  randomSequence([0,0],()=>f.call(30612,{times:1}));assert.equal(grass()-initial,20000);
  randomSequence([0,0],()=>f.call(30612,{times:1}));assert.equal(grass()-initial,40000);
  randomSequence([0,0],()=>f.call(30612,{times:1}));assert.equal(grass()-initial,65000);
  randomSequence([0,0],()=>f.call(30612,{times:10}));assert.equal(grass()-initial,315000);
  assert.equal(getRes(f.player,RES_ATTR.gold),7780);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});

test('point real recovery=-1 grants no free draw and pays exactly500/5000 plus promised experience',()=>{
 const f=fixture();try{assert.equal(f.call(30607).left_free_times,-1);assert.equal(f.call(30607).next_free_time,0);
  const before=f.state();assert.equal(f.call(30609,{times:1}).res,0);assert.deepEqual(f.state(),before);
  addRes(f.player,RES_ATTR.gold,10000);f.player.flush(true);
  for(const times of [1,10]){const exp=getRes(f.player,RES_ATTR.hero_exp);randomSequence([0,0],()=>assert.equal(f.call(30609,{times}).res,1));const list=f.packets.find(p=>p.cmd===17021).data.list;
   assert.equal(getRes(f.player,RES_ATTR.hero_exp)-exp,list.filter((r:any)=>r.base_id===13).reduce((n:number,r:any)=>n+r.num,0));
   assert.ok(list.find((r:any)=>r.base_id===13).num>=5000*times);}
  assert.equal(getRes(f.player,RES_ATTR.gold),4500);assert.equal(f.call(30607).remain_gold_draw_num,9);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});

test('point two-day wish rotation has fixed expiry, resets period progress only and rejects time rollback',()=>{
 const f=fixture();try{const first=f.call(30607);assert.equal(first.term_id,1);assert.equal(first.end_time,Date.parse('2026-10-21T00:00:00+08:00')/1000-1);
  const wish=first.wish_show_list[0].base_id;f.call(30608,{base_id:wish});const old:any=getActivitySave(f.player).pjsets;old.remain=1;old.had={[wish]:2};old.gold_date='2026-10-21';old.gold_used=7;addItem(f.player,1000400,1);f.player.markDirty('activity');f.player.flush(true);
  f.setNow(Date.parse('2026-10-21T00:00:00+08:00')/1000);const next=f.call(30607);assert.equal(next.term_id,2);assert.equal(next.wish_item_bid,0);assert.equal(next.remain_stage,60);assert.equal(next.remain_gold_draw_num,13);
  assert.equal(f.call(30609,{times:1}).res,1);assert.equal((getActivitySave(f.player).pjsets as any).term_id,2);const before=f.state();
  f.setNow(Date.parse('2026-10-20T00:00:00+08:00')/1000);assert.equal(f.call(30607).remain_draw_num,0);assert.equal(f.call(30608,{base_id:wish}).res,0);assert.equal(f.call(30609,{times:1}).res,0);assert.deepEqual(f.state(),before);
 }finally{f.db.close();}
});

test('point level150/server-day30 and jade level125 are enforced on all mutations',()=>{
 const f=fixture();try{const wish=f.call(30607).wish_show_list[0].base_id;f.player.row.lev=149;f.player.flush(true);
  const before=f.state();for(const [cmd,args] of [[30608,{base_id:wish}],[30609,{times:1}],[30610,{}]] as const)assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.state(),before);
  f.player.row.lev=150;f.world.deps.config.openTime=Date.parse('2026-10-01T18:00:00+08:00')/1000;
  f.setNow(Date.parse('2026-10-29T23:59:59+08:00')/1000);assert.equal(f.call(30608,{base_id:f.call(30607).wish_show_list[0].base_id}).res,0);
  f.setNow(Date.parse('2026-10-30T00:00:00+08:00')/1000);assert.equal(f.call(30608,{base_id:f.call(30607).wish_show_list[0].base_id}).res,1);
  f.player.row.lev=124;f.player.flush(true);assert.equal(f.call(19305).status,0);const low=f.state();
  for(const [cmd,args] of [[19307,{wish_show_list:[]}],[19308,{times:1}],[19309,{stage:10}],[19310,{}]] as const)assert.equal(f.call(cmd,args).res,0);assert.deepEqual(f.state(),low);
  f.player.row.lev=125;assert.equal(f.call(19305).status,1);assert.equal(f.call(19308,{times:1}).res,1);
 }finally{f.db.close();}
});

test('jade fixed weekly rotation preserves cooldown/paid quota and atomically resets wishes and stage claims',()=>{
 const f=fixture();try{const first=f.call(19305);assert.equal(first.unique_id,1026005);assert.equal(first.end_time,Date.parse('2026-10-26T00:00:00+08:00')/1000-1);
  assert.equal(f.call(19307,{wish_show_list:[]}).res,1);
  const old:any=getActivitySave(f.player).jade;old.total=30;old.claimed=[10];old.wish={'1001002':4000102};old.free_at=Date.parse('2026-10-27T00:00:00+08:00')/1000;old.gold_date='2026-10-26';old.gold_used=7;addItem(f.player,1000380,1);f.player.markDirty('activity');f.player.flush(true);
  f.setNow(Date.parse('2026-10-26T00:00:00+08:00')/1000);const next=f.call(19305);assert.equal(next.unique_id,1027005);assert.equal(next.cur_stage,0);assert.equal(next.left_free_times,0);assert.equal(next.remain_draw_num,13);
  const before=f.state(),transaction=f.repo.transaction.bind(f.repo);f.repo.transaction=action=>transaction(()=>{action();throw Error('jade-period-write');});assert.equal(f.call(19308,{times:1}).res,0);assert.deepEqual(f.reload(),before);assert.deepEqual(f.state(),before);f.repo.transaction=transaction;
  assert.equal(f.call(19308,{times:1}).res,1);const save:any=getActivitySave(f.player).jade;assert.equal(save.total,1);assert.deepEqual(save.claimed,[]);assert.deepEqual(save.wish,{});assert.equal(save.gold_used,7);assert.equal(save.free_at,old.free_at);
  const durable=f.state();f.setNow(Date.parse('2026-10-20T10:00:00+08:00')/1000);assert.equal(f.call(19305).status,0);assert.equal(f.call(19308,{times:1}).res,0);assert.deepEqual(f.state(),durable);
 }finally{f.db.close();}
});

test('jade paid draws grant promised5000 experience each, free/tickets grant pool only and bag arrives before success',()=>{
 const f=fixture();try{addRes(f.player,RES_ATTR.gold,10000);addItem(f.player,1000380,1);f.player.flush(true);const exp=getRes(f.player,RES_ATTR.hero_exp);
  for(let n=0;n<2;n++)randomSequence([0.5,0],()=>assert.equal(f.call(19308,{times:1}).res,1));assert.equal(getRes(f.player,RES_ATTR.hero_exp),exp);
  for(const times of [1,10]){const old=getRes(f.player,RES_ATTR.hero_exp);randomSequence([0.5,0],()=>assert.equal(f.call(19308,{times}).res,1));assert.equal(getRes(f.player,RES_ATTR.hero_exp)-old,5000*times);}
  assert.equal(getRes(f.player,RES_ATTR.gold),7780);assert.deepEqual(f.reload(),f.state());
 }finally{f.db.close();}
});
