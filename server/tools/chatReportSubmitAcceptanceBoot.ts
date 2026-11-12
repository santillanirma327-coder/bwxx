/** Original client/default main. Only this fenced fixture may offset its World time. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.CHAT_REPORT_SUBMIT_NATIVE,'1');const cfg=loadConfig(),root=path.join(SERVER_ROOT,'data/runtime-verification/chat-report-submit-native');assert.equal(cfg.httpPort,21470);assert.equal(cfg.wsPort,21471);for(const file of[cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(root+path.sep));
const fixtureFile=path.join(path.dirname(cfg.dbFile),'fixture.json');
if(process.argv.includes('--prepare')){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/services/heroState.ts');
 const db=new Db(cfg.dbFile),repo=new Repo(db),data=new GameData(cfg.configDir),stamp=Date.now(),anchor=Math.floor(stamp/1000);assert.equal(repo.allRoles(1).length,0);
 const roles=['被举报者','原生举报者','异阵营旁观者'].map((name,i)=>{const a=repo.findOrCreateAccount({account:'report_submit_'+stamp+'_'+i,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:name+String(stamp).slice(-5),lev:200,career:1,sex:1,realm:i===2?2:1,gold:0}));p.set('hero',{heroes:[createHero(105010,1,600,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':1000}});p.set('bag',{next_id:1,items:[]});const tiers=data.records<any>('welfare_data','4');p.set('olGift',{loginTime:anchor,lastTick:anchor,onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));return{account:a.account,rid:p.rid,name:p.name};});
 assert.equal(db.all('SELECT * FROM chat_report').length,0);assert.equal(db.all('SELECT * FROM chat_report_history').length,0);fs.writeFileSync(fixtureFile,JSON.stringify({roles,anchor})+'\n');db.close();
}else{
 const phase=process.env.CHAT_REPORT_SUBMIT_PHASE??'warm',offsets:Record<string,number>={warm:1,cold:300,'day-two':86700,rollback:600};assert.ok(Object.hasOwn(offsets,phase));
 const fixture=JSON.parse(fs.readFileSync(fixtureFile,'utf8')),{world,registry}=await import('../src/main.ts');world.timeOffset+=fixture.anchor+offsets[phase]-world.now();for(const cmd of[10418,12095])assert.ok(registry.has(cmd));
 fs.writeFileSync(path.join(path.dirname(cfg.dbFile),'server-start.json'),JSON.stringify({pid:process.pid,phase,startedAt:Date.now(),worldNow:world.now()})+'\n');
}
