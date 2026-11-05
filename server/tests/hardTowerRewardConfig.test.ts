import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {RgmanModule,getRgmanSave} from '../src/game/modules/rgman.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {getRes} from '../src/game/services/wallet.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {validateHardTowerRewards,hardTowerPurchaseCost} from '../src/game/services/hardTowerRewards.ts';

function fixture(t:any){
 const db=new Db(':memory:');t.after(()=>db.close());const repo=new Repo(db),data=new GameData('data/config');
 const a=repo.findOrCreateAccount({account:'hard-reward-config',zoneId:1});
 const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'RewardConfig',career:0,sex:1,realm:0,lev:200,gold:1000}));
 p.set('wallet',{res:{'-3':1000}});
 p.set('hero',{heroes:[1,2].map(id=>({...createHero(101010,id,1,600),lev:600,star:15,stage:6})),next_id:3,max_num:100,buy_count:0});
 const save=getRgmanSave(p,1800000000);save.emb={44:{2:1},45:{3:2}};p.markDirty('rgman');getRes(p,RES_ATTR.gold);assert.ok(p.flush(true));
 const packets:any[]=[],handlers=new Map<number,any>();new RgmanModule().register({on:(id,h)=>handlers.set(id,h)});
 const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>1800000000,log:{info(){},error(){}},getOnline(){}};
 const snapshot=()=>({modules:db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',p.rid),records:db.all('SELECT * FROM battle_record')});
 return{p,repo,data,packets,snapshot,cold:()=>new Player(repo,repo.getRole(p.rid)!),call:(cmd:number,args:any)=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session:{player:p,send:(cmd:number,data:any)=>packets.push({cmd,data:structuredClone(data)})}});return packets.findLast(v=>v.cmd===cmd)?.data;}};
}
const malformed:unknown[]=[undefined,null,'',{},[],42,{0:null},{0:{type:'loss',label:'item',base_id:1000151,num:10}},
 {0:{type:'gain',label:'item',base_id:999999999,num:10}},{0:{type:'gain',label:'unknown',num:10}},
 ...[-1,0,1.5,true,4294967296].map(num=>({0:{type:'gain',label:'item',base_id:1000151,num}})),
 {0:{type:'gain',label:'item',base_id:1000151,num:10},1:null},
 ...['__proto__','toString'].map(label=>({0:{type:'gain',label,num:10}})),
 {0:{type:'gain',label:'item',base_id:true,num:10}},{0:{type:'gain',label:'item',base_id:1000151,num:10,bind:2}}];
for(const action of ['clear-award','clear-first','sweep','draw'])for(const [index,bad]of malformed.entries())test(`hard ${action} rejects bad reward ${index}, repair retries`,t=>{
 const f=fixture(t),table=f.data.table<any>('hard_tower_data'),cmd=action==='draw'?11308:action==='sweep'?11306:11304;
 const save=getRgmanSave(f.p);if(action==='draw')save.hard_pass=20;else if(action==='sweep')save.hard_pass=1;f.p.markDirty('rgman');assert.ok(f.p.flush(true));
 const row=action==='draw'?table['3']['20']:table['2']['1'],key=action==='draw'?'gain':action==='clear-first'?'first_award':'award',original=structuredClone(row[key]);row[key]=bad;
 const before=f.snapshot(),memory=structuredClone(f.p.read('rgman')),args={id:action==='draw'?20:1,is_hard:1};
 assert.equal(f.call(cmd,args)?.res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.p.read('rgman'),memory);assert.ok(!f.packets.some(p=>[14002,17021].includes(p.cmd)));
 row[key]=original;assert.equal(f.call(cmd,args)?.res,1);
 const persisted=getRgmanSave(f.cold());if(action.startsWith('clear'))assert.equal(persisted.hard_pass,1);else if(action==='draw')assert.deepEqual(persisted.draws,[20]);else assert.equal(persisted.free_used,1);
});
for(const cost of [undefined,null,'',-20,0,1.5,NaN,Infinity,true,4294967296])test(`hard purchase rejects price ${String(cost)}, repair retries`,t=>{
 const f=fixture(t),tier=f.data.sheet<any>('hard_tower_data','4')['1'],original=tier.gold;tier.gold=cost;
 const before=f.snapshot(),gold=getRes(f.p,RES_ATTR.gold);assert.equal(f.call(11307,{is_hard:1,buy_type:1})?.res,0);assert.deepEqual(f.snapshot(),before);assert.equal(getRes(f.p,RES_ATTR.gold),gold);
 tier.gold=original;assert.equal(f.call(11307,{is_hard:1,buy_type:1})?.res,1);assert.equal(getRes(f.cold(),RES_ATTR.gold),gold-20);
});

test('all original 1200 stage, 120 milestone and three price configurations remain valid',()=>{
 const data=new GameData('data/config');
 for(const row of data.records<any>('hard_tower_data','2')){validateHardTowerRewards(data,row.award);validateHardTowerRewards(data,row.first_award);}
 for(const row of data.records<any>('hard_tower_data','3'))validateHardTowerRewards(data,row.gain);
 assert.deepEqual(data.records<any>('hard_tower_data','4').map(row=>hardTowerPurchaseCost(row.gold)),[20,30,50]);
});
for(const form of ['direct','array','indexed'])test(`hard sweep supports ${form} descriptors and resource aliases durably`,t=>{
 const f=fixture(t),save=getRgmanSave(f.p);save.hard_pass=1;f.p.markDirty('rgman');assert.ok(f.p.flush(true));
 const descriptors:any[]=[{type:'gain',label:'item',base_id:'2',num:'20',bind:0},{type:'gain',label:'gold',num:30}];
 const raw=form==='direct'?descriptors[0]:form==='array'?descriptors:{0:descriptors[0],1:descriptors[1]};
 f.data.sheet<any>('hard_tower_data','2')['1'].award=raw;
 assert.equal(f.call(11306,{is_hard:1,id:1})?.res,1);assert.equal(getRes(f.cold(),RES_ATTR.gold),1000+(form==='direct'?20:50));assert.equal(getRgmanSave(f.cold()).free_used,1);
});
