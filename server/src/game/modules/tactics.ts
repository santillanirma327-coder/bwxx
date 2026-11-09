import {heroLinkEffective} from '../services/heroLinkState.ts';
/**
 * 战法系统 —— 协议 127xx。
 *
 * ★ 这些协议原来走网关的**默认兜底**（数值 0 / 数组空），所以「战法」面板一片空白。
 *
 * 客户端 `TacticsCtrl`（bundle @1250443）用到的协议：
 *   - `S12701` → `R12701 { tactics_list[{base_id,status}], progress_list[{color,active_num,active_num_max,progress,target,loss[{base_id,num}]}] }`
 *     列表 + 每个品质的激活进度（`status`：1 = 已激活）
 *   - `S12702 { color }` → `R12702 { res, msg, base_id }`   **激活一个战法**（消耗 `tactics_wake.loss`）
 *   - `S12703 { hero_id, pos }` → `R12703 { res, msg, hero_id, pos }`   付费解锁战法槽位
 *   - `S12704 { hero_id }` → `R12704 { list[{base_id,hero_id,hero_name,pos,is_suit}] }`   已激活战法及占用/适配状态
 *   - `S12705 { base_id, hero_id, pos }` → `R12705 { ... }`   指定战法穿戴
 *
 * 配置（`tactics_data`）：
 *   - `#base_data`：`open_lev = 95`（战法开启等级）
 *   - `#tactics_data`（50 行）：`tactics_id / color / suit_hero / max_wear / attr / talent_id / power / desc`
 *   - `#tactics_room`（50 行）：`id / tactics_id / color / weight / first_limit`   ← **激活池**
 *   - `#tactics_wake`（50 行）：`id / color / active_min / active_max / active_cond / loss`  ← **激活档位与消耗**
 *   - `#tactics_book`（14 行）：图鉴（`handbook_id / tactics_id_list / attr / power`）
 *   - `#tactics_lock`（3 行）：解锁条件
 */
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { canAfford, costByDesc } from '../services/rewards.ts';
import { getHeroes, HeroModule } from './hero.ts';
import type { HeroEntity } from './hero.ts';
import { pushRoleData } from './role.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
import { rememberTacticsSlots } from '../services/achievementProgress.ts';
import { assertTacticsProgressState } from '../services/tacticsProgressValidation.ts';

/** 战法可穿戴的位置数（每条战法占一个位置） */
export const TACTICS_MAX_POS = 3;

export interface TacticsSave {
  /** 已激活的战法（base_id -> 1） */
  activated: Record<string, number>;
  /** 每个品质已激活数量（color -> num），进度条用 */
  activeByColor: Record<string, number>;
  /** 武将穿戴：hero_id -> { pos -> base_id } */
  wear: Record<string, Record<string, number>>;
  /** 已领取奖励的图鉴（handbook_id -> 1，协议 12709） */
  bookTaken: Record<string, number>;
}

export function getTacticsSave(player: Player): TacticsSave {
  assertTacticsProgressState(player);
  const save = player.get<TacticsSave>('tactics', () => ({ activated: {}, activeByColor: {}, wear: {}, bookTaken: {} }));
  for (const key of ['activated', 'activeByColor', 'wear', 'bookTaken'] as const) {
    if (!save[key]) { save[key] = {}; player.markDirty('tactics'); }
  }
  return save;
}

/** Empty entries represent permanently unlocked slots; legacy hero lists remain readable. */
export function tacticsListOf(player: Player, hero: Pick<HeroEntity, 'id' | 'tactics_list'>): { pos: number; base_id: number }[] {
  const worn = getTacticsSave(player).wear[String(hero.id)];
  return worn ? Object.entries(worn).map(([pos, base_id]) => ({ pos: Number(pos), base_id: Number(base_id) }))
    .sort((a, b) => a.pos - b.pos) : hero.tactics_list ?? [];
}

interface TacticsRow {
  tactics_id: number;
  color: number;
  suit_hero: string;
  max_wear: number;
  power: number;
  desc: string;
}

/** 确定性伪随机 */
function rnd(seed: number): number {
  return ((seed * 1103515245 + 12345) >>> 0) / 4294967296;
}

