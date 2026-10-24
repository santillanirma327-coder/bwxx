import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

for (const file of ['../client/js/main.min_e2686cb9.js', 'data/acceptance-client/js/main.min_e2686cb9.js']) {
  test(`${file}: an initialized achievement page accepts every native complete-list refresh`, () => {
    const source = readFileSync(file, 'utf8');
    const block = source.slice(source.indexOf('var AcvPage='), source.indexOf('__reflect(AcvPage.prototype'));
    const start = block.indexOf('e.prototype.upBsInfo=function('), end = block.indexOf(',e.prototype.', start + 1);
    assert.ok(start >= 0 && end > start);
    const refresh = vm.runInNewContext('(' + block.slice(start + 'e.prototype.upBsInfo='.length, end) + ')');
    const page = { m_isInit: true, itemCltn: { source: [{ achieveId: 1601, curValue: 19, state: 1 }] } };
    let disposed = 0;
    const rows = [{ achieveId: 1601, curValue: 20, state: 2 }, { achieveId: 3401, curValue: 100, state: 2 }];
    refresh.call(page, { getDataArray: () => [rows], destroy() { disposed++; } });
    assert.deepEqual(page.itemCltn.source, rows); assert.equal(disposed, 1);
    refresh.call(page, { getDataArray: () => [[]], destroy() { disposed++; } });
    assert.deepEqual(page.itemCltn.source, []); assert.equal(disposed, 2);
  });
}
