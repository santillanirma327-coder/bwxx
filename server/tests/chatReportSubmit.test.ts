import assert from 'node:assert/strict';import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {createModules} from '../src/game/modules/index.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
import {readFileSync} from 'node:fs';import {encodeFrame} from '../src/net/codec.ts';
const data=new GameData('data/config'),schemas=JSON.parse(readFileSync('data/protocol/recv.json','utf8'));
function fixture(t:TestContext){
 const db=new Db(':memory:'),repo=new Repo(db),now={value:1800000000};t.after(()=>db.close());const packets:any[]=[],sessions:any[]=[],handlers=new Map<number,any>();
 for(const [i,zone]of [1,1,1,2].entries()){
  const a=repo.findOrCreateAccount({account:'report-submit-'+i,zoneId:zone}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name:'举报提交'+i,lev:40,career:1,sex:1,realm:i===2?2:1,gold:0}));
  p.updateRole({guild_id:i<2?8201:8202});assert.ok(p.flush(true));sessions.push({player:p,send(cmd:number,data:any){if([10418,12095].includes(cmd))encodeFrame(cmd,schemas[cmd],data,{fillDefaults:false});packets.push({rid:p.rid,cmd,data:structuredClone(data)});}});
 }
 const world:any={deps:{...WORLD_DEPS(data),repo,config:{platform:'release',zoneId:1}},now:()=>now.value,log:{debug(){},info(){},warn(){},error(){}},getOnline:(rid:number)=>sessions.find(s=>s.player.rid===rid),broadcast(cmd:number,data:any,predicate?:Function){for(const s of sessions)if(!predicate||predicate(s))s.send(cmd,data);}};
 for(const module of createModules())module.register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(i:number,cmd:number,args:any={})=>{packets.length=0;const session=sessions[i];handlers.get(cmd)?.({world,session,cmd,data:args,reply:session.send.bind(session)});return packets.findLast(p=>p.rid===session.player.rid&&p.cmd===cmd)?.data;};
 const submit=(args:any={},i=0)=>call(i,12095,{id:BigInt(sessions[1].player.rid),type:6,content:'实际举报说明',evidence:'',...args});
 const labels:Record<number,string>={1:'世界',4:'军团',8:'跨服',13:'招募',14:'同省',15:'攻城战',16:'阵营'};
 const evidence=(indices?:number[],viewer=0,target=1)=>call(viewer,10418,{id:BigInt(sessions[target].player.rid)}).chat_log_list.filter((_:any,i:number)=>!indices||indices.includes(i)).map((r:any)=>`[${labels[r.channel]}]${sessions[target].player.name}：${r.content}\n`).join('');
 const rows=()=>db.all<any>('SELECT * FROM chat_report ORDER BY id').map(r=>({...r}));
 const post=(channel=1,msg='公开证据',i=1)=>{const result=call(i,10400,{channel,msg});now.value++;return result;};
 return{db,repo,world,now,packets,sessions,handlers,call,submit,evidence,rows,post};
}
test('default original12095 commits a real moderation report before returning success',t=>{
 const f=fixture(t);assert.ok(f.handlers.has(12095),'default12095 handler must exist');assert.equal(f.submit().res,1);
 const rows=f.db.all('SELECT * FROM chat_report');assert.equal(rows.length,1);assert.equal(rows[0].reporter_rid,f.sessions[0].player.rid);assert.equal(rows[0].target_rid,f.sessions[1].player.rid);assert.equal(rows[0].content,'实际举报说明');
});

for(const type of [1,2,3,4,5,6])test('all six original report reasons commit a real record: '+type,t=>{
 const f=fixture(t);assert.equal(f.submit({type}).res,1);const row=f.rows()[0];assert.equal(row.report_type,type);assert.deepEqual(JSON.parse(row.evidence),[]);assert.equal(row.reporter_name,f.sessions[0].player.name);assert.equal(row.target_name,f.sessions[1].player.name);
});

