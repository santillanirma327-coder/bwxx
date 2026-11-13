import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';import {readFileSync,mkdtempSync,rmSync} from 'node:fs';import path from 'node:path';import {tmpdir} from 'node:os';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {createModules} from '../src/game/modules/index.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';import {encodeFrame} from '../src/net/codec.ts';
import {friendStateKey} from '../src/game/services/friendState.ts';
const data=new GameData('data/config'),schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext,file=':memory:',existingIds?:number[]){
 const db=new Db(file),repo=new Repo(db),now={value:1800000000};t.after(()=>db.close());const packets:any[]=[],sessions:any[]=[],handlers=new Map<number,any>(),modules=createModules();
 const ids=existingIds??[1,1,1,2].map((zone,i)=>{const a=repo.findOrCreateAccount({account:'private-history-'+i,zoneId:zone});return repo.createRole({accountId:a.id,zoneId:zone,name:'私聊历史'+i,lev:200,career:1,sex:1,realm:1,gold:0}).rid;});
 for(const rid of ids){const p=new Player(repo,repo.getRole(rid)!);sessions.push({player:p,isClosed:false,send(cmd:number,value:any){if([10402,10413,11801].includes(cmd))encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({rid:p.rid,cmd,data:structuredClone(value)});}});}
 const world:any={deps:{...WORLD_DEPS(data),repo,config:{platform:'release',zoneId:1}},modules,now:()=>now.value,onlineByRid:new Map(sessions.map(s=>[s.player.rid,s])),getOnline:(rid:number)=>sessions.find(s=>s.player.rid===rid),log:{debug(){},info(){},error(){}},broadcast(){}};
 for(const m of modules)m.register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(i:number,cmd:number,args:any={})=>{packets.length=0;const session=sessions[i];handlers.get(cmd)?.({world,session,cmd,data:args,reply:session.send.bind(session)});return packets.findLast(p=>p.rid===ids[i]&&p.cmd===cmd)?.data;};
 const chat=(msg='真实私聊',from=0,to=1)=>call(from,10402,{id:BigInt(ids[to]),platform:'release',zone_id:1,msg});
 const history=(i=0)=>call(i,10413).arr2;
 return{db,repo,now,world,ids,sessions,handlers,packets,call,chat,history};
}

test('original single-direction10414 deletion is registered without inventing a response schema',t=>{
 const f=fixture(t);assert.equal(Object.hasOwn(schemas,10414),false,'original10414 has no R10414');assert.ok(f.handlers.has(10414),'default10414 handler must exist');
});
test('an actually accepted private message is restored only to its two participants through original10413.arr2',t=>{
 const f=fixture(t);f.chat();assert.deepEqual(f.packets.filter(p=>p.cmd===10402).map(p=>p.rid),[f.ids[1],f.ids[0]]);
 const sent=f.history(0),received=f.history(1);assert.equal(sent.length,1,'sender own history must survive a query');assert.equal(received.length,1);assert.equal(sent[0].msg,'真实私聊');assert.equal(received[0].msg,'真实私聊');assert.equal(sent[0].rid,BigInt(f.ids[0]));assert.equal(sent[0].t_id,BigInt(f.ids[1]));assert.deepEqual(f.history(2),[]);assert.deepEqual(f.history(3),[]);
});
test('real SQLite close and fresh default world keep accepted private traffic without seeded history',t=>{
 const directory=mkdtempSync(path.join(tmpdir(),'bwxx-private-history-')),file=path.join(directory,'game.sqlite');t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const warm=fixture(t,file);warm.chat('真正停服前的私信');assert.equal(warm.packets.filter(p=>p.cmd===10402).length,2);warm.db.close();
 const cold=fixture(t,file,warm.ids);try{assert.equal(cold.history(0).length,1,'fresh SQLite-backed sender history');assert.equal(cold.history(1)[0].msg,'真正停服前的私信');assert.deepEqual(cold.history(2),[]);}finally{cold.db.close();}
});

