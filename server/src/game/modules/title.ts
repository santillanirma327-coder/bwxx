/**
 * 称号（`designation_data`，117 条）—— 协议 12211/12212/12213。
 *
 * 客户端逻辑（`scmd12211Handler` @2669485）：
 *   遍历**全部 117 个配置**，用 `getTitleDataById(id)` 在服务端下发的 `arr` 里查；
 *   查不到就不显示 → 玩家一个都没有时就是「暂无称号」。
 *
 * 所以 `arr` 就是"**我拥有哪些称号**"的清单，元素 `{id, time, state}`：
 *   time  = 剩余有效秒数（`designation_data.time` > 0 的是限时称号，到期自动消失）
 *   state = 1 已拥有 / 0 未拥有
 *
 * ★ 称号不是"条件解锁"的，配置里的 `type` 是**来源系统编号**
 *   （20=过关斩将榜 21=守卫荆州榜 24=擂台榜 43=战力榜 …，110 条 type 为空的是活动称号），
 *   `is_unique=1` 表示"榜一变更前有效"。
 *
 * 服务端能自己判定的来源（已实现）：
 *   - **43 战力榜**：本服战力前 10 → 3000001「十大战力」
 *   - 其余来源（跨服榜/活动/战令/礼包）等对应玩法做出来再接
 *
 * ★ 称号属性：`attr` 是属性表（如 `{"111":"200","112":"2000"}` = 攻击+200/生命+2000），
 *   由 `titleAttrBonus()` 汇总，供战斗/战力计算使用（见 `applyTitleAttrs`）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { computeFightCapacity } from './role.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';

export interface TitleEntry {
  /** 剩余秒数；0 = 永久 */
  time: number;
  /** 1=拥有 */
  state: number;
}

export interface TitleSave {
  /** 已拥有：id -> {expire, permanent} */
  owned: Record<string, { expire: number; permanent: boolean }>;
}

interface TitleRow {
  id: number;
  name?: string;
  desc?: string;
  type?: unknown;
  time?: number;
  is_unique?: number;
  attr?: Record<string, string> | string;
  attr_txt?: string;
}

/** 称号来源 type（配置里的字段含义，按 desc 归纳） */
const TITLE_TYPE = { fcRank: 43, arenaRank: 24, endlessRank: 20 } as const;

export function getTitleSave(player: Player): TitleSave {
  return player.get<TitleSave>('title', () => ({ owned: {} }));
}

/** 授予称号（secs>0 为限时，否则永久） */
export function grantTitle(player: Player, id: number, secs = 0): void {
  const save = getTitleSave(player);
  const now = Math.floor(Date.now() / 1000);
  const cur = save.owned[String(id)];
  if (secs > 0) {
    const base = Math.max(now, cur?.expire ?? now);
    save.owned[String(id)] = { expire: base + secs, permanent: cur?.permanent ?? false };
  } else {
    save.owned[String(id)] = { expire: 0, permanent: true };
  }
  player.markDirty('title');
  markSystemDirty(player, 'title');
}

/** 称号属性汇总（属性 id -> 值），供战斗/战力使用 */
export function titleAttrBonus(player: Player, data: GameData): Map<number, number> {
  const out = new Map<number, number>();
  const save = getTitleSave(player);
  const now = Math.floor(Date.now() / 1000);
  const rows = data.records<TitleRow>('designation_data', '1');
  for (const [idStr, rec] of Object.entries(save.owned)) {
    if (!rec.permanent && rec.expire <= now) continue; // 已过期
    const row = rows.find((r) => Number(r.id) === Number(idStr));
    if (!row || !row.attr || typeof row.attr !== 'object') continue;
    for (const [k, v] of Object.entries(row.attr)) {
      const attrId = Number(k);
      const val = Number(v);
      if (!Number.isFinite(attrId) || !Number.isFinite(val)) continue;
      out.set(attrId, (out.get(attrId) ?? 0) + val);
    }
  }
  return out;
}

export class TitleModule implements GameModule {
  readonly name = 'title';

  register(reg: ModuleRegistrar): void {
    registerSystemPush('title', (session) => this.pushList(qctx(session)));
    reg.on(NProto.S12211, (ctx) => this.pushList(ctx));
    reg.on(NProto.S12212, (ctx) => this.onWear(ctx));
    reg.on(NProto.S12213, (ctx) => this.onUnlock(ctx));
  }

  private rows(ctx: GameContext): TitleRow[] {
    return ctx.world.deps.data.records<TitleRow>('designation_data', '1');
  }

