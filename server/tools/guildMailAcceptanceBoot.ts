/** Isolated real default main, with explicitly prepared local test actors. No synthetic mail or quota. */
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.GUILD_MAIL_NATIVE,'1');const cfg=loadConfig(),isolated=path.join(SERVER_ROOT,'data/runtime-verification/guild-mail-native');
assert.equal(cfg.httpPort,21440);assert.equal(cfg.wsPort,21441);for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep));
if(process.argv.includes('--prepare')){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/services/heroState.ts'),{GameData}=await import('../src/data/configLoader.ts');
 const db=new Db(cfg.dbFile),repo=new Repo(db),data=new GameData(cfg.configDir),now=Math.floor(Date.now()/1000);assert.equal(repo.allRoles(1).length,0);const members:Record<string,any>={};
 const roles=[0,1,2,3].map(i=>{const account='guild_mail_native_'+i+'_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['邮件团长','邮件副团','离线收件人','旁观角色'][i],lev:200,career:1,sex:1,realm:1,gold:0}));
  if(i<3){p.updateRole({guild_id:8201,guild_name:'原生邮件军团',guild_job:2-i});members[p.rid]={rid:p.rid,post:2-i,value:0,dailyValue:0,enterTime:now,lastLogin:now};}
  p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':1000}});p.set('bag',{next_id:1,items:[]});
  const tiers=data.records<any>('welfare_data','4');p.set('olGift',{loginTime:now,lastTick:now,onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));return{account,rid:p.rid,name:p.name};});
 repo.saveGuild({id:8201,name:'原生邮件军团',lev:1,exp:0,board:'军团邮件原生验收',banner:'',flagId:1,joinType:1,joinLev:18,leaderId:roles[0].rid,createTime:now-10,members,applies:[],skills:{},logs:[]});
 fs.writeFileSync(path.join(path.dirname(cfg.dbFile),'fixture.json'),JSON.stringify({roles,createdAt:now-10})+'\n');db.close();
}else{
 const {registry}=await import('../src/main.ts');assert.ok(registry.has(18048));
}
