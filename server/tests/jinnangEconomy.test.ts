import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { JinnangModule, getJinnangSave } from '../src/game/modules/jinnang.ts';
import { createHero, getHeroes } from '../src/game/modules/hero.ts';
import { addEquipItem, addItem, getBag, countItem, getExattr } from '../src/game/services/item.ts';
import { addByLabel, getByLabel, getWallet } from '../src/game/services/wallet.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'jinnang-economy', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'Silk', lev: 190, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.set('hero', { heroes: [createHero(105010, 1, 100, 15), createHero(105060, 2, 100, 15)], next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: {} }); getBag(player); getWallet(player); getJinnangSave(player); player.flush(true);
  const handlers = new Map<number, any>(), packets: { cmd: number; data: any }[] = [];
  const world: any = { now: () => 1792741200, deps: { ...WORLD_DEPS(data), repo }, log: { info() {}, error() {} } };
  const session: any = { player, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
  new JinnangModule().register({ on: (cmd, fn) => handlers.set(cmd, fn) });
  const call = (cmd: number, value = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: value, session, world }); return packets.findLast(p => p.cmd === cmd)?.data; };
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  const snapshot = (p = player) => structuredClone({ hero: getHeroes(p), bag: getBag(p), wallet: getWallet(p), silk: getJinnangSave(p) });
  const fund = () => { addItem(player, 1000151, 10000); addByLabel(player, 'strategy', 10000); player.flush(true); };
  const worn = (base = 9070020, pos = 11, heroId = 1) => {
    const id = getBag(player).next_id++; player.markDirty('bag');
    getHeroes(player).heroes.find(h => h.id === heroId)!.jinnang_list.push({ id, base_id: base, pos, exattr: [] }); player.markDirty('hero'); player.flush(true); return id;
  };
  return { db, repo, player, call, reload, snapshot, fund, worn, packets, world };
}

test('jinnang replacement list includes other heroes across all slots without a request pos', () => {
  const f = fixture(); try {
    f.worn(9030010, 3, 2); f.worn(9070010, 11, 2); f.worn(9030020, 1, 1);
    const list = f.call(20033, { hero_id: 1 }).list;
    assert.deepEqual(list.map((e: any) => [e.hero_id, e.pos, e.base_id]), [[2, 3, 9030010], [2, 11, 9070010]]);
    assert.ok(list.every((e: any) => e.hero_name));
  } finally { f.db.close(); }
});

test('jinnang native bag source and hero source use the actual red or gold item cost and publish before success', () => {
  for (const source of [1, 2]) for (const [base, fee] of [[9070020, 300], [9070010, 1000]]) {
    const f = fixture(); try {
      f.fund(); const id = source === 1 ? addEquipItem(f.player, base).id : f.worn(base); f.player.flush(true);
      assert.equal(f.call(20034, { hero_id: source === 1 ? 0 : 1, item_id: id, type: source }).res, 1);
      assert.equal(getByLabel(f.reload(), 'strategy'), 10000 - fee); assert.equal(countItem(f.reload(), 1000151), 10000 - fee);
      const e = source === 1 ? getBag(f.reload()).items.find(i => i.id === id)! : getHeroes(f.reload()).heroes[0].jinnang_list[0];
      assert.ok(getExattr(e.exattr, 30)); assert.ok(getExattr(e.exattr, 32)); assert.equal(getExattr(e.exattr, 34), 0);
      assert.ok(f.packets.findIndex(p => p.cmd === (source === 1 ? 17000 : 20002)) < f.packets.findIndex(p => p.cmd === 20034));
      assert.equal(f.call(20035, { hero_id: source === 1 ? 0 : 1, item_id: id, type: source }).res, 1);
      const saved = source === 1 ? getBag(f.reload()).items.find(i => i.id === id)! : getHeroes(f.reload()).heroes[0].jinnang_list[0];
      assert.equal(getExattr(saved.exattr, 34), getExattr(e.exattr, 30));
      assert.equal(getExattr(saved.exattr, 36), getExattr(e.exattr, 32));
      assert.equal(getExattr(saved.exattr, 30), 0); assert.equal(getExattr(saved.exattr, 32), 0);
      const before = f.snapshot(); assert.equal(f.call(20035, { hero_id: source === 1 ? 0 : 1, item_id: id, type: source }).res, 0); assert.deepEqual(f.snapshot(), before);
    } finally { f.db.close(); }
  }
});

