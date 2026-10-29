import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { ArenaModule, getArenaSave } from '../src/game/modules/arena.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { RES_ATTR } from '../src/game/services/attrs.ts';
import { settleArenaSeason, recordArenaSeason, arenaSeasonStorageKey, arenaSeasonArchiveKey, arenaSeasonWindow } from '../src/game/services/arenaSeason.ts';

const NOW = Date.parse('2026-10-29T12:00:00+08:00') / 1000;
const WINDOW = arenaSeasonWindow(NOW), KEY = arenaSeasonStorageKey(1);
function fixture(file = ':memory:') {
  const db = new Db(file), repo = new Repo(db), data = new GameData('data/config'), live = new Map<number, Player>();
  let now = NOW;
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now,
    log: { info() {}, error() {} }, getOnline: (rid: number) => live.has(rid) ? { player: live.get(rid), send() {} } : undefined,
    createPlayer: (row: any) => live.get(row.rid) ?? new Player(repo, row), invalidateRank() {} };
  const add = (point = 2000, kind: 'active' | 'defense' | 'lifetime' | 'none' = 'active', zone = 1) => {
    const a = repo.findOrCreateAccount({ account: `season-${repo.allRoles(zone).length}-${zone}`, zoneId: zone });
    const row = repo.createRole({ accountId: a.id, zoneId: zone, name: `Season${a.id}`, career: 0, sex: 1, realm: 0, lev: 200, gold: 0 });
    const p = new Player(repo, row); live.set(p.rid, p);
    if (kind !== 'none') p.set('arena', { point, free_count: 3, buy_count: 0, seed: 1, logs: [], day: '2026-10-29',
      total_count: 500, weekCount: 100, weekKey: WINDOW.key, targetTaken: [],
      ...(kind === 'active' ? { seasonParticipation: { key: WINDOW.key, at: NOW - 10 } } : {}),
      ...(kind === 'defense' ? { logs: [{ s_role_id: p.rid + 1, result: 3, time: NOW - 10 }] } : {}) });
    assert.equal(p.flush(true), true); return p;
  };
  const state = () => JSON.parse(repo.getGlobal(KEY)!);
  const point = (p: Player) => repo.loadModule<any>(p.rid, 'arena', null)?.point;
  const call = (p: Player, cmd: number, value: any = {}) => {
    const handlers = new Map<number, any>(), packets: any[] = [];
    new ArenaModule().register({ on: (c, h) => handlers.set(c, h) });
    handlers.get(cmd)({ cmd, data: value, world, session: { player: p, world, send: (c: number, d: any) => packets.push({ cmd: c, data: d }) } });
    return packets;
  };
  const battle = (p: Player) => {
    p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '1': 1 } }); p.flush(true);
    const info = call(p, 14201).find(r => r.cmd === 14201).data;
    return { order: info.enemy_list[0].order, id: info.enemy_list[0].id };
  };
  return { db, repo, data, world, live, add, state, point, call, battle, time: (t: number) => { now = t; } };
}

test('season award and decay cutoffs are Sunday 21:00 and 23:59 Shanghai independently of host TZ', () => {
  const old = process.env.TZ;
  try { for (const zone of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
    process.env.TZ = zone;
    const w = arenaSeasonWindow(NOW);
    assert.equal(new Date(w.awardAt * 1000).toISOString(), '2026-11-01T13:00:00.000Z');
    assert.equal(new Date(w.decayAt * 1000).toISOString(), '2026-11-01T15:59:00.000Z');
    assert.deepEqual(arenaSeasonWindow(WINDOW.awardAt), WINDOW);
  } } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
});

