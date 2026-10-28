/**
 * 称号（`designation_data`，117 条）—— 协议 12211/12212/12213。
 *
 * 客户端逻辑（`scmd12211Handler` @2669485）：
 *   遍历**全部 117 个配置**，用 `getTitleDataById(id)` 在服务端下发的 `arr` 里查；
 *   查不到就不显示 → 玩家一个都没有时就是「暂无称号」。
 *
 * 所以 `arr` 就是"**我拥有哪些称号**"的清单，元素 `{id, time, state}`：
 *   time  = 绝对到期秒时间戳，0为永久；未拥有和已过期的条目不下发
 *   state = 1 正在使用 / 0 已拥有但未使用
 * 原更换按钮发送12213，客户端也据此设置唯一使用中，不能当成授予请求。
 *
 * ★ 称号不是"条件解锁"的，配置里的 `type` 是**来源系统编号**
 *   （20=过关斩将榜 21=守卫荆州榜 24=擂台榜 43=战力榜 …，110 条 type 为空的是活动称号），
 *   `is_unique=1` 表示"榜一变更前有效"。
 *
 * 服务端能自己判定的来源（已实现）：
 *   - **43 战力榜**：本服战力前 10 → 3000001「十大战力」
 *   - **24 擂台榜**：本服擂台积分第一 → 3000002「还有谁？」
 *   - **20 普通过关斩将榜**：正层数第一 → 3000003「斩将王！」
 *   - 其余来源（跨服榜/活动/战令/礼包）等对应玩法做出来再接
 *
 * ★ 称号属性：`attr` 是属性表（如 `{"111":"200","112":"2000"}` = 攻击+200/生命+2000），
 *   由 `titleAttrBonus()` 汇总，供战斗/战力计算使用（见 `applyTitleAttrs`）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { pushLooks, pushRoleData } from './role.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
import { ensureLooks, getLookSave } from './look.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import {settleRankTitles, uniqueRankTitleAllowed} from '../services/rankTitles.ts';

export interface TitleEntry {
  /** 绝对到期时间戳；0 = 永久 */
  time: number;
  /** 1=正在使用 */
  state: number;
}

export interface TitleSave {
  /** 已拥有：id -> {expire, permanent} */
  owned: Record<string, { expire: number; permanent: boolean }>;
}

export interface TitleRow {
  id: number;
  name?: string;
  desc?: string;
  type?: unknown;
  time?: number;
  is_unique?: number;
  attr?: Record<string, string> | string;
  attr_txt?: string;
}

export function getTitleSave(player: Player): TitleSave {
  return player.get<TitleSave>('title', () => ({ owned: {} }));
}

/** 客户端按条目存在判定拥有，time是绝对到期时间，state仅标记当前穿戴。 */
export function buildTitleList(player: Player, data: GameData): {id: number; time: number; state: number}[] {
  const owned = player.read<TitleSave>('title')?.owned ?? {};
  const worn = Number(player.read<{cur?: Record<string, number>}>('look')?.cur?.title ?? 0);
  const now = player.now?.() ?? Math.floor(Date.now() / 1000);
  return data.records<TitleRow>('designation_data', '1').flatMap(row => {
    const id = Number(row.id), rec = owned[String(id)];
    if (!rec || (!rec.permanent && !(rec.expire > now))) return [];
    return [{id, time: rec.permanent ? 0 : rec.expire, state: worn === id ? 1 : 0}];
  });
}

/** 授予称号（secs>0 为限时，否则永久） */
export function grantTitle(player: Player, id: number, secs = 0): void {
  const save = getTitleSave(player);
  const now = player.now?.() ?? Math.floor(Date.now() / 1000);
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
  const now = player.now?.() ?? Math.floor(Date.now() / 1000);
  const rows = data.records<TitleRow>('designation_data', '1');
  for (const [idStr, rec] of Object.entries(save.owned)) {
    if (!rec.permanent && !(rec.expire > now)) continue; // 已过期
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
    registerSystemPush('title', (session) => this.sendList(qctx(session)));
    reg.on(NProto.S12211, (ctx) => this.pushList(ctx));
    reg.on(NProto.S12212, (ctx) => this.onWear(ctx, NProto.R12212));
    reg.on(NProto.S12213, (ctx) => this.onWear(ctx, NProto.R12213));
  }

  private rows(ctx: GameContext): TitleRow[] {
    return ctx.world.deps.data.records<TitleRow>('designation_data', '1');
  }

  /** Qualification uses the real normal-tower/arena/power rankings and one cross-role transaction. */
  refresh(player: Player, _data: GameData, ctx?: GameContext): boolean {
    return !!ctx && settleRankTitles(ctx.world, [player], ctx.session);
  }

  pushList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    if (!this.refresh(player, ctx.world.deps.data, ctx)) return;
    this.sendList(ctx);
  }

  /** 原生列表用“是否有此行”判定拥有；只下发有效且配置存在的称号。 */
  private sendList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    ctx.session.send(NProto.R12211, {arr: buildTitleList(player, ctx.world.deps.data)});
  }

  /** 原生12213穿戴；保留12212已有兼容路径及id0清除，不在穿戴请求中授予或续期。 */
  private onWear(ctx: GameContext, reply: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id);
    const fail = (msg: string): void => ctx.session.send(reply, {res: 0, msg, id: Number.isInteger(id) ? id : 0});
    if (!Number.isSafeInteger(id) || id < 0 || (id === 0 && reply !== NProto.R12212)) return fail('称号不存在');
    if (id !== 0 && !this.rows(ctx).some(row => Number(row.id) === id)) return fail('称号不存在');
    try {
      if (id !== 0 && !uniqueRankTitleAllowed(ctx.world, player, id)) return fail('该称号的榜单资格已失效');
    } catch (error) {
      ctx.world.log.error(`称号资格查询失败 rid=${player.rid}: ${String(error)}`);
      return fail('称号资格暂时无法校验，请重试');
    }
    const save = player.read<TitleSave>('title');
    const now = player.now?.() ?? Math.floor(Date.now() / 1000);
    if (id !== 0) {
      const rec = save?.owned?.[String(id)];
      if (!rec || (!rec.permanent && !(rec.expire > now))) {
        return fail('尚未拥有该称号');
      }
    }
    try {
      player.commitMutation(() => {
        ensureLooks(player);
        getLookSave(player).cur.title = id;
        player.markDirty('look');
      });
    } catch (error) {
      ctx.world.log.error(`称号穿戴保存失败 rid=${player.rid}: ${String(error)}`);
      return fail('称号保存失败，请重试');
    }
    ctx.session.send(reply, { res: 1, msg: reply === NProto.R12213 ? '称号穿戴成功' : '', id });
    const session = Object.create(ctx.session);
    session.player = previewPlayer(player);
    session.send = (cmd: number, value: Record<string, unknown>) => ctx.session.send(cmd, value);
    this.sendList({...ctx, session});
    pushLooks(session);
    pushRoleData(session);
    ctx.world.invalidateRank();
    ctx.world.notifyRoleProfileChanged(player.rid);
    ctx.world.log.info(`称号佩戴 rid=${player.rid} title=${id}`);
  }

  onEnter(ctx: GameContext): void {
    this.pushList(ctx);
  }
}
