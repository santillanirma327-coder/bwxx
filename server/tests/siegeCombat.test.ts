import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { SiegeModule, getSiegeSave, loadGlobal, refreshSiege } from '../src/game/modules/siege.ts';
import { BattleRecordsModule } from '../src/game/modules/battleRecords.ts';
import { ShopModule } from '../src/game/modules/shop.ts';
import { countItem } from '../src/game/services/item.ts';
import { createHero, HeroModule } from '../src/game/modules/hero.ts';
import { addRes, getRes } from '../src/game/services/wallet.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { encodeFrame } from '../src/net/codec.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));

test('siege defenders grow by city tier and never scale with the attacking team', () => {
  const f = fixture();
  try {
    f.setup();
    const module = new SiegeModule() as any;
    const team = f.state().emb['41'];
    const tiers = [4, 3, 2, 1].map(type => {
      const [id] = Object.entries(data.sheet<any>('kf_city_data', 'info')).find(([, row]) => Number(row.city_type) === type)!;
      return Number(id);
    });
    const records = tiers.map(id => module.battle({ world: f.world, session: { player: f.player } }, team, id));
    assert.deepEqual(records.map(r => r.role_list[1].hero_list[0].lev), [100, 160, 240, 320]);
    assert.deepEqual(records.map(r => r.role_list[1].hero_list[0].star), [5, 6, 8, 10]);
    const hp = records.map(r => Number(r.role_list[1].hero_list[0].hp_max));
    assert.ok(hp.every((value, i) => i === 0 || value > hp[i - 1]));
    const before = records[3].role_list[1].hero_list;
    f.player.peek<any>('hero').heroes[0].lev = 600;
    const again = module.battle({ world: f.world, session: { player: f.player } }, team, tiers[3]);
    assert.deepEqual(again.role_list[1].hero_list, before);
  } finally { f.db.close(); }
});

test('missing or malformed siege balance rejects dispatch before rewards or battle persistence', () => {
  const f = fixture(); try {
    f.setup();
    const config = data.sheet<any>('npc_balance_data', 'siege');
    const level = 5 - Number(data.record<any>('kf_city_data', 'info', 5)!.city_type);
    const saved = config[String(level)], before = f.repo.getGlobal('siege'), teams = structuredClone(f.state());
    try {
      for (const bad of [undefined, { ...saved, level: NaN }, { ...saved, level: 601 },
        { ...saved, star: 11 }, { ...saved, hpPct: -1 }, { ...saved, atkPct: Infinity }]) {
        config[String(level)] = bad;
        f.call(31914, { city_id: 5, type: 41 }); assert.equal(f.last(31914).res, 0);
        assert.equal(f.repo.getGlobal('siege'), before); assert.deepEqual(f.state(), teams);
        assert.equal(getRes(f.player, RES_ATTR.military_exploit), 0);
      }
    } finally { config[String(level)] = saved; }
    f.call(31914, { city_id: 5, type: 41 }); assert.equal(f.last(31914).res, 1);
  } finally { f.db.close(); }
});
function fixture() {
  const db = new Db(':memory:'), repo = new Repo(db);
  const account = repo.findOrCreateAccount({ account: 'siege-proof', zoneId: 1 });
  const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'SiegeProof', lev: 160, career: 0, sex: 1, realm: 0, gold: 0 });
  const player = new Player(repo, row);
  player.set('hero', { heroes: [createHero(105010, 1, 100, 10), createHero(105060, 2, 100, 10)], next_id: 3, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '6': 1 } });
  const packets: { cmd: number; data: any }[] = [], pushes: any[] = [], handlers = new Map<number, any>();
  const online = new Map<number, any>();
  let now = Math.floor(new Date(2026, 9, 20, 10).getTime() / 1000);
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now,
    log: { error() {}, info() {}, warn() {} }, getOnline: (rid: number) => online.get(rid) };
  online.set(player.rid, { player, send: (...args: any[]) => { encodeFrame(args[0], schemas[args[0]], args[1]); pushes.push(args); } });
  world.deps.config.newbieProtection = { enabled: false };
  const session: any = { player, world, send(cmd: number, value: any) {
    encodeFrame(cmd, schemas[cmd], value, { fillDefaults: cmd === 14002 });
    packets.push({ cmd, data: structuredClone(value) });
  } };
  const register = { on: (cmd: number, fn: any) => handlers.set(cmd, fn) };
  new SiegeModule().register(register); new BattleRecordsModule().register(register); new ShopModule().register(register);
  const call = (cmd: number, args = {}) => { packets.length = 0; pushes.length = 0; handlers.get(cmd)({ cmd, data: args, session, world }); };
  const callAs = (subject: Player, cmd: number, args = {}) => {
    session.player = subject;
    try { call(cmd, args); } finally { session.player = player; }
  };
  const last = (cmd: number) => packets.findLast(p => p.cmd === cmd)?.data;
  const state = () => getSiegeSave(player, now);
  const saveTeam = (type: number, id: number, pos = 1) => ({ type, city_id: 0, pos_list: [{ pos, id }] });
  call(31901); player.flush(true);
  const setup = () => { call(31911, { list: [saveTeam(41, 1), saveTeam(42, 2, 4)] }); assert.equal(last(31911).res, 1); };
  return { db, repo, player, call, callAs, last, setup, state, saveTeam, packets, pushes, world, online,
    setNow: (value: number) => now = value, reload: () => new Player(repo, repo.getRole(player.rid)!) };
}

