/**
 * 秘境探索（MzCtrl，MIGRATE-3.3）—— Python `systems/misc.py` 的 `maze` 部分（21 个处理器）。
 *
 * 3 层地图，事件放在 `maze_map` map_type=2 的格子上；`maze_event_create` 按层给类型配额，
 * `appear` 是固定位置（逗号串），`not_appear` 排除；事件 id 取 `maze_event_data` 同层同类型。
 * 状态 EEvtSt: 0未选/1已选/2待选遗物/3完成/4摧毁。
 *
 * | 协议 | 功能 | Python |
 * |---|---|---|
 * | 20201 | 秘境全量（层/事件/遗物/租赁/难度/首领宝箱） | `maze_base` |
 * | 20202 | 格子操作 EEvtOp（1战斗标记 2使用 3租赁 4商店） | `maze_grid_op` |
 * | 20203 | 移动到指定格子 | `maze_move` |
 * | 20204 | 领取首领宝箱后进入下一层；第二层出口可选困难 | `maze_diff` |
 * | 20205 | 事件结算（发奖；战斗类转待选遗物） | `maze_settle` |
 * | 20206 | 战斗事件敌方信息 | `maze_enemy_info` |
 * | 20207 | 确认失败，保存敌血并使本次上阵者阵亡 | `maze_save_hp` |
 * | 20210 | 武将酒馆（生成 NPC 武将供租赁） | `maze_pub` |
 * | 20212 | 三选一遗物 | `maze_relic_select` |
 * | 20213/20214 | 游走商人四格货架预览/购买 | `maze_shop/buy` |
 * | 20215/20216 | 草药/医生及租赁编队 | `maze_use_item/embattle_rent` |
 * | 20217 | 自有和租赁真实血量比例，10000为满血 | `maze_hp_list` |
 * | 20218 | 使用神秘药水（扣 item mysterious_item_id） | `maze_blood_potion` |
 * | 20219 | 领取首领宝箱（第3层标记通关） | `maze_boss_award` |
 * | 20220 | 本轮是否已通关（红点口径） | `maze_is_pass` |
 * | 20230/20232 | 秘境战令（maze_order_data，75 级开放，事件结算 +10 经验） | `maze_order/award` |
 *
 * 推送：R20208 事件刷新 / R20209 遗物背包 / R20211 租赁列表。
 *
 * 存档 `role_module['maze']`（与 Python `role['maze']` 同形，见 `_mz` 重置体）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../../types.ts';
import { NProto } from '../../../protocol/consts.ts';
import type { Player } from '../../../player.ts';
import { getHeroes, type HeroEntity } from '../hero.ts';
import { getFormationFor } from '../formation.ts';
import { heroAttrs, fightCapacity } from '../../services/fighting.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs, type BattleUnit } from '../../services/battle.ts';
import { applyMazeRelics, mazeValue } from '../../services/mazeRelics.ts';
import { grantPairsCtx, gainDisplay, itemCount, newGrantAcc, npcHeroes, popupPairs, removeItems, seededRandom, seededShuffle, type NpcHero } from './util.ts';

/** 普通怪/高级怪/BOSS/特殊怪（Python `_FIGHT_TYPES`） */
const FIGHT_TYPES = [1, 2, 8, 10] as const;
const MAX_LAYER = 3;

export interface MazeEvent {
  id: number;
  type: number;
  status: number;
  relics: { index: number; id: number; num: number; selected: number }[];
  enemy?: { briefs: { base_id: number; lev: number; star: number; pos: number }[]; scale: number };
  enemy_hp?: Record<string, number>;
  rented?: number;
}

export interface MazeSave {
  reset_time: number;
  layer: number;
  index: number;
  diff: number;
  open_diff: number;
  passed: number;
  boss: number;
  events: Record<string, MazeEvent>;
  relics: Record<string, number>;
  rent: HeroEntity[];
  pub: Record<string, HeroEntity[]>;
  shop: Record<string, number>;
  shop_shelves?: Record<string, MazeShopGood[]>;
  zl: { exp: number; awards: number[]; term_id?: number; end_time?: number };
  hp: Record<string, number>;
  rent_pos: Record<string, number>;
  pending?: { index: number; heroes: number[]; enemy_hp: Record<string, number> };
  total_pass: number;
  max_fc: number;
  wins: number;
  relic_wins: Record<string, number>;
  relic_acquired_wins?: Record<string, number[]>;
  potions: number;
}

interface MazeShopGood {
  shop_id: number;
  left_num: number;
  item_id: number;
  item_num: number;
  consume_id: number;
  consume_num: number;
  discount: number;
}

/** maze_data 常量（Python `_mz_base`） */
function mzBase(ctx: GameContext, key: string): number {
  const row = ctx.world.deps.data.record<{ val?: unknown }>('maze_data', 'maze_data', key);
  return Math.trunc(Number(row?.val ?? 0));
}

/** 本轮结束时间: 从 open_time 起按 open_day 天一轮（Python `_mz_reset_time`） */
function mzResetTime(ctx: GameContext): number {
  const period = mzBase(ctx, 'open_day') * 86400;
  const openTime = mzBase(ctx, 'open_time');
  const now = ctx.world.now();
  return openTime + (Math.floor((now - openTime) / period) + 1) * period;
}

