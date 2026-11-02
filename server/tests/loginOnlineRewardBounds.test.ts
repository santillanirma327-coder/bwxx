import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {SevenLoginModule} from '../src/game/modules/sevenLogin.ts';import {OlGiftModule} from '../src/game/modules/olgift.ts';
import {addItem,countItem,getBag} from '../src/game/services/item.ts';import {getWallet} from '../src/game/services/wallet.ts';
import {resourceLabelOfItem,labelToAttr,RES_ATTR} from '../src/game/services/attrs.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';

const data=new GameData('data/config'),MAX=0xffffffff;type Kind='seven'|'online';
const cases=(['seven','online'] as const).flatMap(kind=>data.records<any>(kind==='seven'?'seven_day_login_data':'welfare_data',kind==='seven'?'1':'4').flatMap(row=>
 Object.values<any>(row.award).map(reward=>({kind,id:kind==='seven'?row.day:row.id,reward,label:resourceLabelOfItem(reward.base_id)}))));
for(const entry of cases)test(entry.kind+' original reward '+entry.id+'/'+entry.reward.base_id+' rolls back overflow and retries full award exactly once',t=>{
 const f=fixture(t,entry.kind,entry.id),gain=entry.reward.num;
 if(entry.label){getWallet(f.p).res[labelToAttr(entry.label)!]=MAX-gain+1;f.p.markDirty('wallet');}
 else addItem(f.p,entry.reward.base_id,MAX-gain+1);
 assert.ok(f.p.flush(true));f.p.set('unrelated',{pending:37});failClean(f);
 if(entry.label){getWallet(f.p).res[labelToAttr(entry.label)!]=MAX-gain;f.p.markDirty('wallet');}
 else{getBag(f.p).items.find(i=>i.base_id===entry.reward.base_id)!.num=MAX-gain;f.p.markDirty('bag');}
 const expected=balance(f.p);for(const d of Object.values<any>(f.row.award)){const label=resourceLabelOfItem(d.base_id),key=label?'asset:'+labelToAttr(label):'item:'+d.base_id;expected[key]=(expected[key]??0)+d.num;}
 assert.equal(f.call().res,1);assert.deepEqual(balance(f.p),expected);assert.deepEqual(f.repo.loadModule(f.p.rid,'unrelated',undefined),{pending:37});
 assert.deepEqual(f.p.read<any>(f.key).metadata,{keep:entry.kind});f.sameCold();failClean(f);
});
for(const kind of ['seven','online'] as const)test(kind+' original mixed award exact boundary survives partial SQL failure without early notification',t=>{
 const id=kind==='seven'?1:100001,f=fixture(t,kind,id),gain=kind==='seven'?200:50;getWallet(f.p).res[RES_ATTR.gold]=MAX-gain;f.p.markDirty('wallet');assert.ok(f.p.flush(true));f.p.set('unrelated',{pending:39});
 const save=f.repo.saveModule.bind(f.repo);let n=0;f.repo.saveModule=(...args)=>{save(...args);if(++n===2)throw Error('login-reward-partial-sql');};
 failClean(f);assert.ok(n>=2);f.repo.saveModule=save;assert.equal(f.call().res,1);assert.equal(getWallet(f.p).res[RES_ATTR.gold],MAX);f.sameCold();failClean(f);
});
for(const kind of ['seven','online'] as const)test(kind+' untouched high legacy balance and int64 exp stay valid',t=>{
 const f=fixture(t,kind,kind==='seven'?7:100004);getWallet(f.p).res[RES_ATTR.gold]=MAX+1;getWallet(f.p).res[RES_ATTR.exp]=Number.MAX_SAFE_INTEGER;f.p.markDirty('wallet');
 assert.equal(f.call().res,1);assert.equal(getWallet(f.p).res[RES_ATTR.gold],MAX+1);assert.equal(getWallet(f.p).res[RES_ATTR.exp],Number.MAX_SAFE_INTEGER);f.sameCold();
});
for(const kind of ['seven','online'] as const)test(kind+' aliases accumulate at final balance while exp remains int64',t=>{
 const f=fixture(t,kind,kind==='seven'?1:100001),award=f.row.award;f.row.award={0:{type:'gain',label:'coin',num:1},1:{type:'gain',label:'item',base_id:4,num:1},2:{type:'gain',label:'exp',num:3}};
 try{getWallet(f.p).res[RES_ATTR.coin]=MAX-1;getWallet(f.p).res[RES_ATTR.exp]=MAX;f.p.markDirty('wallet');assert.ok(f.p.flush(true));failClean(f);
  getWallet(f.p).res[RES_ATTR.coin]=MAX-2;f.p.markDirty('wallet');assert.equal(f.call().res,1);assert.equal(getWallet(f.p).res[RES_ATTR.coin],MAX);assert.equal(getWallet(f.p).res[RES_ATTR.exp],MAX+3);f.sameCold();
 }finally{f.row.award=award;}
});
function balance(p:Player){const out:Record<string,number>={};for(const [k,n]of Object.entries(getWallet(p).res))out['asset:'+k]=n;for(const i of getBag(p).items)out['item:'+i.base_id]=(out['item:'+i.base_id]??0)+i.num;return out;}
function snap(f:ReturnType<typeof fixture>){return{sql:f.db.all('SELECT * FROM role_module ORDER BY module'),roles:f.db.all('SELECT * FROM role'),row:structuredClone(f.p.row),dirty:f.p.dirtyCount,cache:structuredClone([f.key,'wallet','bag','recharge','unrelated'].map(k=>[k,f.p.peek(k)]))};}
function failClean(f:ReturnType<typeof fixture>){const before=snap(f);assert.equal(f.call().res,0);assert.deepEqual(snap(f),before);assert.deepEqual(f.packets.map(p=>p.cmd),[f.cmd]);}
function fixture(t:TestContext,kind:Kind,id:number){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'login-online-bounds',zoneId:1});
 const r=repo.createRole({accountId:a.id,zoneId:1,name:kind,lev:150,career:0,sex:1,realm:1,gold:0}),now=Math.floor(Date.now()/1000);
 db.run('UPDATE role SET created_at=? WHERE rid=?',now-7*86400,r.rid);const p=new Player(repo,repo.getRole(r.rid)!),key=kind==='seven'?'sevenLogin':'olGift',cmd=kind==='seven'?30802:30111;
 const rows=data.records<any>(kind==='seven'?'seven_day_login_data':'welfare_data',kind==='seven'?'1':'4'),row=rows.find(r=>(kind==='seven'?r.day:r.id)===id);
 p.set(key,kind==='seven'?{claimed:[],metadata:{keep:kind}}:{loginTime:now,lastTick:now,onlineTime:rows.reduce((n,r)=>n+r.ol_time,0),claimed:rows.filter(r=>r.id<id).map(r=>r.id),version:2,metadata:{keep:kind}});
 p.set('wallet',{res:{},metadata:{keep:kind}});p.set('bag',{items:[],next_id:1000,metadata:{keep:kind}});p.set('recharge',{total_yuan:6,reward_his:[1],metadata:{keep:kind}});assert.ok(p.flush(true));
 const packets:{cmd:number;payload:any}[]=[],handlers=new Map<number,Function>(),world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{error(){}}},session:any={player:p,world,send:(cmd:number,payload:any)=>packets.push({cmd,payload:structuredClone(payload)})};
 const module=kind==='seven'?new SevenLoginModule():new OlGiftModule();module.register({on:(c,h)=>handlers.set(c,h)});
 return{db,repo,p,row,key,cmd,packets,call(){packets.length=0;handlers.get(cmd)!({cmd,data:kind==='seven'?{day:id}:{ol_gift_id:id},session,world});return packets.find(p=>p.cmd===cmd)!.payload;},
  sameCold(){const cold=new Player(repo,repo.getRole(p.rid)!);for(const k of [key,'wallet','bag','recharge','unrelated'])assert.deepEqual(cold.read(k),p.peek(k));assert.deepEqual(p.read('recharge'),{total_yuan:6,reward_his:[1],metadata:{keep:kind}});}
 };
}
