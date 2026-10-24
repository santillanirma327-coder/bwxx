/**
 * ★★★ **将星录 / 神器协阵**（客户端 `SbCtrl`，协议段 **`20800 ~ 20807`**，配置 `hero_soul_book_data`）
 * —— 2026-10-10 新增。
 *
 * ## 一、用户报的现象与根因（这是本次修复的**唯一直接原因**）
 *
 * 用户截图：「**本章阵图值 0/undefined**」×3（司 / 豫 / 兖）。
 * 客户端 `SbCtrl.gMainDt()`（`main.min@1160655`）：
 * ```js
 * var i = this.m_curModel.gInfoCfg();          // hero_soul_book_data#groupInfo（4 组）
 * for (var r in i) {
 *   var o = i[r], a = {}; a.group_id = n; a.cValue = 0;
 *   for (var l = 0; l < t.group_list.length; l++) {   // ← t = R20800
 *     var h = t.group_list[l];
 *     if (h.group_id == n) { a.cValue = h.soul_book_value; a.tValue = o.group_num }
 *   }                                                  // ↑ 分母在这里才赋值！
 * }
 * ```
 * ⇒ 我们**整段 `208xx` 没实现** ⇒ 网关兜底 `group_list: []` ⇒ 那个 `for` **一次都不进**
 *   ⇒ `tValue` **永远是 `undefined`**、`cValue` 停在 `0`
 *   ⇒ 界面就是「**0/undefined**」（分母不是服务端给的，是配置里的 `group_num`，
 *     但它**只在 `group_list` 命中该组时**才被读出来）。
 *
 * ★ 所以修法不是"补个分母"，而是**把 `group_list` 发全**（4 个组都要在）。
 *
 * ## 二、协议（逐字段对着 `recv.json` + 客户端 `rd2080x` 读的）
 *
 * | 协议 | C→S | S→C | 客户端做什么 |
 * |---|---|---|---|
 * | `20800` | 空 | `group_list[{group_id, soul_book_value, attr_list[{key,value}], soul_list[{soul_id,star}], skill_list[{skill_id,step}], collection_list[{soul_id}]}], attr_list[]` | 主面板（`rd20800` 存起来 + 查红点）|
 * | `20801` | 空 | 同上 | **增量**：客户端把每个组的字段**并进** `scmd20800`（`ud20800Dt`）|
 * | `20802` | `{group_id, soul_id}` | `{group_id, soul_id, res, msg}` | 将星**升星** |
 * | `20803` | `{group_id, soul_id}` | 同上 | 将星（降/重置单颗）—— ⏳ 未实现，明确回失败 |
 * | `20804` | `{group_id, skill_id}` | `{res, msg}` | 阵法技能**升级** |
 * | `20805` | `{group_id, skill_id}` | `{res, msg}` | 技能（降级）—— ⏳ 未实现，明确回失败 |
 * | `20806` | `{group_id}` | `{res, msg}` | **阵图重置**（100% 返还，**3 天冷却**）|
 * | `20807` | `{group_id, soul_id, type}` | `{group_id, soul_id, type, res, msg}` | 另一类升星 —— ⏳ 未实现，明确回失败 |
 *
 * ## 三、数值（**全部来自 `hero_soul_book_data`**）
 *
 * | 项 | 出处 / 实测值 |
 * |---|---|
 * | 4 个阵图（章）与**上限**（= 界面分母）| `#groupInfo.group_num`：组1 大乱初起 **1048** / 组2 群雄割据 **1055** / 组3 三分天下 **1147** / 组4 赤壁激战 **1248** |
 * | 每个将星 5 星档（star 0~4），每档 `soul_value` 与属性 | `#starInfo`（470 个 id × 5 档；`soul_value` 取值 1~5）|
 * | 将星升星花费 = 该档 `return`（本作一向"返还=花费"对称）| `#starInfo[].return`（id=1：`3103010 × (star+1)`）|
 * | 阵法技能 8 个 × 4 阶，每阶 `soul_value` + 花费 | `#skillInfo`（技能1：30/120/270/450，`8001003 × step`）|
 * | 羁绊（集齐一组将星激活）| `#cbInfo`（470 条，`step_max`/`group_id`/`loss`）|
 * | 开启等级 **95**、重置冷却 **3 天** | `#constInfo.open_level = 95` / `reset_soul_cd = 3` |
 * | 「阵图值」这个叫法的出处 | `language.json:12100 = "阵图值"`；`12101` = 重置说明（100% 返还 + 3 天冷却）|
 *
 * ## 四、`soul_book_value`（阵图值）怎么算
 *
 * = **该组已激活将星的 `soul_value` 之和 + 已升技能各阶 `soul_value` 之和**（都按当前档位取值）。
 * 这样它在 0 ~ `group_num` 之间单调增长，正好当进度条的分子。
 * （配置里没有反过来给"每个将星贡献多少"的公式，这是本文件的口径，写在这里备查。）
 *
 * ## 五、⏳ 未实现的三条（**明确回失败、不静默**）
 *
 * `20803`（单颗将星降/重置）、`20805`（技能降级）、`20807`（另一类升星）——
 * 客户端对这三条只判 `res == 0` 就弹 `msg` ⇒ 回「暂未开放」即可，
 * **绝不静默**（本项目反复踩过"点了没反应"的坑）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { countItem, notifyBagChange, removeItem } from '../services/item.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { pushRoleData } from './role.ts';

/** 一颗将星的存档：soul_id -> 星级 */
type SoulStars = Record<string, number>;
/** 一个技能的存档：skill_id -> 阶数 */
type SkillSteps = Record<string, number>;