/** 存档访问 + 新一轮重置（Python `_mz`） */
export function getMaze(ctx: GameContext, player: Player): MazeSave {
  const mz = player.get<MazeSave>('maze', () => ({ reset_time: 0 }) as unknown as MazeSave);
  const rt = mzResetTime(ctx);
  if (mz.reset_time !== rt) {
    // 新一轮: 全部重置
    const fresh: MazeSave = {
      reset_time: rt,
      layer: 1,
      index: 4,
      diff: 0,
      open_diff: 0,
      passed: 0,
      boss: 0,
      events: {},
      relics: {},
      rent: [],
      pub: {},
      shop: {},
      shop_shelves: {},
      // The exploration resets every two days; its 45-day order has a separate clock.
      zl: mz.zl ?? { exp: 0, awards: [] },
      hp: {}, rent_pos: {}, total_pass: mz.total_pass ?? 0,
      max_fc: Math.max(mz.max_fc ?? 0, ownPower(ctx, player)),
      wins: 0, relic_wins: {}, relic_acquired_wins: {}, potions: 0,
    };
    fresh.open_diff = fresh.max_fc >= 5000000 || fresh.total_pass >= 10 ? 1 : 0;
    Object.assign(mz, fresh);
    delete mz.pending;
    genLayer(ctx, mz);
    player.markDirty('maze');
  }
  mz.hp ??= {}; mz.rent_pos ??= {}; mz.total_pass ??= 0; mz.max_fc ??= 0;
  mz.wins ??= 0; mz.relic_wins ??= {}; mz.potions ??= 0;
  if (player.lev >= mzBase(ctx, 'worder_cond')) {
    const terms = Object.values(ctx.world.deps.data.sheet<{ term_id: number; days: number }>('maze_order_data', 'order_days'))
      .sort((a, b) => a.term_id - b.term_id);
    let current = terms.find(t => t.term_id === mz.zl.term_id) ?? terms[0];
    if (current && !mz.zl.end_time) {
      mz.zl.term_id = current.term_id;
      mz.zl.end_time = ctx.world.now() + current.days * 86400;
      player.markDirty('maze');
    }
    while (current && mz.zl.end_time! <= ctx.world.now()) {
      current = terms.find(t => t.term_id > current!.term_id) ?? terms.at(-1);
      mz.zl = { term_id: current!.term_id, end_time: mz.zl.end_time! + Math.max(1, current!.days) * 86400, exp: 0, awards: [] };
      player.markDirty('maze');
    }
  }
  if (!mz.relic_acquired_wins) {
    mz.relic_acquired_wins = Object.fromEntries(Object.entries(mz.relics).map(([id, count]) =>
      [id, Array(count).fill(mz.relic_wins[id] ?? mz.wins)]));
    player.markDirty('maze');
  }
  const peak = ownPower(ctx, player);
  if (peak > mz.max_fc) { mz.max_fc = peak; player.markDirty('maze'); }
  // Preserve visited cells and rewards while repairing incomplete legacy maps.
  const oldEvents = mz.events;
  const cells = Object.entries(ctx.world.deps.data.sheet<{ map_type: number }>('maze_data', 'maze_map'))
    .filter(([, row]) => Number(row.map_type) === 2).map(([key]) => key);
  if (cells.some(key => !oldEvents[key])) {
    genLayer(ctx, mz);
    for (const key of cells) if (oldEvents[key]) mz.events[key] = oldEvents[key];
    const completed = eventPositions(mz).filter(p => [1, 2, 3].includes(mz.events[p].status));
    for (const pos of completed) for (const key of cells) if (Number(key) !== pos &&
      Math.floor((Number(key) - 1) / 5) === Math.floor((pos - 1) / 5) && mz.events[key].status === 0) mz.events[key].status = 4;
    player.markDirty('maze');
  }
  return mz;
}

function ownPower(ctx: GameContext, player: Player): number {
  return ourUnits(ctx, player).reduce((s, u) => s + unitPower(u), 0);
}
function unitPower(u: BattleUnit): number {
  return fightCapacity({ 11: u.hp_max, 13: u.atk, 29: u.def, 30: u.spellDef });
}
function eventPositions(mz: MazeSave): number[] {
  return Object.keys(mz.events).map(Number).sort((a, b) => a - b);
}
/** Match MzCtrl.sMapDtLs: five compressed start cells precede the real event cells. */
function nextPositions(mz: MazeSave): number[] {
  if (Object.values(mz.events).some(e => e.status === 1 || e.status === 2)) return [];
  const positions = eventPositions(mz);
  let cursor = 4;
  positions.forEach((p, i) => { if (mz.events[p].status === 3) cursor = i + 6; });
  // Native sMapDtLs has a special case at c-2: after the right-hand final
  // event (94), the boss shares the cursor rather than lying beyond it.
  if (cursor === positions.length + 4) return positions.filter((p, i) => i + 5 === cursor && mz.events[p].status === 0);
  const count = cursor % 5 === 0 || cursor === positions.length + 3 ? 1 : 2;
  return positions.filter((p, i) => i + 5 > cursor && i + 5 <= cursor + count && mz.events[p].status === 0);
}
function selectEvent(mz: MazeSave, idx: number): number[] {
  const row = Math.floor((idx - 1) / 5);
  const changed = [idx];
  for (const p of eventPositions(mz)) if (p !== idx && Math.floor((p - 1) / 5) === row && mz.events[p].status === 0) {
    mz.events[p].status = 4; changed.push(p);
  }
  mz.events[idx].status = 1;
  delete mz.pending;
  return changed;
}
function heroHp(mz: MazeSave, id: number): number { return mz.hp[id] ?? 10000; }

function mazeTeam(ctx: GameContext, player: Player, mz: MazeSave): BattleUnit[] {
  const positions = { ...getFormationFor(player, 14) };
  for (const [p, id] of Object.entries(mz.rent_pos)) positions[p] = id;
  // Dead heroes are not fielded, and cannot consume a battle-wide resurrection.
  for (const p of Object.keys(positions)) if (heroHp(mz, positions[p]) <= 0) delete positions[p];
  return ourUnits(ctx, player, undefined, 14, positions, mz.rent);
}

