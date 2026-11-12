/** Actual default handlers across independent processes. Only isolated SQLite; stage74 is an explicit historical fixture. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from './testEnv.ts';import {createModules} from '../src/game/modules/index.ts';import {createHero} from '../src/game/services/heroState.ts';import {encodeFrame} from '../src/net/codec.ts';
const root=fileURLToPath(new URL('../',import.meta.url)),phase=process.argv[2],anchor=Date.parse('2026-11-13T12:00:00+08:00')/1000;
const phases=['prepare','stage-victory','task-fail','stage-claim','card-fail','card-buy','card-claim','day-two','login-claim','extra-fail','extra-claim','verify','expire','rollback'];
if(!phase){
 const output=fs.mkdtempSync(path.join(root,'data/runtime-verification/newbie-recovery-')),database=path.join(output,'recovery.sqlite'),results:any[]=[];
 for(const step of phases){const stdout=execFileSync(process.execPath,[fileURLToPath(import.meta.url),step,database],{cwd:root,encoding:'utf8',windowsHide:true});fs.writeFileSync(path.join(output,step+'.log'),stdout);const result=JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!);assert.equal(result.phase,step);results.push(result);}
 assert.deepEqual(results.map(r=>r.claimed),[0,0,0,1,1,1,2,2,3,3,3,3,3,3]);assert.equal(results.at(-1).end_time,0);
 for(let i=10;i<results.length;i++){assert.deepEqual(results[i].bag,results[10].bag);assert.deepEqual(results[i].wallet,results[10].wallet);}
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({passed:true,processes:results.length,fixture:'seeded historical74; actual default14102 victory75, real funded12302 product81 and all four original reward receipts',results},null,2)+'\n');console.log(JSON.stringify({passed:true,processes:results.length,output}));
}else{
 assert.ok(phases.includes(phase));const database=path.resolve(process.argv[3]);assert.ok(database.startsWith(path.resolve(root,'data/runtime-verification')+path.sep));
 const db=new Db(database),repo=new Repo(db),data=new GameData(path.join(root,'data/config')),now=phase==='expire'?anchor+259200:phases.indexOf(phase)>=7?anchor+86400:anchor;
 let row=repo.allRoles(1)[0];if(phase==='prepare'){
  assert.equal(row,undefined);const a=repo.findOrCreateAccount({account:'intro-recovery',zoneId:1});row=repo.createRole({accountId:a.id,zoneId:1,name:'新人多进程恢复',lev:200,career:1,sex:1,realm:1,gold:0});db.run('UPDATE role SET created_at=? WHERE rid=?',anchor,row.rid);row=repo.getRole(row.rid)!;
  const seed=new Player(repo,row,()=>now);seed.set('wallet',{res:{'-3':10000}});seed.set('bag',{items:[],next_id:1});seed.set('hangup',{cur_id:75,passCount:74,last_time:anchor,reward_ids:[],free_used:0,buy_used:0});seed.set('hero',{heroes:[createHero(105010,1,600,6)],next_id:2,max_num:100,buy_count:0});seed.set('formation',{pos:{1:1}});assert.ok(seed.flush(true));
 }
 assert.ok(row);const p=new Player(repo,row,()=>now),modules=createModules(),handlers=new Map<number,any>(),packets:any[]=[],schemas=JSON.parse(fs.readFileSync(path.join(root,'data/protocol/recv.json'),'utf8'));
 const world:any={deps:{...WORLD_DEPS(data),repo},modules,now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},invalidateRank(){},broadcast(){}},session:any={world,player:p,send(cmd:number,value:any){if(cmd>=31101&&cmd<=31105)encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,data:structuredClone(value)});}};
 const ctx:any={world,session,cmd:0,data:{},reply(){}};for(const m of modules)m.register({on:(cmd,h)=>handlers.set(cmd,h)});const intro=modules.find(m=>m.name==='newbieActivity')!;
 const call=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({...ctx,cmd,data:args});return packets.findLast(p=>p.cmd===cmd)?.data;},sql=()=>db.all('SELECT * FROM role_module ORDER BY module');
 if(['prepare','day-two','expire'].includes(phase))intro.onEnter!(ctx);
 if(phase==='stage-victory'){assert.equal(call(14102).res,1);assert.equal(packets.find(p=>p.cmd===14002)?.data.result,1);assert.equal(p.read<any>('hangup').passCount,75);}
 if(phase.endsWith('-fail')){
  const cmd=phase==='card-fail'?12302:phase==='extra-fail'?31105:31104,args=cmd===12302?{type:8,reward_id:81}:{id:101},before=sql(),save=repo.saveModule.bind(repo);
  repo.saveModule=(...args)=>{save(...args);if(args[1]===(cmd===12302?'welfare':'bag'))throw Error('independent afterSQL fault');};assert.equal(call(cmd,args).res,0);assert.deepEqual(sql(),before);assert.equal(packets.some(p=>p.cmd===17021),false);repo.saveModule=save;
 }
 if(phase==='stage-claim')assert.equal(call(31104,{id:101}).res,1);
 if(phase==='card-buy'){assert.equal(call(12302,{type:8,reward_id:81}).res,1);assert.equal(p.read<any>('welfare').cards.find((c:any)=>c.cardId===103002).buyTimes,1);}
 if(phase==='card-claim')assert.equal(call(31104,{id:103}).res,1);
 if(phase==='login-claim')assert.equal(call(31104,{id:102}).res,1);
 if(phase==='extra-claim')assert.equal(call(31105).res,1);
 if(['verify','rollback'].includes(phase)){const before=sql();for(const id of [101,102,103])assert.equal(call(31104,{id}).res,0);assert.equal(call(31105).res,0);assert.deepEqual(sql(),before);}
 const view=call(31101),bag=p.read<any>('bag'),save=p.read<any>('newbieActivity'),wallet=p.read<any>('wallet');assert.equal(db.get<any>('PRAGMA integrity_check').integrity_check,'ok');
 const count=(id:number)=>bag.items.filter((i:any)=>i.base_id===id).reduce((n:number,i:any)=>n+i.num,0);for(const [id,item]of [[101,100020],[102,405060],[103,405100]])assert.ok(count(item)>=(save.tasks[id].claimed?50:0));assert.equal(count(405020),save.extra?50:0);
 const result={phase,claimed:view.finish_num,end_time:view.end_time,save,bag,wallet};db.close();console.log(JSON.stringify(result));
}