test('actual selected public channel rows are saved with real source identities in original chronological order',t=>{
 const f=fixture(t);for(const channel of [1,4,8,13,14,15,16])f.post(channel,'频道证据'+channel);
 const evidence=f.evidence([0,2,4,5,6]);assert.equal(f.submit({content:'',evidence}).res,1);
 const sources=f.db.all<any>('SELECT * FROM chat_report_history ORDER BY id'),saved=JSON.parse(f.rows()[0].evidence);assert.deepEqual(saved.map((r:any)=>r.id),[0,2,4,5,6].map(i=>sources[i].id));assert.deepEqual(saved.map((r:any)=>r.channel),[1,8,14,15,16]);assert.equal(f.rows()[0].content,'');
});

test('reporting does not flush or mutate unrelated pending economic modules, roles or source history',t=>{
 const f=fixture(t),p=f.sessions[0].player;p.set('unrelated',{pending:1});p.set('wallet',{res:{'-3':77}});f.post();const before={roles:f.db.all('SELECT * FROM role'),modules:f.db.all('SELECT * FROM role_module'),history:f.db.all('SELECT * FROM chat_report_history'),dirty:p.dirtyCount};
 assert.equal(f.submit({evidence:f.evidence()}).res,1);assert.deepEqual({roles:f.db.all('SELECT * FROM role'),modules:f.db.all('SELECT * FROM role_module'),history:f.db.all('SELECT * FROM chat_report_history'),dirty:p.dirtyCount},before);assert.deepEqual(p.read('unrelated'),{pending:1});assert.deepEqual(p.read('wallet'),{res:{'-3':77}});
});

for(const id of [0,-1,1.5,'2',null,undefined,9007199254740992n,999999n])test('invalid target cannot create a report: '+String(id),t=>{
 const f=fixture(t);assert.equal(f.submit({id}).res,0);assert.deepEqual(f.rows(),[]);
});
for(const type of [0,-1,7,1.5,'1',null,NaN,Infinity])test('invalid original reason cannot create a report: '+String(type),t=>{
 const f=fixture(t);assert.equal(f.submit({type}).res,0);assert.deepEqual(f.rows(),[]);
});
test('self, nonexistent, deleted and cross-zone targets are rejected',t=>{
 const f=fixture(t);for(const id of [f.sessions[0].player.rid,f.sessions[3].player.rid])assert.equal(f.submit({id:BigInt(id)}).res,0);
 f.db.run('DELETE FROM role WHERE rid=?',f.sessions[1].player.rid);assert.equal(f.submit().res,0);assert.deepEqual(f.rows(),[]);
});

test('actual SQL level20 is accepted and level19 rejects despite a stale level40 session',t=>{
 const f=fixture(t),rid=f.sessions[0].player.rid;f.repo.updateRoleFields(rid,{lev:19});assert.equal(f.sessions[0].player.lev,40);assert.equal(f.submit().res,0);assert.deepEqual(f.rows(),[]);
 f.repo.updateRoleFields(rid,{lev:20});assert.equal(f.submit().res,1);
});
for(const kind of ['deleted','moved-zone','bad-level'])test('actual reporter SQL identity is required: '+kind,t=>{
 const f=fixture(t),rid=f.sessions[0].player.rid;if(kind==='deleted')f.db.run('DELETE FROM role WHERE rid=?',rid);else if(kind==='moved-zone')f.db.run('UPDATE role SET zone_id=2 WHERE rid=?',rid);else f.db.run('UPDATE role SET lev=-1 WHERE rid=?',rid);assert.equal(f.submit().res,0);assert.deepEqual(f.rows(),[]);
});

