import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { AdventureModule, getAdvSave, EType } from '../src/game/modules/adventure.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { countItem } from '../src/game/services/item.ts';
import { addRes, getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { encodeFrame } from '../src/net/codec.ts';

const data = new GameData('data/config');
const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));

test('adventure saved awakened enemy keeps its level in preview, battle and subsequent stored life', () => {
  const f = fixture();
  try {
    f.select(); const id = f.guard(), save = getAdvSave(f.player);
    save.grid[String(id)].foe = { baseId: 205140, lev: 100, star: 10, wakeLev: 1, hp: 500000, hpMax: 500000 };
    f.player.set('adv', save); f.player.flush(true);
    f.call(11077, { grid_id: id });
    assert.equal(f.last(11077).hero_list[0].wake_lev, 1);
    f.call(11066, { grid_id: id, hero_id: 1, is_skip: 0 });
    assert.equal(f.last(11066).res, 1);
    assert.equal(f.last(14002).role_list[1].hero_list[0].wake_lev, 1);
    const after = getAdvSave(f.player).grid[String(id)];
    if (after.foe) assert.equal(after.foe.wakeLev, 1);
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'adventure-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'AdvProof', career: 0, sex: 1, realm: 1, lev: 100, gold: 0 });
  const player = new Player(repo, row);
  player.set('hero', { heroes: [createHero(105010, 1, 100, 10), createHero(105060, 2, 100, 10)], next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '2': 2 } });
  const packets: { cmd: number; data: any }[] = [], handlers = new Map<number, any>();
  let now = 1800000000;
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now, log: { info() {}, error() {} } };
  world.deps.config.newbieProtection = { enabled: false };
  const session: any = { player, world, send(cmd: number, value: any) {
    encodeFrame(cmd, schemas[cmd], value, { fillDefaults: cmd === 14002 });
    packets.push({ cmd, data: structuredClone(value) });
  } };
  new AdventureModule().register({ on: (cmd, handler) => handlers.set(cmd, handler) });
  const call = (cmd: number, args: Record<string, unknown> = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, world, session }); return packets; };
  const last = (cmd: number) => packets.findLast(packet => packet.cmd === cmd)?.data;
  const reload = () => new Player(repo, repo.getRole(player.rid)!);
  const ctx: any = { session, world };
  const select = () => { call(11065, { list: [{ id: 1 }, { id: 2 }] }); assert.equal(last(11065).res, 1); };
  const guard = () => {
    const save = getAdvSave(player), g = Object.values(save.grid).find(g => g.etype === EType.guard)!;
    g.isOpen = 1; player.set('adv', save); player.flush(true); return g.id;
  };
  call(11060, { sign: 2 });
  const event = (etype: number, id = 1) => {
    const save = getAdvSave(player); Object.assign(save.grid[String(id)], { etype, isOpen: 1, isFin: 0, autoOpen: 0 });
    player.set('adv', save); player.flush(true); return id;
  };
  return { db, repo, player, call, last, reload, select, guard, event, packets, ctx, setNow: (value: number) => now = value };
}

test('adventure asks for 1..5 owned unique heroes and locks the selected team without changing formation', () => {
  const f = fixture(); try {
    assert.deepEqual(f.last(11060).hero_list, []);
    for (const list of [[], [{ id: 999 }], [{ id: 1 }, { id: 1 }], Array.from({ length: 6 }, (_, id) => ({ id: id + 1 }))]) {
      f.call(11065, { list }); assert.equal(f.last(11065).res, 0);
    }
    const expected = ourUnits(f.ctx, f.player, undefined, 1, { '1': 1 })[0].hp_max;
    f.select(); assert.equal(getAdvSave(f.player).heroes[0].hpMax, expected);
    f.call(11065, { list: [{ id: 2 }] }); assert.equal(f.last(11065).res, 0);
    f.call(11075, { hero_id: 2 }); assert.equal(f.last(11075).hero_id, 2);
    assert.deepEqual(f.player.peek('formation'), { pos: { '2': 2 } });
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
    f.call(11089, { is_skip: 0 }); assert.equal(f.last(11089).res, 1);
    assert.equal(getAdvSave(f.reload()).isSkip, 0);
  } finally { f.db.close(); }
});

