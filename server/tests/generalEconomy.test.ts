import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { GeneralModule, getGeneralSave } from '../src/game/modules/general.ts';
import { HeroModule, createHero, getHeroes } from '../src/game/modules/hero.ts';
import { computeFightCapacity } from '../src/game/modules/role.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { addItem, countItem, getBag } from '../src/game/services/item.ts';
import { getRes, getWallet, addRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { getDungeonSave } from '../src/game/services/dungeonState.ts';

const data = new GameData('data/config');
const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'general-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'GeneralProof', lev: 160, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(repo, row), packets: { cmd: number; data: any }[] = [], handlers = new Map<number, any>();
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1792450000, log: { info() {}, error() {}, warn() {} }, getOnline: () => session };
  const session: any = { player, world, send(cmd: number, value: any) {
    if (cmd >= 30301 && cmd <= 30305) encodeFrame(cmd, schemas[cmd], value);
    packets.push({ cmd, data: structuredClone(value) });
  } };
  new GeneralModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  new HeroModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  player.set('hero', { heroes: [createHero(105010, 1, 100, 5), createHero(105060, 2, 100, 5)], next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '6': 1 } });
  addItem(player, 1000120, 10); addItem(player, 1000130, 500); getGeneralSave(player); player.flush(true);
  const call = (cmd: number, args = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session }); };
  const last = (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data;
  const state = (subject = player) => structuredClone({ heroes: getHeroes(subject), general: getGeneralSave(subject), bag: getBag(subject), wallet: getWallet(subject) });
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  return { db, repo, player, packets, call, last, state, reload, world, session, enter: () => new GeneralModule().onEnter({ world, session } as any) };
}

function withRoll<T>(value: number, action: () => T): T {
  const random = Math.random; Math.random = () => value;
  try { return action(); } finally { Math.random = random; }
}

test('frozen trial participant cannot start or save a replacement, but a pending replacement can be cancelled', () => {
  const f = fixture();
  try {
    const lock = () => {
      getDungeonSave(f.player).endlessRun = { positions: { '6': 1 }, hpMax: { '1': 10000 }, hp: { '1': 0 }, buffId: 10001, buffUntil: 5 };
      f.player.markDirty('dungeon');
    };
    lock(); f.player.flush(true); const before = f.state();
    f.call(30303, { id: 1 }); assert.equal(f.last(30303).res, 0); assert.match(f.last(30303).msg, /试练塔/);
    assert.deepEqual(f.state(), before); assert.deepEqual(f.state(f.reload()), before);
    delete getDungeonSave(f.player).endlessRun; f.player.markDirty('dungeon');
    withRoll(.5, () => f.call(30303, { id: 1 })); assert.equal(f.last(30303).res, 1);
    lock(); f.player.flush(true); const pending = f.state();
    f.call(30304, { id: 1 }); assert.equal(f.last(30304).res, 0); assert.match(f.last(30304).msg, /试练塔/);
    assert.deepEqual(f.state(), pending); assert.deepEqual(f.state(f.reload()), pending);
    f.call(30305, { id: 1 }); assert.equal(f.last(30305).res, 1);
    assert.deepEqual(getGeneralSave(f.player).pending, {});
    assert.equal(getHeroes(f.player).heroes[0].base_id, before.heroes.heroes[0].base_id);
  } finally { f.db.close(); }
});

test('general recruitment validates every request before spending any order', () => {
  const f = fixture(); try {
    getHeroes(f.player).max_num = 11; f.player.markDirty('hero'); f.player.flush(true);
    const before = f.state();
    for (const args of [{ realm_id: 1, times: 0 }, { realm_id: 1, times: -1 },
      { realm_id: 1, times: 1.5 }, { realm_id: 1, times: 11 }, { realm_id: 999, times: 1 }]) {
      withRoll(0.5, () => f.call(30301, args)); assert.equal(f.last(30301).res, 0); assert.deepEqual(f.state(), before);
      assert.deepEqual(f.state(f.reload()), before); assert.equal(f.packets.length, 1);
    }
  } finally { f.db.close(); }
});

