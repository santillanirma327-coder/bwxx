/** Isolated real-process/SQLite recovery acceptance. No listeners, formal DBs or host clock changes. */
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from './testEnv.ts';
import {createHero} from '../src/game/services/heroState.ts';import {duanState} from '../src/game/services/duanState.ts';import {startDuanMatch,settleDuanMatch,replayDuanRecord,duanPendingResult} from '../src/game/services/duanMatches.ts';
const root=fileURLToPath(new URL('../',import.meta.url)),anchor=Date.parse('2026-11-02T00:00:00+08:00')/1000;
const phase=process.argv[2];
if(!phase){
 const output=fs.mkdtempSync(path.join(root,'data/runtime-verification/duan-match-recovery-')),database=path.join(output,'recovery.sqlite'),results:any[]=[];
 for(const step of ['prepare','fail','settle','reconnect','replay','verify']){
  const stdout=execFileSync(process.execPath,[fileURLToPath(import.meta.url),step,database],{cwd:root,encoding:'utf8'}),row=JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!);assert.equal(row.phase,step);results.push(row);
 }
 assert.equal(results[0].played,0);assert.equal(results[1].records,0);assert.equal(results[2].played,1);assert.equal(results[3].pending,true);assert.equal(results[4].pending,false);assert.equal(results[5].played,1);assert.equal(results[5].records,1);assert.equal(results[5].freeUsed,1);assert.equal(results[5].duplicate,false);
 assert.equal(results[0].digest,results[1].digest);assert.equal(results[0].digest,results[2].digest);
 const report={passed:true,processes:results.length,output,results};fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');process.stdout.write(JSON.stringify(report)+'\n');
}else{
 const database=process.argv[3];assert.ok(database&&path.resolve(database).startsWith(path.resolve(root,'data/runtime-verification')+path.sep));
 const db=new Db(database),repo=new Repo(db),data=new GameData(path.join(root,'data/config')),now=anchor+9*86400+(phase==='prepare'?0:3);
 let row=repo.allRoles(1)[0];if(phase==='prepare'){assert.equal(row,undefined);const a=repo.findOrCreateAccount({account:'duan-process-recovery',zoneId:1});row=repo.createRole({accountId:a.id,zoneId:1,name:'段位恢复验收',lev:160,career:0,sex:1,realm:0,gold:0});}
 assert.ok(row);const p=new Player(repo,row,()=>now),world:any={deps:{...WORLD_DEPS(data),repo,config:{...WORLD_DEPS(data).config,openTime:anchor,worldLevel:160}},now:()=>now,getOnline(){},log:{error(){}}},ctx:any={session:{player:p,world},world,cmd:14302,data:{sys_type:1,type:0,is_skip:0}};
 if(phase==='prepare'){p.set('hero',{heroes:[createHero(105010,1,100,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});assert.ok(p.flush(true));startDuanMatch(ctx);}
 const digest=duanState(ctx).match?.prepared?.digest;let duplicate:boolean|undefined;
 if(phase==='fail'){
  const before={modules:db.all('SELECT * FROM role_module ORDER BY module'),records:db.all('SELECT * FROM battle_record')},save=repo.saveModule.bind(repo);repo.saveModule=(...args)=>{save(...args);if(args[1]==='kfLol')throw Error('recovery-partial-save');};assert.throws(()=>settleDuanMatch(ctx));assert.deepEqual({modules:db.all('SELECT * FROM role_module ORDER BY module'),records:db.all('SELECT * FROM battle_record')},before);repo.saveModule=save;
 }
 if(phase==='settle')assert.ok(settleDuanMatch(ctx));
 if(phase==='replay')assert.equal(replayDuanRecord(ctx,duanState(ctx).records[0]).type,18);
 if(phase==='verify')duplicate=!!settleDuanMatch(ctx);
 const state=duanState(ctx),report={phase,played:state.order.played,wins:state.order.wins,freeUsed:state.quota.freeUsed,records:db.get<{n:number}>('SELECT count(*) n FROM battle_record')!.n,pending:!!duanPendingResult(ctx),digest,duplicate,maxDamage:state.stats.maxDamage};
 if(state.order.played)assert.ok(state.stats.maxDamage>0);db.close();process.stdout.write(JSON.stringify(report)+'\n');
}
