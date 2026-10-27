import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts'; import { Repo } from '../src/db/repo.ts'; import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts'; import { createModules } from '../src/game/modules/index.ts';
import { HeroModule, createHero } from '../src/game/modules/hero.ts'; import { addItem, countItem } from '../src/game/services/item.ts';
import { getByLabel } from '../src/game/services/wallet.ts'; import { ourUnits, calcDamage } from '../src/game/services/battle.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const data = new GameData('data/config');
function fixture(t: TestContext) {
 const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close()); let now = 1793090000;
 const a = repo.findOrCreateAccount({ account: 'animal-soul', zoneId: 1 });
 const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '兽灵验收', lev: 150, career: 0, sex: 1, realm: 1, gold: 0 }), () => now);
 p.set('hero', { heroes: [createHero(105010, 1, 1, 5), createHero(105020, 2, 1, 5)], next_id: 3, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { 1: 1 } }); p.set('bag', { items: [], next_id: 1000 }); p.set('wallet', { res: { '-3': 0, '-50': 0 } }); p.flush(true);
 const packets: any[] = [], handlers = new Map<number, Function>(), modules = createModules();
 const world: any = { deps: WORLD_DEPS(data), now: () => now, invalidateRank() {}, log: { info() {}, error() {}, warn() {}, debug() {} } };
 const session: any = { player: p, world, send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
 modules.forEach(m => m.register({ on: (cmd, fn) => handlers.set(cmd, fn) }));
 const ctx = (cmd: number, args: any = {}) => ({ cmd, data: args, session, world });
 const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)?.(ctx(cmd, args)); return packets.find(x => x.cmd === cmd)?.data };
 const state = () => ({ row: structuredClone(p.row), rows: db.all('SELECT * FROM role_module ORDER BY module'), dirty: p.dirtyCount, hero: structuredClone(p.read('hero')), bag: structuredClone(p.read('bag')), wallet: structuredClone(p.read('wallet')), soul: structuredClone(p.read('animalSoul')) });
 const use = (base = 3403011) => { const item = addItem(p, base, 1); p.flush(true); call(17008, { id: item.id, quantity: 1 }); return item.id };
 const cold = () => new Player(repo, repo.getRole(p.rid)!, () => now);
 return { p, repo, db, world, session, modules, ctx, packets, call, state, use, cold, setNow: (v: number) => { now = v }, now: () => now };
}
test('all four real animal-soul requests are registered and querying absent ownership is read-only', t => {
 const f = fixture(t), before = f.state(); for (let n = 0; n < 5; n++) assert.deepEqual(f.call(20700), { active_list: [] });
 assert.deepEqual(f.state(), before); assert.deepEqual(f.call(20703), {}); assert.deepEqual(f.state(), before);
});
test('all fourteen original animal items activate their exact permanent or thirty-day soul and persist', t => {
 for (const row of data.records<any>('animal_soul_data', '3')) { const f = fixture(t); f.use(row.item_id); assert.equal(countItem(f.p, row.item_id), 0); const list = f.call(20700)?.active_list; assert.equal(list?.length, 1); assert.equal(list[0].soul_id, row.soul_id); assert.equal(list[0].expire, row.time ? f.now() + row.time : 0); assert.equal(list[0].hero_id, 0); assert.deepEqual(f.cold().read('animalSoul'), f.p.read('animalSoul')); }
});
test('actual permanent duplicate returns original gold and a timed item over permanent returns original copper coins', t => {
 const f = fixture(t); f.use(); f.use(); assert.equal(getByLabel(f.p, 'gold'), 3000); f.use(3403012); assert.equal(getByLabel(f.p, 'coin'), 100000); assert.equal(getByLabel(f.p, 'hero_exp'), 0); assert.equal(f.call(20700).active_list[0].expire, 0);
});
test('timed use extends remaining duration and upgrading to permanent never downgrades ownership', t => {
 const f = fixture(t); f.use(3403012); const end = f.now() + 2592000; f.setNow(f.now() + 100); f.use(3403012); assert.equal(f.call(20700).active_list[0].expire, end + 2592000); f.use(); assert.equal(f.call(20700).active_list[0].expire, 0);
});
test('real wear, cross-hero transfer, replacement and unwear retain unique one-to-one ownership without a fee', t => {
 const f = fixture(t); f.use(); f.use(3403021); const wallet = structuredClone(f.p.read('wallet'));
 assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 1 })?.res, 1); assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 2 })?.res, 1);
 assert.equal(f.call(20700).active_list.find((s: any) => s.soul_id === 3403010).hero_id, 2);
 assert.equal(f.call(20701, { soul_id: 3403020, hero_id: 2 })?.res, 1); const rows = f.call(20700).active_list; assert.equal(rows.find((s: any) => s.soul_id === 3403010).hero_id, 0); assert.equal(rows.find((s: any) => s.soul_id === 3403020).hero_id, 2);
 assert.equal(f.call(20704, { hero_id: 2 })?.res, 1); assert.equal(f.call(20704, { hero_id: 2 })?.res, 0); assert.deepEqual(f.p.read('wallet'), wallet); assert.deepEqual(f.cold().read('animalSoul'), f.p.read('animalSoul'));
});
test('activation grants deployed attack while the independently worn soul supplies the original animation', t => {
 const f = fixture(t), plainHero = new HeroModule().heroToProto(f.p.read<any>('hero').heroes[0], data, f.p); f.use(); const unworn = new HeroModule().heroToProto(f.p.read<any>('hero').heroes[0], data, f.p); assert.equal(unworn.soul_id, 0); assert.ok(unworn.fc > plainHero.fc); assert.equal(unworn.attr_list.find((a: any) => a.key === 89)?.value, 100); assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 1 })?.res, 1); const h = f.p.read<any>('hero').heroes[0], proto = new HeroModule().heroToProto(h, data, f.p);
 assert.equal(proto.soul_id, 3403010); assert.equal(proto.attr_list.find((a: any) => a.key === 89)?.value, 100);
 const unit = ourUnits(f.ctx(0) as any, f.p)[0]; assert.equal(unit.soul_id, 3403010); assert.equal(unit.combatAttrs?.get(89), 100);
 const target: any = { ...unit, def: 0, spellDef: 0, combatAttrs: new Map(), dmgCut: 0, buffs: new Map(), talents: undefined };
 const plain: any = { ...unit, atk: 10000, combatAttrs: new Map(), buffs: new Map(), talents: undefined }, active: any = { ...plain, combatAttrs: new Map([[89, 100]]) };
 assert.equal(calcDamage(active, target, { rate: 10000, isMagic: false }, 1), calcDamage(plain, target, { rate: 10000, isMagic: false }, 1));
 f.setNow(f.now() + 1); assert.equal(f.call(20704, { hero_id: 1 }).res, 1); assert.equal(new HeroModule().heroToProto(h, data, f.p).soul_id, 0); assert.equal(new HeroModule().heroToProto(h, data, f.p).fc, unworn.fc);
});
test('expiry at the exact world-clock boundary removes both effective attribute and appearance before cleanup', t => {
 const f = fixture(t); f.use(3403012); assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 1 })?.res, 1); f.setNow(f.now() + 2592000);
 const proto = new HeroModule().heroToProto(f.p.read<any>('hero').heroes[0], data, f.p); assert.equal(proto.soul_id, 0); assert.ok(!proto.attr_list.some((a: any) => a.key === 89)); assert.deepEqual(f.call(20700), { active_list: [] }); const before = f.state(); assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 1 })?.res, 0); assert.deepEqual(f.state(), before);
});
test('missing, foreign, fractional and string IDs cannot fabricate ownership or charge resources', t => {
 const f = fixture(t); f.use(); const before = f.state(); for (const args of [{ soul_id: 3403020, hero_id: 1 }, { soul_id: 3403010, hero_id: 99 }, { soul_id: '3403010', hero_id: 1 }, { soul_id: 3403010, hero_id: 1.5 }]) { assert.equal(f.call(20701, args)?.res, 0); assert.deepEqual(f.state(), before); }
 f.p.row.lev = 9; assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 1 })?.res, 0);
});
test('trained or referenced animal items and malformed quantities are never consumed', t => {
 const f = fixture(t); const item = addItem(f.p, 3403011, 2); item.lev = 1; f.p.markDirty('bag'); f.p.flush(true); let before = f.state(); f.call(17008, { id: item.id, quantity: 1 }); assert.deepEqual(f.state(), before);
 f.p.read<any>('bag').items.find((i: any) => i.id === item.id).lev = 0; f.p.markDirty('bag'); f.p.flush(true); before = f.state(); for (const quantity of [2, 0.5, '1']) { f.call(17008, { id: item.id, quantity }); assert.deepEqual(f.state(), before); }
});
test('partial SQL failure rolls back activation, consumption, ownership and every success push', t => {
 const f = fixture(t), item = addItem(f.p, 3403011, 1); f.p.flush(true); const before = f.state(), original = f.repo.saveModule.bind(f.repo); let n = 0;
 f.repo.saveModule = ((...args: any[]) => { original(...args as [any, any, any]); if (++n === 2) throw Error('partial SQL'); }) as any;
 f.call(17008, { id: item.id, quantity: 1 }); assert.deepEqual(f.state(), before); assert.equal(f.packets.filter(p => [20702, 17000, 12011, 17021].includes(p.cmd)).length, 0);
 f.repo.saveModule = original; f.call(17008, { id: item.id, quantity: 1 }); assert.equal(countItem(f.p, 3403011), 0);
});
test('partial SQL failure during a cross-hero move preserves the old unique owner without success', t => {
 const f = fixture(t); f.use(); assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 1 })?.res, 1); f.p.set('unrelated', { pending: 1 }); const before = f.state(), original = f.repo.saveModule.bind(f.repo); let n = 0;
 f.repo.saveModule = ((...args: any[]) => { original(...args as [any, any, any]); if (++n === 2) throw Error('partial SQL'); }) as any;
 assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 2 })?.res, 0); assert.deepEqual(f.state(), before); assert.equal(f.packets.filter(p => [20702, 20000, 12011].includes(p.cmd)).length, 0);
});
test('worn animals protect heroes from destructive conversion and ordinary material use until explicit unwear', t => {
 const f = fixture(t); f.use(); assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 2 })?.res, 1); const before = f.state(); assert.equal(f.call(20012, { ids: [{ id: 2 }] })?.res, 0); assert.deepEqual(f.state(), before); assert.equal(f.call(20704, { hero_id: 2 }).res, 1);
});