/** Freeze the encounter at first preview so changing formation cannot reroll its power. */
function mazeEnemies(ctx: GameContext, player: Player, mz: MazeSave, idx: number): BattleUnit[] {
  const ev = mz.events[idx];
  if (!ev.enemy) {
    const count = ev.type === 8 ? 6 : ev.type === 2 ? 3 : ev.type === 10 ? 4 : 2;
    const heroes = npcHeroes(ctx.world.deps.data, mz.reset_time + idx + mz.layer * 100, count, Math.max(1, player.lev));
    const briefs = heroes.map((h, i) => ({ base_id: h.base_id, lev: h.lev, star: h.star, pos: i + 1 }));
    const raw = enemyUnitsFromBriefs(ctx, briefs, 0, 0, 0, { level: 600, power: 1e12 });
    const bounds = String(eventCfg(ctx, ev).fc_ratio ?? '{10000,10000}').match(/\d+/g)?.map(Number) ?? [10000, 10000];
    const rnd = seededRandom(mz.reset_time + idx * 71 + mz.layer);
    const ratio = (bounds[0] + rnd() * ((bounds[1] ?? bounds[0]) - bounds[0])) / 10000;
    const scale = Math.max(1, ownPower(ctx, player)) * ratio / Math.max(1, raw.reduce((s, u) => s + unitPower(u), 0));
    ev.enemy = { briefs, scale };
    player.markDirty('maze');
  }
  const units = enemyUnitsFromBriefs(ctx, ev.enemy.briefs, 0, 0, 0, { level: 600, power: 1e12 });
  for (const u of units) {
    u.hp_max = Math.max(1, Math.round(u.hp_max * ev.enemy.scale));
    u.hp = Math.round(u.hp_max * (ev.enemy_hp?.[u.id] ?? 10000) / 10000);
    u.deathHandled = u.hp === 0;
    u.atk = Math.max(1, Math.round(u.atk * ev.enemy.scale));
    u.def = Math.max(0, Math.round(u.def * ev.enemy.scale));
    u.spellDef = Math.max(0, Math.round(u.spellDef * ev.enemy.scale));
  }
  return units;
}

function mzEventIds(ctx: GameContext, layer: number, etype: number): number[] {
  const rows = Object.values(ctx.world.deps.data.sheet<{ id?: unknown; layer?: unknown; type?: unknown }>('maze_data', 'maze_event_data'))
    .filter((r) => Number(r.layer ?? 0) === layer && Number(r.type ?? 0) === etype)
    .map((r) => Number(r.id));
  return rows.sort((a, b) => a - b);
}

interface CreateRow {
  id?: unknown;
  layer?: unknown;
  type?: unknown;
  min?: unknown;
  max?: unknown;
  appear?: unknown;
  not_appear?: unknown;
  pass?: unknown;
}

/** 生成当前层事件（Python `_mz_gen_layer`：appear 固定位置 + 配额随机补位） */
function genLayer(ctx: GameContext, mz: MazeSave): void {
  const layer = mz.layer;
  const cfg = ctx.world.deps.data;
  const rnd = seededRandom(mz.reset_time * 31 + layer * 7 + mz.diff);
  const rows = Object.values(cfg.sheet<CreateRow>('maze_data', 'maze_event_create')).filter((r) =>
    Number(r.layer ?? 0) === layer && (!Number(r.pass) || mz.total_pass >= Number(r.pass)) &&
    (layer !== 3 || (Number(r.id) >= 61) === !!mz.diff));
  const free = Object.entries(cfg.sheet<{ pos?: unknown; map_type?: unknown }>('maze_data', 'maze_map'))
    .filter(([, v]) => Number(v.map_type ?? 0) === 2)
    .map(([k]) => Number(k))
    .sort((a, b) => a - b);
  const events: Record<string, MazeEvent> = {};
  const cnt: Record<number, number> = {};

  const place = (etype: number, pos: number): void => {
    const ids = mzEventIds(ctx, layer, etype);
    if (ids.length === 0) return;
    const n = cnt[etype] ?? 0;
    events[String(pos)] = { id: ids[n % ids.length], type: etype, status: 0, relics: [] };
    cnt[etype] = n + 1;
  };

  for (const r of [...rows].sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0))) {
    for (const p of String(r.appear ?? '').split(',')) {
      const pi = p.trim();
      if (/^\d+$/.test(pi)) {
        const pos = Number(pi);
        if (free.includes(pos) && !(pos in events)) place(Number(r.type), pos);
      }
    }
  }
  const candidates: { type: number; blocked: number[] }[] = [];
  for (const r of rows) {
    const fixed = String(r.appear ?? '').split(',').filter(p => /^\d+$/.test(p.trim())).length;
    const blocked = String(r.not_appear ?? '').match(/\d+/g)?.map(Number) ?? [];
    for (let i = fixed; i < Number(r.max ?? r.min ?? 0); i++) candidates.push({ type: Number(r.type), blocked });
  }
  const pool = seededShuffle(candidates, rnd);
  for (const pos of seededShuffle(free.filter(p => !(p in events)), rnd)) {
    const i = pool.findIndex(r => !r.blocked.includes(pos));
    if (i >= 0) {
      const [row] = pool.splice(i, 1);
      place(row.type, pos);
    } else {
      place(1, pos);
    }
  }
  // Difficulty/reward progression follows the route, independent of generation order.
  const seen: Record<number, number> = {};
  for (const pos of Object.keys(events).map(Number).sort((a, b) => a - b)) {
    const ev = events[pos]; const ids = mzEventIds(ctx, layer, ev.type);
    ev.id = ids[Math.min(seen[ev.type] ?? 0, ids.length - 1)];
    seen[ev.type] = (seen[ev.type] ?? 0) + 1;
  }
  mz.events = events;
}

function eventCfg(ctx: GameContext, ev: MazeEvent): Record<string, unknown> {
  return ctx.world.deps.data.record<Record<string, unknown>>('maze_data', 'maze_event_data', ev.id) ?? {};
}

function bossEv(mz: MazeSave): MazeEvent | undefined {
  for (const ev of Object.values(mz.events)) if (ev.type === 8) return ev;
  return undefined;
}

