/** Independent processes and actual handlers on an isolated historical-progress fixture, never the formal DB. */
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {execFileSync} from 'node:child_process';
import {Db} from '../src/db/db.ts';import {Repo} from '../src/db/repo.ts';import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';import {WORLD_DEPS} from './testEnv.ts';
import {SevenGoalModule} from '../src/game/modules/sevenGoal.ts';import {sevenGoalCatalog} from '../src/game/services/sevenGoalRules.ts';
import {resourceLabelOfItem,labelToAttr} from '../src/game/services/attrs.ts';
import {encodeFrame} from '../src/net/codec.ts';

const root=fileURLToPath(new URL('../',import.meta.url)),phase=process.argv[2],anchor=Date.parse('2026-11-01T10:00:00+08:00')/1000;
const phases=['prepare','task-fail','tasks','chest-fail','chest','gift-fail','gifts','verify','late-day-eight','late-day-seven','expire','rollback'];
if(!phase) {
  const output=fs.mkdtempSync(path.join(root,'data/runtime-verification/seven-goal-recovery-')),database=path.join(output,'recovery.sqlite'),results:any[]=[];
  for(const step of phases) {
    const stdout=execFileSync(process.execPath,[fileURLToPath(import.meta.url),step,database],{cwd:root,encoding:'utf8',windowsHide:true});
    const result=JSON.parse(stdout.trim().split(/\r?\n/).at(-1)!);assert.equal(result.phase,step);results.push(result);
  }
  assert.deepEqual(results.map(r=>r.claimed),[1,1,20,20,20,20,20,20,20,20,20,20]);
  assert.deepEqual(results.map(r=>r.chests),[[],[],[],[],[1],[1],[1],[1],[1],[1],[1],[1]]);
  assert.deepEqual(results.map(r=>r.gifts),[{},{},{},{},{},{},{1:1,2:1},{1:1,2:1},{1:1,2:1},{1:1,2:1},{1:1,2:1},{1:1,2:1}]);
  for(let n=7;n<results.length;n++)assert.deepEqual(results[n].balances,results[6].balances);
  assert.equal(results.at(-1).active,false);assert.deepEqual(results.at(-1).logins,[1,7]);
  assert.deepEqual(results[8].late.logins,[]);assert.deepEqual(results[9].late,results[8].late);
  const report={passed:true,processes:results.length,fixture:'isolated existing mainline70/ordinaryTower50 histories; all 20 task/chest/gift receipts exercised by real handlers',output,results};
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');process.stdout.write(JSON.stringify({passed:true,processes:results.length,output,final:results.at(-1)})+'\n');
}else {
  assert.ok(phases.includes(phase));const database=path.resolve(process.argv[3]);assert.ok(database.startsWith(path.resolve(root,'data/runtime-verification')+path.sep));
  const db=new Db(database),repo=new Repo(db),data=new GameData(path.join(root,'data/config')),catalog=sevenGoalCatalog(data);
  let row=repo.allRoles(1)[0];if(phase==='prepare') {
    assert.equal(row,undefined);const a=repo.findOrCreateAccount({account:'seven-goal-processes',zoneId:1});row=repo.createRole({accountId:a.id,zoneId:1,name:'十进程七日恢复',lev:150,career:0,sex:1,realm:1,gold:0});
    db.run('UPDATE role SET created_at=? WHERE rid=?',anchor,row.rid);row=repo.getRole(row.rid)!;
    const seed=new Player(repo,row);seed.set('wallet',{res:{'-3':10000}});seed.set('bag',{next_id:1,items:[]});seed.set('hangup',{passCount:70});seed.set('dungeon',{his:{1010050:{count:1}}});assert.ok(seed.flush(true));
    const late=repo.findOrCreateAccount({account:'seven-goal-late-login',zoneId:1}),lateRow=repo.createRole({accountId:late.id,zoneId:1,name:'漏登冷回拨',lev:1,career:0,sex:1,realm:1,gold:0});db.run('UPDATE role SET created_at=? WHERE rid=?',anchor,lateRow.rid);
  }
  assert.ok(row);const start=Math.floor((anchor+28800)/86400)*86400-28800,now=phase==='prepare'?anchor:phase==='expire'?start+8*86400+1:phase==='late-day-eight'?anchor+7*86400:anchor+6*86400;
  const p=new Player(repo,row,()=>now),module=new SevenGoalModule(),packets:any[]=[],handlers=new Map<number,any>(),schemas=JSON.parse(fs.readFileSync(path.join(root,'data/protocol/recv.json'),'utf8'));
  const world:any={deps:{...WORLD_DEPS(data),repo},modules:[module],now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},invalidateRank(){}};
  const session:any={player:p,world,send(cmd:number,value:any){if(cmd>=30901&&cmd<=30906)encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,data:structuredClone(value)});}},ctx:any={world,session,cmd:0,data:{},reply(){}};
  module.register({on:(cmd,h)=>handlers.set(cmd,h)});
  const call=(cmd:number,args:any={})=>{packets.length=0;handlers.get(cmd)({...ctx,cmd,data:args});return packets.findLast(p=>p.cmd===cmd)?.data;};
  const sql=()=>db.all('SELECT * FROM role_module ORDER BY module');
  if(phase==='prepare'){module.onEnter(ctx);assert.equal(call(30904,{task_id:1}).res,1);}
  if(phase.endsWith('-fail')) {
    const cmd=phase==='task-fail'?30904:phase==='chest-fail'?30905:30906,args=cmd===30904?{task_id:9}:cmd===30905?{treasure_id:1}:{gift_id:2};
    const before=sql(),save=repo.saveModule.bind(repo);repo.saveModule=(...args)=>{save(...args);if(args[1]==='sevenGoal')throw Error('probe after goal receipt SQL');};
    assert.equal(call(cmd,args).res,0);assert.deepEqual(sql(),before);assert.equal(packets.some(p=>[17021,30902,12011].includes(p.cmd)),false);repo.saveModule=save;
  }
  if(phase==='tasks') {
    module.onEnter(ctx);for(const id of [9,10,11,12,13,14,3,4,5,6,7,8,17,18,19,20,21,22,85])assert.equal(call(30904,{task_id:id}).res,1,'task '+id);
  }
  if(phase==='chest')assert.equal(call(30905,{treasure_id:1}).res,1);
  if(phase==='gifts')for(const id of [1,2])assert.equal(call(30906,{gift_id:id}).res,1);
  if(phase==='verify') {
    const before=sql();for(const id of [1,9,85])assert.equal(call(30904,{task_id:id}).res,0);assert.equal(call(30905,{treasure_id:1}).res,0);for(const id of [1,2])assert.equal(call(30906,{gift_id:id}).res,0);assert.deepEqual(sql(),before);
  }
  if(phase==='expire')module.onEnter(ctx);
  if(phase.startsWith('late-day-')) {
    const lateRow=repo.allRoles(1).find(r=>r.name==='漏登冷回拨')!,late=new Player(repo,lateRow,()=>now),lateCtx={...ctx,session:{...session,player:late}};
    module.onEnter(lateCtx);assert.deepEqual(late.read<any>('sevenGoal').logins,[]);
    const before=sql();packets.length=0;handlers.get(30904)({...lateCtx,cmd:30904,data:{task_id:85}});assert.equal(packets.findLast(p=>p.cmd===30904).data.res,0);assert.deepEqual(sql(),before);
  }
  if(phase==='rollback'){const before=sql();assert.equal(call(30906,{gift_id:4}).res,0);assert.equal(call(30904,{task_id:15}).res,0);assert.deepEqual(sql(),before);}
  const panel=call(30901),save=p.read<any>('sevenGoal'),claimed=Object.values(save.tasks).filter((t:any)=>t.claimed).length;
  // Independent aggregation from original descriptors verifies every actual receipt's exact economic delta.
  const expectedWallet:Record<string,number>={'-3':10000},expectedBag:Record<string,number>={};
  for(const rewards of [...catalog.tasks.filter(t=>save.tasks[t.id]?.claimed).map(t=>t.rewards),...catalog.chests.filter(t=>save.chests.includes(t.id)).map(t=>t.rewards),...catalog.gifts.filter(t=>save.gifts[t.id]).map(t=>t.rewards)])for(const d of rewards) {
    const label=resourceLabelOfItem(d.base_id!),attr=label&&labelToAttr(label);
    if(typeof attr==='number')expectedWallet[attr]=(expectedWallet[attr]??0)+d.num!;else expectedBag[d.base_id!]=(expectedBag[d.base_id!]??0)+d.num!;
  }
  for(const gift of catalog.gifts)expectedWallet['-3']-=(save.gifts[gift.id]??0)*gift.price;
  const wallet=p.read<any>('wallet').res,bag=p.read<any>('bag').items,actualBag:Record<string,number>={};for(const item of bag)actualBag[item.base_id]=(actualBag[item.base_id]??0)+item.num;
  assert.deepEqual(Object.fromEntries(Object.entries(wallet).filter(([,n])=>n!==0)),expectedWallet);assert.deepEqual(actualBag,expectedBag);
  const lateRow=repo.allRoles(1).find(r=>r.name==='漏登冷回拨')!,late=repo.loadModule<any>(lateRow.rid,'sevenGoal',undefined);
  assert.equal(db.get<any>('PRAGMA integrity_check').integrity_check,'ok');const result={phase,claimed,chests:save.chests,gifts:save.gifts,logins:save.logins,observed:save.observed,active:panel.end_time>now,balances:{wallet,bag:actualBag},late:late?{logins:late.logins,observed:late.observed}:null};
  db.close();process.stdout.write(JSON.stringify(result)+'\n');
}