for(const content of ['', '   ',null,undefined,{},'x'.repeat(101),'😀'.repeat(51)])test('empty or invalid reason without real evidence is rejected: '+String(JSON.stringify(content)).slice(0,40),t=>{
 const f=fixture(t);assert.equal(f.submit({content}).res,0);assert.deepEqual(f.rows(),[]);
});
test('original100 UTF16-character reason limit accepts its exact boundary and preserves substantive newlines',t=>{
 const f=fixture(t);assert.equal(f.submit({content:'😀'.repeat(50)}).res,1);assert.equal(f.submit({content:'  多行理由\n第二行  '}).res,1);assert.deepEqual(f.rows().map(r=>r.content),['😀'.repeat(50),'多行理由\n第二行']);
});
for(const evidence of [null,undefined,{},'x'.repeat(65536),'汉'.repeat(21846)])test('invalid or oversized evidence is rejected before any receipt: '+(typeof evidence==='string'?evidence.length:typeof evidence),t=>{
 const f=fixture(t);assert.equal(f.submit({evidence}).res,0);assert.deepEqual(f.rows(),[]);
});

test('fabricated, modified, private, wrong-target, repeated and reordered evidence cannot be submitted',t=>{
 const f=fixture(t);f.post(1,'第一条');f.post(1,'第二条');f.post(1,'别人的发言',2);f.call(1,10402,{id:BigInt(f.sessions[0].player.rid),platform:'release',zone_id:1,msg:'实际私信'});
 const exact=f.evidence(),lines=exact.trimEnd().split('\n');for(const evidence of [exact.replace('第一条','篡改'),`[私聊]${f.sessions[1].player.name}：实际私信\n`,f.evidence(undefined,0,2),lines[1]+'\n'+lines[0]+'\n',lines[0]+'\n'+lines[0]+'\n',exact+'伪造\n',exact.trimEnd()]){assert.equal(f.submit({evidence}).res,0,evidence);assert.deepEqual(f.rows(),[]);}
});
for(const channel of [4,16])test('revoked SQL membership rejects selected scope even while the session retains old access: '+channel,t=>{
 const f=fixture(t);f.post(channel);const evidence=f.evidence();f.repo.updateRoleFields(f.sessions[0].player.rid,{guild_id:0,realm:2});assert.equal(f.sessions[0].player.row.guild_id,8201);assert.equal(f.submit({evidence}).res,0);assert.deepEqual(f.rows(),[]);
});
test('target rename, expired text and future text require refreshing evidence instead of trusting the submitted string',t=>{
 const f=fixture(t);f.post();const evidence=f.evidence(),name=f.sessions[1].player.name;f.repo.updateRoleFields(f.sessions[1].player.rid,{name:'已改名'});assert.equal(f.submit({evidence}).res,0);f.repo.updateRoleFields(f.sessions[1].player.rid,{name});const original=f.now.value;f.now.value+=31*86400;assert.equal(f.submit({evidence}).res,0);f.now.value=original-10;assert.equal(f.submit({evidence}).res,0);assert.deepEqual(f.rows(),[]);
});

test('all100 actual long public rows fit one original evidence submission without truncation',t=>{
 const f=fixture(t);for(let i=0;i<100;i++)f.post(1,'汉'.repeat(116)+String(i).padStart(4,'0'));const evidence=f.evidence();assert.ok(Buffer.byteLength(evidence)>32000);assert.equal(f.submit({content:'',evidence}).res,1);assert.equal(JSON.parse(f.rows()[0].evidence).length,100);
});
test('saved evidence remains an immutable snapshot after its public source is pruned',t=>{
 const f=fixture(t);f.post();const evidence=f.evidence();assert.equal(f.submit({evidence}).res,1);const receipt=f.rows()[0],id=JSON.parse(receipt.evidence)[0].id;for(let i=0;i<100;i++)f.post(1,'之后'+i);assert.equal(f.db.get('SELECT id FROM chat_report_history WHERE id=?',id),undefined);assert.deepEqual(f.rows(),[receipt]);
});

