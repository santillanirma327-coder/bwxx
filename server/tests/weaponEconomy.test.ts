import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WeaponModule } from '../src/game/modules/weapon.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { addItem, addEquipItem, countItem, findItemById, getBag, getExattr, EquipAttrType } from '../src/game/services/item.ts';
import { addByLabel, getByLabel, getWallet } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const BASE = 11105010;
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'weapon-economy', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Weapon', lev: 160, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.set('hero', { heroes: [createHero(105010, 1, 100, 6), createHero(105010, 2, 100, 6)], next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: {} }); getWallet(player); getBag(player); player.flush(true);
  const handlers = new Map<number, any>(), packets: { cmd: number; data: any }[] = [];
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, error() {} } };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  new WeaponModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  const call = (cmd: number, value = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: value, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  const snapshot = (p = player) => structuredClone({ bag: getBag(p), hero: getHeroes(p), wallet: getWallet(p) });
  const worn = (lev: number) => {
    const item = addEquipItem(player, BASE, [{ type: 2, target: 0, value: lev, desc: '' }], lev);
    getHeroes(player).heroes[0].weapon_list = [{ id: item.id, base_id: BASE, pos: 1, lev }];
    player.markDirty('hero'); return item.id;
  };
  return { db, repo, player, world, call, reload, snapshot, worn, packets };
}

test('seven-day weapon progress observes authoritative inventory upgrades and rolls back with their SQL',()=>{
  const f=fixture();try {
    f.world.modules=[{name:'sevenGoal'}];f.world.now=()=>f.player.row.created_at+1;
    const id=f.worn(10);addItem(f.player,BASE,3);addByLabel(f.player,'coin',100000);f.player.flush(true);
    const original=f.repo.saveModule.bind(f.repo),before=f.snapshot();f.repo.saveModule=(...args)=>{original(...args);if(args[1]==='sevenGoal')throw Error('goal weapon partial SQL');};
    assert.equal(f.call(20022,{hero_id:1,pos:1}).res,0);assert.deepEqual(f.snapshot(),before);assert.equal(f.reload().read('sevenGoal'),undefined);
    f.repo.saveModule=original;assert.equal(f.call(20022,{hero_id:1,pos:1}).res,1);assert.equal(findItemById(f.reload(),id)?.lev,11);assert.equal(f.reload().read<any>('sevenGoal').tasks[63].progress,11);
  }finally{f.db.close();}
});

test('weapon wear splits one stacked instance, preserves its ID and prevents duplicate ownership', () => {
  const f = fixture(); try {
    const id = addItem(f.player, BASE, 3).id; f.player.flush(true);
    assert.equal(f.call(20020, { hero_id: 1.5, item_id: id }).res, 0);
    assert.equal(f.call(20020, { hero_id: 1, item_id: id + 0.5 }).res, 0);
    assert.equal(f.call(20020, { hero_id: 1, item_id: id }).res, 1);
    assert.equal(findItemById(f.player, id)?.num, 1);
    assert.equal(countItem(f.player, BASE), 3);
    assert.equal(getBag(f.player).items.filter(i => i.base_id === BASE).length, 2);
    assert.equal(getHeroes(f.player).heroes[0].weapon_list[0].id, id);
    assert.equal(f.call(20020, { hero_id: 2, item_id: id }).res, 0);
    const spare = getBag(f.player).items.find(i => i.base_id === BASE && i.id !== id)!;
    assert.equal(f.call(20020, { hero_id: 2, item_id: spare.id }).res, 1);
    assert.equal(countItem(f.reload(), BASE), 3);
    assert.equal(new Set(getHeroes(f.reload()).heroes.map(h => h.weapon_list[0].id)).size, 2);
  } finally { f.db.close(); }
});