test('only actual current-season initiators receive compressed rank rewards, stable ties and season configuration', () => {
  const f = fixture(); try {
    const a = f.add(2200), b = f.add(2200), absent = [f.add(30000, 'lifetime'), f.add(31000, 'defense'), f.add(1000, 'none'), f.add(32000, 'active', 2)];
    settleArenaSeason(f.world); assert.deepEqual(f.state().entries.map((e: any) => e.rid), [a.rid, b.rid]);
    f.time(WINDOW.awardAt - 1); settleArenaSeason(f.world); assert.equal(f.repo.listMails(a.rid).length, 0);
    f.time(WINDOW.awardAt); settleArenaSeason(f.world);
    const first = f.repo.listMails(a.rid)[0], second = f.repo.listMails(b.rid)[0];
    assert.match(first.content, /排名第1名，截止积分2200/); assert.match(second.content, /排名第2名/);
    assert.deepEqual(JSON.parse(first.items), { assets: [{ type: RES_ATTR.gold, val: 600 }, { type: RES_ATTR.prestige, val: 5000 }], items: [] });
    assert.equal(JSON.parse(second.items).assets[0].val, 400);
    for (const p of absent) assert.equal(f.repo.listMails(p.rid).length, 0);
    settleArenaSeason(f.world); assert.equal(f.repo.listMails(a.rid).length, 1);
    assert.equal(f.point(a), 2200); assert.equal(f.state().award, 'paid');
  } finally { f.db.close(); }
});

test('migration accepts only dated outgoing win/loss proof and retains eligibility after capped logs disappear', () => {
  const f = fixture(); try {
    const roles = Array.from({ length: 7 }, () => f.add(2000, 'lifetime'));
    const logs = [
      { result: 1, time: NOW - 10 }, { result: 2, time: NOW - 10 }, { result: 3, time: NOW - 10 },
      { result: 4, time: NOW - 10 }, { result: 1, time: WINDOW.start - 1 }, { result: 1, time: NOW + 10 }, { result: 1, time: NOW - 10, foreign: true },
    ];
    roles.forEach((p, i) => { const l = logs[i]; p.set('arena', { ...p.read<any>('arena'), logs: [{ ...l, s_role_id: l.foreign ? p.rid + 1 : p.rid }] }); p.flush(true); });
    settleArenaSeason(f.world); assert.deepEqual(f.state().entries.map((e: any) => e.rid), roles.slice(0, 2).map(p => p.rid));
    for (const p of roles.slice(0, 2)) { p.set('arena', { ...p.read<any>('arena'), logs: [] }); p.flush(true); }
    f.time(WINDOW.awardAt); settleArenaSeason(f.world);
    assert.equal(f.repo.listMails(roles[0].rid).length, 1); assert.equal(f.repo.listMails(roles[1].rid).length, 1);
  } finally { f.db.close(); }
});

test('battle journal tracks both scores while defensive participation never qualifies the defender', () => {
  const f = fixture(); try {
    const a = f.add(2000, 'lifetime'), b = f.add(2500, 'defense'); settleArenaSeason(f.world);
    f.repo.transaction(() => recordArenaSeason(f.world, [{ rid: a.rid, save: { ...a.read<any>('arena'), point: 2050 }, challenged: true },
      { rid: b.rid, save: { ...b.read<any>('arena'), point: 2450 }, challenged: false }], NOW));
    assert.deepEqual(f.state().entries, [{ rid: a.rid, point: 2050, qualifiedAt: NOW }]);
    f.repo.transaction(() => recordArenaSeason(f.world, [{ rid: b.rid, save: { ...b.read<any>('arena'), point: 2400 }, challenged: true }], NOW + 1));
    f.repo.transaction(() => recordArenaSeason(f.world, [{ rid: a.rid, save: { ...a.read<any>('arena'), point: 2100 }, challenged: false }], NOW + 2));
    assert.equal(f.state().entries[0].point, 2100); assert.equal(f.state().entries.length, 2);
    const frozen = f.repo.getGlobal(KEY); recordArenaSeason(f.world, [{ rid: a.rid, save: { ...a.read<any>('arena'), point: 9000 }, challenged: true }], WINDOW.awardAt);
    assert.equal(f.repo.getGlobal(KEY), frozen);
  } finally { f.db.close(); }
});

