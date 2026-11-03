/**
 * 古迹冒险：**大汉皇陵**（协议段 `11060~11092`）。
 *
 * ## 玩法（客户端规则原文）
 *
 * - **每 2 天**开启一轮，可选 **5 个武将**，途中不可更换
 * - 每个**守陵卫**守护部分区域，击杀后附近格子解锁并**自动探索无守陵卫区域**
 * - 消灭所有守陵卫后**守陵首领**出现，击败后可进下一层
 * - 每次开启按历史最高层**回退 7 层**作为初始层
 * - 战斗是 **1v1 单挑**，战斗后**双方维持生命值**
 * - 事件：守陵卫 / 采集 / 答题 / 对话 / 猜拳 / 皇陵 buff / **皇陵宝库（商贩）**
 *
 * ## 配置
 *
 * - `relics_adv_data#relicsAdv`（6 行）：`type / bgImg / desc / lev`
 *   - `type=1` 大汉皇陵（`ra_bg_dh`，每 2 天，**55 级**）
 *   - `type=2` 九州秘境（`ra_bg_jz`，每日 0 点，**75 级**）
 *   - `type=3`（`ll_bg_ys`，全天，125 级）
 * - `adventure_data#target`（10 行）：`key / num / award` 击杀进度奖励
 *
 * ## 协议（以实际客户端和protocol/recv.json为准）
 *
 * ★★ **`R11060` 是全量快照包**（44 个字段），一个包就能把界面填满：
 * `sign / end_time / cur_layer / grid_list / kill_num / kill_process_list /
 *  life_potion / soul_potion / call_shop / left_* / buff_list / hero_list /
 *  select_hero_id / is_skip / status`
 *
 * 11077查看敌人，11066进行单挑，11063通过首领死亡后出现的入口进层。
 */
