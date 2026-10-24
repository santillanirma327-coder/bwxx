import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { SealModule } from '../src/game/modules/seal.ts';
import { HorseModule, grantHorse } from '../src/game/modules/horse.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { getBag, getExattr } from '../src/game/services/item.ts';
import { addByLabel, getByLabel, getWallet } from '../src/game/services/wallet.ts';
import { sealAttrOf } from '../src/game/services/fighting.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

function fixture(lev = 0) {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const a = repo.findOrCreateAccount({ account: 'seal-destiny', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Seal', career: 0, sex: 1, realm: 0, lev: 160, gold: 0 }));
  const h = createHero(105010, 1, 100, 12);
  h.seal_list = [{ id: 800, base_id: 6001010, pos: 1, exattr: [{ type: 11, target: 0, value: lev, desc: '' }] }];
  h.dragon_seal_list = [{ pos: 1, dragon_seal_lev: 0, dragon_destiny_lev: lev }];
  player.set('hero', { heroes: [h], next_id: 2, max_num: 100, buy_count: 0 });
  const horse = grantHorse(player, 7000101).id;
  h.horse_list = [{ id: horse, base_id: 7000101, pos: 1, exattr: [] }];
  addByLabel(player, 'seal_destiny_exp', 10000); addByLabel(player, 'horse_exp', 100000);
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, warn() {}, error() {} }, getOnline() { return session; } };
  const session: any = { world, player, send(cmd: number, payload: any) { packets.push({ cmd, data: structuredClone(payload) }); } };
  const reg = { on(cmd: number, handler: any) { assert.equal(handlers.has(cmd), false, `duplicate handler ${cmd}`); handlers.set(cmd, handler); } };
  new SealModule().register(reg); new HorseModule().register(reg);
  const call = (payload: any) => { packets.length = 0; handlers.get(20065)?.({ cmd: 20065, data: payload, world, session }); return packets.findLast(p => p.cmd === 20065)?.data; };
  const save = (p = player) => structuredClone({ hero: getHeroes(p), bag: getBag(p), wallet: getWallet(p) });
  const reload = () => save(new Player(repo, repo.getRole(player.rid)!));
  const hero = () => getHeroes(player).heroes[0];
  return { db, repo, data, player, call, save, reload, hero };
}

test('20065 cultivates seal destiny using destiny material while leaving horses and grass unchanged', () => {
  const f = fixture(); try {
    const before = f.save();
    assert.equal(f.call({ hero_id: 1, pos: 1, up_num: 1 })?.res, 1);
    assert.equal(getExattr(f.hero().seal_list[0].exattr, 11), 1);
    assert.equal(f.hero().dragon_seal_list[0].dragon_destiny_lev, 1);
    assert.equal(getByLabel(f.player, 'seal_destiny_exp'), 9964);
    assert.equal(getByLabel(f.player, 'horse_exp'), 100000);
    assert.deepEqual(f.save().bag, before.bag); assert.deepEqual(f.hero().horse_list, before.hero.heroes[0].horse_list);
    assert.equal(sealAttrOf(f.data, f.hero().seal_list, f.hero().dragon_seal_list).flat['11'], 1200);
    assert.deepEqual(f.reload(), f.save());
  } finally { f.db.close(); }
});

test('seal destiny batch commits only affordable levels and stops at its configured maximum', () => {
  for (const start of [0, 99]) {
    const f = fixture(start); try {
      if (!start) addByLabel(f.player, 'seal_destiny_exp', -9920);
      assert.equal(f.call({ hero_id: 1, pos: 1, up_num: 10 })?.res, 1);
      assert.equal(getExattr(f.hero().seal_list[0].exattr, 11), start ? 100 : 2);
      assert.equal(getByLabel(f.player, 'seal_destiny_exp'), start ? 5380 : 2);
      assert.deepEqual(f.reload(), f.save()); const before = f.save();
      assert.equal(f.call({ hero_id: 1, pos: 1, up_num: 1 })?.res, 0); assert.deepEqual(f.save(), before);
    } finally { f.db.close(); }
  }
});

test('seal destiny rejects malformed slots, counts and absent seals without touching another system', () => {
  const f = fixture(); try {
    f.save(); f.player.flush(true); const before = f.save();
    for (const pos of [0, -1, 1.5, 2, 3]) assert.equal(f.call({ hero_id: 1, pos, up_num: 1 })?.res, 0);
    for (const up_num of [0, -1, 1.5, 101]) assert.equal(f.call({ hero_id: 1, pos: 1, up_num })?.res, 0);
    assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});

test('seal destiny rolls back level and material after a durable write failure, then retries once', () => {
  const f = fixture(); try {
    f.save(); f.player.flush(true); const before = f.save(); let failed = false;
    const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, key, value) => { original(rid, key, value); if (key === 'hero' && !failed) { failed = true; throw new Error('injected destiny save'); } };
    const payload = { hero_id: 1, pos: 1, up_num: 3 };
    assert.equal(f.call(payload)?.res, 0); assert.equal(failed, true);
    assert.deepEqual(f.save(), before); assert.deepEqual(f.reload(), before);
    assert.equal(f.call(payload)?.res, 1); assert.equal(getByLabel(f.player, 'seal_destiny_exp'), 9874);
    assert.equal(getExattr(f.hero().seal_list[0].exattr, 11), 3); assert.deepEqual(f.reload(), f.save());
  } finally { f.db.close(); }
});

test('seal destiny never charges for a level with missing configuration', () => {
  const f = fixture(); try {
    const original = f.data.record.bind(f.data);
    f.data.record = ((table: string, sheet: string, id: number) => table === 'hero_seal_destiny_data' && sheet === '3' && id === 10001 ? undefined : original(table, sheet, id)) as any;
    f.save(); f.player.flush(true); const before = f.save();
    assert.equal(f.call({ hero_id: 1, pos: 1, up_num: 1 })?.res, 0); assert.deepEqual(f.save(), before);
    assert.deepEqual(f.reload(), before);
  } finally { f.db.close(); }
});
