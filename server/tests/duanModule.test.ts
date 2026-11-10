import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {DuanModule} from '../src/game/modules/duan.ts';
import {createHero} from '../src/game/services/heroState.ts';
import {duanState,duanSave} from '../src/game/services/duanState.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {startDuanMatch,settleDuanMatch,replayDuanRecord} from '../src/game/services/duanMatches.ts';

const anchor=Date.parse('2026-11-02T00:00:00+08:00')/1000;
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());let now=anchor+9*86400;
 const account=repo.findOrCreateAccount({account:'duan-entry',zoneId:1}),row=repo.createRole({accountId:account.id,zoneId:1,name:'段位入口',lev:160,career:0,sex:1,realm:0,gold:0});let p=new Player(repo,row,()=>now);
 p.set('wallet',{res:{'-3':1000}});p.set('hero',{heroes:Array.from({length:7},(_,i)=>createHero(105010+i*10,i+1)),next_id:8,max_num:100,buy_count:0});p.set('formation',{pos:{1:1,3:2}});assert.ok(p.flush(true));
 const packets:any[]=[],handlers=new Map<number,any>(),world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,openTime:anchor,worldLevel:160}},now:()=>now,log:{error(){}}};
 const session:any={get player(){return p;},world,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};new DuanModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const ctx=(cmd:number,args:any)=>({cmd,data:args,world,session,reply:(id:number,value:any)=>session.send(id,value)} as any);
 return{db,repo,data,world,packets,get p(){return p;},ctx,clock(n:number){now=n;},cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},
  sql:()=>db.all('SELECT * FROM role_module ORDER BY module'),gold:()=>repo.loadModule<any>(p.rid,'wallet',null).res['-3'],
  state:()=>duanState(ctx(14301,{sys_type:1})),seed(){const s=duanState(ctx(14301,{}));p.commitMutation(()=>duanSave(ctx(14301,{}),s));return s;},
  raw(module:string,value:unknown){db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(value),p.rid,module);},
  call(cmd=14301,args:any={sys_type:1}){packets.length=0;handlers.get(cmd)(ctx(cmd,args));return packets.findLast(v=>v.cmd===cmd)?.data;}};
}
const list=[{type:20,pos_list:[{pos:4,id:1}]},{type:21,pos_list:[{pos:5,id:2}]}];
test('three real wins trigger the first promotion; exact original rank reward commits once and survives cold',t=>{
 const f=fixture(t),start=anchor+9*86400;f.p.read<any>('hero').heroes[0].lev=100;f.p.markDirty('hero');assert.ok(f.p.flush(true));
 const a=f.repo.findOrCreateAccount({account:'rank-reward-defense',zoneId:1}),p=new Player(f.repo,f.repo.createRole({accountId:a.id,zoneId:1,name:'首达实战防守',lev:160,career:0,sex:1,realm:0,gold:0}));p.set('hero',{heroes:[createHero(105010,1,1,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});assert.ok(p.flush(true));
 for(let i=0;i<3;i++){f.clock(start+i*4);const ctx=f.ctx(14302,{type:0,is_skip:0,sys_type:1});startDuanMatch(ctx);f.clock(start+i*4+3);const battle=settleDuanMatch(ctx)!;assert.equal(battle.win,true);replayDuanRecord(ctx,battle.recordIds[0]);if(i<2)assert.equal(f.call(14312,{level:2,sys_type:1}).res,0);if(i===1)assert.deepEqual(f.call().adv_res_list,[{res:2}]);}
 assert.equal(f.state().progress.level,2);const before=f.sql(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='kfLol')throw Error('partial-rank-reward');};assert.equal(f.call(14312,{level:2,sys_type:1}).res,0);assert.deepEqual(f.sql(),before);assert.ok(!f.packets.some(p=>p.cmd===17021));f.repo.saveModule=save;
 assert.equal(f.call(14312,{level:2,sys_type:1}).res,1);assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-78'],400);assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'bag',null).items.map((i:any)=>[i.base_id,i.num]),[[1000090,3],[1000600,50]]);f.cold();assert.deepEqual(f.call().level_rewards,[{level:2}]);assert.equal(f.call(14312,{level:2,sys_type:1}).res,0);
});
test('rank reward after inheritance starts above the inherited rank and never pays inherited tiers',t=>{
 const f=fixture(t),s=f.seed();s.progress.level=s.progress.maxLevel=18;f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),s));f.clock(anchor+21*86400);const next=f.state();assert.equal(next.initialLevel,10);assert.deepEqual(f.call().level_rewards.map((r:any)=>r.level),[2,3,4,5,6,7,8,9,10]);const before=f.sql();for(const level of [2,10,11])assert.equal(f.call(14312,{level,sys_type:1}).res,0);assert.deepEqual(f.sql(),before);
 next.progress.level=11;next.progress.maxLevel=12;f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),next));assert.equal(f.call(14312,{level:12,sys_type:1}).res,0);assert.equal(f.call(14312,{level:11,sys_type:2}).res,0);assert.equal(f.call(14312,{level:11,sys_type:1}).res,1);assert.deepEqual(f.state().rewards,[11]);assert.equal(f.state().archive[0].initialLevel,1);assert.equal(f.call(14312,{level:12,sys_type:1}).res,1);
});
test('malformed original first reward configuration never grants a partial prize or marks the tier',t=>{const f=fixture(t),s=f.seed();s.progress.level=s.progress.maxLevel=2;f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),s));const row=f.data.record<any>('kfdan_data','2',2)!;row.new_first_award[1].num=-1;const before=f.sql();assert.equal(f.call(14312,{level:2,sys_type:1}).res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.state().rewards,[]);});
for(const offset of [0,1])test('first rank reward keeps exact honour uint32 boundary '+offset,t=>{const f=fixture(t),s=f.seed();s.progress.maxLevel=2;f.p.set('wallet',{res:{'-78':4294966895+offset}});f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),s));const before=f.sql();assert.equal(f.call(14312,{level:2,sys_type:1}).res,offset?0:1);if(offset){assert.deepEqual(f.sql(),before);assert.deepEqual(f.state().rewards,[]);}else assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-78'],4294967295);});
for(const level of [0,1,3,23,'2',null,undefined])test('first rank exact next tier rejects malformed or skipping request '+level,t=>{const f=fixture(t),s=f.seed();s.progress.maxLevel=3;f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),s));const before=f.sql();assert.equal(f.call(14312,{level,sys_type:1}).res,0);assert.deepEqual(f.sql(),before);});
test('season start marker is immutable and its reward list cannot include inherited, skipped or unearned tiers',t=>{const f=fixture(t),s=f.seed();s.progress.maxLevel=12;f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),s));const before=f.sql();s.initialLevel=10;assert.throws(()=>f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),s)));assert.deepEqual(f.sql(),before);for(const rewards of [[3],[2,4],[2,2],[13]]){const bad=structuredClone(s);bad.initialLevel=1;bad.rewards=rewards;assert.throws(()=>f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),bad)));assert.deepEqual(f.sql(),before);}});
test('older WIP missing start marker reconstructs inheritance from preserved prior season; insufficient evidence refuses rewards',t=>{const f=fixture(t),s=f.seed();s.progress.level=s.progress.maxLevel=18;f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),s));f.clock(anchor+21*86400);const next=f.state();next.progress.maxLevel=11;delete next.initialLevel;f.p.commitMutation(()=>duanSave(f.ctx(14301,{}),next));assert.equal(f.call(14312,{level:2,sys_type:1}).res,0);assert.equal(f.call(14312,{level:11,sys_type:1}).res,1);assert.equal(f.state().initialLevel,10);});
test('panel and main-team fallback are complete detached projections without SQL/default writes',t=>{
 const f=fixture(t),before=f.sql(),dirty=f.p.dirtyCount,panel=f.call();
 assert.deepEqual(panel,{season_id:1,season_start_time:anchor,season_end_time:anchor+21*86400,area_id:1,level:1,max_level:1,level_exp:0,cache_exp:0,point:1000,adv_res_list:[],level_rewards:[],rank:0,left_count:3,left_buy_count:5,match_status:0,is_skip:0,free_count:3,today_buy_count:0,sys_type:1,is_new:1});
 assert.deepEqual(f.call(14310,{}),{list:[{type:20,pos_list:[{pos:1,id:1},{pos:3,id:2}]},{type:21,pos_list:[]}]});assert.equal(f.p.peek('kfLol'),undefined);assert.equal(f.p.dirtyCount,dirty);assert.deepEqual(f.sql(),before);
});
test('both original teams are committed before success and survive cold reload',t=>{
 const f=fixture(t),send=f.ctx(0,{}).session.send;f.ctx(0,{}).session.send=(id:number,value:any)=>{if(id===14311&&value.res===1)assert.deepEqual(f.repo.loadModule<any>(f.p.rid,'kfLol',null).teams,{20:{4:1},21:{5:2}});send(id,value);};
 assert.equal(f.call(14311,{list}).res,1);f.cold();assert.deepEqual(f.call(14310,{}),{list});assert.equal(f.gold(),1000);
});
const invalidLists:any[]=[undefined,null,{},[],[...list,list[0]],[{type:1,pos_list:[]}],[{type:20,pos_list:null}],[{type:20,pos_list:[]}],
 [{type:'20',pos_list:[{pos:1,id:1}]}],...[0,7,'1',1.5].map(pos=>[{type:20,pos_list:[{pos,id:1}]}]),
 ...[0,999,'1',1.5,2147483648].map(id=>[{type:20,pos_list:[{pos:1,id}]}]),
 [{type:20,pos_list:[{pos:1,id:1},{pos:1,id:2}]}],[{type:20,pos_list:[{pos:1,id:1},{pos:2,id:1}]}],
 [{type:20,pos_list:[{pos:1,id:1}]},{type:21,pos_list:[{pos:2,id:1}]}],
 [{type:20,pos_list:Array.from({length:7},(_,i)=>({pos:i+1,id:i+1}))}]];
