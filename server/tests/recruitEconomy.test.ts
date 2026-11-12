import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { RecruitModule } from '../src/game/modules/recruit.ts';
import { DailyTaskModule, getDailyTaskSave } from '../src/game/modules/dailyTask.ts';
import { getHeroes, createHero, heroCapacity } from '../src/game/modules/hero.ts';
import { getBag, addItem, countItem } from '../src/game/services/item.ts';
import { getWallet, addRes, getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture() {
  const db = new Db(':memory:'); const repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'recruit-economy', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Recruit', career: 0, sex: 1, realm: 0, lev: 1, gold: 0 });
  const player = new Player(repo, row); const data = new GameData('data/config');
  const packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000,
    log: { info() {}, error() {}, warn() {} }, broadcast() {}, getOnline() { return session; } };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  const handlers = new Map<number, any>();
  for (const m of [new RecruitModule(), new DailyTaskModule()]) m.register({ on: (cmd, h) => handlers.set(cmd, h) });
  player.set('hero', { next_id: 1, heroes: [], max_num: 100, buy_count: 0 });
  player.set('recruit', { warFreeAt: world.now(), famousFreeAt: world.now(), pityCount: 0, warFirst: 1 });
  addRes(player, RES_ATTR.gold, 10000); addRes(player, RES_ATTR.energy, 1000);
  addItem(player, 1000070, 10); addItem(player, 1000080, 10);
  handlers.get(30501)({ data: {}, world, session }); player.flush(true);
  const call = (type: number, times: number) => { packets.length = 0; handlers.get(30402)({ data: { type, times }, world, session }); };
  const info = () => { packets.length = 0; handlers.get(30401)({ data: {}, world, session }); };
  const save = (p = player) => structuredClone({ heroes: getHeroes(p), bag: getBag(p), wallet: getWallet(p),
    recruit: p.get('recruit', () => ({})), daily: getDailyTaskSave(p), vip: p.get('recharge', () => ({})) });
  return { db, repo, player, session, world, packets, call, info, save, last: () => packets.findLast(p => p.cmd === 30402)?.data };
}

test('seven-day war recruitment uses the real paid ten-draw and rolls back its counter with partial SQL', () => {
  const f=fixture();try {
    f.world.modules=[{name:'sevenGoal'}];f.world.now=()=>f.player.row.created_at+1;
    const original=f.repo.saveModule.bind(f.repo),before=f.db.all('SELECT * FROM role_module ORDER BY module');
    f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('goal counter partial SQL');};
    f.call(1,10);assert.equal(f.last().res,0);assert.equal(f.player.read('sevenGoal'),undefined);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before);
    f.repo.saveModule=original;f.call(1,10);assert.equal(f.last().res,1);
    assert.equal(new Player(f.repo,f.repo.getRole(f.player.rid)!).read<any>('sevenGoal').counters.warRecruit,10);
    f.call(1,10);assert.equal(f.last().res,0);assert.equal(f.player.read<any>('sevenGoal').counters.warRecruit,10);
    f.call(3,1);assert.equal(f.last().res,1);assert.equal(f.player.read<any>('sevenGoal').counters.warRecruit,10);
  }finally{f.db.close();}
});

test('ten draws require ten slots before spending anything; invalid inputs are inert', () => {
  const f = fixture(); try {
    /**
     * ★ 2026-10-29 **上限口径改了**（见 `heroCapacity`）：从"直接读存档 `max_num`"
     * 改成"VIP 基础容量 + 已购买"，而**基础容量最低就是 100**
     * ⇒ 再靠 `max_num = 9` 造"只剩 9 格"造不出来了 ✗
     * 语义不变（"格子不够要整批拒绝、且不消耗"），只是**构造方式**改成
     * "把武将**填到只剩 9 格**" ✓
     */
    {
      const hs = getHeroes(f.player);
      while (hs.heroes.length < heroCapacity(f.player) - 9) hs.heroes.push(createHero(101010, hs.next_id++, 1, 1));
    }
    f.player.markDirty('hero'); f.player.flush(true);
    const before = f.save();
    for (const [type, times] of [[1, 10], [3, 10], [2, 10], [1, 2], [4, 1], [1, 0]]) {
      f.call(type, times); assert.equal(f.last().res, 0); assert.deepEqual(f.save(), before);
    }
    f.call(1, 10); assert.equal(f.last().msg, '武将背包剩余空间不足');
  } finally { f.db.close(); }
});