import { NProto } from '../../protocol/consts.ts';
import { randomInt } from 'node:crypto';
import type { Player } from '../player.ts';
import { assertAdventureProgressState } from '../services/adventureProgressValidation.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { addItem } from '../services/item.ts';
import { grantByDesc, parseDescriptors, costByDesc } from '../services/rewards.ts';
import { addRes, costRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { getHeroes, HeroModule } from './hero.ts';
import { makeBattleRecord, ourUnits, enemyUnitsFromBriefs, type BattleUnit } from '../services/battle.ts';
import { unitHeroes, unitBossId } from '../services/units.ts';
import { markSystemDirty } from '../services/systemSync.ts';

/** Native skin has exactly 25 cells and five fixed boss renderers. */
const GRID_W = 5;
const GRID_H = 5;
const GRID_MAX = GRID_W * GRID_H;
const GUARD_CELLS = [17, 19, 9, 7];

/** 事件类型（客户端按 `etype` 选图标与交互） */
export const EType = {
  none: 100000,
  guard: 1, // 守陵卫（战斗）
  collect: 23,
  quiz: 9,
  talk: 14,
  rps: 22,
  buff: 18,
  shop: 24,
  boss: 100,
  next: 99999,
  lottery: 25,
} as const;

const isGuard = (grid: AdvGrid): boolean => GUARD_CELLS.includes(grid.id) && grid.etype >= 1 && grid.etype <= 4;
const regionGuard = (id: number): number => {
  const x = (id - 1) % GRID_W, y = Math.floor((id - 1) / GRID_W);
  return y < 3 ? (x < 3 ? 7 : 9) : (x < 3 ? 17 : 19);
};

export interface AdvGrid {
  id: number;
  isOpen: number;
  eid: number;
  isFin: number;
  etype: number;
  icon: number;
  autoOpen: number;
  unitId: number;
  foe?: { baseId: number; lev: number; star: number; wakeLev: number; hp: number; hpMax: number };
  quiz?: { answered: number; correct: number; awaiting: boolean };
  lotteryOpened?: boolean;
  shopIds?: number[];
}

interface AdvOffer {
  aid: number; is_sell: number; loss_item: number; loss_num: number; gain_item: number;
  gain_num: number; discount: number; ori_price: number;
}

export interface AdvSave {
  layoutVersion?: number;
  claimedKills?: Record<string, number>;
  offers?: Record<string, AdvOffer>;
  nextOfferId?: number;
  /** 当前层 */
  layer: number;
  /** 历史最高层（下次开启按它 -7 作为初始层） */
  bestLayer: number;
  /** 本轮网格（`grid_id` -> 格子） */
  grid: Record<string, AdvGrid>;
  /** 选上的 5 个武将（id + 当前血量，1v1 战斗后保留） */
  heroes: { id: number; hp: number; hpMax: number }[];
  /** 当前出战武将 id */
  selectHeroId: number;
  /** 本轮已击杀守陵卫数 */
  killNum: number;
  /** buff（`buff_id` -> 层数） */
  buffs: Record<string, number>;
  /** 药水 / 商贩令 */
  lifePotion: number;
  soulPotion: number;
  callShop: number;
  /** 上次结算日期（`type=1` 每 2 天、`type=2` 每日重置） */
  dayKey: string;
  /** 跳过战斗 */
  isSkip: number;
}

export function getAdvSave(player: Player): AdvSave {
  assertAdventureProgressState(player);
  const save = player.get<AdvSave>('adv', () => ({
    layer: 1,
    claimedKills: {},
    offers: {}, nextOfferId: 1,
    bestLayer: 1,
    grid: {},
    heroes: [],
    selectHeroId: 0,
    killNum: 0,
    buffs: {},
    lifePotion: 0,
    soulPotion: 0,
    callShop: 0,
    dayKey: '',
    isSkip: 1,
  }));
  /** ★ 老存档字段兜底（`player.get` 的工厂只在首次建存档时跑） */
  save.grid ??= {};
  save.heroes ??= [];
  save.buffs ??= {};
  save.layer = Number(save.layer) || 1;
  save.bestLayer = Math.max(Number(save.bestLayer) || 1, save.layer);
  save.killNum = Number(save.killNum) || 0;
  return save;
}

/** 跨轮重置：`type=1` 每 2 天、`type=2` 每日 */
function rollover(ctx: GameContext, player: Player, save: AdvSave): boolean {
  const now = ctx.world.now();
  /** 以 2 天为周期做 key（官方："每2天开启一轮"） */
  const period = Math.floor((now + 8 * 3600) / 86400 / 2);
  const key = `p${period}`;
  if (save.dayKey === key) return false;
  save.dayKey = key;
  /** 初始层 = 历史最高层回退 7 层（官方规则 4） */
  save.layer = Math.max(1, Number(save.bestLayer || 1) - 7);
  save.grid = {};
  save.killNum = 0;
  save.claimedKills = {};
  save.buffs = {};
  save.offers = {}; save.nextOfferId = 1;
  save.heroes = [];
  save.selectHeroId = 0;
  save.lifePotion = 1;
  save.soulPotion = 1;
  save.callShop = 0;
  return true;
}

/** 确定性伪随机（同一层布局稳定，方便重放/排查） */
function rnd(seed: number): number {
  return ((seed * 1103515245 + 12345) >>> 0) / 4294967296;
}

export class AdventureModule implements GameModule {
  readonly name = 'adventure';

  register(reg: ModuleRegistrar): void {
    /** 进场 / 开关（`sign` 决定界面） */
    reg.on(NProto.S11060, (ctx) => this.onEnterAdv(ctx));
    /** 探索格子（点击） */
    reg.on(NProto.S11063, (ctx) => this.onExplore(ctx));
    reg.on(NProto.S11065, (ctx) => this.onSelectTeam(ctx));
    reg.on(NProto.S11066, (ctx) => this.onChallenge(ctx));
    /** 选择出战武将 */
    reg.on(NProto.S11075, (ctx) => this.onPickHero(ctx));
    reg.on(NProto.S11077, (ctx) => this.onEnemyInfo(ctx));
    reg.on(NProto.S11078, (ctx) => this.onHeal(ctx));
    reg.on(NProto.S11079, (ctx) => this.onSoulPotion(ctx));
    /** 跳过战斗开关 */
    reg.on(NProto.S11089, (ctx) => this.onSetSkip(ctx));
    /** 采集 / 拾取 */
    reg.on(NProto.S11091, (ctx) => this.onGather(ctx, 11091));
    reg.on(NProto.S11092, (ctx) => this.onGather(ctx, 11092));
    /** 答题 */
    reg.on(NProto.S11069, (ctx) => this.onQuizOpen(ctx));
    reg.on(NProto.S11070, (ctx) => this.onQuizAnswer(ctx));
    /** 猜拳 */
    reg.on(NProto.S11074, (ctx) => this.onRps(ctx));
    reg.on(NProto.S11072, (ctx) => this.onTalkOpen(ctx));
    reg.on(NProto.S11073, (ctx) => this.onTalkAnswer(ctx));
    reg.on(NProto.S11084, (ctx) => this.onClaimKills(ctx));
    reg.on(NProto.S11080, (ctx) => this.onBuySoulPotion(ctx));
    reg.on(NProto.S11061, (ctx) => this.onTreasury(ctx));
    reg.on(NProto.S11067, (ctx) => this.onMerchant(ctx));
    reg.on(NProto.S11062, (ctx) => this.onBuyOffer(ctx, 11062));
    reg.on(NProto.S11068, (ctx) => this.onBuyOffer(ctx, 11068));
    reg.on(NProto.S11082, (ctx) => this.onCallMerchant(ctx));
    reg.on(NProto.S11083, (ctx) => this.onBuyOffer(ctx, 11083));
  }

  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    this.currentSave(ctx);
  }

  private currentSave(ctx: GameContext): AdvSave {
    const player = ctx.session.player!;
    const next = structuredClone(getAdvSave(player));
    let changed = rollover(ctx, player, next);
    if (next.layoutVersion === 2) {
      for (const grid of Object.values(next.grid)) {
        if (!grid.isFin && grid.id !== 21 && grid.id !== 13 && !isGuard(grid) && !next.grid[String(regionGuard(grid.id))]?.isFin) {
          grid.isOpen = 0; grid.autoOpen = 0;
        }
      }
      next.layoutVersion = 3; changed = true;
    }
    if (!next.claimedKills) {
      // Legacy saves paid milestones automatically, so do not make them claimable again.
      next.claimedKills = Object.fromEntries(ctx.world.deps.data.records<{ num: number }>('adventure_data', 'target')
        .filter(row => next.killNum >= Number(row.num)).map(row => [String(row.num), 1]));
      changed = true;
    }
    for (const grid of Object.values(next.grid)) {
      if ((isGuard(grid) || grid.etype === EType.boss) && !unitHeroes(ctx.world.deps.data, grid.unitId).length) {
        grid.unitId = this.encounterUnitId(ctx, next.layer, grid.etype === EType.boss);
        changed = true;
      }
    }
    if (Object.keys(next.grid).length === 0 || next.layoutVersion !== 3) {
      this.buildLayer(ctx, next);
      player.commitMutation(() => player.set('adv', next));
    } else if (changed) player.commitMutation(() => player.set('adv', next));
    return getAdvSave(player);
  }

  /* ------------------------- 全量快照（R11060） ------------------------- */

  /**
   * `S11060 {sign}` → `R11060`（**44 字段全量快照**）。
   *
   * 一个包把「网格 + 5 武将 + buff + 药水 + 击杀进度 + 层数」全下发，
   * 客户端 `scmd11064Handler` 之外的部分都靠它初始化。
   */
  private onEnterAdv(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.currentSave(ctx);
    /**
     * ★★ **必须把客户端传来的 `sign` 原样回包，不能固定成 1。**
     *
     *   客户端 `scmd11060Handler`：
     *   ```js
     *   if (0 == e.hero_list.length) {
     *     if (2 != e.sign) this.openHeroMainUi();   // ← 自动弹「选武将」界面
     *     else { …只是关掉界面… }
     *   }
     *   ```
     *   而客户端**进场时会自动拉数据**（`reqDataBeforeEnter` → `send11060(2)`），
     *   只有玩家**主动点按钮**才是 `send11060(1)`。
     *
     *   原来服务端固定回 `sign:1` → 进场那次也满足 `2 != 1` → **每次登录都弹大汉皇陵**。
     */
    const sign = Number(ctx.data.sign ?? 2) || 2;
    ctx.session.send(NProto.R11060, this.snapshot(ctx, save, sign));
    /** 网格单独再推一次（客户端会合并进 `mainUiDt.gridLs`） */
    this.pushGrid(ctx, save);
  }

  /** 组装全量快照 */
  private snapshot(ctx: GameContext, save: AdvSave, sign = 1): Record<string, unknown> {
    const data = ctx.world.deps.data;
    const now = ctx.world.now();
    /** 本轮结束时间（2 天周期） */
    const periodMs = 2 * 86400;
    const endTime = (Math.floor((now + 8 * 3600) / periodMs) + 1) * periodMs - 8 * 3600;
    return {
      /**
       * ★★ `sign` 必须**原样回传客户端请求里的值**！
       *   客户端拿它判断要不要自动弹「选武将」界面（`2 != e.sign` 就弹）。
       *   固定成 1 会导致**每次登录都弹出大汉皇陵**。
       */
      sign,
      end_time: endTime,
      cur_layer: save.layer,
      /**
       * ★ `grid_list` 里每个格子的字段名是**下划线风格**（与协议 schema 一致），
       *   而客户端读的是 `n.is_open` / `n.eid` 等 —— 别用驼峰。
       */
      grid_list: Object.values(save.grid).map((g) => ({
        id: g.id,
        is_open: g.isOpen,
        eid: g.eid,
        is_fin: g.isFin,
        etype: g.etype,
        icon: g.icon,
        auto_open: g.autoOpen,
        unit_id: g.unitId,
      })),
      kill_num: save.killNum,
      kill_process_list: this.killProcess(ctx),
      life_potion: save.lifePotion,
      soul_potion: save.soulPotion,
      call_shop: save.callShop,
      left_life_potion: save.lifePotion,
      left_soul_potion: save.soulPotion,
      buff_list: Object.entries(save.buffs).map(([id, num]) => ({ buff_id: Number(id), num: Number(num) })),
      hero_list: this.heroList(ctx, save),
      select_hero_id: save.selectHeroId,
      is_skip: save.isSkip,
      status: 0,
      ...(data ? {} : {}),
    };
  }

  /** 击杀进度（`adventure_data#target`：`{key,num,award}`） */
  private killProcess(ctx: GameContext): Record<string, unknown>[] {
    const rows = ctx.world.deps.data
      .records<Record<string, unknown>>('adventure_data', 'target')
      .map((r) => ({ num: Number(r.num ?? 0), award: r.award }))
      .sort((a, b) => a.num - b.num);
    const save = getAdvSave(ctx.session.player!);
    return [...new Set(rows.map(r => r.num))].map(num => ({
      num,
      /** 1 = 已达成（客户端据此显示可领/已领） */
      status: save.claimedKills?.[String(num)] ? 2 : save.killNum >= num ? 1 : 0,
      award: rows.filter(r => r.num === num).flatMap(r => this.awardList(r.award)),
    }));
  }

  /** 把配置里的 `award` 描述转成 `[{base_id, quantity}]` */
  private awardList(raw: unknown): { base_id: number; quantity: number }[] {
    const out: { base_id: number; quantity: number }[] = [];
    const list = Array.isArray(raw) ? raw : Object.values((raw ?? {}) as Record<string, unknown>);
    for (const d of list) {
      const o = d as Record<string, unknown>;
      const q = Math.trunc(Number(o.num ?? 0));
      if (q > 0) out.push({ base_id: Number(o.base_id ?? 0), quantity: q });
    }
    return out;
  }

  /** 5 武将列表（含当前血量，1v1 战斗后保留） */
  private heroList(ctx: GameContext, save: AdvSave): Record<string, unknown>[] {
    const data = ctx.world.deps.data;
    const player = ctx.session.player!;
    const all = getHeroes(player).heroes;
    return save.heroes.map((h) => {
      const hero = all.find((x) => Number(x.id) === h.id);
      const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', Number(hero?.base_id ?? 0));
      const proto = hero ? new HeroModule().heroToProto(hero, data, player) : {};
      return {
        id: h.id,
        base_id: Number(hero?.base_id ?? 0),
        realm: Number(base?.realm ?? 0),
        career: Number(base?.career ?? 0),
        name: String(base?.name ?? ''),
        lev: Number(hero?.lev ?? 1),
        stage: Number(hero?.stage ?? 0),
        star: Number(hero?.star ?? 1),
        fc: Number(proto.fc ?? 0),
        hp: h.hp,
        hp_max: h.hpMax,
        skin_id: Number(hero?.skin_id ?? 0),
        wake_lev: Number(hero?.wake_lev ?? 0),
      };
    });
  }

  /* ------------------------- 网格 ------------------------- */

  /**
   * 生成本层网格。
   *
   * 原生皮肤固定25格；四守卫17/19/9/7，中央13预留首领和下一层入口。
   * 非战斗事件布局为本地重建，不声称原服分布。
   */
  private buildLayer(ctx: GameContext, save: AdvSave): void {
    const grid: Record<string, AdvGrid> = {};
    const seed = save.layer * 7919 + 13;
    /** 先铺满"空"，再把事件塞进随机格子 */
    for (let id = 1; id <= GRID_MAX; id++) {
      const r = rnd(seed + id * 31);
      let etype: number = EType.none;
      /** 事件概率：采集 22% / 答题 10% / 对话 8% / 猜拳 6% / buff 8% / 商贩 4% */
      const x = r * 100;
      if (x < 15) etype = EType.collect;
      else if (x < 22) etype = EType.lottery;
      else if (x < 32) etype = EType.quiz;
      else if (x < 40) etype = EType.talk;
      else if (x < 46) etype = EType.rps;
      else if (x < 54) etype = EType.buff;
      else if (x < 58) etype = EType.shop;
      grid[String(id)] = {
        id,
        /** 起始格（1 号）与角落先打开 */
        isOpen: id === 21 || GUARD_CELLS.includes(id) ? 1 : 0,
        eid: id,
        isFin: 0,
        etype,
        icon: [EType.none, EType.buff].includes(etype) ? 0 : etype,
        autoOpen: id === 21 ? 1 : 0,
        /** 守陵卫 / 首领的怪物 id 稍后填 */
        unitId: 0,
      };
    }
    /** Fixed cells must use the skin's boss renderer and native combat event numbers. */
    for (let i = 0; i < GUARD_CELLS.length; i++) {
      const g = grid[String(GUARD_CELLS[i])];
      g.etype = i + 1;
      g.icon = 0;
      g.isFin = 0;
      g.autoOpen = 0;
      /** 用一个确定性怪物 id（层数参与，客户端用 `getBsBIdByUId` 查配置） */
      g.unitId = this.encounterUnitId(ctx, save.layer, false);
    }
    grid['13'] = { id: 13, isOpen: 0, eid: EType.boss, isFin: 0, etype: EType.boss, icon: 0, autoOpen: 0,
      unitId: this.encounterUnitId(ctx, save.layer, true) };
    save.layoutVersion = 3;
    save.grid = grid;
  }

  /** 只推网格（`R11064`） */
  private pushGrid(ctx: GameContext, save: AdvSave): void {
    ctx.session.send(NProto.R11064, {
      grid_list: Object.values(save.grid).map((g) => ({
        id: g.id,
        is_open: g.isOpen,
        eid: g.eid,
        is_fin: g.isFin,
        etype: g.etype,
        icon: g.icon,
        auto_open: g.autoOpen,
        unit_id: g.unitId,
      })),
    });
  }

  /**
   * 探索格子（`S11063 {grid_id}`）。
   *
   * 规则：格子必须已解锁。探索后：
   * 只自动完成空格/采集/buff；手动事件保留给各自协议，战斗格不可绕过。
   */
  private onExplore(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.currentSave(ctx);
    const id = Number(ctx.data.grid_id ?? 0);
    const g = save.grid[String(id)];
    if (!g) {
      ctx.session.send(NProto.R11063, { res: 0, msg: '格子不存在', grid_id: id });
      return;
    }
    if (!g.isOpen) {
      ctx.session.send(NProto.R11063, { res: 0, msg: '该区域尚未解锁', grid_id: id });
      return;
    }
    if (isGuard(g) || g.etype === EType.boss) {
      ctx.session.send(NProto.R11063, { res: 0, msg: '需要先击败守陵卫', grid_id: id });
      return;
    }
    if (g.etype === EType.next) {
      const next = structuredClone(save);
      next.layer = Math.min(65535, next.layer + 1);
      next.bestLayer = Math.max(next.bestLayer, next.layer);
      this.buildLayer(ctx, next);
      try { player.commitMutation(() => player.set('adv', next)); }
      catch { ctx.session.send(NProto.R11063, { res: 0, msg: '保存失败，请重试', grid_id: id }); return; }
      ctx.session.send(NProto.R11063, { res: 1, msg: '', grid_id: id });
      markSystemDirty(player, 'achieve');
      this.pushProgress(ctx, next);
      return;
    }
    if (g.isFin) {
      ctx.session.send(NProto.R11063, { res: 0, msg: '该事件已完成', grid_id: id });
      return;
    }
    const automatic = [EType.none, EType.collect, EType.buff].includes(g.etype);
    if (!save.heroes.length || (!automatic && !g.autoOpen)) {
      ctx.session.send(NProto.R11063, { res: 0, msg: '请先选择探索队伍并完成该事件', grid_id: id }); return;
    }
    const next = structuredClone(save), grid = next.grid[String(id)];
    grid.autoOpen = 0;
    grid.isFin = automatic ? 1 : 0;
    this.openNeighbors(next, id);
    try {
      player.commitMutation(() => {
        player.set('adv', next);
        if (grid.etype === EType.collect) addItem(player, 1000050, 1, 1);
        if (grid.etype === EType.buff) {
          const buffId = 21101 + ((save.layer + id) % 6) * 100;
          next.buffs[String(buffId)] = Number(next.buffs[String(buffId)] ?? 0) + 1;
        }
      });
    } catch { ctx.session.send(NProto.R11063, { res: 0, msg: '保存失败，请重试', grid_id: id }); return; }
    ctx.session.send(NProto.R11063, { res: 1, msg: '', grid_id: id });
    this.pushProgress(ctx, next);
  }

  /** 解锁某格的上下左右 */
  private openNeighbors(save: AdvSave, id: number): void {
    const x = (id - 1) % GRID_W;
    const y = Math.floor((id - 1) / GRID_W);
    const nb: [number, number][] = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of nb) {
      if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) continue;
      const nid = ny * GRID_W + nx + 1;
      const n = save.grid[String(nid)];
      if (n && !isGuard(n) && !save.grid[String(regionGuard(nid))]?.isFin) continue;
      if (n && n.id !== 13 && !n.isOpen) {
        n.isOpen = 1;
        /** 没有守陵卫的格子自动探索（官方规则 2） */
        if ([EType.none, EType.collect, EType.buff].includes(n.etype)) n.autoOpen = 1;
      }
    }
  }

  /* ------------------------- 武将 ------------------------- */

  /** 选择出战武将（`S11075 {hero_id}`） */
  private onPickHero(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.currentSave(ctx);
    const heroId = Number(ctx.data.hero_id ?? 0);
    if (!save.heroes.some((h) => h.id === heroId && h.hp > 0)) {
      ctx.session.send(NProto.R11075, { res: 0, msg: '请选择本轮小队中存活的武将', hero_id: heroId });
      return;
    }
    const next = structuredClone(save);
    next.selectHeroId = heroId;
    try { player.commitMutation(() => player.set('adv', next)); }
    catch { ctx.session.send(NProto.R11075, { res: 0, msg: '保存失败，请重试', hero_id: heroId }); return; }
    ctx.session.send(NProto.R11075, { res: 1, msg: '', hero_id: heroId });
    this.pushTeam(ctx, next);
  }

  private onSelectTeam(ctx: GameContext): void {
    const player = ctx.session.player!;
    const save = this.currentSave(ctx);
    const list = Array.isArray(ctx.data.list) ? ctx.data.list as { id: number }[] : [];
    const ids = list.map(row => Number(row.id));
    const roster = getHeroes(player).heroes;
    const selected = ids.map(id => roster.find(h => h.id === id));
    const valid = player.lev >= 55 && save.heroes.length === 0 && ids.length > 0 && ids.length <= 5
      && new Set(ids).size === ids.length && ids.every(id => Number.isSafeInteger(id)) && selected.every(h => h)
      && new Set(selected.map(h => h!.base_id)).size === ids.length
      && selected.every(h => ![105050, 205030, 305030, 405030].includes(h!.base_id));
    if (!valid) { ctx.session.send(NProto.R11065, { res: 0, msg: '请选择1至5名已有武将，本轮确定后不能更换（55级开放）' }); return; }
    const next = structuredClone(save);
    next.heroes = ids.map(id => {
      const unit = ourUnits(ctx, player, undefined, 1, { '1': id })[0];
      return { id, hp: unit.hp_max, hpMax: unit.hp_max };
    });
    next.selectHeroId = ids[0];
    try { player.commitMutation(() => player.set('adv', next)); }
    catch { ctx.session.send(NProto.R11065, { res: 0, msg: '保存失败，请重试' }); return; }
    ctx.session.send(NProto.R11065, { res: 1, msg: '' });
    this.pushTeam(ctx, next);
  }

  /** No dedicated adventure encounter table survived; reuse fixed unit-data opponents by level. */
  private encounterUnitId(ctx: GameContext, layer: number, boss: boolean): number {
    const targetLev = Math.min(600, 50 + (layer - 1) * 5 + (boss ? 5 : 0));
    const data = ctx.world.deps.data;
    const candidates = data.records<{ id: number }>('unit_data', 'unit')
      .filter(row => Number(row.id) >= 100000 && Number(row.id) < 200000 && unitBossId(data, Number(row.id)) > 0)
      .map(row => ({ id: Number(row.id), hero: unitHeroes(data, Number(row.id)).find(h => Number(h.hero_base_id) === unitBossId(data, Number(row.id))) }))
      .filter(row => row.hero && Number(row.hero.hero_base_id) > 0)
      .sort((a, b) => Math.abs(Number(a.hero.lev) - targetLev) - Math.abs(Number(b.hero.lev) - targetLev) || a.id - b.id);
    if (!candidates[0]) throw new Error('皇陵缺少可用敌方配置');
    return candidates[0].id;
  }

  private enemy(ctx: GameContext, save: AdvSave, grid: AdvGrid): BattleUnit {
    const rows = unitHeroes(ctx.world.deps.data, grid.unitId);
    const row = rows.find(h => Number(h.hero_base_id) === unitBossId(ctx.world.deps.data, grid.unitId)) ?? rows[0]
      ?? unitHeroes(ctx.world.deps.data, this.encounterUnitId(ctx, save.layer, grid.etype === EType.boss))[0];
    const spec = grid.foe ?? { baseId: Number(row.hero_base_id), lev: Number(row.lev), star: Number(row.star), wakeLev: Number(row.wake_lev) || 0 };
    const unit = enemyUnitsFromBriefs(ctx, [{ base_id: spec.baseId, lev: spec.lev, star: spec.star, wake_lev: spec.wakeLev, pos: 1 }])[0];
    if (grid.foe) { unit.hp_max = grid.foe.hpMax; unit.hp = grid.foe.hp; }
    return unit;
  }

  private fightable(grid: AdvGrid | undefined): grid is AdvGrid {
    return !!grid && !!grid.isOpen && !grid.isFin && (isGuard(grid) || grid.etype === EType.boss);
  }

  private onEnemyInfo(ctx: GameContext): void {
    if (!ctx.session.player) return;
    const save = this.currentSave(ctx), id = Number(ctx.data.grid_id);
    const grid = save.grid[String(id)];
    const unit = this.fightable(grid) && save.heroes.length > 0 ? this.enemy(ctx, save, grid) : undefined;
    const base = unit ? ctx.world.deps.data.record<Record<string, unknown>>('hero_data', 'heroBase', unit.base_id) : undefined;
    ctx.session.send(NProto.R11077, { grid_id: id, hero_list: unit ? [{
      id: unit.id, base_id: unit.base_id, realm: unit.realm, career: Number(base?.career ?? 0), name: unit.name,
      lev: unit.lev, stage: 0, star: unit.star, fc: Math.max(0, Math.round(unit.hp_max / 5 + unit.atk + unit.def)),
      hp: unit.hp, hp_max: unit.hp_max, skin_id: unit.skin_id, wake_lev: unit.wake_lev,
    }] : [] });
  }

  private onChallenge(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.currentSave(ctx);
    const id = Number(ctx.data.grid_id ?? 0);
    const g = save.grid[String(id)];
    const heroId = Number(ctx.data.hero_id), pick = save.heroes.find(h => h.id === heroId && h.hp > 0);
    const reject = (msg: string) => ctx.session.send(NProto.R11066, { res: 0, msg, grid_id: id });
    if (player.lev < 55 || !this.fightable(g) || !pick) { reject('请选择存活的本轮武将及已解锁、未完成的守卫'); return; }
    const ours = ourUnits(ctx, player, undefined, 1, { '1': heroId });
    if (ours.length !== 1) { reject('该武将已不存在'); return; }
    ours[0].hp_max = pick.hpMax;
    this.applyBuffs(save, ours[0]);
    const foe = this.enemy(ctx, save, g);
    const initialFoe = { baseId: foe.base_id, lev: foe.lev, star: foe.star, wakeLev: foe.wake_lev, hp: foe.hp, hpMax: foe.hp_max };
    const record = makeBattleRecord(ctx, player, { type: 12, stageId: 0, sceneId: 101,
      ourUnits: ours, ourHp: { [heroId]: pick.hp }, foeUnits: [foe], includeArtifacts: false, foeName: foe.name });
    record.is_skip = Number(ctx.data.is_skip) ? 1 : 0;
    const next = structuredClone(save), grid = next.grid[String(id)];
    next.selectHeroId = heroId;
    next.heroes.find(h => h.id === heroId)!.hp = Number(record.our_hp_left?.[heroId] ?? 0);
    grid.foe = { ...initialFoe, hp: Number(record.foe_hp_left?.[foe.id] ?? 0) };
    try {
      player.commitMutation(() => {
        player.set('adv', next);
        if (grid.foe!.hp <= 0) this.completeEnemy(ctx, next, grid);
      });
    } catch { reject('战斗保存失败，请重试'); return; }
    ctx.session.send(NProto.R11066, { res: 1, msg: '', grid_id: id });
    this.pushProgress(ctx, next);
    ctx.session.send(NProto.R14002, record);
  }

  private completeEnemy(ctx: GameContext, save: AdvSave, grid: AdvGrid): void {
    grid.isFin = 1;
    save.killNum += 1;
    if (grid.etype === EType.boss) {
      grid.etype = EType.next;
      grid.eid = EType.next;
      grid.isFin = 0;
    } else {
      this.openNeighbors(save, grid.id);
      if (!Object.values(save.grid).some(g => isGuard(g) && !g.isFin)) this.spawnBoss(ctx, save);
    }
  }

  private applyBuffs(save: AdvSave, unit: BattleUnit): void {
    const count = (id: number) => Math.max(0, Number(save.buffs[String(id)] ?? 0));
    const attrs = unit.combatAttrs ??= new Map();
    for (const [buff, attr] of [[21101, 22], [21301, 79], [21501, 23]]) attrs.set(attr, (attrs.get(attr) ?? 0) + count(buff) * 50);
    unit.atk = Math.round(unit.atk * (1 + count(21201) * 0.005));
    unit.critRateBonus += count(21401) * 50;
    unit.def = Math.round(unit.def * (1 + count(21601) * 0.005));
    unit.spellDef = Math.round(unit.spellDef * (1 + count(21601) * 0.005));
  }

  private pushTeam(ctx: GameContext, save: AdvSave): void {
    ctx.session.send(NProto.R11076, { hero_list: this.heroList(ctx, save), select_hero_id: save.selectHeroId });
  }

  private pushProgress(ctx: GameContext, save: AdvSave): void {
    this.pushGrid(ctx, save);
    this.pushTeam(ctx, save);
    ctx.session.send(NProto.R11085, { kill_process_list: this.killProcess(ctx), kill_num: save.killNum });
    ctx.session.send(NProto.R11060, this.snapshot(ctx, save, 2));
  }

  private onHeal(ctx: GameContext): void {
    const player = ctx.session.player!;
    const save = this.currentSave(ctx), heroId = Number(ctx.data.hero_id);
    const hero = save.heroes.find(h => h.id === heroId);
    if (!hero || hero.hp <= 0 || hero.hp >= hero.hpMax || save.lifePotion <= 0) {
      ctx.session.send(NProto.R11078, { res: 0, msg: '请选择受伤且存活的武将，并确认金疮药充足', hero_id: heroId }); return;
    }
    const next = structuredClone(save), healed = next.heroes.find(h => h.id === heroId)!;
    healed.hp = Math.min(healed.hpMax, healed.hp + Math.ceil(healed.hpMax * 0.5));
    next.lifePotion--;
    try { player.commitMutation(() => player.set('adv', next)); }
    catch { ctx.session.send(NProto.R11078, { res: 0, msg: '保存失败，请重试', hero_id: heroId }); return; }
    ctx.session.send(NProto.R11078, { res: 1, msg: '', hero_id: heroId });
    this.pushProgress(ctx, next);
  }

  private onSoulPotion(ctx: GameContext): void {
    const player = ctx.session.player!;
    const save = this.currentSave(ctx), id = Number(ctx.data.grid_id), grid = save.grid[String(id)];
    const reply = (res: number, msg = '') => ctx.session.send(NProto.R11079, { res, msg, grid_id: id });
    if (!this.fightable(grid) || !isGuard(grid) || save.soulPotion <= 0 || !save.heroes.length) {
      reply(0, '请选择已解锁的守卫，并确认追魂散充足'); return;
    }
    const next = structuredClone(save);
    next.soulPotion--;
    try { player.commitMutation(() => { player.set('adv', next); this.completeEnemy(ctx, next, next.grid[String(id)]); }); }
    catch { reply(0, '保存失败，请重试'); return; }
    reply(1);
    this.pushProgress(ctx, next);
  }

  /** 全部守陵卫清完 → 生成首领 */
  private spawnBoss(ctx: GameContext, save: AdvSave): void {
    const pick = save.grid['13'];
    pick.etype = EType.boss;
    pick.icon = EType.boss;
    pick.isOpen = 1;
    pick.isFin = 0;
    delete pick.foe;
    pick.unitId = this.encounterUnitId(ctx, save.layer, true);
    ctx.world.log.info(`大汉皇陵第 ${save.layer} 层首领出现 rid=${ctx.session.player?.rid}`);
  }

  private onClaimKills(ctx: GameContext): void {
    const player = ctx.session.player!, save = this.currentSave(ctx), num = Number(ctx.data.num);
    const rows = ctx.world.deps.data.records<Record<string, unknown>>('adventure_data', 'target').filter(r => Number(r.num) === num);
    if (!rows.length || save.killNum < num || save.claimedKills?.[String(num)]) {
      ctx.session.send(NProto.R11084, { res: 0, msg: '奖励尚未达成或已经领取' }); return;
    }
    const next = structuredClone(save);
    next.claimedKills![String(num)] = 1;
    try { player.commitMutation(() => { player.set('adv', next); for (const row of rows) grantByDesc(player, row.award); }); }
    catch { ctx.session.send(NProto.R11084, { res: 0, msg: '保存失败，请重试' }); return; }
    this.pushProgress(ctx, next);
    ctx.session.send(NProto.R11084, { res: 1, msg: '' });
  }

  private eventAvailable(save: AdvSave, grid: AdvGrid | undefined, type: number): grid is AdvGrid {
    return !!save.heroes.length && !!grid && !!grid.isOpen && !grid.isFin && grid.etype === type;
  }

  private lotteryRewards(): { pos: number; item_bid: number; num: number }[] {
    return Array.from({ length: 12 }, (_, i) => ({ pos: i + 1, item_bid: 1000050, num: i + 1 }));
  }

  /** Reconstructed merchant pool uses actual shop rows and their first configured gold price. */
  private createOffers(ctx: GameContext, save: AdvSave): number[] {
    const rows = ctx.world.deps.data.records<Record<string, any>>('shop_data', '1')
      .filter(row => Number(row.shop_type) === 101 && !row.conds && Number(row.lv_limit) <= ctx.session.player!.lev)
      .sort((a, b) => Number(a.sort) - Number(b.sort));
    const ids: number[] = [];
    save.offers ??= {}; save.nextOfferId ??= 1;
    for (const row of rows) {
      const tier = Object.values(row.today_buy_loss ?? {})[0] as { loss?: unknown; discount?: number } | undefined;
      const costs = parseDescriptors(tier?.loss);
      if (costs.length !== 1 || costs[0].label !== 'gold' || !Number.isSafeInteger(costs[0].num) || Number(costs[0].num) <= 0) continue;
      if (save.nextOfferId >= 2147483647) break;
      const aid = save.nextOfferId++, discount = Number(tier?.discount) || 10, loss = Number(costs[0].num);
      save.offers[String(aid)] = { aid, is_sell: 0, loss_item: 3, loss_num: loss, gain_item: Number(row.base_id),
        gain_num: Number(row.num), discount, ori_price: Math.round(loss * 10 / discount) };
      ids.push(aid); if (ids.length === 6) break;
    }
    return ids;
  }

  private onTreasury(ctx: GameContext): void {
    const save = this.currentSave(ctx);
    ctx.session.send(NProto.R11061, { list: Object.values(save.offers ?? {}) });
  }

  private onMerchant(ctx: GameContext): void {
    const player = ctx.session.player!, save = this.currentSave(ctx), id = Number(ctx.data.grid_id), grid = save.grid[String(id)];
    if (!grid || !grid.isOpen || grid.etype !== EType.shop || !save.heroes.length) {
      ctx.session.send(NProto.R11067, { grid_id: id, list: [] }); return;
    }
    let current = save;
    if (!grid.shopIds) {
      const next = structuredClone(save), target = next.grid[String(id)];
      target.shopIds = this.createOffers(ctx, next); target.isFin = 1; target.autoOpen = 0; this.openNeighbors(next, id);
      try { player.commitMutation(() => player.set('adv', next)); }
      catch { ctx.session.send(NProto.R11067, { grid_id: id, list: [] }); return; }
      current = next;
    }
    ctx.session.send(NProto.R11067, { grid_id: id, list: current.grid[String(id)].shopIds!.map(id => current.offers![String(id)]) });
    this.pushProgress(ctx, current);
  }

  private onCallMerchant(ctx: GameContext): void {
    const player = ctx.session.player!, save = this.currentSave(ctx);
    if (!save.heroes.length || save.callShop <= 0) {
      ctx.session.send(NProto.R11082, { res: 0, msg: '商贩令不足', num: save.callShop, list: [] }); return;
    }
    const next = structuredClone(save); next.callShop--; const ids = this.createOffers(ctx, next);
    try { player.commitMutation(() => player.set('adv', next)); }
    catch { ctx.session.send(NProto.R11082, { res: 0, msg: '保存失败，请重试', num: save.callShop, list: [] }); return; }
    ctx.session.send(NProto.R11082, { res: 1, msg: '', num: next.callShop, list: ids.map(id => next.offers![String(id)]) });
    this.pushProgress(ctx, next);
  }

  private onBuyOffer(ctx: GameContext, cmd: number): void {
    const player = ctx.session.player!, save = this.currentSave(ctx), id = Number(cmd === 11062 ? ctx.data.aid : ctx.data.id);
    const offer = save.offers?.[String(id)], grid = save.grid[String(Number(ctx.data.grid_id))];
    const reply = (res: number, msg = '') => ctx.session.send(cmd, { res, msg, ...(cmd === 11062 ? { aid: id } : { id }) });
    if (!save.heroes.length || !offer || offer.is_sell || (cmd === 11068 && (!grid?.isOpen || !grid.shopIds?.includes(id)))) {
      reply(0, '商品不存在或已出售'); return;
    }
    const next = structuredClone(save); next.offers![String(id)].is_sell = 1;
    try {
      player.commitMutation(() => {
        if (!costByDesc(player, [{ type: 'loss', label: 'gold', num: offer.loss_num }])) throw new Error('元宝不足');
        grantByDesc(player, [{ type: 'gain', label: 'item', base_id: offer.gain_item, num: offer.gain_num, bind: 1 }]);
        player.set('adv', next);
      });
    } catch { reply(0, '元宝不足或保存失败'); return; }
    reply(1);
  }

  private onBuySoulPotion(ctx: GameContext): void {
    const player = ctx.session.player!, save = this.currentSave(ctx), num = Number(ctx.data.num);
    if (!save.heroes.length || !Number.isSafeInteger(num) || num < 1 || num > 100 || save.soulPotion + num > 65535) {
      ctx.session.send(NProto.R11080, { res: 0, msg: '购买数量不合法' }); return;
    }
    const next = structuredClone(save);
    try {
      player.commitMutation(() => {
        if (!costRes(player, RES_ATTR.gold, num * 30)) throw new Error('元宝不足');
        next.soulPotion += num; player.set('adv', next);
      });
    } catch { ctx.session.send(NProto.R11080, { res: 0, msg: '元宝不足或保存失败' }); return; }
    ctx.session.send(NProto.R11080, { res: 1, msg: '' });
    this.pushProgress(ctx, next);
  }

  /* ------------------------- 采集 / 答题 / 猜拳 ------------------------- */

  /** 采集 / 拾取（`S11091` / `S11092 {grid_id}`） */
  private onGather(ctx: GameContext, cmd: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.currentSave(ctx);
    const id = Number(ctx.data.grid_id ?? 0);
    const g = save.grid[String(id)];
    const valid = this.eventAvailable(save, g, EType.lottery);
    if (cmd === 11091) {
      if (valid && !g.lotteryOpened) {
        const next = structuredClone(save); next.grid[String(id)].lotteryOpened = true;
        try { player.commitMutation(() => player.set('adv', next)); }
        catch { ctx.session.send(NProto.R11091, { grid_id: id, eid: 0, lottery_list: [] }); return; }
      }
      ctx.session.send(NProto.R11091, { grid_id: id, eid: valid ? g.eid : 0, lottery_list: valid ? this.lotteryRewards() : [] }); return;
    }
    if (!valid || !g.lotteryOpened) { ctx.session.send(NProto.R11092, { res: 0, msg: '该抽奖未开启或已经完成', gain_pos: 0 }); return; }
    const gain = this.lotteryRewards()[randomInt(12)], next = structuredClone(save);
    next.grid[String(id)].isFin = 1; next.grid[String(id)].autoOpen = 0; this.openNeighbors(next, id);
    try { player.commitMutation(() => { player.set('adv', next); addItem(player, gain.item_bid, gain.num, 1); }); }
    catch { ctx.session.send(NProto.R11092, { res: 0, msg: '保存失败，请重试', gain_pos: 0 }); return; }
    ctx.session.send(NProto.R11092, { res: 1, msg: '', gain_pos: gain.pos });
    this.pushProgress(ctx, next);
  }

  /** 打开答题（`S11069 {grid_id}`）→ `R11069` 带题干与选项 */
  private onQuizOpen(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.currentSave(ctx);
    const id = Number(ctx.data.grid_id ?? 0);
    const g = save.grid[String(id)];
    if (!this.eventAvailable(save, g, EType.quiz)) {
      ctx.session.send(NProto.R11069, { grid_id: id, eid: 0, index: 0, correct: 0, desc: '', option1: '', option2: '', option3: '', option4: '', rule: '' }); return;
    }
    const next = structuredClone(save), quiz = next.grid[String(id)].quiz ??= { answered: 0, correct: 0, awaiting: false };
    quiz.awaiting = true;
    try { player.commitMutation(() => player.set('adv', next)); }
    catch {
      ctx.session.send(NProto.R11069, { grid_id: id, eid: 0, index: 0, correct: 0, desc: '', option1: '', option2: '', option3: '', option4: '', rule: '' });
      return;
    }
    const q = QUIZ_BANK[(save.layer + id + quiz.answered) % QUIZ_BANK.length];
    ctx.session.send(NProto.R11069, {
      grid_id: id,
      eid: g.eid,
      index: quiz.answered + 1,
      correct: quiz.correct,
      desc: q.q,
      option1: q.options[0],
      option2: q.options[1],
      option3: q.options[2] ?? '',
      option4: q.options[3] ?? '',
      rule: '{1,[{1000050,2}]},{2,[{1000050,4}]},{3,[{1000050,6}]}',
    });
  }

  /** 提交答案（`S11070 {grid_id, answer}`）→ `R11070` 带正确答案 */
  private onQuizAnswer(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.currentSave(ctx);
    const id = Number(ctx.data.grid_id ?? 0);
    const answer = Number(ctx.data.answer ?? 0);
    const g = save.grid[String(id)];
    if (!this.eventAvailable(save, g, EType.quiz) || !g.quiz?.awaiting || !Number.isInteger(answer) || answer < 1 || answer > 4) {
      ctx.session.send(NProto.R11070, { res: 0, msg: '请先打开未完成的答题事件', answer, real_answer: 0 });
      return;
    }
    const q = QUIZ_BANK[(save.layer + id + g.quiz.answered) % QUIZ_BANK.length];
    const right = answer === q.answer + 1; // 选项从 1 开始
    const next = structuredClone(save), grid = next.grid[String(id)], quiz = grid.quiz!;
    quiz.answered++; quiz.correct += right ? 1 : 0; quiz.awaiting = false;
    if (quiz.answered === 3) { grid.isFin = 1; grid.autoOpen = 0; this.openNeighbors(next, id); }
    try { player.commitMutation(() => { player.set('adv', next); if (quiz.answered === 3 && quiz.correct) addItem(player, 1000050, quiz.correct * 2, 1); }); }
    catch { ctx.session.send(NProto.R11070, { res: 0, msg: '保存失败，请重试', answer, real_answer: 0 }); return; }
    ctx.session.send(NProto.R11070, {
      res: 1,
      msg: '', answer,
      real_answer: q.answer + 1,
    });
    this.pushProgress(ctx, next);
  }

  /** 猜拳（`S11074 {grid_id, bet, guess}`）→ `R11074` 带对手结果 */
  private onRps(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = this.currentSave(ctx);
    const id = Number(ctx.data.grid_id ?? 0);
    const guess = Number(ctx.data.guess ?? 0);
    const bet = Number(ctx.data.bet);
    const g = save.grid[String(id)];
    if (!this.eventAvailable(save, g, EType.rps) || ![1, 2, 3, 4].includes(bet) || ![1, 2, 3].includes(guess)) {
      ctx.session.send(NProto.R11074, { res: 0, msg: '事件或下注参数不合法', bet, guess, tar_guess: 0 });
      return;
    }
    const tar = randomInt(1, 4), win = (guess - tar + 3) % 3 === 1;
    const amount = [50000, 200000, 50, 200][bet - 1], attr = bet < 3 ? RES_ATTR.coin : RES_ATTR.gold;
    const next = structuredClone(save); next.grid[String(id)].isFin = 1; next.grid[String(id)].autoOpen = 0; this.openNeighbors(next, id);
    try {
      player.commitMutation(() => {
        if (!costRes(player, attr, amount)) throw new Error('资源不足');
        // The native rule promises no loss: a non-winning roll returns the stake.
        addRes(player, attr, amount * (win ? 2 : 1)); player.set('adv', next);
      });
    } catch { ctx.session.send(NProto.R11074, { res: 0, msg: '资源不足或保存失败', bet, guess, tar_guess: 0 }); return; }
    ctx.session.send(NProto.R11074, { res: 1, msg: '', bet, guess, tar_guess: tar });
    this.pushProgress(ctx, next);
  }

  private onTalkOpen(ctx: GameContext): void {
    const save = this.currentSave(ctx), id = Number(ctx.data.grid_id), grid = save.grid[String(id)];
    ctx.session.send(NProto.R11072, { grid_id: id, list: this.eventAvailable(save, grid, EType.talk)
      ? [{ index: 1, desc: '接受赠礼', talk: '前路艰险，收下这些进阶丹再出发吧。', loss: 0 }] : [] });
  }

  private onTalkAnswer(ctx: GameContext): void {
    const player = ctx.session.player!, save = this.currentSave(ctx), id = Number(ctx.data.grid_id), grid = save.grid[String(id)];
    if (!this.eventAvailable(save, grid, EType.talk) || Number(ctx.data.index) !== 1) {
      ctx.session.send(NProto.R11073, { res: 0, msg: '该对话不可选择或已完成' }); return;
    }
    const next = structuredClone(save); next.grid[String(id)].isFin = 1; next.grid[String(id)].autoOpen = 0; this.openNeighbors(next, id);
    try { player.commitMutation(() => { player.set('adv', next); addItem(player, 1000050, 2, 1); }); }
    catch { ctx.session.send(NProto.R11073, { res: 0, msg: '保存失败，请重试' }); return; }
    ctx.session.send(NProto.R11073, { res: 1, msg: '' }); this.pushProgress(ctx, next);
  }

  /** 跳过战斗开关（`S11089 {is_skip}`） */
  private onSetSkip(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = structuredClone(this.currentSave(ctx));
    save.isSkip = Number(ctx.data.is_skip ?? 0) ? 1 : 0;
    try { player.commitMutation(() => player.set('adv', save)); }
    catch { ctx.session.send(NProto.R11089, { res: 0, msg: '保存失败，请重试' }); return; }
    ctx.session.send(NProto.R11089, { res: 1, msg: '' });
  }
}