test('weapon strengthen insufficient coin cannot consume copies, and stocked copies count by quantity', () => {
  const f = fixture(); try {
    const id = f.worn(10); addItem(f.player, BASE, 3); f.player.flush(true);
    const before = f.snapshot();
    assert.equal(f.call(20022, { hero_id: 1, pos: 1 }).res, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
    addByLabel(f.player, 'coin', 100000); f.player.flush(true);
    assert.equal(f.call(20022, { hero_id: 1, pos: 1 }).res, 1);
    assert.equal(countItem(f.reload(), BASE), 2);
    assert.equal(getByLabel(f.reload(), 'coin'), 16000);
    assert.equal(findItemById(f.reload(), id)?.lev, 11);
    assert.equal(getExattr(findItemById(f.reload(), id)?.exattr, EquipAttrType.weaponStren), 11);
    assert.ok(f.packets.findIndex(p => p.cmd === 17000) < f.packets.findIndex(p => p.cmd === 20022));
    assert.ok(f.packets.findIndex(p => p.cmd === 20002) < f.packets.findIndex(p => p.cmd === 20022));
  } finally { f.db.close(); }
});

test('weapon strengthen protects worn and trained copies and accepts native universal weapons', () => {
  const f = fixture(); try {
    const id = f.worn(5), other = addEquipItem(f.player, BASE), trained = addEquipItem(f.player, BASE, [{ type: 2, target: 0, value: 2, desc: '' }], 2);
    getHeroes(f.player).heroes[1].weapon_list = [{ id: other.id, base_id: BASE, pos: 1, lev: 0 }]; f.player.markDirty('hero');
    addByLabel(f.player, 'coin', 100000); f.player.flush(true);
    const before = f.snapshot(); assert.equal(f.call(20022, { hero_id: 1, pos: 1 }).res, 0); assert.deepEqual(f.snapshot(), before);
    addItem(f.player, 1000150, 1); f.player.flush(true);
    assert.equal(f.call(20022, { hero_id: 1, pos: 1 }).res, 1);
    assert.equal(findItemById(f.reload(), id)?.lev, 6); assert.equal(countItem(f.reload(), 1000150), 0);
    assert.ok(findItemById(f.reload(), other.id)); assert.equal(findItemById(f.reload(), trained.id)?.lev, 2);
  } finally { f.db.close(); }
});

test('weapon strengthen rejects orphan or mismatched equipment and invalid slot without cost', () => {
  const f = fixture(); try {
    const id = f.worn(5); addItem(f.player, BASE, 1); addByLabel(f.player, 'coin', 100000); f.player.flush(true);
    const before = f.snapshot();
    for (const pos of [0, 2, -1, 1.5]) assert.equal(f.call(20022, { hero_id: 1, pos }).res, 0);
    assert.deepEqual(f.snapshot(), before);
    getBag(f.player).items = getBag(f.player).items.filter(i => i.id !== id); f.player.markDirty('bag'); f.player.flush(true);
    const orphan = f.snapshot(); assert.equal(f.call(20022, { hero_id: 1, pos: 1 }).res, 0); assert.deepEqual(f.snapshot(), orphan);
    const wrong = addEquipItem(f.player, 11105020);
    getHeroes(f.player).heroes[0].weapon_list[0].id = wrong.id; f.player.markDirty('hero'); f.player.flush(true);
    const mismatch = f.snapshot(); assert.equal(f.call(20022, { hero_id: 1, pos: 1 }).res, 0); assert.deepEqual(f.snapshot(), mismatch);
  } finally { f.db.close(); }
});

test('weapon resolve validates the whole batch, scales stacked returns and cannot reward a failed removal', () => {
  const f = fixture(); try {
    const id = addItem(f.player, BASE, 3).id; f.player.flush(true);
    const before = f.snapshot();
    for (const list of [[{ id, num: 4 }], [{ id, num: 2 }, { id, num: 2 }], [{ id, num: 1 }, { id: 99999, num: 1 }], [{ id, num: -1 }]]) {
      assert.equal(f.call(20023, { list }).res, 0); assert.deepEqual(f.snapshot(), before);
    }
    assert.equal(f.call(20023, { list: [{ id, num: 1 }, { id, num: 1 }] }).res, 1);
    assert.equal(countItem(f.reload(), BASE), 1); assert.equal(getByLabel(f.reload(), 'artifact_soul'), 9000);
    assert.equal(f.call(20023, { list: [{ id, num: 2 }] }).res, 0);
    assert.equal(getByLabel(f.reload(), 'artifact_soul'), 9000);
  } finally { f.db.close(); }
});

test('weapon trained recycle charges the native fifty gold per copy and refunds exact invested materials', () => {
  const f = fixture(); try {
    const item = addEquipItem(f.player, BASE, [{ type: 2, target: 0, value: 6, desc: '' }], 6);
    f.player.flush(true); const before = f.snapshot();
    assert.equal(f.call(20023, { list: [{ id: item.id, num: 1 }] }).res, 0);
    assert.deepEqual(f.snapshot(), before);
    addByLabel(f.player, 'gold', 100); f.player.flush(true);
    assert.equal(f.call(20023, { list: [{ id: item.id, num: 1 }] }).res, 1);
    assert.equal(getByLabel(f.reload(), 'gold'), 50); assert.equal(getByLabel(f.reload(), 'coin'), 68000);
    assert.equal(getByLabel(f.reload(), 'artifact_soul'), 4500); assert.equal(countItem(f.reload(), 1000150), 1);
    assert.equal(findItemById(f.reload(), item.id), undefined);
    assert.equal(f.call(20023, { list: [{ id: item.id, num: 1 }] }).res, 0);
    assert.equal(getByLabel(f.reload(), 'gold'), 50);
  } finally { f.db.close(); }
});

test('weapon operations roll back partially persisted bag, hero and wallet and retry once', () => {
  for (const cmd of [20020, 20021, 20022, 20023]) {
    const f = fixture(); try {
      const id = cmd === 20020 || cmd === 20023 ? addItem(f.player, BASE, 2).id : f.worn(5);
      addItem(f.player, 1000150, 1); addByLabel(f.player, 'coin', 100000); f.player.flush(true);
      const args = cmd === 20020 ? { hero_id: 1, item_id: id } : cmd === 20023 ? { list: [{ id, num: 1 }] } : { hero_id: 1, pos: 1 };
      const before = f.snapshot(), persist = f.repo.saveModule.bind(f.repo);
      f.repo.saveModule = (rid, key, value) => { persist(rid, key, value); throw Error('injected weapon save failure'); };
      assert.equal(f.call(cmd, args).res, 0, String(cmd));
      assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
      assert.equal(f.packets.some(p => p.cmd === 12011 || (p.cmd === cmd && p.data.res === 1)), false);
      f.repo.saveModule = persist; assert.equal(f.call(cmd, args).res, 1, String(cmd));
      assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    } finally { f.db.close(); }
  }
});

test('weapon upgrade detaches legacy worn stacks so new rewards never inherit trained levels', () => {
  const f = fixture(); try {
    const id = addItem(f.player, BASE, 3).id;
    getHeroes(f.player).heroes[0].weapon_list = [{ id, base_id: BASE, pos: 1, lev: 0 }]; f.player.markDirty('hero');
    addByLabel(f.player, 'coin', 100000); f.player.flush(true);
    assert.equal(f.call(20022, { hero_id: 1, pos: 1 }).res, 1);
    addItem(f.player, BASE, 1); f.player.flush(true);
    assert.equal(findItemById(f.reload(), id)?.num, 1);
    assert.equal(findItemById(f.reload(), id)?.lev, 1);
    const spares = getBag(f.reload()).items.filter(i => i.base_id === BASE && i.id !== id);
    assert.equal(spares.reduce((sum, i) => sum + i.num, 0), 3);
    assert.ok(spares.every(i => Number(i.lev ?? 0) === 0 && getExattr(i.exattr, 2) === 0));
  } finally { f.db.close(); }
});