test('siege rejects an invalid later team atomically and cannot bypass dispatch by editing city_id', () => {
  const f = fixture(); try {
    f.setup(); const before = structuredClone(f.state());
    f.call(31911, { list: [f.saveTeam(41, 1, 3), f.saveTeam(43, 999)] });
    assert.equal(f.last(31911).res, 0); assert.deepEqual(f.state(), before);
    assert.deepEqual(getSiegeSave(f.reload(), f.world.now()), before);
    f.call(31911, { list: [{ ...f.saveTeam(41, 1), city_id: 2 }] });
    assert.equal(f.last(31911).res, 1); assert.equal(f.state().emb['41'].city_id, 0);
  } finally { f.db.close(); }
});

function member(f: ReturnType<typeof fixture>, name: string, realm: number, heroLevel = 100, zoneId = 1) {
  const account = f.repo.findOrCreateAccount({ account: name, zoneId });
  const row = f.repo.createRole({ accountId: account.id, zoneId, name, lev: 160, career: 0, sex: 1, realm: 0, gold: 0 });
  const subject = new Player(f.repo, row);
  subject.set('hero', { heroes: [createHero(105010, 1, heroLevel, 10)], next_id: 2, max_num: 100, buy_count: 0 });
  subject.set('formation', { pos: { '6': 1 } }); subject.flush(true);
  const g = loadGlobal(f.repo, f.world.now()); g.members[String(row.rid)] = realm;
  g.leaders[String(realm)] ??= row.rid; f.repo.setGlobal('siege', JSON.stringify(g));
  return subject;
}

test('siege midnight elects strongest online or offline member, breaks ties by role id and excludes other zones', () => {
  const f = fixture(); try {
    const stronger = member(f, 'strong-offline', 1, 600);
    member(f, 'equal-offline', 1, 600);
    const foreign = member(f, 'other-zone', 1, 600, 2);
    foreign.peek<any>('hero').heroes.push(createHero(105060, 2, 600, 10));
    foreign.set('formation', { pos: { '6': 1, '1': 2 } }); foreign.markDirty('hero'); foreign.flush(true);
    f.setNow(Math.floor(new Date(2026, 9, 21).getTime() / 1000)); refreshSiege(f.world);
    assert.equal(loadGlobal(f.repo, f.world.now()).leaders['1'], stronger.rid);
    assert.equal(f.pushes.find(p => p[0] === 31920)[1].leader_name, stronger.name);
    assert.equal(f.pushes.find(p => p[0] === 31920)[1].is_leader, 0);
    f.call(31921, { annoucement: 'old leader cannot write' }); assert.equal(f.last(31921).res, 0);
    f.callAs(stronger, 31921, { annoucement: 'new orders' }); assert.equal(f.last(31921).res, 1);
    const online = member(f, 'online-unsaved-training', 1, 100);
    online.peek<any>('hero').heroes[0].lev = 600;
    online.set('formation', { pos: { '6': 1, '1': 2 } });
    online.peek<any>('hero').heroes.push(createHero(105060, 2, 600, 10));
    f.online.set(online.rid, { player: online, send() {} });
    refreshSiege(f.world); assert.equal(loadGlobal(f.repo, f.world.now()).leaders['1'], stronger.rid);
    f.setNow(Math.floor(new Date(2026, 9, 22).getTime() / 1000)); refreshSiege(f.world);
    assert.equal(loadGlobal(f.repo, f.world.now()).leaders['1'], online.rid);
  } finally { f.db.close(); }
});

