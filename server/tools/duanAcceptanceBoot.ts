/** Isolated native acceptance only. Refuse before importing the listener/DB-owning entry point. */
import assert from 'node:assert/strict';import path from 'node:path';
import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.DUAN_NATIVE_ACCEPTANCE,'1');const cfg=loadConfig(),king=process.env.DUAN_NATIVE_KING==='1',first=process.env.DUAN_NATIVE_FIRST==='1',season=process.env.DUAN_NATIVE_SEASON==='1';
assert.equal(cfg.httpPort,king?21370:season?21390:first?21380:21360);assert.equal(cfg.wsPort,cfg.httpPort+1);
const isolated=path.resolve(SERVER_ROOT,'data/runtime-verification/'+(king?'duan-native-king':season?'duan-native-season':first?'duan-native-first':'duan-native'));
for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep),'Duan native files must be isolated');
const {world,registry}=await import('../src/main.ts');
if(season&&process.env.DUAN_NATIVE_SEASON_END==='1')world.timeOffset=cfg.openTime+21*86400+10-world.now();
for(const name of ['kfLol','duanOrder','kfLolMirror'])assert.equal(world.modules.filter(module=>module.name===name).length,1);
for(const cmd of [14301,14302,14318,14326,19158,19160])assert.ok(registry.has(cmd),'Default ranked handler must exist');
