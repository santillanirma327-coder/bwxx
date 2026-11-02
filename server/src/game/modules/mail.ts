/**
 * 邮件系统（协议段 16000-16007）。
 *
 *   16000 S{}                      -> R{sign, mails[]}        拉取邮件列表
 *   16001 S{ids:[{id}]}            -> R{code}/16003            删除已读无附件/已领邮件
 *   16002 S{ids:[{id}]}            -> R{code}/16006            标记已读
 *   16004 S{id}                    -> R{code}/16005            领取单封附件
 *   16007 S{}                      -> R{error_code}           一键领取全部
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { MailRow } from '../../db/repo.ts';
import { addAssets, addByLabel } from '../services/wallet.ts';
import { addItems } from '../services/item.ts';
/** ★★ 「恭喜获得」弹窗 + 资源 attr id 反查 label */
import { pushGainPopup } from '../services/rewards.ts';
import { attrName, resourceLabelOfItem, RES_ITEM_BASE_ID } from '../services/attrs.ts';
import { assertEconomicState, assertEconomicRewardState } from '../services/welfareValidation.ts';

/** 客户端邮件状态: status 0=未读 1=已读; attach_status 0=未领取 1=已领取 */
const CLAIM_FLAG = 2;

/** 16005 means attachment claimed. New arrivals must refresh the native mailbox instead. */
export function pushMailList(world:GameContext['world'],rid:number):void {
  const session=world.getOnline(rid);
  if(session)new MailModule().onEnter({world,session,reply:(cmd,payload)=>session.send(cmd,payload)} as GameContext);
}

interface MailAttach {
  assets: { type: number; val: number }[];
  items: { base_id: number; bind: number; quantity: number; exattr?: unknown[] }[];
}

