import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { MingzhaoModule, getMingzhaoSave } from '../src/game/modules/mingzhao.ts';
import { RechargeModule, getRechargeSave } from '../src/game/modules/recharge.ts';
import { MailModule } from '../src/game/modules/mail.ts';
import { getByLabel, getWallet } from '../src/game/services/wallet.ts';
import { getBag, countItem } from '../src/game/services/item.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';

const data = new GameData('data/config'), start = Date.parse('2026-10-19T12:00:00+08:00') / 1000, duration = 35 * 86400;
function fixture(t: TestContext, exp = 3, lev = 220) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const a = repo.findOrCreateAccount({ account: 'mz-order', zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Credential', lev, career: 0, sex: 1, realm: 0, gold: 0 }));
  getMingzhaoSave(p).zlExp = exp; p.markDirty('mingzhao'); getRechargeSave(p); getWallet(p).res[String(RES_ATTR.gold)] = 1280; p.markDirty('wallet'); getBag(p); p.flush(true);
  const world = new World({ ...WORLD_DEPS(data), repo } as never); let time = start; world.now = () => time;
  const packets: any[] = [], logs: string[] = [], handlers = new Map<number, any>();
  world.log.info = (message: string) => { logs.push(message); }; world.log.error = () => {};
  let onSend: ((cmd: number, value: any) => void) | undefined;
  const session: any = { player: p, world, send: (cmd: number, value: any) => { packets.push({ cmd, data: structuredClone(value) }); onSend?.(cmd, value); } };
  world.onlineByRid.set(p.rid, session); const recharge = new RechargeModule();
  for (const module of [new MingzhaoModule(), recharge, new MailModule()]) module.register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; logs.length = 0; handlers.get(cmd)({ cmd, data: args, session, world, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const cold = () => new Player(repo, repo.getRole(p.rid)!);
  return { p, repo, world, session, recharge, call, cold, packets, logs, now: (value: number) => { time = value; },
    onSend: (fn: typeof onSend) => { onSend = fn; }, buy: () => call(12302, { type: 40, reward_id: 1306 }),
    mails: () => repo.listMails(p.rid).filter(m => m.title.startsWith('冥沼凭证到期补领')) };
}
const snapshot = (p: Player) => structuredClone({ row: p.row, credential: p.read('mingzhao'), recharge: getRechargeSave(p), wallet: getWallet(p), bag: getBag(p) });

test('legacy experience and claims receive a durable real 35-day epoch instead of a zero end time', t => {
  const f = fixture(t); getMingzhaoSave(f.p).zlClaimed = [0]; f.p.markDirty('mingzhao'); f.p.flush(true);
  f.onSend((cmd, value) => { if (cmd === 20920) assert.equal(getMingzhaoSave(f.cold()).zlEnd, value.end_time); });
  const r = f.call(20920); assert.equal(r.end_time, start + duration); assert.equal(r.status, 1); assert.equal(r.exp, 3);
  assert.equal(r.count_award.find((r: any) => r.exp === 0).is_reward, 1); assert.deepEqual(getMingzhaoSave(f.cold()).zlClaimed, [0]);
});

test('normal end boundary mails only earned unclaimed steps once before resetting into one fresh epoch', t => {
  const f = fixture(t); f.call(20920); f.now(start + duration - 1); assert.equal(f.call(20920).exp, 3); assert.equal(f.mails().length, 0);
  f.now(start + duration); const r = f.call(20920); assert.equal(r.exp, 0); assert.equal(r.is_adv, 0); assert.equal(r.end_time, start + 2 * duration);
  assert.equal(f.mails().length, 1); assert.equal(JSON.parse(f.mails()[0].items).items.reduce((n: number, i: any) => n + (i.base_id === 88 ? i.quantity : 0), 0), 600);
  assert.ok(f.packets.some(p => p.cmd === 16000)); f.call(20920); assert.equal(f.mails().length, 1); assert.deepEqual(getMingzhaoSave(f.cold()).zlClaimed, []);
});

test('expiry mail grants through the native mailbox once, independently of the new epoch free step', t => {
  const f = fixture(t); f.call(20920); f.now(start + duration); f.call(20920); const id = f.mails()[0].id;
  assert.equal(f.call(16004, { id }).code, 1); assert.equal(getByLabel(f.cold(), 'nether_fruit'), 600); f.call(16004, { id });
  assert.equal(f.call(20922, { exp: 0 }).res, 1); assert.equal(getByLabel(f.cold(), 'nether_fruit'), 900); assert.equal(f.call(20922, { exp: 0 }).res, 0);
});

for (const fault of ['mail', 'module']) test(`expiry ${fault} partial write restores old experience, paid rights and claims before retry`, t => {
  const f = fixture(t); f.call(20920); assert.equal(f.buy().res, 1); const before = snapshot(f.p), add = f.repo.addMail.bind(f.repo), write = f.repo.saveModule.bind(f.repo);
  f.now(start + duration);
  if (fault === 'mail') f.repo.addMail = mail => { add(mail); throw Error('partial credential mail'); };
  else f.repo.saveModule = (...args) => { write(...args); throw Error('partial credential epoch'); };
  assert.equal(f.call(20920), undefined); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before); assert.equal(f.mails().length, 0); assert.deepEqual(f.packets, []);
  f.repo.addMail = add; f.repo.saveModule = write; assert.equal(f.call(20920).exp, 0); assert.equal(f.mails().length, 1); f.call(20920); assert.equal(f.mails().length, 1);
});

test('expired paid pass mails both unpaid lanes but never invents unearned higher steps or repeat activation gifts', t => {
  const f = fixture(t); f.call(20920); assert.equal(f.buy().res, 1); assert.equal(countItem(f.p, 20000039), 1);
  assert.equal(f.call(20922, { exp: 0 }).res, 1); assert.equal(getByLabel(f.p, 'nether_fruit'), 3300); assert.equal(countItem(f.p, 2000175), 4);
  f.now(start + duration); assert.equal(f.call(20920).is_adv, 0); const mail = f.mails()[0];
  assert.equal(JSON.parse(mail.items).items.filter((i: any) => i.base_id === 88).reduce((n: number, i: any) => n + i.quantity, 0), 900);
  f.call(16004, { id: mail.id }); assert.equal(getByLabel(f.cold(), 'nether_fruit'), 4200); assert.equal(countItem(f.cold(), 20000039), 1); assert.equal(countItem(f.cold(), 90), 10);
});

test('1306 pays and returns 1280 gold once, grants rights and activation gifts without cumulative charge', t => {
  const f = fixture(t); f.call(20920);
  f.onSend((cmd, value) => { if (cmd === 12302 && value.res === 1) { assert.equal(getMingzhaoSave(f.cold()).zlAdv, 1); assert.equal(getByLabel(f.cold(), 'gold'), 1280); } });
  assert.equal(f.buy().res, 1); assert.equal(getByLabel(f.p, 'money'), 0); assert.equal(getRechargeSave(f.p).total_yuan, 0);
  assert.equal(countItem(f.p, 90), 10); assert.equal(countItem(f.p, 20000039), 1); assert.equal(f.call(20920).is_adv, 1);
  const before = snapshot(f.p); assert.equal(f.buy().res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
});

test('paid claims grant both pending lanes, with advanced-only catch-up when the ordinary lane was already taken', t => {
  const f = fixture(t); f.call(20920); assert.equal(f.call(20922, { exp: 0 }).res, 1); assert.equal(getByLabel(f.p, 'nether_fruit'), 300);
  assert.equal(f.buy().res, 1); assert.equal(f.call(20922, { exp: 0 }).res, 1); assert.equal(getByLabel(f.p, 'nether_fruit'), 3300); assert.equal(countItem(f.p, 2000175), 4);
  assert.equal(f.call(20922, { exp: 3 }).res, 1); assert.equal(getByLabel(f.cold(), 'nether_fruit'), 4200);
  const r = f.call(20920); for (const exp of [0, 3]) { const row = r.count_award.find((r: any) => r.exp === exp); assert.equal(row.is_reward, 1); assert.equal(row.is_adv_reward, 1); }
  assert.equal(f.call(20922, { exp: 3 }).res, 0);
});

test('an unpaid player never receives advanced items and low-level requests cannot buy the pass', t => {
  const f = fixture(t); f.call(20920); f.call(20922, { exp: 0 }); assert.equal(f.call(20922, { exp: 0 }).res, 0); assert.equal(countItem(f.p, 2000175), 0);
  const low = fixture(t, 0, 174), before = snapshot(low.p); assert.equal(low.buy().res, 0); assert.deepEqual(snapshot(low.p), before); assert.equal(low.call(20920).status, 0);
});

test('bulk recharge-card fulfillment cannot buy the same epoch twice or mint an extra purchase', t => {
  const f = fixture(t); f.call(20920); const before = snapshot(f.p);
  assert.throws(() => f.p.commitMutation(() => f.recharge.deliverProduct({ cmd: 12302, data: {}, world: f.world, session: f.session } as never, 1306, 2)));
  assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
});

test('partial purchase persistence restores gold, VIP, entitlement, all gifts and the charge counter without a success log', t => {
  const f = fixture(t); f.call(20920); const before = snapshot(f.p), write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); throw Error('partial pass purchase'); };
  assert.equal(f.buy().res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
  assert.equal(f.packets.length, 1); assert.deepEqual(f.logs, []); f.repo.saveModule = write; assert.equal(f.buy().res, 1); assert.equal(getByLabel(f.cold(), 'gold'), 1280);
});

test('a malformed advanced lane rolls back the ordinary lane, paid marker and all claim notifications together', t => {
  const f = fixture(t); f.call(20920); assert.equal(f.buy().res, 1); const before = snapshot(f.p), adapter = Object.create(data);
  adapter.records = (table: string, sheet: string) => data.records<any>(table, sheet).map(row => table === 'rune_order_data' && sheet === 'order_award' && row.value === 0 ? { ...row, award2: { '0': { type: 'gain', label: 'item', base_id: 99999999, num: 1 } } } : row);
  f.world.deps.data = adapter; assert.equal(f.call(20922, { exp: 0 }).res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before); assert.equal(f.packets.length, 1);
  f.world.deps.data = data; assert.equal(f.call(20922, { exp: 0 }).res, 1); assert.equal(getByLabel(f.cold(), 'nether_fruit'), 3300);
});

test('missing activation gift content cannot charge, activate or grant a partial gift', t => {
  const f = fixture(t); f.call(20920); const before = snapshot(f.p), adapter = Object.create(data);
  adapter.records = (table: string, sheet: string) => data.records<any>(table, sheet).map(row => table === 'rune_order_data' && sheet === 'order_days' ? { ...row, gift_award: {} } : row);
  f.world.deps.data = adapter; assert.equal(f.buy().res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
});

test('skipped epochs settle only the observed one, while backwards time cannot create another period or buy early', t => {
  const f = fixture(t); f.call(20920); f.now(start + 100 * duration); f.call(20920); assert.equal(f.mails().length, 1);
  const before = snapshot(f.p); f.now(start + 99 * duration); assert.equal(f.call(20920).status, 0); assert.equal(f.buy().res, 0); assert.equal(f.call(20922, { exp: 0 }).res, 0);
  assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before); assert.equal(f.mails().length, 1);
});

test('fully claimed earned lanes produce no expiry mail and new paid rights can be bought only in the new epoch', t => {
  const f = fixture(t, 0); f.call(20920); f.buy(); f.call(20922, { exp: 0 }); f.now(start + duration);
  assert.equal(f.call(20920).is_adv, 0); assert.equal(f.mails().length, 0); assert.equal(f.buy().res, 1);
  assert.equal(getByLabel(f.cold(), 'gold'), 1280); assert.equal(getRechargeSave(f.cold()).total_yuan, 0);
});

test('invalid or overflowing cycle data preserves legacy progress instead of resetting or mailing it', t => {
  for (const days of [0, 1.5, Number.MAX_SAFE_INTEGER]) {
    const f = fixture(t), before = snapshot(f.p), adapter = Object.create(data);
    adapter.records = (table: string, sheet: string) => data.records<any>(table, sheet).map(row => table === 'rune_order_data' && sheet === 'order_days' ? { ...row, days } : row);
    f.world.deps.data = adapter; assert.equal(f.call(20920), undefined); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before); assert.equal(f.mails().length, 0);
  }
});

test('all ten original advanced-only tiers grant once without inventing ordinary reward markers', t => {
  const f = fixture(t, 90); f.call(20920); assert.equal(f.buy().res, 1);
  let fruits = 0;
  for (const row of data.records<any>('rune_order_data', 'order_award').filter(row => row.value >= 63)) {
    assert.equal(row.award, ''); assert.equal(f.call(20922, { exp: row.value }).res, 1);
    fruits += Object.values<any>(row.award2).filter(v => v.base_id === 88).reduce((n, v) => n + v.num, 0);
    assert.equal(getByLabel(f.cold(), 'nether_fruit'), fruits);
    const save = getMingzhaoSave(f.cold()); assert.ok(save.zlAdvClaimed!.includes(row.value)); assert.ok(!save.zlClaimed.includes(row.value));
    assert.equal(f.call(20922, { exp: row.value }).res, 0);
  }
});

test('unpaid advanced-only claim cannot create an empty normal claim or grant advanced rewards', t => {
  const f = fixture(t, 63); f.call(20920); const before = snapshot(f.p);
  assert.equal(f.call(20922, { exp: 63 }).res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
});

for (const paid of [false,true]) test(`advanced-only expiry settles earned lanes once, paid=${paid}`, t => {
  const f = fixture(t, 63); f.call(20920); if (paid) assert.equal(f.buy().res, 1);
  const s = getMingzhaoSave(f.p); s.zlClaimed = Array.from({ length: 21 }, (_, i) => i * 3);
  s.zlAdvClaimed = paid ? [...s.zlClaimed] : []; f.p.markDirty('mingzhao'); assert.ok(f.p.flush(true));
  f.now(start + duration); assert.equal(f.call(20920).exp, 0); assert.equal(f.mails().length, paid ? 1 : 0);
  if (paid) {
    const mail = f.mails()[0]; assert.deepEqual(JSON.parse(mail.items).items, [{ base_id: 88, bind: 1, quantity: 600 }]);
    assert.equal(f.call(16004, { id: mail.id }).code, 1); assert.equal(getByLabel(f.cold(), 'nether_fruit'), 600);
  }
  f.call(20920); assert.equal(f.mails().length, paid ? 1 : 0);
});

test('advanced-only claim and expiry partial writes roll back and retry exactly once', t => {
  const f = fixture(t, 63); f.call(20920); f.buy(); const write = f.repo.saveModule.bind(f.repo), before = snapshot(f.p);
  f.repo.saveModule = (...args) => { write(...args); if (args[1] === 'mingzhao') throw Error('advanced-only claim'); };
  assert.equal(f.call(20922, { exp: 63 }).res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
  f.repo.saveModule = write; assert.equal(f.call(20922, { exp: 63 }).res, 1); assert.equal(getByLabel(f.cold(), 'nether_fruit'), 600);
  f.now(start + duration); const saved = snapshot(f.p), add = f.repo.addMail.bind(f.repo);
  f.repo.addMail = mail => { add(mail); throw Error('advanced-only expiry'); };
  assert.equal(f.call(20920), undefined); assert.deepEqual(snapshot(f.p), saved); assert.deepEqual(snapshot(f.cold()), saved); assert.equal(f.mails().length, 0);
  f.repo.addMail = add; assert.equal(f.call(20920).exp, 0); assert.equal(f.mails().length, 1);
  const items = JSON.parse(f.mails()[0].items).items;
  assert.equal(items.filter((i: any) => i.base_id === 88).reduce((n: number, i: any) => n + i.quantity, 0), 34800);
});

for (const raw of [undefined,null,{},[],{ '0': { type: 'gain', label: 'item', base_id: 9999999, num: 1 } }])
  test(`only exact original empty-string lane may be omitted: ${JSON.stringify(raw)}`, t => {
    const f = fixture(t, 63); f.call(20920); f.buy(); const before = snapshot(f.p), adapter = Object.create(data);
    adapter.records = (table: string, sheet: string) => data.records<any>(table, sheet).map(row =>
      table === 'rune_order_data' && sheet === 'order_award' && row.value === 63 ? { ...row, award: raw } : row);
    f.world.deps.data = adapter; assert.equal(f.call(20922, { exp: 63 }).res, 0); assert.deepEqual(snapshot(f.p), before); assert.deepEqual(snapshot(f.cold()), before);
  });
