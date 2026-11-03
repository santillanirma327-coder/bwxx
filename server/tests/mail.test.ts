import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { MailModule } from '../src/game/modules/mail.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { countItem } from '../src/game/services/item.ts';
import { GameData } from '../src/data/configLoader.ts';
const data = new GameData('data/config');
function fixture(){
 const db=new Db(':memory:'),repo=new Repo(db),a=repo.findOrCreateAccount({account:'mail native protocol',zoneId:1}),player=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'Mail',career:0,sex:1,realm:0,lev:100,gold:0}));
 const packets:{cmd:number;data:any}[]=[],handlers=new Map<number,any>(),world:any={deps:{repo,data},now:()=>1800000000,log:{error(){},info(){}}},session:any={player,send(cmd:number,data:any){packets.push({cmd,data:structuredClone(data)});}};
 new MailModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(cmd:number,data={})=>{packets.length=0;handlers.get(cmd)({cmd,data,world,session,reply:session.send});};
 const last=(cmd:number)=>packets.findLast(p=>p.cmd===cmd)?.data;
 const mail=(items:any={assets:[],items:[{base_id:10,bind:1,quantity:10}]},owner=player.rid,expires=world.now()+86400)=>repo.addMail({rid:owner,title:'Native mail',content:'',sender:'系统',items:JSON.stringify(items),created_at:world.now(),expire_at:expires});
 return {db,repo,player,packets,world,session,call,last,mail};
}
test('native mail read only marks read; single-claim button grants wallet items exactly once and reports 16005',()=>{
 const f=fixture();try{
  const id=f.mail();f.call(16000);assert.equal(f.last(16000).sign,0);assert.equal(f.last(16000).mails[0].items[0].base_id,10);
  f.call(16002,{ids:[{id}]});assert.equal(f.last(16002).code,1);assert.equal(f.repo.getMail(id,f.player.rid)!.status,1);assert.equal(getByLabel(f.player,'energy'),0);assert.equal(f.last(17021),undefined);assert.equal(Number(f.last(16006).ids[0].id),id);
  f.call(16004,{id});assert.equal(f.last(16004).code,1);assert.equal(Number(f.last(16005).id),id);assert.equal(getByLabel(f.player,'energy'),10);assert.equal(countItem(f.player,10),0);
  f.call(16004,{id});assert.equal(getByLabel(f.player,'energy'),10);assert.equal(f.last(17021),undefined);
 }finally{f.db.close();}
});
test('native delete batch preserves unread and unclaimed mail, deletes read plain/claimed mail and rolls back partial deletes',()=>{
 const f=fixture();try{
  const pending=f.mail(),plain=f.mail([]),claimed=f.mail();f.call(16004,{id:claimed});
  f.call(16001,{ids:[{id:pending},{id:plain}]});assert.deepEqual(f.last(16003).ids,[]);assert.ok(f.repo.getMail(pending,f.player.rid));
  f.call(16002,{ids:[{id:plain}]});const del=f.repo.deleteMail.bind(f.repo);let writes=0;f.repo.deleteMail=(...a)=>{del(...a);if(++writes===2)throw Error('second delete failed');};
  f.call(16001,{ids:[{id:plain},{id:claimed}]});assert.equal(f.last(16001).code,0);assert.equal(f.last(16003),undefined);assert.ok(f.repo.getMail(plain,f.player.rid));assert.ok(f.repo.getMail(claimed,f.player.rid));
  f.repo.deleteMail=del;f.call(16001,{ids:[{id:pending},{id:plain},{id:claimed}]});assert.deepEqual(f.last(16003).ids.map((r:any)=>Number(r.id)),[plain,claimed]);assert.ok(f.repo.getMail(pending,f.player.rid));
 }finally{f.db.close();}
});
test('claim-all uses native success code one, ignores expired/text mails and presents wallet assets with real item IDs',()=>{
 const f=fixture();try{
  const id=f.mail({assets:[{type:-49,val:30}],items:[{base_id:100030,bind:1,quantity:2}]}),text=f.mail([]),expired=f.mail(undefined,f.player.rid,f.world.now()-1),foreign=f.mail(undefined,f.player.rid+1);
  f.call(16000);assert.equal(f.last(16000).mails.length,2);assert.equal(f.last(16000).mails.find((m:any)=>Number(m.id)===id).assets[0].type,9);
  f.call(16004,{id:foreign});assert.equal(getByLabel(f.player,'energy'),0);f.call(16004,{id:expired});assert.equal(getByLabel(f.player,'energy'),0);
  f.call(16007);assert.equal(f.last(16007).error_code,1);assert.equal(getByLabel(f.player,'contribution'),30);assert.equal(countItem(f.player,100030),2);assert.equal(f.repo.getMail(text,f.player.rid)!.status,0);assert.equal(f.repo.getMail(expired,f.player.rid)!.status,0);
  f.call(16007);assert.equal(getByLabel(f.player,'contribution'),30);assert.equal(countItem(f.player,100030),2);
 }finally{f.db.close();}
});
test('batch reading failure rolls back read flags and emits no successful native read push',()=>{
 const f=fixture();try{
  const a=f.mail(),b=f.mail(),save=f.repo.updateMailStatus.bind(f.repo);let writes=0;
  f.repo.updateMailStatus=(...args)=>{save(...args);if(++writes===2)throw Error('second read failed');};f.call(16002,{ids:[{id:a},{id:b}]});
  assert.equal(f.last(16002).code,0);assert.equal(f.last(16006),undefined);assert.equal(f.repo.getMail(a,f.player.rid)!.status,0);assert.equal(f.repo.getMail(b,f.player.rid)!.status,0);assert.equal(getByLabel(f.player,'energy'),0);
 }finally{f.db.close();}
});