/**
 * ★ 把配置里的 `loss` **描述符对象**转成协议要求的**数组**。
 *
 * 配置形态（`tactics_wake.loss`，注意是**对象**）：
 * ```json
 * {"0":{"type":"loss","label":"item","base_id":8000900,"bind":1,"num":10}}
 * ```
 * 协议形态（`R12701.progress_list[].loss`，**数组**）：
 * ```
 * loss[].base_id:int32, loss[].num:int32
 * ```
 * 不转的话编码器按 schema 打包会得到一个空数组
 * —— 客户端 `loss[0] && loss[0].num` 就拿不到数量（用户报的"没显示"）。
 */
function toLossArray(raw: unknown): { base_id: number; num: number }[] {
  const out: { base_id: number; num: number }[] = [];
  if (!raw || typeof raw !== 'object') return out;
  const vals = Array.isArray(raw) ? raw : Object.values(raw as Record<string, unknown>);
  for (const v of vals) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const baseId = Number(o.base_id ?? 0);
    if (baseId > 0) out.push({ base_id: baseId, num: Number(o.num ?? 1) });
  }
  return out;
}

export class TacticsModule implements GameModule {
  readonly name = 'tactics';

  register(reg: ModuleRegistrar): void {
    registerSystemPush('tactics', (session) => this.pushList(qctx(session)));
    reg.on(NProto.S12701, (ctx) => this.pushList(ctx));
    reg.on(NProto.S12702, (ctx) => this.onActivate(ctx));
    reg.on(NProto.S12703, (ctx) => this.onWear(ctx));
    reg.on(NProto.S12704, (ctx) => this.onHeroTactics(ctx));
    reg.on(NProto.S12705, (ctx) => this.onWearByBase(ctx));
    reg.on(NProto.S12706, (ctx) => this.onTransfer(ctx));
    reg.on(NProto.S12707, (ctx) => this.onRemove(ctx));
    /** 战法图鉴列表（`R12708 { book_list[{base_id,status,tactics_list[{base_id}]}] }`） */
    reg.on(NProto.S12708, (ctx) => this.onHandbook(ctx));
    /** 领取图鉴奖励（`S12709 { base_id }`） */
    reg.on(NProto.S12709, (ctx) => this.onTakeBook(ctx));
    /** 已穿戴战法的武将列表（`R12710 { list[{hero_id}] }`） */
    reg.on(NProto.S12710, (ctx) => this.onWornHeroes(ctx));
  }

  onEnter(ctx: GameContext): void {
    this.pushList(ctx);
  }

  /** 战法是否已开启（`tactics_data#base_data.open_lev`，默认 95） */
  private isOpen(ctx: GameContext, player: Player): boolean {
    const rows = ctx.world.deps.data.records<Record<string, unknown>>('tactics_data', 'base_data');
    let openLev = 95;
    for (const r of rows) {
      if (String(r.key) === 'open_lev') openLev = Number(r.val ?? 95);
    }
    return (Number(player.row.lev) || 1) >= openLev;
  }

  private pushList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = getTacticsSave(player);
    const rows = data.records<Record<string, unknown>>('tactics_data', 'tactics_data');

    /**
     * ★★★ **必须把「未激活」的战法也发出去**（2026-10 修，用户实测「战法没显示」）。
     *
     * 原来只推送**已激活**的：
     * ```ts
     * for (const r of rows) if (save.activated[String(id)]) tacticsList.push({ base_id: id, status: 1 });
     * ```
     * → 新号一个都没激活 ⇒ `tactics_list = []` ⇒ **面板上一张卡都不显示**。
     *
     * 客户端 `TacticsCtrl.rv12701` 是把 `tactics_list` 整个当作"要渲染的卡片"的：
     * ```js
     * for (var r = e.tactics_list, n = [], o = 0, a = r; o < a.length; o++) {
     *   var l = a[o], h = {};
     *   h.base_id = l.base_id; h.status = l.status;
     *   var p = this.gTacCfg2(l.base_id);      // 配置里查得到才画
     *   h.base_data = p; h.item_data = …; h.color = p.color; …
     *   n.push(h);
     * }
     * ```
     * `status` 只是**标记**（1 = 已激活），**不参与过滤** ——
     * 所以全量下发（`status: 0/1`）才是正确形态。
     */
    const tacticsList: { base_id: number; status: number }[] = [];
    for (const r of rows) {
      const id = Number(r.tactics_id ?? 0);
      if (!id) continue;
      tacticsList.push({ base_id: id, status: save.activated[String(id)] ? 1 : 0 });
    }

