import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import path from 'node:path';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {ChatModule,broadcastSystem} from '../src/game/modules/chat.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config');
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),now={value:1800000000};t.after(()=>db.close());const packets:any[]=[],sessions:any[]=[],handlers=new Map<number,Function>();
 const world:any={deps:{...WORLD_DEPS(data),repo,config:{platform:'release',zoneId:1}},now:()=>now.value,log:{debug(){},info(){},warn(){},error(){}},getOnline:(rid:number)=>sessions.find(s=>s.player?.rid===rid),broadcast(cmd:number,value:any,filter?:Function){for(const s of sessions)if(!filter||filter(s))s.send(cmd,value);}};
 for(const [i,zone] of [1,1,1,2].entries()){
  const account=repo.findOrCreateAccount({account:'report-chat-'+i,zoneId:zone}),p=new Player(repo,repo.createRole({accountId:account.id,zoneId:zone,name:'举报测试'+i,lev:40,career:1,sex:1,realm:i===2?2:1,gold:0}));p.updateRole({guild_id:i<2?8201:8202,guild_name:i<2?'同一军团':'另一军团'});assert.ok(p.flush(true));sessions.push({player:p,send(cmd:number,value:any){packets.push({rid:p.rid,cmd,data:structuredClone(value)});}});
 }
 new ChatModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(i:number,cmd:number,args:any={})=>{packets.length=0;const session=sessions[i];handlers.get(cmd)?.({world,session,cmd,data:args,reply:session.send.bind(session)});return packets.findLast(p=>p.rid===session.player.rid&&p.cmd===cmd)?.data;};
 const post=(i:number,channel:number,msg:string)=>call(i,10400,{channel,msg});
 return{db,repo,world,packets,sessions,handlers,call,post,now};
}
test('original report history request is registered and cold initial state returns a truthful empty list',t=>{
 const f=fixture(t);assert.ok(f.handlers.has(10418),'default10418 handler');const r=f.call(0,10418,{id:BigInt(f.sessions[1].player.rid)});assert.equal(r.id,BigInt(f.sessions[1].player.rid));assert.deepEqual(r.chat_log_list,[]);
});
test('actual public text is reported once with original channel/content; private text never enters the evidence log',t=>{
 const f=fixture(t),rid=f.sessions[1].player.rid;assert.ok(f.handlers.has(10402));
 f.post(1,1,' target public ');assert.ok(f.packets.filter(p=>p.cmd===10400).length>=2);assert.ok(f.packets.filter(p=>p.cmd===10400).every(p=>p.data.msg==='target public'));
 f.call(1,10402,{id:BigInt(f.sessions[0].player.rid),platform:'release',zone_id:1,msg:'private secret'});
 const result=f.call(0,10418,{id:BigInt(rid)});assert.equal(result.id,BigInt(rid));assert.deepEqual(result.chat_log_list.map((r:any)=>({channel:r.channel,content:r.content})),[{channel:1,content:'target public'}]);
 assert.equal(f.db.get('SELECT COUNT(*) count FROM chat_report_history WHERE content=?','private secret')?.count,0);
});
test('malformed, self and cross-zone ids return no evidence',t=>{
 const f=fixture(t);f.post(1,1,'public evidence');f.now.value++;f.post(2,1,'other role evidence');for(const id of [0,-1,1.5,'2',null,undefined,{},BigInt(f.sessions[0].player.rid),BigInt(f.sessions[3].player.rid)]){
  const result=f.call(0,10418,{id});assert.deepEqual(result?.chat_log_list,[]);
 }
});
test('guild and realm channel evidence is visible only to current matching members',t=>{
 const f=fixture(t),target=f.sessions[1].player.rid;
 f.post(1,4,'guild evidence');f.now.value++;f.post(1,16,'realm evidence');
 assert.deepEqual(f.call(0,10418,{id:BigInt(target)}).chat_log_list.map((r:any)=>r.content),['guild evidence','realm evidence']);
 assert.deepEqual(f.call(2,10418,{id:BigInt(target)}).chat_log_list,[]);
 f.sessions[0].player.updateRole({guild_id:0,realm:2});
 assert.deepEqual(f.call(0,10418,{id:BigInt(target)}).chat_log_list,[]);
});
test('records preserve only the latest100 actual messages and expire after30 days',t=>{
 const f=fixture(t),rid=f.sessions[1].player.rid;for(let i=0;i<105;i++){f.post(1,1,'m'+i);f.now.value++;}
 assert.equal(f.db.all('SELECT id FROM chat_report_history WHERE zone_id=1 AND rid=?',rid).length,100);
 const current=f.call(0,10418,{id:BigInt(rid)}).chat_log_list;assert.equal(current.length,100);assert.equal(current[0].content,'m5');assert.equal(current.at(-1).content,'m104');
 assert.deepEqual(f.repo.chatReportHistory({zoneId:1,rid,guildId:0,realm:1,now:f.now.value+31*86400}),[]);
});
test('actual SQLite close and restart retain recent public evidence with no stale Player cache',t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'bwxx-chat-report-')),file=path.join(dir,'game.sqlite');t.after(()=>rmSync(dir,{recursive:true,force:true}));const now=1800000000;
 let db=new Db(file),repo=new Repo(db),account=repo.findOrCreateAccount({account:'chat-report-cold',zoneId:1}),target=repo.createRole({accountId:account.id,zoneId:1,name:'cold-target',lev:1,career:1,sex:1,realm:1,gold:0});
 repo.appendChatReportHistory({zoneId:1,rid:target.rid,channel:1,guildId:0,realm:0,content:'persisted report evidence',now});db.close();
 db=new Db(file);try{repo=new Repo(db);assert.deepEqual(repo.chatReportHistory({zoneId:1,rid:target.rid,guildId:0,realm:1,now}).map(r=>({...r})),[{channel:1,content:'persisted report evidence'}]);}finally{db.close();}
});
test('chat history query is read-only and invalid target requests cannot enumerate roles',t=>{
 const f=fixture(t);f.post(1,1,'kept');const before=f.db.all('SELECT * FROM chat_report_history ORDER BY id');
 for(let i=0;i<4;i++)f.call(0,10418,{id:BigInt(f.sessions[1].player.rid)});
 assert.deepEqual(f.db.all('SELECT * FROM chat_report_history ORDER BY id'),before);
 assert.deepEqual(f.call(0,10418,{id:BigInt(f.sessions[3].player.rid)}).chat_log_list,[]);
});
test('failed evidence persistence never broadcasts an unrecorded public message',t=>{
 const f=fixture(t),insert=f.repo.appendChatReportHistory.bind(f.repo);f.repo.appendChatReportHistory=()=>{throw Error('history SQL fault');};
 f.post(1,1,'unrecorded');assert.deepEqual(f.packets.filter(p=>p.cmd===10400),[]);assert.deepEqual(f.packets.filter(p=>p.cmd===12199).map(p=>p.data.code),[228]);
 f.repo.appendChatReportHistory=insert;f.now.value++;f.post(1,1,'retry');assert.ok(f.packets.some(p=>p.cmd===10400&&p.data.msg==='retry'));
});
test('private text and system announcements never appear in reportable public history',t=>{
 const f=fixture(t);f.call(1,10402,{id:BigInt(f.sessions[0].player.rid),platform:'release',zone_id:1,msg:'private'});
 broadcastSystem({world:f.world,session:f.sessions[1]} as any,'real system announcement');
 assert.ok(f.packets.some(p=>p.cmd===10400&&p.data.channel===101));
 assert.equal(f.db.all('SELECT * FROM chat_report_history').length,0);
 const before=f.db.all('SELECT * FROM chat_report_history ORDER BY id');f.call(1,10418,{id:BigInt(f.sessions[0].player.rid)});assert.deepEqual(f.db.all('SELECT * FROM chat_report_history ORDER BY id'),before);
});