export class MailModule implements GameModule {
  readonly name = 'mail';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S16000, (ctx) => this.onList(ctx));
    reg.on(NProto.S16001, (ctx) => this.onDelete(ctx));
    reg.on(NProto.S16002, (ctx) => this.onRead(ctx));
    reg.on(NProto.S16004, (ctx) => this.onClaim(ctx));
    reg.on(NProto.S16007, (ctx) => this.onClaimAll(ctx));
  }

  /** 进场推送一次邮件列表，客户端打开邮件界面时也会主动拉 */
  onEnter(ctx: GameContext): void {
    this.onList(ctx);
  }

  private onList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const rows = ctx.world.deps.repo.listMails(player.rid, 100).filter(m=>!m.expire_at||m.expire_at>ctx.world.now());
    ctx.reply(NProto.R16000, {
      sign: 0,
      mails: rows.map((m) => this.toProto(m, player.name)),
    });
  }

  private onRead(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const repo = ctx.world.deps.repo;
    const ids = extractIds(ctx.data.ids);
    const read:number[]=[];
    try { player.commitMutation(() => { for (const id of ids) {
      const m = repo.getMail(id, player.rid);
      if (!m || (m.expire_at && m.expire_at <= ctx.world.now())) continue;
      const claimed = (m.status & CLAIM_FLAG) !== 0;
      repo.updateMailStatus(id, claimed ? CLAIM_FLAG | 1 : 1, { read_at: Math.floor(ctx.world.now()) });read.push(id);
    } }); } catch(error) {
      ctx.world.log.error(`邮件阅读保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.reply(NProto.R16002,{code:0});return;
    }
    ctx.reply(NProto.R16002, { code: 1 });
    ctx.session.send(NProto.R16006,{ids:read.map(id=>({id:BigInt(id)}))});
  }

  private onClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const repo = ctx.world.deps.repo;
    const ids = [toNumber(ctx.data.id)];
    /** ★ 汇总本次领取的所有附件，**最后只弹一次**「恭喜获得」 */
    const all = { items: [] as { base_id: number; num: number }[], assets: [] as { label: string; num: number }[] };
    try { player.commitMutation(() => {
      assertEconomicState(ctx, ['wallet', 'bag']);
      const previous = { ...(player.peek<{res: Record<string, number>}>('wallet')?.res ?? {}) };
      for (const id of ids) {
        const m = repo.getMail(id, player.rid);
        if (!m || (m.expire_at && m.expire_at <= ctx.world.now()) || (m.status & CLAIM_FLAG) !== 0) continue;
        const got = this.grant(player, this.parseAttach(m));
        all.items.push(...got.items); all.assets.push(...got.assets);
        repo.updateMailStatus(id, CLAIM_FLAG | 1, { read_at: Math.floor(ctx.world.now()), claim_at: Math.floor(ctx.world.now()) });
      }
      assertEconomicRewardState(ctx, previous);
    }); } catch (error) {
      ctx.world.log.error(`邮件领奖保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.reply(NProto.R16004, { code: 0 }); return;
    }
    ctx.reply(NProto.R16004, { code: 1 });
    for(const id of ids)if((repo.getMail(id,player.rid)?.status??0)&CLAIM_FLAG)ctx.session.send(NProto.R16005,{id:BigInt(id)});
    /** ★★ 「恭喜获得」弹窗（邮件附件） */
    pushGainPopup(ctx.session, all);
  }

  private onClaimAll(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const repo = ctx.world.deps.repo;
    const rows = repo.listMails(player.rid, 200);
    /** ★ 一键领取同样**只弹一次**（否则几十封邮件会弹出一堆窗口） */
    const all = { items: [] as { base_id: number; num: number }[], assets: [] as { label: string; num: number }[] };
    let count = 0;
    try { player.commitMutation(() => {
      assertEconomicState(ctx, ['wallet', 'bag']);
      const previous = { ...(player.peek<{res: Record<string, number>}>('wallet')?.res ?? {}) };
      for (const m of rows) {
        if ((m.expire_at && m.expire_at <= ctx.world.now()) || (m.status & CLAIM_FLAG) !== 0 || !hasAttach(this.parseAttach(m))) continue;
        const got = this.grant(player, this.parseAttach(m));
        all.items.push(...got.items); all.assets.push(...got.assets); count++;
        repo.updateMailStatus(m.id, CLAIM_FLAG | 1, { read_at: Math.floor(ctx.world.now()), claim_at: Math.floor(ctx.world.now()) });
      }
      assertEconomicRewardState(ctx, previous);
    }); } catch (error) {
      ctx.world.log.error(`邮件批量领奖保存失败 rid=${player.rid}: ${String(error)}`);
      ctx.reply(NProto.R16007, { error_code: 2 }); return;
    }
    ctx.reply(NProto.R16007, { error_code: 1 });
    pushGainPopup(ctx.session, all);
    if (count > 0) {
      ctx.world.log.info(`邮件一键领取 rid=${player.rid} ${count} 封 道具${all.items.length}种/资源${all.assets.length}种`);
    }
  }

  private onDelete(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const repo = ctx.world.deps.repo;
    const ids=extractIds(ctx.data.ids),deleted:number[]=[];
    try { player.commitMutation(()=>{for(const id of ids){
      const m=repo.getMail(id,player.rid);if(!m)continue;
      if(((m.status&CLAIM_FLAG)===0&&hasAttach(this.parseAttach(m)))||m.status===0)continue;
      repo.deleteMail(id,player.rid);deleted.push(id);
    }}); } catch(error) {
      ctx.world.log.error(`邮件删除保存失败 rid=${player.rid}: ${String(error)}`);ctx.reply(NProto.R16001,{code:0});return;
    }
    ctx.reply(NProto.R16001, { code: 1 });
    ctx.session.send(NProto.R16003,{ids:deleted.map(id=>({id:BigInt(id)}))});
  }

  /* ------------------------- 工具 ------------------------- */

  /**
   * 发放附件并**返回发了什么**（用于「恭喜获得」弹窗）。
   *
   * ★ 原来是 `void`，所以调用方拿不到明细、也就发不了 `17021`。
   */
  private grant(
    player: import('../player.ts').Player,
    attach: MailAttach
  ): { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } {
    const got = { items: [] as { base_id: number; num: number }[], assets: [] as { label: string; num: number }[] };
    if (attach.assets.length) {
      addAssets(player, attach.assets);
      /**
       * 附件里的 `assets` 是 `{type, val}`（`type` 是**属性 id**），
       * 弹窗需要 `{label, num}` —— 这里把 attr id 反查成 label。
       */
      for (const a of attach.assets) {
        const label = attrName(Number(a.type));
        got.assets.push({ label, num: Number(a.val) || 0 });
      }
    }
    if (attach.items.length) {
      for (const it of attach.items) {
        const label=resourceLabelOfItem(Number(it.base_id));
        if(label)addByLabel(player,label,Number(it.quantity));else addItems(player,[it]);
        /** ★ 注意字段名是 **`quantity`**，不是 `num`（写成 `num` 会拿到 undefined） */
        got.items.push({ base_id: Number(it.base_id ?? 0), num: Number(it.quantity ?? 0) });
      }
    }
    return got;
  }

  private parseAttach(m: MailRow): MailAttach {
    try {
      const raw = JSON.parse(m.items || '[]') as unknown;
      if (Array.isArray(raw)) return { assets: [], items: raw as MailAttach['items'] };
      const obj = raw as Partial<MailAttach>;
      return { assets: obj.assets ?? [], items: obj.items ?? [] };
    } catch {
      return { assets: [], items: [] };
    }
  }

  private toProto(m: MailRow, toName: string): Record<string, unknown> {
    const attach = this.parseAttach(m);
    return {
      id: BigInt(m.id),
      send_time: m.created_at,
      from_rid: 0n,
      from_name: m.sender,
      to_rid: 0n,
      to_name: toName,
      status: m.status === 0 ? 0 : 1,
      subject: m.title,
      content: m.content,
      // EmailCtrl displays asset.type as an item ID, while durable assets use wallet attribute IDs.
      assets: attach.assets.map((a) => ({ type: Number(Object.entries(RES_ITEM_BASE_ID).find(([,label])=>label===attrName(Number(a.type)))?.[0]??a.type), val: Number(a.val) })),
      items: attach.items.map((i) => ({
        base_id: Number(i.base_id),
        bind: Number(i.bind ?? 1),
        quantity: Number(i.quantity ?? i.quantity ?? 1),
        exattr: Array.isArray(i.exattr) ? i.exattr : [],
      })),
      attach_status: (m.status & CLAIM_FLAG) !== 0 ? 1 : 0,
      is_special: 0,
      mailtype: 1,
    };
  }
}

function hasAttach(a: MailAttach): boolean {
  return a.assets.length > 0 || a.items.length > 0;
}

function extractIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const it of raw) {
    if (typeof it === 'object' && it !== null && 'id' in it) out.push(toNumber((it as { id: unknown }).id));
    else out.push(toNumber(it));
  }
  return out.filter((n) => n > 0);
}

function toNumber(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