  /**
   * 按"服务端能自己判定"的来源刷新称号。
   * 已接：
   *   - **43 战力榜** → 3000001「十大战力」（本服战力前 10）
   *   - **24 擂台榜** → 3000002「还有谁？」（擂台积分第一）
   *   - **20 过关斩将榜** → 3000003「斩将王！」（过关斩将层数第一）
   * 其余来源（跨服榜/活动/战令/礼包）等对应玩法做出来再接。
   */
  refresh(player: Player, data: GameData, ctx?: GameContext): void {
    const entries = ctx?.world.rankEntries() ?? [];
    const myFc = computeFightCapacity(player, data);
    const rows = data.records<TitleRow>('designation_data', '1');

    /** 战力排名：榜上比自己强的 +1（榜里没有自己时也先按在线比较） */
    let fcRank = entries.filter((e) => e.fc > myFc).length + 1;
    if (entries.length === 0 && ctx) {
      fcRank = 1;
      for (const s of ctx.world.onlineByRid.values()) {
        const p = s.player;
        if (p && p.rid !== player.rid && computeFightCapacity(p, data) > myFc) fcRank++;
      }
    }
    /** 其余榜：只看第一名是不是自己 */
    const arenaFirst = entries.length > 0 ? entries.reduce((a, b) => (b.arenaPoint > a.arenaPoint ? b : a)) : null;
    const endlessFirst = entries.length > 0 ? entries.reduce((a, b) => (b.stage > a.stage ? b : a)) : null;

    const award = (type: number, ok: boolean): void => {
      if (!ok) return;
      const row = rows.find((r) => Number(r.type) === type);
      if (!row) return;
      const save = getTitleSave(player);
      if (save.owned[String(row.id)]) return;
      grantTitle(player, Number(row.id), Number(row.time ?? 0));
      ctx?.world.log.info(`称号授予 rid=${player.rid} ${row.id} ${row.name ?? ''}`);
    };

    award(TITLE_TYPE.fcRank, fcRank <= 10);
    award(TITLE_TYPE.arenaRank, !!arenaFirst && arenaFirst.player.rid === player.rid);
    award(TITLE_TYPE.endlessRank, !!endlessFirst && endlessFirst.player.rid === player.rid);
    ctx?.world.invalidateRank();
  }

  pushList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    this.refresh(player, ctx.world.deps.data, ctx);
    const save = getTitleSave(player);
    const now = Math.floor(Date.now() / 1000);
    /** 当前佩戴的称号（look 的 title 槽），只有它打「使用中」标记 */
    const look = player.get<{ cur?: Record<string, number> }>('look', () => ({ cur: {} }));
    const worn = Number(look.cur?.title ?? 0);
    const arr = this.rows(ctx).map((row) => {
      const id = Number(row.id);
      const rec = save.owned[String(id)];
      const alive = !!(rec && (rec.permanent || rec.expire > now));
      if (!alive) return { id, time: 0, state: 0 };
      /**
       * ★ `state` 是"**使用中**"标记，不是"已拥有"！
       *   客户端 `ChangeTitleItem`：`setUsingStatus(1 == t.state)` —— 打 1 才显示「使用中」，
       *   所以只有当前佩戴的那个能给 1，拥有但没戴的必须是 0（否则整列都标"使用中"）。
       * ★ `time` 是**绝对到期时间戳**（不是剩余秒数）：
       *   客户端算 `getTimeFormat2(t.time - NetMgr.getTime())`，发剩余秒会被当成 1970 年的时间戳。
       */
      return {
        id,
        time: rec.permanent ? 0 : rec.expire,
        state: worn === id ? 1 : 0,
      };
    });
    ctx.session.send(NProto.R12211, { arr });
  }

  /** 12212 = 佩戴称号（写进 look 的 title 槽，客户端从 12011.looks 读） */
  private onWear(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id) || 0;
    const save = getTitleSave(player);
    const now = Math.floor(Date.now() / 1000);
    if (id !== 0) {
      const rec = save.owned[String(id)];
      if (!rec || (!rec.permanent && rec.expire <= now)) {
        ctx.session.send(NProto.R12212, { res: 0, msg: '尚未拥有该称号', id });
        return;
      }
    }
    const look = player.get<{ cur: Record<string, number> }>('look', () => ({
      cur: { title: 0, frame: 10000000, head: 100001, figure: 0, bubble: 20000001 },
    }));
    look.cur.title = id;
    player.markDirty('look');
    ctx.session.send(NProto.R12212, { res: 1, msg: '', id });
    ctx.world.log.info(`称号佩戴 rid=${player.rid} title=${id}`);
    const row = this.rows(ctx).find((r) => Number(r.id) === id);
    ctx.world.log.info(`  属性: ${row?.attr_txt ?? '(无)'}`);
    this.pushList(ctx);
  }

  /** 12213 = 解锁（活动/礼包发放时用，这里做兜底：已拥有则幂等成功） */
  private onUnlock(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id) || 0;
    const row = this.rows(ctx).find((r) => Number(r.id) === id);
    if (!row) {
      ctx.session.send(NProto.R12213, { res: 0, msg: '称号不存在', id });
      return;
    }
    grantTitle(player, id, Number(row.time ?? 0));
    ctx.session.send(NProto.R12213, { res: 1, msg: '', id });
    this.pushList(ctx);
  }

  onEnter(ctx: GameContext): void {
    this.pushList(ctx);
  }
}