test('durable viewer membership, identity and zone take precedence over a stale logged-in row',t=>{
 const f=fixture(t),viewer=f.sessions[0].player,target=f.sessions[1].player;
 f.post(1,4,'guild');f.now.value++;f.post(1,16,'realm');f.now.value++;f.post(1,1,'world');
 f.db.run('UPDATE role SET guild_id=0,realm=2 WHERE rid=?',viewer.rid);
 assert.equal(viewer.row.guild_id,8201);assert.equal(viewer.row.realm,1);
 assert.deepEqual(f.call(0,10418,{id:BigInt(target.rid)}).chat_log_list.map((r:any)=>r.content),['world']);
 f.db.run('UPDATE role SET zone_id=2 WHERE rid=?',viewer.rid);assert.deepEqual(f.call(0,10418,{id:BigInt(target.rid)}).chat_log_list,[]);
 f.db.run('DELETE FROM role WHERE rid=?',viewer.rid);assert.deepEqual(f.call(0,10418,{id:BigInt(target.rid)}).chat_log_list,[]);
});

test('stale publisher guild or realm cannot persist or broadcast messages under revoked membership',t=>{
 const f=fixture(t),p=f.sessions[1].player;f.db.run('UPDATE role SET guild_id=0,realm=2 WHERE rid=?',p.rid);
 for(const channel of [4,16]){f.post(1,channel,'stale membership');assert.ok(f.packets.some(p=>p.cmd===12199));assert.ok(!f.packets.some(p=>p.cmd===10400));}
 assert.equal(f.db.all('SELECT * FROM chat_report_history').length,0);
});