interface SoulBookSave {
  /** `group_id -> { souls, skills }` */
  groups: Record<string, { souls: SoulStars; skills: SkillSteps }>;
  /** `group_id -> 上次重置时间戳`（冷却 `reset_soul_cd` 天）*/
  resetAt: Record<string, number>;
  /** 已领过的羁绊（`cbInfo.id`）*/
  collections: number[];
}

interface Row {
  [k: string]: unknown;
}

const DAY = 86400;

export class SoulBookModule implements GameModule {
  readonly name = 'soulBook';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S20800, (ctx) => this.onPanel(ctx));
    /**
     * ⚠️ **不注册 `S20801`**（2026-10-10 被项目自带的 `_checkBogusRegs.cjs` 当场抓到）：
     * `send.json` 里**没有 `20801`** ⇒ 客户端**从来不发**它，它只是**服务端推送**用的
     * （客户端 `rd20801` 的作用是"把增量并进 `scmd20800`" ✓）。
     * 注册一个永远收不到的东西 = 死代码。以后要做增量推送，直接
     * `ctx.session.send(NProto.R20801, …)` 即可，**不需要 handler**。
     */
    reg.on(NProto.S20802, (ctx) => this.onStarUp(ctx));
    reg.on(NProto.S20804, (ctx) => this.onSkillUp(ctx));
    reg.on(NProto.S20806, (ctx) => this.onReset(ctx));
    /** ⏳ 这三条暂未开放 —— **明确回失败**，不静默（客户端只判 `res==0` 弹 `msg`）*/
    reg.on(NProto.S20803, (ctx) =>
      ctx.session.send(NProto.R20803, {
        group_id: Number(ctx.data.group_id ?? 0),
        soul_id: Number(ctx.data.soul_id ?? 0),
        res: 0,
        msg: '将星降星暂未开放',
      })
    );
    reg.on(NProto.S20805, (ctx) =>
      ctx.session.send(NProto.R20805, { res: 0, msg: '技能降级暂未开放' })
    );
    reg.on(NProto.S20807, (ctx) =>
      ctx.session.send(NProto.R20807, {
        group_id: Number(ctx.data.group_id ?? 0),
        soul_id: Number(ctx.data.soul_id ?? 0),
        type: Number(ctx.data.type ?? 0),
        res: 0,
        msg: '该玩法暂未开放',
      })
    );
  }

  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    if (player.lev < this.openLevel(ctx)) return;
    /** 进场直接推面板（客户端 `reqDataBeforeEnter` 也会发 `S20800`，两处都行）*/
    this.pushPanel(ctx);
  }

  /* ============================ 配置读取 ============================ */

  private sheet(ctx: GameContext, name: string): Row[] {
    return ctx.world.deps.data.records<Row>('hero_soul_book_data', name);
  }

  /**
   * `#constInfo` 的键名就是配置里那一列（`open_level` / `reset_soul_cd` …），值是 `{val}`。
   * ⚠️ 别用 `records()`（它只给行内容、**丢了键名**）—— 直接取 sheet 对象。
   */
  private constVal(ctx: GameContext, key: string, fallback: number): number {
    const raw = (ctx.world.deps.data.sheet<Record<string, unknown>>('hero_soul_book_data', 'constInfo') ?? {}) as Record<
      string,
      { val?: unknown }
    >;
    const v = Number(raw[key]?.val);
    return Number.isFinite(v) ? v : fallback;
  }

  private openLevel(ctx: GameContext): number {
    return this.constVal(ctx, 'open_level', 95);
  }

  private resetCdDays(ctx: GameContext): number {
    return Math.max(1, this.constVal(ctx, 'reset_soul_cd', 3));
  }

  /* ============================ 存档 ============================ */

  private save(player: Player): SoulBookSave {
    const s = player.get<SoulBookSave>('soulBook', () => ({ groups: {}, resetAt: {}, collections: [] }));
    s.groups ??= {};
    s.resetAt ??= {};
    s.collections ??= [];
    return s;
  }

  private groupSave(player: Player, groupId: number): { souls: SoulStars; skills: SkillSteps } {
    const s = this.save(player);
    const key = String(groupId);
    s.groups[key] ??= { souls: {}, skills: {} };
    s.groups[key]!.souls ??= {};
    s.groups[key]!.skills ??= {};
    return s.groups[key]!;
  }

  /* ============================ 阵图值 / 属性 ============================ */

  private starRows(ctx: GameContext): Row[] {
    return this.sheet(ctx, 'starInfo');
  }

  private skillRows(ctx: GameContext): Row[] {
    return this.sheet(ctx, 'skillInfo');
  }

  /** 某颗将星在当前星级下的 `soul_value`（没练返回 0 —— `star` 从 0 开始，0 星也是 1 点）*/
  private soulValue(ctx: GameContext, soulId: number, star: number): number {
    const row = this.starRows(ctx).find((r) => Number(r.id) === soulId && Number(r.star) === star);
    return Math.max(0, Number(row?.soul_value ?? 0));
  }

  private skillValue(ctx: GameContext, skillId: number, step: number): number {
    if (step <= 0) return 0;
    const row = this.skillRows(ctx).find((r) => Number(r.skill_id) === skillId && Number(r.step) === step);
    return Math.max(0, Number(row?.soul_value ?? 0));
  }

  /** 该组当前阵图值（见文件头 §四）*/
  private groupValue(ctx: GameContext, player: Player, groupId: number): number {
    const g = this.groupSave(player, groupId);
    let sum = 0;
    for (const [sid, star] of Object.entries(g.souls)) sum += this.soulValue(ctx, Number(sid), Number(star));
    for (const [kid, step] of Object.entries(g.skills)) sum += this.skillValue(ctx, Number(kid), Number(step));
    return sum;
  }

  /** 该组的总属性（把已激活将星/技能的 attr 累加）*/
  private groupAttrs(ctx: GameContext, player: Player, groupId: number): { key: number; value: number }[] {
    const g = this.groupSave(player, groupId);
    const acc = new Map<number, number>();
    const add = (attr: unknown): void => {
      for (const [k, v] of Object.entries((attr ?? {}) as Record<string, unknown>)) {
        const key = Number(k);
        const val = Number(v);
        if (!Number.isFinite(key) || !Number.isFinite(val)) continue;
        acc.set(key, (acc.get(key) ?? 0) + val);
      }
    };
    for (const [sid, star] of Object.entries(g.souls)) {
      const row = this.starRows(ctx).find((r) => Number(r.id) === Number(sid) && Number(r.star) === Number(star));
      add(row?.attr);
    }
    for (const [kid, step] of Object.entries(g.skills)) {
      const row = this.skillRows(ctx).find((r) => Number(r.skill_id) === Number(kid) && Number(r.step) === Number(step));
      add(row?.attr);
    }
    return [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([key, value]) => ({ key, value }));
  }

  /** 该组的羁绊列表（`#cbInfo` 里 `id_list` 命中的那些 —— 客户端只用来显示）*/
  private groupCollections(player: Player, groupId: number): { soul_id: number }[] {
    const g = this.groupSave(player, groupId);
    return Object.keys(g.souls)
      .map((x) => ({ soul_id: Number(x) }))
      .filter((x) => x.soul_id > 0);
  }

  /* ============================ 20800 / 20801 面板 ============================ */

  private buildPayload(ctx: GameContext, player: Player): Record<string, unknown> {
    const groups = this.sheet(ctx, 'groupInfo');
    const groupList = groups.map((r) => {
      const groupId = Number(r.group_id ?? 0);
      const g = this.groupSave(player, groupId);
      return {
        group_id: groupId,
        /** ★ 分子：阵图值（**必须发**，否则客户端进度条是 `0/undefined`）*/
        soul_book_value: this.groupValue(ctx, player, groupId),
        attr_list: this.groupAttrs(ctx, player, groupId),
        soul_list: Object.entries(g.souls).map(([sid, star]) => ({ soul_id: Number(sid), star: Number(star) })),
        skill_list: Object.entries(g.skills).map(([kid, step]) => ({ skill_id: Number(kid), step: Number(step) })),
        collection_list: this.groupCollections(player, groupId),
      };
    });
    /** 总属性 = 各组相加 */
    const total = new Map<number, number>();
    for (const g of groupList) {
      for (const a of g.attr_list as { key: number; value: number }[]) {
        total.set(a.key, (total.get(a.key) ?? 0) + a.value);
      }
    }
    return {
      group_list: groupList,
      attr_list: [...total.entries()].sort((a, b) => a[0] - b[0]).map(([key, value]) => ({ key, value })),
    };
  }

  private pushPanel(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ctx.session.send(NProto.R20800, this.buildPayload(ctx, player));
  }

  private onPanel(ctx: GameContext): void {
    this.pushPanel(ctx);
  }

  /* ============================ 20802 将星升星 ============================ */

  private onStarUp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const groupId = Number(ctx.data.group_id ?? 0);
    const soulId = Number(ctx.data.soul_id ?? 0);
    const reply = (res: number, msg: string): void => {
      ctx.session.send(NProto.R20802, { group_id: groupId, soul_id: soulId, res, msg });
    };
    if (player.lev < this.openLevel(ctx)) return reply(0, `需要 ${this.openLevel(ctx)} 级开启`);
    const row0 = this.starRows(ctx).find((r) => Number(r.id) === soulId && Number(r.star) === 0);
    if (!row0) return reply(0, '没有这个将星');
    const g = this.groupSave(player, groupId);
    const cur = Number(g.souls[String(soulId)] ?? -1);
    /** 未激活（-1）⇒ 先"点亮"到 0 星 */
    const next = cur < 0 ? 0 : cur + 1;
    const row = this.starRows(ctx).find((r) => Number(r.id) === soulId && Number(r.star) === next);
    if (!row) return reply(0, '已经满星了');
    /** 花费 = 该档 `return`（本作一向"返还=花费"对称）*/
    const cost = this.costOf(row.return);
    if (cost.itemId > 0 && countItem(player, cost.itemId) < cost.num) {
      return reply(0, `材料不足（需要 ${cost.num} 个）`);
    }
    if (cost.itemId > 0 && cost.num > 0) {
      if (!removeItem(player, cost.itemId, cost.num)) return reply(0, '材料不足');
      notifyBagChange(player);
    }
    g.souls[String(soulId)] = next;
    player.markDirty('soulBook');
    reply(1, '');
    /** 升完重推面板（客户端也会自己 `sendMsg()`，这里推一次保证同步）*/
    this.pushPanel(ctx);
    pushRoleData(ctx.session);
    ctx.world.log.info(`将星录: rid=${player.rid} 阵图${groupId} 将星${soulId} ${cur}→${next} 花 ${cost.itemId}×${cost.num}`);
  }

  /** 从 `{0:{type,label,base_id,num}}` 里取 `{itemId, num}` */
  private costOf(desc: unknown): { itemId: number; num: number } {
    const list = Array.isArray(desc) ? desc : Object.values((desc ?? {}) as Record<string, unknown>);
    for (const d of list) {
      const o = d as Record<string, unknown>;
      const id = Number(o?.base_id ?? 0);
      const num = Number(o?.num ?? 0);
      if (id > 0 && num > 0) return { itemId: id, num };
    }
    return { itemId: 0, num: 0 };
  }

  /* ============================ 20804 技能升级 ============================ */

  private onSkillUp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const groupId = Number(ctx.data.group_id ?? 0);
    const skillId = Number(ctx.data.skill_id ?? 0);
    const reply = (res: number, msg: string): void => {
      ctx.session.send(NProto.R20804, { res, msg });
    };
    if (player.lev < this.openLevel(ctx)) return reply(0, `需要 ${this.openLevel(ctx)} 级开启`);
    const rows = this.skillRows(ctx).filter((r) => Number(r.skill_id) === skillId);
    if (!rows.length) return reply(0, '没有这个技能');
    const g = this.groupSave(player, groupId);
    const next = Number(g.skills[String(skillId)] ?? 0) + 1;
    const row = rows.find((r) => Number(r.step) === next);
    if (!row) return reply(0, '技能已满阶');
    const cost = this.costOf(row.loss);
    if (cost.itemId > 0 && countItem(player, cost.itemId) < cost.num) {
      return reply(0, `材料不足（需要 ${cost.num} 个）`);
    }
    if (cost.itemId > 0 && cost.num > 0) {
      if (!removeItem(player, cost.itemId, cost.num)) return reply(0, '材料不足');
      notifyBagChange(player);
    }
    g.skills[String(skillId)] = next;
    player.markDirty('soulBook');
    reply(1, '');
    this.pushPanel(ctx);
    pushRoleData(ctx.session);
    ctx.world.log.info(`将星录: rid=${player.rid} 阵图${groupId} 技能${skillId} → ${next} 阶`);
  }

  /* ============================ 20806 阵图重置 ============================ */

  private onReset(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const groupId = Number(ctx.data.group_id ?? 0);
    const reply = (res: number, msg: string): void => {
      ctx.session.send(NProto.R20806, { res, msg });
    };
    const cd = this.resetCdDays(ctx) * DAY;
    const s = this.save(player);
    const last = Number(s.resetAt[String(groupId)] ?? 0);
    const now = ctx.world.now();
    if (last > 0 && now - last < cd) {
      const left = last + cd - now;
      const h = Math.floor(left / 3600);
      return reply(0, `重置冷却中（还需 ${h} 小时）`);
    }
    const g = this.groupSave(player, groupId);
    /** **100% 返还**（`language.json:12101` 原文："100% 返还所有养成资源"）*/
    const got = { items: [] as { base_id: number; num: number }[], assets: [] as { label: string; num: number }[] };
    for (const [sid, star] of Object.entries(g.souls)) {
      for (let st = 0; st <= Number(star); st++) {
        const row = this.starRows(ctx).find((r) => Number(r.id) === Number(sid) && Number(r.star) === st);
        const c = this.costOf(row?.return);
        if (c.itemId > 0 && c.num > 0) {
          const hit = got.items.find((x) => x.base_id === c.itemId);
          if (hit) hit.num += c.num;
          else got.items.push({ base_id: c.itemId, num: c.num });
        }
      }
    }
    for (const [kid, step] of Object.entries(g.skills)) {
      for (let st = 1; st <= Number(step); st++) {
        const row = this.skillRows(ctx).find((r) => Number(r.skill_id) === Number(kid) && Number(r.step) === st);
        const c = this.costOf(row?.loss);
        if (c.itemId > 0 && c.num > 0) {
          const hit = got.items.find((x) => x.base_id === c.itemId);
          if (hit) hit.num += c.num;
          else got.items.push({ base_id: c.itemId, num: c.num });
        }
      }
    }
    g.souls = {};
    g.skills = {};
    s.resetAt[String(groupId)] = now;
    player.markDirty('soulBook');
    if (got.items.length) {
      grantByDesc(
        player,
        got.items.map((x) => ({ type: 'gain', label: 'item', base_id: x.base_id, num: x.num, bind: 1 }))
      );
      notifyBagChange(player);
      pushGainPopup(ctx.session, got);
    }
    reply(1, '');
    this.pushPanel(ctx);
    pushRoleData(ctx.session);
    ctx.world.log.info(`将星录: rid=${player.rid} 阵图${groupId} 重置，返还 ${got.items.length} 种材料`);
  }

  /** 供外部（战力计算）查询：该玩家将星录带来的总属性 */
  totalAttrsOf(ctx: GameContext, player: Player): { key: number; value: number }[] {
    const p = this.buildPayload(ctx, player) as { attr_list: { key: number; value: number }[] };
    return p.attr_list;
  }
}

