import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
const season = await import(process.env.ARENA_LEGACY_CANDIDATE ? pathToFileURL(process.env.ARENA_LEGACY_CANDIDATE).href : '../src/game/services/arenaSeason.ts');
const { settleArenaSeason, recordArenaSeason, arenaSeasonWindow, arenaSeasonStorageKey, arenaSeasonArchiveKey } = season;
const data = new GameData('data/config'), NOW = Date.parse('2026-10-30T12:00:00+08:00') / 1000, KEY = arenaSeasonStorageKey(1);
const LEGACY = { start: 1793289600, end: 1793894400, settled: false };
const backupKey = (start = LEGACY.start) => KEY + ':legacy:' + start;
function fixture(file = ':memory:') {
  const db = new Db(file), repo = new Repo(db), live = new Map<number, Player>(), logs: string[] = []; let now = NOW;
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => now, log: { info() {}, error() {}, warn: (m: string) => logs.push(m) },
    getOnline: (rid: number) => live.has(rid) ? { player: live.get(rid), send() {} } : undefined,
    createPlayer: (row: any) => live.get(row.rid) ?? new Player(repo, row), invalidateRank() {} };
  const add = (point = 2000, active = false) => {
    const a = repo.findOrCreateAccount({ account: 'arena-legacy-' + live.size, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: 'Legacy' + live.size, lev: 160, career: 1, sex: 1, realm: 0, gold: 0 })); live.set(p.rid, p);
    p.set('arena', { point, free_count: 3, buy_count: 0, seed: 1, logs: [], day: '2026-10-30', total_count: 999, weekCount: 100,
      ...(active ? { seasonParticipation: { key: arenaSeasonWindow(NOW).key, at: NOW - 60 } } : {}) }); p.flush(true); return p;
  };
  const seed = (value: any = LEGACY) => { const raw = JSON.stringify(value); repo.setGlobal(KEY, raw); return raw; };
  const state = () => JSON.parse(repo.getGlobal(KEY)!);
  return { db, repo, world, add, seed, state, logs, time: (value: number) => { now = value; } };
}

test('new actual challenges after a legacy migration still qualify in the observed current season', () => {
  const f = fixture(); try {
    const p = f.add(); f.seed(); settleArenaSeason(f.world);
    const save = p.read<any>('arena')!; f.repo.transaction(() => recordArenaSeason(f.world, [{ rid: p.rid, save, challenged: true }], NOW));
    assert.deepEqual(f.state().entries.map((e: any) => e.rid), [p.rid]); assert.equal(f.state().award, 'pending');
    const cut = arenaSeasonWindow(NOW).awardAt; f.time(cut); settleArenaSeason(f.world); assert.equal(f.repo.listMails(p.rid).length, 1);
    settleArenaSeason(f.world); assert.equal(f.repo.listMails(p.rid).length, 1);
  } finally { f.db.close(); }
});

test('migration preserves the exact legacy bytes and recovers only dated own participation before the new cutoff', () => {
  const f = fixture(); try {
    const active = f.add(2000, true), old = f.add(3000), raw = ' { "start": 1793289600, "end": 1793894400, "settled": false } ';
    f.repo.setGlobal(KEY, raw); settleArenaSeason(f.world); assert.equal(f.repo.getGlobal(backupKey()), raw);
    assert.deepEqual(f.state().entries.map((e: any) => e.rid), [active.rid]); assert.equal(f.repo.listMails(old.rid).length, 0);
    const before = f.repo.getGlobal(KEY); settleArenaSeason(f.world); assert.equal(f.repo.getGlobal(KEY), before); assert.equal(f.logs.length, 1);
  } finally { f.db.close(); }
});

test('first migration after cutoff never fabricates ranks or retroactively decays scores', () => {
  const f = fixture(); try {
    const p = f.add(2500, true); f.seed(); f.time(arenaSeasonWindow(NOW).decayAt + 1); settleArenaSeason(f.world);
    assert.equal(f.state().award, 'unobserved'); assert.equal(f.state().decayed, true); assert.deepEqual(f.state().entries, []);
    assert.equal(p.read<any>('arena')!.point, 2500); assert.equal(f.repo.loadModule<any>(p.rid, 'arena', null).point, 2500); assert.equal(f.repo.listMails(p.rid).length, 0);
  } finally { f.db.close(); }
});

test('a valid current archive takes precedence over the shallow pointer, preserving paid ranks and decay markers', () => {
  const f = fixture(); try {
    const p = f.add(2500, true); settleArenaSeason(f.world); const saved = { ...f.state(), award: 'paid', decayed: true };
    const archive = arenaSeasonArchiveKey(1, saved.key); f.repo.setGlobal(archive, JSON.stringify(saved)); const raw = f.seed(); settleArenaSeason(f.world);
    assert.deepEqual(f.state(), saved); assert.equal(f.repo.getGlobal(archive), JSON.stringify(saved)); assert.equal(f.repo.getGlobal(backupKey()), raw); assert.equal(f.repo.listMails(p.rid).length, 0);
  } finally { f.db.close(); }
});

for (const failure of ['backup', 'pointer']) test(`partial ${failure} SQL failure rolls back migration and its legacy backup, then retries`, () => {
  const f = fixture(); try {
    f.add(2500, true); const raw = f.seed(), set = f.repo.setGlobal.bind(f.repo); let hit = false;
    f.repo.setGlobal = (key, value) => { set(key, value); if (key === (failure === 'backup' ? backupKey() : KEY)) { hit = true; throw Error('partial migration'); } };
    assert.throws(() => settleArenaSeason(f.world)); assert.equal(hit, true); assert.equal(f.repo.getGlobal(KEY), raw); assert.equal(f.repo.getGlobal(backupKey()), undefined);
    f.repo.setGlobal = set; settleArenaSeason(f.world); assert.equal(f.state().version, 1); assert.equal(f.repo.getGlobal(backupKey()), raw);
  } finally { f.db.close(); }
});

