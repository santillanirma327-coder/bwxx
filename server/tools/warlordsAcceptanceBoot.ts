/** Real default main. Only isolated setup actors and a pre-start runtime clock are permitted. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.WARLORDS_NATIVE,'1');const cfg=loadConfig();assert.equal(cfg.httpPort,21430);assert.equal(cfg.wsPort,21431);
const isolated=path.resolve(SERVER_ROOT,'data/runtime-verification/warlords-native');for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep));
const output=path.dirname(cfg.dbFile),fixtureFile=path.join(output,'fixture.json'),start=Date.parse('2026-11-17T21:00:00+08:00')/1000;
if(process.argv.includes('--prepare')){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/services/heroState.ts'),{GameData}=await import('../src/data/configLoader.ts');
 const db=new Db(cfg.dbFile),repo=new Repo(db),data=new GameData(cfg.configDir);assert.equal(repo.allRoles(1).length,0);
 const roles=Array.from({length:2},(_,i)=>{const account='warlords_native_'+i+'_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'逐鹿原生'+i,lev:200,career:0,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:[createHero(105010,1,40,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('arena',{point:1500-i});p.set('wallet',{res:{'-3':10000}});p.set('bag',{next_id:1000,items:[]});
  const tiers=data.records<any>('welfare_data','4'),now=Math.floor(Date.now()/1000);p.set('olGift',{loginTime:now,lastTick:now,onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));return{account,rid:p.rid,name:p.name};});
 fs.mkdirSync(output,{recursive:true});fs.writeFileSync(fixtureFile,JSON.stringify({roles,start,restartAt:start-1800})+'\n');db.close();
}else{
 const fixture=JSON.parse(fs.readFileSync(fixtureFile,'utf8')),time=Number(process.env.WARLORDS_NATIVE_TIME??fixture.restartAt);assert.ok(Number.isSafeInteger(time)&&time>=start-1800);
 const {World}=await import('../src/game/world.ts'),original=World.prototype.start;
 // Clock setup precedes the actual owner's first sweep, including a cold boot after a future observed phase.
 World.prototype.start=function(){World.prototype.start=original;this.timeOffset=time-Math.floor(Date.now()/1000);return original.call(this);};
 const {world,registry}=await import('../src/main.ts');assert.equal(world.modules.filter(m=>m.name==='warlords').length,1);
 for(const cmd of [14241,14242,14243,14244,14245,14246,14247,14248,14249,14253,14254])assert.ok(registry.has(cmd));
 for(const cmd of [14240,14250,14251,14252,14271])assert.equal(registry.has(cmd),false);
}
