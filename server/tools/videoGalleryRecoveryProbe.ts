/** Actual default handlers, twenty-one independent Node processes, isolated SQLite only. */
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from './testEnv.ts';import {createModules} from '../src/game/modules/index.ts';
import {createHero} from '../src/game/services/heroState.ts';import {startDuanMatch,settleDuanMatch} from '../src/game/services/duanMatches.ts';import {duanState} from '../src/game/services/duanState.ts';
import {videoActor,videoStats} from '../src/game/services/videoGalleryState.ts';import {encodeFrame} from '../src/net/codec.ts';
import {duanWindow} from '../src/game/services/duanRules.ts';
const root=fileURLToPath(new URL('../',import.meta.url)),phase=process.argv[2],base=Date.parse('2026-11-12T12:00:00+08:00')/1000;
const phases=['prepare','like-fail','like-one','like-two','like-three','collect-fail','collect','share-fail','share','confirm-fail','confirm','play-fail','play','ranked-play','verify','next-day','rollback','final','closed','remove-closed','verify-closed'];
if(!phase){
  const output=fs.mkdtempSync(path.join(root,'data/runtime-verification/video-gallery-recovery-')),database=path.join(output,'recovery.sqlite'),results:any[]=[];
  for(const step of phases){const stdout=execFileSync(process.execPath,[fileURLToPath(import.meta.url),step,database],{cwd:root,encoding:'utf8',windowsHide:true});const result=JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!);assert.equal(result.phase,step);results.push(result);}
  assert.deepEqual(results.map(r=>r.likes),[0,0,1,2,3,3,3,3,3,3,3,3,3,3,3,4,4,4,4,4,4]);
  assert.deepEqual(results.map(r=>r.stored),[0,0,0,0,0,0,2,2,2,2,2,2,2,2,2,2,2,2,2,1,1]);
  assert.equal(results.at(-1).plays,1);assert.equal(results.at(-1).rankedPlays,1);assert.equal(results.at(-1).shares,1);assert.equal(results.find(r=>r.phase==='final').quota,2);assert.equal(results.find(r=>r.phase==='rollback').quota,0);assert.equal(results.at(-1).quota,3);
  const report={passed:true,processes:results.length,output,fixture:'Four actual native14030 duels and one actual ranked settlement, default handlers, no seeded gallery receipts',results};
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');process.stdout.write(JSON.stringify({passed:true,processes:results.length,output,final:results.at(-1)})+'\n');
}else{
  assert.ok(phases.includes(phase));const database=path.resolve(process.argv[3]);assert.ok(database.startsWith(path.resolve(root,'data/runtime-verification')+path.sep));
  const db=new Db(database),repo=new Repo(db),data=new GameData(path.join(root,'data/config')),file=path.join(path.dirname(database),'fixture.json');
  const close=duanWindow(base-9*86400,base).end-base+1,ticks=[0,10,12,14,16,18,19,20,21,22,23,24,25,31,35,86410,40,86420,close,close+1,close+2];let now=base+ticks[phases.indexOf(phase)];
  if(phase==='prepare'){
    assert.deepEqual(repo.allRoles(1),[]);
    for(const name of ['冷恢复切磋者','冷恢复真实对手','冷恢复录像观众']){
      const a=repo.findOrCreateAccount({account:name,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name,lev:200,career:0,sex:1,realm:1,gold:0}),()=>now);
      p.set('hero',{heroes:[createHero(105010,1,40,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':10000}});assert.ok(p.flush(true));
    }
  }
  const players=repo.allRoles(1).map(row=>new Player(repo,row,()=>now));assert.equal(players.length,3);
  const modules=createModules(),packets:any[]=[],handlers=new Map<number,any>(),schemas=JSON.parse(fs.readFileSync(path.join(root,'data/protocol/recv.json'),'utf8'));
  const world:any={deps:{...WORLD_DEPS(data),repo,config:{zoneId:1,platform:'video-process',openTime:base-9*86400,worldLevel:200}},modules,now:()=>now,
    log:{info(){},warn(){},error(){},debug(){}},invalidateRank(){},getOnline:(rid:number)=>sessions.find(s=>s.player.rid===rid),broadcast(cmd:number,value:any,predicate:any){for(const s of sessions)if(!predicate||predicate(s))s.send(cmd,value);}};
  const sessions:any[]=players.map(player=>({world,player,send(cmd:number,value:any){if(cmd>=14040&&cmd<=14046&&schemas[cmd])encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({rid:player.rid,cmd,data:structuredClone(value)});}}));
  const context=(index=2,data:any={})=>({world,session:sessions[index],cmd:0,data,reply(){}} as any);
  for(const m of modules)m.register({on:(cmd,h)=>{assert.equal(handlers.has(cmd),false);handlers.set(cmd,h);}});
  const call=(cmd:number,args:any={},index=2)=>{packets.length=0;handlers.get(cmd)({...context(index,args),cmd});return packets.findLast(p=>p.cmd===cmd&&p.rid===players[index].rid)?.data;};
  const sql=()=>JSON.parse(JSON.stringify({modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),records:db.all('SELECT * FROM battle_record ORDER BY id'),global:db.all('SELECT * FROM global_kv ORDER BY k')}));
  if(phase==='prepare'){
    const ids:number[]=[];for(let n=0;n<4;n++){const reply=call(14030,{id:players[1].rid},0);assert.equal(reply.res,1);ids.push(Number(reply.record_id));}
    const ranked=context(0,{type:0,is_skip:0,sys_type:1});startDuanMatch(ranked);now+=3;const battle=settleDuanMatch(ranked);assert.ok(battle);
    fs.writeFileSync(file,JSON.stringify({ids,rankedId:battle.recordIds[0],rankedState:duanState(ranked),source:sql().records,modules:sql().modules})+'\n');
  }
  const fixture=JSON.parse(fs.readFileSync(file,'utf8')),id=fixture.ids[0],rankedId=fixture.rankedId,msg=`{video,切磋,${id},冷恢复切磋者,冷恢复真实对手}`;
  players[2].set('unrelated',{pending:phase});const modulesBefore=sql().modules;
  const failAfter=(cmd:number,args:any,n:number)=>{
    const before=sql(),write=repo.setGlobal.bind(repo);let count=0;repo.setGlobal=(k,v)=>{write(k,v);if(++count===n)throw Error('probe after actual gallery SQL');};
    const reply=call(cmd,args);if(cmd===10400)assert.ok(!packets.some(p=>p.cmd===10400));else assert.equal(reply.res,0);
    assert.ok(!packets.some(p=>p.cmd===14002));assert.deepEqual(sql(),before);repo.setGlobal=write;
  };
  if(phase==='like-fail')failAfter(14041,{id:14,record_id:id},4);
  if(phase==='like-one'||phase==='like-two'||phase==='like-three'){const index=['like-one','like-two','like-three'].indexOf(phase);assert.equal(call(14041,{id:14,record_id:fixture.ids[index]}).res,1);}
  if(phase==='collect-fail')failAfter(14042,{id:14,record_id:id,type:1},2);
  if(phase==='collect'){assert.equal(call(14042,{id:14,record_id:id,type:1}).res,1);assert.equal(call(14042,{id:20,record_id:rankedId,type:1}).res,1);}
  if(phase==='share-fail')failAfter(10400,{channel:1,msg},6);
  if(phase==='share'){call(10400,{channel:1,msg});assert.ok(packets.some(p=>p.cmd===10400));}
  if(phase==='confirm-fail')failAfter(14043,{id:14,record_id:id},2);
  if(phase==='confirm')assert.equal(call(14043,{id:14,record_id:id}).share_num,1);
  if(phase==='play-fail')failAfter(14044,{id:14,record_id:id},4);
  if(phase==='play'){assert.equal(call(14044,{id:14,record_id:id}).share_num,1);assert.equal(packets.find(p=>p.cmd===14002).data.type,99);}
  if(phase==='ranked-play'){call(14045,{record_id:rankedId});assert.equal(packets.find(p=>p.cmd===14002).data.type,99);}
  if(phase==='verify'||phase==='final'){
    const before=sql();assert.equal(call(14041,{id:14,record_id:id}).res,0);assert.equal(call(14043,{id:14,record_id:id}).res,0);assert.equal(call(14042,{id:14,record_id:id,type:1}).res,0);assert.deepEqual(sql(),before);
  }
  if(phase==='next-day')assert.equal(call(14041,{id:14,record_id:fixture.ids[3]}).res,1);
  if(phase==='rollback'){const before=sql();assert.equal(call(14046).like_num,0);call(14045,{record_id:rankedId});assert.ok(!packets.some(p=>p.cmd===14002));assert.equal(call(14042,{id:14,record_id:id,type:2}).res,0);assert.deepEqual(sql(),before);}
  if(phase==='closed'||phase==='verify-closed'){
    const before=sql();assert.deepEqual(call(14040,{id:20}).record_list,[]);
    if(phase==='closed')assert.ok(call(14040,{id:22}).record_list.some((r:any)=>Number(r.record_id)===rankedId));
    for(const cmd of [14041,14043,14044])assert.equal(call(cmd,{id:22,record_id:rankedId}).res,0);
    call(14045,{record_id:rankedId});assert.ok(!packets.some(p=>p.cmd===14002));assert.deepEqual(sql(),before);
  }
  if(phase==='remove-closed')assert.equal(call(14042,{id:22,record_id:rankedId,type:2}).res,1);
  const beforeRead=sql(),quota=call(14046).like_num,personal=call(14040,{id:21},0),collection=call(14040,{id:22}),history=call(10413);
  assert.equal(personal.record_list.length,5);assert.equal(collection.record_list.length,videoActor(context()).stored.length);assert.deepEqual(sql(),beforeRead);
  assert.deepEqual(sql().modules,modulesBefore);assert.deepEqual(sql().modules,fixture.modules);assert.deepEqual(sql().records,fixture.source);
  assert.deepEqual(repo.loadModule(players[0].rid,'kfLol',undefined),fixture.rankedState);assert.deepEqual(duanState(context(0,{sys_type:1})).playback,fixture.rankedState.playback);assert.equal(players[2].dirtyCount,1);
  const actor=videoActor(context()),stats=videoStats(context(),id),rankedStats=videoStats(context(),rankedId),result={phase,likes:actor.likes.length,stored:actor.stored.length,plays:stats.plays,rankedPlays:rankedStats.plays,shares:stats.shares,quota,history:history.arr1.filter((e:any)=>e.msg===msg).length,seen:fixture.rankedState.playback.seen};
  db.close();process.stdout.write(JSON.stringify(result)+'\n');
}
