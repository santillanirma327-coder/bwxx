import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {World} from '../src/game/world.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {YanshanModule, getYanshanSave} from '../src/game/modules/yanshan.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {getBag, countItem} from '../src/game/services/item.ts';
import {getWallet, getRes} from '../src/game/services/wallet.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {nextYanshanReset} from '../src/game/services/yanshanRules.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const MAX=0x7fffffff;
type Action='clear'|'star'|'pass';
function fixture(t:TestContext, action:Action){
  const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');
  const world=new World({...WORLD_DEPS(data),repo});world.now=()=>1794283200;
  t.after(()=>{world.stop();db.close();});
  const account=repo.findOrCreateAccount({account:'yanshan-bounds',zoneId:1});
  let p=world.createPlayer(repo.createRole({accountId:account.id,zoneId:1,name:'炎山奖励',lev:220,career:0,sex:1,realm:0,gold:0}));
  p.set('hero',{heroes:Array.from({length:12},(_,i)=>createHero(105010,i+1,220,9)),next_id:13,max_num:100,buy_count:0});
  p.set('formation',{pos:{1:1,2:2,3:3,4:4,5:5,6:6}});
  const keys=action==='clear'?[]:Array.from({length:10},(_,i)=>i+1);
  p.set('yanshan',{difficulty:0,rounds:{0:{cond:{},stars:Object.fromEntries(keys.map(b=>[b,3])),passed:Object.fromEntries(keys.map(b=>[b,1])),firstGot:Object.fromEntries(keys.map(b=>[b,1])),starClaimed:[],passClaimed:0}},
    teams:[48,49].map((type,i)=>({type,pos_list:Array.from({length:6},(_,j)=>({pos:j+1,id:i*6+j+1}))})),perfect:0,notice:0,needReset:0,opened:1,nextReset:nextYanshanReset(world.now())});
  getBag(p);getWallet(p);assert.ok(p.flush(true));
  const cmd=action==='clear'?11331:11336,args=action==='clear'?{barriers_id:1}:{star:action==='star'?10:9999};
  const item=action==='pass'?1000141:1000140,gain=action==='clear'?600:500;
  const packets:any[]=[],handlers=new Map<number,any>();new YanshanModule().register({on:(id,h)=>handlers.set(id,h)});
  const snapshot=()=>structuredClone({roles:db.all('SELECT * FROM role'),modules:db.all('SELECT * FROM role_module ORDER BY module'),records:db.all('SELECT * FROM battle_record'),globals:db.all('SELECT * FROM global_kv ORDER BY k'),
    memory:{dirty:p.dirtyCount,yanshan:p.peek('yanshan'),bag:p.peek('bag'),wallet:p.peek('wallet'),proof:p.peek('proof')}});
  return{db,repo,data,world,get p(){return p;},item,gain,packets,snapshot,
    reload(){p=world.createPlayer(repo.getRole(p.rid)!);},cold:()=>new Player(new Repo(db),repo.getRole(p.rid)!),
    call(){packets.length=0;const session:any={player:p,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};handlers.get(cmd)({cmd,data:args,session,world,reply:session.send});return packets.findLast(v=>v.cmd===cmd)?.data;},
    reward(raw:unknown){const sheet=action==='clear'?'2':'3',row=data.sheet<any>('dungeon_flame_path_data',sheet)['1'];row[action==='clear'?'award':action==='star'?'ten_star_award':'pass_award']=raw;},
  };
}
for(const action of ['clear','star','pass'] as const){
  test(`Yanshan ${action} overflow preserves entitlement; exact signed maximum persists once`,t=>{
    const f=fixture(t,action),bag=getBag(f.p);bag.items.push({id:1000,base_id:f.item,num:MAX-f.gain+1,bind:1});bag.next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));f.p.set('proof',{keep:7});
    const before=f.snapshot();assert.equal(f.call().res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.packets.length,1);
    getBag(f.p).items[0].num--;f.p.markDirty('bag');assert.equal(f.call().res,1);assert.equal(countItem(f.cold(),f.item),MAX);assert.deepEqual(f.repo.loadModule(f.p.rid,'proof',null),{keep:7});
    f.call();assert.equal(countItem(f.cold(),f.item),MAX);
  });
  for(const source of ['warm-sql','cold-sql','pending'])for(const key of ['bag','wallet'])test(`Yanshan ${action} rejects malformed ${source}/${key} and repair retries`,t=>{
    const f=fixture(t,action),original=structuredClone(f.p.read(key)),raw=f.db.get<{data:string}>('SELECT data FROM role_module WHERE rid=? AND module=?',f.p.rid,key)!.data;
    const bad=key==='wallet'?{res:{'-3':-1}}:{items:[{id:1,base_id:f.item,num:-1}],next_id:2};
    if(source==='pending')f.p.set(key,bad);else{f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(bad),f.p.rid,key);if(source==='cold-sql')f.reload();}
    f.p.set('proof',{keep:8});const before=f.snapshot();assert.equal(f.call().res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.packets.length,1);
    if(source==='pending')f.p.set(key,original);else f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,key);
    if(source==='cold-sql')f.reload();assert.equal(f.call().res,1);assert.equal(countItem(f.cold(),f.item),f.gain);
  });
  for(const key of ['bag','wallet'])test(`Yanshan ${action} rejects unreadable warm ${key} SQL without overwriting it`,t=>{
    const f=fixture(t,action);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,key);const before=f.snapshot();assert.equal(f.call().res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.packets.length,1);
  });
  test(`Yanshan ${action} aliases share uint32 balance and experience keeps int64 range`,t=>{
    const f=fixture(t,action);f.reward({0:{type:'gain',label:'coin',num:1},1:{type:'gain',label:'item',base_id:4,num:1},2:{type:'gain',label:'exp',num:3}});
    getWallet(f.p).res[RES_ATTR.coin]=0xffffffff-1;getWallet(f.p).res[RES_ATTR.exp]=0xffffffff;f.p.markDirty('wallet');assert.ok(f.p.flush(true));
    const before=f.snapshot();assert.equal(f.call().res,0);assert.deepEqual(f.snapshot(),before);
    getWallet(f.p).res[RES_ATTR.coin]--;f.p.markDirty('wallet');assert.equal(f.call().res,1);assert.equal(getRes(f.cold(),RES_ATTR.coin),0xffffffff);assert.equal(getRes(f.cold(),RES_ATTR.exp),0xffffffff+3);
  });
  test(`Yanshan ${action} allocator rejects unrenderable IDs and accepts signed maximum`,t=>{
    const f=fixture(t,action);getBag(f.p).next_id=MAX+1;f.p.markDirty('bag');assert.ok(f.p.flush(true));const before=f.snapshot();assert.equal(f.call().res,0);assert.deepEqual(f.snapshot(),before);
    getBag(f.p).next_id=MAX;f.p.markDirty('bag');assert.equal(f.call().res,1);assert.equal(getBag(f.cold()).items[0].id,MAX);
  });
  test(`Yanshan ${action} repeated item descriptors cannot split an overflowing stack`,t=>{
    const f=fixture(t,action),bag=getBag(f.p);bag.items.push({id:1000,base_id:f.item,num:MAX-1,bind:1});bag.next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));
    f.reward({0:{type:'gain',label:'item',base_id:f.item,num:1},1:{type:'gain',label:'item',base_id:f.item,num:1}});
    const before=f.snapshot();assert.equal(f.call().res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.packets.length,1);
  });
  test(`Yanshan ${action} preserves unchanged legacy high stacks`,t=>{
    const f=fixture(t,action),bag=getBag(f.p);bag.items.push({id:1000,base_id:1000001,num:MAX+1,bind:1});bag.next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));
    assert.equal(f.call().res,1);assert.equal(countItem(f.cold(),f.item),f.gain);assert.equal(getBag(f.cold()).items[0].num,MAX+1);
  });
  for(const invalid of ['uint32-overflow','boolean-amount','bad-bind'])test(`Yanshan ${action} refuses invalid descriptor ${invalid} without consuming progress`,t=>{
    const f=fixture(t,action);f.reward({0:{type:'gain',label:'item',base_id:f.item,num:invalid==='uint32-overflow'?0x100000000:invalid==='boolean-amount'?true:1,...(invalid==='bad-bind'?{bind:2}:{})}});
    const before=f.snapshot();assert.equal(f.call().res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.packets.length,1);
  });
  for(const at of [1,2,3])test(`Yanshan ${action} partial SQL write ${at} rolls back reward/claim and retries`,t=>{
    const f=fixture(t,action),bag=getBag(f.p);bag.items.push({id:1000,base_id:f.item,num:MAX-f.gain,bind:1});bag.next_id=1001;f.p.markDirty('bag');assert.ok(f.p.flush(true));f.p.set('proof',{keep:9});
    const before=f.snapshot(),write=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{write(...args);if(++writes===at)throw Error('yanshan-partial');};
    assert.equal(f.call().res,0);assert.equal(writes,at);assert.deepEqual(f.snapshot(),before);assert.equal(f.packets.length,1);
    f.repo.saveModule=write;assert.equal(f.call().res,1);assert.equal(countItem(f.cold(),f.item),MAX);
  });
}
test('Yanshan unchanged legacy high assets remain usable; unsafe experience increase rolls back',t=>{
  const f=fixture(t,'star');getWallet(f.p).res[RES_ATTR.coin]=0x100000000;getWallet(f.p).res[RES_ATTR.exp]=Number.MAX_SAFE_INTEGER;f.p.markDirty('wallet');assert.ok(f.p.flush(true));
  f.reward({0:{type:'gain',label:'exp',num:1}});const before=f.snapshot();assert.equal(f.call().res,0);assert.deepEqual(f.snapshot(),before);
  f.reward({0:{type:'gain',label:'item',base_id:f.item,num:f.gain}});assert.equal(f.call().res,1);assert.equal(getRes(f.cold(),RES_ATTR.coin),0x100000000);
});
