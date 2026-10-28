/**
 * 个人空间 / 换装（协议段 122xx）—— 点头像弹出的那个面板：
 *   头像 / 头像框 / 展示形象 / 称号 / 聊天气泡
 *
 * 面板数据通常是 `xx1`；具体穿戴操作须按原客户端按钮核对。
 *
 *   12211/12212/12213   称号      title
 *   12221/12222/12223   头像框    image_frame_data（25 条），原更换按钮发12223
 *   12231/12232         头像      image_data（132 条）
 *   12241/12242         展示形象  figure_data（130 条）
 *   12251/12252/12253   聊天气泡  bubble_data（43 条）
 *
 * 配置里**没有 loss**（解锁不花道具），靠条件：
 *   `cond1`/`cond2` 是条件组（`{0:{type,label,target_value}, …}` 或空串）
 *   头像/展示形象返回 `cond1:int8 cond2:int8` = **条件满足数**（客户端用它判断能否点"更换"）
 *
 * ★ 穿戴/解锁都持久化在角色模块 `looks` 里，其他玩家的头像/头像框也读这里
 *   （战斗结算、聊天、排行榜都会展示）。
 */
import type { GameContext, GameModule, ModuleRegistrar, ConditionRow } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { getHeroes } from './hero.ts';
import { pushRoleData, pushLooks } from './role.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
/** ★ 头像框「累计充值N元获得」的自动解锁要读累计充值（与充值面板同源） */
import { getRes } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import { getRechargeSave } from './recharge.ts';

/** 五类外观 */
export const LOOK_KIND = { title: 'title', frame: 'frame', head: 'head', figure: 'figure', bubble: 'bubble' } as const;
export type LookKind = (typeof LOOK_KIND)[keyof typeof LOOK_KIND];

export interface LookSave {
  /** 当前穿戴 */
  cur: Record<string, number>;
  /** 已解锁（永久） */
  owned: Record<string, number[]>;
  /** 限时解锁：id -> 到期时间戳（`time>0` 的外观用） */
  expire: Record<string, Record<string, number>>;
}

export function getLookSave(player: Player): LookSave {
  const save = player.get<LookSave>('look', () => ({
    cur: {
      title: 0,
      frame: 10000000, // image_frame_data 首个（初出茅庐，初始赠送）
      /**
       * ★ 头像必须给默认值！主界面 `MainUpUi.updateHeadInfo` 是
       *   `getLookInfoByType(lookType.head)` → `getHeadConfigById(val)` → `headSlot.updateData(cfg)`，
       *   而 `HeadSlot.itemClick` 里是 `if (this.click && this.m_headData) {...}`。
       *   val=0 → 查不到配置 → `m_headData` 永远是 undefined → **点头像完全没反应**。
       *   100001 = image_data 首条（司马懿，无条件解锁）。
       */
      head: 100001,
      figure: 0,
      bubble: 20000001, // bubble_data 首个（初出茅庐，初始赠送）
    },
    owned: { title: [], frame: [10000000], head: [100001], figure: [], bubble: [20000001] },
    expire: { title: {}, frame: {}, head: {}, figure: {}, bubble: {} },
  }));
  return save;
}

/**
 * 补默认外观（给老存档做迁移）。
 * ★ 主界面头像必须有一个**存在的头像 id**，否则 `m_headData` 为空 → 点头像没反应。
 *   老存档里 head=0，所以这里强制补上。
 *
 * ★★ 同时做**字段规范化**：`player.get(key, factory)` 的默认值工厂**只在首次创建存档时执行**，
 *    老存档（或别的代码路径写过的存档）可能缺 `expire` / `owned` / `cur` 中的某些键，
 *    直接 `save.expire.frame` 会抛 `Cannot read properties of undefined`
 *    （实测 12221/12251 就是这样 500 的 —— 全协议审计抓到的）。
 */