test('general successful ten-draw grants configured chosen-realm fragments and guaranteed rewards atomically', () => {
  const f = fixture(); try {
    withRoll(0.5, () => f.call(30301, { realm_id: 1, times: 10 })); assert.equal(f.last(30301).res, 1);
    assert.equal(getHeroes(f.player).heroes.length, 2); assert.equal(countItem(f.player, 1000120), 0);
    assert.equal(countItem(f.player, 1000130), 700); assert.equal(getRes(f.player, RES_ATTR.jade), 10); assert.equal(countItem(f.player, 18), 0);
    assert.equal(countItem(f.player, 104020), 300);
    assert.deepEqual(f.state(f.reload()), f.state());
    const before = f.state(); f.call(30301, { realm_id: 1, times: 1 }); assert.equal(f.last(30301).res, 0); assert.deepEqual(f.state(), before);
  } finally { f.db.close(); }
});

test('general all four native weighted pools follow exact boundaries and retain partial national fragments', () => {
  for (const realm of [1, 2, 3, 4]) {
    const pool = data.records<any>('general_data', '5').filter(row => Number(row.realm) === realm);
    const total = pool.reduce((sum, row) => sum + Number(row.tex), 0);
    let offset = 0;
    for (const row of pool) {
      const f = fixture(); try {
        withRoll((offset + Number(row.tex) / 2) / total, () => f.call(30301, { realm_id: realm, times: 1 }));
        assert.equal(f.last(30301).res, 1);
        const notice = f.last(17021); assert.equal(notice.notice_type, 5);
        assert.ok(f.packets.findIndex(p => p.cmd === 17021) < f.packets.findIndex(p => p.cmd === 30301));
        assert.equal(getHeroes(f.player).heroes.length, 2); assert.equal(countItem(f.player, row.item_id), row.number);
        assert.ok(notice.list.some(r => r.base_id === row.item_id && r.num === row.number));
        assert.equal(getRes(f.player, RES_ATTR.jade), 1); assert.equal(countItem(f.player, 1000130), 520);
        assert.equal(countItem(f.player, 1000120), 9); assert.deepEqual(f.state(f.reload()), f.state());
      } finally { f.db.close(); }
      offset += Number(row.tex);
    }
  }
});

test('general full hero bags retain all configured fragments instead of losing draws or inventing free heroes', () => {
  const f = fixture(); try {
    getHeroes(f.player).max_num = 2; f.player.markDirty('hero');
    withRoll(0, () => f.call(30301, { realm_id: 1, times: 10 })); assert.equal(f.last(30301).res, 1);
    assert.equal(getHeroes(f.player).heroes.length, 2); assert.equal(countItem(f.player, 100030), 150);
    assert.equal(getRes(f.player, RES_ATTR.jade), 10); assert.equal(countItem(f.player, 1000130), 700);
    addItem(f.player, 1000120, 10); f.player.flush(true);
    let index = 0; const random = Math.random; Math.random = () => index++ === 0 ? 0 : 0.5;
    try { f.call(30301, { realm_id: 1, times: 10 }); } finally { Math.random = random; }
    assert.equal(f.last(30301).res, 1); assert.equal(getHeroes(f.player).heroes.length, 2);
    assert.equal(countItem(f.player, 100030), 165); assert.equal(countItem(f.player, 104020), 270);
    assert.equal(getRes(f.player, RES_ATTR.jade), 20); assert.deepEqual(f.state(f.reload()), f.state());
  } finally { f.db.close(); }
});

