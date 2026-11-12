/** Actual default main; isolated paths and ports only, no module injection. */
import assert from 'node:assert/strict';import path from 'node:path';
import {loadConfig,SERVER_ROOT} from '../src/core/config.ts';
assert.equal(process.env.VIDEO_GALLERY_NATIVE,'1');const cfg=loadConfig();assert.equal(cfg.httpPort,21420);assert.equal(cfg.wsPort,21421);
const isolated=path.resolve(SERVER_ROOT,'data/runtime-verification/video-gallery-native');
for(const file of [cfg.dbFile,cfg.logDir,cfg.gameOverrideRoot])assert.ok(path.resolve(file).startsWith(isolated+path.sep));
const {world,registry}=await import('../src/main.ts');assert.equal(world.modules.filter(m=>m.name==='videoGallery').length,1);
if(process.env.VIDEO_GALLERY_AFTER_SEASON==='1'){
  const {duanWindow}=await import('../src/game/services/duanRules.ts');world.timeOffset=duanWindow(cfg.openTime,world.now()).end+1-world.now();
}
for(const cmd of [14040,14041,14042,14043,14044,14045,14046])assert.ok(registry.has(cmd));
