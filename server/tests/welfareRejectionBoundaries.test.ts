import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { WelfareModule } from '../src/game/modules/welfare.ts';
import { getSave } from '../src/game/services/welfareState.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { encodeFrame } from '../src/net/codec.ts';

const schemas = JSON.parse(fs.readFileSync('data/protocol/recv.json', 'utf8'));
const refused = [[30102, {}], [30103, {}], [30104, {}], [30107, {card_id: 999}],
  [30114, {fund_id: 999}], [30115, {}], [30117, {gift_id: 999}], [30119, {gift_id: 999}], [12304, {reward_id: 99999}]] as const;
function fixture(existing: boolean) {
  const db = new Db(':memory:'), repo = new Repo(db), data = new GameData('data/config');
  const a = repo.findOrCreateAccount({account: 'welfare-rejection', zoneId: 1});
  const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '拒绝边界', lev: 180, career: 0, sex: 1, realm: 0, gold: 0}));
  const now = Date.parse('2026-11-02T12:00:00+08:00') / 1000;
  if (existing) { const w = getSave(p); w.lastSignDay = '2026-11-02'; w.dailyKey = '2026-11-01'; w.cycleKey = '2026-10'; w.accDays = 4; w.contDays = 1; p.markDirty('welfare'); p.flush(true); }
  const packets: any[] = [], handlers = new Map<number, any>();
  const world: any = {now: () => now, deps: {...WORLD_DEPS(data), repo}, log: {info() {}, warn() {}, error() {}}};
  const session: any = {player: p, world, send(cmd: number, payload: any) { encodeFrame(cmd, schemas[cmd], payload, {fillDefaults: true}); packets.push({cmd, payload: structuredClone(payload)}); }};
  new WelfareModule().register({on: (cmd, handler) => handlers.set(cmd, handler)});
  const snapshot = () => ({sql: db.all('SELECT * FROM role_module ORDER BY module'), row: structuredClone(p.row), dirty: p.dirtyCount,
    cache: structuredClone(['welfare', 'wallet', 'recharge', 'unrelated'].map(k => [k, p.peek(k)]))});
  return {db, repo, p, data, packets, snapshot, invoke: (cmd: number, args: any) => handlers.get(cmd)({cmd, data: args, world, session})};
}

for (const existing of [false, true]) for (const [cmd, args] of refused) {
  // A fresh account can sign successfully; force the existing missing-config refusal instead.
  test(`welfare ${cmd} refusal preserves ${existing ? 'old rollover' : 'missing'} save and unrelated pending`, () => {
    const f = fixture(existing); try {
      if (cmd === 30102 && !existing) { const sheet = f.data.sheet('welfare_data', '1'); for (const k of Object.keys(sheet)) delete sheet[k]; }
      f.p.set('unrelated', {pending: 7});
      const before = f.snapshot(); f.invoke(cmd, args);
      assert.equal(f.packets.find(p => p.cmd === cmd)?.payload.res, 0);
      assert.deepEqual(f.snapshot(), before);
      assert.deepEqual(f.packets.map(p => p.cmd), [cmd]);
    } finally { f.db.close(); }
  });
}

test('refused welfare request never reaches SQL save, preserves its message and allows pending retry', () => {
  const f = fixture(false); try {
    f.p.set('unrelated', {pending: 9}); const before = f.snapshot(), save = f.repo.saveModule.bind(f.repo); let writes = 0;
    f.repo.saveModule = (...args) => { writes++; return save(...args); };
    f.invoke(30107, {card_id: 999}); assert.equal(writes, 0);
    assert.equal(f.packets[0].payload.msg, '还没有这张月卡'); assert.deepEqual(f.snapshot(), before);
    assert.equal(f.p.flush(true), true); assert.deepEqual(f.repo.loadModule(f.p.rid, 'unrelated', null), {pending: 9});
  } finally { f.db.close(); }
});