test('malformed or future shallow records remain unchanged instead of being normalized into a valid season', () => {
  for (const value of [{ ...LEGACY, start: 1 }, { ...LEGACY, end: LEGACY.end + 1 }, { ...LEGACY, settled: 0 }, { ...LEGACY, extra: true },
    { ...LEGACY, start: LEGACY.start + 604800, end: LEGACY.end + 604800 }, { ...LEGACY, settled: true }, { ...LEGACY, version: 9 }]) {
    const f = fixture(); try {
      const raw = f.seed(value); assert.throws(() => settleArenaSeason(f.world)); assert.equal(f.repo.getGlobal(KEY), raw); assert.equal(f.repo.getGlobal(backupKey()), undefined);
    } finally { f.db.close(); }
  }
});

test('conflicting raw backup or corrupt current archive is preserved and blocks migration without replacing either record', () => {
  for (const kind of ['backup', 'archive']) {
    const f = fixture(); try {
      const raw = f.seed(), key = kind === 'backup' ? backupKey() : arenaSeasonArchiveKey(1, arenaSeasonWindow(NOW).key);
      f.repo.setGlobal(key, 'keep-corrupt-evidence'); assert.throws(() => settleArenaSeason(f.world)); assert.equal(f.repo.getGlobal(KEY), raw); assert.equal(f.repo.getGlobal(key), 'keep-corrupt-evidence');
    } finally { f.db.close(); }
  }
});

test('a settled legacy window overlapping this week cannot issue a second award, while an older paid week does not block this week', () => {
  for (const older of [false, true]) {
    const f = fixture(); try {
      const p = f.add(2500, true), start = LEGACY.start - (older ? 1209600 : 604800); f.seed({ start, end: start + 604800, settled: true }); settleArenaSeason(f.world);
      assert.equal(f.state().award, older ? 'pending' : 'unobserved'); f.time(arenaSeasonWindow(NOW).awardAt); settleArenaSeason(f.world);
      assert.equal(f.repo.listMails(p.rid).length, older ? 1 : 0);
    } finally { f.db.close(); }
  }
});

test('a separate process reloads the migrated pointer and raw backup, then awards once with actual current eligibility', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bwxx-arena-legacy-')), file = join(dir, 'game.db'), f = fixture(file);
  try {
    const p = f.add(2500, true), raw = f.seed(); settleArenaSeason(f.world); f.db.close();
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';import {Db} from './src/db/db.ts';import {Repo} from './src/db/repo.ts';import {Player} from './src/game/player.ts';
      import {GameData} from './src/data/configLoader.ts';import {settleArenaSeason,arenaSeasonWindow} from './src/game/services/arenaSeason.ts';
      const db=new Db(process.env.LEGACY_DB),repo=new Repo(db),at=arenaSeasonWindow(${NOW}).awardAt;
      const world={deps:{repo,data:new GameData('data/config'),config:{zoneId:1}},now:()=>at,getOnline:()=>undefined,createPlayer:row=>new Player(repo,row),log:{info(){},warn(){},error(){}}};
      assert.equal(repo.getGlobal('${backupKey()}'),process.env.LEGACY_RAW);settleArenaSeason(world);settleArenaSeason(world);assert.equal(repo.listMails(${p.rid}).length,1);db.close();
    `], { cwd: process.cwd(), env: { ...process.env, LEGACY_DB: file, LEGACY_RAW: raw }, encoding: 'utf8' });
    assert.equal(probe.status, 0, probe.stdout + probe.stderr);
  } finally { f.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('migration before the decay cutoff observes the upcoming decay once rather than suppressing it', () => {
  const f = fixture(); try {
    const p = f.add(2500); f.seed(); const w = arenaSeasonWindow(NOW); f.time(w.awardAt + 1); settleArenaSeason(f.world);
    assert.equal(f.state().award, 'unobserved'); assert.equal(f.state().decayed, false); f.time(w.decayAt); settleArenaSeason(f.world);
    assert.equal(p.read<any>('arena')!.point, 1750); settleArenaSeason(f.world); assert.equal(p.read<any>('arena')!.point, 1750);
  } finally { f.db.close(); }
});

test('a changed pointer during eligibility reads is never overwritten by migration', () => {
  const f = fixture(); try {
    const p = f.add(2500, true); f.seed(); f.world.getOnline = () => { f.repo.setGlobal(KEY, 'another writer'); return { player: p, send() {} }; };
    assert.throws(() => settleArenaSeason(f.world), /迁移冲突/); assert.equal(f.repo.getGlobal(KEY), 'another writer'); assert.equal(f.repo.getGlobal(backupKey()), undefined);
  } finally { f.db.close(); }
});

test('an existing identical backup is retained and a failing log cannot report a committed migration as failure', () => {
  const f = fixture(); try {
    const raw = f.seed(); f.repo.setGlobal(backupKey(), raw); f.world.log.warn = () => { throw Error('log disconnected'); };
    settleArenaSeason(f.world); assert.equal(f.state().award, 'pending'); assert.equal(f.repo.getGlobal(backupKey()), raw);
  } finally { f.db.close(); }
});
