import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AchieveModule } from '../src/game/modules/achieve.ts';
import { getWallet } from '../src/game/services/wallet.ts';
import { addItem, getBag } from '../src/game/services/item.ts';
import { resourceLabelOfItem, labelToAttr } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config'), MAX = 0xffffffff;
const rows = data.records<any>('achieve_data', 'achieve');

for (const row of rows) for (const reward of Object.values<any>(row.award)) {
  test(`achievement ${row.id}/${reward.base_id}: final limit refuses whole original award, then retries exactly once`, t => {
    const f = fixture(t, row.id), label = resourceLabelOfItem(reward.base_id);
    const set = (n: number) => {
      if (label) { getWallet(f.p).res[labelToAttr(label)!] = n; f.p.markDirty('wallet'); }
      else {
        const existing = getBag(f.p).items.find(i => i.base_id === reward.base_id);
        if (existing) { existing.num = n; f.p.markDirty('bag'); }
        else addItem(f.p, reward.base_id, n, reward.bind);
      }
    };
    const total = Object.values<any>(row.award).filter(d => d.base_id === reward.base_id).reduce((n, d) => n + d.num, 0);
    set(MAX - total + 1); assert.ok(f.p.flush(true)); f.p.set('unrelated', { pending: 8 }); failClean(f);
    set(MAX - total); const expected = balance(f.p);
    for (const d of Object.values<any>(row.award)) {
      const label = resourceLabelOfItem(d.base_id), key = label ? 'asset:' + labelToAttr(label) : 'item:' + d.base_id;
      expected[key] = (expected[key] ?? 0) + d.num;
    }
    assert.equal(f.call().res, 1); assert.deepEqual(balance(f.p), expected);
    assert.equal(f.repo.loadModule<any>(f.p.rid, 'achieve', undefined).entries[row.id].status, 2);
    assert.deepEqual(f.p.read<any>('achieve').metadata, { keep: 'claims' });
    assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), { pending: 8 });
    f.cold(); failClean(f);
  });
}

for (const key of ['wallet', 'bag'] as const) for (const source of ['warm-sql', 'cold-sql', 'pending'] as const)
  for (const bad of ['broken', 'null', 'array', 'negative']) test(`achievement ${source} ${key}/${bad} cannot be masked or overwritten`, t => {
    const f = fixture(t, 101);
    const value = bad === 'broken' ? '{broken' : bad === 'null' ? null : bad === 'array' ? [] :
      key === 'wallet' ? { res: { '-3': -1 } } : { items: [{ id: 1, base_id: 1000070, num: -1 }], next_id: 2 };
    if (source === 'pending') f.p.set(key, value);
    else {
      f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', bad === 'broken' ? value : JSON.stringify(value), f.p.rid, key);
      if (source === 'cold-sql') f.cold();
    }
    f.p.set('unrelated', { pending: 9 }); failClean(f);
  });

for (const write of [1, 2, 3]) test(`achievement partial SQL write ${write} restores marker, reward and pending for one full retry`, t => {
  const f = fixture(t, 101); getWallet(f.p).res['-3'] = MAX - 500; f.p.markDirty('wallet'); assert.ok(f.p.flush(true));
  f.p.set('unrelated', { pending: 10 });
  const save = f.repo.saveModule.bind(f.repo); let writes = 0;
  f.repo.saveModule = (...args) => { save(...args); if (++writes === write) throw Error('achievement partial SQL'); };
  failClean(f); assert.equal(writes, write); f.repo.saveModule = save;
  assert.equal(f.call().res, 1); assert.equal(getWallet(f.p).res['-3'], MAX); f.cold(); failClean(f);
});

test('achievement resource aliases share the final wallet limit and experience retains int64', t => {
  const f = fixture(t, 101), row = rows.find(r => r.id === 101), original = row.award;
  row.award = { 0: { type: 'gain', label: 'gold', num: 1 }, 1: { type: 'gain', label: 'item', base_id: 2, num: 1 },
    2: { type: 'gain', label: 'exp', num: 5 } };
  try {
    getWallet(f.p).res['-3'] = MAX - 1; getWallet(f.p).res['-1'] = MAX; f.p.markDirty('wallet'); assert.ok(f.p.flush(true)); failClean(f);
    getWallet(f.p).res['-3'] = MAX - 2; f.p.markDirty('wallet'); assert.equal(f.call().res, 1);
    assert.equal(getWallet(f.p).res['-3'], MAX); assert.equal(getWallet(f.p).res['-1'], MAX + 5);
  } finally { row.award = original; }
});

test('achievement unchanged high legacy resources and metadata remain valid', t => {
  const f = fixture(t, 101); getWallet(f.p).res['-2'] = MAX + 1; getWallet(f.p).res['-1'] = Number.MAX_SAFE_INTEGER;
  f.p.markDirty('wallet'); assert.equal(f.call().res, 1);
  assert.equal(getWallet(f.p).res['-2'], MAX + 1); assert.equal(getWallet(f.p).res['-1'], Number.MAX_SAFE_INTEGER);
  assert.deepEqual(f.p.read<any>('wallet').metadata, { keep: 'wallet' }); f.cold(); failClean(f);
});

function balance(p: Player) {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(getWallet(p).res)) out['asset:' + key] = value;
  for (const item of getBag(p).items) out['item:' + item.base_id] = (out['item:' + item.base_id] ?? 0) + item.num;
  return out;
}
function snapshot(f: ReturnType<typeof fixture>) {
  return structuredClone({ sql: f.db.all('SELECT * FROM role_module ORDER BY module'), roles: f.db.all('SELECT * FROM role'),
    row: f.p.row, dirty: f.p.dirtyCount, cache: (f.p as any).cache });
}
function failClean(f: ReturnType<typeof fixture>) {
  const before = snapshot(f); assert.equal(f.call().res, 0); assert.deepEqual(snapshot(f), before);
  assert.deepEqual(f.packets.map(p => p.cmd), [12503]);
}
function fixture(t: TestContext, id: number) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'achieve-bounds', zoneId: 1 });
  let p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就奖励', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
  p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); p.set('formation', { pos: {} });
  p.set('achieve', { entries: {}, snapshot_version: 3, metadata: { keep: 'claims' } });
  p.set('wallet', { res: {}, metadata: { keep: 'wallet' } }); p.set('bag', { items: [], next_id: 1000, metadata: { keep: 'bag' } });
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000, log: { info() {}, error() {}, warn() {} }, getOnline: () => session };
  const session: any = { player: p, world, send: (cmd: number, payload: any) => packets.push({ cmd, payload: structuredClone(payload) }) };
  const module = new AchieveModule(); module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  module.pushList({ world, session } as any);
  const save = p.read<any>('achieve')!; save.entries[id] = { progress: rows.find(r => r.id === id).client_value, status: 1 };
  p.markDirty('achieve'); assert.ok(p.flush(true)); packets.length = 0;
  return { db, repo, packets, get p() { return p; },
    call() { packets.length = 0; handlers.get(12503)({ cmd: 12503, data: { id }, world, session }); return packets.find(r => r.cmd === 12503)!.payload; },
    cold() { p = new Player(repo, repo.getRole(p.rid)!); session.player = p; }
  };
}
