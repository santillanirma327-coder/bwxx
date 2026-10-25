import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { World } from '../src/game/world.ts';
import { GameData } from '../src/data/configLoader.ts';
import { getMingzhaoSave, MingzhaoModule, weekStartOf } from '../src/game/modules/mingzhao.ts';
import { settleMingzhaoRanking, readMingzhaoRanking, recordMingzhaoRanking, mingzhaoRankRows, mingzhaoRankCutoff } from '../src/game/services/mingzhaoRanking.ts';
import { getByLabel } from '../src/game/services/wallet.ts';
import { countItem } from '../src/game/services/item.ts';
import { MailModule } from '../src/game/modules/mail.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config'), cutoff = Date.parse('2026-10-25T23:50:00+08:00') / 1000, week = weekStartOf(cutoff);
function fixture(t: TestContext, scores = [50000, 45000, 10000]) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const world = new World({ ...WORLD_DEPS(data), repo } as never); let time = cutoff - 1; world.now = () => time;
  const players: Player[] = [], packets: any[] = [];
  const add = (score: number, zoneId = 1, lev = 220, scoreTime = cutoff - 100) => {
    const a = repo.findOrCreateAccount({ account: 'mz-weekly-' + players.length, zoneId });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId, name: 'Rank' + players.length, lev, career: 0, sex: 1, realm: 0, gold: 0 }));
    const s = getMingzhaoSave(p); s.weekStart = week; s.score = score; s.scoreTime = scoreTime; p.markDirty('mingzhao'); p.flush(true); players.push(p); return p;
  };
  for (const score of scores) add(score);
  const session: any = { player: players[0], send: (cmd: number, value: any) => packets.push({ cmd, data: structuredClone(value) }) };
  world.onlineByRid.set(players[0].rid, session);
  const handlers = new Map<number, any>(); new MingzhaoModule().register({ on: (cmd, h) => handlers.set(cmd, h) }); new MailModule().register({ on: (cmd, h) => handlers.set(cmd, h) });
  const call = (cmd: number, args: any = {}) => { packets.length = 0; handlers.get(cmd)({ cmd, data: args, session, world, reply: session.send }); return packets.findLast(p => p.cmd === cmd)?.data; };
  return { world, repo, players, session, packets, add, call, now: (value: number) => { time = value; },
    mails: () => players.flatMap(p => repo.listMails(p.rid).filter(m => m.title.startsWith('冥沼地道排行奖励'))) };
}

test('weekly cutoff is exactly Sunday 23:50 Shanghai and live ranks include offline same-zone scores', t => {
  const f = fixture(t); f.add(100000, 2); f.add(90000, 1, 174); f.add(80000, 1, 220, 0);
  assert.equal(mingzhaoRankCutoff(week), cutoff); settleMingzhaoRanking(f.world);
  assert.deepEqual(mingzhaoRankRows(f.world).map(e => e.score), [50000, 45000, 10000]); assert.equal(f.mails().length, 0);
  assert.equal(f.call(11154).my_score, 50000); assert.equal(f.call(11154).rank_list.length, 3);
});

test('equal scores use achievement time then role ID, independent of online status', t => {
  const f = fixture(t, [100, 100, 100]); const s = getMingzhaoSave(f.players[2]); s.scoreTime = cutoff - 200; f.players[2].markDirty('mingzhao'); f.players[2].flush(true);
  assert.deepEqual(mingzhaoRankRows(f.world).map(e => e.rid), [f.players[2].rid, f.players[0].rid, f.players[1].rid]);
});

test('boundary mails online and offline rewards and timed titles atomically exactly once', t => {
  const f = fixture(t); settleMingzhaoRanking(f.world); f.now(cutoff); settleMingzhaoRanking(f.world);
  assert.equal(f.mails().length, 3); assert.deepEqual(JSON.parse(f.repo.listMails(f.players[0].rid)[0].items).items.map((i: any) => [i.base_id, i.quantity]), [[88, 20000], [2000167, 10]]);
  assert.ok(f.packets.some(p => p.cmd === 16000));
  const first = f.repo.loadModule<any>(f.players[0].rid, 'title', null), second = f.repo.loadModule<any>(f.players[1].rid, 'title', null);
  assert.equal(first.owned['3000110'].expire, cutoff + 604799); assert.equal(second.owned['3000217'].expire, cutoff + 604799);
  assert.equal(f.players[0].read<any>('title').owned['3000110'].expire, first.owned['3000110'].expire);
  assert.equal(f.repo.loadModule(f.players[2].rid, 'title', null), null);
  settleMingzhaoRanking(f.world); assert.equal(f.mails().length, 3); assert.equal(readMingzhaoRanking(f.world)?.settled, true);
});