/** 战斗事件的三选一遗物: maze_drop_group 按 relic_group 取前 relic_num 个（Python `_mz_relic_options`） */
function relicOptions(ctx: GameContext, mz: MazeSave, ev: MazeEvent): { index: number; id: number; num: number; selected: number }[] {
  const cfg = eventCfg(ctx, ev);
  const num = Math.trunc(Number(cfg.relic_num ?? 0));
  const group = String(mz.diff && cfg.relic_diff_group ? cfg.relic_diff_group : cfg.relic_group ?? '');
  if (!num || !group) return [];
  const ids = Object.values(ctx.world.deps.data.sheet<{ group?: unknown; relic_id?: unknown }>('maze_data', 'maze_drop_group'))
    .filter((r) => String(r.group ?? '') === group)
    .map((r) => Number(r.relic_id))
    .sort((a, b) => a - b);
  const data = ctx.world.deps.data;
  const eligible = [...new Set(ids)].filter(id => {
    const row = data.record<{ group: number }>('maze_data', 'maze_drop_data', id);
    if (!row) return false;
    const limit = Number(data.record<{ limit: number }>('maze_data', 'maze_drop_limit', row.group)?.limit ?? 2);
    const held = Object.entries(mz.relics).reduce((s, [key, n]) => s +
      (Number(data.record<{ group: number }>('maze_data', 'maze_drop_data', key)?.group) === Number(row.group) ? n : 0), 0);
    return held < limit;
  });
  return seededShuffle(eligible, Math.random).slice(0, num).map((rid, i) => ({ index: i + 1, id: rid, num: 1, selected: 0 }));
}

function evProto(ev: MazeEvent, pos: number): Record<string, unknown> {
  return { event_id: ev.id, index: pos, status: ev.status, relic_list: ev.relics, fc: 10000 };
}

/** R20201 秘境全量（Python `_mz_push_base`） */
function pushBase(ctx: GameContext, mz: MazeSave): void {
  const boss = bossEv(mz);
  const bossReward: Record<string, unknown>[] = [];
  if (boss) {
    const itemList = gainDisplay(eventCfg(ctx, boss).award).map((g) => ({ id: g.base_id, num: g.num }));
    bossReward.push({ item_list: itemList, status: mz.boss });
  }
  ctx.session.send(NProto.R20201, {
    layer: mz.layer,
    index: mz.index,
    reset_time: mz.reset_time,
    is_activity_open: 1,
    event_list: Object.entries(mz.events)
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([p, ev]) => evProto(ev, Number(p))),
    relic_list: Object.entries(mz.relics)
      .map(([k, v]) => ({ id: Number(k), num: v }))
      .sort((a, b) => a.id - b.id),
    rent_list: rentProto(ctx, mz.rent),
    open_diff: mz.open_diff,
    is_diff: mz.diff,
    boos_reward: bossReward,
  });
}

function pushEvent(ctx: GameContext, mz: MazeSave, pos: number): void {
  const ev = mz.events[String(pos)];
  if (ev) ctx.session.send(NProto.R20208, { event_list: [evProto(ev, pos)] });
}

function pushRelics(ctx: GameContext, mz: MazeSave): void {
  ctx.session.send(NProto.R20209, {
    relic_list: Object.entries(mz.relics)
      .map(([k, v]) => ({ id: Number(k), num: v }))
      .sort((a, b) => a.id - b.id),
  });
}

function rentProto(ctx: GameContext, heroes: HeroEntity[]): Record<string, unknown>[] {
  const data = ctx.world.deps.data;
  return heroes.map(h => {
    const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', h.base_id) ?? {};
    const attrs = heroAttrs(data, h, base);
    return { id: h.id, base_id: h.base_id, realm: Number(base.realm ?? 0), career: Number(base.career ?? 0),
      name: String(base.name ?? ''), lev: h.lev, stage: h.stage, star: h.star,
      fc: fightCapacity(Object.fromEntries(attrs)), attr_list: [...attrs].map(([key, value]) => ({ key, value })),
      eqm_list: [], weapon_list: [], jinnang_list: [], seal_list: [], jade_list: [], horse_list: [],
      dragon_eqm_list: [], tactics_list: [], dragon_seal_list: [], soul_list: [],
      skin_id: h.skin_id ?? 0, wake_lev: h.wake_lev ?? 0,
      dragon_vein_status: 0, dragon_weapon_lev: 0, dragon_slot: 0, brave_soul_status: 0, brave_soul_lev: 0, rune_id: 0 };
  });
}

/** R14012 uses assist_list for leased heroes; they are not owned pos_list entries. */
export function mazeEmbattle(ctx: GameContext, player: Player): Record<string, unknown> {
  const mz = getMaze(ctx, player);
  const owned = getHeroes(player).heroes;
  const assist_list = Object.entries(mz.rent_pos).flatMap(([pos, id]) => {
    const hero = mz.rent.find(h => h.id === id);
    if (!hero || heroHp(mz, id) <= 0) return [];
    const p = rentProto(ctx, [hero])[0];
    return [{ role_id: 0, role_name: '', id, base_id: p.base_id, realm: p.realm, career: p.career,
      name: p.name, lev: p.lev, stage: p.stage, star: p.star, fc: p.fc,
      skin_id: p.skin_id, wake_lev: p.wake_lev, pos: Number(pos), dragon_vein_status: 0,
      return_end_time: 0, soul_id: 0, card_id: 0 }];
  });
  const rentedPositions = new Set(assist_list.map(h => h.pos));
  return {
    pos_list: Object.entries(getFormationFor(player, 14))
      .filter(([pos, id]) => !rentedPositions.has(Number(pos)) && owned.some(h => h.id === id))
      .map(([pos, id]) => ({ pos: Number(pos), id })),
    assist_list,
    hp_list: [...owned.map(h => ({ rid: player.rid, id: h.id, hp: heroHp(mz, h.id) })),
      ...mz.rent.map(h => ({ rid: 0, id: h.id, hp: heroHp(mz, h.id) }))],
  };
}

