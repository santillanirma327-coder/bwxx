/** Isolated default main; virtual World clock only, never the system clock. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.NEWBIE_NATIVE,'1');const cfg=loadConfig(),isolated=path.join(SERVER_ROOT,'data/runtime-verification/newbie-native');assert.equal(cfg.httpPort,21450);assert.equal(cfg.wsPort,21451);for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep));
const fixtureFile=path.join(path.dirname(cfg.dbFile),'fixture.json');
if(process.argv.includes('--prepare')){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/services/heroState.ts');
 const db=new Db(cfg.dbFile),repo=new Repo(db),data=new GameData(cfg.configDir),anchor=Math.floor(Date.now()/1000);assert.equal(repo.allRoles(1).length,0);
 const account='intro_native_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'新人活动原生验收',lev:200,career:1,sex:1,realm:1,gold:0}));db.run('UPDATE role SET created_at=? WHERE rid=?',anchor,p.rid);
 p.set('hero',{heroes:[createHero(105010,1,600,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':10000}});p.set('bag',{next_id:1,items:[]});p.set('hangup',{cur_id:75,passCount:74,last_time:anchor,reward_ids:[],free_used:0,buy_used:0});
 const tiers=data.records<any>('welfare_data','4');p.set('olGift',{loginTime:anchor,lastTick:anchor,onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));fs.writeFileSync(fixtureFile,JSON.stringify({account,rid:p.rid,anchor})+'\n');db.close();
}else{
 const fixture=JSON.parse(fs.readFileSync(fixtureFile,'utf8')),phase=process.env.NEWBIE_PHASE??'warm',{world,registry}=await import('../src/main.ts');
 const now=fixture.anchor+(phase==='expired'?259200:['day-two','cold','rollback'].includes(phase)?86400:1);world.timeOffset+=now-world.now();
 for(const cmd of [31101,31104,31105])assert.ok(registry.has(cmd));for(const cmd of [31102,31103])assert.equal(registry.has(cmd),false);assert.equal(world.modules.filter(m=>m.name==='newbieActivity').length,1);
}