test('tavern ten-draw credits every actual summon toward the configured three-summon daily task', () => {
  for (const type of [1, 2, 3]) {
    const f = fixture(); try {
      f.call(type, 10); assert.equal(f.last().res, 1);
      const daily = getDailyTaskSave(f.player).tasks['3'];
      assert.equal(daily.progress, 3, `recruit type ${type}`); assert.equal(daily.status, 1);
      const restored = new Player(f.repo, f.repo.getRole(f.player.rid)!);
      assert.deepEqual(getDailyTaskSave(restored).tasks['3'], daily);
      assert.ok(f.packets.some(p => p.cmd === 30502 && p.data.task_id === 3 && p.data.progress === 3));
    } finally { f.db.close(); }
  }
});

test('tavern initializes the score threshold before the first info packet without spending saved points', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.call_score, 700); f.info();
    assert.equal(getRes(f.player, RES_ATTR.call_score_max), 1000);
    assert.equal(getRes(f.player, RES_ATTR.call_score), 700);
    const role = f.packets.findIndex(p => p.cmd === 12011), info = f.packets.findIndex(p => p.cmd === 30401);
    assert.ok(role >= 0 && role < info); assert.equal(f.packets[role].data.call_score_max, 1000);
    const restored = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal(getRes(restored, RES_ATTR.call_score_max), 1000); assert.equal(getRes(restored, RES_ATTR.call_score), 700);
  } finally { f.db.close(); }
});

test('friendship and gold balances reach the native client before the summon success callback', () => {
  for (const type of [2, 3]) {
    const f = fixture(); try {
      if (type === 3) { getBag(f.player).items = []; f.player.markDirty('bag'); }
      f.call(type, 1); assert.equal(f.last().res, 1);
      const role = f.packets.findIndex(p => p.cmd === 12011), reply = f.packets.findIndex(p => p.cmd === 30402);
      assert.ok(role >= 0 && role < reply, `type ${type}: ${f.packets.map(p => p.cmd)}`);
      assert.equal(f.packets[role].data.energy, getRes(f.player, RES_ATTR.energy));
      assert.equal(f.packets[role].data.gold, getRes(f.player, RES_ATTR.gold));
      assert.equal(f.packets[role].data.call_score, getRes(f.player, RES_ATTR.call_score));
    } finally { f.db.close(); }
  }
});

test('score threshold initialization rolls back on storage failure and retries without changing points', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.call_score, 700); f.player.flush(true);
    const before = f.save(), persist = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); throw new Error('injected threshold write'); };
    f.info();
    assert.equal(f.packets.some(p => p.cmd === 30401 || p.cmd === 12011), false);
    assert.deepEqual(f.save(), before);
    assert.deepEqual(f.save(new Player(f.repo, f.repo.getRole(f.player.rid)!)), before);
    f.repo.saveModule = persist; f.info();
    assert.equal(getRes(f.player, RES_ATTR.call_score_max), 1000);
    assert.equal(getRes(f.player, RES_ATTR.call_score), 700);
    assert.ok(f.packets.some(p => p.cmd === 30401));
    assert.deepEqual(f.save(new Player(f.repo, f.repo.getRole(f.player.rid)!)), f.save());
  } finally { f.db.close(); }
});

test('recruit costs, hero batch, pity, cooldown and tasks roll back after partial DB writes', () => {
  const f = fixture(); try {
    f.save(); f.player.flush(true); const before = f.save();
    const persist = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (rid, mod, value) => { persist(rid, mod, value); if (++writes === 2) throw new Error('injected partial write'); };
    f.call(3, 10); assert.equal(writes, 2); assert.equal(f.last().res, 0);
    assert.equal(f.packets.some(p => p.cmd === 20000), false);
    assert.deepEqual(f.save(), before);
    assert.deepEqual(f.save(new Player(f.repo, f.repo.getRole(f.player.rid)!)), before);
    f.repo.saveModule = persist;
    f.call(3, 10); assert.equal(f.last().res, 1); assert.equal(getHeroes(f.player).heroes.length, 10);
    assert.equal(countItem(f.player, 1000080), 0); assert.equal(countItem(f.player, 1000070), 10);
    assert.deepEqual(f.save(new Player(f.repo, f.repo.getRole(f.player.rid)!)), f.save());
  } finally { f.db.close(); }
});

