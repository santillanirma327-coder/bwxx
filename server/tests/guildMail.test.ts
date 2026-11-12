import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {GameData} from '../src/data/configLoader.ts';
import {createModules} from '../src/game/modules/index.ts';import {guilds} from '../src/game/services/guildState.ts';import {WORLD_DEPS} from '../tools/testEnv.ts';
const data=new GameData('data/config'),NOW=Date.parse('2026-11-13T12:00:00+08:00')/1000;
function fixture(t:TestContext){
 guilds.clear();const db=new Db(':memory:'),repo=new Repo(db);t.after(()=>{db.close();guilds.clear();});let now=NOW;
 const world=new World({...WORLD_DEPS(data),repo} as any);world.now=()=>now;world.log.error=()=>{};
 const players=[0,1,2,3,4].map(i=>{const zone=i===4?2:1,a=repo.findOrCreateAccount({account:'guild-mail-'+i,zoneId:zone}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name:'邮件角色'+i,lev:160,career:1,sex:1,realm:1,gold:0}),()=>now);if(i<3)p.updateRole({guild_id:8001,guild_name:'邮件军团',guild_job:2-i});p.set('wallet',{res:{'-3':1000}});assert.ok(p.flush(true));return p;});
 const g:any={id:8001,name:'邮件军团',lev:1,exp:0,board:'',banner:'',flagId:1,joinType:1,joinLev:18,leaderId:players[0].rid,createTime:1,members:Object.fromEntries(players.slice(0,3).map((p,i)=>[p.rid,{rid:p.rid,post:2-i,value:0,dailyValue:0,enterTime:1,lastLogin:1}])),applies:[],skills:{},logs:[]};repo.saveGuild(g);guilds.set(g.id,g);
 const packets:any[]=[],sessions=players.map(player=>({world,player,isClosed:false,send(cmd:number,value:any){packets.push({owner:player.rid,cmd,data:structuredClone(value)});}}));sessions.slice(0,2).forEach(s=>world.onlineByRid.set(s.player.rid,s as any));
 const handlers=new Map<number,any>();for(const m of createModules())m.register({on:(cmd,h)=>{assert.equal(handlers.has(cmd),false);handlers.set(cmd,h);}});
 const call=(cmd=18048,args:any={title:'军团通知',content:'集合，准备挑战。'},who=0)=>{packets.length=0;assert.ok(handlers.has(cmd),'default request handler '+cmd);const session=sessions[who];handlers.get(cmd)({cmd,data:args,world,session,reply:session.send.bind(session)});return packets.findLast(p=>p.owner===session.player.rid&&p.cmd===cmd)?.data;};
 const sql=()=>({roles:db.all('SELECT * FROM role ORDER BY rid'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),guild:db.all('SELECT * FROM guild'),global:db.all('SELECT * FROM global_kv ORDER BY k'),mails:db.all('SELECT * FROM mail ORDER BY id')});
 return{db,repo,world,players,sessions,g,packets,handlers,call,sql,time:(at:number)=>{now=at;},gold:(who=0)=>repo.loadModule<any>(players[who].rid,'wallet',null)?.res['-3']};
}
test('default guild mail request has one real owner and the original empty shared count is read-only',t=>{const f=fixture(t);assert.ok(f.handlers.has(18048));const before=f.sql();assert.equal(f.call(18000,{}).mail_count,0);assert.deepEqual(f.sql(),before);});
test('first native guild message reaches actual online and offline peers before success without charging or flushing unrelated pending',t=>{
 const f=fixture(t);for(const p of f.players)p.set('unrelated',{pending:p.rid});const send=f.sessions[0].send;f.sessions[0].send=(cmd,value)=>{if(cmd===18048&&value.res===1){assert.equal(f.repo.listMails(f.players[1].rid).length,1);assert.equal(f.repo.listMails(f.players[2].rid).length,1);}send(cmd,value);};
 assert.equal(f.call().res,1);assert.ok(f.packets.some(p=>p.owner===f.players[1].rid&&p.cmd===16000));assert.ok(!f.packets.some(p=>p.owner===f.players[0].rid&&p.cmd===16005));assert.equal(f.gold(),1000);assert.equal(f.call(18000,{}).mail_count,1);
 for(const who of [1,2]){const mails=f.repo.listMails(f.players[who].rid);assert.equal(mails.length,1);assert.equal(mails[0].title,'军团通知');assert.equal(mails[0].content,'集合，准备挑战。');assert.equal(mails[0].sender,'邮件角色0');assert.deepEqual(JSON.parse(mails[0].items),{assets:[],items:[]});}
 for(const who of [0,3,4])assert.equal(f.repo.listMails(f.players[who].rid).length,0);for(const p of f.players){assert.equal(f.repo.loadModule(p.rid,'unrelated',undefined),undefined);assert.ok(p.dirtyCount>0);}
});