test('accepted stranger peers have truthful type2 metadata without creating a friendship graph',t=>{
 const f=fixture(t);f.chat();const before=f.repo.getGlobal(friendStateKey(1)),list=f.call(0,11801).list,peer=list.find((r:any)=>Number(r.id)===f.ids[1]);assert.ok(peer,'accepted actual peer must be available to the original cold private header');assert.equal(peer.type,2);assert.equal(peer.name,f.sessions[1].player.name);assert.equal(f.repo.getGlobal(friendStateKey(1)),before);
});

test('single-direction deletion removes only the requester peer copies and repeated deletion is harmless',t=>{
 const f=fixture(t);f.chat('双向一');f.chat('双向二',1,0);f.chat('第三人',0,2);
 const peerBefore=f.history(1);f.call(0,10414,{rid:BigInt(f.ids[1]),channel:5});
 assert.deepEqual(f.history(0).map((p:any)=>p.msg),['第三人']);assert.deepEqual(f.history(1),peerBefore);
 f.call(0,10414,{rid:BigInt(f.ids[1]),channel:5});assert.deepEqual(f.history(1),peerBefore);
 f.chat('删除后新信',1,0);assert.deepEqual(f.history(0).map((p:any)=>p.msg),['第三人','删除后新信']);assert.equal(f.history(1).length,3);
});

for(const stage of ['first-copy','second-copy','clock','prune'])test('SQL failure after '+stage+' rolls back every copy and clock, then identical text may retry',t=>{
 const f=fixture(t),run=f.db.run.bind(f.db);let copies=0;
 f.db.run=((sql:string,...args:any[])=>{const out=run(sql,...args);if(sql.startsWith('INSERT INTO private_chat_history'))copies++;
  if(stage==='first-copy'&&copies===1||stage==='second-copy'&&copies===2||stage==='clock'&&sql.startsWith('INSERT INTO private_chat_clock')||stage==='prune'&&sql.startsWith('DELETE FROM private_chat_history'))throw Error('injected after '+stage);return out;})as any;
 f.chat();assert.equal(f.packets.some(p=>p.cmd===10402),false);assert.deepEqual(f.db.all('SELECT * FROM private_chat_history'),[]);assert.deepEqual(f.db.all('SELECT * FROM private_chat_clock'),[]);
 f.db.run=run;f.chat();assert.equal(f.history(0).length,1);assert.equal(f.history(1).length,1);
});

test('failed deletion retains both durable copies and can be retried through10414',t=>{
 const f=fixture(t);f.chat();const before=f.db.all('SELECT * FROM private_chat_history ORDER BY id'),run=f.db.run.bind(f.db);
 f.db.run=((sql:string,...args:any[])=>{const out=run(sql,...args);if(sql.startsWith('DELETE FROM private_chat_history'))throw Error('delete failure');return out;})as any;
 f.call(0,10414,{rid:BigInt(f.ids[1]),channel:5});assert.deepEqual(f.db.all('SELECT * FROM private_chat_history ORDER BY id'),before);assert.ok(f.packets.some(p=>p.cmd===12199));
 f.db.run=run;f.call(0,10414,{rid:BigInt(f.ids[1]),channel:5});assert.deepEqual(f.history(0),[]);assert.equal(f.history(1).length,1);
});

test('failed10414 deletion restores the original optimistic client through its existing history snapshot',t=>{
 const f=fixture(t);f.chat('删除失败必须恢复原会话');const run=f.db.run.bind(f.db);
 f.db.run=((sql:string,...args:any[])=>{const out=run(sql,...args);if(sql.startsWith('DELETE FROM private_chat_history'))throw Error('delete fault after SQL');return out;})as any;
 f.call(0,10414,{rid:BigInt(f.ids[1]),channel:5});assert.ok(f.packets.some(p=>p.cmd===12199));
 const restored=f.packets.find(p=>p.rid===f.ids[0]&&p.cmd===10413);assert.ok(restored,'original local deletion must receive canonical history when SQL did not commit');assert.equal(restored.data.arr2[0].msg,'删除失败必须恢复原会话');assert.equal(restored.data.arr2.length,1);
});

for(const target of [0,1])test('socket notification failure for participant'+target+' cannot undo accepted durable history',t=>{
 const f=fixture(t),send=f.sessions[target].send;f.sessions[target].send=(cmd:number,value:any)=>{if(cmd===10402)throw Error('socket closed after commit');send(cmd,value);};
 f.chat();assert.equal(f.history(0).length,1);assert.equal(f.history(1).length,1);assert.equal(f.packets.some(p=>p.cmd===12199),false);
});

