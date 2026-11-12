import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {readFileSync,existsSync} from 'node:fs';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createModules} from '../src/game/modules/index.ts';
import {HalfGiftModule} from '../src/game/modules/halfGift.ts';
import {ShuoyueModule} from '../src/game/modules/shuoyue.ts';
import {StopgapModule} from '../src/game/modules/stopgap.ts';
import {DsoSkinModule} from '../src/game/modules/activity/dsoSkin.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {RechargeModule} from '../src/game/modules/recharge.ts';
import {grantByDesc,parseDescriptors} from '../src/game/services/rewards.ts';
import {countItem} from '../src/game/services/item.ts';
import {ActivityCommonModule} from '../src/game/modules/activity/common.ts';

const data=new GameData('data/config');
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());
 const account=repo.findOrCreateAccount({account:'incoming-dsh',zoneId:1});let now=Date.parse('2026-10-23T23:59:00+08:00')/1000;
 let p=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'集成审查',lev:200,career:1,sex:1,realm:1,gold:0}),()=>now);
 const packets:{cmd:number;data:any}[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}}};
 const session:any={world,get player(){return p;},send(cmd:number,value:any){packets.push({cmd,data:structuredClone(value)});}};
 for(const m of [new HalfGiftModule(),new ShuoyueModule(),new StopgapModule(),new DsoSkinModule(),new RechargeModule(),new ActivityCommonModule()])m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)!({world,session,cmd,data:args,reply:session.send});return packets.findLast(v=>v.cmd===cmd)?.data;};
 const state=()=>structuredClone({row:p.row,dirty:p.dirtyCount,modules:Object.fromEntries(['halfGift','shuoyue','rankWorship','wallet','bag','pending'].map(k=>[k,p.read(k)])),sql:db.all('SELECT * FROM role_module ORDER BY module'),roles:db.all('SELECT * FROM role')});
 return{db,repo,world,call,packets,state,get p(){return p;},setNow(value:number){now=value;},cold(){p=new Player(repo,repo.getRole(p.rid)!,()=>now);}};
}
test('incoming registry never overrides existing real handlers or duplicates protocol ownership',()=>{
 const owners=new Map<number,string>();for(const m of createModules())m.register({on:(cmd)=>{assert.equal(owners.has(cmd),false,'duplicate '+cmd);owners.set(cmd,m.name);}});
 assert.ok(owners.size>=596);assert.equal(owners.get(14030),'playerDuel');assert.equal(owners.get(11101),'systemSettings');assert.equal(owners.get(11102),'systemSettings');assert.equal(owners.get(14208),'arena');
 for(const [cmd,owner]of [[11203,'stopgap'],[11204,'stopgap'],[14046,'videoGallery'],[15005,'stopgap'],[19336,'dsoSkin'],[19360,'halfGift'],[19361,'halfGift'],[19430,'shuoyue'],[19431,'shuoyue'],[19432,'shuoyue'],[19433,'shuoyue']]as const)assert.equal(owners.get(cmd),owner);
});
for(const [cmd,args] of [[19360,{}],[19430,{activity_id:5701}],[19432,{}],[15005,{}]] as const){
 test('incoming panel'+cmd+' leaves pristine defaults, dirty state and SQL untouched',t=>{const f=fixture(t),before=f.state();f.call(cmd,args);assert.deepEqual(f.state(),before);});
}
test('Shuoyue day and next reset follow the actual game clock without resetting pending daily progress on query',t=>{
 const f=fixture(t);f.p.set('shuoyue',{day:'2026-10-23',goldDrawNum:6,totalDrawNum:6,buyList:{}});f.p.set('pending',{keep:7});const before=f.state(),reply=f.call(19430,{activity_id:5701});
 assert.equal(reply.remain_gold_draw_num,14);assert.equal(reply.next_free_time,Date.parse('2026-10-24T00:00:00+08:00')/1000);assert.deepEqual(f.state(),before);
});
test('a Shuoyue draw cannot announce rewards when actual database writes fail',t=>{
 const f=fixture(t);f.p.set('wallet',{res:{'-3':10000}});assert.ok(f.p.flush(true));const before=f.state();
 f.repo.saveModule=()=>{throw Error('integration save unavailable');};const reply=f.call(19431,{times:1});assert.equal(reply.res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[19431]);
});
test('Shuoyue rejects a draw after the configured activity ends without a fee or quota change',t=>{
 const f=fixture(t);f.p.set('wallet',{res:{'-3':10000}});assert.ok(f.p.flush(true));const term=data.records<any>('hero_sbk_draw_data','1')[0],act=data.record<any>('activity_data','2',term.unique_id);f.setNow(Number(act.end_time)+1);const before=f.state();
 assert.equal(f.call(19431,{times:1}).res,0);assert.deepEqual(f.state(),before);
});
test('DsoSkin every advertised buy button has a real charge product at its actual yuan price',t=>{
 const f=fixture(t),reply=f.call(19336),products=data.records<any>('charge_data','product');assert.ok(reply.skin_list.length>0);
 for(const row of reply.skin_list){const product=products.find(p=>p.id===row.gift_id&&p.type===34);assert.ok(product,'unpayable gift '+row.gift_id);assert.equal(row.price,product.price,'misleading yuan price for '+row.gift_id);}
});
test('DsoSkin cold panel reads actually owned heroes instead of treating an unloaded cache as empty',t=>{
 const f=fixture(t);const product=data.records<any>('shop_data','1').find(p=>p.shop_type===1101),skin=data.records<any>('hero_skin_data','skin').find(s=>s.item_id===product.base_id);
 f.p.set('hero',{heroes:[{base_id:skin.hero_id}],next_id:2,max_num:100,buy_count:0});assert.ok(f.p.flush(true));f.cold();assert.equal(f.p.peek('hero'),undefined);
 const reply=f.call(19336),row=reply.skin_list.find((r:any)=>r.items.some((i:any)=>i.base_id===skin.item_id));assert.ok(row);assert.equal(row.has_hero,1);
});
test('undesignated half-gift stays closed without a false native red flag or any reward/default mutation',t=>{
 const f=fixture(t);f.p.set('halfGift',{period:'legacy',claimed:1});f.p.set('pending',{keep:8});const before=f.state();
 assert.deepEqual(f.call(19360),{end_time:0,status:0,reward_status:1,gift:[]});assert.equal(f.call(19361).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[19361]);
});
test('Shuoyue actual draw SQL failure rolls back and a retry saves the exact fee, reward count and daily counter',t=>{
 const f=fixture(t);f.p.set('wallet',{res:{'-3':10000}});assert.ok(f.p.flush(true));f.p.set('pending',{keep:4});const before=f.state(),save=f.repo.saveModule.bind(f.repo);
 f.repo.saveModule=(...args)=>{save(...args);throw Error('after actual draw SQL');};assert.equal(f.call(19431,{times:1}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[19431]);
 f.repo.saveModule=save;const reply=f.call(19431,{times:1});assert.equal(reply.res,1);assert.equal(reply.item_list.length,1);assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-3'],9780);assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-90'],1);assert.equal(f.repo.loadModule<any>(f.p.rid,'shuoyue',null).goldDrawNum,1);f.cold();assert.equal(f.call(19430,{activity_id:5701}).remain_gold_draw_num,19);
});
test('Shuoyue observation discs still permit ten draws after the20 gold limit and retain the original guarantee',t=>{
 const f=fixture(t);grantByDesc(f.p,[{type:'gain',label:'item',base_id:1000530,num:10}]);f.p.set('shuoyue',{day:'2026-10-23',goldDrawNum:20,totalDrawNum:20,buyList:{}});assert.ok(f.p.flush(true));
 const reply=f.call(19431,{times:10});assert.equal(reply.res,1);assert.equal(reply.item_list.length,10);assert.equal(reply.remain_gold_draw_num,0);assert.equal(countItem(f.p,1000530),0);const pool=data.records<any>('hero_sbk_draw_data','5');assert.ok(reply.item_list.some((i:any)=>pool.some(r=>r.unique_id===1998001&&r.item_id===i.base_id&&r.type<=2)));assert.equal(f.repo.loadModule<any>(f.p.rid,'shuoyue',null).totalDrawNum,30);
});
test('Shuoyue shop writes its exact cumulative count only after costs, awards and actual SQL commit together',t=>{
 const f=fixture(t);const row=data.records<any>('hero_sbk_draw_data','6').find(r=>r.unique_id===1998001)!;grantByDesc(f.p,[{type:'gain',label:'item',base_id:86,num:1000}]);assert.ok(f.p.flush(true));const before=f.state(),save=f.repo.saveModule.bind(f.repo);
 f.repo.saveModule=(...args)=>{save(...args);throw Error('after actual shop SQL');};assert.equal(f.call(19433,{shop_id:row.id,num:2}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[19433]);f.repo.saveModule=save;
 assert.equal(f.call(19433,{shop_id:row.id,num:2}).num,2);const cost=Number(parseDescriptors(row.price)[0].num);assert.equal(f.repo.loadModule<any>(f.p.rid,'wallet',null).res['-90'],1000-2*cost);assert.equal(f.call(19433,{shop_id:row.id,num:1}).num,3);f.cold();assert.deepEqual(f.call(19432).buy_list,[{shop_id:row.id,num:3}]);
});
test('fractional shop quantities reject without converting them into charges or rounded rewards',t=>{
 const f=fixture(t);grantByDesc(f.p,[{type:'gain',label:'item',base_id:86,num:1000}]);assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call(19433,{shop_id:1,num:1.5}).res,0);assert.deepEqual(f.state(),before);
});
test('an advertised skin SKU delivers both exact variants within the original recharge transaction and rejects a second purchase',t=>{
 const funded=fixture(t);funded.p.set('wallet',{res:{'-3':1280}});assert.ok(funded.p.flush(true));
 const f=funded;f.call(19336);const offer=f.packets.find(p=>p.cmd===19336)!.data.skin_list[0],before=f.state(),save=f.repo.saveModule.bind(f.repo);
 f.repo.saveModule=(...args)=>{save(...args);throw Error('after actual skin SQL');};assert.equal(f.call(12302,{reward_id:offer.gift_id}).res,0);assert.deepEqual(f.state(),before);assert.deepEqual(f.packets.map(p=>p.cmd),[12302]);f.repo.saveModule=save;
 assert.equal(f.call(12302,{reward_id:offer.gift_id}).res,1);for(const item of offer.items)assert.equal(countItem(f.p,item.base_id),item.quantity);f.cold();const committed=f.state();assert.equal(f.call(12302,{reward_id:offer.gift_id}).res,0);assert.deepEqual(f.state(),committed);assert.equal(f.call(19336).skin_list.find((r:any)=>r.gift_id===offer.gift_id).is_buy,0);
});
test('Shuoyue missing reward pools never take payment for an empty draw plus score',t=>{
 const f=fixture(t),local=new GameData('data/config'),sheet=local.sheet.bind(local);f.world.deps.data=local;
 local.sheet=((table:string,key:string)=>table==='hero_sbk_draw_data'&&key==='5'?{}:sheet(table,key))as any;
 f.p.set('wallet',{res:{'-3':10000}});assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call(19431,{times:1}).res,0);assert.deepEqual(f.state(),before);
});
test('Shuoyue malformed token cost cannot become an empty-cost free draw',t=>{
 const f=fixture(t),local=new GameData('data/config'),sheet=local.sheet.bind(local);f.world.deps.data=local;
 local.sheet=((table:string,key:string)=>{const rows=structuredClone(sheet(table,key));if(table==='hero_sbk_draw_data'&&key==='1')(Object.values(rows)[0]as any).single_item_loss={};return rows;})as any;
 f.p.set('wallet',{res:{'-3':10000}});assert.ok(f.p.flush(true));
 const before=f.state();assert.equal(f.call(19431,{times:1}).res,0);assert.deepEqual(f.state(),before);
});
test('Shuoyue score overflow rejects a complete draw before any gold or quota is spent',t=>{
 const f=fixture(t);f.p.set('wallet',{res:{'-3':10000,'-90':0xffffffff}});assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call(19431,{times:1}).res,0);assert.deepEqual(f.state(),before);
});
test('Shuoyue missing shop reward never consumes score or records a purchase',t=>{
 const f=fixture(t),local=new GameData('data/config'),sheet=local.sheet.bind(local);f.world.deps.data=local;
 local.sheet=((table:string,key:string)=>{const rows=structuredClone(sheet(table,key));if(table==='hero_sbk_draw_data'&&key==='6')for(const row of Object.values(rows) as any[])row.award={};return rows;})as any;
 grantByDesc(f.p,[{type:'gain',label:'item',base_id:86,num:1000}]);assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call(19433,{shop_id:1,num:1}).res,0);assert.deepEqual(f.state(),before);
});
test('Shuoyue cumulative shop count cannot wrap its signed response field',t=>{
 const f=fixture(t);grantByDesc(f.p,[{type:'gain',label:'item',base_id:86,num:1000}]);f.p.set('shuoyue',{day:'2026-10-23',goldDrawNum:0,totalDrawNum:0,buyList:{'1':0x7fffffff}});assert.ok(f.p.flush(true));const before=f.state();assert.equal(f.call(19433,{shop_id:1,num:1}).res,0);assert.deepEqual(f.state(),before);
});
test('original activity list advertises the same configured Shuoyue window, level95 threshold and expiry as its handlers',t=>{
 const f=fixture(t),entry=f.call(19002).activity_list.find((r:any)=>r.activity_id===5701);assert.equal(entry.status,1);const before=f.state();f.p.updateRole({lev:94});assert.equal(f.call(19430,{activity_id:5701}).status,0);assert.equal(f.call(19431,{times:1}).res,0);assert.equal(f.call(19002).activity_list.find((r:any)=>r.activity_id===5701).status,2);f.p.updateRole({lev:200});f.setNow(entry.end_time);assert.equal(f.call(19430,{activity_id:5701}).status,0);assert.equal(f.call(19002).activity_list.find((r:any)=>r.activity_id===5701).status,2);assert.equal(f.p.dirtyCount,before.dirty);assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'),before.sql);
});
test('every skin-shop illustration resolves to its real version-manifest bitmap instead of an item-ID placeholder',t=>{
 const f=fixture(t),manifest=JSON.parse(readFileSync('../client/resource/1_01.92_version.json','utf8')),rows=f.call(19336).skin_list;
 assert.equal(rows.length,6);for(const row of rows){const hash=manifest['icon/skinshop/'+row.resource+'.png'];assert.ok(hash,'missing real illustration '+row.resource);const file=existsSync('../client/resource/assets/'+hash+'.png')?'../client/resource/assets/'+hash+'.png':'../resources-merged/assets/'+hash+'.png';assert.ok(existsSync(file),'missing manifest bitmap '+hash);const bytes=readFileSync(file);assert.equal(bytes.subarray(1,4).toString(),'PNG');assert.ok(bytes.readUInt32BE(16)>50&&bytes.readUInt32BE(20)>50);}
});
test('new activity and worship query clocks stay on the game Shanghai day under a different host timezone',t=>{
 const previous=process.env.TZ;t.after(()=>{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;});
 for(const tz of ['UTC','America/New_York']){process.env.TZ=tz;const f=fixture(t);f.p.set('shuoyue',{day:'2026-10-23',goldDrawNum:6,totalDrawNum:6,buyList:{}});f.p.set('rankWorship',{day:'2026-10-23',types:[2]});const before=f.state();const reply=f.call(19430,{activity_id:5701});assert.equal(reply.remain_gold_draw_num,14);assert.equal(reply.next_free_time,Date.parse('2026-10-24T00:00:00+08:00')/1000);assert.deepEqual(f.call(15005).type_list,[{type:2}]);assert.deepEqual(f.state(),before);}
});