test('siege commands belong to one realm, reset announcements and flags at midnight, retain view limits and survive re-login', () => {
  const f = fixture(); try {
    const enemy = member(f, 'opposing-commander', 2);
    f.call(31921, { annoucement: 'private realm one' }); assert.equal(f.last(31921).res, 1);
    f.call(31918, { min_lev: 120, min_fc: 1000 }); assert.equal(f.last(31918).res, 1);
    f.call(31919, { city_id: 5, flag: 1 }); assert.equal(f.last(31919).res, 1);
    f.callAs(enemy, 31901); assert.equal(f.last(31901).annoucement, '');
    f.callAs(enemy, 31917); assert.equal(f.last(31917).min_lev, 0); assert.equal(f.last(31917).min_fc, 0);
    f.callAs(enemy, 31921, { annoucement: 'private realm two' }); assert.equal(f.last(31921).res, 1);
    f.call(31901); assert.equal(f.last(31901).annoucement, 'private realm one');
    f.callAs(f.reload(), 31901); assert.equal(f.last(31901).annoucement, 'private realm one');
    f.setNow(Math.floor(new Date(2026, 9, 21).getTime() / 1000)); f.call(31901);
    const g = loadGlobal(f.repo, f.world.now());
    assert.equal(f.last(31901).annoucement, ''); assert.deepEqual(g.cities['5'].flags, {});
    assert.equal(g.commands!['1'].min_lev, 120); assert.equal(g.commands!['1'].min_fc, 1000);
    assert.equal(g.commands!['2'].announcement, '');
    f.call(31921, { annoucement: 'today' }); refreshSiege(f.world);
    assert.equal(loadGlobal(f.repo, f.world.now()).commands!['1'].announcement, 'today');
  } finally { f.db.close(); }
});

test('siege view limits hide orders and allied deployments but allow real dispatch; enemy deployment lists never leak', () => {
  const f = fixture(); try {
    f.setup(); const ally = member(f, 'restricted-ally', 1), enemy = member(f, 'enemy-deployed', 2);
    f.callAs(ally, 31911, { list: [f.saveTeam(41, 1)] }); assert.equal(f.last(31911).res, 1);
    f.callAs(ally, 31914, { city_id: 5, type: 41 }); assert.equal(f.last(31914).res, 1);
    f.callAs(enemy, 31911, { list: [f.saveTeam(41, 1)] }); assert.equal(f.last(31911).res, 1);
    f.callAs(enemy, 31914, { city_id: 5, type: 41 }); assert.equal(f.last(31914).res, 1);
    f.call(31916, { city_id: 5 }); assert.deepEqual(f.last(31916).role_list.map((r: any) => Number(r.id)), [ally.rid]);
    f.call(31921, { annoucement: 'hidden order' }); f.call(31919, { city_id: 5, flag: 1 });
    f.call(31918, { min_lev: 200, min_fc: 999999999 }); assert.equal(f.last(31918).res, 1);
    f.callAs(ally, 31901); assert.equal(f.last(31901).can_see, 0); assert.equal(f.last(31901).annoucement, '');
    assert.equal(f.last(31901).city_list.find((c: any) => c.city_id === 5).is_flag, 0);
    assert.equal(f.last(31901).city_list.find((c: any) => c.city_id === 5).role_num, 0);
    f.callAs(ally, 31902, { city_id: 5 }); assert.equal(f.last(31902).is_flag, 0);
    f.callAs(ally, 31916, { city_id: 5 }); assert.equal(f.last(31916).can_see, 0); assert.deepEqual(f.last(31916).role_list, []);
    f.callAs(ally, 31913, { type: 41 }); assert.equal(f.last(31913).can_see, 0);
    assert.ok(f.last(31913).embattle_city_list.every((c: any) => c.emb_num === 0 && c.is_flag === 0));
    f.callAs(ally, 31914, { city_id: 1, type: 41 }); assert.equal(f.last(31914).res, 1);
    f.call(31916, { city_id: 2 }); assert.equal(f.last(31916).can_see, 0); assert.deepEqual(f.last(31916).role_list, []);
    f.call(31918, { min_lev: 0, min_fc: 0 }); f.callAs(ally, 31901);
    assert.equal(f.last(31901).can_see, 1); assert.equal(f.last(31901).annoucement, 'hidden order');
  } finally { f.db.close(); }
});