import { settleAnimalSoul } from '../src/game/modules/animalSoul.ts';
test('exact instance consumption keeps the other binding stack and rejects a worn inventory reference', t => {
 const f = fixture(t), a = addItem(f.p, 3403011, 1, 0), b = addItem(f.p, 3403011, 2, 1); f.p.flush(true); f.call(17008, { id: a.id, quantity: 1 });
 assert.ok(!f.p.read<any>('bag').items.some((i: any) => i.id === a.id)); assert.equal(f.p.read<any>('bag').items.find((i: any) => i.id === b.id).num, 2);
 f.p.read<any>('hero').heroes[0].eqm_list = [{ ...b, pos: 1 }]; f.p.markDirty('hero'); f.p.flush(true); const before = f.state(); f.call(17008, { id: b.id, quantity: 1 }); assert.deepEqual(f.state(), before);
});
test('duplicate return and expiry arithmetic overflow never consume the original animal item', t => {
 for (const mode of ['gold', 'coin', 'expiry']) { const f = fixture(t); f.use(); if (mode === 'gold' || mode === 'coin') f.p.set('wallet', { res: { [mode === 'gold' ? '-3' : '-2']: 0xffffffff } }); else { f.p.set('animalSoul', { owned: {} }); f.setNow(0x7fffffff - 10); }
  const item = addItem(f.p, mode === 'gold' ? 3403011 : 3403012, 1); f.p.flush(true); const before = f.state(); f.call(17008, { id: item.id, quantity: 1 }); assert.deepEqual(f.state(), before);
 }
});
test('expired online animals are removed atomically with a single removal push and retry after partial SQL failure', t => {
 const f = fixture(t); f.use(3403012); f.call(20701, { soul_id: 3403010, hero_id: 1 }); f.setNow(f.now() + 2592000); f.p.set('unrelated', { pending: 1 }); const before = f.state(), original = f.repo.saveModule.bind(f.repo); let n = 0;
 f.repo.saveModule = ((...args: any[]) => { original(...args as [any, any, any]); if (++n === 2) throw Error('expiry SQL'); }) as any; f.packets.length = 0; settleAnimalSoul(f.ctx(20700) as any); assert.deepEqual(f.state(), before); assert.deepEqual(f.packets, []);
 f.repo.saveModule = original; settleAnimalSoul(f.ctx(20700) as any); assert.deepEqual(f.p.read('animalSoul'), { owned: {} }); const removed = f.packets.filter(p => p.cmd === 20702); assert.equal(removed.length, 1); assert.equal(removed[0].data.type, 1); f.packets.length = 0; settleAnimalSoul(f.ctx(20700) as any); assert.deepEqual(f.packets, []); assert.deepEqual(f.cold().read('animalSoul'), { owned: {} });
});
test('cold entry expires old ownership before the full list and never sends an incremental update before initialization', t => {
 const f = fixture(t); f.use(3403012); f.call(20701, { soul_id: 3403010, hero_id: 1 }); f.setNow(f.now() + 2592000); f.session.player = f.cold(); f.packets.length = 0; f.modules.find(m => m.name === 'animalSoul')!.onEnter!(f.ctx(0) as any);
 assert.deepEqual(f.packets, [{ cmd: 20700, data: { active_list: [] } }]); assert.deepEqual(f.session.player.read('animalSoul'), { owned: {} });
});
test('red clearing is durable and cannot grant or change wear, resources, expiry, or the hero roster', t => {
 const f = fixture(t); f.use(); const before = f.state(); assert.equal(f.call(20700).active_list[0].red_dot_status, 1); assert.deepEqual(f.call(20703), {}); assert.equal(f.call(20700).active_list[0].red_dot_status, 0); assert.deepEqual(f.p.read('hero'), before.hero); assert.deepEqual(f.p.read('bag'), before.bag); assert.deepEqual(f.p.read('wallet'), before.wallet); assert.equal(f.cold().read<any>('animalSoul').owned[3403010].red, 0);
});

