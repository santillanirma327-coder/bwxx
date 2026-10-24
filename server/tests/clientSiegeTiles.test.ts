import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

test('native siege map ignores a late tile response after its sprite was recycled for another position', () => {
  const source = fs.readFileSync('../client/js/main.min_e2686cb9.js', 'utf8');
  const siege = source.slice(source.indexOf('var SiegeUi='));
  const start = siege.indexOf('e.prototype.loadTexture=') + 'e.prototype.loadTexture='.length;
  const end = siege.indexOf(',e.prototype.getSrc=', start);
  assert.ok(start > 0 && end > start);
  const retired: unknown[] = [], textures: unknown[] = [];
  const callback = new Function('ResMgr', `return (${siege.slice(start, end)});`)({
    gInst: () => ({ removeGameRemoteRes: (...args: unknown[]) => retired.push(args) }),
  });
  const view = { pathLs: {} }, tile = { preTextureName: 'new.jpg', switchPreTexture: (texture: unknown) => textures.push(texture) };
  callback.call(view, tile, ['new texture', 'new.jpg']);
  callback.call(view, tile, ['late old texture', 'old.jpg']);
  assert.deepEqual(textures, ['new texture']); assert.deepEqual(view.pathLs, { 'new.jpg': tile });
  assert.deepEqual(retired, [['old.jpg', tile]]);
  callback.call(view, null, ['orphan', 'old.jpg']);
  assert.deepEqual(textures, ['new texture']);
});