test('weekly attachments claim through existing mailbox once with canonical wallet and inventory persistence', t => {
  const f = fixture(t); settleMingzhaoRanking(f.world); f.now(cutoff); settleMingzhaoRanking(f.world);
  const id = f.repo.listMails(f.players[0].rid)[0].id;
  assert.equal(f.call(16004, { id }).code, 1); assert.equal(getByLabel(f.players[0], 'nether_fruit'), 20000); assert.equal(countItem(f.players[0], 2000167), 10);
  f.call(16004, { id }); const p = new Player(f.repo, f.repo.getRole(f.players[0].rid)!);
  assert.equal(getByLabel(p, 'nether_fruit'), 20000); assert.equal(countItem(p, 2000167), 10);
});

test('post-cutoff personal points cannot alter frozen weekly ranks, rewards or achievement order', t => {
  const f = fixture(t); settleMingzhaoRanking(f.world); f.now(cutoff);
  f.players[0].commitMutation(() => { const s = getMingzhaoSave(f.players[0]); s.score = 90000; s.scoreTime = cutoff; f.players[0].markDirty('mingzhao'); recordMingzhaoRanking(f.world, f.players[0]); });
  settleMingzhaoRanking(f.world); assert.equal(f.call(11154).my_score, 50000); assert.equal(getMingzhaoSave(f.players[0]).score, 90000);
  assert.equal(readMingzhaoRanking(f.world)?.entries[0].score, 50000); assert.equal(f.mails().length, 3);
});

test('partial mail insertion rolls back previous mails, titles and marker without false online updates', t => {
  const f = fixture(t); settleMingzhaoRanking(f.world); const before = f.repo.getGlobal('mingzhao:rank:1'), insert = f.repo.addMail.bind(f.repo); let n = 0;
  f.now(cutoff); f.packets.length = 0; f.repo.addMail = mail => { const id = insert(mail); if (++n === 2) throw Error('partial weekly mail'); return id; };
  assert.throws(() => settleMingzhaoRanking(f.world), /partial weekly/); assert.equal(f.mails().length, 0); assert.equal(f.repo.getGlobal('mingzhao:rank:1'), before);
  assert.equal(f.players[0].read('title'), undefined); assert.equal(f.repo.loadModule(f.players[0].rid, 'title', null), null); assert.deepEqual(f.packets, []);
  f.repo.addMail = insert; settleMingzhaoRanking(f.world); assert.equal(f.mails().length, 3); settleMingzhaoRanking(f.world); assert.equal(f.mails().length, 3);
});

test('late marker-write failure rolls back all rewards and retry after a fresh World awards once', t => {
  const f = fixture(t); settleMingzhaoRanking(f.world); const before = f.repo.getGlobal('mingzhao:rank:1'), set = f.repo.setGlobal.bind(f.repo); f.now(cutoff);
  f.repo.setGlobal = (...args) => { set(...args); if (args[0] === 'mingzhao:rank:1') throw Error('partial marker'); };
  assert.throws(() => settleMingzhaoRanking(f.world), /partial marker/); assert.equal(f.mails().length, 0); assert.equal(f.repo.getGlobal('mingzhao:rank:1'), before);
  f.repo.setGlobal = set; const cold = new World({ ...WORLD_DEPS(data), repo: f.repo } as never); cold.now = () => cutoff;
  settleMingzhaoRanking(cold); assert.equal(f.mails().length, 3); settleMingzhaoRanking(cold); assert.equal(f.mails().length, 3);
});

test('malformed partial rank rewards and missing eligible title configuration preserve the frozen draft for retry', t => {
  for (const missingTitle of [false, true]) {
    const f = fixture(t); settleMingzhaoRanking(f.world); f.now(cutoff); const before = f.repo.getGlobal('mingzhao:rank:1'), adapter = Object.create(data);
    adapter.records = (table: string, sheet: string) => data.records<any>(table, sheet).map(row => !missingTitle && table === 'dungeon_rune_data' && sheet === 'rkCfg' && row.min === 1 ? { ...row, award: { '0': { type: 'gain', label: 'item', base_id: 88, num: 2 }, '1': { base_id: 88, num: 2 } } } : row);
    adapter.record = (table: string, sheet: string, id: number) => missingTitle && table === 'designation_data' && id === 3000110 ? undefined : data.record(table, sheet, id);
    f.world.deps.data = adapter; assert.throws(() => settleMingzhaoRanking(f.world)); assert.equal(f.mails().length, 0); assert.equal(f.repo.getGlobal('mingzhao:rank:1'), before);
    f.world.deps.data = data; settleMingzhaoRanking(f.world); assert.equal(f.mails().length, 3);
  }
});