test('siege rejects malformed commander limits and flags without corrupting commands', () => {
  const f = fixture(); try {
    const before = f.repo.getGlobal('siege');
    for (const args of [{ min_lev: -1, min_fc: 0 }, { min_lev: 1.5, min_fc: 0 }, { min_lev: 0, min_fc: -1 },
      { min_lev: 0, min_fc: 0.5 }, { min_lev: 32768, min_fc: 0 }]) {
      f.call(31918, args); assert.equal(f.last(31918).res, 0); assert.equal(f.repo.getGlobal('siege'), before);
    }
    f.call(31919, { city_id: 5, flag: 2 }); assert.equal(f.last(31919).res, 0);
    assert.equal(f.repo.getGlobal('siege'), before);
  } finally { f.db.close(); }
});

test('siege legacy shared commands migrate only with a single unambiguous realm', () => {
  const f = fixture(); try {
    let g = loadGlobal(f.repo, f.world.now()); delete g.command_day; delete g.commands;
    g.annoucement = 'legacy private'; g.min_lev = 120; g.min_fc = 1000; f.repo.setGlobal('siege', JSON.stringify(g));
    f.call(31901); assert.equal(f.last(31901).annoucement, 'legacy private');
    f.call(31917); assert.equal(f.last(31917).min_lev, 120); assert.equal(f.last(31917).min_fc, 1000);
    member(f, 'ambiguous-legacy-realm', 2);
    g = loadGlobal(f.repo, f.world.now()); delete g.command_day; delete g.commands;
    g.annoucement = 'unknown author'; g.min_lev = 300; g.min_fc = 100000; f.repo.setGlobal('siege', JSON.stringify(g));
    f.call(31901); assert.equal(f.last(31901).annoucement, '');
    f.call(31917); assert.equal(f.last(31917).min_lev, 0); assert.equal(f.last(31917).min_fc, 0);
  } finally { f.db.close(); }
});

test('siege daily election failure rolls back day, leaders and cleared commands and retries without premature pushes', () => {
  const f = fixture(); try {
    member(f, 'next-commander', 1, 600);
    f.call(31921, { annoucement: 'keep on failed midnight' }); f.call(31919, { city_id: 5, flag: 1 });
    const before = f.repo.getGlobal('siege'), transaction = f.repo.transaction.bind(f.repo);
    f.setNow(Math.floor(new Date(2026, 9, 21).getTime() / 1000)); f.pushes.length = 0;
    f.repo.transaction = action => transaction(() => { action(); throw Error('daily-save-failure'); });
    assert.throws(() => refreshSiege(f.world), /daily-save-failure/);
    assert.equal(f.repo.getGlobal('siege'), before); assert.deepEqual(f.pushes, []);
    f.repo.transaction = transaction; refreshSiege(f.world);
    assert.equal(loadGlobal(f.repo, f.world.now()).command_day, '2026-10-21');
    assert.notEqual(loadGlobal(f.repo, f.world.now()).leaders['1'], f.player.rid);
    const count = f.pushes.length; refreshSiege(f.world); assert.equal(f.pushes.length, count);
  } finally { f.db.close(); }
});

for (const [cmd, args] of [[31918, { min_lev: 120, min_fc: 9000 }], [31919, { city_id: 5, flag: 1 }], [31921, { annoucement: 'durable orders' }]] as const) {
  test(`siege command ${cmd} rejects save failure without changing state or sending a notification`, () => {
    const f = fixture(); try {
      const before = f.repo.getGlobal('siege'), transaction = f.repo.transaction.bind(f.repo);
      f.repo.transaction = action => transaction(() => { action(); throw Error('command-save-failure'); });
      f.call(cmd, args); assert.equal(f.last(cmd).res, 0);
      assert.equal(f.repo.getGlobal('siege'), before); assert.deepEqual(f.pushes, []); assert.equal(f.packets.length, 1);
      f.repo.transaction = transaction; f.call(cmd, args); assert.equal(f.last(cmd).res, 1);
      assert.notEqual(f.repo.getGlobal('siege'), before);
    } finally { f.db.close(); }
  });
}

test('siege rejects repeated slots, repeated team types, duplicate heroes and locked teams without mutation', () => {
  const f = fixture(); try {
    f.setup(); const before = structuredClone(f.state());
    for (const list of [
      [f.saveTeam(41, 1), f.saveTeam(41, 2)],
      [{ type: 41, pos_list: [{ pos: 1, id: 1 }, { pos: 1, id: 2 }] }],
      [{ type: 41, pos_list: [{ pos: 1, id: 1 }, { pos: 2, id: 1 }] }],
      [f.saveTeam(41, 1, 1.5)], [f.saveTeam(41, 1, 7)], [f.saveTeam(41, 2)],
    ]) {
      f.call(31911, { list }); assert.equal(f.last(31911).res, 0); assert.deepEqual(f.state(), before);
    }
    f.player.row.lev = 80; f.call(31911, { list: [f.saveTeam(42, 2)] }); assert.equal(f.last(31911).res, 0);
  } finally { f.db.close(); }
});