test('native map contains only rendered cells, central boss stays locked and interactive events cannot be bypassed by another protocol', () => {
  const f = fixture(); try {
    f.select(); const save = getAdvSave(f.player);
    assert.equal(Object.keys(save.grid).length, 25); assert.equal(save.grid['13'].isOpen, 0);
    assert.deepEqual([17, 19, 9, 7].map(id => save.grid[String(id)].etype), [1, 2, 3, 4]);
    f.call(11063, { grid_id: 13 }); assert.equal(f.last(11063).res, 0);
    const id = f.event(EType.quiz), before = structuredClone(getAdvSave(f.player));
    f.call(11063, { grid_id: id }); assert.equal(f.last(11063).res, 0);
    f.call(11070, { grid_id: id, answer: 1 }); assert.equal(f.last(11070).res, 0);
    f.call(11091, { grid_id: id }); assert.deepEqual(f.last(11091).lottery_list, []);
    f.call(11092, { grid_id: id }); assert.equal(f.last(11092).res, 0);
    f.call(11074, { grid_id: id, bet: 1, guess: 1 }); assert.equal(f.last(11074).res, 0);
    f.call(11073, { grid_id: id, index: 1 }); assert.equal(f.last(11073).res, 0);
    assert.deepEqual(getAdvSave(f.player), before);
  } finally { f.db.close(); }
});

