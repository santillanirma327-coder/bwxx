/** Default handlers, actual SQLite and original new_data; no GM completion flags. */
import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {createModules} from '../src/game/modules/index.ts';
import {introCatalog} from '../src/game/services/newbieActivityRules.ts';
import {Session} from '../src/game/session.ts';import {LoginModule} from '../src/game/modules/login.ts';
import {createHero} from '../src/game/services/heroState.ts';
import {buyCard} from '../src/game/services/welfareState.ts';
import {bootstrapSystemSync,flushSystemPushNow} from '../src/game/services/systemSync.ts';
const data=new GameData('data/config'),BORN=Date.parse('2026-11-13T12:00:00+08:00')/1000;
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());let now=BORN;
 const world=new World({...WORLD_DEPS(data),repo} as any);world.now=()=>now;world.log.error=()=>{};world.log.warn=()=>{};
 const a=repo.findOrCreateAccount({account:'newbie-'+Math.random(),zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name:'新人活动原角色',lev:40,career:1,sex:1,realm:1,gold:0});db.run('UPDATE role SET created_at=? WHERE rid=?',BORN,row.rid);
 let p=new Player(repo,repo.getRole(row.rid)!,()=>now);p.set('wallet',{res:{'-3':1000}});p.set('bag',{items:[],next_id:1});assert.ok(p.flush(true));
 const packets:any[]=[],session:any={world,get player(){return p;},isClosed:false,send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}},modules=createModules(),handlers=new Map<number,any>();world.modules=modules;world.onlineByRid.set(p.rid,session);for(const m of modules)m.register({on:(id,h)=>{assert.equal(handlers.has(id),false);handlers.set(id,h);}});
 const ctx=(cmd=31101,args:any={})=>({world,session,cmd,data:args,reply:session.send.bind(session)}),call=(cmd=31101,args:any={})=>{packets.length=0;assert.ok(handlers.has(cmd),'default request handler '+cmd);handlers.get(cmd)(ctx(cmd,args));return packets.findLast(p=>p.cmd===cmd)?.data;};
 const sql=()=>({roles:db.all('SELECT * FROM role'),modules:db.all('SELECT * FROM role_module ORDER BY module'),globals:db.all('SELECT * FROM global_kv ORDER BY k')});
 const enter=()=>{const m=modules.find(m=>m.name==='newbieActivity');assert.ok(m,'default newbie activity module');packets.length=0;m.onEnter?.(ctx() as any);};
 return{db,repo,get p(){return p;},world,session,modules,handlers,packets,ctx,call,sql,enter,cold(){p=new Player(repo,repo.getRole(row.rid)!,()=>now);},time:(value:number)=>{now=value;},raw(value:string){db.run("UPDATE role_module SET data=? WHERE rid=? AND module='newbieActivity'",value,p.rid);},count:(id:number)=>repo.loadModule<any>(p.rid,'bag',null).items.filter((r:any)=>r.base_id===id).reduce((n:number,r:any)=>n+r.num,0)};
}
test('default intro registers three original receives only and fresh queries keep registration anchor without SQL writes',t=>{
 const f=fixture(t);for(const id of [31101,31104,31105])assert.ok(f.handlers.has(id));for(const id of [31102,31103])assert.equal(f.handlers.has(id),false);
 const before=f.sql(),q=f.call();assert.equal(q.end_time,BORN+259200);assert.deepEqual(q.task_list,[{id:101,progress:0,status:0},{id:102,progress:0,status:0},{id:103,progress:0,status:0}]);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,0);
});
function main75(f:ReturnType<typeof fixture>,count=75){f.p.set('hangup',{cur_id:count+1,passCount:count,last_time:BORN,reward_ids:[],free_used:0,buy_used:0});assert.ok(f.p.flush(true));}
function supreme(f:ReturnType<typeof fixture>,id=103002,expire=BORN+30*86400,buyTimes=1){f.p.set('welfare',{cards:[{cardId:id,expire,buyTimes,isAward:0,charge:98}]});assert.ok(f.p.flush(true));}
function allTasks(f:ReturnType<typeof fixture>){f.enter();main75(f);supreme(f);f.time(BORN+86400);f.enter();for(const id of [101,102,103])assert.equal(f.call(31104,{id}).res,1);}
test('all three original rewards and extra are durable exactly once; extra counts claimed rather than ready',t=>{
 const f=fixture(t);f.enter();main75(f);supreme(f);f.time(BORN+86400);f.enter();assert.equal(f.call().finish_num,0);assert.equal(f.call(31105).res,0);
 for(const id of [101,102,103])assert.equal(f.call(31104,{id}).res,1);assert.equal(f.call().finish_num,3);assert.equal(f.call(31105).res,1);
 for(const id of [100020,405060,405100,405020])assert.equal(f.count(id),50);assert.equal(f.p.read<any>('wallet').res['-3'],1000);
 f.cold();const before=f.sql();for(const id of [101,102,103])assert.equal(f.call(31104,{id}).res,0);assert.equal(f.call(31105).res,0);assert.equal(f.call().reward_extra,1);assert.deepEqual(f.sql(),before);
});
for(const count of [0,74,75])test('completed passCount, not current-stage label, determines eligibility: '+count,t=>{
 const f=fixture(t);f.p.set('hangup',{cur_id:999,passCount:count});assert.ok(f.p.flush(true));const before=f.sql();assert.equal(f.call().task_list[0].progress,Math.min(count,75));assert.equal(f.call(31104,{id:101}).res,count===75?1:0);if(count<75)assert.deepEqual(f.sql(),before);
});
for(const mode of ['other','expired','unbought','charge-only','recharge-only'])test('only the actual active purchased supreme welfare card qualifies: '+mode,t=>{
 const f=fixture(t);if(mode==='other')supreme(f,103001);if(mode==='expired')supreme(f,103002,BORN);if(mode==='unbought')supreme(f,103002,BORN+100,0);
 if(mode==='charge-only'){f.p.set('welfare',{cards:[{cardId:103002,expire:0,buyTimes:0,isAward:0,charge:9999}]});f.p.flush(true);}
 if(mode==='recharge-only'){f.p.set('recharge',{total_yuan:99999,cards:[{cardId:103002,expire:BORN+1000,buyTimes:1}]});f.p.flush(true);}
 const before=f.sql();assert.equal(f.call().task_list[2].progress,0);assert.equal(f.call(31104,{id:103}).res,0);assert.deepEqual(f.sql(),before);
});
test('Shanghai midnight is a real distinct login date even before24h, repeated same-date entry does not count twice',t=>{
 const f=fixture(t);f.time(BORN+11*3600);f.enter();f.enter();assert.equal(f.call().task_list[1].progress,1);f.time(BORN+12*3600);assert.equal(f.call().task_list[1].progress,1);f.enter();assert.equal(f.call().task_list[1].progress,2);
});
test('skipped calendar dates cannot be manufactured by queries or cold/warm rollback entries',t=>{
 const f=fixture(t);f.time(BORN+2*86400);f.enter();assert.equal(f.call().task_list[1].progress,1);const before=f.sql();f.time(BORN+86400);f.enter();assert.equal(f.call().task_list[1].progress,1);assert.deepEqual(f.sql(),before);f.cold();f.enter();assert.equal(f.call().task_list[1].progress,1);assert.deepEqual(f.sql(),before);
});
test('warm query closes without SQL writes; actual closed entry persists expiry across cold rollback',t=>{
 const f=fixture(t);f.enter();main75(f);f.time(BORN+259200);const before=f.sql();assert.equal(f.call().end_time,0);assert.deepEqual(f.sql(),before);f.time(BORN+10);assert.equal(f.call().end_time,0);assert.equal(f.call(31104,{id:101}).res,0);f.enter();f.cold();assert.equal(f.call().end_time,0);assert.equal(f.call(31104,{id:101}).res,0);
});
for(const id of [null,0,-1,1.5,'101',999,NaN,2147483648])test('invalid or unknown task is an economic no-op: '+String(id),t=>{
 const f=fixture(t);main75(f);const before=f.sql();assert.equal(f.call(31104,{id}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.dirtyCount,0);
});
for(const phase of ['receipt','bag','extra-receipt','extra-bag'])test('partial SQL fault rolls back all owned/economic writes and permits one retry: '+phase,t=>{
 const f=fixture(t);if(phase.startsWith('extra'))allTasks(f);else main75(f);f.p.set('unrelated',{keep:1});
 const before=f.sql(),pending=structuredClone(f.p.read('bag')),save=f.repo.saveModule.bind(f.repo),cmd=phase.startsWith('extra')?31105:31104;
 f.repo.saveModule=(...args)=>{save(...args);if(args[1]===(phase.endsWith('bag')?'bag':'newbieActivity'))throw Error('newbie partial SQL write');};
 assert.equal(f.call(cmd,{id:101}).res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.p.read('bag'),pending);assert.equal(f.p.dirtyCount,1);assert.equal(f.packets.some(p=>[17000,12011,17021,31102,31103].includes(p.cmd)),false);
 f.repo.saveModule=save;assert.equal(f.call(cmd,{id:101}).res,1);assert.equal(f.count(phase.startsWith('extra')?405020:100020),50);assert.equal(f.repo.loadModule(f.p.rid,'unrelated',undefined),undefined);assert.equal(f.call(cmd,{id:101}).res,0);
});
for(const raw of ['{broken','null','[]','{}','{"version":2}'])test('malformed durable receipt never becomes defaults or gets overwritten by warm/background/cold saves: '+raw,t=>{
 const f=fixture(t);f.enter();const good=structuredClone(f.p.read('newbieActivity'));f.raw(raw);const before=f.sql();assert.equal(f.call(),undefined);assert.equal(f.call(31104,{id:101}).res,0);f.p.set('newbieActivity',good);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);f.cold();f.p.set('newbieActivity',good);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
});
for(const part of ['owner','zone','created','end','observed','progress','claimed','login','extra'])test('owned monotonic evidence cannot regress or rebind: '+part,t=>{
 const f=fixture(t);allTasks(f);assert.equal(f.call(31105).res,1);const before=f.sql(),bad=structuredClone(f.p.read<any>('newbieActivity'));
 if(part==='owner')bad.owner++;if(part==='zone')bad.zone++;if(part==='created')bad.created++;if(part==='end')bad.end++;if(part==='observed')bad.observed--;
 if(part==='progress')bad.tasks[101].progress--;if(part==='claimed')bad.tasks[101].claimed=false;if(part==='login')bad.logins=[];if(part==='extra')bad.extra=false;
 f.p.set('newbieActivity',bad);assert.equal(f.p.flush(true),false);assert.deepEqual(f.sql(),before);
});
test('foreign owner and externally advanced valid SQL cannot be overwritten by a cached source',t=>{
 const f=fixture(t);f.enter();const good=structuredClone(f.p.read<any>('newbieActivity'));good.metadata={external:true};f.raw(JSON.stringify(good));const before=f.sql();assert.equal(f.call(),undefined);assert.equal(f.p.saveAll(),false);assert.deepEqual(f.sql(),before);
 good.owner++;f.raw(JSON.stringify(good));f.cold();assert.equal(f.call(),undefined);assert.equal(f.call(31104,{id:101}).res,0);
});
for(const key of ['hangup','welfare','bag','wallet'])test('newer source SQL cannot be hidden by a valid pending cache: '+key,t=>{
 const f=fixture(t);f.enter();main75(f);supreme(f);f.p.read(key);const raw=structuredClone(f.p.read<any>(key));raw.external=1;f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(raw),f.p.rid,key);const before=f.sql();assert.equal(f.call(31104,{id:101}).res,0);assert.deepEqual(f.sql(),before);
});
for(const mode of ['quantity','instance'])test('signed32 bag reward limit is checked before receipt: '+mode,t=>{
 const f=fixture(t);main75(f);f.p.set('bag',mode==='quantity'?{next_id:2,items:[{id:1,base_id:100020,num:0x7fffffff-49,bind:1}]}:{next_id:0x80000000,items:[]});assert.ok(f.p.flush(true));const before=f.sql();assert.equal(f.call(31104,{id:101}).res,0);assert.deepEqual(f.sql(),before);
});
test('exact signed32 reward quantity remains usable',t=>{const f=fixture(t);main75(f);f.p.set('bag',{next_id:2,items:[{id:1,base_id:100020,num:0x7fffffff-50,bind:1}]});f.p.flush(true);assert.equal(f.call(31104,{id:101}).res,1);assert.equal(f.count(100020),0x7fffffff);});
test('legitimate pending sources and economic gains survive the owning claim without flushing other modules',t=>{
 const f=fixture(t);f.p.set('hangup',{passCount:75});f.p.set('bag',{next_id:2,items:[{id:1,base_id:100020,num:7,bind:1}]});f.p.set('unrelated',{keep:2});assert.equal(f.call(31104,{id:101}).res,1);assert.equal(f.count(100020),57);assert.equal(f.repo.loadModule(f.p.rid,'hangup',undefined),undefined);assert.equal(f.p.read<any>('hangup').passCount,75);assert.equal(f.p.dirtyCount,2);
});
for(const mode of ['mixed','empty','unknown','fraction','bad-task'])test('entire original catalog is checked; no reward parse-and-drop: '+mode,t=>{
 const f=fixture(t);main75(f);const original=data.records.bind(data);const config=structuredClone(original<any>('new_data','2'));if(mode==='bad-task')config[1].type=999;else{
  const awards=config[0].front_ward;if(mode==='mixed')awards[1]={type:'bogus'};if(mode==='empty')config[0].front_ward='';if(mode==='unknown')awards[0].base_id=999999999;if(mode==='fraction')awards[0].num=0.5;
 }
 data.records=((table:string,sheet:string)=>table==='new_data'&&sheet==='2'?config:original(table,sheet)) as any;
 try{const before=f.sql();assert.throws(()=>introCatalog(data));assert.equal(f.call(31104,{id:101}).res,0);assert.deepEqual(f.sql(),before);}finally{data.records=original;}
});
for(const mode of ['warm','cold','pending'])for(const cmd of [10006,10007])test('login refuses intro corruption before takeover: '+mode+'/'+cmd,async t=>{
 const f=fixture(t);f.enter();const good=structuredClone(f.p.read('newbieActivity')),packets:any[]=[],handlers=new Map<number,any>();
 const session=new Session({id:'intro-new',close(){}} as any,{sendFrame(){}} as any,f.world),old=new Session({id:'intro-old',close(){}} as any,{sendFrame(){}} as any,f.world);
 session.account=f.repo.getAccountById(f.p.row.account_id)!;session.state=1;f.world.addSession(session);f.world.onlineByRid.delete(f.p.rid);
 if(mode!=='cold'){old.player=f.p;old.account=session.account;f.world.addSession(old);f.world.addOnline(old);}
 if(mode==='pending')f.p.set('newbieActivity',null);else f.raw('null');const before=f.sql();new LoginModule().register({on:(id,h)=>handlers.set(id,h)});
 await handlers.get(cmd)({world:f.world,session,cmd,data:{rid:f.p.rid},reply:(_id:number,v:any)=>packets.push(v)});assert.equal(packets.at(-1).code,0);assert.match(packets.at(-1).msg,/新人活动/);assert.equal(session.player,null);assert.equal(f.world.getOnline(f.p.rid),mode==='cold'?undefined:old);assert.deepEqual(f.sql(),before);
 if(mode==='pending')f.p.set('newbieActivity',good);else f.raw(JSON.stringify(good));
});
test('actual default mainline victory at75 refreshes open activity with a postcommit source',t=>{
 const f=fixture(t);f.enter();f.p.set('hero',{heroes:[createHero(105010,1,600,6)],next_id:2,max_num:100,buy_count:0});f.p.set('formation',{pos:{1:1}});f.p.set('hangup',{cur_id:75,passCount:74,last_time:BORN,reward_ids:[],free_used:0,buy_used:0});assert.ok(f.p.flush(true));
 bootstrapSystemSync(f.world);assert.equal(f.call(14102).res,1);assert.equal(f.packets.find(p=>p.cmd===14002)?.data.result,1);assert.equal(f.p.read<any>('hangup').passCount,75);f.packets.length=0;flushSystemPushNow(f.p);assert.equal(f.packets.findLast(p=>p.cmd===31102&&p.data.id===101)?.data.status,1);assert.equal(f.call(31104,{id:101}).res,1);
});
test('actual successful original card activation refreshes activity only after its owning transaction',t=>{
 const f=fixture(t);f.enter();bootstrapSystemSync(f.world);f.p.commitMutation(()=>assert.ok(buyCard(f.ctx() as any,f.p,103002,false)));f.packets.length=0;flushSystemPushNow(f.p);assert.equal(f.packets.findLast(p=>p.cmd===31102&&p.data.id===103)?.data.status,1);assert.equal(f.call(31104,{id:103}).res,1);
});
test('actual funded default product81 purchase creates the correct supreme card and then one activity reward',t=>{
 const f=fixture(t);f.enter();const denied=f.sql();assert.equal(f.call(12302,{type:8,reward_id:81}).res,0);assert.deepEqual(f.sql(),denied);assert.equal(f.call().task_list[2].progress,0);
 f.p.set('wallet',{res:{'-3':10000}});f.p.flush(true);assert.equal(f.call(12302,{type:8,reward_id:81}).res,1);const c=f.p.read<any>('welfare').cards.find((c:any)=>c.cardId===103002);assert.equal(c.buyTimes,1);assert.equal(c.expire,BORN+30*86400);assert.equal(f.call(31104,{id:103}).res,1);assert.equal(f.count(405100),50);
});
for(const key of ['hangup','welfare','bag','wallet'])for(const raw of ['null','{bad'])test('actual corrupted dependency refuses claim without changing any module: '+key+'/'+raw,t=>{
 const f=fixture(t);main75(f);supreme(f);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.p.rid,key);const before=f.sql();assert.equal(f.call(31104,{id:101}).res,0);assert.deepEqual(f.sql(),before);
});
test('duplicate cards and fabricated millisecond expiry do not qualify as activation evidence',t=>{
 const f=fixture(t);supreme(f,103002,BORN*1000);const before=f.sql();assert.equal(f.call(31104,{id:103}).res,0);assert.deepEqual(f.sql(),before);supreme(f);const s=f.p.read<any>('welfare');s.cards.push(structuredClone(s.cards[0]));f.p.markDirty('welfare');assert.ok(f.p.flush(true));const duplicate=f.sql();assert.equal(f.call(31104,{id:103}).res,0);assert.deepEqual(f.sql(),duplicate);
});
test('notification failure after committed claim never emits a false failure or permits a duplicate reward',t=>{
 const f=fixture(t);main75(f);const send=f.session.send;f.session.send=(cmd:number,v:any)=>{if(cmd===17000)throw Error('network closed');send(cmd,v);};assert.equal(f.call(31104,{id:101}),undefined);assert.equal(f.count(100020),50);assert.equal(f.packets.some(p=>p.cmd===31104&&p.data.res===0),false);f.session.send=send;assert.equal(f.call(31104,{id:101}).res,0);assert.equal(f.count(100020),50);
});
for(const mode of ['exact','overflow','wallet-fault'])test('changed pseudo-item wallet resources respect uint32 and atomic receipt: '+mode,t=>{
 const f=fixture(t);main75(f);const records=data.records.bind(data),config=structuredClone(records<any>('new_data','2'));config[0].front_ward={0:{type:'gain',label:'item',base_id:2,bind:1,num:50}};
 data.records=((table:string,sheet:string)=>table==='new_data'&&sheet==='2'?config:records(table,sheet)) as any;
 try{
  f.p.set('wallet',{res:{'-3':0xffffffff-(mode==='overflow'?49:50)}});assert.ok(f.p.flush(true));const before=f.sql(),save=f.repo.saveModule.bind(f.repo);
  if(mode==='wallet-fault')f.repo.saveModule=(...args)=>{save(...args);if(args[1]==='wallet')throw Error('wallet SQL fault');};
  assert.equal(f.call(31104,{id:101}).res,mode==='exact'?1:0);if(mode==='exact')assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-3'],0xffffffff);else assert.deepEqual(f.sql(),before);
 }finally{data.records=records;}
});
test('real completed main75 grants exactly original50 advance pills once with durable claim and preserved unrelated pending',t=>{
 const f=fixture(t);f.p.set('hangup',{cur_id:76,passCount:75,last_time:BORN,reward_ids:[],free_used:0,buy_used:0});assert.ok(f.p.flush(true));f.p.set('unrelated',{pending:1});
 assert.equal(f.call(31104,{id:101}).res,1);assert.equal(f.count(100020),50);assert.equal(f.call().task_list.find((t:any)=>t.id===101).status,3);assert.equal(f.repo.loadModule(f.p.rid,'unrelated',undefined),undefined);
 const before=f.sql();assert.equal(f.call(31104,{id:101}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.call(31105).res,0);
});
test('role age alone does not invent a second real login, and querying an expired role never extends its72h deadline',t=>{
 const f=fixture(t);f.enter();f.time(BORN+86400);assert.equal(f.call().task_list.find((t:any)=>t.id===102).progress,1);assert.equal(f.call(31104,{id:102}).res,0);
 f.enter();assert.equal(f.call().task_list.find((t:any)=>t.id===102).progress,2);assert.equal(f.call(31104,{id:102}).res,1);assert.equal(f.count(405060),50);
 f.time(BORN+259200);const before=f.sql();assert.equal(f.call().end_time,0);assert.equal(f.call(31104,{id:103}).res,0);assert.deepEqual(f.sql(),before);
});