test('jinnang recast rejects normal silk, wrong source, fractional ids and malformed candidates without charges', () => {
  const f = fixture(); try {
    f.fund(); const id = f.worn(), normal = f.worn(9030010, 1); const before = f.snapshot();
    for (const args of [{ hero_id: 1, item_id: normal, type: 2 }, { hero_id: 1, item_id: id, type: 1 }, { hero_id: 1, item_id: id, type: 3 }, { hero_id: 1.5, item_id: id, type: 2 }, { hero_id: 1, item_id: id + 0.5, type: 2 }]) {
      assert.equal(f.call(20034, args).res, 0); assert.deepEqual(f.snapshot(), before);
    }
    getHeroes(f.player).heroes[0].jinnang_list[0].exattr = [{ type: 30, target: 0, value: 999999, desc: '' }]; f.player.markDirty('hero'); f.player.flush(true);
    const bad = f.snapshot(); assert.equal(f.call(20035, { hero_id: 1, item_id: id, type: 2 }).res, 0); assert.deepEqual(f.snapshot(), bad);
  } finally { f.db.close(); }
});

test('jinnang wear uses infoBase type, exact slot gates and duplicate rules before changing inventory', () => {
  const f = fixture(); try {
    const normal = addEquipItem(f.player, 9030010), special = addEquipItem(f.player, 9070020); f.player.flush(true);
    const before = f.snapshot();
    for (const args of [{ hero_id: 1, pos: 11, item_id: normal.id }, { hero_id: 1, pos: 1, item_id: special.id }, { hero_id: 1, pos: 1.5, item_id: normal.id }, { hero_id: 1.5, pos: 1, item_id: normal.id }]) {
      assert.equal(f.call(20030, args).res, 0); assert.deepEqual(f.snapshot(), before);
    }
    assert.equal(f.call(20030, { hero_id: 1, pos: 1, item_id: normal.id }).res, 1);
    const second = addEquipItem(f.player, 9030010); f.player.flush(true); const duplicate = f.snapshot();
    assert.equal(f.call(20030, { hero_id: 1, pos: 2, item_id: second.id }).res, 0); assert.deepEqual(f.snapshot(), duplicate);
    assert.equal(f.call(20030, { hero_id: 1, pos: 11, item_id: special.id }).res, 1);
    assert.equal(getHeroes(f.reload()).heroes[0].jinnang_list.length, 2);
  } finally { f.db.close(); }
});

test('jinnang swaps validate destination unlocks and preserve same hero slot identities', () => {
  const f = fixture(); try {
    const a = f.worn(9030010, 1), b = f.worn(9030020, 2), s = f.worn(9070020, 11);
    assert.equal(f.call(20032, { src_hero_id: 1, src_pos: 1, tar_hero_id: 1, tar_pos: 2 }).res, 1);
    const h = getHeroes(f.reload()).heroes[0]; assert.equal(h.jinnang_list.find(e => e.pos === 2)?.id, a); assert.equal(h.jinnang_list.find(e => e.pos === 1)?.id, b);
    const before = f.snapshot();
    for (const args of [{ src_hero_id: 1, src_pos: 1, tar_hero_id: 1, tar_pos: 1 }, { src_hero_id: 1, src_pos: 11, tar_hero_id: 2, tar_pos: 1 }, { src_hero_id: 1, src_pos: 1, tar_hero_id: 2, tar_pos: 0 }]) {
      assert.equal(f.call(20032, args).res, 0); assert.deepEqual(f.snapshot(), before);
    }
    getHeroes(f.player).heroes[1].star = 6; f.player.markDirty('hero'); f.player.flush(true);
    assert.equal(f.call(20032, { src_hero_id: 1, src_pos: 11, tar_hero_id: 2, tar_pos: 11 }).res, 0);
    assert.equal(getHeroes(f.reload()).heroes[0].jinnang_list.find(e => e.id === s)?.pos, 11);
  } finally { f.db.close(); }
});

