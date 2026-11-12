/** Isolated multi-process reservation/SQL-failure/replay recovery. No listeners or host clock mutation. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from './testEnv.ts';
import {createHero} from '../src/game/services/heroState.ts';import {configureMirrorOccurrence,mirrorSource} from '../src/game/services/duanMirrorState.ts';
import {editMirrorSource,saveMirrorTeam} from '../src/game/services/duanMirrorTeams.ts';import {buyMirrorChance} from '../src/game/services/duanMirrorCompetition.ts';
import {startMirrorMatch,settleMirrorMatch,replayMirrorRecord,mirrorPendingResult} from '../src/game/services/duanMirrorMatches.ts';import {mirrorHistoryList,mirrorHistoryStats} from '../src/game/services/duanMirrorHistory.ts';
const root=fileURLToPath(new URL('../',import.meta.url)),start=Date.parse('2026-11-11T00:00:00+08:00')/1000,end=start+86400,event='isolated-recovery',phase=process.argv[2];
if(!phase){
 const output=fs.mkdtempSync(path.join(root,'data/runtime-verification/mirror-match-recovery-')),database=path.join(output,'recovery.sqlite'),results:any[]=[];
 for(const step of ['prepare','remove-source','fail','settle','reconnect','history','replay','verify','expired']){
  const out=execFileSync(process.execPath,[fileURLToPath(import.meta.url),step,database],{cwd:root,encoding:'utf8',windowsHide:true}),row=JSON.parse(out.trim().split(/\r?\n/).at(-1)!);assert.equal(row.phase,step);results.push(row);
 }
 for(const r of results){assert.equal(r.freeUsed,1);assert.equal(r.bought,1);assert.equal(r.gold,5950);assert.equal(r.ordinary,null);}
 assert.equal(results[0].digest,results[1].digest);assert.equal(results[0].digest,results[2].digest);assert.equal(results[0].digest,results[3].digest);
 assert.equal(results[0].records,0);assert.equal(results[2].records,0);assert.equal(results[3].played,1);assert.equal(results[4].pending,true);assert.equal(results[5].pending,true);assert.equal(results[6].pending,false);assert.equal(results[7].duplicate,false);assert.equal(results[8].records,1);
 const report={passed:true,processes:results.length,output,results};fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');process.stdout.write(JSON.stringify(report)+'\n');
}else{
 const database=process.argv[3];assert.ok(database&&path.resolve(database).startsWith(path.resolve(root,'data/runtime-verification')+path.sep));
 const db=new Db(database),repo=new Repo(db),data=new GameData(path.join(root,'data/config')),now=phase==='expired'?end+10:start+3600+(phase==='prepare'?0:3);
 let row=repo.allRoles(1)[0];if(phase==='prepare'){assert.equal(row,undefined);const a=repo.findOrCreateAccount({account:'mirror-process-recovery',zoneId:1});row=repo.createRole({accountId:a.id,zoneId:1,name:'镜像恢复验收',lev:160,career:0,sex:1,realm:0,gold:0});}assert.ok(row);
 const p=new Player(repo,row,()=>now),world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,worldLevel:160,openTime:start}},now:()=>now,getOnline(){},log:{error(){}}},ctx:any={world,session:{world,player:p},cmd:14302,data:{sys_type:2,type:0,is_skip:0}};configureMirrorOccurrence(world,{id:event,start,end});
 if(phase==='prepare'){
  p.set('hero',{heroes:[createHero(105010,1,100,6),createHero(105020,2,100,6)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':6000}});assert.ok(p.flush(true));
  p.commitMutation(()=>{ctx.data={id:-1,copy_id:1};editMirrorSource(ctx);ctx.data={type:39,sign:0,list:[{pos:1,id:1},{pos:2,id:-1},{pos:3,id:2}]};saveMirrorTeam(ctx);});buyMirrorChance(ctx);ctx.data={sys_type:2,type:0,is_skip:0};startMirrorMatch(ctx);
 }
 const state=()=>mirrorSource(ctx)!.events[event].competition!,digest=state().match?.prepared.digest;
 if(phase==='remove-source'){const hero=structuredClone(p.read<any>('hero'));hero.heroes=[];p.commitMutation(()=>p.set('hero',hero));}
 const sql=()=>({modules:db.all('SELECT * FROM role_module ORDER BY module'),records:db.all('SELECT * FROM battle_record')});let duplicate:boolean|undefined;
 if(phase==='fail'){const before=sql(),save=repo.saveModule.bind(repo);repo.saveModule=(...args)=>{save(...args);if(args[1]==='kfLolMirror')throw Error('partial-recovery');};assert.throws(()=>settleMirrorMatch(ctx));assert.deepEqual(sql(),before);repo.saveModule=save;}
 if(phase==='settle')assert.ok(settleMirrorMatch(ctx));
 if(phase==='history'||phase==='expired'){const before=sql(),id=state().battles![0].recordIds[0];assert.equal(replayMirrorRecord(ctx,id,true).type,105);ctx.data={type:1,sys_type:2};assert.equal(mirrorHistoryList(ctx).list.length,1);ctx.cmd=14314;assert.ok(mirrorHistoryStats(ctx).max_dmg>0);assert.deepEqual(sql(),before);}
 if(phase==='replay')assert.equal(replayMirrorRecord(ctx,state().battles![0].recordIds[0]).type,18);
 if(phase==='verify')duplicate=!!settleMirrorMatch(ctx);
 const s=state(),report={phase,played:s.battles?.length??0,freeUsed:s.quota.freeUsed,bought:s.quota.bought,gold:p.read<any>('wallet').res['-3'],ordinary:p.read('kfLol')??null,records:db.get<{n:number}>('SELECT count(*) n FROM battle_record')!.n,pending:!!mirrorPendingResult(ctx),digest,duplicate};assert.equal(db.get<any>('PRAGMA integrity_check').integrity_check,'ok');db.close();process.stdout.write(JSON.stringify(report)+'\n');
}
