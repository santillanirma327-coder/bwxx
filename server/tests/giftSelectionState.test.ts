import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GiftSelectionModule } from '../src/game/modules/giftSelection.ts';
import { addItem, countItem } from '../src/game/services/item.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));

function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db);
  t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'choice-state', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '自选边界', lev: 150, career: 0, sex: 1, realm: 1, gold: 0 });
  let p = new Player(repo, row);
  const box = addItem(p, 2000005, 3);
  p.set('wallet', { res: {}, metadata: { keep: 'wallet' } });
  p.read<any>('bag').metadata = { keep: 'bag' };
  p.flush(true);
  const packets: { cmd: number; payload: any }[] = [];
  const handlers = new Map<number, Function>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1793592000, log: { error() {} } };
  const session: any = { player: p, world, send(cmd: number, payload: any) {
    encodeFrame(cmd, schemas[cmd], payload, { fillDefaults: false });
    packets.push({ cmd, payload: structuredClone(payload) });
  } };
  new GiftSelectionModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (args = { id: box.id, select_id: 100030, num: 1 }) => {
    packets.length = 0;
    handlers.get(17037)!({ cmd: 17037, data: args, world, session });
    return packets.find(packet => packet.cmd === 17037)?.payload;
  };
  const snapshot = () => ({
    sql: db.all('SELECT * FROM role_module ORDER BY module'),
    role: db.all('SELECT * FROM role WHERE rid=?', p.rid),
    row: structuredClone(p.row), dirty: p.dirtyCount,
    cache: structuredClone(['bag', 'wallet', 'unrelated'].map(key => [key, p.peek(key)])),
  });
  return { db, repo, get p() { return p; }, box, packets, call, snapshot,
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; },
  };
}

for (const key of ['bag', 'wallet']) for (const raw of ['{broken', 'null', '[]']) for (const cold of [false, true]) {
  test(`choice refuses corrupt ${key} SQL ${raw}, ${cold ? 'cold' : 'warm'} cache, without any writes`, t => {
    const f = fixture(t);
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, f.p.rid, key);
    if (cold) f.cold();
    f.p.set('unrelated', { pending: 3 });
    const before = f.snapshot();
    assert.equal(f.call()?.res, 0);
    assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(f.packets.map(packet => packet.cmd), [17037]);
  });
}

for (const [key, bad] of [
  ['wallet', { res: { '-3': -1 } }],
  ['wallet', { res: [] }],
  ['bag', { next_id: 1, items: [{ id: 1, base_id: 2000005, num: 3, bind: 1 }] }],
  ['bag', { next_id: 1002, items: [{ id: 1001, base_id: 2000005, num: 3, bind: 1 }, { id: 1001, base_id: 2000005, num: 3, bind: 1 }] }],
] as const) for (const pending of [false, true]) {
  test(`choice preserves invalid ${key} ${JSON.stringify(bad)}, ${pending ? 'pending' : 'SQL'}`, t => {
    const f = fixture(t);
    if (pending) f.p.set(key, structuredClone(bad));
    else f.repo.saveModule(f.p.rid, key, bad);
    const before = f.snapshot();
    assert.equal(f.call()?.res, 0);
    assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(f.packets.map(packet => packet.cmd), [17037]);
  });
}

test('refused choice keeps valid pending inventory and unrelated progress unsaved', t => {
  const f = fixture(t);
  addItem(f.p, 1000050, 2);
  f.p.set('unrelated', { pending: 4 });
  const before = f.snapshot();
  assert.equal(f.call({ id: f.box.id, select_id: 2, num: 1 })?.res, 0);
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual(f.packets.map(packet => packet.cmd), [17037]);
});

test('valid pending choice stock and complete metadata survive successful durable redemption', t => {
  const f = fixture(t);
  addItem(f.p, 2000005, 2);
  f.p.read<any>('bag').metadata.extra = { pending: true };
  f.p.set('unrelated', { pending: 5 });
  assert.equal(f.call({ id: f.box.id, select_id: 100030, num: 4 })?.res, 1);
  assert.equal(countItem(f.p, 2000005), 1);
  assert.equal(countItem(f.p, 100030), 200);
  const cold = new Player(f.repo, f.repo.getRole(f.p.rid)!);
  for (const key of ['bag', 'wallet', 'unrelated']) assert.deepEqual(cold.read(key), f.p.read(key));
  assert.deepEqual(cold.read<any>('bag').metadata, { keep: 'bag', extra: { pending: true } });
  assert.deepEqual(cold.read<any>('wallet').metadata, { keep: 'wallet' });
});

test('partial choice save failure preserves all SQL, row and pending state for an exact retry', t => {
  const f = fixture(t);
  f.p.set('unrelated', { pending: 6 });
  const before = f.snapshot(), save = f.repo.saveModule.bind(f.repo);
  let writes = 0;
  f.repo.saveModule = (...args) => { save(...args); if (++writes === 2) throw Error('partial choice SQL write'); };
  assert.equal(f.call()?.res, 0);
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual(f.packets.map(packet => packet.cmd), [17037]);
  f.repo.saveModule = save;
  assert.equal(f.call()?.res, 1);
  assert.equal(countItem(f.p, 100030), 50);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 6 });
});