test('ordinary silk hero allowlists reject wear and both directions of replacement without changing storage', () => {
  const f = fixture(); try {
    const item = addEquipItem(f.player, 9040010); f.player.flush(true);
    const before = f.snapshot();
    assert.equal(f.call(20030, { hero_id: 1, pos: 1, item_id: item.id }).res, 0);
    assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
    getHeroes(f.player).heroes[1].base_id = 105070; f.player.markDirty('hero'); f.player.flush(true);
    assert.equal(f.call(20030, { hero_id: 2, pos: 1, item_id: item.id }).res, 1);
    f.worn(9030010, 2, 1);
    const worn = f.snapshot();
    for (const args of [
      { src_hero_id: 2, src_pos: 1, tar_hero_id: 1, tar_pos: 1 },
      { src_hero_id: 1, src_pos: 2, tar_hero_id: 2, tar_pos: 1 },
    ]) {
      assert.equal(f.call(20032, args).res, 0);
      assert.deepEqual(f.snapshot(), worn); assert.deepEqual(f.snapshot(f.reload()), worn);
      assert.equal(f.packets.some(p => p.cmd === 20002 || p.cmd === 17000), false);
    }
  } finally { f.db.close(); }
});

for (const base of [9060060, 9060070, 9060085, 9060086]) {
  test(`single-wearer silk ${base} rejects roster duplicates but permits replacement, transfer, removal and re-equip`, () => {
    const f = fixture(); try {
      const allowed = Object.values(data.record<{ limit: Record<string, string> }>('hero_jinnang_data', 'infoBase', base)!.limit).map(Number);
      const heroes = getHeroes(f.player).heroes;
      heroes[0].base_id = allowed[0]; heroes[1].base_id = allowed[1];
      f.player.markDirty('hero');
      const first = addEquipItem(f.player, base), second = addEquipItem(f.player, base); f.player.flush(true);
      assert.equal(f.call(20030, { hero_id: 1, pos: 1, item_id: first.id }).res, 1);
      // The wearer need not be in a battle formation to reserve this item type.
      const before = f.snapshot();
      assert.equal(f.call(20030, { hero_id: 2, pos: 1, item_id: second.id }).res, 0);
      assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
      assert.equal(f.call(20030, { hero_id: 1, pos: 1, item_id: second.id }).res, 1);
      assert.ok(getBag(f.reload()).items.some(e => e.id === first.id));
      assert.equal(f.call(20032, { src_hero_id: 1, src_pos: 1, tar_hero_id: 1, tar_pos: 2 }).res, 1);
      f.worn(9030010, 3, 2);
      assert.equal(f.call(20032, { src_hero_id: 1, src_pos: 2, tar_hero_id: 2, tar_pos: 3 }).res, 1);
      assert.equal(getHeroes(f.reload()).heroes[1].jinnang_list.find(e => e.pos === 3)?.id, second.id);
      const transferred = f.snapshot();
      assert.equal(f.call(20030, { hero_id: 1, pos: 1, item_id: first.id }).res, 0);
      assert.deepEqual(f.snapshot(), transferred);
      assert.equal(f.call(20031, { hero_id: 2, pos: 3 }).res, 1);
      assert.equal(f.call(20030, { hero_id: 1, pos: 1, item_id: first.id }).res, 1);
      assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    } finally { f.db.close(); }
  });
}

test('jinnang operations atomically roll back partially persisted modules and retry without phantom success', () => {
  for (const cmd of [20030, 20031, 20032, 20034, 20035, 20037]) {
    const f = fixture(); try {
      f.fund(); const id = cmd === 20030 ? addEquipItem(f.player, 9030010).id : f.worn();
      if (cmd === 20035) assert.equal(f.call(20034, { hero_id: 1, item_id: id, type: 2 }).res, 1);
      f.player.flush(true);
      const args = cmd === 20030 ? { hero_id: 1, pos: 1, item_id: id } : cmd === 20032 ? { src_hero_id: 1, src_pos: 11, tar_hero_id: 2, tar_pos: 11 } : cmd === 20037 ? { skill_list: [{ skill_id: 1012 }] } : { hero_id: 1, pos: 11, item_id: id, type: 2 };
      const before = f.snapshot(), persist = f.repo.saveModule.bind(f.repo);
      f.repo.saveModule = (rid, key, value) => { persist(rid, key, value); throw Error('injected silk save failure'); };
      assert.equal(f.call(cmd, args).res, 0, String(cmd)); assert.deepEqual(f.snapshot(), before); assert.deepEqual(f.snapshot(f.reload()), before);
      assert.equal(f.packets.some(p => p.cmd === 20002 || p.cmd === 17000 || p.cmd === 12011 || (p.cmd === cmd && p.data.res === 1)), false);
      f.repo.saveModule = persist; assert.equal(f.call(cmd, args).res, 1, String(cmd)); assert.deepEqual(f.snapshot(f.reload()), f.snapshot());
    } finally { f.db.close(); }
  }
});