test('general preview survives re-login and blocks another replacement until cancellation without refund or hero changes', () => {
  const f = fixture(); try {
    const hero = structuredClone(getHeroes(f.player).heroes[0]);
    f.call(30303, { id: 1 }); assert.equal(f.last(30303).res, 1); const replacement = f.last(30303).base_id;
    assert.notEqual(replacement, hero.base_id); assert.equal(countItem(f.player, 1000130), 400);
    assert.deepEqual(getHeroes(f.player).heroes[0], hero); assert.deepEqual(f.state(f.reload()), f.state());
    f.call(30302); assert.deepEqual(f.last(30302).change_list, [{ id: 1, base_id: replacement }]);
    const before = f.state(); f.call(30303, { id: 2 }); assert.equal(f.last(30303).res, 0); assert.deepEqual(f.state(), before);
    f.call(30305, { id: 1 }); assert.equal(f.last(30305).res, 1); assert.equal(countItem(f.player, 1000130), 400);
    assert.deepEqual(getHeroes(f.player).heroes[0], hero); assert.deepEqual(getGeneralSave(f.player).pending, {});
    assert.deepEqual(f.state(f.reload()), f.state());
  } finally { f.db.close(); }
});

test('general saving a replacement preserves levels and all equipment and formation, consumes no second jade, and cannot repeat', () => {
  const f = fixture(); try {
    const hero = getHeroes(f.player).heroes[0]; hero.stage = 4;
    hero.eqm_list.push({ pos: 1, id: 50, base_id: 5001010, lev: 7 }); f.player.markDirty('hero');
    const before = structuredClone(hero); f.call(30303, { id: 1 }); const replacement = f.last(30303).base_id;
    f.call(30304, { id: 1 }); assert.equal(f.last(30304).res, 1);
    assert.deepEqual(getHeroes(f.player).heroes[0], { ...before, base_id: replacement });
    assert.equal(countItem(f.player, 1000130), 400); assert.deepEqual(f.player.get('formation', () => ({})), { pos: { '6': 1 } });
    assert.deepEqual(f.state(f.reload()), f.state()); assert.ok(f.packets.some(p => p.cmd === 12011));
    const after = f.state(); f.call(30304, { id: 1 }); assert.equal(f.last(30304).res, 0); assert.deepEqual(f.state(), after);
  } finally { f.db.close(); }
});

test('general replacement charges the actual native four-star and five-star jade prices with exact affordability', () => {
  const source = fs.readFileSync('../client/js/main.min_e2686cb9.js', 'utf8');
  const nativePrices = source.match(/ZHCS_SGC=(\[[^\]]+\])/); assert.ok(nativePrices);
  const prices = JSON.parse(nativePrices[1]);
  for (const star of [4, 5]) {
    const f = fixture(); try {
      const hero = getHeroes(f.player).heroes[0];
      hero.base_id = Number(Object.entries(data.sheet('hero_data', 'heroBase')).find(([, row]: any) => Number(row.star) === star && Number(row.realm) === 1)![0]);
      hero.star = star; f.player.markDirty('hero');
      const cost = prices[star]; assert.equal(cost, star === 4 ? 20 : 100);
      const bag = getBag(f.player); bag.items.find(item => item.base_id === 1000130)!.num = cost - 1; f.player.markDirty('bag'); f.player.flush(true);
      const before = f.state(); f.call(30303, { id: 1 }); assert.equal(f.last(30303).res, 0); assert.deepEqual(f.state(), before);
      addItem(f.player, 1000130, 1); f.call(30303, { id: 1 }); assert.equal(f.last(30303).res, 1);
      assert.equal(countItem(f.player, 1000130), 0); assert.deepEqual(f.state(f.reload()), f.state());
      f.call(30305, { id: 1 }); assert.equal(f.last(30305).res, 1); assert.equal(countItem(f.player, 1000130), 0);
    } finally { f.db.close(); }
  }
});