for (const failure of ['mail', 'archive']) test(`partial ${failure} SQL failure rolls back every mail and paid marker before safe retry`, () => {
  const f = fixture(); try {
    const a = f.add(), b = f.add(); settleArenaSeason(f.world); const before = f.repo.getGlobal(KEY);
    const add = f.repo.addMail.bind(f.repo), set = f.repo.setGlobal.bind(f.repo); let calls = 0, notices = 0;
    f.world.getOnline = () => { notices++; return undefined; };
    if (failure === 'mail') f.repo.addMail = m => { const id = add(m); if (++calls === 2) throw Error('partial mail'); return id; };
    else f.repo.setGlobal = (k, v) => { set(k, v); if (k.includes(':archive:')) throw Error('partial archive'); };
    f.time(WINDOW.awardAt); assert.throws(() => settleArenaSeason(f.world), /partial/);
    assert.equal(f.repo.getGlobal(KEY), before); assert.equal(f.repo.listMails(a.rid).length, 0); assert.equal(f.repo.listMails(b.rid).length, 0); assert.equal(notices, 0);
    f.repo.addMail = add; f.repo.setGlobal = set; settleArenaSeason(f.world); settleArenaSeason(f.world);
    assert.equal(f.repo.listMails(a.rid).length, 1); assert.equal(f.repo.listMails(b.rid).length, 1); assert.equal(notices, 2);
  } finally { f.db.close(); }
});

test('notification failure occurs after durable award and never duplicates a season mail', () => {
  const f = fixture(); try {
    const a = f.add(); settleArenaSeason(f.world); f.world.getOnline = () => { throw Error('disconnected'); };
    f.time(WINDOW.awardAt); settleArenaSeason(f.world); settleArenaSeason(f.world);
    assert.equal(f.repo.listMails(a.rid).length, 1); assert.equal(f.state().award, 'paid');
  } finally { f.db.close(); }
});

test('23:59 decay floors seventy percent with minimum 1000 for all entered roles and runs only once', () => {
  const f = fixture(); try {
    const a = f.add(2001), b = f.add(900, 'lifetime'), missing = f.add(0, 'none'); settleArenaSeason(f.world);
    f.time(WINDOW.decayAt - 1); settleArenaSeason(f.world); assert.equal(f.point(a), 2001);
    f.time(WINDOW.decayAt); settleArenaSeason(f.world);
    assert.equal(f.point(a), 1400); assert.equal(a.read<any>('arena').point, 1400); assert.equal(f.point(b), 1000);
    assert.equal(f.point(missing), undefined); assert.equal(f.repo.listModules(missing.rid).includes('arena'), false);
    settleArenaSeason(f.world); assert.equal(f.point(a), 1400); assert.equal(f.state().decayed, true);
    assert.match(f.repo.listMails(a.rid)[0].content, /截止积分2001/);
  } finally { f.db.close(); }
});

test('partial multi-role decay rolls back SQL, player caches and decay marker then retries once', () => {
  const f = fixture(); try {
    const a = f.add(3000), b = f.add(4000); settleArenaSeason(f.world); f.time(WINDOW.awardAt); settleArenaSeason(f.world);
    const before = f.repo.getGlobal(KEY), save = f.repo.saveModule.bind(f.repo); let calls = 0;
    f.repo.saveModule = (rid, key, value) => { save(rid, key, value); if (key === 'arena' && ++calls === 2) throw Error('partial decay'); };
    f.time(WINDOW.decayAt); assert.throws(() => settleArenaSeason(f.world), /partial decay/);
    assert.equal(f.repo.getGlobal(KEY), before); assert.equal(f.point(a), 3000); assert.equal(f.point(b), 4000);
    assert.equal(a.read<any>('arena').point, 3000); assert.equal(b.read<any>('arena').point, 4000);
    f.repo.saveModule = save; settleArenaSeason(f.world); assert.equal(f.point(a), 2100); assert.equal(f.point(b), 2800);
    assert.equal(f.repo.listMails(a.rid).length, 1);
  } finally { f.db.close(); }
});

