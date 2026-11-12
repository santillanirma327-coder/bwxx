/** Independent Node processes, default module registry and real World.start, isolated SQLite. No synthetic fights/receipts. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {World} from '../src/game/world.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from './testEnv.ts';
import {createModules} from '../src/game/modules/index.ts';import {createHero} from '../src/game/services/heroState.ts';import {encodeFrame} from '../src/net/codec.ts';
import {readWarlordsEvent} from '../src/game/services/warlordsEvent.ts';import {warlordsPurseView,warlordsPurseKey} from '../src/game/services/warlordsPurse.ts';import {warlordsSchedule} from '../src/game/services/warlordsRules.ts';
import {warlordsReceivedWorship} from '../src/game/services/warlordsWorship.ts';import {warlordsJournal} from '../src/game/services/warlordsHistory.ts';
const root=fileURLToPath(new URL('../',import.meta.url)),phase=process.argv[2],start=Date.parse('2026-11-12T21:00:00+08:00')/1000,open=start-10*86400,next=warlordsSchedule(open,start).next;
const phases=['prepare','open','bet-fault','bet','battle-fault','battle','round','rollback','final-open','final-bet','final-one','final-two','final-three','final-mail-fault','final-pay','verify','worship-fault','worship','worship-retry','next-day','expiry','expiry-rollback','corrupt-replay','final'];
if(!phase){
 const output=fs.mkdtempSync(path.join(root,'data/runtime-verification/warlords-recovery-')),database=path.join(output,'recovery.sqlite'),results:any[]=[];
 for(const step of phases){const stdout=execFileSync(process.execPath,[fileURLToPath(import.meta.url),step,database],{cwd:root,encoding:'utf8',windowsHide:true});const result=JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!);assert.equal(result.phase,step);results.push(result);}
 const report={passed:true,processes:results.length,output,fixture:'Two real equal owned teams, actual default registry and World.start, true7 qualifiers and BO3 final, atomic faults, cold expiry/rollback',results};
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');process.stdout.write(JSON.stringify({passed:true,processes:results.length,output,final:results.at(-1)})+'\n');
}else{
 assert.ok(phases.includes(phase));const database=path.resolve(process.argv[3]);assert.ok(database.startsWith(path.resolve(root,'data/runtime-verification')+path.sep));
 const db=new Db(database),repo=new Repo(db),data=new GameData(path.join(root,'data/config')),file=path.join(path.dirname(database),'fixture.json');
 const times:Record<string,number>={prepare:start-1800,open:start,'bet-fault':start,bet:start,'battle-fault':start+60,battle:start+60,round:start+90,rollback:start+89,'final-open':start+990,'final-bet':start+990,'final-one':start+1050,'final-two':start+1140,'final-three':start+1230,'final-mail-fault':start+1260,'final-pay':start+1261,verify:start+1262,'worship-fault':start+1263,worship:start+1264,'worship-retry':start+1265,'next-day':start+86400,expiry:next,'expiry-rollback':start+1266,'corrupt-replay':next+1,final:next+2};
 const now=times[phase];if(phase==='prepare')for(let i=0;i<2;i++){
  const a=repo.findOrCreateAccount({account:'warlords-process-'+i,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'逐鹿冷验'+i,lev:80,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('hero',{heroes:[createHero(105010,1,40,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('arena',{point:1500-i});p.set('wallet',{res:{}});p.set('bag',{items:[],next_id:1});assert.ok(p.flush(true));
 }
 const players=repo.allRoles(1).map(row=>new Player(repo,row,()=>now));assert.equal(players.length,2);
 const world=new World({...WORLD_DEPS(data),repo,config:{zoneId:1,openTime:open,platform:'warlords-process',worldLevel:200}} as any);world.now=()=>now;world.modules=createModules();const packets:any[]=[],errors:string[]=[],handlers=new Map<number,any>(),schemas=JSON.parse(fs.readFileSync(path.join(root,'data/protocol/recv.json'),'utf8'));
 world.log.info=()=>{};world.log.error=s=>errors.push(s);
 const sessions=players.map(player=>({world,player,send(cmd:number,value:any){if(cmd>=14240&&cmd<=14254&&schemas[cmd])encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({owner:player.rid,cmd,data:structuredClone(value)});}}));
 for(const s of sessions)world.onlineByRid.set(s.player.rid,s as any);for(const m of world.modules)m.register({on:(cmd,h)=>{assert.equal(handlers.has(cmd),false);handlers.set(cmd,h);}});
 for(const cmd of [14241,14242,14243,14244,14245,14246,14247,14248,14249,14253,14254])assert.ok(handlers.has(cmd));for(const cmd of [14240,14250,14251,14252,14271])assert.equal(handlers.has(cmd),false);
 const call=(cmd:number,args:any={})=>{packets.length=0;const session=sessions[0];handlers.get(cmd)!({world,session,cmd,data:args,reply:session.send.bind(session)} as any);return packets.findLast(p=>p.cmd===cmd)?.data;};
 const sql=()=>({globals:db.all('SELECT * FROM global_kv WHERE k LIKE ? ORDER BY k','warlords:%'),modules:db.all('SELECT * FROM role_module ORDER BY rid,module'),records:db.all('SELECT * FROM battle_record ORDER BY id'),mails:db.all('SELECT * FROM mail ORDER BY id'),worship:db.all('SELECT * FROM warlords_worship ORDER BY day,actor,pos')});
 const purseKey=warlordsPurseKey(1,start,players[0].rid),before=sql(),purseBefore=repo.getGlobal(purseKey),insert=repo.insertBattleRecord.bind(repo),add=repo.addMail.bind(repo);
 if(phase==='battle-fault')repo.insertBattleRecord=(...args)=>{insert(...args);throw Error('cold after actual battle INSERT');};
 if(phase==='final-mail-fault')repo.addMail=(...args)=>{add(...args);throw Error('cold after actual conversion mail INSERT');};
 players[0].set('unrelated',{pending:phase});world.start();
 const event=readWarlordsEvent(world,start);
 if(phase==='prepare'){assert.equal(event,undefined);const query=sql();assert.equal(call(14241).status,3);assert.equal(call(14246).is_recent_record,1);assert.deepEqual(sql(),query);fs.writeFileSync(file,JSON.stringify({original:sql().modules})+'\n');}
 if(phase==='open'){assert.equal(event!.phase!.round,1);assert.equal(sql().records.length,0);}
 if(phase==='bet-fault'||phase==='worship-fault'){
  const saved=sql(),write=repo.setGlobal.bind(repo);repo.setGlobal=(k,v)=>{write(k,v);if(k.includes(phase==='bet-fault'?'warlords:purse:':'warlords:worship-paid:'))throw Error('cold after actual owning SQL');};
  const response=phase==='bet-fault'?call(14245,{id:BigInt(call(14243).list[0].role_id),num:60}):call(14247,{pos:1});assert.equal(response.res,0);assert.deepEqual(sql(),saved);repo.setGlobal=write;
 }
 if(phase==='bet'||phase==='final-bet'){
  const guess=call(14243),id=phase==='final-bet'?event!.phase!.matches[0].right:guess.list[0].role_id;assert.equal(call(14245,{id:BigInt(id),num:60}).res,1);assert.ok(repo.getGlobal(purseKey));
 }
 if(phase==='battle-fault'){assert.equal(event!.phase!.published,false);assert.deepEqual(sql(),before);assert.ok(!packets.some(p=>p.cmd===14250));}
 if(phase==='battle'){assert.equal(event!.phase!.published,true);assert.equal(sql().records.length,1);}
 if(phase==='round'){assert.equal(event!.phase!.round,2);assert.equal(call(14254).list.length,1);}
 if(phase==='rollback'){assert.deepEqual(sql(),before);assert.equal(call(14245,{id:BigInt(players[0].rid),num:1}).res,0);assert.deepEqual(sql(),before);}
 if(phase==='final-open'){assert.equal(event!.phase!.stage,6);assert.equal(event!.phase!.game,1);assert.equal(event!.phase!.published,false);assert.equal(sql().records.length,7);}
 if(phase.startsWith('final-')&&['one','two','three'].includes(phase.slice(6))){assert.equal(event!.phase!.game,['one','two','three'].indexOf(phase.slice(6))+1);assert.equal(event!.phase!.published,true);}
 if(phase==='final-mail-fault'){assert.ok(event!.finishedAt);assert.equal(repo.getGlobal(purseKey),purseBefore);assert.equal(sql().mails.length,0);assert.ok(!packets.some(p=>p.cmd===14252));}
 if(phase==='final-pay'){assert.equal(sql().mails.length,3);assert.equal(warlordsPurseView(world,start,players[0].rid).balance,130);assert.deepEqual(packets.filter(p=>p.cmd===14252).map(p=>p.data.coin),[90]);}
 if(phase==='verify'){assert.deepEqual(sql(),before);assert.equal(call(14249).join,1);assert.equal(call(14248,{stage:6,role_id:BigInt(players[0].rid)}).his_list.length,3);const id=event!.history[0].matches[0].games[0].recordId;call(14009,{record_id:BigInt(id)});assert.equal(packets.find(p=>p.cmd===14002).data.type,99);}
 if(phase==='worship'||phase==='next-day')assert.equal(call(14247,{pos:1}).res,1);
 if(phase==='worship-retry'){assert.equal(call(14247,{pos:1}).res,0);assert.deepEqual(sql(),before);}
 if(phase==='expiry'||phase==='expiry-rollback'){
  for(const p of players){const title=repo.loadModule<any>(p.rid,'title',undefined);for(const id of [3000005,3000011,3000012,3000013])assert.equal(title?.owned?.[id],undefined);}
  if(phase==='expiry-rollback'){assert.deepEqual(sql(),before);assert.equal(call(14247,{pos:2}).res,0);assert.deepEqual(sql(),before);}
 }
 if(phase==='corrupt-replay'){
  const id=event!.history[0].matches[0].games[0].recordId,row=repo.getBattleRecord(1,id);db.run("UPDATE battle_record SET data='{}' WHERE id=?",id);const saved=sql();call(14009,{record_id:BigInt(id)});assert.ok(!packets.some(p=>p.cmd===14002));assert.deepEqual(sql(),saved);db.run('UPDATE battle_record SET data=? WHERE id=?',JSON.stringify(row),id);
 }
 if(phase==='final'){assert.equal(sql().mails.length,3);assert.equal(sql().records.length,10);assert.equal(sql().worship.length,2);const j=warlordsJournal(world,start)!;assert.equal(warlordsReceivedWorship(world,j.view.standings![0].id),2);}
 // Canary pending state is never flushed by an owning tournament action or World.start.
 players[0].set('unrelated',{pending:phase});assert.equal(repo.loadModule(players[0].rid,'unrelated',undefined),undefined);
 const result={phase,time:now,records:sql().records.length,mails:sql().mails.length,worship:sql().worship.length,finished:!!event?.finishedAt,coin:warlordsPurseView(world,start,players[0].rid).balance,errors:errors.filter(s=>s.startsWith('逐鹿'))};world.stop();db.close();process.stdout.write(JSON.stringify(result)+'\n');
}
