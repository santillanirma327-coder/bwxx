import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { TaxModule,taxSave } from '../src/game/modules/tax.ts';
import { addByLabel,getByLabel } from '../src/game/services/wallet.ts';
import { ByteWriter,encode } from '../src/net/codec.ts';
const schema=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),data=new GameData('data/config');
 const a=repo.findOrCreateAccount({account:'tax-test',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Tax',lev:200,career:0,sex:1,realm:0,gold:0}));
 let now=Date.parse('2026-10-23T08:59:59+08:00')/1000;const packets:any[]=[],handlers=new Map<number,any>();
 const world:any={deps:{repo,data},now:()=>now,log:{error(){},info(){}}};
 const session:any={player:p,world,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};
 addByLabel(p,'gold',1000);p.flush(true);new TaxModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,args={})=>{packets.length=0;handlers.get(cmd)({cmd,data:args,world,session});for(const packet of packets)if(schema[packet.cmd])encode(schema[packet.cmd],packet.data,new ByteWriter(),{fillDefaults:false});};
 const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
 const at=(iso:string)=>{now=Date.parse(iso)/1000;};
 const base=(type:number)=>Number(data.records<any>('tax_data','2').find(r=>r.type===type&&r.level_lower===200)!.award[0].num);
 return{db,repo,data,p,world,call,last,at,base,packets};
}

test('tax query excludes missing level bands so the native client never dereferences absent rewards',()=>{
 const f=fixture();try{
  f.p.updateRole({lev:220});f.call(30701);assert.deepEqual(f.last(30701).tax_list,[]);assert.equal(f.last(30701).left_refresh_time,0);
  f.call(30702,{type:1});assert.equal(f.last(30702).res,0);assert.equal(getByLabel(f.p,'coin'),0);
  f.p.updateRole({lev:200});f.call(30701);assert.equal(f.last(30701).tax_list.length,3);
 }finally{f.db.close()}
});
test('tax native query gives configured independent free/paid quotas and a fixed next refresh without granting currency',()=>{
 const f=fixture();try{
  f.call(30701);assert.deepEqual(f.last(30701).tax_list,[{type:1,left_times:1},{type:2,left_times:1},{type:3,left_times:1}]);
  assert.equal(f.last(30701).left_refresh_time,Date.parse('2026-10-23T09:00:00+08:00')/1000);assert.equal(getByLabel(f.p,'coin'),0);
  f.call(30701);assert.equal(getByLabel(f.p,'coin'),0);assert.deepEqual(f.repo.loadModule(f.p.rid,'tax',{}),{});
 }finally{f.db.close();}
});
test('tax free and paid claims use actual level rewards, exact gold costs, and cannot repeat within one refresh slot',()=>{
 const f=fixture();try{
  for(const type of [1,2,3]){f.call(30702,{type});assert.equal(f.last(30702).res,1);assert.equal(f.last(30702).left_times,0);}
  assert.equal(getByLabel(f.p,'coin'),f.base(1)+f.base(2)+f.base(3));assert.equal(getByLabel(f.p,'gold'),930);
  const before=getByLabel(f.p,'coin');for(const type of [1,2,3,0,4,-1,1.5]){f.call(30702,{type});assert.equal(f.last(30702).res,0);}
  assert.equal(getByLabel(f.p,'coin'),before);assert.equal(getByLabel(f.p,'gold'),930);
  assert.deepEqual(taxSave(new Player(f.repo,f.repo.getRole(f.p.rid)!)),taxSave(f.p));
 }finally{f.db.close();}
});
test('tax 0/9/19 Shanghai slots replace remaining quotas without offline accumulation or repeated resets on clock rollback',()=>{
 const f=fixture();try{
  f.call(30702,{type:1});assert.equal(f.last(30702).res,1);
  for(const iso of ['2026-10-23T09:00:00+08:00','2026-10-23T19:00:00+08:00','2026-10-24T00:00:00+08:00']){
   f.at(iso);f.call(30701);assert.equal(f.last(30701).tax_list[0].left_times,1);f.call(30702,{type:1});assert.equal(f.last(30702).res,1);
  }
  f.at('2026-10-23T08:59:59+08:00');f.call(30701);assert.equal(f.last(30701).tax_list[0].left_times,0);assert.equal(f.last(30701).left_refresh_time>Date.parse('2026-10-23T08:59:59+08:00')/1000,true);
  f.call(30702,{type:1});assert.equal(f.last(30702).res,0);
  f.at('2026-11-01T20:00:00+08:00');f.call(30701);assert.equal(f.last(30701).tax_list[0].left_times,1);
 }finally{f.db.close();}
});
test('tax VIP13 goldpointing bonus is 220 percent total rather than sum of lower tier bonuses',()=>{
 const f=fixture();try{
  f.p.updateRole({vip_lev:13});f.call(30702,{type:1});assert.equal(f.last(30702).res,1);
  assert.equal(getByLabel(f.p,'coin'),Math.floor(f.base(1)*3.2));assert.equal(getByLabel(f.p,'gold'),1000);
 }finally{f.db.close();}
});
test('tax unaffordable paid tier does not consume quota and partial DB persistence rolls back cost reward and slot',()=>{
 const f=fixture();try{
  addByLabel(f.p,'gold',-990);f.p.flush(true);f.call(30702,{type:2});assert.equal(f.last(30702).res,0);assert.equal(f.last(30702).left_times,1);
  addByLabel(f.p,'gold',100);f.p.flush(true);
  const taxBefore=structuredClone(f.repo.loadModule(f.p.rid,'tax',{}));
  const write=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{write(...args);throw Error('injected tax persistence');};
  f.call(30702,{type:2});assert.equal(f.last(30702).res,0);assert.equal(getByLabel(f.p,'gold'),110);assert.equal(getByLabel(f.p,'coin'),0);assert.deepEqual(taxSave(f.p).buckets,{});
  assert.deepEqual(f.repo.loadModule(f.p.rid,'tax',{}),taxBefore);assert.equal(f.packets.some(p=>p.cmd===17021),false);
  f.repo.saveModule=write;f.call(30702,{type:2});assert.equal(f.last(30702).res,1);assert.equal(getByLabel(f.p,'gold'),90);
 }finally{f.db.close();}
});
test('tax rejects missing paid cost, malformed reward and out-of-config level before spending or recording a claim',()=>{
 const f=fixture();try{
  const records=f.data.records.bind(f.data);let mode=0;
  f.data.records=((table:string,sheet:string)=>{const rows=structuredClone(records(table,sheet));if(table==='tax_data'&&sheet==='1'&&mode===0)(rows as any[]).find(r=>r.type===2).loss='';if(table==='tax_data'&&sheet==='2'&&mode===1)for(const row of rows as any[])row.award={0:{type:'gain',label:'coin',num:-1}};return rows;}) as any;
  f.call(30702,{type:2});assert.equal(f.last(30702).res,0);mode=1;f.call(30702,{type:1});assert.equal(f.last(30702).res,0);
  mode=2;f.p.row.lev=201;f.call(30702,{type:1});assert.equal(f.last(30702).res,0);assert.equal(getByLabel(f.p,'coin'),0);assert.equal(getByLabel(f.p,'gold'),1000);
 }finally{f.db.close();}
});