export class MazeModule implements GameModule {
  readonly name = 'maze';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S20201, (ctx) => this.onBase(ctx));
    reg.on(NProto.S20202, (ctx) => this.onGridOp(ctx));
    reg.on(NProto.S20203, (ctx) => this.onMove(ctx));
    reg.on(NProto.S20204, (ctx) => this.onDiff(ctx));
    reg.on(NProto.S20205, (ctx) => this.onSettle(ctx));
    reg.on(NProto.S20206, (ctx) => this.onEnemyInfo(ctx));
    reg.on(NProto.S20207, (ctx) => this.onSaveHp(ctx));
    reg.on(NProto.S20210, (ctx) => this.onPub(ctx));
    reg.on(NProto.S20212, (ctx) => this.onRelicSelect(ctx));
    reg.on(NProto.S20213, (ctx) => this.onShop(ctx));
    reg.on(NProto.S20214, (ctx) => this.onShopBuy(ctx));
    reg.on(NProto.S20215, (ctx) => this.onUseItem(ctx));
    reg.on(NProto.S20216, (ctx) => this.onEmbattleRent(ctx));
    reg.on(NProto.S20217, (ctx) => this.onHpList(ctx));
    reg.on(NProto.S20218, (ctx) => this.onBloodPotion(ctx));
    reg.on(NProto.S20219, (ctx) => this.onBossAward(ctx));
    reg.on(NProto.S20220, (ctx) => this.onIsPass(ctx));
    reg.on(NProto.S20230, (ctx) => this.onOrder(ctx));
    reg.on(NProto.S20232, (ctx) => this.onOrderAward(ctx));
  }

  private p(ctx: GameContext): Player {
    return ctx.session.player!;
  }

  private commit(ctx: GameContext, cmd: number, action: () => void, extra = {}): boolean {
    try { this.p(ctx).commitMutation(action); return true; }
    catch (error) {
      ctx.world.log.error(`秘境结算失败 ${cmd}: ${String(error)}`);
      ctx.session.send(cmd, { res: 0, msg: '保存失败，请重试', ...extra });
      return false;
    }
  }

  private onBase(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    pushBase(ctx, getMaze(ctx, player));
  }

  /** 格子操作 (EEvtOp): 1战斗(标记已选) 2使用(药草/医者) 3租赁(酒馆) 4商店 */
  private onGridOp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const op = Math.trunc(Number(ctx.data.op_type ?? 0));
    const ev = mz.events[String(idx)];
    const fail = (msg: string) => ctx.session.send(NProto.R20202, { res: 0, msg, index: idx });
    if (!ev || ev.status === 3 || ev.status === 4 || ev.status === 2) return fail('事件不存在或已处理');
    if (ev.status === 0 && !nextPositions(mz).includes(idx)) return fail('请先完成相邻路线事件');
    const expected = FIGHT_TYPES.includes(ev.type as 1) ? 1 : ev.type === 5 || ev.type === 6 ? 2 : ev.type === 7 ? 4 : 3;
    if (op !== expected) return fail('事件操作不匹配');
    let changed: number[] = [];
    if (op === 3) {
      const hid = Number((ctx.data.arg_list as { arg: number }[] | undefined)?.[0]?.arg ?? 0);
      const pub = mz.pub[String(idx)] ?? [];
      const hero = pub.find((h) => Number(h.id) === hid);
      if (!Number.isSafeInteger(hid) || !hero) return fail('酒馆内没有该武将');
      if (mz.rent.some(h => h.id === hid)) return fail('该武将已租赁');
      // The limit belongs to each tavern; later taverns remain usable after
      // leasing a hero at an earlier one.
      const rented = ev.rented ?? (ev.status === 1 ? 1 : 0);
      if (rented >= mzBase(ctx, 'pub_rent_limit')) return fail('本酒馆租赁数量已达上限');
      if (!this.commit(ctx, NProto.R20202, () => {
        if (ev.status === 0) changed = selectEvent(mz, idx);
        if (hero) {
        pub.splice(pub.indexOf(hero), 1);
        mz.rent.push(hero);
        ev.rented = rented + 1;
        }
        player.markDirty('maze');
      }, { index: idx })) return;
      ctx.session.send(NProto.R20211, { rent_list: rentProto(ctx, mz.rent) });
    } else if (ev.status === 0) {
      if (!this.commit(ctx, NProto.R20202, () => { changed = selectEvent(mz, idx); player.markDirty('maze'); }, { index: idx })) return;
    }
    ctx.session.send(NProto.R20202, { res: 1, msg: '', index: idx });
    if (changed.length) ctx.session.send(NProto.R20208, { event_list: changed.map(p => evProto(mz.events[p], p)) });
  }

  /** 移动到指定格子 */
  private onMove(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const ev = mz.events[idx];
    const compressed = eventPositions(mz).indexOf(idx) + 6;
    if (!ev || ev.status !== 3 || compressed < mz.index) {
      ctx.session.send(NProto.R20203, { res: 0, msg: '只能移动至已完成事件', index: mz.index }); return;
    }
    if (!this.commit(ctx, NProto.R20203, () => { mz.index = compressed; player.markDirty('maze'); }, { index: mz.index })) return;
    ctx.session.send(NProto.R20203, { res: 1, msg: '', index: idx });
  }

  /** 切换困难模式: 需通关过普通模式 (open_diff), 切换后重开本层 */
  private onDiff(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const diff = Math.trunc(Number(ctx.data.is_diff ?? 0));
    if (mz.layer >= MAX_LAYER || !mz.boss || mz.passed || ![0, 1].includes(diff) || diff && (mz.layer !== 2 || !mz.open_diff)) {
      ctx.session.send(NProto.R20204, { res: 0, msg: '请先领取本层首领宝箱；困难仅在解锁后的第三层开放' });
      return;
    }
    if (!this.commit(ctx, NProto.R20204, () => {
    mz.layer++;
    mz.index = 4;
    mz.diff = diff;
    mz.boss = 0;
    mz.pub = {}; mz.shop = {}; mz.shop_shelves = {};
    delete mz.pending;
    genLayer(ctx, mz);
    player.markDirty('maze');
    })) return;
    ctx.session.send(NProto.R20204, { res: 1, msg: '' });
    pushBase(ctx, mz);
  }

  /** 事件结算: 发奖; 战斗类有遗物池则转 status=2 (待选遗物), 否则 status=3 (完成) */
  private onSettle(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const ev = mz.events[String(idx)];
    if (!ev || ev.status !== 1) {
      ctx.session.send(NProto.R20205, { res: 0, msg: '事件已完成' });
      return;
    }
    const fighting = (FIGHT_TYPES as readonly number[]).includes(ev.type);
    if (!fighting && ![3, 4, 7, 9].includes(ev.type)) {
      ctx.session.send(NProto.R20205, { res: 0, msg: '请使用当前事件对应操作' }); return;
    }
    const team = fighting ? mazeTeam(ctx, player, mz) : [];
    if (fighting && !team.length) { ctx.session.send(NProto.R20205, { res: 0, msg: '请上阵存活武将' }); return; }
    let record: ReturnType<typeof makeBattleRecord> | undefined;
    if (!this.commit(ctx, NProto.R20205, () => {
      delete mz.pending;
      if (fighting) {
        const foes = mazeEnemies(ctx, player, mz, idx);
        for (const u of team) u.hp = Math.max(1, Math.round(u.hp_max * heroHp(mz, u.id) / 10000));
        applyMazeRelics(ctx.world.deps.data, mz, team, foes);
        const ourHp = Object.fromEntries(team.map(u => [u.id, u.hp]));
        record = makeBattleRecord(ctx, player, { type: 22, stageId: ev.id, sceneId: 101, formationSign: 14,
          ourUnits: team, ourHp, foeUnits: foes, foeName: '秘境守军' });
        if (record.result !== 1) {
          if (ev.type === 10) { ev.status = 3; mz.index = eventPositions(mz).indexOf(idx) + 6; }
          else mz.pending = { index: idx, heroes: team.map(u => u.id),
            enemy_hp: Object.fromEntries(foes.map(u => [u.id, Math.max(0, Math.min(10000,
              Math.ceil((record!.foe_hp_left?.[u.id] ?? 0) / u.hp_max * 10000)))])) };
          player.markDirty('maze');
          return;
        }
        for (const u of team) {
          const remaining = record.our_hp_left?.[u.id] ?? 0;
          const recovered = remaining > 0 ? remaining + (u.hp_max - remaining) * Math.min(100, mazeValue(u, 28)) / 100 : 0;
          mz.hp[u.id] = Math.max(0, Math.min(10000, Math.ceil(recovered / u.hp_max * 10000)));
        }
        mz.wins++;
      }
      if (ev.type !== 8) grantPairsCtx(ctx, player, gainDisplay(eventCfg(ctx, ev).award), newGrantAcc());
      ev.relics = fighting ? relicOptions(ctx, mz, ev) : [];
      ev.status = ev.relics.length > 0 ? 2 : 3;
      if (ev.status === 3) mz.index = eventPositions(mz).indexOf(idx) + 6;
      mz.zl.exp += 10;
      player.markDirty('maze');
    })) return;
    ctx.session.send(NProto.R20205, { res: 1, msg: '' });
    if (record) ctx.session.send(NProto.R14002, record as unknown as Record<string, unknown>);
    pushEvent(ctx, mz, idx);
    this.onHpList(ctx);
  }

  /** 战斗事件敌方信息: NPC 队伍（数量按事件类型, 等级随层数/难度） */
  private onEnemyInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const ev = mz.events[String(idx)];
    if (!ev || !(FIGHT_TYPES as readonly number[]).includes(ev.type) || ev.status === 4) return;
    const desc = String(ctx.world.deps.data.record<{ desc?: unknown }>('maze_data', 'maze_event_type', ev.type)?.desc ?? '');
    const enemies = mazeEnemies(ctx, player, mz, idx);
    const snaps = enemies.map(u => {
      const base = ctx.world.deps.data.record<Record<string, unknown>>('hero_data', 'heroBase', u.base_id) ?? {};
      return { id: u.id, base_id: u.base_id, realm: u.realm, career: Number(base.career ?? 0), name: u.name,
        lev: u.lev, stage: 0, star: u.star, fc: unitPower(u), hp: u.hp, hp_max: u.hp_max, skin_id: u.skin_id, wake_lev: u.wake_lev };
    });
    ctx.session.send(NProto.R20206, {
      index: idx,
      role_id: 0,
      role_name: desc,
      role_fc: snaps.reduce((a, x) => a + Number(x.fc ?? 0), 0),
      role_lev: Math.max(1, ...enemies.map(u => u.lev)),
      role_looks: [],
      enemy_hero_list: snaps,
    });
  }

  /** 普通失败确认；未确认前允许重新挑战。 */
  private onSaveHp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const pending = mz.pending;
    if (!pending || pending.index !== idx || mz.events[idx]?.status !== 1 || mz.events[idx]?.type === 10) {
      ctx.session.send(NProto.R20207, { res: 0, msg: '没有可保存的失败战斗', index: idx }); return;
    }
    if (!this.commit(ctx, NProto.R20207, () => {
      for (const id of pending.heroes) mz.hp[id] = 0;
      mz.events[idx].enemy_hp = pending.enemy_hp;
      delete mz.pending;
      player.markDirty('maze');
    }, { index: idx })) return;
    ctx.session.send(NProto.R20207, { res: 1, msg: '', index: idx });
    this.onHpList(ctx);
  }

  /** 武将酒馆: 生成 NPC 武将供租赁（困难模式只刷 pub_diff_gen_num 个） */
  private onPub(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const key = String(idx);
    const ev = mz.events[key];
    if (!ev || ![3, 4].includes(ev.type) || ev.status > 1 || ev.status === 0 && !nextPositions(mz).includes(idx)) return;
    if (!mz.pub[key]) {
      const n = mz.diff ? mzBase(ctx, 'pub_diff_gen_num') : mzBase(ctx, 'pub_gen_num');
      const lev = player.lev + (mz.diff ? 20 : 0);
      if (!this.commit(ctx, NProto.R20202, () => {
        mz.pub[key] = npcHeroes(ctx.world.deps.data, mz.reset_time + idx * 7 + mz.layer * 100, n, lev);
        player.markDirty('maze');
      }, { index: idx })) return;
    }
    ctx.session.send(NProto.R20210, { index: idx, hero_list: rentProto(ctx, mz.pub[key]) });
  }

  /** 三选一遗物: 加入遗物背包, 事件转完成 */
  private onRelicSelect(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const ridx = Math.trunc(Number(ctx.data.relic_index ?? 0));
    const ev = mz.events[String(idx)];
    const relic = ev?.relics.find((r) => r.index === ridx);
    const fail = (msg: string): void => ctx.session.send(NProto.R20212, { res: 0, msg, index: idx, relic_index: ridx });
    if (!ev || ev.status !== 2 || !relic || relic.selected) return fail('没有可选择的遗物');
    if (!this.commit(ctx, NProto.R20212, () => {
    relic.selected = 1;
    ev.status = 3;
    const key = String(relic.id);
    mz.relics[key] = (mz.relics[key] ?? 0) + relic.num;
    mz.relic_wins[key] ??= mz.wins;
    (mz.relic_acquired_wins![key] ??= []).push(...Array(relic.num).fill(mz.wins));
    mz.index = eventPositions(mz).indexOf(idx) + 6;
    player.markDirty('maze');
    }, { index: idx, relic_index: ridx })) return;
    ctx.session.send(NProto.R20212, { res: 1, msg: '', index: idx, relic_index: ridx });
    pushEvent(ctx, mz, idx);
    pushRelics(ctx, mz);
  }

  /** The native panel has four slots and requests a preview before selecting its route. */
  private onShop(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Number(ctx.data.index);
    const ev = mz.events[idx];
    if (!Number.isInteger(idx) || ev?.type !== 7 || ev.status > 1 ||
      ev.status === 0 && !nextPositions(mz).includes(idx)) {
      ctx.session.send(NProto.R20213, { goods_list: [] }); return;
    }
    if (!mz.shop_shelves?.[idx]) {
      const rows = Object.values(ctx.world.deps.data.sheet<{ id: number; layer: number; award: unknown }>('maze_data', 'maze_shop'))
        .filter(row => Number(row.layer) === mz.layer && gainDisplay(row.award).length)
        .sort((a, b) => Number(a.id) - Number(b.id));
      const goods = seededShuffle(rows, seededRandom(mz.reset_time + idx * 313 + mz.layer * 97 + mz.diff))
        .slice(0, 4).map(row => {
          const gain = gainDisplay(row.award)[0];
          return { shop_id: Number(row.id), left_num: Math.max(0, 1 - (mz.shop[row.id] ?? 0)),
            item_id: gain.base_id, item_num: gain.num, consume_id: 7,
            // Client data omits prices: preserve the existing local tariff until verified.
            consume_num: 50 * mz.layer, discount: 0 };
        });
      if (!this.commit(ctx, NProto.R20214, () => {
        (mz.shop_shelves ??= {})[idx] = goods;
        player.markDirty('maze');
      })) return;
    }
    ctx.session.send(NProto.R20213, { goods_list: mz.shop_shelves![idx] });
  }

  /** Only buy an advertised, unsold slot on the selected route; persist it with payment. */
  private onShopBuy(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const sid = Number(ctx.data.shop_id);
    const idx = Number(ctx.data.index);
    const num = Number(ctx.data.num);
    const fail = (msg: string) => ctx.session.send(NProto.R20214, { res: 0, msg });
    if (!Number.isInteger(idx) || mz.events[idx]?.type !== 7 || mz.events[idx].status !== 1) return fail('请先选择商人事件');
    if (!Number.isInteger(sid) || num !== 1) return fail('购买数量无效');
    const good = mz.shop_shelves?.[idx]?.find(g => g.shop_id === sid);
    if (!good) return fail('商品未上架');
    const row = ctx.world.deps.data.record<{ layer?: unknown; award?: unknown }>('maze_data', 'maze_shop', sid);
    if (!row || Number(row.layer ?? 0) !== mz.layer || !gainDisplay(row.award).length) return fail('商品不存在');
    if (good.left_num < 1) return fail('商品已售完');
    if (itemCount(player, good.consume_id) < good.consume_num) return fail('购买货币不足');
    if (!this.commit(ctx, NProto.R20214, () => {
      if (!removeItems(player, good.consume_id, good.consume_num)) throw new Error('购买货币扣除失败');
      good.left_num = 0;
      const acc = newGrantAcc();
      grantPairsCtx(ctx, player, gainDisplay(row.award), acc);
      player.markDirty('maze');
      player.afterCommit(() => popupPairs(ctx, gainDisplay(row.award)));
    })) return;
    ctx.session.send(NProto.R20214, { res: 1, msg: '' });
    this.onShop(ctx);
  }

  /** 草药仅治疗活人；医生优先随机复活。 */
  private onUseItem(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const idx = Math.trunc(Number(ctx.data.index ?? 0));
    const ev = mz.events[idx];
    const use = Number(ctx.data.use);
    if (!ev || ![5, 6].includes(ev.type) || ev.status !== 1 || ![0, 1].includes(use)) {
      ctx.session.send(NProto.R20215, { res: 0, msg: '没有可使用的治疗事件' }); return;
    }
    if (!this.commit(ctx, NProto.R20215, () => {
      const heroes = [...getHeroes(player).heroes, ...mz.rent];
      if (use && ev.type === 5) {
        let bonus = 0;
        for (const [id, n] of Object.entries(mz.relics)) {
          const row = ctx.world.deps.data.record<{ group: number; detail: string }>('maze_data', 'maze_drop_data', id);
          if (Number(row?.group) === 41) bonus += Number(row!.detail.match(/\d+/)?.[0] ?? 0) * n * 100;
        }
        for (const h of heroes) if (heroHp(mz, h.id) > 0) mz.hp[h.id] = Math.min(10000, heroHp(mz, h.id) + 5000 + bonus);
      } else if (use && heroes.length) {
        const dead = heroes.filter(h => heroHp(mz, h.id) === 0);
        const target = dead.length ? dead[Math.floor(Math.random() * dead.length)] :
          [...heroes].sort((a, b) => heroHp(mz, a.id) - heroHp(mz, b.id) || a.id - b.id)[0];
        mz.hp[target.id] = 10000;
      }
      ev.status = 3; mz.index = eventPositions(mz).indexOf(idx) + 6; mz.zl.exp += 10;
      player.markDirty('maze');
    })) return;
    ctx.session.send(NProto.R20215, { res: 1, msg: '' });
    pushEvent(ctx, mz, idx); this.onHpList(ctx);
  }

  /** 自有阵容由14010保存，此协议只保存租赁位置。 */
  private onEmbattleRent(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const list = ctx.data.embattle_rent_list;
    const fail = () => ctx.session.send(NProto.R20216, { res: 0, msg: '租赁阵容无效' });
    if (!Array.isArray(list) || list.length > 6) return fail();
    const positions: Record<string, number> = {};
    const ids = new Set<number>();
    for (const row of list) {
      if (!row || typeof row !== 'object') return fail();
      const p = Number(row.pos), id = Number(row.id);
      if (!Number.isInteger(p) || p < 1 || p > 6 || p in positions || ids.has(id) ||
        !mz.rent.some(h => h.id === id) || heroHp(mz, id) <= 0) return fail();
      positions[p] = id; ids.add(id);
    }
    if (!this.commit(ctx, NProto.R20216, () => { mz.rent_pos = positions; player.markDirty('maze'); })) return;
    ctx.session.send(NProto.R20216, { res: 1, msg: '' });
  }

  /** 自有与租赁共享本轮血量，客户端口径10000。 */
  private onHpList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const hpList: Record<string, unknown>[] = getHeroes(player).heroes.map((h) => ({ role_id: player.rid, id: h.id, hp: heroHp(mz, h.id) }));
    for (const h of mz.rent) hpList.push({ role_id: 0, id: h.id, hp: heroHp(mz, h.id) });
    ctx.session.send(NProto.R20217, { hp_list: hpList });
  }

  /** 神秘药水：扣道具并全体复活回满，原子提交。 */
  private onBloodPotion(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const bid = mzBase(ctx, 'mysterious_item_id');
    if (itemCount(player, bid) < 1) {
      ctx.session.send(NProto.R20218, { res: 0, msg: '神秘药水不足' });
      return;
    }
    if (!this.commit(ctx, NProto.R20218, () => {
      if (!removeItems(player, bid, 1)) throw new Error('神秘药水扣除失败');
      for (const h of [...getHeroes(player).heroes, ...mz.rent]) mz.hp[h.id] = 10000;
      mz.potions++; delete mz.pending;
      player.markDirty('maze');
    })) return;
    ctx.session.send(NProto.R20218, { res: 1, msg: '' });
    this.onHpList(ctx);
  }

  /** 领取首领宝箱并进入下一层; 第 3 层领取后本轮通关 (is_pass=1) */
  private onBossAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const boss = bossEv(mz);
    if (!boss || boss.status !== 3) {
      ctx.session.send(NProto.R20219, { res: 0, msg: '尚未击败首领' }); return;
    }
    if (mz.boss) { ctx.session.send(NProto.R20219, { res: 0, msg: '奖励已领取' }); return; }
    if (!this.commit(ctx, NProto.R20219, () => {
      const pairs = gainDisplay(eventCfg(ctx, boss).award);
      const acc = newGrantAcc();
      grantPairsCtx(ctx, player, pairs, acc);
      mz.boss = 1;
      if (mz.layer === MAX_LAYER) {
        mz.passed = 1;
        mz.total_pass++;
      }
      player.markDirty('maze');
      player.afterCommit(() => popupPairs(ctx, pairs));
    })) return;
    ctx.session.send(NProto.R20219, { res: 1, msg: '' });
    pushBase(ctx, mz);
  }

  /** 本轮是否已通关（客户端红点口径: 未通关亮红点） */
  private onIsPass(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ctx.session.send(NProto.R20220, { is_pass: getMaze(ctx, player).passed });
  }

  /* ---- 秘境战令（20230/20232） ---- */

  private zlRows(ctx: GameContext): { value: number; award: unknown }[] {
    const term = getMaze(ctx, ctx.session.player!).zl.term_id ?? 1;
    return Object.values(ctx.world.deps.data.sheet<{ term_id?: unknown; value?: unknown; award?: unknown }>('maze_order_data', 'order_award'))
      .filter((r) => Number(r.term_id ?? 0) === term)
      .map((r) => ({ value: Math.trunc(Number(r.value ?? 0)), award: r.award }))
      .sort((a, b) => a.value - b.value);
  }

  /** 秘境战令: term_id=1, 经验按事件结算累计, 未充值 is_adv=0 */
  private onOrder(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const opened = player.lev >= mzBase(ctx, 'worder_cond') ? 1 : 0;
    ctx.session.send(NProto.R20230, {
      id: mz.zl.term_id ?? 1,
      end_time: mz.zl.end_time ?? 0,
      status: opened,
      exp: mz.zl.exp,
      is_adv: 0,
      count_award: this.zlRows(ctx).map((r) => ({
        exp: r.value,
        is_reward: mz.zl.awards.includes(r.value) ? 1 : 0,
        is_adv_reward: 0,
      })),
    });
  }

  /** 领取战令经验档位奖励（免费档 award; 进阶档 award2 需充值未开放） */
  private onOrderAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const mz = getMaze(ctx, player);
    const val = Number(ctx.data.exp);
    const fail = (msg: string) => ctx.session.send(NProto.R20232, { res: 0, msg, exp: Number.isInteger(val) ? val : 0 });
    if (player.lev < mzBase(ctx, 'worder_cond')) return fail('秘境战令尚未开放');
    if (!Number.isInteger(val) || val < 0) return fail('奖励档位无效');
    const row = this.zlRows(ctx).find((r) => r.value === val);
    if (!row) return fail('奖励不存在');
    if (mz.zl.awards.includes(val)) return fail('奖励已领取');
    if (mz.zl.exp < val) return fail('战令经验不足');
    const pairs = gainDisplay(row.award);
    if (!this.commit(ctx, NProto.R20232, () => {
      const acc = newGrantAcc();
      grantPairsCtx(ctx, player, pairs, acc);
      mz.zl.awards.push(val);
      player.markDirty('maze');
      player.afterCommit(() => popupPairs(ctx, pairs));
    }, { exp: val })) return;
    ctx.session.send(NProto.R20232, { res: 1, msg: '', exp: val });
    ctx.session.send(NProto.R20231, { exp_award: this.zlRows(ctx).map(r => ({ exp: r.value,
      is_reward: mz.zl.awards.includes(r.value) ? 1 : 0, is_adv_reward: 0 })) });
  }
}
