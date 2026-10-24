import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { RES_ATTR, RES_ITEM_BASE_ID, labelToAttr, resourceLabelOfItem } from '../src/game/services/attrs.ts';
import { grantByDesc, costByDesc, canAfford, labelItemId, pushGainPopup } from '../src/game/services/rewards.ts';
import { countItem } from '../src/game/services/item.ts';
import { getRes, getWallet } from '../src/game/services/wallet.ts';
import { gainDisplay, grantPairs, newGrantAcc } from '../src/game/modules/activity/util.ts';

const assets = JSON.parse(fs.readFileSync('data/config/config/assets_data.json', 'utf8')).type;
const items = JSON.parse(fs.readFileSync('data/config/config/item_data.json', 'utf8')).get_data;
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'resource-items', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Resources', lev: 160, career: 0, sex: 1, realm: 0, gold: 0 });
  return { db, repo, player: new Player(repo, row) };
}

test('wallet item and reward-display IDs agree with BWXX assets_data rather than absolute attribute IDs', () => {
  for (const [id, label] of Object.entries(RES_ITEM_BASE_ID)) {
    assert.equal(assets[label]?.item_id, Number(id), label); assert.equal(items[id].group, 17, label);
    if (labelToAttr(label) === undefined) continue;
    assert.equal(labelItemId(label), Number(id)); assert.equal(labelItemId(labelToAttr(label)!), Number(id));
    assert.deepEqual(gainDisplay({ '0': { type: 'gain', label, num: 3 } }), [{ base_id: Number(id), num: 3 }]);
  }
  for (const id of [45, 46, 47, 48, 49, 53, 54, 78, 80, 81, 82, 83, 91, 92]) assert.equal(resourceLabelOfItem(id), undefined);
});

test('every supported resource award and payment uses its matching wallet and native reward icon', () => {
  const f = fixture(); try {
    for (const [label, cfg] of Object.entries(assets) as [string, any][]) {
      const attr = labelToAttr(label); if (attr === undefined || !resourceLabelOfItem(cfg.item_id)) continue;
      const before = getRes(f.player, attr), got = grantByDesc(f.player, { type: 'gain', label: 'item', base_id: cfg.item_id, num: 9 });
      assert.equal(getRes(f.player, attr), before + 9, label); assert.equal(countItem(f.player, cfg.item_id), 0);
      assert.deepEqual(got.assets, [{ label, num: 9 }]);
      const packets: any[] = []; pushGainPopup({ send: (cmd, data) => packets.push({ cmd, data }) }, got);
      assert.deepEqual(packets[0].data.list, [{ base_id: cfg.item_id, num: 9 }]);
      const loss = [{ type: 'loss', label, num: 4 }, { type: 'loss', label: 'item', base_id: cfg.item_id, num: 5 }];
      assert.equal(canAfford(f.player, loss).ok, true); assert.equal(costByDesc(f.player, loss), true);
      assert.equal(getRes(f.player, attr), before);
    }
    f.player.flush(true); assert.deepEqual(getWallet(new Player(f.repo, f.repo.getRole(f.player.rid)!)), getWallet(f.player));
  } finally { f.db.close(); }
});

test('secret points and jade are independent while exchange tokens, eye, trigrams and migration orders remain items', () => {
  const f = fixture(); try {
    grantByDesc(f.player, { type: 'gain', label: 'item', base_id: 55, num: 100 });
    grantPairs(f.player, [{ base_id: 18, num: 45 }], newGrantAcc());
    assert.equal(getRes(f.player, RES_ATTR.attr_assets_secret), 100); assert.equal(getRes(f.player, RES_ATTR.jade), 45);
    assert.equal(costByDesc(f.player, { type: 'loss', label: 'item', base_id: 55, num: 50 }), true);
    assert.equal(getRes(f.player, RES_ATTR.attr_assets_secret), 50); assert.equal(getRes(f.player, RES_ATTR.jade), 45);
    for (const base_id of [53, 54, 78, 80, 81, 82, 83]) {
      grantByDesc(f.player, { type: 'gain', label: 'item', base_id, num: 3 }); assert.equal(countItem(f.player, base_id), 3);
      assert.equal(costByDesc(f.player, { type: 'loss', label: 'item', base_id, num: 2 }), true); assert.equal(countItem(f.player, base_id), 1);
    }
    assert.equal(getRes(f.player, RES_ATTR.artifact_soul), 0); assert.equal(getRes(f.player, RES_ATTR.strategy), 0);
    assert.equal(getRes(f.player, RES_ATTR.honour), 0); assert.equal(getRes(f.player, RES_ATTR.attr_assets_ancient_iron), 0);
    assert.equal(getRes(f.player, RES_ATTR.attr_assets_cloth), 0); assert.equal(getRes(f.player, RES_ATTR.reputation), 0);
  } finally { f.db.close(); }
});