for(const value of invalidLists)test('invalid original formation is refused atomically '+JSON.stringify(value),t=>{const f=fixture(t),before=f.sql();assert.equal(f.call(14311,{list:value}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.peek('kfLol'),undefined);});
test('partial first-team edit preserves existing second team and checks duplicates against it',t=>{
 const f=fixture(t);assert.equal(f.call(14311,{list}).res,1);assert.equal(f.call(14311,{list:[{type:20,pos_list:[{pos:2,id:2}]}]}).res,0);assert.equal(f.call(14311,{list:[{type:20,pos_list:[{pos:2,id:3}]}]}).res,1);assert.deepEqual(f.call(14310,{}).list,[{type:20,pos_list:[{pos:2,id:3}]},list[1]]);
});
test('saved roster ownership is checked instead of silently dropping missing heroes',t=>{const f=fixture(t),s=f.seed();s.teams={20:{1:999}};f.p.set('kfLol',s);const before=f.sql();assert.equal(f.call(14310,{}),undefined);assert.equal(f.call(14311,{list}).res,0);assert.deepEqual(f.sql(),before);});
test('matching freezes formation edits',t=>{const f=fixture(t);assert.equal(f.call(14302,{type:0,is_skip:0,sys_type:1}).res,1);const before=f.sql();assert.equal(f.call(14311,{list}).res,0);assert.deepEqual(f.sql(),before);});
test('linked avatar and donor cannot occupy different ranked teams',t=>{
 const f=fixture(t),avatar=createHero(506010,1,1,5),donor=createHero(105010,2,100,10);avatar.link_id=2;donor.link_id=1;donor.stage=5;donor.wake_lev=1;
 f.p.set('hero',{heroes:[avatar,donor],next_id:3,max_num:100,buy_count:0});f.p.set('formation',{pos:{1:1}});assert.ok(f.p.flush(true));const before=f.sql();assert.equal(f.call(14311,{list}).res,0);assert.deepEqual(f.sql(),before);
});
for(const patch of [{exp:31},{exp:30,adv:[]},{exp:30,adv:[0,0,0]},{exp:30,adv:[1]},{exp:0,adv:[0]}])for(const source of ['warm','cold','pending'])test('configured progression refuses '+source+JSON.stringify(patch),t=>{
 const f=fixture(t),s=f.seed();Object.assign(s.progress,patch);if(source==='pending')f.p.set('kfLol',s);else{f.raw('kfLol',s);if(source==='cold')f.cold();}const before=f.sql();assert.equal(f.call(),undefined);assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);
});
test('first five purchases use exact original prices and do not consume paid chances',t=>{
 const f=fixture(t);let gold=1000;for(const [i,price]of [50,50,50,100,150].entries()){assert.equal(f.call(14313).res,1);gold-=price;assert.equal(f.gold(),gold);const panel=f.call();assert.equal(panel.left_count,4+i);assert.equal(panel.left_buy_count,4-i);assert.equal(panel.free_count,3);assert.equal(panel.today_buy_count,i+1);assert.equal(f.state().quota.paidUsed,0);}
 const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);f.cold();assert.equal(f.call().left_count,8);assert.equal(f.call().left_buy_count,0);
});
test('purchase acknowledgment observes both durable quota and wallet',t=>{const f=fixture(t),session=f.ctx(0,{}).session,send=session.send;session.send=(id:number,v:any)=>{if(id===14313&&v.res===1){assert.equal(f.gold(),950);assert.equal(f.repo.loadModule<any>(f.p.rid,'kfLol',null).quota.bought,1);}send(id,v);};assert.equal(f.call(14313).res,1);});
for(const cmd of [14311,14313])test(`partial SQL failure in ${cmd} rolls back memory and database before retry`,t=>{
 const f=fixture(t),before=f.sql(),write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{write(...args);if(args[1]==='kfLol')throw Error('partial-ranked-write');};
 assert.equal(f.call(cmd,cmd===14311?{list}:{sys_type:1}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.peek('kfLol'),undefined);assert.equal(f.p.read<any>('wallet').res['-3'],1000);f.repo.saveModule=write;
 assert.equal(f.call(cmd,cmd===14311?{list}:{sys_type:1}).res,1);f.cold();assert.equal(f.call().today_buy_count,cmd===14313?1:0);
});
test('insufficient wallet refuses before any quota/default becomes durable',t=>{const f=fixture(t);f.p.set('wallet',{res:{'-3':49}});assert.ok(f.p.flush(true));const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.peek('kfLol'),undefined);});
test('own pending resource gain remains valid and is atomically included in a purchase',t=>{const f=fixture(t);f.p.read<any>('wallet').res['-3']=1100;f.p.markDirty('wallet');assert.equal(f.call(14313).res,1);assert.equal(f.gold(),1050);});
for(const source of ['warm','cold','pending'])for(const module of ['kfLol','wallet'])test(`malformed ${module}/${source} refuses purchase without save`,t=>{
 const f=fixture(t);f.seed();if(source==='pending')f.p.set(module,null);else{f.raw(module,null);if(source==='cold')f.cold();}const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);
});
test('valid newer SQL wallet cannot be replaced by warm pending gold',t=>{const f=fixture(t);f.p.read('wallet');f.raw('wallet',{res:{'-3':900}});const before=f.sql();assert.equal(f.call(14313).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.saveAll(),false);});
test('valid newer SQL formation cannot be replaced by an older cached ranked state',t=>{const f=fixture(t),s=f.seed();s.teams={20:{2:2}};f.raw('kfLol',s);const before=f.sql();assert.equal(f.call(14311,{list}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.saveAll(),false);});
test('world-day advance projects without saving; next purchase persists reset once; rollback retains usage',t=>{
 const f=fixture(t);assert.equal(f.call(14313).res,1);const before=f.sql();f.clock(anchor+10*86400);assert.equal(f.call().today_buy_count,0);assert.deepEqual(f.sql(),before);assert.equal(f.call(14313).res,1);assert.equal(f.gold(),900);f.clock(anchor+9*86400);assert.equal(f.call().today_buy_count,1);assert.equal(f.call(14313).res,1);assert.equal(f.gold(),850);f.cold();assert.equal(f.call().today_buy_count,2);
});
for(const sys_type of [2,0,3,'1',undefined])test('unsupported or malformed mode never uses regular resources '+sys_type,t=>{const f=fixture(t),before=f.sql();assert.equal(f.call(14301,{sys_type}),undefined);assert.equal(f.call(14313,{sys_type}).res,0);assert.deepEqual(f.sql(),before);assert.ok(!f.packets.some(p=>p.cmd===14301));});
for(const gate of ['role','world'])test('real level gate is enforced for '+gate,t=>{const f=fixture(t);if(gate==='role')f.p.row.lev=99;else f.world.deps.config.worldLevel=99;const before=f.sql();assert.equal(f.call(),undefined);assert.equal(f.call(14313).res,0);assert.equal(f.call(14311,{list}).res,0);assert.deepEqual(f.sql(),before);});