/** 答题题库（官方题库在丢失的服务端数据里，这里给一组三国题） */
const QUIZ_BANK: { q: string; options: string[]; answer: number }[] = [
  { q: '「三顾茅庐」中刘备请出的是谁？', options: ['诸葛亮', '庞统', '司马懿', '周瑜'], answer: 0 },
  { q: '赤壁之战中，孙刘联军的主要指挥者是？', options: ['周瑜', '曹操', '关羽', '张辽'], answer: 0 },
  { q: '「过五关斩六将」说的是哪位武将？', options: ['关羽', '张飞', '赵云', '马超'], answer: 0 },
  { q: '三国中「卧龙」指的是？', options: ['诸葛亮', '庞统', '司马徽', '徐庶'], answer: 0 },
  { q: '「凤雏」指的是谁？', options: ['庞统', '诸葛亮', '郭嘉', '荀彧'], answer: 0 },
  { q: '曹操的「挟天子以令诸侯」挟的是哪位皇帝？', options: ['汉献帝', '汉灵帝', '汉少帝', '汉桓帝'], answer: 0 },
  { q: '「七擒七纵」说的是谁？', options: ['诸葛亮', '司马懿', '陆逊', '姜维'], answer: 0 },
  { q: '长坂坡一声吼退曹军的是？', options: ['张飞', '关羽', '赵云', '许褚'], answer: 0 },
];