import { animalSoulId, animalSoulAttack } from '../src/game/services/animalSoulState.ts';
test('legacy get-only combat callers have no phantom animal defaults and never invoke a mutating getter', () => {
 const legacy: any = { get() { throw Error('read-only animal projection created a module') } };
 assert.equal(animalSoulId(data, legacy, 1), 0); assert.equal(animalSoulAttack(data, legacy), 0);
});
test('all active original animals stack deployed attack independently of appearance and include alternate battle formations', t => {
 const f = fixture(t), module = new HeroModule(); f.use(); f.use(3403021);
 const roster = f.p.read<any>('hero').heroes; assert.equal(module.heroToProto(roster[0], data, f.p).attr_list.find((a: any) => a.key === 89)?.value, 200);
 assert.ok(!module.heroToProto(roster[1], data, f.p).attr_list.some((a: any) => a.key === 89));
 const alternative = ourUnits(f.ctx(0) as any, f.p, undefined, 2, { 1: 2 }); assert.equal(alternative.length, 1); assert.equal(alternative[0].combatAttrs?.get(89), 200);
 f.call(20701, { soul_id: 3403010, hero_id: 2 }); assert.equal(module.heroToProto(roster[0], data, f.p).attr_list.find((a: any) => a.key === 89)?.value, 200);
});
test('ordinary level reset preserves worn animal ownership and its appearance because it does not destroy the hero', t => {
 const f = fixture(t), h = f.p.read<any>('hero').heroes[0]; h.lev = 40; h.stage = 1; f.p.markDirty('hero'); f.p.flush(true); f.use(); assert.equal(f.call(20701, { soul_id: 3403010, hero_id: 1 }).res, 1);
 assert.equal(f.call(20016, { id: 1 }).res, 1); assert.equal(f.p.read<any>('animalSoul').owned[3403010].hero_id, 1); assert.equal(new HeroModule().heroToProto(f.p.read<any>('hero').heroes[0], data, f.p).soul_id, 3403010);
});