test('real World uses retained unsaved authority for qualification, cutoff score and decay', () => {
  const f = fixture(); try {
    const a = f.add(2000, 'lifetime'); a.set('arena', { ...a.read<any>('arena'), point: 3001, seasonParticipation: { key: WINDOW.key, at: NOW - 1 } });
    const world = new World(f.world.deps); world.now = () => f.world.now(); world.retainUnsavedPlayer(a);
    settleArenaSeason(world); assert.equal(f.state().entries[0].point, 3001);
    f.time(WINDOW.decayAt); settleArenaSeason(world); assert.equal(f.point(a), 2100); assert.equal(a.read<any>('arena').point, 2100);
    assert.match(f.repo.listMails(a.rid)[0].content, /截止积分3001/); world.stop();
  } finally { f.db.close(); }
});

test('first observation after cutoff never invents historical ranks or applies an already missed decay', () => {
  const f = fixture(); try {
    const a = f.add(3000); f.time(WINDOW.end + 20 * 86400); settleArenaSeason(f.world);
    assert.equal(f.repo.listMails(a.rid).length, 0); assert.equal(f.point(a), 3000);
    const current = arenaSeasonWindow(f.world.now()); assert.equal(f.state().key, current.key);
  } finally { f.db.close(); }
});

test('observed old season settles once on delayed restart without gifting skipped weeks or carrying eligibility', () => {
  const f = fixture(); try {
    const a = f.add(3000); settleArenaSeason(f.world);
    f.time(WINDOW.end + 21 * 86400 + 1); settleArenaSeason(f.world); settleArenaSeason(f.world);
    assert.equal(f.repo.listMails(a.rid).length, 1); assert.equal(f.point(a), 2100); assert.deepEqual(f.state().entries, []);
    assert.equal(JSON.parse(f.repo.getGlobal(arenaSeasonArchiveKey(1, WINDOW.key))!).decayed, true);
    const current = arenaSeasonWindow(f.world.now()); f.time(current.awardAt); settleArenaSeason(f.world); assert.equal(f.repo.listMails(a.rid).length, 1);
  } finally { f.db.close(); }
});

test('paid archive restores a missing current pointer without duplicate mail, and rejects foreign archive keys', () => {
  const f = fixture(); try {
    const a = f.add(); settleArenaSeason(f.world); f.time(WINDOW.awardAt); settleArenaSeason(f.world);
    f.db.run('DELETE FROM global_kv WHERE k=?', KEY); settleArenaSeason(f.world); assert.equal(f.repo.listMails(a.rid).length, 1);
    const paid = f.state(); f.db.run('DELETE FROM global_kv WHERE k=?', KEY);
    f.repo.setGlobal(arenaSeasonArchiveKey(1, WINDOW.key), JSON.stringify({ ...paid, ...arenaSeasonWindow(WINDOW.start - 1), observedAt: WINDOW.start - 10, entries: [] }));
    assert.throws(() => settleArenaSeason(f.world), /归档标识/); assert.equal(f.repo.getGlobal(KEY), undefined);
  } finally { f.db.close(); }
});

test('invalid JSON, legacy pointer and damaged entries fail closed without replacing evidence', () => {
  const f = fixture(); try {
    f.add(); settleArenaSeason(f.world); const good = f.state();
    for (const raw of ['{', 'null', '{}', JSON.stringify({ lastPeriod: 42 }), JSON.stringify({ ...good, entries: [good.entries[0], good.entries[0]] }),
      JSON.stringify({ ...good, entries: [{ ...good.entries[0], point: null }] }), JSON.stringify({ ...good, entries: [{ ...good.entries[0], qualifiedAt: WINDOW.awardAt }] })]) {
      f.repo.setGlobal(KEY, raw); assert.throws(() => settleArenaSeason(f.world)); assert.equal(f.repo.getGlobal(KEY), raw);
    }
  } finally { f.db.close(); }
});