test('two officers share one free mail, four exact50 fees and the original five-per-day limit',t=>{
 const f=fixture(t);assert.equal(f.call().res,1);for(let i=1;i<5;i++)assert.equal(f.call(18048,{title:'通知'+i,content:'实际同团邮件'},1).res,1);
 assert.equal(f.gold(),1000);assert.equal(f.gold(1),800);assert.equal(f.call(18000,{},1).mail_count,5);const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);assert.equal(f.sql().mails.length,10);
});
for(const who of [2,3,4])test('member, nonmember and foreign-zone sender cannot send: '+who,t=>{const f=fixture(t),before=f.sql();assert.equal(f.call(18048,{title:'越权',content:'不应发送'},who).res,0);assert.deepEqual(f.sql(),before);assert.ok(!f.packets.some(p=>p.cmd===16000));});
for(const field of ['title','content'])for(const value of [null,7,'   ','<b>注入</b>','a'.repeat(201),'\u0000'])test('invalid mail text is rejected without changing count or money: '+field+'/'+String(value).slice(0,15),t=>{
 const f=fixture(t),before=f.sql();assert.equal(f.call(18048,{title:'通知',content:'有效正文',[field]:value}).res,0);assert.deepEqual(f.sql(),before);
});
test('original length boundaries accept Unicode code points without truncation',t=>{const f=fixture(t),title='🐎'.repeat(30),content='将'.repeat(200);assert.equal(f.call(18048,{title,content}).res,1);const row=f.repo.listMails(f.players[2].rid)[0];assert.equal(row.title,title);assert.equal(row.content,content);});
for(const source of ['role','member','foreign-member','leader','missing-guild','broken-members'])test('warm guild authority cannot override current SQL: '+source,t=>{
 const f=fixture(t);if(source==='role')f.repo.updateRoleFields(f.players[0].rid,{guild_id:999});if(source==='member'){const members=structuredClone(f.g.members);members[f.players[0].rid].post=0;f.db.run('UPDATE guild SET members=? WHERE guild_id=?',JSON.stringify(members),f.g.id);}
 if(source==='foreign-member')f.repo.updateRoleFields(f.players[2].rid,{zone_id:2} as any);if(source==='leader')f.db.run('UPDATE guild SET leader_id=? WHERE guild_id=?',f.players[1].rid,f.g.id);if(source==='missing-guild')f.repo.deleteGuild(f.g.id);if(source==='broken-members')f.db.run("UPDATE guild SET members='{broken' WHERE guild_id=?",f.g.id);
 const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);
});
for(const fault of ['first-mail','last-mail','receipt','counter','wallet'])test('actual SQL write-after fault rolls back all recipients, fee and quota: '+fault,t=>{
 const f=fixture(t);assert.equal(f.call().res,1);const before=f.sql(),cache=structuredClone(f.players[0].read('wallet')),add=f.repo.addMail.bind(f.repo),set=f.repo.setGlobal.bind(f.repo),save=f.repo.saveModule.bind(f.repo);let mails=0,hit=false;
 if(fault.endsWith('mail'))f.repo.addMail=(m)=>{const id=add(m);mails++;if(mails===(fault==='first-mail'?1:2)){hit=true;throw Error('actual mail INSERT fault');}return id;};
 else if(fault==='wallet')f.repo.saveModule=(rid,key,value)=>{save(rid,key,value);if(key==='wallet'){hit=true;throw Error('actual wallet write fault');}};
 else f.repo.setGlobal=(key,value)=>{set(key,value);if(fault==='receipt'?key.includes(':receipt:'):!key.includes(':receipt:')){hit=true;throw Error('actual quota write fault');}};
 assert.equal(f.call().res,0);assert.ok(hit);assert.deepEqual(f.sql(),before);assert.deepEqual(f.players[0].read('wallet'),cache);assert.ok(!f.packets.some(p=>[16000,18023].includes(p.cmd)));
 f.repo.addMail=add;f.repo.setGlobal=set;f.repo.saveModule=save;assert.equal(f.call().res,1);assert.equal(f.gold(),950);assert.equal(f.call(18000,{}).mail_count,2);assert.equal(f.sql().mails.length,4);
});
for(const bad of ['broken','spent','negative'])test('paid mail preserves real SQL wallet source instead of using warm old gold: '+bad,t=>{
 const f=fixture(t);assert.equal(f.call().res,1);const raw=bad==='broken'?'{broken':JSON.stringify({res:{'-3':bad==='spent'?0:-1}});f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,f.players[0].rid,'wallet');const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);
});
test('paid mail keeps legitimate pending gold gains and unrelated dirty modules isolated',t=>{
 const f=fixture(t);assert.equal(f.call().res,1);f.players[0].get<any>('wallet',()=>({res:{}})).res['-3']+=70;f.players[0].markDirty('wallet');f.players[0].set('unrelated',{pending:1});assert.equal(f.call().res,1);assert.equal(f.gold(),1020);assert.equal(f.repo.loadModule(f.players[0].rid,'unrelated',undefined),undefined);assert.deepEqual(f.players[0].read('unrelated'),{pending:1});assert.ok(f.players[0].dirtyCount>0);
});
test('Shanghai midnight resets only on a successful action and a cold-time rollback cannot grant another free mail',t=>{
 const f=fixture(t),end=Date.parse('2026-11-13T23:59:59+08:00')/1000;f.time(end);assert.equal(f.call().res,1);const before=f.sql();f.time(end+1);assert.equal(f.call(18000,{}).mail_count,0);assert.deepEqual(f.sql(),before);assert.equal(f.call(18048,{title:'次日',content:'独立日界'},1).res,1);assert.equal(f.gold(1),1000);const after=f.sql();f.time(end);assert.equal(f.call(18000,{}).mail_count,5);assert.equal(f.call().res,0);assert.deepEqual(f.sql(),after);
});
for(const bad of ['json','missing-counter','receipt','negative','future'])test('bad or rolled-back daily evidence stays intact and never advertises another free mail: '+bad,t=>{
 const f=fixture(t);assert.equal(f.call().res,1);const row=f.db.get<{k:string;v:string}>("SELECT k,v FROM global_kv WHERE k LIKE 'guild:mail:%' AND k NOT LIKE '%:receipt:%'")!;
 if(bad==='missing-counter')f.db.run('DELETE FROM global_kv WHERE k=?',row.k);else if(bad==='receipt')f.db.run("UPDATE global_kv SET v='{}' WHERE k LIKE '%:receipt:%'");else if(bad==='json')f.repo.setGlobal(row.k,'{broken');else{const q=JSON.parse(row.v);if(bad==='negative')q.count=-1;else q.observed=NOW+1;f.repo.setGlobal(row.k,JSON.stringify(q));}
 const before=f.sql();assert.equal(f.call(18000,{}).mail_count,5);assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);
});
test('failed recipient notification cannot undo committed messages or make success report failure',t=>{
 const f=fixture(t);f.sessions[1].send=()=>{throw Error('offline observer');};assert.equal(f.call().res,1);assert.equal(f.repo.listMails(f.players[1].rid).length,1);assert.equal(f.repo.listMails(f.players[2].rid).length,1);assert.equal(f.sql().mails.length,2);
});
test('free publication has no wallet or bag dependency and paid missing funds never consume shared quota',t=>{
 const f=fixture(t);f.db.run("UPDATE role_module SET data='{broken' WHERE rid=? AND module='wallet'",f.players[0].rid);assert.equal(f.call().res,1);assert.equal(f.call().res,0);assert.equal(f.call(18000,{}).mail_count,1);
 f.players[1].set('wallet',{res:{'-3':49}});assert.ok(f.players[1].flush(true));const before=f.sql();assert.equal(f.call(18048,{title:'不足费用',content:'不发送'},1).res,0);assert.deepEqual(f.sql(),before);
});
for(const configured of [undefined,-50,0,'50',1.5,51])test('configured price cannot silently diverge from the original50 label: '+configured,t=>{
 const f=fixture(t),original=data.records.bind(data),adapter:any=Object.create(data);adapter.records=(name:string,sheet:string)=>name==='guild_data'&&sheet==='cfg'?[{remark:'军团邮件消耗元宝',val:configured}]:original(name,sheet);f.world.deps.data=adapter;const before=f.sql();assert.equal(f.call().res,0);assert.deepEqual(f.sql(),before);
});
test('deleted read messages do not delete quota evidence or restore the shared free slot',t=>{
 const f=fixture(t);assert.equal(f.call().res,1);for(const m of f.sql().mails as any[])f.repo.deleteMail(m.id,m.rid);assert.equal(f.call(18000,{}).mail_count,1);assert.equal(f.call().res,1);assert.equal(f.gold(),950);assert.equal(f.call(18000,{}).mail_count,2);
});
