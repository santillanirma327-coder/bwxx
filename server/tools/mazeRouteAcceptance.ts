// Full configured routes in memory. No enemy overrides and no production database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Db } from '../src/db/db.ts';
import { Repo } from '../src/db/repo.ts';
import { Player } from '../src/game/player.ts';
import { GameData } from '../src/data/configLoader.ts';
import { MazeModule, getMaze } from '../src/game/modules/activity/secret.ts';
import { FormationModule } from '../src/game/modules/formation.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { countItem } from '../src/game/services/item.ts';
import { seededRandom } from '../src/game/modules/activity/util.ts';
import { WORLD_DEPS } from './testEnv.ts';

const data = new GameData('data/config');
const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));
const rows: any[] = [];
for (const preset of [{ lev: 30, star: 5, stage: 0 }, { lev: 100, star: 10, stage: 5 }]) {
  for (let seed = 1; seed <= Number(process.env.MAZE_RUNS ?? 5); seed++) {
    const db = new Db(':memory:'); const repo = new Repo(db);
    const oldRandom = Math.random; Math.random = seededRandom(seed * 319);
    try {
      const account = repo.findOrCreateAccount({ account: 'route', zoneId: 1 });
      const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'RouteProof', career: 0, sex: 1, realm: 0, lev: preset.lev, gold: 1000 });
      let player = new Player(repo, row);
      const heroes = [205040, 405030, 105020, 305030, 405060, 405020].map((id, i) => {
        const h = createHero(id, i + 1, preset.lev, preset.star); h.stage = preset.stage; return h;
      });
      player.set('hero', { heroes, next_id: 7, max_num: 100, buy_count: 0 });
      player.set('formation', { pos: Object.fromEntries(heroes.map(h => [h.id, h.id])) });
      const packets: any[] = [];
      const world: any = { deps: { ...WORLD_DEPS(data), config, repo }, now: () => 1792253000 + seed * 172800,
        log: { info() {}, error(message: string) { throw new Error(message); } }, invalidateRank() {} };
      const session: any = { get player() { return player; }, world, send(cmd: number, value: any) { packets.push({ cmd, data: structuredClone(value) }); } };
      const ctx: any = { world, session, data: {} };
      const handlers = new Map<number, any>();
      for (const module of [new MazeModule(), new FormationModule()]) module.register({ on: (cmd, handler) => handlers.set(cmd, handler) });
      const call = (cmd: number, value: any = {}) => { packets.length = 0; handlers.get(cmd)({ ...ctx, data: value }); return packets.findLast(p => p.cmd === cmd)?.data; };
      const route: any[] = [];
      let failure = '';
      for (let step = 0; step < 50; step++) {
        const mz = getMaze(ctx, player);
        if (mz.passed) break;
        const positions = Object.keys(mz.events).map(Number).sort((a, b) => a - b);
        let cursor = 4;
        positions.forEach((p, i) => { if (mz.events[p].status === 3) cursor = i + 6; });
        const n = cursor % 5 === 0 || cursor === positions.length + 3 ? 1 : 2;
        const candidates = positions.filter((p, i) => mz.events[p].status === 0 && (cursor === positions.length + 4
          ? i + 5 === cursor : i + 5 > cursor && i + 5 <= cursor + n));
        const priority = (p: number) => ({ 3: 0, 4: 0, 7: 1, 5: 2, 6: 3, 1: 4, 2: 5, 8: 6, 9: 7, 10: 8 }[mz.events[p].type] ?? 9);
        const idx = candidates.sort((a, b) => priority(a) - priority(b) || a - b)[0];
        if (!idx) { failure = 'no reachable event'; break; }
        const ev = mz.events[idx];
        const log: any = { layer: mz.layer, index: idx, type: ev.type }; route.push(log);
        if ([3, 4].includes(ev.type)) {
          const pub = call(20210, { index: idx }); assert.equal(pub.hero_list.length, 4);
          assert.equal(call(20202, { index: idx, op_type: 3, arg_list: [{ arg: pub.hero_list[0].id }] }).res, 1);
          assert.equal(call(20205, { index: idx }).res, 1);
        } else {
          assert.equal(call(20202, { index: idx, op_type: [5, 6].includes(ev.type) ? 2 : ev.type === 7 ? 4 : 1 }).res, 1);
          if ([5, 6].includes(ev.type)) assert.equal(call(20215, { index: idx, use: 1 }).res, 1);
          else if (ev.type === 7) {
            const goods = call(20213, { index: idx }).goods_list;
            const affordable = goods.find((g: any) => countItem(player, g.consume_id) >= g.consume_num);
            if (affordable) { assert.equal(call(20214, { index: idx, shop_id: affordable.shop_id, num: 1 }).res, 1); log.bought = affordable.shop_id; }
            assert.equal(call(20205, { index: idx }).res, 1);
          } else {
            assert.equal(call(20205, { index: idx }).res, 1);
            const battle = packets.find(p => p.cmd === 14002)?.data;
            if (battle) {
              log.result = battle.result; log.rounds = battle.round_list.length;
              log.hp = structuredClone(mz.hp);
              if (battle.result !== 1) { failure = 'battle lost'; break; }
            }
          }
        }
        if (ev.status === 2) assert.equal(call(20212, { index: idx, relic_index: ev.relics[0].index }).res, 1);
        if (ev.type === 8) {
          assert.equal(call(20219).res, 1);
          if (mz.layer < 3) assert.equal(call(20204, { is_diff: 0 }).res, 1);
        }
        // Every event must survive a real save/reload without changing route or HP.
        player.flush(true);
        const before = structuredClone(getMaze(ctx, player));
        player = new Player(repo, repo.getRole(player.rid)!);
        assert.deepEqual(getMaze(ctx, player), before);
      }
      const mz = getMaze(ctx, player);
      const result = { ...preset, seed, passed: !!mz.passed, failure, layer: mz.layer, wins: mz.wins, rent: mz.rent.length, route };
      rows.push(result); console.log(JSON.stringify(result));
    } finally { Math.random = oldRandom; db.close(); }
  }
}
const output = path.resolve('data/runtime-verification/maze-route-results.json');
fs.writeFileSync(output, JSON.stringify(rows, null, 2));
console.log(JSON.stringify({ output, passed: rows.filter(r => r.passed).length, total: rows.length }));
if (rows.some(r => !r.passed)) process.exitCode = 1;
