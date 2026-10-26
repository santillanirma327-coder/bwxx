import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {createModules} from '../src/game/modules/index.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';
import {countItem} from '../src/game/services/item.ts';
import {getByLabel} from '../src/game/services/wallet.ts';
const data=new GameData('data/config');
const born=Date.parse('2026-10-01T23:59:59+08:00')/1000;
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>db.close());const a=repo.findOrCreateAccount({account:'seven-login',zoneId:1});
 const row=repo.createRole({accountId:a.id,zoneId:1,name:'七日',lev:1,career:0,sex:1,realm:1,gold:0});db.run('UPDATE role SET created_at=? WHERE rid=?',born,row.rid);
 const player=new Player(repo,repo.getRole(row.rid)!),packets:any[]=[],handlers=new Map<number,any>(),modules=createModules();let now=born;
 const world:any={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},error(){}},invalidateRank(){}};
 const session:any={player,world,send:(cmd:number,value:any)=>packets.push({cmd,data:structuredClone(value)})};
 for(const m of modules)m.register({on:(c,h)=>handlers.set(c,h)});
 const ctx=(cmd:number,args:any={})=>({cmd,data:args,world,session});
 const call=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)?.(ctx(cmd,args));return packets.findLast(p=>p.cmd===cmd)?.data};
 const snapshot=(p=player)=>({save:structuredClone(p.read('sevenLogin')),bag:structuredClone(p.read('bag')),wallet:structuredClone(p.read('wallet')),gold:p.row.gold});
 return{db,repo,player,session,world,packets,call,snapshot,cold:()=>new Player(repo,repo.getRole(player.rid)!),at:(v:number)=>{now=v},enter:()=>modules.find(m=>m.name==='sevenLogin')?.onEnter?.(ctx(10001))};
}
test('new roles receive the original classic-seven query without creating a save',t=>{const f=fixture(t),before=f.snapshot();assert.deepEqual(f.call(30801),{day:1,day_list:[],is_new:0});assert.deepEqual(f.snapshot(),before);assert.equal(f.player.dirtyCount,0)});
test('native login initialization pushes the classic seven-day entrance for a level-one role',t=>{const f=fixture(t);f.enter();assert.deepEqual(f.packets.find(p=>p.cmd===30801)?.data,{day:1,day_list:[],is_new:0})});
test('day one grants exact original wallet and bag rewards once and survives a cold read',t=>{
 const f=fixture(t);assert.equal(f.call(30802,{day:1})?.res,1);assert.equal(getByLabel(f.player,'gold'),200);assert.equal(countItem(f.player,1000050),100);assert.equal(getByLabel(f.player,'coin'),20000);assert.equal(getByLabel(f.player,'hero_exp'),20000);
 assert.deepEqual(f.snapshot(f.cold()),f.snapshot());const before=f.snapshot();assert.equal(f.call(30802,{day:1})?.res,0);assert.deepEqual(f.snapshot(),before);
});
test('tomorrow is locked until Shanghai midnight rather than twenty-four hours',t=>{const f=fixture(t);assert.equal(f.call(30802,{day:2})?.res,0);f.at(born+1);assert.equal(f.call(30801)?.day,2);assert.equal(f.call(30802,{day:2})?.res,1);assert.equal(countItem(f.player,405060),50)});
test('registration age unlocks missed days without requiring consecutive login or order',t=>{const f=fixture(t);f.at(born+6*86400+1);assert.equal(f.call(30802,{day:7})?.res,1);assert.equal(f.call(30802,{day:1})?.res,1);assert.deepEqual(f.call(30801)?.day_list,[{day:1},{day:7}])});
test('the displayed age advances beyond seven so the real client can hide a fully claimed entrance',t=>{const f=fixture(t);f.at(born+6*86400+1);for(let day=1;day<=7;day++)assert.equal(f.call(30802,{day})?.res,1);const panel=f.call(30801);assert.equal(panel?.day,8);assert.equal(panel.day_list.length,7);f.at(born+300*86400);assert.equal(f.call(30801)?.day,127)});
test('invalid and fractional claim days never initialize the save or grant anything',t=>{const f=fixture(t),before=f.snapshot();for(const day of [0,-1,8,1.5,NaN,Infinity,'1',undefined]){assert.equal(f.call(30802,{day})?.res,0);assert.deepEqual(f.snapshot(),before)}});
test('queries preserve old valid claim arrays and do not rewrite or sort the stored save',t=>{const f=fixture(t);f.player.set('sevenLogin',{claimed:[2,1]});f.player.flush(true);const before=f.snapshot();f.at(born+86400);assert.deepEqual(f.call(30801)?.day_list,[{day:1},{day:2}]);assert.deepEqual(f.snapshot(),before);assert.equal(f.player.dirtyCount,0)});
test('malformed ledgers cannot be treated as a fresh player and duplicate an award',t=>{const f=fixture(t);for(const claimed of [[1,1],[0],[8],['1'],null]){f.player.set('sevenLogin',{claimed});f.player.flush(true);const before=f.snapshot();assert.equal(f.call(30802,{day:1})?.res,0);assert.deepEqual(f.snapshot(),before)}});
test('a partial module SQL write rolls back the claim and exact resources without a success or reward notice',t=>{
 const f=fixture(t),before=f.snapshot(),save=f.repo.saveModule.bind(f.repo);f.repo.saveModule=((rid:number,key:string,value:any)=>{save(rid,key,value);if(key==='sevenLogin')throw Error('partial SQL failure')}) as any;
 assert.equal(f.call(30802,{day:1})?.res,0);assert.deepEqual(f.snapshot(),before);assert.deepEqual(f.snapshot(f.cold()),before);assert.equal(f.packets.filter(p=>p.cmd===30802&&p.data.res===1||p.cmd===17021).length,0);
 f.repo.saveModule=save;assert.equal(f.call(30802,{day:1})?.res,1);assert.deepEqual(f.snapshot(f.cold()),f.snapshot());
});
test('success is deferred until the claim is durable, then the actual bag precedes its reward popup',t=>{
 const f=fixture(t),send=f.session.send;f.session.send=(cmd:number,value:any)=>{if(cmd===30802&&value.res===1)assert.deepEqual(f.snapshot(f.cold()),f.snapshot());send(cmd,value)};
 assert.equal(f.call(30802,{day:1})?.res,1);const cmds=f.packets.map(p=>p.cmd);assert.ok(cmds.includes(17000));assert.ok(cmds.includes(17021));assert.ok(cmds.indexOf(17000)<cmds.indexOf(17021));
});
test('bad reward descriptors reject the entire claim rather than silently skipping part of a gift',t=>{
 const f=fixture(t),record=data.record.bind(data);const old=record<any>('seven_day_login_data','1',1);
 data.record=((table:string,sheet:string,id:any)=>table==='seven_day_login_data'&&sheet==='1'&&Number(id)===1?{...old,award:{...old.award,bad:{type:'gain',label:'item',base_id:999999999,num:1}}}:record(table,sheet,id)) as any;
 t.after(()=>{data.record=record});const before=f.snapshot();assert.equal(f.call(30802,{day:1})?.res,0);assert.deepEqual(f.snapshot(),before);
});
test('clock rollback cannot erase already-claimed days or produce a repeat award',t=>{const f=fixture(t);f.at(born+86400);assert.equal(f.call(30802,{day:2})?.res,1);f.at(born);const before=f.snapshot();assert.equal(f.call(30802,{day:2})?.res,0);assert.deepEqual(f.snapshot(),before)});
test('future or invalid registration times do not become a new grantable account',t=>{const f=fixture(t);for(const created of [0,NaN,born+100]){f.player.row.created_at=created;const before=f.snapshot();assert.equal(f.call(30802,{day:1})?.res,0);assert.deepEqual(f.snapshot(),before)}});

test('Shanghai midnight behavior is independent from the process timezone',t=>{const f=fixture(t),before=process.env.TZ;t.after(()=>{if(before===undefined)delete process.env.TZ;else process.env.TZ=before});for(const tz of ['UTC','America/Los_Angeles','Asia/Shanghai']){process.env.TZ=tz;f.at(born);assert.equal(f.call(30801)?.day,1);f.at(born+1);assert.equal(f.call(30801)?.day,2)}});
test('claimed day one sends the authoritative displayed gold and exact backpack contents',t=>{const f=fixture(t);assert.equal(f.call(30802,{day:1})?.res,1);assert.equal(f.packets.find(p=>p.cmd===12011)?.data.gold,200);assert.equal(f.packets.find(p=>p.cmd===17000)?.data.items.filter((i:any)=>i.base_id===1000050).reduce((n:number,i:any)=>n+i.quantity,0),100)});