    /**
     * 进度：按 `color` 汇总 `tactics_wake` 的 `active_min/active_max`，
     * `active_num` = 该品质已激活数，`target` = 该品质总数。
     */
    const byColor = new Map<number, { total: number; active: number; loss: unknown }>();
    for (const r of rows) {
      const color = Number(r.color ?? 0);
      const rec = byColor.get(color) ?? { total: 0, active: 0, loss: '' };
      rec.total += 1;
      if (save.activated[String(Number(r.tactics_id ?? 0))]) rec.active += 1;
      byColor.set(color, rec);
    }
    const wakeRows = data.records<Record<string, unknown>>('tactics_data', 'tactics_wake');
    const sortedWake = [...wakeRows].sort((a, b) => Number(a.active_min ?? 0) - Number(b.active_min ?? 0));
    const progressList = [...byColor.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([color, rec]) => {
        const active = Number(rec.active ?? 0);
        const total = Math.max(1, Number(rec.total ?? 0));
        const next = sortedWake.find(row => Number(row.color) === color && Number(row.active_min) <= active && Number(row.active_max) >= active);
        const condition = this.checkCond(ctx, player, next?.active_cond);
        return {
          color,
          active_num: active,
          active_num_max: total,
          progress: condition.own,
          target: condition.required,
          loss: toLossArray(next?.loss),
        };
      });

