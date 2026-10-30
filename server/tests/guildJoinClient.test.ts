import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import patch from '../../tools/patch_guild_join_client.js';
for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source = readFileSync(file, 'utf8'), a = source.indexOf('var GdJoinSetUi='), b = source.indexOf('__reflect(GdJoinSetUi.prototype', a), section = source.slice(a, b);
  const method = (name: string, next: string, globals: any) => {
    const token = 'e.prototype.' + name + '=', x = section.indexOf(token) + token.length, y = section.indexOf(next, x);
    assert.ok(a >= 0 && b > a && x >= token.length && y > x); return vm.runInNewContext('(' + section.slice(x, y) + ')', globals);
  };
  test(file + ': current identity renders native mode and closes settings immediately when management permission is lost', () => {
    const set = method('setData', ',e}', { GuildConst: { Positions: { Member: 10 } }, CommonUtils: { setComponentGray() {} }, StringUtil: { format: (s: string, v: any) => s.replace('[0]', v) } });
    let closed = 0; const view: any = { cp3: {}, cp4: {}, cp5: {}, cp6: {}, cp7: {}, cp8: {}, gLang: (id: string) => id, onHide() { closed++; } };
    set.call(view, { getDataArray: () => [{ post: 100, join_type: 2, join_lev: 20 }] }); assert.equal(view._vFlag, 2); assert.equal(view.curLevel, 20); assert.equal(view.cp6.text, '20级');
    set.call(view, { getDataArray: () => [{ post: 80, join_type: 1, join_lev: 10 }] }); assert.equal(view._vFlag, 1); assert.equal(view.curLevel, 10);
    set.call(view, { getDataArray: () => [{ post: 10, join_type: 1, join_lev: 10 }] }); set.call(view, { getDataArray: () => [] }); assert.equal(closed, 2);
  });
}
test('guild settings patch is bounded, repeatable and refuses an unrecognized client', () => {
  const source = readFileSync('../client/js/main.min_e2686cb9.js', 'utf8'); assert.equal(patch.apply(source), source);
  assert.throws(() => patch.apply(''), /Missing original/);
  assert.throws(() => patch.apply(source.replace('var i=e.join_lev;this._vFlag=', 'var i=0;this._vFlag=')), /Unexpected original/);
});