test('general pending preview preserves live roster attributes, main power and battle skills across re-login', () => {
  const f = fixture(); try {
    const module = new HeroModule(), hero = getHeroes(f.player).heroes[0];
    const before = module.heroToProto(hero, data, f.player), power = computeFightCapacity(f.player, data);
    const units = () => ourUnits({ world: f.world, session: f.session } as any, f.player).map(unit =>
      ({ base_id: unit.base_id, hp: unit.hp_max, normal_skill: unit.normal_skill, anger_skill: unit.anger_skill, attrs: unit.combatAttrs }));
    const battle = units(); f.call(30303, { id: 1 }); const replacement = f.last(30303).base_id;
    assert.notEqual(replacement, hero.base_id);
    assert.deepEqual(module.heroToProto(hero, data, f.player), { ...before, replace_status: 1 });
    assert.equal(computeFightCapacity(f.player, data), power); assert.deepEqual(units(), battle);
    const reloaded = f.reload();
    assert.deepEqual(module.heroToProto(getHeroes(reloaded).heroes[0], data, reloaded), { ...before, replace_status: 1 });
    f.call(30302); assert.equal(f.last(30302).change_list[0].base_id, replacement);
    f.call(30304, { id: 1 }); assert.equal(f.last(30304).res, 1);
    assert.ok(f.packets.findIndex(p => p.cmd === 20000) < f.packets.findIndex(p => p.cmd === 30304));
    const saved = module.heroToProto(hero, data, f.player); assert.equal(saved.base_id, replacement); assert.equal(saved.replace_status, 0);
    assert.equal(saved.fc, computeFightCapacity(f.player, data)); assert.equal(units()[0].base_id, replacement);
    assert.equal(units()[0].anger_skill, Number(data.record<any>('hero_data', 'heroBase', replacement).anger_skill));
  } finally { f.db.close(); }
});

test('general pending hero cannot be sacrificed or used as star or awakening material, but cancellation releases it', () => {
  for (const mode of ['sacrifice', 'star', 'wake']) {
    const f = fixture(); try {
      const pending = getHeroes(f.player).heroes[0]; pending.lev = 1; f.player.markDirty('hero'); f.player.set('formation', { pos: {} });
      f.call(30303, { id: 1 }); assert.equal(f.last(30303).res, 1);
      const group = (...ids: number[]) => ({ ids: ids.map(id => ({ id })), item_ids: [] });
      let command = 20012, args: any = { ids: [{ id: 1 }] };
      if (mode !== 'sacrifice') {
        getHeroes(f.player).heroes[1] = createHero(105010, 2, 1, mode === 'wake' ? 10 : 5);
        if (mode === 'wake') {
          // Exercise consumption protection independently of the target-star guard.
          pending.star = 6; getHeroes(f.player).heroes.push(createHero(105020, 3, 1, 9));
          command = 20015; args = { id: 2, loss_list: [group(1), group(3)] };
        } else {
          const point = Number(data.record<any>('hero_data', 'heroBase', 105010).point_hero);
          getHeroes(f.player).heroes.push(createHero(point, 3, 1, 5), ...[4, 5, 6].map(id => createHero(105020, id, 1, 5)));
          command = 20006; args = { id: 2, loss_list: [group(1), group(3), group(4, 5, 6)] };
        }
        addItem(f.player, 1000050, 50000); f.player.markDirty('hero');
      }
      f.player.flush(true); const before = f.state(); f.call(command, args); assert.equal(f.last(command).res, 0);
      assert.deepEqual(f.state(), before); assert.deepEqual(f.state(f.reload()), before);
      f.call(30305, { id: 1 }); assert.equal(f.last(30305).res, 1);
      f.call(command, args); assert.equal(f.last(command).res, 1);
    } finally { f.db.close(); }
  }
});

test('general pending target cannot change star and saving revalidates realm and star without losing the choice', () => {
  const f = fixture(); try {
    f.call(30303, { id: 1 }); const replacement = f.last(30303).base_id, before = f.state();
    f.call(20006, { id: 1, loss_list: [] }); assert.equal(f.last(20006).res, 0); assert.match(f.last(20006).msg, /置换/);
    assert.deepEqual(f.state(), before);
    const pending = getGeneralSave(f.player).pending;
    for (const target of [Number(Object.entries(data.sheet('hero_data', 'heroBase')).find(([, row]: any) => Number(row.realm) === 2 && Number(row.star) === 5)![0]),
      Number(Object.entries(data.sheet('hero_data', 'heroBase')).find(([, row]: any) => Number(row.realm) === 1 && Number(row.star) === 4)![0])]) {
      pending['1'] = target; f.player.markDirty('general'); f.player.flush(true); const invalid = f.state();
      f.call(30304, { id: 1 }); assert.equal(f.last(30304).res, 0); assert.deepEqual(f.state(), invalid);
    }
    pending['1'] = replacement; f.player.markDirty('general'); f.call(30304, { id: 1 }); assert.equal(f.last(30304).res, 1);
  } finally { f.db.close(); }
});