test('Monday starts an empty week without erasing permanent unlocks, and backwards clock cannot re-award', t => {
  const f = fixture(t); const s = getMingzhaoSave(f.players[0]); s.floors['1001'] = 1; f.players[0].markDirty('mingzhao'); f.players[0].flush(true);
  settleMingzhaoRanking(f.world); f.now(week + 7 * 86400); settleMingzhaoRanking(f.world); assert.equal(f.mails().length, 3);
  assert.deepEqual(mingzhaoRankRows(f.world), []); assert.equal(f.call(11150).cur_id, 1002); assert.equal(getMingzhaoSave(f.players[0]).score, 0);
  f.now(cutoff - 1); settleMingzhaoRanking(f.world); assert.equal(f.mails().length, 3); assert.equal(readMingzhaoRanking(f.world)?.week, week + 7 * 86400);
});

test('missed weeks settle only the observed period, and expired honors are not invented for elapsed weeks', t => {
  const f = fixture(t); settleMingzhaoRanking(f.world); f.now(week + 5 * 7 * 86400); settleMingzhaoRanking(f.world);
  assert.equal(f.mails().length, 3); assert.equal(f.repo.loadModule(f.players[0].rid, 'title', null), null);
  assert.equal(readMingzhaoRanking(f.world)?.week, week + 5 * 7 * 86400); assert.deepEqual(mingzhaoRankRows(f.world), []);
});

test('a first observation after cutoff excludes unsafe post-cutoff totals instead of reconstructing prior points', t => {
  const f = fixture(t, [90000]); const s = getMingzhaoSave(f.players[0]); s.scoreTime = cutoff + 1; f.players[0].markDirty('mingzhao'); f.players[0].flush(true); f.now(cutoff + 2);
  settleMingzhaoRanking(f.world); assert.deepEqual(mingzhaoRankRows(f.world), []); assert.equal(f.mails().length, 0);
});

test('a real victory and its rank entry roll back together if a later player-module save fails', t => {
  const f = fixture(t, [0]); f.now(week + 12 * 3600); const p = f.players[0], s = getMingzhaoSave(p);
  const bases = [105010, 105020, 105030, 105040, 105050, 105060, 105070, 105080, 105130, 105140, 105150, 105160];
  p.set('hero', { heroes: bases.map((base, i) => ({ ...createHero(base, i + 1, 330, 15), stage: 6, wake_lev: 1 })), next_id: 13, max_num: 200, buy_count: 0 });
  s.teams = [46, 47].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) })); p.markDirty('mingzhao'); p.flush(true);
  settleMingzhaoRanking(f.world); const before = readMingzhaoRanking(f.world), write = f.repo.saveModule.bind(f.repo);
  f.repo.saveModule = (...args) => { write(...args); throw Error('partial winning rank'); };
  assert.equal(f.call(11151, { floor_id: 1001 }).res, 0); assert.deepEqual(readMingzhaoRanking(f.world), before); assert.equal(getByLabel(p, 'nether_fruit'), 0);
  f.repo.saveModule = write; assert.equal(f.call(11151, { floor_id: 1001 }).is_all_win, 1); assert.ok(readMingzhaoRanking(f.world)!.entries[0].score > 0);
});

test('all configured rank tier boundaries pay through rank 1000; native top-100 list keeps the true own rank', t => {
  const f = fixture(t, Array.from({ length: 1001 }, (_, i) => 50000 - i));
  settleMingzhaoRanking(f.world); f.now(cutoff); settleMingzhaoRanking(f.world); assert.equal(f.mails().length, 1000);
  for (const [rank, fruit] of [[1, 20000], [2, 16000], [3, 14000], [6, 12000], [10, 10000], [20, 8000], [50, 6000], [100, 4000], [200, 3000], [500, 2000], [1000, 1000]]) {
    const mail = f.repo.listMails(f.players[rank - 1].rid)[0]; assert.equal(JSON.parse(mail.items).items.find((i: any) => i.base_id === 88).quantity, fruit);
  }
  assert.equal(f.repo.listMails(f.players[1000].rid).length, 0); f.session.player = f.players[1000];
  const rank = f.call(11154); assert.equal(rank.rank_list.length, 100); assert.equal(rank.my_rank, 1001); assert.equal(rank.my_score, 49000);
});

test('ordinary gameplay preparation and frozen queries never rescan every role', t => {
  const f = fixture(t); settleMingzhaoRanking(f.world); const all = f.repo.allRoles.bind(f.repo); let scans = 0;
  f.repo.allRoles = (...args) => { scans++; return all(...args); };
  for (let i = 0; i < 4; i++) settleMingzhaoRanking(f.world);
  assert.equal(scans, 0); f.now(cutoff); settleMingzhaoRanking(f.world); mingzhaoRankRows(f.world); assert.equal(scans, 0);
});
