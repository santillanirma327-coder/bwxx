import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Db} from '../src/db/db.ts';
import {Repo} from '../src/db/repo.ts';
import {Player} from '../src/game/player.ts';
import {GameData} from '../src/data/configLoader.ts';
import {DailyTaskModule} from '../src/game/modules/dailyTask.ts';
import {getWallet} from '../src/game/services/wallet.ts';
import {addItem, getBag} from '../src/game/services/item.ts';
import {resourceLabelOfItem, labelToAttr, RES_ATTR} from '../src/game/services/attrs.ts';
import {WORLD_DEPS} from '../tools/testEnv.ts';

const data = new GameData('data/config'), MAX = 0xffffffff;
type Kind = 'task' | 'box';
const cases = (['task', 'box'] as const).flatMap(kind =>
  data.records<any>('daily_task_data', kind === 'task' ? 'daily_task' : 'task_preview').flatMap(row =>
    Object.values<any>(row.award).filter(d => d.base_id !== 19).map(reward => ({kind, id: row.task_id ?? row.id, reward}))));

for (const {kind, id, reward} of cases) test(`${kind} ${id}/${reward.base_id}: overflow preserves claim and full award retries exactly at limit`, t => {
  const f = fixture(t, kind, id), label = resourceLabelOfItem(reward.base_id);
  const set = (n: number) => {
    if (label) { getWallet(f.p).res[labelToAttr(label)!] = n; f.p.markDirty('wallet'); }
    else { const it = getBag(f.p).items.find(i => i.base_id === reward.base_id); if (it) { it.num = n; f.p.markDirty('bag'); } else addItem(f.p, reward.base_id, n, 1); }
  };
  set(MAX - reward.num + 1); assert.ok(f.p.flush(true)); f.p.set('unrelated', {pending: 43});
  failClean(f);
  set(MAX - reward.num);
  const before = balance(f.p), expected = {...before};
  for (const d of Object.values<any>(f.row.award)) {
    if (d.base_id === 19) continue;
    const label = resourceLabelOfItem(d.base_id), key = label ? 'asset:' + labelToAttr(label) : 'item:' + d.base_id;
    expected[key] = (expected[key] ?? 0) + d.num;
  }
  assert.equal(f.call().res, 1); assert.deepEqual(balance(f.p), expected);
  assert.equal(getBag(f.p).items.some(i => i.base_id === 19), false);
  assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', undefined), {pending: 43});
  assert.deepEqual(f.p.read<any>('dailyTask').metadata, {keep: kind});
  f.sameCold(); failClean(f);
});

for (const kind of ['task', 'box'] as const) for (const key of ['wallet', 'bag'] as const)
  for (const source of ['warm-sql', 'cold-sql', 'pending'] as const)
    test(`${kind}: ${source} malformed ${key} refuses without masking SQL or committing pending`, t => {
      const f = fixture(t, kind, kind === 'task' ? 10 : 1);
      const bad = key === 'wallet' ? {res: {'-2': -1}} : {items: [{id: 1, base_id: 1000070, num: -1}], next_id: 2};
      if (source === 'pending') f.p.set(key, bad);
      else {
        f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify(bad), f.p.rid, key);
        if (source === 'cold-sql') f.coldPlayer(key);
      }
      f.p.set('unrelated', {pending: 44}); failClean(f);
    });

for (const kind of ['task', 'box'] as const) for (const write of [1, 2, 3])
  test(`${kind}: partial SQL write ${write} restores exact reward, marker and pending before retry`, t => {
    const f = fixture(t, kind, kind === 'task' ? 10 : 1), gain = kind === 'task' ? 40000 : 10000;
    getWallet(f.p).res[RES_ATTR.coin] = MAX - gain; f.p.markDirty('wallet'); assert.ok(f.p.flush(true));
    f.p.set('unrelated', {pending: 45});
    const save = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (...a) => { save(...a); if (++writes === write) throw Error('daily-bounds-partial-sql'); };
    failClean(f); assert.equal(writes, write); f.repo.saveModule = save;
    assert.equal(f.call().res, 1); assert.equal(getWallet(f.p).res[RES_ATTR.coin], MAX); f.sameCold(); failClean(f);
  });

