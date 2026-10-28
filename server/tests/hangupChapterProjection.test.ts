import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { HangupModule, getHangup } from '../src/game/modules/hangup.ts';
import { getRechargeSave } from '../src/game/modules/recharge.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const source = new GameData('data/config');
function fixture(t: TestContext) {
  const db = new Db(':memory:'), repo = new Repo(db); t.after(() => db.close());
  const account = repo.findOrCreateAccount({ account: 'chapter-projection', zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1,
    name: '章节查询', lev: 200, career: 1, sex: 1, realm: 1, gold: 0 }), () => 1800000000);
  const data = Object.create(source) as GameData;
  const world: any = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1800000000 };
  let packet: any;
  const session: any = { world, player, send(cmd: number, value: any) { if (cmd === 14101) packet = structuredClone(value); } };
  const module = new HangupModule();
  // A real entered role has recharge privileges initialized; fastQuota reads that existing module.
  const save = getHangup(player); getRechargeSave(player); player.flush(true);
  return { db, player, data, save, query() {
    module.pushHangup({ session, world, cmd: 14101, data: {}, reply() {} });
    return packet.chapter_ids;
  } };
}

// Independent reference: the previous per-chapter scan, including missing/zero sentinel semantics.
function reference(stages: Record<string, any>, chapters: Record<string, unknown>, current: number) {
  return Object.keys(chapters).map(Number).filter(chapter => {
    if (!Number.isFinite(chapter)) return false;
    let best = 0;
    for (const [key, row] of Object.entries(stages)) {
      if (Number(row.chapter) !== chapter) continue;
      const id = Number(key);
      if (Number.isFinite(id) && (best === 0 || id < best)) best = id;
    }
    return best <= current;
  }).map(chapter_id => ({ chapter_id }));
}

test('chapter projection matches the prior algorithm across real progression boundaries without saving', t => {
  const f = fixture(t);
  const stages = source.sheet('main_guard_data', 'stageData'), chapters = source.sheet('main_guard_data', 'chapterData');
  const sql = f.db.all('SELECT * FROM role_module ORDER BY module');
  for (const current of [0, 1, 5, 20, 21, 120, 300, 600, 601]) {
    f.save.cur_id = current;
    const before = structuredClone(f.player.read('hangup')), dirty = f.player.dirtyCount;
    assert.deepEqual(f.query(), reference(stages, chapters, current));
    assert.deepEqual(f.player.read('hangup'), before);
    assert.equal(f.player.dirtyCount, dirty);
  }
  assert.deepEqual(f.db.all('SELECT * FROM role_module ORDER BY module'), sql);
});

test('one chapter-list request reads the stage sheet at most once, irrespective of chapter count', t => {
  const f = fixture(t), sheet = f.data.sheet.bind(f.data); let reads = 0;
  f.data.sheet = ((name: string, key: string) => {
    if (name === 'main_guard_data' && key === 'stageData') reads++;
    return sheet(name, key);
  }) as any;
  f.query();
  assert.equal(reads, 1);
});

test('chapter indices are request-local and observe table replacement and in-place edits immediately', t => {
  const f = fixture(t), sheet = f.data.sheet.bind(f.data);
  let stages: Record<string, any> = { '10': { chapter: '1' }, '2': { chapter: 1 }, '20': { chapter: 2 } };
  const chapters = { '1': {}, '2': {}, '3': {} };
  f.data.sheet = ((name: string, key: string) => name === 'main_guard_data' && key === 'stageData' ? stages :
    name === 'main_guard_data' && key === 'chapterData' ? chapters : sheet(name, key)) as any;
  f.save.cur_id = 5;
  assert.deepEqual(f.query(), reference(stages, chapters, 5));
  stages['2'].chapter = 2;
  assert.deepEqual(f.query(), [{ chapter_id: 2 }, { chapter_id: 3 }]);
  stages = { '3': { chapter: 1 }, '30': { chapter: 2 } };
  assert.deepEqual(f.query(), [{ chapter_id: 1 }, { chapter_id: 3 }]);
});

test('missing stages, numeric chapter coercion and finite-key filtering preserve existing output order', t => {
  const f = fixture(t), sheet = f.data.sheet.bind(f.data);
  const stages = { '0': { chapter: '1' }, '2': { chapter: 1 }, '-1': { chapter: 2 }, invalid: { chapter: 3 }, '4': { chapter: 'bad' } };
  const chapters = { '1': {}, '03': {}, '2': {}, invalid: {}, '4': {} };
  f.data.sheet = ((name: string, key: string) => name === 'main_guard_data' && key === 'stageData' ? stages :
    name === 'main_guard_data' && key === 'chapterData' ? chapters : sheet(name, key)) as any;
  for (const current of [0, 1, 2, 50]) {
    f.save.cur_id = current;
    assert.deepEqual(f.query(), reference(stages, chapters, current));
  }
  f.data.has = () => false;
  assert.deepEqual(f.query(), []);
});