    ctx.session.send(NProto.R12701, { tactics_list: tacticsList, progress_list: progressList });
  }

  /**
   * ★ 激活条件校验（`tactics_wake.active_cond`）。
   *
   * 配置形态：`{"possess_hero": {"0": "9", "1": "0", "2": "3"}}`
   * 三个数字按配置提示（9星、10星、觉醒）与当前武将状态解释：
   *   - `[0]` = 武将**当前星级下限**（9 / 10，与 `hero.star` 对应）
   *   - `[1]` = **觉醒等级下限**（`hero.wake_lev`）
   *   - `[2]` = **需要的数量**（1 / 3 / 6 / 9 … 逐个递增）
   *
   * 用户反馈「没达成目标也能获取」就是因为原来**完全没校验这个字段**。
   */
  private checkCond(ctx: GameContext, player: Player, cond: unknown): { ok: boolean; need: string; own: number; required: number } {
    const c = (cond ?? {}) as Record<string, unknown>;
    const ph = c.possess_hero as Record<string, unknown> | undefined;
    if (!ph) return { ok: true, need: '', own: 0, required: 0 };
    const grade = Number(ph['0'] ?? 0);
    const stageMin = Number(ph['1'] ?? 0);
    const needNum = Math.max(0, Number(ph['2'] ?? 0));
    const heroes = getHeroes(player).heroes;
    let own = 0;
    for (const h of heroes) {
      if (Number(h.star) < grade || Number(h.wake_lev ?? 0) < stageMin) continue;
      own++;
    }
    if (own < needNum) {
      return { ok: false, need: `需要 ${needNum} 个${grade}星${stageMin ? '觉醒' : ''}武将（当前 ${own}）`, own, required: needNum };
    }
    return { ok: true, need: '', own, required: needNum };
  }

  /**
   * 激活一个战法（`S12702 { color }`）。
   *
   * `color` 就是面板页签名：**4 = 橙色战法 / 5 = 红色战法 / 6 = 金色战法**
   * （`tactics_data#tactics_data` 的 `color` 字段）。
   * 从 `tactics_room` 里抽一个**该品质、还没激活**的战法；同时校验该品质的
   * `tactics_wake.active_cond` 与消耗（战法石 `8000900`）。
   */
  private onActivate(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    if (!this.isOpen(ctx, player)) {
      ctx.session.send(NProto.R12702, { res: 0, msg: '战法尚未开启（95 级开放）', base_id: 0 });
      return;
    }
    const save = getTacticsSave(player);
    const color = Number(ctx.data.color ?? 4);
    /**
     * ★ **只数该品质**已激活的数量（原来用了全局 `Object.keys(activated).length`，
     *   导致一旦激活过任意 14 条，其它品质就被判成"已全部激活"）。
     */
    const rowsAll = data.records<Record<string, unknown>>('tactics_data', 'tactics_data');
    const colorIds = new Set(
      rowsAll.filter((r) => Number(r.color ?? 0) === color).map((r) => String(Number(r.tactics_id ?? 0)))
    );
    /** 档位序号 = 该品质里已激活的**槽位数**（按 tactics_wake 的 active_min 走） */
    const wakeRows = data
      .records<Record<string, unknown>>('tactics_data', 'tactics_wake')
      .filter((r) => Number(r.color ?? 0) === color)
      .sort((a, b) => Number(a.active_min ?? 0) - Number(b.active_min ?? 0));
    const activatedInColor = [...colorIds].filter((id) => save.activated[id]).length;
    const wakeRow = wakeRows[activatedInColor];
    if (!wakeRow) {
      ctx.session.send(NProto.R12702, { res: 0, msg: '该品质已全部激活', base_id: 0 });
      return;
    }
    /** ★ 先校验目标条件（原来没校验 → "没达成目标也能获取"） */
    const cond = this.checkCond(ctx, player, wakeRow.active_cond);
    if (!cond.ok) {
      ctx.session.send(NProto.R12702, { res: 0, msg: cond.need, base_id: 0 });
      return;
    }
    /** 再从该品质的池子里抽一个未激活的 */
    const room = data
      .records<Record<string, unknown>>('tactics_data', 'tactics_room')
      .map((r) => ({ tactics_id: Number(r.tactics_id ?? 0), color: Number(r.color ?? 0), weight: Number(r.weight ?? 0) }))
      .filter((r) => r.tactics_id > 0 && r.color === color && !save.activated[String(r.tactics_id)]);
    if (room.length === 0) {
      ctx.session.send(NProto.R12702, { res: 0, msg: '该品质的战法已全部激活', base_id: 0 });
      return;
    }
    /** 消耗：该档位的 `loss`（战法石 × 10~120） */
    const loss = wakeRow.loss;
    if (loss !== undefined && loss !== '' && !canAfford(player, loss)) {
      ctx.session.send(NProto.R12702, { res: 0, msg: '战法石不足', base_id: 0 });
      return;
    }
    const total = room.reduce((a, r) => a + Math.max(0, r.weight), 0) || 1;
    const roll = rnd(activatedInColor + 1) * total;
    let acc = 0;
    let picked = room[room.length - 1];
    for (const r of room) {
      acc += Math.max(0, r.weight);
      if (roll <= acc) {
        picked = r;
        break;
      }
    }
    try {
      player.commitMutation(() => {
        if (loss !== undefined && loss !== '' && !costByDesc(player, loss)) throw new Error('战法石不足');
        save.activated[String(picked.tactics_id)] = 1;
        save.activeByColor[String(picked.color)] = activatedInColor + 1;
        player.markDirty('tactics');
      });
    } catch (error) {
      ctx.world.log.error(`战法激活保存失败: ${String(error)}`);
      ctx.session.send(NProto.R12702, { res: 0, msg: '激活保存失败，请稍后重试', base_id: 0 });
      return;
    }
    markSystemDirty(player, 'tactics');
    ctx.session.send(NProto.R12702, { res: 1, msg: '', base_id: picked.tactics_id });
    markSystemDirty(player, 'achieve');
    this.pushList(ctx);
    ctx.world.log.info(`战法激活 rid=${player.rid} color=${color} → ${picked.tactics_id}`);
  }

  /**
   * 战法图鉴（`S12708` → `R12708 { book_list[{base_id,status,tactics_list[{base_id}]}] }`）。
   * `status`：该图鉴下**所有战法都已激活** → 1（可领取），`bookTaken` 里 → 2（已领取）。
   */
  private onHandbook(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = getTacticsSave(player);
    /** ★ 旧存档里没有 `bookTaken` 字段（默认值工厂只在首次创建存档时跑），必须兜底 */
    save.bookTaken ??= {};
    save.activated ??= {};
    save.wear ??= {};
    save.activeByColor ??= {};
    const rows = data.sheet<Record<string, Record<string, unknown>>>('tactics_data', 'tactics_book');
    const bookList = Object.entries(rows).map(([id, r]) => {
      const ids = String(r.tactics_id_list ?? '')
        .split(',')
        .map((x) => Number(x.trim()))
        .filter((x) => x > 0);
      const allOwned = ids.length > 0 && ids.every((x) => save.activated[String(x)]);
      const taken = !!save.bookTaken[id];
      /**
       * ★ `tactics_book` 的每行**没有 `base_id` 字段**，键名就是 `handbook_id`
       *   （字段只有 `handbook_id / handbook_name / tactics_id_list / attr / power`）。
       *   所以 `base_id` 必须从 sheet 的 key 取 —— 用行内字段会得到 NaN，客户端读不出来。
       */
      return {
        base_id: Number(r.handbook_id ?? id),
        status: taken ? 2 : allOwned ? 1 : 0,
        tactics_list: ids.filter(id => save.activated[String(id)]).map((x) => ({ base_id: x })),
      };
    });
    ctx.session.send(NProto.R12708, { book_list: bookList });
  }

  /** 领取图鉴奖励（`S12709 { base_id }`） */
  private onTakeBook(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = getTacticsSave(player);
    const baseId = Number(ctx.data.base_id ?? 0);
    const row = data.record<Record<string, unknown>>('tactics_data', 'tactics_book', baseId);
    if (!row) {
      ctx.session.send(NProto.R12709, { res: 0, msg: '图鉴不存在', base_id: baseId });
      return;
    }
    if (save.bookTaken[String(baseId)]) {
      ctx.session.send(NProto.R12709, { res: 0, msg: '该图鉴奖励已领取', base_id: baseId });
      return;
    }
    const ids = String(row.tactics_id_list ?? '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((x) => x > 0);
    if (!ids.every((x) => save.activated[String(x)])) {
      ctx.session.send(NProto.R12709, { res: 0, msg: '该图鉴的战法尚未集齐', base_id: baseId });
      return;
    }
    if (!this.mutate(ctx, NProto.R12709, { base_id: baseId }, () => {
      save.bookTaken[String(baseId)] = 1; player.markDirty('tactics');
    })) return;
    ctx.world.log.info(`战法图鉴领取 rid=${player.rid} ${String(row.handbook_name ?? '')}(${baseId})`);
  }

  /** 已穿戴战法的武将（`S12710` → `R12710 { list[{hero_id}] }`） */
  private onWornHeroes(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getTacticsSave(player);
    const list = Object.entries(save.wear)
      .filter(([, m]) => Object.values(m).some(id => Number(id) > 0))
      .map(([hid]) => ({ hero_id: Number(hid) }));
    ctx.session.send(NProto.R12710, { list });
  }

  private hero(ctx: GameContext, id: number): HeroEntity | undefined {
    return getHeroes(ctx.session.player!).heroes.find(hero => hero.id === id);
  }

  private compatible(ctx: GameContext, hero: HeroEntity, baseId: number): boolean {
    const row = ctx.world.deps.data.record<Record<string, unknown>>('tactics_data', 'tactics_data', baseId);
    if (!row) return false;
    const ids = String(row.suit_hero ?? '').split(',').map(Number).filter(Boolean);
    return !ids.length || ids.includes(hero.base_id);
  }

  private slotOpen(player: Player, hero: HeroEntity, pos: number): boolean {
    return Number.isInteger(pos) && pos >= 1 && pos <= TACTICS_MAX_POS &&
      (pos === 1 || tacticsListOf(player, hero).some(slot => slot.pos === pos));
  }

  private slots(player: Player, hero: HeroEntity): Record<string, number> {
    const save = getTacticsSave(player);
    return save.wear[String(hero.id)] ??= Object.fromEntries(tacticsListOf(player, hero).map(slot => [String(slot.pos), slot.base_id]));
  }

  private mutate(ctx: GameContext, cmd: number, fields: Record<string, unknown>, action: () => void): boolean {
    const player = ctx.session.player!;
    try { player.commitMutation(action); }
    catch (error) {
      ctx.world.log.error(`战法操作保存失败: ${String(error)}`);
      ctx.session.send(cmd, { ...fields, res: 0, msg: '操作保存失败，请稍后重试' });
      return false;
    }
    ctx.session.send(cmd, { ...fields, res: 1, msg: '' });
    markSystemDirty(player, 'tactics');
    new HeroModule().pushList(ctx.session);
    pushRoleData(ctx.session);
    ctx.world.invalidateRank?.();
    return true;
  }

  /** 12703 unlocks an empty slot; 12707 is the distinct unequip request. */
  private onWear(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const heroId = Number(ctx.data.hero_id), pos = Number(ctx.data.pos);
    const fields = { hero_id: heroId, pos };
    const hero = this.hero(ctx, heroId);
    const row = ctx.world.deps.data.record<Record<string, unknown>>('tactics_data', 'tactics_lock', pos);
    const condition = (row?.unlock_cond as any)?.current_hero;
    const effective=hero?heroLinkEffective(ctx.world.deps.data,player,hero):undefined;
    if (!this.isOpen(ctx, player) || !hero || !Number.isInteger(pos) || pos < 2 || pos > TACTICS_MAX_POS ||
      !row || this.slotOpen(player, hero, pos) ||
      Number(effective?.star) < Number(condition?.['0'] ?? 0) || Number(effective?.wake_lev) < Number(condition?.['1'] ?? 0)) {
      ctx.session.send(NProto.R12703, { ...fields, res: 0, msg: '槽位已解锁或未满足解锁条件' }); return;
    }
    if (!canAfford(player, row.loss)) {
      ctx.session.send(NProto.R12703, { ...fields, res: 0, msg: '元宝不足' }); return;
    }
    this.mutate(ctx, NProto.R12703, fields, () => {
      if (!costByDesc(player, row.loss)) throw new Error('元宝不足');
      this.slots(player, hero)[String(pos)] = 0; player.markDirty('tactics');
      rememberTacticsSlots(player, getHeroes(player).heroes, ctx.world.deps.data);
    });
  }

  private onWearByBase(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const save = getTacticsSave(player), heroId = Number(ctx.data.hero_id), pos = Number(ctx.data.pos), baseId = Number(ctx.data.base_id);
    const fields = { base_id: baseId, hero_id: heroId, pos };
    const hero = this.hero(ctx, heroId);
    const owned = getHeroes(player).heroes.some(h => tacticsListOf(player, h).some(slot => slot.base_id === baseId));
    if (!this.isOpen(ctx, player) || !hero || !save.activated[String(baseId)] || !this.slotOpen(player, hero, pos) ||
      !this.compatible(ctx, hero, baseId) || owned) {
      ctx.session.send(NProto.R12705, { ...fields, res: 0, msg: '战法未激活、已穿戴或武将槽位不适用' }); return;
    }
    this.mutate(ctx, NProto.R12705, fields, () => {
      this.slots(player, hero)[String(pos)] = baseId; player.markDirty('tactics');
    });
  }

  private onTransfer(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const source = this.hero(ctx, Number(ctx.data.src_hero_id)), target = this.hero(ctx, Number(ctx.data.tar_hero_id));
    const srcPos = Number(ctx.data.src_pos), targetPos = Number(ctx.data.tar_pos);
    const baseId = source && tacticsListOf(player, source).find(slot => slot.pos === srcPos)?.base_id;
    if (!this.isOpen(ctx, player) || !source || !target || !baseId || !getTacticsSave(player).activated[String(baseId)] ||
      !Number.isInteger(srcPos) || srcPos < 1 || srcPos > TACTICS_MAX_POS || !this.slotOpen(player, target, targetPos) ||
      source.id === target.id && srcPos === targetPos || !this.compatible(ctx, target, baseId)) {
      ctx.session.send(NProto.R12706, { res: 0, msg: '战法来源或目标槽位无效' }); return;
    }
    this.mutate(ctx, NProto.R12706, {}, () => {
      this.slots(player, source)[String(srcPos)] = 0;
      this.slots(player, target)[String(targetPos)] = baseId; player.markDirty('tactics');
    });
  }

  private onRemove(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const heroId = Number(ctx.data.hero_id), pos = Number(ctx.data.pos), hero = this.hero(ctx, heroId);
    const fields = { hero_id: heroId, pos };
    if (!this.isOpen(ctx, player) || !hero || !this.slotOpen(player, hero, pos) ||
      !tacticsListOf(player, hero).some(slot => slot.pos === pos && slot.base_id > 0)) {
      ctx.session.send(NProto.R12707, { ...fields, res: 0, msg: '该槽位没有已穿戴战法' }); return;
    }
    this.mutate(ctx, NProto.R12707, fields, () => {
      this.slots(player, hero)[String(pos)] = 0; player.markDirty('tactics');
    });
  }

  private onHeroTactics(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const hero = this.hero(ctx, Number(ctx.data.hero_id)), save = getTacticsSave(player);
    if (!hero) { ctx.session.send(NProto.R12704, { list: [] }); return; }
    const list = Object.keys(save.activated).filter(id => save.activated[id]).map(id => {
      const baseId = Number(id);
      const holder = getHeroes(player).heroes.find(h => tacticsListOf(player, h).some(slot => slot.base_id === baseId));
      const slot = holder && tacticsListOf(player, holder).find(slot => slot.base_id === baseId);
      const name = holder && ctx.world.deps.data.record<any>('hero_data', 'heroBase', holder.base_id)?.name;
      return { base_id: baseId, hero_id: holder?.id ?? 0, hero_name: String(name ?? ''), pos: slot?.pos ?? 0,
        is_suit: this.compatible(ctx, hero, baseId) ? 1 : 0 };
    }).filter(row => !!ctx.world.deps.data.record('tactics_data', 'tactics_data', row.base_id));
    ctx.session.send(NProto.R12704, { list });
  }

}