test('repository rejects unsupported channels, invalid scopes, invalid time, missing owners and wrong zones',t=>{
 const f=fixture(t),base={zoneId:1,rid:f.sessions[1].player.rid,channel:1,guildId:0,realm:0,content:'valid',now:f.now.value};
 for(const changed of [{channel:101},{channel:2},{channel:4},{channel:4,guildId:8202},{channel:16,realm:2},{guildId:-1},{realm:-1},{realm:1},{now:-1},{now:0x80000000},{now:NaN},{content:''},{content:'x'.repeat(121)},{content:undefined},{rid:999999},{zoneId:2}]){
  assert.throws(()=>f.repo.appendChatReportHistory({...base,...changed} as any));
 }
 assert.equal(f.db.all('SELECT * FROM chat_report_history').length,0);
});

for(const stage of ['INSERT INTO chat_report_history','DELETE FROM chat_report_history WHERE zone_id=? AND rid=? AND created_at<','DELETE FROM chat_report_history WHERE zone_id=? AND rid=? AND id NOT IN'])test('evidence rollback restores inserts and both pruning stages after SQL executed: '+stage,t=>{
 const f=fixture(t),rid=f.sessions[1].player.rid,base={zoneId:1,rid,channel:1,guildId:0,realm:0,now:f.now.value,content:'existing'};
 for(let i=0;i<100;i++)f.repo.appendChatReportHistory({...base,now:base.now+i,content:'old'+i});
 f.now.value+=31*86400;const before=f.db.all('SELECT * FROM chat_report_history ORDER BY id'),run=f.db.run.bind(f.db);
 f.db.run=((sql:string,...args:any[])=>{const out=run(sql,...args);if(sql.startsWith(stage))throw Error('after actual evidence SQL');return out;})as any;
 f.post(1,1,'rollback');assert.ok(!f.packets.some(p=>p.cmd===10400));assert.deepEqual(f.db.all('SELECT * FROM chat_report_history ORDER BY id'),before);
 f.db.run=run;f.post(1,1,'retry exact timestamp');assert.ok(f.packets.some(p=>p.cmd===10400));assert.equal(f.db.all('SELECT * FROM chat_report_history').length,1);
});

test('age boundary and future data are filtered on read without cleanup, even with an unsupported injected channel',t=>{
 const f=fixture(t),rid=f.sessions[1].player.rid;
 for(const [channel,at,content]of [[1,f.now.value-30*86400-1,'old'],[1,f.now.value-30*86400,'boundary'],[1,f.now.value+1,'future'],[2,f.now.value,'private injection'],[101,f.now.value,'system injection']] as const)
  f.db.run('INSERT INTO chat_report_history(zone_id,rid,channel,guild_id,realm,content,created_at) VALUES (1,?,?,0,0,?,?)',rid,channel,content,at);
 const before=f.db.all('SELECT * FROM chat_report_history');assert.deepEqual(f.call(0,10418,{id:BigInt(rid)}).chat_log_list.map((r:any)=>r.content),['boundary']);assert.deepEqual(f.db.all('SELECT * FROM chat_report_history'),before);
});

test('a new world with a rolled-back clock cannot broadcast evidence that the latest100 pruning would discard',t=>{
 const f=fixture(t),rid=f.sessions[1].player.rid;for(let i=0;i<100;i++){f.post(1,1,'saved'+i);f.now.value++;}
 const before=f.db.all('SELECT * FROM chat_report_history ORDER BY id');f.now.value-=100;f.packets.length=0;
 f.handlers.get(10400)!({world:{...f.world},session:f.sessions[1],cmd:10400,data:{channel:1,msg:'rolled back'}});
 assert.ok(f.packets.some(p=>p.cmd===12199));assert.ok(!f.packets.some(p=>p.cmd===10400));assert.deepEqual(f.db.all('SELECT * FROM chat_report_history ORDER BY id'),before);
 assert.equal(f.repo.getRole(rid)?.zone_id,1);
});