test('legacy jade-disc stacks migrate exactly once to native jade wallet with rollback and durable retry', () => {
  const f = fixture(); try {
    addRes(f.player, RES_ATTR.jade, 7); addItem(f.player, 18, 10, 0); addItem(f.player, 18, 15, 1);
    f.player.flush(true); const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('jade-migrate-failure'); });
    f.enter(); assert.deepEqual(f.state(), before); assert.deepEqual(f.state(f.reload()), before); assert.equal(f.packets.length, 0);
    f.repo.transaction = transaction; f.enter();
    assert.equal(countItem(f.player, 18), 0); assert.equal(getRes(f.player, RES_ATTR.jade), 32);
    assert.ok(f.packets.some(packet => packet.cmd === 12011 && packet.data.jade === 32));
    const after = f.state(); f.enter(); assert.deepEqual(f.state(), after); assert.deepEqual(f.state(f.reload()), after);
  } finally { f.db.close(); }
});

test('legacy resource migration preserves independent jade, secret points and stones and never converts exchange or migration items', () => {
  const f = fixture(); try {
    for (const [baseId, num] of [[5, 20], [16, 30], [17, 40], [18, 5], [55, 60], [63, 200], [83, 2], [53, 3]]) addItem(f.player, baseId, num);
    f.player.flush(true); const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
    f.repo.transaction = action => transaction(() => { action(); throw Error('resources-migrate-failure'); });
    f.enter(); assert.deepEqual(f.state(), before); assert.deepEqual(f.state(f.reload()), before);
    f.repo.transaction = transaction; f.enter();
    for (const [baseId, attr, num] of [[5, RES_ATTR.hero_soul, 20], [16, RES_ATTR.artifact_soul, 30],
      [17, RES_ATTR.strategy, 40], [18, RES_ATTR.jade, 5], [55, RES_ATTR.attr_assets_secret, 60], [63, RES_ATTR.knife_stone, 200]]) {
      assert.equal(countItem(f.player, baseId), 0); assert.equal(getRes(f.player, attr), num);
    }
    assert.equal(countItem(f.player, 83), 2); assert.equal(countItem(f.player, 53), 3);
    const migrated = f.state(); f.enter(); assert.deepEqual(f.state(), migrated); assert.deepEqual(f.state(f.reload()), migrated);
  } finally { f.db.close(); }
});

for (const [cmd, args] of [[30301, { realm_id: 1, times: 10 }], [30303, { id: 1 }], [30304, { id: 1 }], [30305, { id: 1 }]] as const) {
  test(`general ${cmd} rolls back all database writes, assets, heroes and pending choices before returning failure`, () => {
    const f = fixture(); try {
      if (cmd === 30304 || cmd === 30305) { f.call(30303, { id: 1 }); assert.equal(f.last(30303).res, 1); }
      const before = f.state(), transaction = f.repo.transaction.bind(f.repo);
      f.repo.transaction = action => transaction(() => { action(); throw Error('general-write-failure'); });
      f.call(cmd, args); assert.equal(f.last(cmd).res, 0); assert.deepEqual(f.state(), before);
      assert.deepEqual(f.state(f.reload()), before); assert.equal(f.packets.length, 1);
      f.repo.transaction = transaction; f.call(cmd, args); assert.equal(f.last(cmd).res, 1);
      assert.deepEqual(f.state(f.reload()), f.state());
    } finally { f.db.close(); }
  });
}
