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
import { grantMailItems, prepareMailItem, type MailItemGrant } from '../services/mailItems.ts';
import { pushGainPopup, labelItemId } from '../services/rewards.ts';
import { resourceLabelOfItem, RES_ITEM_BASE_ID, LABEL_ATTR } from '../services/attrs.ts';
import { assertEconomicState, assertEconomicRewardState } from '../services/welfareValidation.ts';
import { METHOD_RESOURCES, methodBalance } from '../services/heroMethodState.ts';
import {assertMirrorMailReceipts} from '../services/duanMirrorSeason.ts';
import {assertWarlordsMailReceipts} from '../services/warlordsAwards.ts';

/** 客户端邮件状态: status 0=未读 1=已读; attach_status 0=未领取 1=已领取 */
const CLAIM_FLAG = 2;

/** 16005 means attachment claimed. New arrivals must refresh the native mailbox instead. */
export function pushMailList(world:GameContext['world'],rid:number):void {
  const session=world.getOnline(rid);
  if(session)new MailModule().onEnter({world,session,reply:(cmd,payload)=>session.send(cmd,payload)} as GameContext);
}

interface MailAttach {
  assets: { type: number; val: number }[];
  items: MailItemGrant[];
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
      mails: rows.map((m) => this.toProto(m, player.name, ctx)),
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
      assertMirrorMailReceipts(ctx,ids);
      assertWarlordsMailReceipts(ctx,ids);
      assertEconomicState(ctx, ['wallet', 'bag']);
      const previous = { ...(player.peek<{res: Record<string, number>}>('wallet')?.res ?? {}) };
      for (const id of ids) {
        const m = repo.getMail(id, player.rid);
        if (!m || (m.expire_at && m.expire_at <= ctx.world.now()) || (m.status & CLAIM_FLAG) !== 0) continue;
        const attach = this.parseAttach(m); this.validateItems(ctx, attach);
        const got = this.grant(ctx, attach);
        all.items.push(...got.items); all.assets.push(...got.assets);
        repo.updateMailStatus(id, CLAIM_FLAG | 1, { read_at: Math.floor(ctx.world.now()), claim_at: Math.floor(ctx.world.now()) });
      }
      if (all.items.length + all.assets.length > 0x7fff) throw Error('邮件奖励条目超过客户端容量');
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
      assertMirrorMailReceipts(ctx,rows.map(m=>m.id));
      assertWarlordsMailReceipts(ctx,rows.map(m=>m.id));
      assertEconomicState(ctx, ['wallet', 'bag']);
      const previous = { ...(player.peek<{res: Record<string, number>}>('wallet')?.res ?? {}) };
      for (const m of rows) {
        if ((m.expire_at && m.expire_at <= ctx.world.now()) || (m.status & CLAIM_FLAG) !== 0) continue;
        const attach = this.parseAttach(m); this.validateItems(ctx, attach);
        if (!hasAttach(attach)) continue;
        const got = this.grant(ctx, attach);
        all.items.push(...got.items); all.assets.push(...got.assets); count++;
        repo.updateMailStatus(m.id, CLAIM_FLAG | 1, { read_at: Math.floor(ctx.world.now()), claim_at: Math.floor(ctx.world.now()) });
      }
      if (all.items.length + all.assets.length > 0x7fff) throw Error('邮件奖励条目超过客户端容量');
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
    ctx: GameContext,
    attach: MailAttach
  ): { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } {
    const player = ctx.session.player!;
    const got = { items: [] as { base_id: number; num: number }[], assets: [] as { label: string; num: number }[] };
    const methods = Object.entries(METHOD_RESOURCES).map(([base, resource]) => {
      const baseId = Number(base);
      const gain = attach.assets.filter(a => String(a.type) === resource.key).reduce((n, a) => n + a.val, 0)
        + attach.items.filter(i => i.base_id === baseId).reduce((n, i) => n + i.quantity, 0);
      return {baseId, gain, before: gain ? methodBalance(player, baseId) : 0};
    });
    if (attach.assets.length) {
      addAssets(player, attach.assets);
      // The reward mapper accepts numeric attribute IDs; attrName is not a
      // configuration label for resources such as horse_soul or ancient_iron.
      // Mail assets are uint32, while each native popup quantity is int32.
      for (const a of attach.assets) {
        let remaining = a.val;
        while (remaining > 0) {
          const num = Math.min(remaining, 0x7fffffff);
          got.assets.push({ label: String(a.type), num });
          remaining -= num;
        }
      }
    }
    if (attach.items.length) {
      for (const it of attach.items) {
        const label=resourceLabelOfItem(Number(it.base_id));
        if(label)addByLabel(player,label,Number(it.quantity));
        /** ★ 注意字段名是 **`quantity`**，不是 `num`（写成 `num` 会拿到 undefined） */
        got.items.push({ base_id: Number(it.base_id ?? 0), num: Number(it.quantity ?? 0) });
      }
      grantMailItems(ctx, attach.items.filter(it => !resourceLabelOfItem(it.base_id)));
    }
    for (const {baseId, gain, before} of methods) if (gain && (before + gain > 0xffffffff || methodBalance(player, baseId) !== before + gain))
      throw Error('邮件兵法材料合计超限或未完整到账');
    return got;
  }

  private parseAttach(m: MailRow): MailAttach {
    const raw: unknown = JSON.parse(m.items === '' ? '[]' : m.items);
    const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
    const integer = (v: unknown, min: number, max = 0x7fffffff): number => {
      if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) throw Error('邮件附件数值无效');
      const n = Number(v);
      if (!Number.isSafeInteger(n) || n < min || n > max) throw Error('邮件附件数值超限');
      return n;
    };
    let assets: unknown[], items: unknown[];
    if (Array.isArray(raw)) {
      // Original sendSystemMail/GM stores assets and items in the same array.
      assets = raw.filter(v => object(v) && 'type' in v && !('base_id' in v));
      items = raw.filter(v => !(object(v) && 'type' in v && !('base_id' in v)));
    } else {
      if (!object(raw) || !('assets' in raw || 'items' in raw)) throw Error('邮件附件结构无效');
      assets = 'assets' in raw ? raw.assets : [];
      items = 'items' in raw ? raw.items : [];
      if (!Array.isArray(assets) || !Array.isArray(items)) throw Error('邮件附件列表无效');
    }
    if (assets.length > 0x7fff || items.length > 0x7fff) throw Error('邮件附件列表超过客户端容量');
    return {
      assets: assets.map(a => {
        if (!object(a) || 'base_id' in a) throw Error('邮件资产条目无效');
        // R16000 assets.val is uint32; physical item quantities remain int32.
        const type = integer(a.type, -0x80000000), val = integer(a.val, 1, 0xffffffff);
        if (type >= 0 || !Object.values(LABEL_ATTR).includes(type) || !labelItemId(type)) throw Error('邮件资源未支持');
        return { type, val };
      }),
      items: items.map(i => {
        if (!object(i) || 'type' in i) throw Error('邮件道具条目无效');
        const base_id = integer(i.base_id, 1);
        const quantity = integer(i.quantity === undefined ? (i.num === undefined ? 1 : i.num) : i.quantity, 1);
        const bind = integer(i.bind === undefined ? 1 : i.bind, 0, 1);
        const lev = i.lev === undefined ? undefined : integer(i.lev, 0, 0x7fff);
        if (i.quantity !== undefined && i.num !== undefined && integer(i.num, 1) !== quantity) throw Error('邮件道具数量冲突');
        if (i.exattr !== undefined && !Array.isArray(i.exattr)) throw Error('邮件道具属性无效');
        const exattr = i.exattr?.map((a: unknown) => {
          if (!object(a) || (a.desc !== undefined && typeof a.desc !== 'string')) throw Error('邮件道具属性无效');
          return {
            type: integer(a.type, -0x8000, 0x7fff),
            target: integer(a.target === undefined ? 0 : a.target, -0x80000000),
            value: integer(a.value === undefined ? 0 : a.value, 0, 0xffffffff),
            desc: a.desc ?? '',
          };
        });
        if (RES_ITEM_BASE_ID[base_id] && !resourceLabelOfItem(base_id)) throw Error('邮件资源道具未支持');
        return { base_id, quantity, bind, ...(lev === undefined ? {} : {lev}), ...(exattr === undefined ? {} : { exattr }) };
      }),
    };
  }

  private validateItems(ctx: GameContext, attach: MailAttach): void {
    for (const item of attach.items) prepareMailItem(ctx, item);
  }

  private toProto(m: MailRow, toName: string, ctx: GameContext): Record<string, unknown> {
    // Keep damaged evidence visible/readable, never rewrite it as an empty save.
    // Claim and deletion use the strict parser and refuse the original row.
    let attach: MailAttach;
    try { attach = this.parseAttach(m); this.validateItems(ctx, attach); }
    catch { attach = { assets: [], items: [] }; }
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
      assets: attach.assets.map(a => ({type: labelItemId(a.type) || a.type, val: a.val})),
      items: attach.items.map((i) => ({
        base_id: Number(i.base_id),
        bind: Number(i.bind ?? 1),
        quantity: i.quantity,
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

