import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

test('native multi-hit damage distributes negative wire totals without over-damage or positive final chunks', () => {
  const source = fs.readFileSync(new URL('../../client/js/main.min_e2686cb9.js', import.meta.url), 'utf8');
  const start = source.indexOf('v==FightConst.EFrameType.almost?U=');
  const end = source.indexOf(',2==A&&0>U?', start);
  assert.ok(start >= 0 && end > start);
  const expression = source.slice(start, end);
  for (const type of [1, 2]) for (const count of [1, 2, 3, 5]) for (const total of [-1, -2, -7, -10001, -1000000]) {
    const context = vm.createContext({ FightConst: { EFrameType: { almost: 1, maxLast: 2 } },
      v: type, _: count, x: total, y: { param: 60 }, U: 0, f: 1 });
    let sum = 0;
    for (let frame = 1; frame <= count; frame++) {
      context.f = frame; vm.runInContext(expression, context);
      assert.ok(context.U <= 0, `negative damage became positive: ${total}/${count}`);
      sum += context.U;
    }
    assert.equal(sum, total, `native animation changed wire damage: ${type}/${count}/${total}`);
  }
});
