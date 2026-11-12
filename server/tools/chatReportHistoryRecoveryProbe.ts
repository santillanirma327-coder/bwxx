/** Independent-process report-evidence lifecycle. Isolated SQLite only; no production config. */
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {ChatModule,broadcastSystem} from '../src/game/modules/chat.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from './testEnv.ts';
const self=fileURLToPath(import.meta.url),root=path.resolve('data/runtime-verification/chat-report-recovery');
const phases=['prepare','cold','revoked-membership','fault-after-prune','cold-after-fault','expired','deleted-viewer'];
if(process.argv[2]!=='--phase'){
 fs.mkdirSync(root,{recursive:true});const directory=fs.mkdtempSync(path.join(root,'run-')),report:{passed:boolean;processes:any[]}={passed:false,processes:[]};
 for(const phase of phases){const result=spawnSync(process.execPath,[self,'--phase',phase,directory],{cwd:process.cwd(),encoding:'utf8',timeout:60000});
  fs.writeFileSync(path.join(directory,phase+'.stdout.log'),result.stdout??'');fs.writeFileSync(path.join(directory,phase+'.stderr.log'),result.stderr??'');
  report.processes.push({phase,pid:result.pid,status:result.status,error:result.error?.message});fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2));
  assert.equal(result.status,0,phase+': '+result.stderr);}
 report.passed=true;fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({directory,...report}));
}else{
 const phase=process.argv[3],directory=path.resolve(process.argv[4]);assert.ok(directory.startsWith(root+path.sep));assert.ok(phases.includes(phase));
 const db=new Db(path.join(directory,'game.sqlite')),repo=new Repo(db),checkpoint=path.join(directory,'checkpoint.json');let now=1800000000;
 const create=(name:string)=>{const a=repo.findOrCreateAccount({account:name,zoneId:1}),r=repo.createRole({accountId:a.id,zoneId:1,name,lev:40,career:1,sex:1,realm:1,gold:0});repo.updateRoleFields(r.rid,{guild_id:8201});return r.rid;};
 const ids=phase==='prepare'?[create('publisher'),create('viewer')]:JSON.parse(fs.readFileSync(checkpoint,'utf8')).ids;
 const packets:any[]=[],handlers=new Map<number,any>(),sessions=ids.map((rid:number)=>({player:new Player(repo,repo.getRole(rid)!),send(cmd:number,data:any){packets.push({rid,cmd,data});}}));
 const world:any={deps:{...WORLD_DEPS(new GameData('data/config')),repo,config:{platform:'release',zoneId:1}},now:()=>now,log:{debug(){},info(){},error(){}},broadcast(cmd:number,data:any,predicate?:Function){for(const s of sessions)if(!predicate||predicate(s))s.send(cmd,data);}};
 new ChatModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(i:number,cmd:number,data:any)=>{packets.length=0;const session=sessions[i];handlers.get(cmd)({session,world,cmd,data,reply:session.send.bind(session)});return packets.findLast(p=>p.rid===ids[i]&&p.cmd===cmd)?.data;};
 const rows=()=>db.all('SELECT * FROM chat_report_history ORDER BY id').map(r=>({...r}));
 try{
  if(phase==='prepare'){
   // The only pre-existing facts are two isolated role identities, not seeded history.
   for(const [channel,msg]of [[1,'public'],[4,'guild'],[16,'realm']] as const){call(0,10400,{channel,msg});assert.ok(packets.some(p=>p.cmd===10400));now++;}
   broadcastSystem({session:sessions[0],world}as any,'system excluded');assert.equal(rows().length,3);
   fs.writeFileSync(checkpoint,JSON.stringify({ids,rows:rows()}));
  }else if(phase==='cold'){
   const saved=JSON.parse(fs.readFileSync(checkpoint,'utf8'));assert.deepEqual(rows(),saved.rows);now+=10;
   assert.deepEqual(call(1,10418,{id:BigInt(ids[0])}).chat_log_list.map((r:any)=>r.content),['public','guild','realm']);assert.deepEqual(rows(),saved.rows);
  }else if(phase==='revoked-membership'){
   repo.updateRoleFields(ids[1],{guild_id:0,realm:2});now+=10;
   assert.equal(sessions[1].player.row.guild_id,8201);assert.deepEqual(call(1,10418,{id:BigInt(ids[0])}).chat_log_list.map((r:any)=>r.content),['public']);
  }else if(phase==='fault-after-prune'){
   const before=rows(),run=db.run.bind(db);now+=31*86400;
   db.run=((sql:string,...args:any[])=>{const result=run(sql,...args);if(sql.startsWith('DELETE FROM chat_report_history WHERE zone_id=? AND rid=? AND created_at<'))throw Error('after actual expired-row deletion');return result;})as any;
   call(0,10400,{channel:1,msg:'never committed'});assert.ok(!packets.some(p=>p.cmd===10400));assert.deepEqual(rows(),before);
  }else if(phase==='cold-after-fault'){
   now+=10;assert.deepEqual(rows(),JSON.parse(fs.readFileSync(checkpoint,'utf8')).rows);assert.deepEqual(call(1,10418,{id:BigInt(ids[0])}).chat_log_list.map((r:any)=>r.content),['public']);
  }else if(phase==='expired'){
   now+=31*86400;const before=rows();assert.deepEqual(call(1,10418,{id:BigInt(ids[0])}).chat_log_list,[]);assert.deepEqual(rows(),before);
  }else if(phase==='deleted-viewer'){
   db.run('DELETE FROM role WHERE rid=?',ids[1]);assert.deepEqual(call(1,10418,{id:BigInt(ids[0])}).chat_log_list,[]);
  }
  assert.equal(db.get<any>('PRAGMA integrity_check').integrity_check,'ok');console.log(JSON.stringify({phase,pid:process.pid,passed:true,rows:rows().length}));
 }finally{db.close();}
}