test('tavern uses distinct wine, wallet friendship and gold EXP; cooldown survives reload', () => {
  const f = fixture(); try {
    f.call(1, 10); assert.equal(f.last().res, 1); assert.equal(countItem(f.player, 1000070), 0);
    assert.equal(countItem(f.player, 1000080), 10);
    f.call(2, 10); assert.equal(f.last().res, 1); assert.equal(getRes(f.player, RES_ATTR.energy), 0);
    f.call(3, 10); assert.equal(f.last().res, 1); assert.equal(countItem(f.player, 1000080), 0);
    addItem(f.player, 1000080, 9);
    const gold = getRes(f.player, RES_ATTR.gold); const exp = getRes(f.player, RES_ATTR.hero_exp);
    f.call(3, 10); assert.equal(f.last().res, 1);
    assert.equal(countItem(f.player, 1000080), 9); assert.equal(getRes(f.player, RES_ATTR.gold), gold - 2000);
    assert.equal(getRes(f.player, RES_ATTR.hero_exp), exp + 50000);
    f.world.now = () => 1800086401;
    f.call(3, 1); assert.equal(f.last().res, 1);
    const nextReset = (Math.floor((f.world.now() + 10800) / 86400) + 1) * 86400 - 10800;
    assert.equal(f.last().next_famous_time, nextReset - f.world.now(), 'Protocol reports seconds to the next 05:00 reset');
    const reloaded = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal(reloaded.get<any>('recruit', () => ({})).famousFreeAt, f.world.now());
    assert.equal(getRes(reloaded, RES_ATTR.gold), gold - 2000); assert.equal(countItem(reloaded, 1000080), 9);
  } finally { f.db.close(); }
});

test('draws award reference recruitment points and wine-famous EXP; point draw has a recharge gate, not a recharge cost', () => {
  const f = fixture(); try {
    const exp = getRes(f.player, RES_ATTR.hero_exp);
    f.call(1, 1); assert.equal(getRes(f.player, RES_ATTR.call_score), 1);
    f.call(2, 1); assert.equal(getRes(f.player, RES_ATTR.call_score), 3);
    f.call(3, 1); assert.equal(getRes(f.player, RES_ATTR.call_score), 23);
    assert.equal(getRes(f.player, RES_ATTR.hero_exp), exp + 5000);
    assert.equal(getRes(f.player, RES_ATTR.call_score_max), 1000);
    addRes(f.player, RES_ATTR.call_score, 977);
    f.call(4, 1); assert.equal(f.last().res, 0);
    addRes(f.player, RES_ATTR.money, 100);
    f.call(4, 10); assert.equal(f.last().res, 0);
    f.call(4, 1); assert.equal(f.last().res, 1);
    assert.equal(getRes(f.player, RES_ATTR.call_score), 0);
    assert.equal(getRes(f.player, RES_ATTR.money), 100);
    assert.equal(getHeroes(f.player).heroes.at(-1)!.star, 5);
    assert.deepEqual(f.save(new Player(f.repo, f.repo.getRole(f.player.rid)!)), f.save());
  } finally { f.db.close(); }
});

test('free recruitment resets at 05:00 China time, not midnight or 24 hours after use', () => {
  const f = fixture(); try {
    const at = (date: string) => Math.floor(Date.parse(date) / 1000);
    f.world.now = () => at('2026-10-17T23:59:00+08:00');
    Object.assign(f.player.get<any>('recruit', () => ({})), { warFreeAt: 0, famousFreeAt: 0 });
    f.call(1, 1); assert.equal(f.last().res, 1); assert.equal(f.last().next_war_time, 18060);
    const wine = countItem(f.player, 1000070);
    f.world.now = () => at('2026-10-18T00:01:00+08:00');
    f.call(3, 1); assert.equal(f.last().res, 1);
    assert.equal(f.last().next_war_time, 17940); assert.equal(f.last().next_famous_time, 17940);
    f.world.now = () => at('2026-10-18T04:59:59+08:00');
    f.call(1, 1); assert.equal(countItem(f.player, 1000070), wine - 1);
    assert.equal(f.last().next_war_time, 1);
    f.world.now = () => at('2026-10-18T05:00:00+08:00');
    f.call(1, 1); assert.equal(countItem(f.player, 1000070), wine - 1);
    assert.equal(f.last().next_war_time, 86400);
    const reloaded = new Player(f.repo, f.repo.getRole(f.player.rid)!);
    assert.equal(reloaded.get<any>('recruit', () => ({})).warFreeAt, f.world.now());
  } finally { f.db.close(); }
});

