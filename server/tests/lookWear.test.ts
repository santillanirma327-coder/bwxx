import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {LookModule,getLookSave} from '../src/game/modules/look.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createHero} from '../src/game/modules/hero.ts';
import {RES_ATTR} from '../src/game/services/attrs.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
function fixture(t:TestContext,bare=false){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'look-wear',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'外观玩家',lev:200,career:1,sex:1,realm:1,gold:0}));
 if(!bare){p.set('hero',{heroes:[createHero(105010,1,40,6),createHero(105020,2,40,6)],next_id:3,max_num:100,buy_count:0});p.set('wallet',{res:{[RES_ATTR.money]:10}});getLookSave(p);p.flush(true);}
 const packets:{cmd:number;data:any}[]=[],profileChanges:number[]=[],world:any={deps:{...WORLD_DEPS(data),repo},now:()=>Math.floor(Date.now()/1000),log:{info(){},error(){}},invalidateRank(){},notifyRoleProfileChanged:(rid:number)=>profileChanges.push(rid)},session:any={player:p,world,send:(cmd:number,v:any)=>{observe?.(cmd,v);packets.push({cmd,data:structuredClone(v)});}},handlers=new Map<number,Function>();let observe:((cmd:number,v:any)=>void)|undefined;new LookModule().register({on:(c,h)=>handlers.set(c,h)});
 const call=(cmd:number,id:number)=>{packets.length=0;handlers.get(cmd)!({world,session,cmd,data:{id},reply:session.send});return packets.find(p=>p.cmd===cmd)?.data;},snapshot=()=>structuredClone({row:p.row,look:p.read('look'),hero:p.read('hero'),wallet:p.read('wallet'),recharge:p.read('recharge'),dirty:p.dirtyCount,sql:db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',p.rid)});return{db,repo,p,world,session,packets,profileChanges,call,snapshot,onSend:(fn:(c:number,v:any)=>void)=>observe=fn};
}
const cases=[{cmd:12222,kind:'frame',id:10000001},{cmd:12223,kind:'frame',id:10000001},{cmd:12232,kind:'head',id:100002},{cmd:12242,kind:'figure',id:10502001}];
for(const {cmd,kind,id} of cases){
 test('wear '+cmd+' persists exact configured '+kind+' before success and notifies committed identity',t=>{const f=fixture(t);f.onSend((c,v)=>{if(c===cmd&&v.res===1){const cold=new Player(f.repo,f.repo.getRole(f.p.rid)!);assert.equal(getLookSave(cold).cur[kind],id);}});assert.equal(f.call(cmd,id).res,1);assert.equal(getLookSave(new Player(f.repo,f.repo.getRole(f.p.rid)!)).cur[kind],id);assert.deepEqual(f.profileChanges,[f.p.rid]);assert.equal(f.packets.find(p=>p.cmd===12201)!.data.list.find((l:any)=>l.key===(kind==='head'?1:kind==='frame'?2:3)).val,id);});
 test('wear '+cmd+' write-after failure restores original modules and pending state then retry persists',t=>{const f=fixture(t);f.p.set('pending-look-wear',{n:7});const before=f.snapshot(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=(...args)=>{save(...args);throw Error('look write-after');};assert.equal(f.call(cmd,id).res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.packets.some(p=>[12201,12011].includes(p.cmd)),false);assert.deepEqual(f.profileChanges,[]);f.repo.saveModule=save;assert.equal(f.call(cmd,id).res,1);assert.equal(getLookSave(new Player(f.repo,f.repo.getRole(f.p.rid)!)).cur[kind],id);});
}
test('invalid or locked wear never creates real defaults or submits unrelated pending modules',t=>{for(const cmd of [12222,12223,12232,12242]){const f=fixture(t,true);f.p.set('pending-look-invalid',{n:8});const before=f.snapshot();assert.equal(f.call(cmd,999999).res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.call(cmd,cmd===12222||cmd===12223?10000001:cmd===12232?100002:10502001).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.profileChanges,[]);}});
test('first wear save failure leaves look, hero, wallet and recharge defaults absent',t=>{const f=fixture(t,true),before=f.snapshot();f.repo.saveModule=()=>{throw Error('first look save failure');};assert.equal(f.call(12222,10000000).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.profileChanges,[]);});
test('legacy incomplete look save is normalized only inside a successful durable wear',t=>{const f=fixture(t);f.p.set('look',{cur:{head:100001}});f.p.flush(true);assert.equal(f.call(12232,100002).res,1);const s=getLookSave(new Player(f.repo,f.repo.getRole(f.p.rid)!));assert.equal(s.cur.head,100002);assert.ok(s.owned.head.includes(100002));assert.ok(s.expire.head);});

test('native frame button first write failure leaves defaults absent and retry durably equips',t=>{const f=fixture(t,true),before=f.snapshot(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=()=>{throw Error('first native frame save failure');};assert.equal(f.call(12223,10000000).res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.profileChanges,[]);f.repo.saveModule=save;assert.equal(f.call(12223,10000000).res,1);assert.equal(getLookSave(new Player(f.repo,f.repo.getRole(f.p.rid)!)).cur.frame,10000000);});

test('native frame button authoritative list and role contain the durable selection',t=>{const f=fixture(t);assert.equal(f.call(12223,10000001).res,1);const list=f.packets.find(p=>p.cmd===12221)!.data.arr;assert.deepEqual(list.filter((r:any)=>r.state===1).map((r:any)=>r.id),[10000001]);assert.equal(f.packets.find(p=>p.cmd===12011)!.data.looks.find((r:any)=>r.key===2).val,10000001);assert.equal(f.p.read('recharge'),undefined);});
