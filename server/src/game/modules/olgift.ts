/** Creation gifts: twelve cumulative online-time tiers from welfare_data#4. */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { pushRoleData } from './role.ts';

interface OlGiftSave {
  loginTime: number; onlineTime: number; lastTick: number; claimed: number[];
  version?: number; legacyClaimed?: number[];
}
interface Tier { id: number; needTime: number; award: unknown }
const connected = new WeakMap<Player, { at: number; max: number }>();

function ladderOf(ctx: GameContext): Tier[] {
  let total = 0;
  return ctx.world.deps.data.records<Record<string, unknown>>('welfare_data', '4')
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map(row => ({ id: Number(row.id), needTime: total += Math.max(0, Number(row.ol_time)), award: row.award }));
}
function saveOf(player: Player, now: number): OlGiftSave {
  return player.get<OlGiftSave>('olGift', () => ({ loginTime: now, onlineTime: 0, lastTick: now, claimed: [], version: 2 }));
}
/** Persist only actually connected time; old lastTick must never count offline time. */
export function settleOnlineGift(player: Player, now: number, disconnect = false): void {
  const active = connected.get(player);
  if (active) {
    const save = saveOf(player, now), delta = Math.max(0, Math.floor(now - active.at));
    if (delta > 0) {
      if (save.onlineTime < active.max) {
        save.onlineTime = Math.min(active.max, save.onlineTime + delta);
        save.lastTick = now; player.markDirty('olGift');
      }
      active.at = now;
    }
    if (disconnect) connected.delete(player);
  }
}
function initialize(ctx: GameContext): OlGiftSave {
  const player = ctx.session.player!, now = ctx.world.now(), rows = ladderOf(ctx);
  const max = rows.at(-1)?.needTime ?? 0, save = saveOf(player, now);
  if (save.version !== 2) {
    const valid = new Set(rows.map(row => row.id));
    save.legacyClaimed = [...new Set([...(save.legacyClaimed ?? []), ...(save.claimed ?? []).filter(id => !valid.has(id))])];
    save.claimed = [...new Set((save.claimed ?? []).filter(id => valid.has(id)))].sort((a, b) => a - b);
    save.onlineTime = Math.min(max, Math.max(0, Math.floor(Number(save.onlineTime) || 0)));
    save.version = 2; player.markDirty('olGift');
  }
  if (!connected.has(player)) connected.set(player, { at: now, max });
  settleOnlineGift(player, now);
  return save;
}
export class OlGiftModule implements GameModule {
  readonly name = 'olGift';
  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S30110, ctx => this.commit(ctx, () => this.onQuery(ctx)));
    reg.on(NProto.S30111, ctx => this.commit(ctx, () => this.onClaim(ctx)));
  }
  onEnter(ctx: GameContext): void { this.commit(ctx, () => this.onQuery(ctx)); }
  private commit(ctx: GameContext, action: () => void): void {
    const player = ctx.session.player; if (!player) return;
    const prior = connected.get(player), snapshot = prior ? { ...prior } : undefined;
    try { player.commitMutation(action); }
    catch (error) {
      if (snapshot) connected.set(player, snapshot); else connected.delete(player);
      ctx.world.log.error('在线礼包保存失败: ' + String(error));
      if (ctx.cmd === NProto.S30111) ctx.session.send(NProto.R30111, { res: 0, msg: '领奖保存失败，请重试', ol_gift_id: Number(ctx.data.ol_gift_id) });
    }
  }
  private onQuery(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const save = initialize(ctx), rows = ladderOf(ctx), next = rows.find(row => row.needTime > save.onlineTime);
    // Native CGUi adds ol_time through this ID for the next countdown.
    const payload = { ol_gift_id: next?.id ?? rows.at(-1)?.id ?? 0,
      online_time: save.onlineTime, login_time: ctx.world.now(), reward_id_list: save.claimed.map(id => ({ id })) };
    player.afterCommit(() => ctx.session.send(NProto.R30110, payload));
  }
  private onClaim(ctx: GameContext): void {
    const player = ctx.session.player; if (!player) return;
    const id = Number(ctx.data.ol_gift_id), save = initialize(ctx), rows = ladderOf(ctx);
    const fail = (msg: string) => player.afterCommit(() => ctx.session.send(NProto.R30111, { res: 0, msg, ol_gift_id: Number.isSafeInteger(id) && id > 0 ? id : 0 }));
    const tier = rows.find(row => row.id === id);
    if (!Number.isSafeInteger(id) || !tier) return fail('在线礼包档位不存在');
    if (save.claimed.includes(id)) return fail('该奖励已领取');
    if (rows.find(row => !save.claimed.includes(row.id))?.id !== id) return fail('请先领取前一档奖励');
    if (save.onlineTime < tier.needTime) return fail('在线时间不足');
    const got = grantByDesc(player, tier.award);
    save.claimed.push(id); player.markDirty('olGift');
    player.afterCommit(() => {
      ctx.session.send(NProto.R30111, { res: 1, msg: '', ol_gift_id: id });
      pushGainPopup(ctx.session, got); pushRoleData(ctx.session);
    });
    this.onQuery(ctx);
  }
}