/**
 * **兵法（战法）固定战力**：`tactics_data#tactics_data[tactics_id].power`（例 60000）。
 *
 * 玩家存档 `TacticsSave.wear` 是 `hero_id -> { pos -> tactics_id }`（见文件头说明）。
 */
export function tacticsFcBonusOf(player: Player, data: GameData, heroId: number, projectedHero?: HeroEntity): number {
  const save = getTacticsSave(player);
  const hero = projectedHero?.id === heroId ? projectedHero : getHeroes(player).heroes.find(hero => hero.id === heroId);
  const worn = save.wear[String(heroId)] ?? Object.fromEntries((hero?.tactics_list ?? []).map(slot => [String(slot.pos), slot.base_id]));
  let bonus = 0;
  for (const tid of Object.values(worn)) {
    const id = Number(tid) || 0;
    if (id <= 0) continue;
    const row = data.record<{ power?: unknown }>('tactics_data', 'tactics_data', id);
    bonus += Number(row?.power ?? 0) || 0;
  }
  return bonus;
}

/**
 * **兵法图鉴属性**（`tactics_data#tactics_book`，14 行）：
 * 已穿戴战法的属性和已领取图鉴的全队属性；原生图鉴展示六人总 power。
 * 返回 `Record<属性id, 值>`（51/53 交给调用方按 per 处理见 `mergeFlat` 用法）。
 */