test('jinnang lucky recast counts red and gold separately, survives dates and guarantees a saved wish after the configured threshold', () => {
  const f = fixture(); try {
    f.fund(); const red = f.worn(), gold = f.worn(9070010, 12);
    assert.equal(f.call(20037, { skill_list: [{ skill_id: 1012 }] }).res, 1);
    assert.deepEqual(f.call(20038, { type: 3 }), { type: 3, count: 0, max_count: 10, if_free: 0 });
    for (let i = 0; i < 10; i++) assert.equal(f.call(20034, { hero_id: 1, item_id: red, type: 2 }).res, 1);
    assert.deepEqual(f.call(20038, { type: 3 }), { type: 3, count: 10, max_count: 10, if_free: 0 });
    assert.deepEqual(f.call(20038, { type: 4 }), { type: 4, count: 0, max_count: 20, if_free: 0 });
    f.world.now = () => 1792827600;
    assert.equal(f.call(20038, { type: 3 }).count, 10);
    assert.equal(f.call(20034, { hero_id: 1, item_id: red, type: 2 }).res, 1);
    const e = getHeroes(f.reload()).heroes[0].jinnang_list.find(e => e.id === red)!;
    assert.ok([30, 31].some(k => getExattr(e.exattr, k) === 1012)); assert.equal(f.call(20038, { type: 3 }).count, 0);
    assert.equal(f.call(20034, { hero_id: 1, item_id: gold, type: 2 }).res, 1);
    assert.equal(f.call(20038, { type: 4 }).count, 1); assert.equal(f.call(20038, { type: 3 }).count, 0);
    assert.equal(getByLabel(f.reload(), 'strategy'), 5700); assert.equal(countItem(f.reload(), 1000151), 5700);
  } finally { f.db.close(); }
});

test('jinnang wish list accepts the native four valid advanced skill keys and missing configuration never makes recast free', () => {
  const f = fixture(); try {
    const before = f.snapshot();
    for (const skill_list of [[{ skill_id: 1012.5 }], [{ skill_id: 99999 }], [{ skill_id: 1011 }], [1012, 1022, 1032, 1042, 1052].map(skill_id => ({ skill_id }))]) {
      assert.equal(f.call(20037, { skill_list }).res, 0); assert.deepEqual(f.snapshot(), before);
    }
    f.fund(); const id = f.worn(); const current = f.snapshot(), original = data.record.bind(data);
    data.record = ((table: string, sheet: string, key: any) => table === 'hero_jinnang_data' && sheet === 'costCfg' && key === 'special_red_recast_loss' ? undefined : original(table, sheet, key)) as any;
    try { assert.equal(f.call(20034, { hero_id: 1, item_id: id, type: 2 }).res, 0); assert.deepEqual(f.snapshot(), current); } finally { data.record = original; }
  } finally { f.db.close(); }
});

test('jinnang red and gold candidates match the BWXX item descriptions and a consumed lucky opportunity requires a wish', () => {
  const f = fixture(); try {
    f.fund(); const red = f.worn(), gold = f.worn(9070010, 12);
    for (const [id, quality, count] of [[red, 3, 10], [gold, 4, 5]]) for (let i = 0; i < count; i++) {
      assert.equal(f.call(20034, { hero_id: 1, item_id: id, type: 2 }).res, 1);
      const e = getHeroes(f.reload()).heroes[0].jinnang_list.find(e => e.id === id)!, skills = [30, 31].map(k => getExattr(e.exattr, k)).filter(Boolean);
      const levels = skills.map(s => data.record<{ lev: number }>('hero_jinnang_data', 'skillCfg', s)!.lev);
      if (quality === 3) {
        assert.ok((skills.length === 1 && levels[0] === 2) || (skills.length === 2 && levels.includes(1)));
        assert.equal(getExattr(e.exattr, 33), 0);
      } else { assert.equal(skills.length, 2); assert.ok(levels.includes(2)); assert.ok(getExattr(e.exattr, 33)); }
      assert.ok(getExattr(e.exattr, 32));
      assert.equal(f.call(20035, { hero_id: 1, item_id: id, type: 2 }).res, 1);
    }
    const before = f.snapshot(); assert.equal(f.call(20034, { hero_id: 1, item_id: red, type: 2 }).res, 0); assert.deepEqual(f.snapshot(), before);
  } finally { f.db.close(); }
});