test('siege actually fights the requested second team, persists real damage and exposes native replay contracts', () => {
  const f = fixture(); try {
    f.setup(); f.call(31914, { city_id: 1, type: 41 }); assert.equal(f.last(31914).res, 1);
    f.call(31914, { city_id: 5, type: 42 }); assert.equal(f.last(31914).res, 1);
    const g = loadGlobal(f.repo, f.world.now()), combat = g.cities['5'].combats![0];
    assert.ok(combat.recordId > 0); assert.ok(combat.dmg > 0);
    const record: any = f.repo.getBattleRecord(1, combat.recordId);
    assert.equal(record.type, 30); assert.deepEqual(record.role_list[0].hero_list.map((h: any) => [h.id, h.pos]), [[2, 4]]);
    const actual = [...record.hero_stat, ...record.ga_stat].filter((s: any) => s.group === 1).reduce((sum: number, s: any) => sum + Number(s.total_dmg), 0);
    assert.equal(combat.dmg, actual); assert.equal(g.dmg_rank[String(f.player.rid)], actual);
    assert.equal(g.cities['5'].role_dmg[String(f.player.rid)], actual);
    assert.deepEqual(f.player.peek('formation'), { pos: { '6': 1 } });
    f.call(31903, { city_id: 5, combat_seq: 1 }); assert.equal(f.last(31903).total_combat_seq, -1);
    assert.equal(Number(f.last(31903).combat_list[0].id), combat.recordId);
    for (const cmd of [31906, 31907]) {
      f.call(cmd, { city_id: 5, id: combat.recordId });
      assert.equal(f.last(cmd).role_list[0].hero_list[0].id, 2); assert.equal(f.last(cmd).role_list[0].pos_list[0].pos, 4);
      f.call(cmd, { city_id: 6, id: combat.recordId }); assert.deepEqual(f.last(cmd).role_list, []);
    }
    const before = f.repo.getGlobal('siege'), wallet = getRes(f.player, RES_ATTR.military_exploit);
    f.call(14047, { record_id: combat.recordId, type: 30 }); assert.equal(f.last(14009).res, 1); assert.equal(f.last(14002).type, 30);
    assert.equal(f.last(14002).record_type, 4); assert.equal(f.repo.getGlobal('siege'), before); assert.equal(getRes(f.player, RES_ATTR.military_exploit), wallet);
    f.call(14047, { record_id: combat.recordId, type: 7 }); assert.equal(f.last(14009).res, 0); assert.equal(f.last(14002), undefined);
    assert.deepEqual(getSiegeSave(f.reload(), f.world.now()), f.state());
    assert.ok(f.repo.getBattleRecord(1, combat.recordId)); assert.equal(f.repo.getBattleRecord(2, combat.recordId), undefined);
  } finally { f.db.close(); }
});

test('actual siege damage earns military merit usable in its configured shop without touching expedition exploit', () => {
  const f = fixture(); try {
    f.setup(); addRes(f.player, RES_ATTR.military_exploit, 4999); addRes(f.player, RES_ATTR.exploit, 25000); f.player.flush(true);
    f.call(12101, { type: 1601, id: 1601001, num: 1, use_type: 0 });
    assert.equal(countItem(f.player, 8001002), 0); assert.equal(getRes(f.player, RES_ATTR.military_exploit), 4999);
    f.call(31914, { city_id: 5, type: 42 }); assert.equal(f.last(31914).res, 1);
    const damage = loadGlobal(f.repo, f.world.now()).cities['5'].combats![0].dmg;
    const gain = Math.max(10, Math.trunc(damage / 10000) * 10);
    assert.ok(damage > 0); assert.equal(getRes(f.player, RES_ATTR.military_exploit), 4999 + gain);
    assert.equal(f.last(12011).military_exploit, 4999 + gain);
    assert.ok(f.packets.findIndex(p => p.cmd === 12011) < f.packets.findIndex(p => p.cmd === 31914));
    assert.equal(getRes(f.player, RES_ATTR.exploit), 25000);
    assert.equal(f.state().order.daily.gain_military_exploit, 4999 + gain);
    f.call(12101, { type: 1601, id: 1601001, num: 1, use_type: 0 });
    assert.equal(f.last(12101).week_buy_count, 1); assert.equal(countItem(f.player, 8001002), 10);
    assert.equal(getRes(f.player, RES_ATTR.military_exploit), 4999 + gain - 5000);
    assert.equal(f.state().order.week.loss_military_exploit, 5000);
    const loaded = f.reload(); assert.equal(getRes(loaded, RES_ATTR.military_exploit), 4999 + gain - 5000);
    assert.equal(getRes(loaded, RES_ATTR.exploit), 25000); assert.equal(countItem(loaded, 8001002), 10);
  } finally { f.db.close(); }
});

