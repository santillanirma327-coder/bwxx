import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
import {createHero} from '../src/game/services/heroState.ts';import {configureMirrorOccurrence,mirrorSource} from '../src/game/services/duanMirrorState.ts';import {DuanModule} from '../src/game/modules/duan.ts';
import {startMirrorMatch,settleMirrorMatch,replayMirrorRecord} from '../src/game/services/duanMirrorMatches.ts';import {duanGains} from '../src/game/services/duanRules.ts';
import {mirrorPanel} from '../src/game/services/duanMirrorCompetition.ts';import {readFileSync} from 'node:fs';import vm from 'node:vm';
const start=Date.parse('2026-11-11T00:00:00+08:00')/1000,end=start+86400,event='isolated-first';
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());let now=start+3600;
 function player(name:string,level:number){const a=repo.findOrCreateAccount({account:name,zoneId:1}),row=repo.createRole({accountId:a.id,zoneId:1,name,lev:160,career:0,sex:1,realm:0,gold:0}),p=new Player(repo,row,()=>now);p.set('hero',{heroes:[createHero(105010,1,level,level===100?6:1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('kfLolMirror',{version:1,events:{[event]:{start,end,observedAt:now,source:1,positions:{1:1,2:-1}}}});assert.ok(p.flush(true));return p;}
 let p=player('镜像首达',100);player('真实首达对手',1);p.set('wallet',{res:{'-3':6000}});p.set('bag',{items:[],next_id:1000});assert.ok(p.flush(true));
 const packets:any[]=[],handlers=new Map<number,any>(),world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,worldLevel:160,openTime:start}},now:()=>now,getOnline(){},log:{error(){}}};configureMirrorOccurrence(world,{id:event,start,end});
 const session:any={world,get player(){return p;},send:(cmd:number,data:any)=>packets.push({cmd,data})},ctx:any={world,session,cmd:14312,data:{sys_type:2,level:2},reply:(cmd:number,data:any)=>session.send(cmd,data)};new DuanModule(()=>()=>{}).register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd=14312,args:any={sys_type:2,level:2})=>{ctx.cmd=cmd;ctx.data=args;packets.length=0;handlers.get(cmd)(ctx);return packets.findLast(p=>p.cmd===cmd)?.data;};
 return{db,repo,data,ctx,session,packets,call,get p(){return p;},clock(n:number){now=n;},cold(){p=new Player(repo,repo.getRole(p.rid)!,()=>now);},state:()=>mirrorSource(ctx)!.events[event].competition!,sql:()=>({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),records:db.all('SELECT * FROM battle_record ORDER BY id')}),win(){ctx.data={sys_type:2,type:0,is_skip:0};startMirrorMatch(ctx);now+=3;const b=settleMirrorMatch(ctx)!;assert.equal(b.win,true);assert.equal(replayMirrorRecord(ctx,b.recordIds[0]).type,18);ctx.data={sys_type:2,level:2};return b;},earn(){for(let i=0;i<3;i++)this.win();assert.equal(this.state().progress.level,2);}};
}
test('three actual mirror wins earn original first2 exact50 gold/100 tokens once and remain cold-owned',t=>{
 const f=fixture(t);const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);f.earn();assert.equal(f.call().res,1);assert.deepEqual(f.state().rewards,[2]);assert.equal(f.p.read<any>('wallet').res['-3'],6050);assert.equal(f.p.read<any>('bag').items.find(i=>i.base_id===8001001).num,122);assert.equal(f.p.read('kfLol'),undefined);assert.equal(f.state().quota.freeUsed,3);assert.deepEqual(f.packets.map(p=>p.cmd),[14312,14301,17021]);
 const saved=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),saved);f.cold();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),saved);assert.deepEqual(f.call(14301,{sys_type:2}).level_rewards,[{level:2}]);
});
test('pending next-rank promotion is not first-reach eligibility before the actual promotion victory',t=>{
 const f=fixture(t);f.win();f.win();assert.equal(f.state().progress.level,1);assert.deepEqual(f.state().progress.adv,[0]);const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);f.win();assert.equal(f.call().res,1);
});
test('actual first rewards remain sequential when rank3 was earned before rank2 was claimed',t=>{
 const f=fixture(t);for(let i=0;i<3;i++)assert.equal(f.call(14313,{sys_type:2}).res,1);for(let i=0;i<8;i++)f.win();assert.equal(f.state().progress.level,3);const before=f.sql();assert.equal(f.call(14312,{sys_type:2,level:3}).res,0);assert.deepEqual(f.sql(),before);assert.equal(f.call().res,1);assert.equal(f.call(14312,{sys_type:2,level:3}).res,1);assert.deepEqual(f.state().rewards,[2,3]);assert.equal(f.state().quota.freeUsed,5);assert.equal(f.state().quota.paidUsed,3);
 const rows=[2,3].flatMap(level=>duanGains(f.data,f.data.record<any>('act_kfdan_data','2',level)!.frist_award));assert.equal(f.p.read<any>('wallet').res['-3'],5850+rows.filter(d=>d.base_id===2).reduce((n,d)=>n+d.num!,0));assert.equal(f.p.read<any>('bag').items.find(i=>i.base_id===8001001).num,56+rows.filter(d=>d.base_id===8001001).reduce((n,d)=>n+d.num!,0));
});
for(const module of ['wallet','bag','kfLolMirror'])test('warm actualSQL '+module+' corruption refuses first claim and preserves repairable earned rights',t=>{
 const f=fixture(t);f.earn();const good=f.repo.loadModule(f.p.rid,module,undefined);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','null',f.p.rid,module);const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(good),f.p.rid,module);assert.equal(f.call().res,1);
});
test('valid newer spent wallet cannot be overwritten by a cached first-reward grant',t=>{
 const f=fixture(t);f.earn();f.p.read('wallet');f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='wallet'",JSON.stringify({res:{'-3':0}}),f.p.rid);const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);f.cold();assert.equal(f.call().res,1);assert.equal(f.p.read<any>('wallet').res['-3'],50);
});
for(const step of ['wallet','bag','kfLolMirror'])test('partialSQL failure after '+step+' rolls back every reward and entitlement then cold retry grants once',t=>{
 const f=fixture(t);f.earn();const before=f.sql(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);if(args[1]===step)throw Error('partial-'+step);};assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.state().rewards,[]);assert.equal(f.p.read<any>('wallet').res['-3'],6000);assert.equal(f.p.read<any>('bag').items.find(i=>i.base_id===8001001).num,22);f.repo.saveModule=save;f.cold();assert.equal(f.call().res,1);assert.equal(f.p.read<any>('wallet').res['-3'],6050);assert.deepEqual(f.state().rewards,[2]);
});
for(const field of ['progress','initial','record'])test('cold plausible '+field+' corruption cannot substitute an unearned rank for actual first-reach history',t=>{
 const f=fixture(t);f.earn();const saved=structuredClone(f.p.read<any>('kfLolMirror'));if(field==='progress')saved.events[event].competition.progress.maxLevel=15;else if(field==='initial'){const c=saved.events[event].competition;c.battles=[];delete c.playback;}else{const id=f.state().battles[0].recordIds[0],r=f.repo.getBattleRecord(1,id) as any;r.hero_stat[0].total_dmg++;f.db.run('UPDATE battle_record SET data=? WHERE id=?',JSON.stringify(r),id);}
 if(field!=='record')f.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='kfLolMirror'",JSON.stringify(saved),f.p.rid);f.cold();const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(f.p.read<any>('wallet').res['-3'],6000);
});
test('a live source hero may disappear after earned promotion without destroying an immutable first-reach right',t=>{
 const f=fixture(t);f.earn();const hero=structuredClone(f.p.read<any>('hero'));hero.heroes=[];f.p.commitMutation(()=>f.p.set('hero',hero));f.cold();assert.equal(f.call().res,1);assert.equal(f.p.read<any>('hero').heroes.length,0);assert.equal(f.p.read<any>('wallet').res['-3'],6050);
});
for(const [gold,tokens,success]of [[0xffffffff-50,0x7fffffff-100,true],[0xffffffff-49,0x7fffffff-100,false],[0xffffffff-50,0x7fffffff-99,false]] as const)test(`first reward respects exact wallet/bag limits ${gold}/${tokens}`,t=>{
 const f=fixture(t);f.earn();f.p.commitMutation(()=>{f.p.set('wallet',{res:{'-3':gold}});f.p.set('bag',{items:[{id:1000,base_id:8001001,num:tokens,bind:1}],next_id:1001});});const before=f.sql();assert.equal(f.call().res,success?1:0);if(success){assert.equal(f.p.read<any>('wallet').res['-3'],0xffffffff);assert.equal(f.p.read<any>('bag').items[0].num,0x7fffffff);f.cold();assert.deepEqual(f.state().rewards,[2]);}else{assert.deepEqual(f.sql(),before);assert.deepEqual(f.state().rewards,[]);}
});
for(const bad of [undefined,'',{'0':{type:'gain',label:'item',base_id:2,num:50},'1':{}},{'0':{type:'gain',label:'item',base_id:8001001,num:-1}}])test('incomplete or invalid original promised reward blocks the entire first claim '+JSON.stringify(bad),t=>{
 const f=fixture(t);f.earn();f.data.record<any>('act_kfdan_data','2',2)!.frist_award=bad;const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.state().rewards,[]);
});
test('changing ordinary first-award config does not alter earned mirror reward',t=>{
 const f=fixture(t);f.earn();f.data.record<any>('kfdan_data','2',2)!.new_first_award=null;assert.equal(f.call().res,1);assert.equal(f.p.read<any>('wallet').res['-3'],6050);assert.equal(f.p.read<any>('bag').items[0].base_id,8001001);
});
test('expiry and failed response notification cannot erase or duplicate an already committed first claim',t=>{
 const f=fixture(t);f.earn();const send=f.session.send;f.session.send=(cmd,data)=>{if(cmd===14312&&data.res===1)throw Error('notification');send(cmd,data);};assert.doesNotThrow(()=>f.call());assert.equal(f.packets.some(p=>p.cmd===14312&&p.data.res===0),false);assert.deepEqual(f.state().rewards,[2]);f.session.send=send;f.clock(end);assert.equal(f.call().res,0);assert.deepEqual(f.state().rewards,[2]);assert.equal(f.p.read<any>('wallet').res['-3'],6050);assert.ok(f.state().settlement);assert.equal(f.repo.listMails(f.p.rid).length,1);const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);
});
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js'])test(file+': actual native mirror reward preview selects original frist_award from the real panel contract',t=>{
 const f=fixture(t);f.earn();const source=readFileSync(file,'utf8'),at=source.indexOf('e.prototype.getKfLolTabData='),begin=at+'e.prototype.getKfLolTabData='.length,end=source.indexOf('},e.prototype.',begin);assert.ok(at>=0&&end>begin);
 const render=vm.runInNewContext('('+source.slice(begin,end+1)+')',{GzlCtrl:{gInst:()=>({isShowRed:false,getInfo(){}})},PropsCtrl:{gInst:()=>({getRewardVo:(row:unknown)=>row})},KfLolConst:{EVT1:1}});let packet:any;
 render.call({scmd14301:mirrorPanel(f.ctx),gDanInfo:(id:number)=>f.data.record('act_kfdan_data','2',id),isCanJoinKing:()=>false,isOpenKinging:()=>false,redDic:{},sendEvent:(_event:number,value:any)=>{packet=value;}},2);
 assert.equal(packet.canGetDanReward,true);assert.equal(packet.canGetDan,2);assert.deepEqual(Array.from(packet.rewardList,(d:any)=>[d.base_id,d.num]),[[2,50],[8001001,100]]);
});