export function tacticsAttrOf(player: Player, data: GameData, heroId: number, projectedHero?: HeroEntity): Record<string, number> {
  const out: Record<string, number> = {};
  const save = getTacticsSave(player);
  const hero = projectedHero?.id === heroId ? projectedHero : getHeroes(player).heroes.find(hero => hero.id === heroId);
  const worn = save.wear[String(heroId)] ?? Object.fromEntries((hero?.tactics_list ?? []).map(slot => [String(slot.pos), slot.base_id]));
  const wornIds = new Set(Object.values(worn).map((x) => Number(x) || 0));
  for (const id of wornIds) {
    const row = data.record<any>('tactics_data', 'tactics_data', id);
    for (const [key, value] of Object.entries(row?.attr || {})) {
      const amount = Number(value) || 0;
      if (amount) out[key] = (out[key] ?? 0) + amount;
    }
  }
  for (const bk of data.records<Record<string, unknown>>('tactics_data', 'tactics_book')) {
    const hid = Number(bk.handbook_id ?? 0) || 0;
    if (!save.bookTaken[String(hid)]) continue;
    const attr = (bk.attr ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(attr)) {
      const val = Number(v) || 0;
      if (val !== 0) out[k] = (out[k] ?? 0) + val;
    }
  }
  return out;
}

/** 每位武将共享已领取图鉴 power，与客户端六人总 power 的展示一致。 */
export function tacticsBookFcOf(player: Player, data: GameData, heroId: number): number {
  const save = getTacticsSave(player);
  let bonus = 0;
  for (const bk of data.records<Record<string, unknown>>('tactics_data', 'tactics_book')) {
    const hid = Number(bk.handbook_id ?? 0) || 0;
    if (!save.bookTaken[String(hid)]) continue;
    bonus += Number(bk.power ?? 0) || 0;
  }
  return bonus;
}
