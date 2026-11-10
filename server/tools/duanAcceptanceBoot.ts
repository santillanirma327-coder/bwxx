/** Isolated native acceptance only. Refuse before importing the listener/DB-owning entry point. */
import assert from 'node:assert/strict';import path from 'node:path';
import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
import {Session} from '../src/game/session.ts';
import {DuanModule} from '../src/game/modules/duan.ts';import {DuanOrderModule} from '../src/game/modules/duanOrder.ts';
import {refreshDungeonDayIfNeeded} from '../src/game/services/dungeonState.ts';
assert.equal(process.env.DUAN_NATIVE_ACCEPTANCE,'1');const cfg=loadConfig(),king=process.env.DUAN_NATIVE_KING==='1',first=process.env.DUAN_NATIVE_FIRST==='1';
assert.equal(cfg.httpPort,king?21370:first?21380:21360);assert.equal(cfg.wsPort,king?21371:first?21381:21361);
const isolated=path.resolve(SERVER_ROOT,'data/runtime-verification/'+(king?'duan-native-king':first?'duan-native-first':'duan-native'));
for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep),'Duan native files must be isolated');
const send=Session.prototype.send;
Session.prototype.send=function(cmd,data={}){return send.call(this,cmd,cmd===12067?{...data,kfdan_status:1}:data);};
const {world,registry}=await import('../src/main.ts');
for(const module of [new DuanModule(),new DuanOrderModule()]){
 world.modules.push(module);
 module.register({on(cmd,handler){assert.ok(!registry.has(cmd),'Duan native handler must be unique');registry.set(cmd,gctx=>{
  const session=gctx.session as Session;if(!session.acceptsCommands)return;
  if(session.player)refreshDungeonDayIfNeeded(session.player,world.now());
  return handler({...gctx,session,world,reply:(id,data)=>gctx.reply(id,data)});
 });}});
}
