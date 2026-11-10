import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {World} from '../src/game/world.ts';
import {GameData} from '../src/data/configLoader.ts';
import {YanshanModule,getYanshanSave} from '../src/game/modules/yanshan.ts';
import {getBag,countItem} from '../src/game/services/item.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {nextYanshanReset} from '../src/game/services/yanshanRules.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config');
function fixture(t:TestContext,fullPass=false){
  const db=new Db(':memory:'),repo=new Repo(db),world=new World({...WORLD_DEPS(data),repo} as never);world.now=()=>Date.parse('2026-11-10T12:00:00+08:00')/1000;
  t.after(()=>{world.stop();db.close();});
  const a=repo.findOrCreateAccount({account:'yanshan-authority',zoneId:1}),p=world.createPlayer(repo.createRole({accountId:a.id,zoneId:1,name:'炎山来源',lev:220,career:1,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:Array.from({length:12},(_,i)=>createHero(105010,i+1,220,9)),next_id:13,max_num:100,buy_count:0});p.set('formation',{pos:{1:1,2:2,3:3,4:4,5:5,6:6}});
  const barriers=Array.from({length:fullPass?10:4},(_,i)=>i+1),round={cond:{},stars:Object.fromEntries(barriers.map(b=>[b,3])),passed:Object.fromEntries(barriers.map(b=>[b,1])),firstGot:Object.fromEntries(barriers.map(b=>[b,1])),starClaimed:[] as number[],passClaimed:0};
  p.set('yanshan',{difficulty:0,rounds:{0:round},teams:[],perfect:0,notice:0,needReset:0,opened:1,nextReset:nextYanshanReset(world.now())});getBag(p);assert.ok(p.flush(true));
  const initial=structuredClone(getYanshanSave(p)),packets:{cmd:number;data:any}[]=[],handlers=new Map<number,Function>(),session:any={player:p,world,send:(cmd:number,data:unknown)=>packets.push({cmd,data:structuredClone(data)})};
  new YanshanModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
  const call=(star=10)=>{packets.length=0;handlers.get(11336)!({cmd:11336,data:{star},session,world,reply:session.send});return packets.find(packet=>packet.cmd===11336)!.data;};
  const writeRaw=(raw:string)=>db.run("UPDATE role_module SET data=? WHERE rid=? AND module='yanshan'",raw,p.rid);
  const tamper=(change:(save:typeof initial)=>void)=>{const save=structuredClone(initial);change(save);writeRaw(JSON.stringify(save));};
  const state=()=>structuredClone({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),globals:db.all('SELECT * FROM global_kv ORDER BY k'),pending:{dirty:p.dirtyCount,yanshan:p.peek('yanshan'),bag:p.peek('bag'),proof:p.peek('pending-proof')}});
  return{db,repo,world,p,initial,packets,call,writeRaw,tamper,state};
}

test('already claimed ten-star SQL evidence cannot be hidden by a healthy stale warm cache to grant another 500 items',t=>{
  const f=fixture(t);f.tamper(save=>{save.rounds[0].starClaimed=[10];});const before=f.state();
  assert.equal(f.call().res,0);assert.equal(countItem(f.p,1000140),0);assert.deepEqual(f.state(),before);assert.ok(!f.packets.some(p=>p.cmd===11330));
});

test('malformed actual SQL cannot be overwritten by a healthy warm cache while issuing a star reward',t=>{
  const f=fixture(t);f.p.set('pending-proof',{n:7});f.writeRaw('{broken');const before=f.state();
  assert.equal(f.call().res,0);assert.equal(countItem(f.p,1000140),0);assert.deepEqual(f.state(),before);
});

test('malformed persisted star evidence rejects without spending or replacing unrelated pending state',t=>{
  const f=fixture(t);f.tamper(save=>{save.rounds[0].stars[1]=-1;});f.p.set('pending-proof',{n:8});const before=f.state();
  assert.equal(f.call().res,0);assert.equal(countItem(f.p,1000140),0);assert.deepEqual(f.state(),before);
});

test('explicit dirty pending claim rollback cannot erase durable claimed evidence and regrant a tier',t=>{
  const f=fixture(t);f.tamper(save=>{save.rounds[0].starClaimed=[10];});f.p.set('yanshan',structuredClone(f.initial));const before=f.state();
  assert.equal(f.call().res,0);assert.equal(countItem(f.p,1000140),0);assert.deepEqual(f.state(),before);
});

test('a durable terminal-box claim cannot be hidden by stale pending progress',t=>{
  const f=fixture(t,true);f.tamper(save=>{save.rounds[0].passClaimed=1;});const before=f.state();
  assert.equal(f.call(9999).res,0);assert.deepEqual(f.state(),before);
});

test('legitimate ten-star claim grants exactly 500 once and survives a fresh Player read',t=>{
  const f=fixture(t);assert.equal(f.call().res,1);assert.equal(countItem(f.p,1000140),500);
  assert.deepEqual(getYanshanSave(new Player(f.repo,f.repo.getRole(f.p.rid)!)).rounds[0].starClaimed,[10]);
  const before=f.state();assert.equal(f.call().res,0);assert.equal(countItem(f.p,1000140),500);assert.deepEqual(f.state(),before);
});

test('saveAll refuses a stale claimed ledger without committing other dirty modules',t=>{
  const f=fixture(t);f.tamper(save=>{save.rounds[0].starClaimed=[10];});f.p.set('pending-proof',{n:9});
  const before=f.db.all('SELECT * FROM role_module ORDER BY rid,module');assert.equal(f.p.saveAll(),false);
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),before);assert.ok(f.p.dirtyCount>0);
});

test('a fresh repository and Player protect durable claims before any yanshan getter registers a validator',t=>{
  const f=fixture(t);f.tamper(save=>{save.rounds[0].starClaimed=[10];});const coldRepo=new Repo(f.db),cold=new Player(coldRepo,coldRepo.getRole(f.p.rid)!);
  cold.set('yanshan',structuredClone(f.initial));const before=f.db.all('SELECT * FROM role_module ORDER BY rid,module');
  assert.equal(cold.flush(true),false);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY rid,module'),before);assert.equal(cold.dirtyCount,1);
});
