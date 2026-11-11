/** Isolated mirror-editor acceptance. No public activity registration or shared143xx match routing. */
import assert from 'node:assert/strict';import path from 'node:path';
import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
import {DuanMirrorModule} from '../src/game/modules/duanMirror.ts';
import {configureMirrorOccurrence} from '../src/game/services/duanMirrorState.ts';
import {DuanModule} from '../src/game/modules/duan.ts';
assert.equal(process.env.DUAN_MIRROR_ACCEPTANCE,'1');const cfg=loadConfig();assert.equal(cfg.httpPort,21400);assert.equal(cfg.wsPort,21401);
const isolated=path.resolve(SERVER_ROOT,'data/runtime-verification/duan-mirror-native');
for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep));
const {world,registry}=await import('../src/main.ts');
if(process.env.DUAN_MIRROR_AFTER_END==='1')world.timeOffset=cfg.openTime+86400+10-world.now();
if(process.env.DUAN_MIRROR_CLOCK_BACK==='1'){assert.equal(process.env.DUAN_MIRROR_CLOCK,'1');assert.notEqual(process.env.DUAN_MIRROR_AFTER_END,'1');world.timeOffset=cfg.openTime+3600-world.now();}
configureMirrorOccurrence(world,{id:'isolated-editor',start:cfg.openTime,end:cfg.openTime+86400});
const module=new DuanMirrorModule();world.modules.push(module);
module.register({on(cmd,handler){assert.ok(!registry.has(cmd),'Mirror handlers must have one owner');registry.set(cmd,ctx=>handler({...ctx,world}));}});
const competition=new DuanModule();world.modules.push(competition);
competition.register({on(cmd,handler){assert.ok(!registry.has(cmd),'Shared143xx handlers must have one owner');registry.set(cmd,ctx=>handler({...ctx,world}));}});