export function ensureLooks(player: Player): void {
  const save = getLookSave(player);
  let changed = false;
  /** 字段兜底（顺序很重要：先保证容器存在，再补里面的键） */
  if (!save.cur || typeof save.cur !== 'object') {
    save.cur = {};
    changed = true;
  }
  if (!save.owned || typeof save.owned !== 'object') {
    save.owned = {};
    changed = true;
  }
  if (!save.expire || typeof save.expire !== 'object') {
    save.expire = {};
    changed = true;
  }
  for (const kind of Object.values(LOOK_KIND)) {
    if (save.expire[kind] === undefined) {
      save.expire[kind] = {};
      changed = true;
    }
    if (!Array.isArray(save.owned[kind])) {
      save.owned[kind] = [];
      changed = true;
    }
  }
  if (!save.cur.head) {
    save.cur.head = 100001;
    save.owned.head = [...new Set([...(save.owned.head ?? []), 100001])];
    changed = true;
  }
  if (!save.cur.frame) {
    save.cur.frame = 10000000;
    changed = true;
  }
  if (!save.cur.bubble) {
    save.cur.bubble = 20000001;
    changed = true;
  }
  if (changed) player.markDirty('look');
}

/**
 * ★★ 安全读取某个外观的到期时间戳。
 *
 *   `player.get(key, factory)` 的默认值工厂**只在首次创建存档时执行** ——
 *   老存档缺 `expire` / 缺 `expire[kind]` 都会让 `save.expire.frame` 抛
 *   `Cannot read properties of undefined`（全协议审计抓到 12221/12251 就是这么崩的）。
 *   所有读到期时间的地方都走这个函数，就不会再漏。
 */
function expOf(save: LookSave, kind: LookKind, id: number): number {
  const bucket = save.expire?.[kind];
  return bucket ? Number(bucket[String(id)] ?? 0) : 0;
}

/** 每个页签的配置表映射 */
const TABLES: Record<LookKind, { table: string; sheet: string; hasCond: boolean; hasTime: boolean }> = {
  title: { table: 'designation_data', sheet: '1', hasCond: false, hasTime: true },
  frame: { table: 'image_frame_data', sheet: '1', hasCond: false, hasTime: true },
  head: { table: 'image_data', sheet: '1', hasCond: true, hasTime: false },
  figure: { table: 'figure_data', sheet: '1', hasCond: true, hasTime: false },
  bubble: { table: 'bubble_data', sheet: '1', hasCond: false, hasTime: true },
};

interface LookRow {
  id: number;
  name?: string;
  time?: number;
  cond1?: unknown;
  cond2?: unknown;
  [k: string]: unknown;
}

export class LookModule implements GameModule {
  readonly name = 'look';

  /**
   * ★ 必须在**角色数据下发之前**把外观存档初始化出来：
   *   `12011.looks` 由 role 模块组装（`buildLooks`），如果这时 look 存档还不存在，
   *   头像框/气泡就会发 0（客户端显示"无外观"），而初始赠送的 10000000 / 20000001 丢失。
   *   模块注册顺序里 look 在 role 之后，所以这里用 once 提前建好。
   */
  private static initialized = new Set<number>();

  static ensureDefaults(player: Player): void {
    const key = player.rid;
    if (LookModule.initialized.has(key)) return;
    LookModule.initialized.add(key);
    getLookSave(player); // 触发默认值写入（首次调用即建）
  }

  register(reg: ModuleRegistrar): void {
    registerSystemPush('look', (session) => this.pushAll(qctx(session)));
    // ★ 称号（12211/12212/12213）由 `title.ts` 负责，这里不要重复注册，否则抢同一段协议
    // 面板数据
    reg.on(NProto.S12221, (ctx) => this.pushFrame(ctx));
    reg.on(NProto.S12231, (ctx) => this.pushHead(ctx));
    reg.on(NProto.S12241, (ctx) => this.pushFigure(ctx));
    reg.on(NProto.S12251, (ctx) => this.pushBubble(ctx));
    // 更换
    reg.on(NProto.S12222, (ctx) => this.onWear(ctx, 'frame', NProto.R12222));
    reg.on(NProto.S12232, (ctx) => this.onWear(ctx, 'head', NProto.R12232));
    reg.on(NProto.S12242, (ctx) => this.onWear(ctx, 'figure', NProto.R12242));
    // 原 changeBorderHeadBtn 发12223，客户端回包处理器也将它标为唯一使用中。
    // 与12222共用已验证的条件、原子解锁/穿戴及提交后资料同步。
    reg.on(NProto.S12223, (ctx) => this.onWear(ctx, 'frame', NProto.R12223));
    // 气泡入口另行核验，保留现有语义。
    reg.on(NProto.S12253, (ctx) => this.onUnlock(ctx, 'bubble', NProto.R12253));
  }

