import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { SiegeModule, getSiegeSave } from '../src/game/modules/siege.ts';

test('GM order advancement uses the same injected player clock and cannot reset another month before adding ten levels', () => {
  const db = new Db(':memory:');
  try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: 'siege-gm-clock', zoneId: 1 });
    const now = Date.parse('2000-01-15T10:00:00+08:00') / 1000;
    const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'GmClock', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }), () => now);
    const saved = getSiegeSave(player, now);
    saved.order.lev = 3; saved.order.exp = 200;
    player.markDirty('siege'); assert.equal(player.flush(true), true);
    const month = saved.order.month_key;
    assert.match(SiegeModule.gmAdvanceOrder(player), /直升 10/);
    assert.equal(saved.order.lev, 13); assert.equal(saved.order.exp, 200);
    assert.equal(saved.order.month_key, month); assert.equal(saved.order.is_adv, 1);
    assert.equal(player.flush(true), true);
    const fresh = new Player(repo, repo.getRole(player.rid)!, () => now), restored = getSiegeSave(fresh, now);
    assert.equal(restored.order.lev, 13); assert.equal(restored.order.exp, 200);
    assert.match(SiegeModule.gmAdvanceOrder(fresh), /已激活/); assert.equal(restored.order.lev, 13);
  } finally { db.close(); }
});