test('siege failed persistence rolls back formation, dispatch, military currency, battle rows and all notifications', () => {
  const f = fixture(); try {
    f.setup(); const before = structuredClone(f.state()), global = f.repo.getGlobal('siege');
    const balance = getRes(f.player, RES_ATTR.military_exploit), original = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (rid, module, value) => { original(rid, module, value); if (module === 'siege') throw new Error('forced failure'); };
    f.call(31911, { list: [f.saveTeam(41, 1, 2)] }); assert.equal(f.last(31911).res, 0);
    assert.deepEqual(f.state(), before); assert.equal(f.last(31927), undefined);
    f.call(31914, { city_id: 5, type: 42 }); assert.equal(f.last(31914).res, 0);
    assert.deepEqual(f.state(), before); assert.equal(f.repo.getGlobal('siege'), global);
    assert.equal(getRes(f.player, RES_ATTR.military_exploit), balance); assert.equal(f.repo.getBattleRecord(1, 1), undefined);
    assert.deepEqual(f.pushes, []); assert.equal(f.last(31927), undefined); assert.equal(f.last(14002), undefined);
    assert.deepEqual(getSiegeSave(f.reload(), f.world.now()), before);
    f.repo.saveModule = original;
    f.call(31914, { city_id: 5, type: 42 }); assert.equal(f.last(31914).res, 1);
    assert.equal(loadGlobal(f.repo, f.world.now()).cities['5'].combats!.length, 1);
  } finally { f.db.close(); }
});

test('siege forbids enemy headquarters, defense does not grant repeat damage, and FC includes equipment systems', () => {
  const f = fixture(); try {
    f.setup(); const before = structuredClone(f.state());
    f.call(31914, { city_id: 2, type: 41 }); assert.equal(f.last(31914).res, 0); assert.deepEqual(f.state(), before);
    f.call(31912); const initial = Number(f.last(31912).embattle_list[0].fc);
    f.player.set('artifact', { ...f.player.read<any>('artifact'), owned: { '13020010': 1 }, equips: { '1': { id: 13020010, help_id: 0, lev: 1, star: 0, change_lev: 0 } } });
    f.call(31912); assert.equal(Number(f.last(31912).embattle_list[0].fc), initial);
    f.call(31911, { list: [f.saveTeam(41, 1)] }); assert.equal(f.last(31911).res, 1);
    f.call(31912); const fc = Number(f.last(31912).embattle_list[0].fc);
    assert.ok(fc > initial); assert.equal(fc, new HeroModule().heroToProto(f.player.peek<any>('hero').heroes[0], data, f.player).fc);
    f.call(31914, { city_id: 5, type: 41 }); assert.equal(f.last(31914).res, 1);
    const global = f.repo.getGlobal('siege'), balance = getRes(f.player, RES_ATTR.military_exploit);
    f.call(31914, { city_id: 5, type: 41 }); assert.equal(f.last(31914).res, 1);
    assert.equal(f.repo.getGlobal('siege'), global); assert.equal(getRes(f.player, RES_ATTR.military_exploit), balance);
  } finally { f.db.close(); }
});

test('siege actions follow the world clock across daily and season boundaries', () => {
  const f = fixture(); try {
    f.setup(); f.call(31914, { city_id: 5, type: 41 }); assert.equal(f.last(31914).res, 1);
    f.setNow(Math.floor(new Date(2026, 9, 20, 23, 59, 59).getTime() / 1000));
    f.call(19410, { activity_id: 5401 }); assert.equal(f.state().act.p.combat, 1);
    f.setNow(f.world.now() + 1); f.call(19410, { activity_id: 5401 }); assert.deepEqual(f.state().act.p, {});
    f.setNow(Math.floor(new Date(2026, 9, 26).getTime() / 1000)); f.call(31901);
    assert.equal(loadGlobal(f.repo, f.world.now()).cities['5'].owner, 0);
    assert.equal(loadGlobal(f.repo, f.world.now()).settled.length, 1);
  } finally { f.db.close(); }
});