for (const kind of ['task', 'box'] as const) test(`${kind}: repeated resource aliases share final limit while experience stays int64`, t => {
  const f = fixture(t, kind, kind === 'task' ? 10 : 1), original = f.row.award;
  f.row.award = {0: {type: 'gain', label: 'coin', num: 1}, 1: {type: 'gain', label: 'item', base_id: 4, num: 1}, 2: {type: 'gain', label: 'exp', num: 3}};
  try {
    getWallet(f.p).res[RES_ATTR.coin] = MAX - 1; getWallet(f.p).res[RES_ATTR.exp] = MAX; f.p.markDirty('wallet'); assert.ok(f.p.flush(true));
    failClean(f); getWallet(f.p).res[RES_ATTR.coin] = MAX - 2; f.p.markDirty('wallet');
    assert.equal(f.call().res, 1); assert.equal(getWallet(f.p).res[RES_ATTR.coin], MAX); assert.equal(getWallet(f.p).res[RES_ATTR.exp], MAX + 3); f.sameCold();
  } finally { f.row.award = original; }
});

for (const kind of ['task', 'box'] as const) test(`${kind}: unchanged legacy high balance remains supported`, t => {
  const f = fixture(t, kind, kind === 'task' ? 1 : 2);
  getWallet(f.p).res[RES_ATTR.coin] = MAX + 1; getWallet(f.p).res[RES_ATTR.exp] = Number.MAX_SAFE_INTEGER; f.p.markDirty('wallet');
  assert.equal(f.call().res, 1); assert.equal(getWallet(f.p).res[RES_ATTR.coin], MAX + 1); assert.equal(getWallet(f.p).res[RES_ATTR.exp], Number.MAX_SAFE_INTEGER); f.sameCold();
});

function balance(p: Player) {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(getWallet(p).res)) out['asset:' + k] = n;
  for (const i of getBag(p).items) out['item:' + i.base_id] = (out['item:' + i.base_id] ?? 0) + i.num;
  return out;
}
function snap(f: ReturnType<typeof fixture>) {
  return {sql: f.db.all('SELECT * FROM role_module ORDER BY module'), roles: f.db.all('SELECT * FROM role'), row: structuredClone(f.p.row), dirty: f.p.dirtyCount,
    cache: structuredClone(['dailyTask', 'wallet', 'bag', 'recharge', 'unrelated'].map(k => [k, f.p.peek(k)]))};
}
function failClean(f: ReturnType<typeof fixture>) {
  const before = snap(f); assert.equal(f.call().res, 0); assert.deepEqual(snap(f), before); assert.deepEqual(f.packets.map(p => p.cmd), [f.cmd]);
}
function fixture(t: TestContext, kind: Kind, id: number) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({account: 'daily-bounds', zoneId: 1});
  const row = repo.createRole({accountId: a.id, zoneId: 1, name: 'DailyBounds', lev: 180, career: 0, sex: 1, realm: 1, gold: 0});
  let p = new Player(repo, row);
  const now = Date.parse('2026-11-03T12:00:00+08:00') / 1000;
  const tasks = Object.fromEntries(data.records<any>('daily_task_data', 'daily_task').map(r => [r.task_id, {progress: r.value, status: kind === 'task' && r.task_id === id ? 1 : 2}]));
  p.set('dailyTask', {day: '2026-11-03', tasks, boxes: [], metadata: {keep: kind}});
  p.set('wallet', {res: {}, metadata: {keep: kind}}); p.set('bag', {items: [], next_id: 1000, metadata: {keep: kind}});
  p.set('recharge', {total_yuan: 6, reward_his: [1], metadata: {keep: kind}}); assert.ok(p.flush(true));
  const cmd = kind === 'task' ? 30503 : 30504, packets: {cmd: number; payload: any}[] = [], handlers = new Map<number, Function>();
  const world: any = {deps: {...WORLD_DEPS(data), repo}, now: () => now, log: {error() {}, info() {}}, getOnline: () => session};
  const session: any = {player: p, world, send: (cmd: number, payload: any) => packets.push({cmd, payload: structuredClone(payload)})};
  new DailyTaskModule().register({on: (c, h) => handlers.set(c, h)});
  return {db, repo, get p() { return p; }, cmd, packets, row: data.record<any>('daily_task_data', kind === 'task' ? 'daily_task' : 'task_preview', id),
    call() { packets.length = 0; handlers.get(cmd)!({cmd, data: kind === 'task' ? {task_id: id} : {index: id}, world, session}); return packets.find(p => p.cmd === cmd)!.payload; },
    coldPlayer(exclude: string) { p = new Player(repo, repo.getRole(row.rid)!); session.player = p; for (const k of ['dailyTask', 'wallet', 'bag', 'recharge']) if (k !== exclude) p.read(k); },
    sameCold() { const cold = new Player(repo, repo.getRole(p.rid)!); for (const k of ['dailyTask', 'wallet', 'bag', 'recharge', 'unrelated']) assert.deepEqual(cold.read(k), p.peek(k)); }
  };
}