test('history and deletion never flush unrelated player pending modules or expose private text as public evidence',t=>{
 const f=fixture(t);f.sessions[0].player.set('privateUnrelated',{keep:true});const count=f.sessions[0].player.dirtyCount;
 f.chat('隐私正文');f.history();f.call(0,10414,{rid:BigInt(f.ids[1]),channel:5});
 assert.equal(f.sessions[0].player.dirtyCount,count);assert.equal(f.repo.loadModule(f.ids[0],'privateUnrelated',null),null);
 assert.deepEqual(f.db.all('SELECT * FROM chat_report_history'),[]);assert.deepEqual(f.db.all('SELECT * FROM chat_report'),[]);
});

test('invalid10414 channels and identities never delete an accepted transcript',t=>{
 const f=fixture(t);f.chat();const before=f.db.all('SELECT * FROM private_chat_history ORDER BY id');
 for(const args of [{rid:BigInt(f.ids[1]),channel:1},{rid:BigInt(f.ids[1]),channel:'5'},{rid:'2',channel:5},{rid:0,channel:5},{rid:NaN,channel:5},{rid:BigInt(f.ids[0]),channel:5},{rid:BigInt(f.ids[3]),channel:5}]){
  f.call(0,10414,args);assert.ok(f.packets.some(p=>p.cmd===12199));assert.deepEqual(f.db.all('SELECT * FROM private_chat_history ORDER BY id'),before);
 }
});

test('actual SQL sender identity replaces stale cached name and level in accepted packets',t=>{
 const f=fixture(t);f.repo.updateRoleFields(f.ids[0],{name:'真实SQL新名',lev:42});f.chat();const sent=f.history(0)[0];assert.equal(sent.name,'真实SQL新名');assert.equal(sent.lev,42);assert.equal(f.sessions[0].player.name,'私聊历史0');
});

test('forged SQL packet identity refuses history without exposing any partial snapshot',t=>{
 const f=fixture(t);f.chat();const row=f.db.get<any>('SELECT * FROM private_chat_history WHERE owner_rid=?',f.ids[0]),packet=JSON.parse(row.packet);packet.rid=String(f.ids[2]);
 f.db.run('UPDATE private_chat_history SET packet=? WHERE id=?',JSON.stringify(packet),row.id);f.call(0,10413);
 assert.equal(f.packets.some(p=>p.cmd===10413),false);assert.ok(f.packets.some(p=>p.cmd===12199));assert.equal(f.history(1).length,1);
});

test('retention is per owner, exact same-second duplicate messages remain distinct, and time rollback cannot accept new writes',t=>{
 const f=fixture(t);for(let i=0;i<102;i++)f.chat('同一秒相同正文');assert.equal(f.history(0).length,100);assert.equal(f.history(1).length,100);
 const before=f.db.all('SELECT * FROM private_chat_history ORDER BY id');f.now.value--;f.chat('回拨拒绝');assert.ok(f.packets.some(p=>p.cmd===12199));assert.deepEqual(f.db.all('SELECT * FROM private_chat_history ORDER BY id'),before);
 f.now.value++;f.call(0,10414,{rid:BigInt(f.ids[1]),channel:5});f.now.value--;f.chat('删除不能绕时钟');assert.ok(f.packets.some(p=>p.cmd===12199));
 f.now.value+=30*86400+2;assert.deepEqual(f.history(1),[]);f.chat('过期后新消息');assert.equal(f.history(0).length,1);assert.equal(f.history(1).length,1);
});

test('a different configured platform cannot read or delete this platforms private copies',t=>{
 const f=fixture(t);f.chat();const before=f.db.all('SELECT * FROM private_chat_history ORDER BY id');f.world.deps.config.platform='other';assert.deepEqual(f.history(),[]);
 f.call(0,10414,{rid:BigInt(f.ids[1]),channel:5});assert.deepEqual(f.db.all('SELECT * FROM private_chat_history ORDER BY id'),before);
});