for (const [cmd, args] of [
  [31886, { num: 2 }], [31887, {}], [31888, {}], [31889, { lev: 1 }],
  [31890, { id: 1 }], [19412, { id: 540101 }], [19413, { reward_num: 2 }], [31928, {}],
] as const) {
  test(`siege reward ${cmd} commits its marker and assets once, rolls back every write and survives re-login`, () => {
    const f = fixture(); try {
      addRes(f.player, RES_ATTR.gold, 6000);
      if (cmd === 19413) f.state().act.claimed = [540101, 540102];
      if (cmd === 31928) {
        const g = loadGlobal(f.repo, f.world.now());
        g.settled.push({ period: '2026-10-2', settle_time: f.world.now() - 86400,
          score_rank: [[1, 200]], dmg_rank: [[f.player.rid, 1000]], claimed: [] });
        f.repo.setGlobal('siege', JSON.stringify(g));
      }
      f.player.markDirty('siege'); f.player.flush(true);
      const before = structuredClone(f.state()), global = f.repo.getGlobal('siege');
      const wallet = structuredClone(f.player.get('wallet', () => ({ res: {} }))), bag = f.repo.loadModule(f.player.rid, 'bag', null);
      const transaction = f.repo.transaction.bind(f.repo);
      f.repo.transaction = action => transaction(() => { action(); throw new Error('failure after all database writes'); });
      f.call(cmd, args); assert.equal(f.last(cmd).res, 0);
      assert.deepEqual(f.state(), before); assert.deepEqual(f.player.get('wallet', () => ({})), wallet);
      assert.equal(f.repo.getGlobal('siege'), global); assert.deepEqual(f.repo.loadModule(f.player.rid, 'bag', null), bag);
      assert.deepEqual(getSiegeSave(f.reload(), f.world.now()), before); assert.equal(f.packets.length, 1);
      f.repo.transaction = transaction;
      f.call(cmd, args); assert.equal(f.last(cmd).res, 1);
      assert.deepEqual(getSiegeSave(f.reload(), f.world.now()), f.state());
      if (cmd !== 31886) { f.call(cmd, args); assert.equal(f.last(cmd).res, 0); }
      else assert.equal(getRes(f.player, RES_ATTR.gold), 4800);
    } finally { f.db.close(); }
  });
}

test('siege keeps the same damage season from month-end through next month 8 and migrates old fourth-period keys', () => {
  const f = fixture(); try {
    f.setNow(Math.floor(new Date(2026, 9, 26, 10).getTime() / 1000)); f.call(31901);
    const g = loadGlobal(f.repo, f.world.now()), count = g.settled.length, damage = 1000;
    g.dmg_rank[String(f.player.rid)] = damage;
    g.period = '2026-10-4'; f.repo.setGlobal('siege', JSON.stringify(g));
    f.setNow(Math.floor(new Date(2026, 10, 1).getTime() / 1000)); f.call(31901);
    const month = loadGlobal(f.repo, f.world.now()); assert.equal(month.settled.length, count);
    assert.equal(month.dmg_rank[String(f.player.rid)], damage); assert.equal(month.period, '2026-11-1');
    f.setNow(Math.floor(new Date(2026, 10, 9).getTime() / 1000)); f.call(31901);
    const next = loadGlobal(f.repo, f.world.now()); assert.equal(next.settled.length, count + 1);
    assert.deepEqual(next.dmg_rank, {});
  } finally { f.db.close(); }
});

test('siege rejects night attacks and movement at the exact displayed boundaries, and ends its season after the 25th', () => {
  const f = fixture(); try {
    f.setup();
    const at = (day: number, hour: number, min = 0, sec = 0) => f.setNow(Math.floor(new Date(2026, 9, day, hour, min, sec).getTime() / 1000));
    const before = structuredClone(f.state());
    at(20, 7, 59, 59); f.call(31914, { city_id: 1, type: 41 }); assert.equal(f.last(31914).res, 0); assert.deepEqual(f.state(), before);
    at(20, 8); f.call(31914, { city_id: 1, type: 41 }); assert.equal(f.last(31914).res, 1);
    at(20, 21, 59, 59); f.call(31914, { city_id: 5, type: 41 }); assert.equal(f.last(31914).res, 1);
    const global = f.repo.getGlobal('siege'), state = structuredClone(f.state());
    at(20, 22); f.call(31914, { city_id: 6, type: 41 }); assert.equal(f.last(31914).res, 0);
    assert.equal(f.repo.getGlobal('siege'), global); assert.deepEqual(f.state(), state);
    at(26, 10); f.call(31901); assert.equal(f.last(31901).status, 0);
    f.call(31914, { city_id: 6, type: 41 }); assert.equal(f.last(31914).res, 0);
    assert.equal(f.state().act.p.combat, undefined); assert.equal(f.state().order.daily.login, undefined);
  } finally { f.db.close(); }
});

