/** Isolated default-main database/client fixture for the original report-history panel. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.CHAT_REPORT_NATIVE,'1');const cfg=loadConfig(),root=path.resolve(SERVER_ROOT,'data/runtime-verification/chat-report-native');
assert.equal(cfg.httpPort,21460);assert.equal(cfg.wsPort,21461);for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(root+path.sep));
const fixtureFile=path.join(path.dirname(cfg.dbFile),'fixture.json');
if(process.argv.includes('--prepare')){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/services/heroState.ts'),{GameData}=await import('../src/data/configLoader.ts');
 const db=new Db(cfg.dbFile),repo=new Repo(db),data=new GameData(cfg.configDir);assert.equal(repo.allRoles(1).length,0);const stamp=Date.now();
 const roles=['被举报角色','查看举报者','同区旁观者'].map((name,i)=>{const a=repo.findOrCreateAccount({account:'chat_report_'+stamp+'_'+i,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:name+String(stamp).slice(-5),lev:200,career:1,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:[createHero(105010,1,600,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':1000}});p.set('bag',{next_id:1,items:[]});
  const tiers=data.records<any>('welfare_data','4');p.set('olGift',{loginTime:Math.floor(Date.now()/1000),lastTick:Math.floor(Date.now()/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));return{account:a.account,rid:p.rid,name:p.name};});
 fs.writeFileSync(fixtureFile,JSON.stringify({roles,created:Math.floor(Date.now()/1000)})+'\n');db.close();
}else{const f=JSON.parse(fs.readFileSync(fixtureFile,'utf8')), {world,registry}=await import('../src/main.ts');
 for(const role of f.roles){const row=world.deps.repo.getRole(role.rid);assert.ok(row&&row.zone_id===1);}
 assert.equal(world.modules.filter(m=>m.name==='chat').length,1);assert.ok(registry.has(10418));
 fs.writeFileSync(path.join(path.dirname(cfg.dbFile),'server-start.json'),JSON.stringify({pid:process.pid,startedAt:Date.now()})+'\n');
}
