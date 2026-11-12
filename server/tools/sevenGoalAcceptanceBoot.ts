/** Isolated default-chain native acceptance; never inject modules or touch formal ports/files. */
import assert from 'node:assert/strict';import path from 'node:path';
import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.SEVEN_GOAL_NATIVE,'1');const cfg=loadConfig();
assert.equal(cfg.httpPort,21410);assert.equal(cfg.wsPort,21411);
const isolated=path.resolve(SERVER_ROOT,'data/runtime-verification/seven-goal-native');
for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep));
const {world,registry}=await import('../src/main.ts');
if(process.env.SEVEN_GOAL_AFTER_END==='1')world.timeOffset=Number(process.env.SEVEN_GOAL_ANCHOR)+9*86400-world.now();
if(process.env.SEVEN_GOAL_CLOCK_BACK==='1')world.timeOffset=Number(process.env.SEVEN_GOAL_ANCHOR)-world.now();
assert.equal(world.modules.filter(m=>m.name==='sevenGoal').length,1);
for(const cmd of [30901,30904,30905,30906])assert.ok(registry.has(cmd));
for(const cmd of [30902,30903])assert.equal(registry.has(cmd),false);