  private rows(ctx: GameContext, kind: LookKind): LookRow[] {
    const t = TABLES[kind];
    const data = ctx.world.deps.data as GameData;
    if (!data.sheet(t.table, t.sheet)) return [];
    return data.records<LookRow>(t.table, t.sheet);
  }

  /**
   * 条件满足数（客户端拿这个判断"更换"按钮是否可点）。
   * `cond` 形如 `{0:{type:'cond',label:'lev',target_value:'30'}, 1:{…}}`，空串表示无条件满足。
   */
  private condMet(ctx: GameContext, cond: unknown): number {
    if (cond === undefined || cond === null || cond === '') return 1; // 无条件 → 已达成
    const player = ctx.session.player;
    if (!player) return 0;
    if (Array.isArray(cond)) {
      let met = 0;
      for (const c of cond) met += this.oneCond(ctx, c as ConditionRow) ? 1 : 0;
      return met;
    }
    let total = 0;
    let met = 0;
    for (const c of Object.values(cond as Record<string, ConditionRow>)) {
      if (!c || typeof c !== 'object') continue;
      total++;
      if (this.oneCond(ctx, c)) met++;
    }
    return total === 0 ? 1 : met;
  }

  private oneCond(ctx: GameContext, c: ConditionRow): boolean {
    const player = ctx.session.player;
    if (!player) return false;
    const label = String(c.label ?? '');
    const need = Number(c.target_value ?? 0);
    switch (label) {
      case 'lev':
        return player.row.lev >= need;
      case 'active_hero': {
        // target 或 target_value 指定武将 base_id
        const base = Number((c as { target?: unknown }).target ?? need);
        return getHeroes(player).heroes.some((h) => Number(h.base_id) === base);
      }
      case 'hero_guide': {
        const base = Number((c as { target?: unknown }).target ?? 0);
        return base === 0 || getHeroes(player).heroes.some((h) => Number(h.base_id) === base);
      }
      case 'vip_lev':
        return Number(player.row.vip_lev ?? 0) >= need;
      case 'fc':
        return false; // 战力类条件由 role 模块的成就体系统一处理，这里先不判
      case 'stage': {
        const hang = player.get<{ cur_id?: number }>('hangup', () => ({}));
        return Number(hang.cur_id ?? 0) >= need;
      }
      default:
        return false;
    }
  }

  /** 是否已解锁（永久或限时未过期） */
  private isOwned(save: LookSave, kind: LookKind, id: number): boolean {
    if ((save.owned[kind] ?? []).includes(id)) return true;
    const exp = save.expire[kind]?.[String(id)] ?? 0;
    return exp > Math.floor(Date.now() / 1000);
  }

  /** 尝试解锁（时限类写入 expire） */
  /**
   * ★★★ **这个外观当前"够不够条件解锁"**（`S12222` 穿戴 / `S12223` 解锁 都要用）。
   *
   * ## 为什么必须加这个（用户实测 bug）
   *
   * 用户报：「头像框充值金额不足为什么还可以戴着呢？应该是显示灰色的才对呀」。
   *
   * `tryUnlock` 只看 `cond1/cond2` 两个字段，而 **`image_frame_data#1` 根本没有这两个字段**
   * → 条件判定恒为"满足" → **点任意头像框都无条件发放**（`S12223` 走的就是这条路）。
   *
   * ## 头像框的真实条件是文案里的「累计充值N元」
   *
   * ⚠️ 注意 **`show` 字段不是充值门槛**（那是"展示门槛"），两者数值完全不同：
   * | id | 名字 | `show` | `desc` 里的真实要求 |
   * |---|---|---|---|
   * | 10000001 | 略显峥嵘 | 0 | **10 元** |
   * | 10000004 | 成王封侯 | **100** | **600 元** |
   * | 10000007 | 四海君王 | **1000** | **8000 元** |
   *
   * 所以和自动解锁（`autoUnlockFrames`）用**同一套解析**：从 `desc` 抓 `累计充值(\d+)元`。
   * 解析不出数字的（如 `初出茅庐` 的"初始赠送"）视为**无门槛**（返回 0）。
   *
   * @returns 需要的最小累计充值额；`0` 表示无门槛
   */
  private frameRechargeNeed(row: LookRow): number {
    const m = /累计充值(\d+)元/.exec(String(row.desc ?? ''));
    return m ? Number(m[1]) : 0;
  }