test('automatic pickup grants once, clears auto-open flags and stores native half-percent adventure buffs', () => {
  const f = fixture(); try {
    f.select(); const id = f.event(EType.collect), before = countItem(f.player, 1000050);
    f.call(11063, { grid_id: id }); assert.equal(f.last(11063).res, 1);
    assert.equal(countItem(f.player, 1000050), before + 1); assert.equal(getAdvSave(f.player).grid[String(id)].autoOpen, 0);
    f.call(11063, { grid_id: id }); assert.equal(f.last(11063).res, 0);
    assert.equal(countItem(f.player, 1000050), before + 1);
    f.event(EType.buff, 2); f.call(11063, { grid_id: 2 }); assert.equal(f.last(11063).res, 1);
    assert.deepEqual(Object.values(getAdvSave(f.player).buffs), [1]);
    assert.ok(Object.keys(getAdvSave(f.player).buffs).every(id => [21101, 21201, 21301, 21401, 21501, 21601].includes(Number(id))));
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});

test('exploration cannot flood into a living guard region and killing one guard opens only its protected area', () => {
  const f = fixture(); try {
    f.select(); f.event(EType.none, 21);
    f.call(11063, { grid_id: 21 }); assert.equal(f.last(11063).res, 1);
    for (const id of [16, 22, 1, 25, 13]) assert.equal(getAdvSave(f.player).grid[String(id)].isOpen, 0);
    f.call(11063, { grid_id: 22 }); assert.equal(f.last(11063).res, 0);
    f.call(11079, { grid_id: 17 }); assert.equal(f.last(11079).res, 1);
    for (const id of [16, 18, 22]) assert.equal(getAdvSave(f.player).grid[String(id)].isOpen, 1);
    for (const id of [1, 25, 13]) assert.equal(getAdvSave(f.player).grid[String(id)].isOpen, 0);
  } finally { f.db.close(); }
});

test('quiz uses three durable questions, accepts wrong answers for native animation and rewards only after question three', () => {
  const f = fixture(); try {
    f.select(); const id = f.event(EType.quiz), before = countItem(f.player, 1000050);
    for (let i = 1; i <= 3; i++) {
      f.call(11069, { grid_id: id }); assert.equal(f.last(11069).index, i); assert.ok(f.last(11069).desc);
      f.call(11070, { grid_id: id, answer: i === 2 ? 2 : 1 }); assert.equal(f.last(11070).res, 1);
      assert.equal(f.last(11070).answer, i === 2 ? 2 : 1); assert.equal(f.last(11070).real_answer, 1);
      if (i < 3) { assert.equal(countItem(f.player, 1000050), before); assert.equal(getAdvSave(f.player).grid[String(id)].isFin, 0); }
      assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
      f.call(11070, { grid_id: id, answer: 1 }); assert.equal(f.last(11070).res, 0);
    }
    assert.equal(countItem(f.player, 1000050), before + 4); assert.equal(getAdvSave(f.player).grid[String(id)].isFin, 1);
  } finally { f.db.close(); }
});

test('lottery inspection shows twelve positions without reward and only an opened unfinished lottery can resolve once', () => {
  const f = fixture(); try {
    f.select(); const id = f.event(EType.lottery), before = countItem(f.player, 1000050);
    f.call(11092, { grid_id: id }); assert.equal(f.last(11092).res, 0);
    f.call(11091, { grid_id: id }); assert.equal(f.last(11091).lottery_list.length, 12);
    const list = f.last(11091).lottery_list; assert.equal(countItem(f.player, 1000050), before);
    f.call(11092, { grid_id: id }); assert.equal(f.last(11092).res, 1);
    const gain = list.find((r: any) => r.pos === f.last(11092).gain_pos);
    assert.equal(countItem(f.player, 1000050), before + gain.num);
    f.call(11092, { grid_id: id }); assert.equal(f.last(11092).res, 0);
    assert.equal(countItem(f.player, 1000050), before + gain.num);
  } finally { f.db.close(); }
});

test('RPS uses native 1..3 choices and real configured UI bets, rejects insufficient funds and does not replay a losing choice', () => {
  const f = fixture(); try {
    f.select(); const id = f.event(EType.rps);
    f.call(11074, { grid_id: id, guess: 1, bet: 1 }); assert.equal(f.last(11074).res, 0);
    assert.equal(getAdvSave(f.player).grid[String(id)].isFin, 0);
    addRes(f.player, RES_ATTR.coin, 50000); f.player.flush(true);
    f.call(11074, { grid_id: id, guess: 0, bet: 1 }); assert.equal(f.last(11074).res, 0);
    f.call(11074, { grid_id: id, guess: 1, bet: 1 }); assert.equal(f.last(11074).res, 1);
    assert.ok([1, 2, 3].includes(f.last(11074).tar_guess));
    const balance = getRes(f.player, RES_ATTR.coin); assert.ok(balance === 50000 || balance === 100000);
    f.call(11074, { grid_id: id, guess: 1, bet: 1 }); assert.equal(f.last(11074).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.coin), balance); assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});

test('milestone claims use configured rewards once, expose claimed native status and roll back a failed claim', () => {
  const f = fixture(); try {
    f.select(); f.call(11084, { num: 5 }); assert.equal(f.last(11084).res, 0);
    const save = getAdvSave(f.player); save.killNum = 5; f.player.set('adv', save); f.player.flush(true);
    const before = getRes(f.player, RES_ATTR.coin), original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { original(...args); if (args[1] === 'adv') throw new Error('claim save failed'); };
    f.call(11084, { num: 5 }); assert.equal(f.last(11084).res, 0); assert.equal(getRes(f.player, RES_ATTR.coin), before);
    assert.deepEqual(getAdvSave(f.reload()).claimedKills, {}); f.repo.saveModule = original;
    f.call(11084, { num: 5 }); assert.equal(f.last(11084).res, 1);
    const after = getRes(f.player, RES_ATTR.coin); assert.ok(after > before);
    assert.equal(f.last(11060).kill_process_list.find((r: any) => r.num === 5).status, 2);
    f.call(11084, { num: 5 }); assert.equal(f.last(11084).res, 0); assert.equal(getRes(f.player, RES_ATTR.coin), after);
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});

test('merchant discovery persists configured prices in the treasury and a failed or repeated purchase cannot duplicate goods', () => {
  const f = fixture(); try {
    f.select(); const id = f.event(EType.shop);
    f.call(11067, { grid_id: id }); const offers = f.last(11067).list; assert.equal(offers.length, 6);
    const offer = offers[0]; assert.equal(offer.gain_item, 1000110); assert.equal(offer.loss_num, 14);
    f.call(11067, { grid_id: id }); assert.deepEqual(f.last(11067).list, offers);
    f.call(11061); assert.deepEqual(f.last(11061).list, offers);
    const before = countItem(f.player, offer.gain_item);
    f.call(11068, { grid_id: id, id: offer.aid }); assert.equal(f.last(11068).res, 0);
    addRes(f.player, RES_ATTR.gold, 100); f.player.flush(true);
    const original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { original(...args); if (args[1] === 'adv') throw new Error('offer save failed'); };
    f.call(11068, { grid_id: id, id: offer.aid }); assert.equal(f.last(11068).res, 0);
    assert.equal(countItem(f.player, offer.gain_item), before); assert.equal(getRes(f.player, RES_ATTR.gold), 100);
    f.repo.saveModule = original;
    f.call(11068, { grid_id: id, id: offer.aid }); assert.equal(f.last(11068).res, 1);
    assert.equal(countItem(f.player, offer.gain_item), before + offer.gain_num); assert.equal(getRes(f.player, RES_ATTR.gold), 86);
    f.call(11062, { aid: offer.aid }); assert.equal(f.last(11062).res, 0);
    assert.equal(countItem(f.player, offer.gain_item), before + offer.gain_num);
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});

test('soul powder buys use the native 30 gold price atomically and reject fractional or negative quantities', () => {
  const f = fixture(); try {
    f.select(); addRes(f.player, RES_ATTR.gold, 100); f.player.flush(true);
    for (const num of [-1, 0, 1.5, 101]) { f.call(11080, { num }); assert.equal(f.last(11080).res, 0); }
    f.call(11080, { num: 2 }); assert.equal(f.last(11080).res, 1);
    assert.equal(getRes(f.player, RES_ATTR.gold), 40); assert.equal(getAdvSave(f.player).soulPotion, 3);
    f.call(11080, { num: 2 }); assert.equal(f.last(11080).res, 0);
    assert.equal(getRes(f.player, RES_ATTR.gold), 40); assert.equal(getAdvSave(f.player).soulPotion, 3);
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});

test('11077 only inspects a configured opponent and never fights, rewards or changes either HP', () => {
  const f = fixture(); try {
    f.select(); const id = f.guard(), before = structuredClone(getAdvSave(f.player));
    for (let i = 0; i < 3; i++) {
      f.call(11077, { grid_id: id }); assert.equal(f.last(11077).hero_list.length, 1);
      assert.ok(f.last(11077).hero_list[0].base_id > 0); assert.equal(f.last(14002), undefined);
      assert.deepEqual(getAdvSave(f.player), before);
    }
    f.call(11077, { grid_id: 127 }); assert.deepEqual(f.last(11077).hero_list, []);
  } finally { f.db.close(); }
});

test('11066 runs a real solo battle, keeps the generated HP and cannot farm completed guards', () => {
  const f = fixture(); try {
    f.select(); const id = f.guard();
    f.call(11066, { grid_id: id, hero_id: 999, is_skip: 0 }); assert.equal(f.last(11066).res, 0);
    f.call(11066, { grid_id: id, hero_id: 1, is_skip: 0 });
    assert.equal(f.last(11066).res, 1);
    const record = f.last(14002), save = getAdvSave(f.player);
    assert.equal(record.type, 12); assert.ok(record.round_list.length > 0);
    assert.equal(record.role_list[0].hero_list.length, 1); assert.equal(record.role_list[1].hero_list.length, 1);
    assert.equal(save.heroes[0].hp, record.our_hp_left['1']);
    assert.equal(save.grid[String(id)].foe!.hp, Object.values(record.foe_hp_left)[0]);
    assert.equal(save.grid[String(id)].isFin, 1); assert.equal(save.killNum, 1);
    const before = structuredClone(save);
    f.call(11066, { grid_id: id, hero_id: 1, is_skip: 1 }); assert.equal(f.last(11066).res, 0);
    assert.equal(f.last(14002), undefined); assert.deepEqual(getAdvSave(f.player), before);
    assert.deepEqual(getAdvSave(f.reload()), before);
  } finally { f.db.close(); }
});

test('adventure defeat preserves enemy damage for a different selected hero and after re-login', () => {
  const f = fixture(); try {
    f.select(); const id = f.guard(), save = getAdvSave(f.player);
    const g = save.grid[String(id)];
    g.foe = { baseId: 105060, lev: 100, star: 10, wakeLev: 0, hp: 10000000, hpMax: 10000000 };
    save.heroes[0].hp = 20000; save.heroes[1].hp = 20000;
    f.player.set('adv', save); f.player.flush(true);
    f.call(11066, { grid_id: id, hero_id: 1, is_skip: 0 });
    const first = f.last(14002), after = getAdvSave(f.player);
    assert.equal(after.grid[String(id)].isFin, 0); assert.equal(after.killNum, 0);
    assert.equal(after.heroes[0].hp, first.our_hp_left['1']);
    const hp = after.grid[String(id)].foe!.hp; assert.ok(hp > 0 && hp < 10000000);
    f.call(11077, { grid_id: id }); assert.equal(f.last(11077).hero_list[0].hp, hp);
    assert.deepEqual(getAdvSave(f.reload()), after);
    f.call(11066, { grid_id: id, hero_id: 2, is_skip: 0 });
    assert.equal(f.last(14002).role_list[1].hero_list[0].hp, hp);
    assert.equal(f.last(14002).role_list[0].hero_list[0].hp, 20000);
    assert.ok(getAdvSave(f.player).grid[String(id)].foe!.hp <= hp);
  } finally { f.db.close(); }
});

test('boss appears even when all noncombat cells were explored and victory advances layer without resetting kills', () => {
  const f = fixture(); try {
    f.select(); const id = f.guard(), save = getAdvSave(f.player);
    for (const g of Object.values(save.grid)) if (g.id !== id) g.isFin = 1;
    f.player.set('adv', save); f.player.flush(true);
    f.call(11079, { grid_id: id }); assert.equal(f.last(11079).res, 1);
    const boss = Object.values(getAdvSave(f.player).grid).find(g => g.etype === EType.boss)!;
    assert.ok(boss && boss.isOpen && !boss.isFin);
    f.call(11079, { grid_id: boss.id }); assert.equal(f.last(11079).res, 0);
    f.call(11066, { grid_id: boss.id, hero_id: 1, is_skip: 0 }); assert.equal(f.last(11066).res, 1);
    assert.equal(getAdvSave(f.player).layer, 1);
    assert.equal(getAdvSave(f.player).grid['13'].etype, EType.next);
    f.call(11063, { grid_id: 13 }); assert.equal(f.last(11063).res, 1);
    assert.equal(getAdvSave(f.player).layer, 2); assert.equal(getAdvSave(f.player).bestLayer, 2);
    assert.equal(getAdvSave(f.player).killNum, 2);
    assert.ok(getAdvSave(f.player).heroes[0].hp > 0);
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});

test('medicine heals 50 percent only on an injured living team member and soul powder cannot repeat', () => {
  const f = fixture(); try {
    f.select(); const id = f.guard(), save = getAdvSave(f.player);
    const max = save.heroes[0].hpMax;
    f.call(11078, { hero_id: 1 }); assert.equal(f.last(11078).res, 0);
    save.heroes[0].hp = 1; save.heroes[1].hp = 0; f.player.set('adv', save); f.player.flush(true);
    f.call(11078, { hero_id: 2 }); assert.equal(f.last(11078).res, 0);
    f.call(11078, { hero_id: 1 }); assert.equal(f.last(11078).res, 1);
    assert.equal(getAdvSave(f.player).heroes[0].hp, 1 + Math.ceil(max / 2));
    f.call(11078, { hero_id: 1 }); assert.equal(f.last(11078).res, 0);
    f.call(11079, { grid_id: id }); assert.equal(f.last(11079).res, 1);
    f.call(11079, { grid_id: id }); assert.equal(f.last(11079).res, 0);
    assert.equal(getAdvSave(f.player).killNum, 1); assert.equal(getAdvSave(f.player).soulPotion, 0);
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});

test('battle or potion persistence failure rolls back both HP, rewards and success notifications', () => {
  const f = fixture(); try {
    f.select(); const id = f.guard(), before = structuredClone(getAdvSave(f.player));
    const itemBefore = countItem(f.player, 1000050), original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { original(...args); if (args[1] === 'adv') throw new Error('after adventure saved'); };
    f.call(11066, { grid_id: id, hero_id: 1, is_skip: 0 }); assert.equal(f.last(11066).res, 0);
    assert.equal(f.last(14002), undefined); assert.equal(f.last(11060), undefined);
    assert.deepEqual(getAdvSave(f.player), before); assert.deepEqual(getAdvSave(f.reload()), before);
    f.call(11079, { grid_id: id }); assert.equal(f.last(11079).res, 0);
    assert.deepEqual(getAdvSave(f.player), before); assert.equal(countItem(f.player, 1000050), itemBefore);
    f.repo.saveModule = original;
  } finally { f.db.close(); }
});

test('round rollover happens at Shanghai midnight and also guards battle requests without reopening UI', () => {
  const f = fixture(); try {
    f.select(); const id = f.guard();
    f.call(11060, { sign: 2 }); const end = f.last(11060).end_time;
    assert.equal((end + 8 * 3600) % 86400, 0);
    f.setNow(end - 1); f.call(11060, { sign: 2 }); assert.equal(f.last(11060).hero_list.length, 2);
    f.setNow(end); f.call(11066, { grid_id: id, hero_id: 1, is_skip: 0 });
    assert.equal(f.last(11066).res, 0); assert.equal(f.last(14002), undefined);
    assert.equal(getAdvSave(f.player).heroes.length, 0); assert.equal(getAdvSave(f.player).killNum, 0);
    assert.deepEqual(getAdvSave(f.reload()), getAdvSave(f.player));
  } finally { f.db.close(); }
});
