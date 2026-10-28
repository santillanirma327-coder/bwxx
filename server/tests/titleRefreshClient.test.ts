import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import patch from '../../tools/patch_title_refresh_client.js';

test('title refresh patch rejects unknown input before editing any asset', () => {
  assert.throws(() => patch.apply('missing class'), /Missing original/);
  assert.throws(() => patch.apply('var ChangeLookUi=function(){};__reflect(ChangeLookUi.prototype)'), /Unexpected original/);
});

test('title refresh patch is byte-idempotent on the actual native client', () => {
  const source = readFileSync(new URL('../../client/js/main.min_e2686cb9.js', import.meta.url), 'utf8');
  const once = patch.apply(source);
  assert.equal(patch.apply(once), once);
});

for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const start = source.indexOf('var ChangeLookUi='), end = source.indexOf('__reflect(ChangeLookUi.prototype', start), section = source.slice(start, end);
  const marker = '.prototype.scmd12211Handler=', at = section.indexOf(marker) + marker.length, stop = section.indexOf(',e.prototype.', at);
  assert.ok(start >= 0 && end > start && at >= marker.length && stop > at);
  const method = section.slice(at, stop);
  function fixture() {
    const rows: any[] = [], config = [3000001, 3000002, 3000003].map(id => ({id}));
    let owned = new Set<number>();
    const collection = {get length() {return rows.length;}, replaceItemAt(value: any, i: number) {rows[i] = value;}, addItem(value: any) {rows.push(value);}, removeAll() {rows.length = 0;}};
    const view = {title_listCollection: collection, noTitleLab: {visible: false, $setVisible(value: boolean) {this.visible = value;}},
      m_curModel: {getTitleList: () => config, getTitleDataById: (id: number) => owned.has(id) ? {id} : undefined}};
    const handler = vm.runInNewContext('(' + method + ')', {CommonUtils: {compareUp: (key: string) => (a: any, b: any) => a[key] - b[key]}});
    return {rows, view, call(ids: number[]) {owned = new Set(ids); handler.call(view, {});}};
  }
  test(file + ': revoked third title is removed rather than retained as an empty renderer', () => {
    const f = fixture(); f.call([3000001, 3000002, 3000003]); f.call([3000001, 3000002]);
    assert.equal(f.rows.length, 2); assert.deepEqual(f.rows.map(r => r[0]?.id), [3000001, 3000002]);
  });
  test(file + ': losing every title clears all rows and shows the original empty hint', () => {
    const f = fixture(); f.call([3000001, 3000002, 3000003]); f.call([]);
    assert.equal(f.rows.length, 0); assert.equal(f.view.noTitleLab.visible, true);
  });
  test(file + ': repeated responses and regrowth use only the latest authoritative owned set', () => {
    const f = fixture(); f.call([3000001, 3000002, 3000003]); f.call([]); f.call([3000001, 3000003]); f.call([3000001, 3000003]);
    assert.equal(f.rows.length, 2); assert.deepEqual(f.rows.map(r => r[0]?.id), [3000001, 3000003]); assert.equal(f.view.noTitleLab.visible, false);
  });
}