  /** 当前累计充值（`money` 与 `total_yuan` 取大，与自动解锁保持一致） */
  private rechargeTotal(ctx: GameContext): number {
    const player = ctx.session.player;
    if (!player) return 0;
    return Math.max(getRes(player, RES_ATTR.money), Number(getRechargeSave(player).total_yuan ?? 0));
  }

  /**
   * 这个外观**够不够条件**（够 → 可以解锁 / 可以穿戴）。
   *
   * 规则：
   * - **头像框**（`frame`）：`desc` 里的「累计充值N元」门槛
   * - 其余外观：仍走 `cond1/cond2`（由调用方判断）
   */
  private frameAllowed(ctx: GameContext, row: LookRow): boolean {
    return this.rechargeTotal(ctx) >= this.frameRechargeNeed(row);
  }

  private tryUnlock(ctx: GameContext, kind: LookKind, row: LookRow, notify = true): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getLookSave(player);
    const id = Number(row.id);
    const secs = Number(row.time ?? 0);
    if (secs > 0) {
      save.expire[kind] = save.expire[kind] ?? {};
      const now = Math.floor(Date.now() / 1000);
      const base = Math.max(now, save.expire[kind][String(id)] ?? now);
      save.expire[kind][String(id)] = base + secs;
    } else if (!(save.owned[kind] ?? []).includes(id)) {
      save.owned[kind] = save.owned[kind] ?? [];
      save.owned[kind].push(id);
    }
    player.markDirty('look');
    if (notify) player.afterCommit(() => markSystemDirty(player, 'look'));
  }

  /** 通用下发：`arr` 结构由 kind 决定 */
  private pushArr(ctx: GameContext, kind: LookKind): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getLookSave(player);
    const now = Math.floor(Date.now() / 1000);
    const list = this.rows(ctx, kind).map((row) => {
      const id = Number(row.id);
      const owned = this.isOwned(save, kind, id);
      const exp = save.expire[kind]?.[String(id)] ?? 0;
      switch (kind) {
        case 'head':
        case 'figure':
          return {
            id,
            cond1: this.condMet(ctx, row.cond1),
            cond2: this.condMet(ctx, row.cond2),
          };
        case 'bubble':
          return { id, time: owned ? (exp > now ? exp - now : 0) : 0 };
        default:
          return { id, time: owned ? (exp > now ? exp - now : 0) : 0, state: owned ? 1 : 0 };
      }
    });
    void list;
  }

  pushTitle(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getLookSave(player);
    const now = Math.floor(Date.now() / 1000);
    ctx.session.send(NProto.R12211, {
      arr: this.rows(ctx, 'title').map((row) => {
        const id = Number(row.id);
        const owned = this.isOwned(save, 'title', id);
        const exp = expOf(save, 'title', id);
        return { id, time: owned && exp > now ? exp - now : 0, state: owned ? 1 : 0 };
      }),
    });
  }

  pushFrame(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getLookSave(player);
    const now = Math.floor(Date.now() / 1000);
    /**
     * ★★ **头像框的解锁条件是「累计充值N元」—— 补上自动解锁。**
     *
     * `image_frame_data#1` 的 25 行里，前 13 个（`10000000`~`10000012`）的
     * `desc` 写的是「激活条件：累计充值N元获得」：
     * `0 / 10 / 100 / 300 / 600 / 1000 / 3000 / 8000 / 15000 / 30000 / 50000 / 100000 / 200000`
     *
     * 而 `image_frame_data` 的规则是 `hasCond: false`（没有 `cond1/cond2` 字段），
     * 所以**服务端原来从来没做这个自动解锁** —— 玩家充了钱，头像框还是锁的，
     * 只能靠活动发放（`tryUnlock`）。
     *
     * 阈值直接从 `desc` 里解析，**不硬编码**（改配置就跟着变）。
     */
    const money = Math.max(getRes(player, RES_ATTR.money), Number(getRechargeSave(player).total_yuan ?? 0));
    let unlocked = false;
    for (const row of this.rows(ctx, 'frame')) {
      const id = Number(row.id);
      if (this.isOwned(save, 'frame', id)) continue;
      /** 只处理「累计充值N元获得」这一类 */
      const m = /累计充值(\d+)元/.exec(String(row.desc ?? ''));
      if (!m) continue;
      const need = Number(m[1]);
      if (need >= 0 && money >= need) {
        (save.owned.frame ??= []).push(id);
        unlocked = true;
      }
    }
    if (unlocked) {
      player.markDirty('look');
      markSystemDirty(player, 'look');
    }
    /**
     * ★★ **`state` 是"当前是否使用中"，不是"是否拥有"。**
     *
     * 用户反馈：头像框列表里**好几个同时显示「使用中」**。
     *
     * 客户端自己的处理器把语义写得很明确（`scmd12222Handler` / `scmd12223Handler`）：
     * ```js
     * for (…arr…) { var s = e.arr[i]; s.id == t.id ? s.state = 1 : s.state = 0 }
     * ```
     * 戴上/解锁后会把**其它所有项的 `state` 清 0** —— 即 `state` 全程只有一个 `1`。
     *
     * 原来这里给 `owned ? 1 : 0` → 所有已拥有的头像框都标"使用中"。
     * 正确做法：**只有 `cur.frame` 那一项是 1**。
     *
     * （`R12221` 协议里**没有 `cur_id`** —— 和头像 `12231`/形象 `12241` 不同，
     *   所以"哪个在用"只能靠 `state` 表达，这一点别想当然。）
     */
    const curFrame = Number(save.cur.frame ?? 0);
    ctx.session.send(NProto.R12221, {
      arr: this.rows(ctx, 'frame').map((row) => {
        const id = Number(row.id);
        const owned = this.isOwned(save, 'frame', id);
        const exp = expOf(save, 'frame', id);
        return { id, time: owned && exp > now ? exp - now : 0, state: id === curFrame ? 1 : 0 };
      }),
    });
  }

  pushHead(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getLookSave(player);
    ctx.session.send(NProto.R12231, {
      cur_id: save.cur.head ?? 0,
      arr: this.rows(ctx, 'head').map((row) => ({
        id: Number(row.id),
        cond1: this.condMet(ctx, row.cond1),
        cond2: this.condMet(ctx, row.cond2),
      })),
    });
  }

  pushFigure(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getLookSave(player);
    ctx.session.send(NProto.R12241, {
      cur_id: save.cur.figure ?? 0,
      arr: this.rows(ctx, 'figure').map((row) => ({
        id: Number(row.id),
        cond1: this.condMet(ctx, row.cond1),
        cond2: this.condMet(ctx, row.cond2),
      })),
    });
  }

  pushBubble(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getLookSave(player);
    const now = Math.floor(Date.now() / 1000);
    ctx.session.send(NProto.R12251, {
      wear_id: save.cur.bubble ?? 0,
      arr: this.rows(ctx, 'bubble').map((row) => {
        const id = Number(row.id);
        const owned = this.isOwned(save, 'bubble', id);
        const exp = expOf(save, 'bubble', id);
        return { id, time: owned && exp > now ? exp - now : 0 };
      }),
    });
  }

  /** Validate a detached projection, then persist unlock and wear before acknowledging success. */
  private onWear(ctx: GameContext, kind: LookKind, reply: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id) || 0;
    const fail = (msg: string): void => ctx.session.send(reply, { res: 0, msg, id });
    const row = this.rows(ctx, kind).find(r => Number(r.id) === id);
    if (!row) return fail('外观不存在');
    const view = previewPlayer(player), session = Object.create(ctx.session);
    session.player = view;
    session.send = (cmd: number, value: Record<string, unknown>) => ctx.session.send(cmd, value);
    const projected = { ...ctx, session };
    ensureLooks(view);
    const save = getLookSave(view);
    if (kind === 'head' || kind === 'figure') {
      if (!(this.condMet(projected, row.cond1) > 0 && this.condMet(projected, row.cond2) > 0)) return fail('未满足解锁条件');
    } else if (kind === 'frame') {
      if (!this.frameAllowed(projected, row)) return fail('累计充值满 ' + this.frameRechargeNeed(row) + ' 元才能使用该头像框（当前 ' + this.rechargeTotal(projected) + ' 元）');
    } else if (!this.isOwned(save, kind, id)) return fail('尚未解锁');
    try {
      player.commitMutation(() => {
        ensureLooks(player);
        const actual = getLookSave(player);
        if (kind === 'head' || kind === 'figure' || (kind === 'frame' && !this.isOwned(actual, kind, id))) this.tryUnlock(ctx, kind, row, false);
        actual.cur[kind] = id;
        player.markDirty('look');
      });
    } catch (error) {
      ctx.world.log.error('外观穿戴保存失败 rid=' + player.rid + ': ' + String(error));
      return fail('外观保存失败，请重试');
    }
    ctx.session.send(reply, { res: 1, msg: '', id });
    // Derived response defaults belong only to this detached read, never a second unsaved mutation.
    session.player = previewPlayer(player);
    this.pushKind(projected, kind);
    pushLooks(session);
    pushRoleData(session);
    ctx.world.invalidateRank();
    ctx.world.notifyRoleProfileChanged(player.rid);
    ctx.world.log.info('外观更换 rid=' + player.rid + ' ' + kind + '=' + id);
  }

  /** 解锁（时限类外观） */
  private onUnlock(ctx: GameContext, kind: LookKind, reply: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id) || 0;
    const row = this.rows(ctx, kind).find((r) => Number(r.id) === id);
    if (!row) {
      ctx.session.send(reply, { res: 0, msg: '外观不存在', id });
      return;
    }
    /**
     * ★★★ **头像框必须先满足「累计充值N元」才能解锁**（2026-10 修）。
     *
     * 用户报：「头像框充值金额不足为什么还可以戴着呢？应该是显示灰色的才对呀」。
     * 根因：`tryUnlock` 只看 `cond1/cond2`，而头像框配置**没有这两个字段**
     * → 条件恒满足 → **点任意框都无条件发放**（`S12223` 走的就是这条）。
     */
    if (kind === 'frame' && !this.frameAllowed(ctx, row)) {
      const need = this.frameRechargeNeed(row);
      ctx.session.send(reply, {
        res: 0,
        msg: `累计充值满 ${need} 元才能激活该头像框（当前 ${this.rechargeTotal(ctx)} 元）`,
        id,
      });
      return;
    }
    this.tryUnlock(ctx, kind, row);
    ctx.session.send(reply, { res: 1, msg: '', id });
    ctx.world.log.info(`外观解锁 rid=${player.rid} ${kind}=${id}`);
    this.pushAll(ctx);
  }

  /** 12252 是"解锁气泡"（协议表里只有 R 没有 S，客户端用来同步） */
  private onUnlockBubble(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id) || 0;
    const row = this.rows(ctx, 'bubble').find((r) => Number(r.id) === id);
    if (row) this.tryUnlock(ctx, 'bubble', row);
    const save = getLookSave(player);
    const now = Math.floor(Date.now() / 1000);
    const exp = expOf(save, 'bubble', id);
    ctx.session.send(NProto.R12252, { id, time: exp > now ? exp - now : 0 });
    this.pushBubble(ctx);
  }

  /** 全部页签刷新（穿戴后保持各页签一致） */
  pushAll(ctx: GameContext): void {
    this.pushTitle(ctx);
    this.pushFrame(ctx);
    this.pushHead(ctx);
    this.pushFigure(ctx);
    this.pushBubble(ctx);
  }

  /** 只刷新一个页签 */
  pushKind(ctx: GameContext, kind: LookKind): void {
    switch (kind) {
      case 'title': this.pushTitle(ctx); break;
      case 'frame': this.pushFrame(ctx); break;
      case 'head': this.pushHead(ctx); break;
      case 'figure': this.pushFigure(ctx); break;
      case 'bubble': this.pushBubble(ctx); break;
    }
  }

  /**
   * ★ 进场时**不要**推全部外观列表：头像 132 + 展示形象 130 + 气泡 43 + 头像框 25 + 称号 117
   *   ≈ 447 条消息会瞬间超网关的发包频率上限（60/s），被大量丢帧
   *   （实测日志里刷满 "发包过快，丢弃该帧"）。
   *   客户端打开面板时会自己请求对应页签（`send12231/12221/12241/12211/12251`），
   *   所以进场只推"当前穿戴"（随 12011 的 looks 下发）就够了。
   */
  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ensureLooks(player); // 老存档补默认头像（否则主界面头像点不动）
    pushLooks(ctx.session);
  }
}