test('invalid season reward configuration blocks whole award instead of partially paying or using daily rewards', () => {
  const f = fixture(); try {
    const a = f.add(); settleArenaSeason(f.world); f.time(WINDOW.awardAt);
    const original = f.data.records.bind(f.data);
    for (const rows of [[], [{ low: 2, up: 2, award: { type: 'gain', label: 'gold', num: 1 } }],
      [{ low: 1, up: 999999, award: { '0': { type: 'gain', label: 'gold', num: 600 }, '1': null } }],
      [{ low: 1, up: 999999, award: { type: 'gain', label: 'unknown', num: 1 } }]]) {
      f.data.records = ((table: string, sheet: string) => table === 'arena_data' && sheet === 'seasonreward' ? rows : original(table, sheet)) as typeof f.data.records;
      assert.throws(() => settleArenaSeason(f.world), /配置|档位|损坏|资源/);
      assert.equal(f.repo.listMails(a.rid).length, 0); assert.equal(f.state().award, 'pending');
    }
    f.data.records = original; settleArenaSeason(f.world); assert.equal(f.repo.listMails(a.rid).length, 1);
  } finally { f.db.close(); }
});

test('successful challenge records qualification in its battle transaction; partial journal write rolls the battle back', () => {
  const f = fixture(); try {
    const a = f.add(2000, 'lifetime'), foe = f.battle(a); settleArenaSeason(f.world);
    const before = structuredClone(getArenaSave(a)), journal = f.repo.getGlobal(KEY), set = f.repo.setGlobal.bind(f.repo);
    f.repo.setGlobal = (k, v) => { set(k, v); if (k === KEY) throw Error('partial battle journal'); };
    const failed = f.call(a, 14202, foe); assert.equal(failed.find(r => r.cmd === 14202).data.res, 0);
    assert.deepEqual(a.read('arena'), before); assert.equal(f.repo.getGlobal(KEY), journal);
    assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM battle_record')!.n, 0);
    f.repo.setGlobal = set; const ok = f.call(a, 14202, foe); assert.equal(ok.find(r => r.cmd === 14202).data.res, 1);
    const saved = a.read<any>('arena'); assert.deepEqual(saved.seasonParticipation, { key: WINDOW.key, at: NOW });
    assert.equal(f.state().entries[0].rid, a.rid); assert.equal(f.state().entries[0].point, saved.point);
    assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM battle_record')!.n, 1);
  } finally { f.db.close(); }
});

test('cutoff challenge settles frozen pre-fight score first; failed award blocks cost and battle', () => {
  const f = fixture(); try {
    const a = f.add(2000), foe = f.battle(a); settleArenaSeason(f.world); f.time(WINDOW.awardAt);
    const before = structuredClone(a.read<any>('arena')), add = f.repo.addMail.bind(f.repo);
    f.repo.addMail = m => { add(m); throw Error('award disk failure'); };
    assert.equal(f.call(a, 14202, foe).find(r => r.cmd === 14202).data.res, 0); assert.deepEqual(a.read('arena'), before);
    assert.equal(f.repo.listMails(a.rid).length, 0); assert.equal(f.db.get<any>('SELECT COUNT(*) n FROM battle_record')!.n, 0);
    f.repo.addMail = add; assert.equal(f.call(a, 14202, foe).find(r => r.cmd === 14202).data.res, 1);
    assert.match(f.repo.listMails(a.rid)[0].content, /截止积分2000/); assert.equal(f.state().entries[0].point, 2000);
  } finally { f.db.close(); }
});

test('season journal, reward and decay flags survive real SQLite close and reopen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-arena-season-')), file = path.join(dir, 'season.db');
  try {
    const f = fixture(file), a = f.add(3001), rid = a.rid; settleArenaSeason(f.world); f.db.close();
    const g = fixture(file); g.time(WINDOW.decayAt); settleArenaSeason(g.world); assert.equal(g.repo.listMails(rid).length, 1); g.db.close();
    const h = fixture(file); h.time(WINDOW.decayAt + 1); settleArenaSeason(h.world);
    assert.equal(h.repo.listMails(rid).length, 1); assert.equal(h.repo.loadModule<any>(rid, 'arena', null).point, 2100); assert.equal(h.state().decayed, true); h.db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
