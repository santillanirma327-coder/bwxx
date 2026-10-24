/**
 * 主线战斗平衡自检 —— 直接调用真实战斗服务，跑「阶段 × 系数」网格，输出胜率。
 *
 *   node server/tools/battleBalance.ts            # 默认网格
 *   node server/tools/battleBalance.ts 1 10 4     # 关卡 1..10，系数 4
 *
 * 判定标准（新手必须能推关）:
 *   第 1~6 关（1 级单武将、无装备）胜率应 ≥ 90%，
 *   否则新号会卡在第 1 关，主线/挂机/等级全部走不动。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

interface Case {
  /** 上阵武将（默认: 1 级曹休） */
  heroes?: { base_id: number; lev: number; star: number }[];
  /** 角色等级（只影响门槛，不影响战力） */
  roleLev?: number;
}

function buildCtx(heroes: { base_id: number; lev: number; star: number }[]): { player: any; ctx: any } {
  const save = heroes.map((h, i) => ({ ...createHero(h.base_id, i + 1, h.lev, h.star) }));
  const formation: Record<string, number> = {};
  save.forEach((h, i) => { formation[String(i + 1)] = h.id; });
  const modules: Record<string, unknown> = {
    hero: { next_id: save.length + 1, heroes: save, max_num: 100, buy_count: 0 },
    formation: { pos: formation },
    role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
  };
  const player = {
    row: { rid: 1, name: '测试', lev: 1, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
    rid: 1,
    name: '测试',
    get<T>(mod: string, factory: () => T): T {
      if (modules[mod] === undefined) modules[mod] = factory();
      return modules[mod] as T;
    },
    markDirty(): void {},
    updateRole(): void {},
  };
  const ctx = {
    cmd: 14102,
    data: {},
    session: { player, world: { deps: WORLD_DEPS(data) }, send() {}, reply() {} },
    world: { deps: WORLD_DEPS(data), log: { info() {}, warn() {}, error() {}, debug() {} } },
    reply() {},
  };
  return { player, ctx };
}

function winRate(stageId: number, runs: number, heroes: { base_id: number; lev: number; star: number }[]): number {
  let win = 0;
  for (let i = 0; i < runs; i++) {
    const { ctx } = buildCtx(heroes);
    const rec = makeBattleRecord(ctx as never, ctx.session.player as never, { type: 1, stageId, sceneId: 0 });
    if (rec.result === 1) win++;
  }
  return win / runs;
}

const args = process.argv.slice(2);
const from = Number(args[0] ?? 1);
const to = Number(args[1] ?? 12);
const runs = Number(args[2] ?? 20);

/**
 * 场景表：默认用内置样例；若给了 `--rid <角色id>`，改成读该角色真实存档的上阵阵容，
 * 这样可以直接回答"他这队人能打到第几关"。
 */
const scenarios: { name: string; heroes: { base_id: number; lev: number; star: number }[] }[] = [];
const ridIdx = args.indexOf('--rid');
if (ridIdx >= 0 && args[ridIdx + 1]) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(root, 'data', 'save', 'game.db'));
  const rid = args[ridIdx + 1];
  const rows = db.prepare('select module, data from role_module where rid = ?').all(rid) as { module: string; data: string }[];
  const mods = Object.fromEntries(rows.map((r) => [r.module, JSON.parse(r.data)])) as Record<string, any>;
  const byId = new Map<number, any>((mods.hero?.heroes ?? []).map((h: any) => [h.id, h]));
  const heroes = Object.values(mods.formation?.pos ?? {})
    .map((id) => byId.get(Number(id)))
    .filter(Boolean)
    .map((h: any) => ({ base_id: h.base_id, lev: h.lev, star: h.star }));
  scenarios.push({ name: `真实存档 ${rid}（上阵${heroes.length}人）`, heroes });
  console.log('上阵阵容:', heroes.map((h) => `${h.base_id}/${h.lev}级/${h.star}星`).join(' '));
} else {
  scenarios.push({ name: '新手(1级曹休)', heroes: [{ base_id: 101010, lev: 1, star: 1 }] });
  scenarios.push({
    name: '6人1级(初始5武将)',
    heroes: [101010, 201010, 301010, 401010, 105010, 205010].map((b) => ({ base_id: b, lev: 1, star: 1 })),
  });
}

console.log(`关卡 ${from}..${to}，每格 ${runs} 次\n`);
for (const sc of scenarios) {
  const cells: string[] = [];
  for (let s = from; s <= to; s++) {
    const r = winRate(s, runs, sc.heroes);
    cells.push(`${s}:${(r * 100).toFixed(0).padStart(3)}%`);
  }
  console.log(`${sc.name.padEnd(20)} ${cells.join(' ')}`);
}