test('all seven permanent and timed duplicate pairs use the unified original resource mapping', t => {
 for (const row of data.records<any>('animal_soul_data', '3').filter(r => r.time === 0)) {
  const f = fixture(t), timed = data.records<any>('animal_soul_data', '3').find(r => r.soul_id === row.soul_id && r.time > 0);
  f.use(row.item_id); f.use(row.item_id); f.use(timed.item_id);
  assert.equal(getByLabel(f.p, 'gold'), 3000); assert.equal(getByLabel(f.p, 'coin'), 100000); assert.equal(getByLabel(f.p, 'hero_exp'), 0);
  assert.equal(f.call(20700).active_list[0].expire, 0);
 }
});

test('an unwear or replacement at the expiry boundary sends removal rather than reactivating the expired native soul', t => {
 for (const cmd of [20704, 20701]) { const f = fixture(t); f.use(3403012); f.use(3403021); f.call(20701, { soul_id: 3403010, hero_id: 1 }); f.setNow(f.now() + 2592000);
  assert.equal(f.call(cmd, { soul_id: 3403020, hero_id: 1 }).res, 1); assert.equal(f.p.read<any>('animalSoul').owned[3403010], undefined);
  const removed = f.packets.filter(p => p.cmd === 20702 && p.data.soul_id === 3403010); assert.equal(removed.length, 1); assert.equal(removed[0].data.type, 1);
  f.packets.length = 0; settleAnimalSoul(f.ctx(20700) as any); assert.deepEqual(f.packets, []);
 }
});

import { BAG_VOLUME } from '../src/game/modules/bag.ts';
test('an oversized native inventory cannot consume an animal item and commit an unencodable full-bag response', t => {
 const f = fixture(t), item = addItem(f.p, 3403011, 1); f.p.read<any>('bag').items.push(...Array.from({ length: 32768 - BAG_VOLUME }, (_, n) => ({ id: 1001 + n, base_id: 1000050, num: 1, bind: 1 }))); f.p.markDirty('bag'); f.p.flush(true); const before = f.state(); f.call(17008, { id: item.id, quantity: 1 }); assert.deepEqual(f.state(), before); assert.equal(f.packets.filter(p => [17000, 20702, 12011].includes(p.cmd)).length, 0);
});