test('only famous draws affect pity; a five-star early in a batch retains later draws; hidden heroes excluded', () => {
  const f = fixture(); const random = Math.random;
  try {
    f.player.get<any>('recruit', () => ({})).pityCount = 29;
    Math.random = () => 0;
    f.call(1, 1); f.call(2, 1);
    assert.equal(f.player.get<any>('recruit', () => ({})).pityCount, 29);
    f.call(3, 10); assert.equal(f.last().res, 1);
    assert.equal(f.player.get<any>('recruit', () => ({})).pityCount, 9);
    const heroes = getHeroes(f.player).heroes;
    assert.equal(heroes[2].star, 5);
    for (const h of heroes) {
      const base = f.world.deps.data.record('hero_data', 'heroBase', h.base_id);
      assert.equal(Number(base.is_hidden ?? 0), 0); assert.notEqual(Number(base.realm), 5);
    }
  } finally { Math.random = random; f.db.close(); }
});

test('all paid draw pools reject a whole single or ten batch before uint32 score overflow',()=>{
  for(const type of [1,2,3])for(const times of [1,10]){
    const f=fixture();try{
      f.save();const bonus=({1:1,2:2,3:20} as any)[type]*times;getWallet(f.player).res[String(RES_ATTR.call_score)]=0xffffffff-bonus+1;f.player.markDirty('wallet');f.player.flush(true);f.player.set('pending-recruit-boundary',{value:1});
      const before=f.save(),dirty=f.player.dirtyCount,sql=f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',f.player.rid);
      f.call(type,times);assert.equal(f.last().res,0,`${type}/${times}`);assert.match(f.last().msg,/积分.*上限/);assert.deepEqual(f.save(),before);assert.equal(f.player.dirtyCount,dirty);assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',f.player.rid),sql);
      assert.equal(f.packets.some(p=>[12011,20000,30502].includes(p.cmd)),false);
    }finally{f.db.close();}
  }
});

test('recruit permits exact uint32 score and famous EXP ceilings, persists heroes and rejects the next draw',()=>{
  for(const type of [1,2,3]){
    const f=fixture();try{
      const wallet=getWallet(f.player);wallet.res[String(RES_ATTR.call_score)]=0xffffffff-({1:1,2:2,3:20} as any)[type];if(type===3)wallet.res[String(RES_ATTR.hero_exp)]=0xffffffff-5000;f.player.markDirty('wallet');f.player.flush(true);
      f.call(type,1);assert.equal(f.last().res,1);assert.equal(getRes(f.player,RES_ATTR.call_score),0xffffffff);assert.equal(getHeroes(f.player).heroes.length,1);if(type===3)assert.equal(getRes(f.player,RES_ATTR.hero_exp),0xffffffff);
      const reloaded=new Player(f.repo,f.repo.getRole(f.player.rid)!);assert.equal(getRes(reloaded,RES_ATTR.call_score),0xffffffff);assert.equal(getHeroes(reloaded).heroes.length,1);
      const before=f.save();f.call(type,1);assert.equal(f.last().res,0);assert.deepEqual(f.save(),before);
    }finally{f.db.close();}
  }
});

test('famous recruit EXP overflow leaves wine, pity, heroes and daily/VIP tasks untouched',()=>{
  for(const times of [1,10]){const f=fixture();try{
    f.save();getWallet(f.player).res[String(RES_ATTR.hero_exp)]=0xffffffff-5000*times+1;f.player.markDirty('wallet');f.player.flush(true);const before=f.save();
    f.call(3,times);assert.equal(f.last().res,0);assert.match(f.last().msg,/武将经验.*上限/);assert.deepEqual(f.save(),before);assert.equal(f.packets.some(p=>[12011,20000,30502].includes(p.cmd)),false);
  }finally{f.db.close();}}
});

test('friendship recruit refuses malformed or unrepresentable raw balances before truncation',()=>{
  for(const attr of [RES_ATTR.energy,RES_ATTR.call_score])for(const value of [-1,100.5,NaN,Infinity,'invalid',null,0x100000000]){
    const f=fixture();try{
      f.save();getWallet(f.player).res[String(attr)]=value as any;f.player.markDirty('wallet');const before=f.save(),dirty=f.player.dirtyCount;
      f.call(2,1);assert.equal(f.last().res,0,`${attr}/${value}`);assert.deepEqual(f.save(),before);assert.equal(f.player.dirtyCount,dirty);
    }finally{f.db.close();}
  }
});

