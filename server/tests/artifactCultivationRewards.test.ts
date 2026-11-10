import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {ArtifactModule,getArtifactSave} from '../src/game/modules/artifact.ts';import {getBag,countItem,addItem} from '../src/game/services/item.ts';import {getByLabel} from '../src/game/services/wallet.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
const MAX=0x7fffffff,UINT=0xffffffff;
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'cultivation-rewards',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'培养返还',lev:160,career:0,sex:1,realm:0,gold:0}));
 p.set('wallet',{res:{'-3':6000,'-77':100000}});p.set('bag',{items:[{id:1000,base_id:1000260,num:1000,bind:1},{id:1001,base_id:13040080,num:10,bind:1},{id:1002,base_id:14030010,num:30,bind:1}],next_id:1003});const s=getArtifactSave(p);s.owned={'13020010':4,'13040010':18};s.progress={'13020010':{lev:8,star:2},'13040010':{lev:8,star:3}};p.markDirty('artifact');assert.ok(p.flush(true));
 const packets:any[]=[],handlers=new Map<number,any>(),world:any={deps:{...WORLD_DEPS(data),repo},now:p.now,log:{info(){},warn(){},error(){}},getOnline(){}};new ArtifactModule().register({on:(id,h)=>handlers.set(id,h)});
 const state=()=>structuredClone({rows:db.all('SELECT * FROM role_module ORDER BY module'),row:p.row,dirty:p.dirtyCount,artifact:p.peek('artifact'),bag:p.peek('bag'),wallet:p.peek('wallet'),proof:p.peek('proof')});
 const call=(cmd=31303,args:any=cmd===17055?{pieces_bid:14030010,num:1}:{id:cmd===31310?13040010:13020010,...cmd===31303?{to_lev:9}:{}})=>{packets.length=0;const session:any={player:p,world,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})};handlers.get(cmd)({cmd,data:args,world,session});return packets.findLast(r=>r.cmd===cmd)?.data;};
 const row=(sheet:string,id:number)=>data.record<any>('god_animal_data',sheet,id)!;
 const refused=(cmd=31303,args?:any)=>{p.set('proof',{keep:27});const before=state();assert.equal(call(cmd,args).res,0);assert.deepEqual(state(),before);assert.equal(packets.length,1);};
 return{p,repo,data,packets,row,state,call,refused,cold:()=>new Player(new Repo(db),repo.getRole(p.rid)!)};
}
for(const target of ['upgrade','star','transform'])for(const bad of [-5,0,1.5,true,'',0x100000000])test(`${target} rejects invalid cost amount ${JSON.stringify(bad)} before consuming anything`,t=>{
 const f=fixture(t),cmd=target==='upgrade'?31303:target==='star'?31304:31310,r=target==='upgrade'?f.row('3',2008):target==='star'?f.row('4',202):f.row('9',1);r[target==='upgrade'?'item_cost':'item_loss'][0].num=bad;f.refused(cmd);
});
for(const target of ['upgrade','star','transform'])for(const bad of [{},{0:{type:'loss',label:'item',base_id:63,num:5},1:{}},{0:{type:'gain',label:'item',base_id:63,num:5}},{0:{type:'loss',label:'item',base_id:1000080,num:1}}])test(`${target} rejects missing, ignored or wrong-currency cost ${JSON.stringify(bad)}`,t=>{
 const f=fixture(t),cmd=target==='upgrade'?31303:target==='star'?31304:31310,r=target==='upgrade'?f.row('3',2008):target==='star'?f.row('4',202):f.row('9',1);r[target==='upgrade'?'item_cost':'item_loss']=bad;f.refused(cmd);
});
test('multi-level strengthening validates every intermediate price before any debit or partial progress',t=>{const f=fixture(t);f.row('3',2009).item_cost={};f.refused(31303,{id:13020010,to_lev:10});});
for(const loss of ['{self,0}','{self,9007199254740993}','{self,-1}',''])test(`invalid same-artifact cost ${loss} cannot grant a star`,t=>{const f=fixture(t);f.row('4',202).loss=loss;f.refused(31304);});
test('transformed sixth star cannot silently omit its original additional two tokens',t=>{const f=fixture(t);const s=getArtifactSave(f.p);s.progress!['13040010']={lev:8,star:5,change_lev:1};f.p.markDirty('artifact');delete f.row('4',405).item_loss[1];f.refused(31304,{id:13040010});});
for(const source of ['base','level','star','transform'])for(const bad of [undefined,{}, {0:{type:'gain',label:'unknown',num:5}},{0:{type:'gain',label:'item',base_id:99999999,num:1}},{0:{type:'gain',label:'item',base_id:63,num:5000},1:{}}])test(`rebirth ${source} cannot drop missing or malformed promised returns ${JSON.stringify(bad)}`,t=>{
 const f=fixture(t);if(source==='transform'){getArtifactSave(f.p).progress!['13040010'].change_lev=1;f.p.markDirty('artifact');f.row('9',1).item_loss=bad;}else f.row(source==='base'?'1':source==='level'?'3':'4',source==='base'?13020010:source==='level'?2008:202).return=bad;
 f.refused(31306,{id:source==='transform'?13040010:13020010});
});
for(const bad of [-1,0,true,1.5,'',0x100000000])test(`rebirth refuses invalid invested-copy multiplier ${JSON.stringify(bad)}`,t=>{const f=fixture(t);f.row('4',202).num=bad;f.refused(31306);});
for(const source of ['base','level','star','transform'])for(const bad of [-1,0,1.5,true,'',0x100000000])test(`rebirth ${source} refuses invalid promised amount ${JSON.stringify(bad)}`,t=>{
 const f=fixture(t);if(source==='transform'){getArtifactSave(f.p).progress!['13040010'].change_lev=1;f.p.markDirty('artifact');f.row('9',1).item_loss[0].num=bad;}else f.row(source==='base'?'1':source==='level'?'3':'4',source==='base'?13020010:source==='level'?2008:202).return[0].num=bad;f.refused(31306,{id:source==='transform'?13040010:13020010});
});
test('numeric-string original config prices remain usable without changing the exact debit',t=>{const f=fixture(t),r=f.row('3',2008);r.item_cost[0].num='1600';r.item_cost[0].base_id='63';assert.equal(f.call().res,1);assert.equal(getByLabel(f.cold(),'knife_stone'),98400);});
test('rebirth cannot refund another artifact fragment even when it is a configured known item',t=>{const f=fixture(t);f.row('1',13020010).return[0].base_id=14040010;f.refused(31306);});
test('seventh-star rebirth cannot omit the five accumulated transformation tokens',t=>{const f=fixture(t);getArtifactSave(f.p).progress!['13040010']={lev:8,star:7,change_lev:1};f.p.markDirty('artifact');delete f.row('4',407).return[1];f.refused(31306,{id:13040010});});
for(const bad of [true,0,-1,.5,0x80000000])test(`combination refuses invalid exact fragment price ${JSON.stringify(bad)}`,t=>{const f=fixture(t);f.data.record<any>('comb_data','6',14030010)!.num=bad;f.refused(17055);});
test('combination cannot consume purple fragments for another configured artifact',t=>{const f=fixture(t);f.data.record<any>('comb_data','6',14030010)!.god_animal_id=13040010;f.refused(17055);});
for(const exact of [false,true])test(`rebirth wallet uint32 boundary exact=${exact} is atomic with500 gold fee and original5600 refund`,t=>{
 const f=fixture(t);f.p.set('wallet',{res:{'-3':6000,'-77':UINT-5600+(exact?0:1)}});assert.ok(f.p.flush(true));
 if(!exact){const before=f.state();assert.equal(f.call(31306).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);}else{assert.equal(f.call(31306).res,1);assert.equal(getByLabel(f.cold(),'knife_stone'),UINT);assert.equal(getByLabel(f.cold(),'gold'),5500);assert.equal(countItem(f.cold(),14020010),80);}
});
for(const exact of [false,true])test(`rebirth fragment signed boundary exact=${exact} preserves main artifact on overflow`,t=>{
 const f=fixture(t);addItem(f.p,14020010,MAX-80+(exact?0:1));assert.ok(f.p.flush(true));if(!exact){const before=f.state();assert.equal(f.call(31306).res,0);assert.deepEqual(f.state(),before);assert.equal(f.packets.length,1);}else{assert.equal(f.call(31306).res,1);assert.equal(countItem(f.cold(),14020010),MAX);assert.equal(getByLabel(f.cold(),'gold'),5500);}
});
test('a newly allocated artifact bag identity must fit the native signed int32 field',t=>{const f=fixture(t);getBag(f.p).next_id=MAX+1;f.p.markDirty('bag');assert.ok(f.p.flush(true));f.refused(17055);});
test('unchanged safe legacy high wallet and bag values are not retroactively normalized or rejected',t=>{const f=fixture(t);f.p.read<any>('wallet').res['-2']=UINT+100;getBag(f.p).items.push({id:1003,base_id:1000080,num:UINT,bind:1});getBag(f.p).next_id=1004;f.p.markDirty('wallet');f.p.markDirty('bag');assert.ok(f.p.flush(true));assert.equal(f.call().res,1);assert.equal(f.cold().read<any>('wallet').res['-2'],UINT+100);assert.equal(countItem(f.cold(),1000080),UINT);});
test('legitimate first-level zero-star rebirth retains explicit empty refunds and returns exactly one base fragment bundle',t=>{const f=fixture(t);getArtifactSave(f.p).progress!['13020010']={lev:1,star:0};f.p.markDirty('artifact');assert.equal(f.call(31306).res,1);assert.equal(getByLabel(f.cold(),'knife_stone'),100000);assert.equal(countItem(f.cold(),14020010),20);assert.equal(countItem(f.cold(),1000260),1000);assert.equal(getByLabel(f.cold(),'gold'),5500);});
