/** Isolated mirror acceptance through default modules and explicit startup configuration. */
import assert from 'node:assert/strict';import path from 'node:path';
import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.DUAN_MIRROR_ACCEPTANCE,'1');const cfg=loadConfig();assert.equal(cfg.httpPort,21400);assert.equal(cfg.wsPort,21401);
assert.deepEqual(cfg.duanMirrorEvent,{id:'isolated-editor',start:cfg.openTime,end:cfg.openTime+86400});
const isolated=path.resolve(SERVER_ROOT,'data/runtime-verification/duan-mirror-native');
for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep));
const {world,registry}=await import('../src/main.ts');
if(process.env.DUAN_MIRROR_AFTER_END==='1')world.timeOffset=cfg.openTime+86400+10-world.now();
if(process.env.DUAN_MIRROR_CLOCK_BACK==='1'){assert.equal(process.env.DUAN_MIRROR_CLOCK,'1');assert.notEqual(process.env.DUAN_MIRROR_AFTER_END,'1');world.timeOffset=cfg.openTime+3600-world.now();}
for(const name of ['kfLol','duanOrder','kfLolMirror'])assert.equal(world.modules.filter(module=>module.name===name).length,1);
for(const cmd of [14301,14302,14318,14326,14327,14331])assert.ok(registry.has(cmd),'Default mirror handler must exist');