test('siege five-day tasks reset on 1/6/11/16/21 and month-end clears levels, experience, advancement and claims', () => {
  const f = fixture(); try {
    f.state().order.week.combat_week = 7; f.state().order.lev = 12; f.state().order.exp = 345;
    f.state().order.is_adv = 1; f.state().order.claimed_lev = [1]; f.state().order.claimed_adv = [1];
    f.state().order.claimed_week = [1001]; f.player.markDirty('siege'); f.player.flush(true);
    f.setNow(Math.floor(new Date(2026, 9, 21, 10).getTime() / 1000)); f.call(31881);
    assert.deepEqual(f.state().order.week, {}); assert.deepEqual(f.state().order.claimed_week, []);
    assert.equal(f.state().order.lev, 12); assert.equal(f.last(31881).week_end_time, Math.floor(new Date(2026, 9, 26).getTime() / 1000));
    f.setNow(Math.floor(new Date(2026, 10, 1).getTime() / 1000)); f.call(31881); f.player.flush(true);
    const o = f.state().order; assert.equal(o.lev, 1); assert.equal(o.exp, 0); assert.equal(o.is_adv, 0);
    assert.deepEqual(o.claimed_lev, []); assert.deepEqual(o.claimed_adv, []);
    assert.deepEqual(getSiegeSave(f.reload(), f.world.now()), f.state());
  } finally { f.db.close(); }
});

test('siege settlement uses historical membership and skips an ineligible newer season when older rewards remain', () => {
  const f = fixture(); try {
    const g = loadGlobal(f.repo, f.world.now());
    g.settled = [
      { period: '2026-10-1', settle_time: 100, score_rank: [[2, 100]], dmg_rank: [], claimed: [], members: { [String(f.player.rid)]: 2 } },
      { period: '2026-10-2', settle_time: 200, score_rank: [[1, 100]], dmg_rank: [], claimed: [], members: {} },
    ];
    f.repo.setGlobal('siege', JSON.stringify(g));
    f.call(31901); assert.equal(f.last(31901).reward_time, 100);
    f.call(31928); assert.equal(f.last(31928).res, 1);
    const after = loadGlobal(f.repo, f.world.now());
    assert.deepEqual(after.settled[0].claimed, [f.player.rid]); assert.deepEqual(after.settled[1].claimed, []);
    f.call(31928); assert.equal(f.last(31928).res, 0);
    f.call(31901); assert.equal(f.last(31901).reward_time, 0);
  } finally { f.db.close(); }
});

test('siege retains saved hero attributes, skills and artifacts across training, unequipping, battle mutation and re-login', () => {
  const f = fixture(); try {
    f.player.set('artifact', { owned: { '13020010': 1 }, equips: { '1': { id: 13020010, help_id: 0, lev: 1, star: 0, change_lev: 0 } } });
    f.setup(); const snapshot = structuredClone(f.state().emb['42'].snapshot);
    const hero = f.player.peek<any>('hero').heroes.find((h: any) => h.id === 2);
    hero.lev = 600; f.player.markDirty('hero'); f.player.set('artifact', { owned: {}, equips: {} }); f.player.flush(true);
    f.call(31912); const team = f.last(31912).embattle_list.find((t: any) => t.type === 42);
    assert.equal(team.hero_list[0].lev, 100); assert.equal(team.fc, snapshot!.fc);
    f.call(31914, { city_id: 5, type: 42 }); assert.equal(f.last(31914).res, 1);
    const combat = loadGlobal(f.repo, f.world.now()).cities['5'].combats![0];
    const record: any = f.repo.getBattleRecord(1, combat.recordId);
    assert.equal(record.role_list[0].hero_list[0].lev, 100); assert.equal(record.role_list[0].ga_list.length, 1);
    assert.equal(record.role_list[0].hero_list[0].hp_max, snapshot!.units[0].hp_max);
    assert.deepEqual(f.state().emb['42'].snapshot, snapshot);
    assert.deepEqual(getSiegeSave(f.reload(), f.world.now()).emb['42'].snapshot, snapshot);
    f.call(31911, { list: [f.saveTeam(42, 2, 4)] }); assert.equal(f.last(31911).res, 1);
    assert.equal(f.state().emb['42'].snapshot!.units[0].lev, 600);
    assert.deepEqual(f.state().emb['42'].snapshot!.artifacts, []);
  } finally { f.db.close(); }
});