test('a pristine rejected recruit never creates or dirties default modules',()=>{
  const f=fixture();try{
    const row=f.repo.createRole({accountId:f.player.row.account_id,zoneId:1,name:'BareReject',career:1,sex:1,realm:1,lev:1,gold:0}),p=new Player(f.repo,row);f.session.player=p;
    for(const [type,times] of [[999,1],[2,1],[3,10],[1,10]]){f.call(type,times);assert.equal(f.last().res,0);assert.equal(p.dirtyCount,0);for(const module of ['hero','recruit','wallet','bag'])assert.equal(p.read(module),undefined,module);assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=?',p.rid),[]);}
  }finally{f.db.close();}
});

test('first free recruit write-after failure restores absence of default modules and retry creates exactly one hero',()=>{
  const f=fixture();try{
    const row=f.repo.createRole({accountId:f.player.row.account_id,zoneId:1,name:'BareRetry',career:1,sex:1,realm:1,lev:1,gold:0}),p=new Player(f.repo,row);f.session.player=p;
    const save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);throw Error('first recruit write-after failure');};
    f.call(1,1);assert.equal(f.last().res,0);assert.equal(p.dirtyCount,0);for(const module of ['hero','recruit','wallet','bag'])assert.equal(p.read(module),undefined,module);assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=?',p.rid),[]);assert.equal(f.packets.some(p=>[12011,20000,30502].includes(p.cmd)),false);
    f.repo.saveModule=save;f.call(1,1);assert.equal(f.last().res,1);assert.equal(getHeroes(p).heroes.length,1);assert.equal(getRes(p,RES_ATTR.call_score),1);assert.equal(p.read<any>('recruit').warFreeAt,f.world.now());
  }finally{f.db.close();}
});

test('initialized recruit information is read-only and never creates a default recruit module',()=>{
  const f=fixture();try{
    const row=f.repo.createRole({accountId:f.player.row.account_id,zoneId:1,name:'BareInfo',career:1,sex:1,realm:1,lev:1,gold:0}),p=new Player(f.repo,row);f.session.player=p;
    p.set('wallet',{res:{[RES_ATTR.call_score]:700,[RES_ATTR.call_score_max]:1000}});p.flush(true);p.set('pending-recruit-info',{value:8});
    const dirty=p.dirtyCount,sql=f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',p.rid);
    for(let i=0;i<3;i++){f.info();const r=f.packets.find(p=>p.cmd===30401)!.data;assert.equal(r.free_war,1);assert.equal(r.free_famous,1);assert.equal(r.init_left_times,30);assert.equal(p.read('recruit'),undefined);assert.equal(p.dirtyCount,dirty);assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',p.rid),sql);assert.equal(f.packets.some(p=>p.cmd===12011),false);}
  }finally{f.db.close();}
});

test('pristine score-threshold write-after failure leaves no wallet/recruit defaults and retry saves exactly1000',()=>{
  const f=fixture();try{
    const row=f.repo.createRole({accountId:f.player.row.account_id,zoneId:1,name:'BareInit',career:1,sex:1,realm:1,lev:1,gold:0}),p=new Player(f.repo,row);f.session.player=p;
    const save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);throw Error('pristine info write-after failure');};
    f.info();assert.equal(f.packets.some(p=>[12011,30401].includes(p.cmd)),false);assert.equal(p.dirtyCount,0);assert.equal(p.read('wallet'),undefined);assert.equal(p.read('recruit'),undefined);assert.deepEqual(f.db.all('SELECT * FROM role_module WHERE rid=?',p.rid),[]);
    f.repo.saveModule=save;f.info();assert.equal(f.packets.find(p=>p.cmd===12011)!.data.call_score_max,1000);assert.equal(getRes(new Player(f.repo,f.repo.getRole(p.rid)!),RES_ATTR.call_score_max),1000);assert.equal(p.read('recruit'),undefined);assert.ok(f.packets.some(p=>p.cmd===30401));
  }finally{f.db.close();}
});

test('recruit information canonicalizes the fixed score threshold without corrupting saved points',()=>{
  for(const value of [NaN,Infinity,'invalid',null,-1,1000.5,'1000']){
    const f=fixture();try{
      const w=getWallet(f.player);w.res[String(RES_ATTR.call_score)]=700;w.res[String(RES_ATTR.call_score_max)]=value as any;f.player.markDirty('wallet');f.player.flush(true);
      f.info();assert.equal(getWallet(f.player).res[String(RES_ATTR.call_score_max)],1000,String(value));assert.equal(getRes(f.player,RES_ATTR.call_score),700);assert.equal(getRes(new Player(f.repo,f.repo.getRole(f.player.rid)!),RES_ATTR.call_score_max),1000);assert.ok(f.packets.some(p=>p.cmd===30401));
    }finally{f.db.close();}
  }
});
