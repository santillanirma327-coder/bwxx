import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const atlas = JSON.parse(readFileSync('../resources-merged/assets/8ce1a4fc.json', 'utf8'));
const png = readFileSync('../resources-merged/assets/8a8c5020.png');
const texture = { textureWidth: png.readUInt32BE(16), textureHeight: png.readUInt32BE(20) };
const url = 'effect/ui/1000349.json';
for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source = readFileSync(file, 'utf8');
  const block = source.slice(source.indexOf('var McMgr='), source.indexOf('__reflect(McMgr.prototype'));
  const removed: string[] = [];
  const factories: unknown[][] = [];
  const context = { ResMgr: { gInst: () => ({ removeGameRemoteRes: (url: string) => removed.push(url) }) },
    egret: { MovieClipDataFactory: function(data: unknown, image: unknown) { factories.push([data, image]); } } };
  function method(name: string): Function {
    const anchor = 't.prototype.' + name + '=';
    const start = block.indexOf(anchor), end = block.indexOf(',t.prototype.', start + anchor.length);
    assert.ok(start >= 0 && end > start, name);
    return vm.runInNewContext('(' + block.slice(start + anchor.length, end) + ')', context);
  }
  const valid = method('isItemDecorationAtlasValid');
  test(`${file}: real mismatched decoration is rejected and restored geometry is accepted`, () => {
    assert.deepEqual(texture, { textureWidth: 414, textureHeight: 834 });
    assert.equal(valid(url, atlas, texture), false);
    assert.equal(valid(url, atlas, { textureWidth: 909, textureHeight: 879 }), true);
    const edge = { res: { frame: { x: 0, y: 0, w: 414, h: 834 } } };
    assert.equal(valid(url + '?version=1', edge, texture), true);
    for (const frame of [null, { x: -1, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 415, h: 1 },
      { x: 0, y: 834, w: 1, h: 1 }, { x: 0, y: 0, w: 0, h: 1 }, { x: 0, y: 0, w: NaN, h: 1 }]) {
      assert.equal(valid(url, { res: { frame } }, texture), false);
    }
    assert.equal(valid(url, { res: {} }, texture), false);
    assert.equal(valid(url, atlas, { textureWidth: 0, textureHeight: 834 }), false);
    // The guard does not change other UI, hero, or battle animation loading.
    for (const other of ['effect/ui/1000348.json', 'model/1000349.json', 'effect/skill/1000349.json']) {
      assert.equal(valid(other, null, null), true);
    }
  });
  for (const first of ['data', 'texture']) {
    test(`${file}: ${first} first releases both corrupt resources and every shared pending renderer once`, () => {
      removed.length = 0;
      const calls: unknown[][] = [], recycled: unknown[] = [];
      const pending = () => ({ resUrls: { dataUrl: url, texUrl: 'effect/ui/1000349.png' }, callback: (...args: unknown[]) => calls.push(args) });
      const a = pending(), b = pending(), unrelated = { resUrls: { dataUrl: 'effect/ui/1000348.json' } };
      const manager: any = { m_loadMcInfo: { 1: a, 2: b, 3: unrelated }, isItemDecorationAtlasValid: valid,
        checkFileDown: method('checkFileDown'), recycleUrlMc: (r: unknown) => recycled.push(r),
        addToMcFactoryCache: () => assert.fail('corrupt atlas must not enter the factory cache'),
        execFinishLoadMc: () => assert.fail('corrupt atlas must not produce a movie clip') };
      const resources = first === 'data' ? [[atlas, url], [texture, a.resUrls.texUrl]] : [[texture, a.resUrls.texUrl], [atlas, url]];
      manager.checkFileDown(1, ...resources[0]); assert.equal(calls.length, 0);
      manager.checkFileDown(1, ...resources[1]);
      assert.deepEqual(calls, [[], []]); assert.deepEqual(recycled, [a, b]);
      assert.deepEqual(removed, [url, a.resUrls.texUrl]);
      assert.deepEqual(Object.keys(manager.m_loadMcInfo), ['3']);
      // A cancelled/late duplicate completion does not invoke recycled callbacks.
      manager.checkFileDown(1, atlas, url); assert.equal(calls.length, 2);
    });
  }
  test(`${file}: a restored gold atlas uses the normal factory and shared renderer completion path`, () => {
    removed.length=0;factories.length=0;const completed: unknown[]=[];let cached: unknown;
    const a={resUrls:{dataUrl:url,texUrl:'effect/ui/1000349.png'},isLoading:true},
      b={resUrls:{dataUrl:url,texUrl:'effect/ui/1000349.png'}};
    const manager:any={m_loadMcInfo:{1:a,2:b},isItemDecorationAtlasValid:valid,checkFileDown:method('checkFileDown'),
      addToMcFactoryCache:(key:string,factory:unknown)=>{assert.equal(key,url);cached=factory;},
      execFinishLoadMc:(request:unknown)=>{assert.ok(cached);completed.push(request);}};
    const restored={textureWidth:909,textureHeight:879};
    manager.checkFileDown(1,restored,a.resUrls.texUrl);manager.checkFileDown(1,atlas,url);
    assert.deepEqual(factories,[[atlas,restored]]);assert.deepEqual(completed,[a,b]);
    assert.deepEqual(Object.keys(manager.m_loadMcInfo),[]);assert.deepEqual(removed,[]);assert.equal(a.isLoading,false);
  });
}