test('actual daily cap is10; identical valid same-day retries reuse one receipt even when the cap is full',t=>{
 const f=fixture(t);for(let i=0;i<10;i++)assert.equal(f.submit({content:'独立理由'+i}).res,1);const before=f.rows();assert.equal(f.submit({content:'第十一条'}).res,0);assert.match(f.submit({content:'第十一条'}).msg,/10/);assert.deepEqual(f.rows(),before);f.now.value+=20;assert.equal(f.submit({content:'独立理由3'}).res,1);assert.deepEqual(f.rows(),before);
});
test('Shanghai midnight creates a new actual quota and a later saved day blocks clock rollback',t=>{
 const f=fixture(t),next=Math.floor((f.now.value+28800)/86400)*86400-28800+86400;f.now.value=next-1;for(let i=0;i<10;i++)assert.equal(f.submit({content:'昨天'+i}).res,1);assert.equal(f.submit({content:'昨天满额'}).res,0);f.now.value=next;assert.equal(f.submit({content:'今日'}).res,1);assert.equal(f.rows().at(-1)!.day_start,next);f.now.value=next-1;const before=f.rows();assert.equal(f.submit({content:'昨天0'}).res,0);assert.deepEqual(f.rows(),before);f.now.value=next;assert.equal(f.submit({content:'今日第二条'}).res,1);
});
test('a post-INSERT SQLite error rolls back the report and daily usage, then the exact retry commits once',t=>{
 const f=fixture(t),run=f.db.run.bind(f.db);f.db.run=((sql:string,...args:any[])=>{const out=run(sql,...args);if(sql.startsWith('INSERT INTO chat_report('))throw Error('after report insert');return out;})as any;assert.equal(f.submit().res,0);assert.deepEqual(f.rows(),[]);f.db.run=run;assert.equal(f.submit().res,1);assert.equal(f.submit().res,1);assert.equal(f.rows().length,1);
});
test('network failure after commit never emits a false failure and a retry cannot consume another daily slot',t=>{
 const f=fixture(t),session=f.sessions[0],send=session.send;session.send=(cmd:number,data:any)=>{if(cmd===12095){assert.equal(data.res,1);throw Error('network lost after commit');}send(cmd,data);};assert.throws(()=>f.submit(),/network lost/);assert.equal(f.rows().length,1);session.send=send;assert.equal(f.submit().res,1);assert.equal(f.rows().length,1);
});
test('a changed existing receipt cannot authorize a false duplicate success',t=>{
 const f=fixture(t);assert.equal(f.submit().res,1);f.db.run('UPDATE chat_report SET content=?','篡改原收据');const before=f.rows();assert.equal(f.submit().res,0);assert.deepEqual(f.rows(),before);
});

test('an invalid durable receipt id is rejected instead of acknowledging a duplicate',t=>{
 const f=fixture(t);assert.equal(f.submit().res,1);f.db.run('UPDATE chat_report SET id=0');const before=f.rows();assert.equal(f.submit().res,0);assert.deepEqual(f.rows(),before);
});
for(const now of [-1,NaN,Infinity,2147483648])test('invalid or unwireable World time cannot save a receipt: '+now,t=>{
 const f=fixture(t);f.now.value=now;assert.equal(f.submit().res,0);assert.deepEqual(f.rows(),[]);
});
test('more than10 durable rows are an invalid quota source even when the requested fingerprint already exists',t=>{
 const f=fixture(t);for(let i=0;i<10;i++)assert.equal(f.submit({content:'来源'+i}).res,1);
 f.db.run("INSERT INTO chat_report(zone_id,reporter_rid,target_rid,reporter_name,target_name,report_type,content,evidence,fingerprint,created_at,day_start) SELECT zone_id,reporter_rid,target_rid,reporter_name,target_name,report_type,content,evidence,?,created_at,day_start FROM chat_report LIMIT 1",'f'.repeat(64));
 const before=f.rows();assert.equal(before.length,11);assert.equal(f.submit({content:'来源0'}).res,0);assert.deepEqual(f.rows(),before);
});
