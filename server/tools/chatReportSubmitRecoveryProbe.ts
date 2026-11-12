/** Independent Node-process moderation receipts and quotas. Isolated SQLite and virtual World time only. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {ChatModule} from '../src/game/modules/chat.ts';import {WORLD_DEPS} from './testEnv.ts';import {encodeFrame} from '../src/net/codec.ts';
const root=path.resolve('data/runtime-verification/chat-report-submit-recovery'),self=fileURLToPath(import.meta.url),phases=['prepare','cold','fill-day','cold-full','fault-next-day','cold-retry','rollback','next-day-cap','revoke-scope'];
if(process.argv[2]!=='--phase'){
 fs.mkdirSync(root,{recursive:true});const directory=fs.mkdtempSync(path.join(root,'run-')),report:{passed:boolean;processes:any[]}={passed:false,processes:[]};
 for(const phase of phases){const r=spawnSync(process.execPath,[self,'--phase',phase,directory],{cwd:process.cwd(),encoding:'utf8',timeout:60000});fs.writeFileSync(path.join(directory,phase+'.stdout.log'),r.stdout??'');fs.writeFileSync(path.join(directory,phase+'.stderr.log'),r.stderr??'');report.processes.push({phase,pid:r.pid,status:r.status,error:r.error?.message});fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2));assert.equal(r.status,0,phase+': '+r.stderr);}
 report.passed=true;fs.writeFileSync(path.join(directory,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({directory,...report}));
}else{
 const phase=process.argv[3],directory=path.resolve(process.argv[4]);assert.ok(directory.startsWith(root+path.sep));assert.ok(phases.includes(phase));
 const db=new Db(path.join(directory,'game.sqlite')),repo=new Repo(db),data=new GameData('data/config'),schemas=JSON.parse(fs.readFileSync('data/protocol/recv.json','utf8')),file=path.join(directory,'checkpoint.json'),base=1800000000,next=Math.floor((base+28800)/86400)*86400-28800+86400;let now=base;
 const create=(name:string)=>{const a=repo.findOrCreateAccount({account:name,zoneId:1}),r=repo.createRole({accountId:a.id,zoneId:1,name,lev:40,career:1,sex:1,realm:1,gold:0});repo.updateRoleFields(r.rid,{guild_id:8201});return r.rid;};
 const state=phase==='prepare'?{ids:[create('reporter'),create('target')],evidence:'',first:[]as any[]}:JSON.parse(fs.readFileSync(file,'utf8')),packets:any[]=[],handlers=new Map<number,any>();
 const sessions=state.ids.map((rid:number)=>({player:new Player(repo,repo.getRole(rid)!),send(cmd:number,value:any){if([10418,12095].includes(cmd))encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({rid,cmd,data:structuredClone(value)});}}));
 const world:any={deps:{...WORLD_DEPS(data),repo,config:{platform:'release',zoneId:1}},now:()=>now,log:{debug(){},info(){},error(){}},broadcast(cmd:number,value:any,predicate?:Function){for(const s of sessions)if(!predicate||predicate(s))s.send(cmd,value);}};new ChatModule().register({on:(cmd,h)=>handlers.set(cmd,h)});
 const call=(i:number,cmd:number,args:any)=>{packets.length=0;const session=sessions[i];handlers.get(cmd)({world,session,cmd,data:args});return packets.findLast(p=>p.rid===state.ids[i]&&p.cmd===cmd)?.data;};
 const submit=(content='首条',evidence=state.evidence)=>call(0,12095,{id:BigInt(state.ids[1]),type:2,content,evidence}),rows=()=>db.all('SELECT * FROM chat_report ORDER BY id').map(r=>({...r}));
 try{
  if(phase==='prepare'){
   for(const[channel,msg]of [[1,'世界证据'],[4,'军团证据'],[16,'阵营证据']]as const){call(1,10400,{channel,msg});assert.ok(packets.some(p=>p.cmd===10400));now++;}
   state.evidence='[世界]target：世界证据\n[军团]target：军团证据\n[阵营]target：阵营证据\n';assert.equal(submit().res,1);assert.equal(submit().res,1);assert.equal(rows().length,1);state.first=rows();fs.writeFileSync(file,JSON.stringify(state));
  }else if(phase==='cold'){
   now+=100;assert.deepEqual(rows(),state.first);assert.equal(submit().res,1);assert.deepEqual(rows(),state.first);
  }else if(phase==='fill-day'){
   now+=100;for(let i=1;i<10;i++)assert.equal(submit('独立'+i).res,1);assert.equal(rows().length,10);assert.equal(submit('第十一条').res,0);
  }else if(phase==='cold-full'){
   now+=200;const before=rows();assert.equal(before.length,10);assert.equal(submit('第十一条').res,0);assert.equal(submit().res,1);assert.deepEqual(rows(),before);
  }else if(phase==='fault-next-day'){
   now=next;const before=rows(),run=db.run.bind(db);db.run=((sql:string,...args:any[])=>{const out=run(sql,...args);if(sql.startsWith('INSERT INTO chat_report('))throw Error('after report insert');return out;})as any;assert.equal(submit('次日故障').res,0);assert.deepEqual(rows(),before);
  }else if(phase==='cold-retry'){
   now=next;assert.equal(rows().length,10);assert.equal(submit('次日故障').res,1);assert.equal(submit('次日故障').res,1);assert.equal(rows().length,11);
  }else if(phase==='rollback'){
   now=next-1;const before=rows();assert.equal(submit().res,0);assert.match(submit().msg,/时间/);assert.deepEqual(rows(),before);
  }else if(phase==='next-day-cap'){
   now=next;for(let i=1;i<10;i++)assert.equal(submit('次日独立'+i).res,1);assert.equal(rows().length,20);assert.equal(submit('次日第十一条').res,0);
  }else if(phase==='revoke-scope'){
   now=next+86400;repo.updateRoleFields(state.ids[0],{guild_id:0,realm:2});const before=rows();assert.equal(sessions[0].player.row.guild_id,8201);assert.equal(submit('撤权').res,0);assert.deepEqual(rows(),before);assert.equal(submit('公开可见','[世界]target：世界证据\n').res,1);assert.equal(rows().length,21);
  }
  assert.equal(db.get<any>('PRAGMA integrity_check').integrity_check,'ok');console.log(JSON.stringify({phase,pid:process.pid,passed:true,receipts:rows().length}));
 }finally{db.close();}
}
