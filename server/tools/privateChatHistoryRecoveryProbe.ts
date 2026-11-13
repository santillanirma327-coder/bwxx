/** Separate processes, actual accepted traffic, no seeded transcript. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {ChatModule} from '../src/game/modules/chat.ts';
import {WORLD_DEPS} from './testEnv.ts';
import {encodeFrame} from '../src/net/codec.ts';

const root=path.resolve('data/runtime-verification/private-history-recovery');
const phases=['prepare','cold','fault-delete','delete','cold-deleted','new-traffic','rollback','expired'];
if(process.argv[2]!=='--phase'){
 fs.mkdirSync(root,{recursive:true});const directory=fs.mkdtempSync(path.join(root,'run-'));
 const report={passed:false,processes:[]as any[]};
 for(const phase of phases){
  const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--phase',phase,directory],{cwd:process.cwd(),encoding:'utf8',timeout:60000});
  fs.writeFileSync(path.join(directory,phase+'.stdout.log'),result.stdout??'');fs.writeFileSync(path.join(directory,phase+'.stderr.log'),result.stderr??'');
  report.processes.push({phase,pid:result.pid,status:result.status,error:result.error?.message});fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2));
  assert.equal(result.status,0,phase+': '+result.stderr);
 }
 report.passed=true;fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({directory,...report}));
}else{
 const phase=process.argv[3],directory=path.resolve(process.argv[4]);assert.ok(phases.includes(phase));assert.ok(directory.startsWith(root+path.sep));
 const db=new Db(path.join(directory,'game.sqlite')),repo=new Repo(db),file=path.join(directory,'checkpoint.json'),base=1800000000;
 const create=(name:string)=>{const account=repo.findOrCreateAccount({account:name,zoneId:1});return repo.createRole({accountId:account.id,zoneId:1,name,lev:40,career:1,sex:1,realm:1,gold:0}).rid;};
 const checkpoint=phase==='prepare'?{ids:[create('sender'),create('receiver'),create('outsider')]}:JSON.parse(fs.readFileSync(file,'utf8'));
 const schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8')),packets:any[]=[],handlers=new Map<number,any>();
 const sessions=checkpoint.ids.map((rid:number)=>({player:new Player(repo,repo.getRole(rid)!),isClosed:false,send(cmd:number,value:any){if(schemas[cmd])encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({rid,cmd,data:structuredClone(value)});}}));
 let now=base;const world:any={deps:{...WORLD_DEPS(new GameData('data/config')),repo,config:{platform:'release',zoneId:1}},now:()=>now,getOnline:(rid:number)=>sessions.find((s:any)=>s.player.rid===rid),log:{debug(){},info(){},error(){}}};
 new ChatModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(i:number,cmd:number,data:any={})=>{packets.length=0;const session=sessions[i];handlers.get(cmd)({world,session,cmd,data,reply:session.send.bind(session)});return packets.findLast(p=>p.rid===checkpoint.ids[i]&&p.cmd===cmd)?.data;};
 const chat=(i:number,j:number,msg:string)=>call(i,10402,{id:BigInt(checkpoint.ids[j]),platform:'release',zone_id:1,msg});
 const history=(i:number)=>call(i,10413).arr2.map((p:any)=>p.msg);
 try{
  if(phase==='prepare'){
   chat(0,1,'进程一实际私信');chat(1,0,'进程一实际回复');assert.deepEqual(history(0),['进程一实际私信','进程一实际回复']);fs.writeFileSync(file,JSON.stringify(checkpoint));
  }else if(phase==='cold'){
   now+=100;assert.deepEqual(history(0),['进程一实际私信','进程一实际回复']);assert.deepEqual(history(1),history(0));assert.deepEqual(history(2),[]);
  }else if(phase==='fault-delete'){
   const before=db.all('SELECT * FROM private_chat_history ORDER BY id'),run=db.run.bind(db);
   db.run=((sql:string,...args:any[])=>{const out=run(sql,...args);if(sql.startsWith('DELETE FROM private_chat_history'))throw Error('after delete fault');return out;})as any;
   call(0,10414,{rid:BigInt(checkpoint.ids[1]),channel:5});
   assert.ok(packets.some(p=>p.cmd===12199));assert.equal(packets.find(p=>p.cmd===10413)?.data.arr2.length,2);assert.deepEqual(db.all('SELECT * FROM private_chat_history ORDER BY id'),before);
  }else if(phase==='delete'){
   call(0,10414,{rid:BigInt(checkpoint.ids[1]),channel:5});assert.deepEqual(history(0),[]);assert.equal(history(1).length,2);
  }else if(phase==='cold-deleted'){
   now+=200;assert.deepEqual(history(0),[]);assert.equal(history(1).length,2);
  }else if(phase==='new-traffic'){
   now+=300;chat(1,0,'删除后真实新信');assert.deepEqual(history(0),['删除后真实新信']);assert.equal(history(1).length,3);
  }else if(phase==='rollback'){
   const before=db.all('SELECT * FROM private_chat_history ORDER BY id');chat(0,1,'回拨不得新发');assert.ok(packets.some(p=>p.cmd===12199));assert.deepEqual(db.all('SELECT * FROM private_chat_history ORDER BY id'),before);
  }else if(phase==='expired'){
   now+=31*86400;assert.deepEqual(history(0),[]);assert.deepEqual(history(1),[]);chat(0,1,'过期后真实新信');assert.deepEqual(history(0),['过期后真实新信']);assert.deepEqual(history(1),history(0));assert.equal(db.all('SELECT * FROM private_chat_history').length,2);
  }
  assert.equal(db.get<any>('PRAGMA integrity_check').integrity_check,'ok');assert.deepEqual(db.all('SELECT * FROM chat_report_history'),[]);console.log(JSON.stringify({phase,pid:process.pid,passed:true}));
 }finally{db.close();}
}
