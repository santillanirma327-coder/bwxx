import type { GameContext } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import { getMingzhaoSave } from './mingzhaoState.ts';
import type { MingzhaoSave } from './mingzhaoState.ts';
import { MINGZHAO_LOCAL } from './mingzhaoRules.ts';
import { grantByDesc, parseDescriptors } from './rewards.ts';
import { labelToAttr } from './attrs.ts';
import { pushMailList } from '../modules/mail.ts';

export class MingzhaoOrderError extends Error {}
export interface MingzhaoOrderConfig { term_id: number; days: number; charge_id: number; gift_award: unknown }
export interface MingzhaoOrderAward { value: number; award: unknown; award2: unknown }
export function mingzhaoOrderConfig(data: GameData): MingzhaoOrderConfig | undefined {
  const row = data.records<MingzhaoOrderConfig>('rune_order_data', 'order_days')[0];
  if (!row) return;
  if (![row.term_id, row.days, row.charge_id].every(n => Number.isSafeInteger(Number(n)) && Number(n) > 0)) throw new MingzhaoOrderError('冥沼凭证周期配置无效');
  return row;
}
export function mingzhaoOrderAwards(data: GameData, term: number): MingzhaoOrderAward[] {
  const rows = data.records<any>('rune_order_data', 'order_award').filter(row => Number(row.term_id) === term)
    .map(row => ({ value: Number(row.value), award: row.award, award2: row.award2 })).sort((a, b) => a.value - b.value);
  const seen = new Set<number>();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.value) || row.value < 0 || row.value > 65535 || seen.has(row.value)) throw new MingzhaoOrderError('冥沼凭证奖励档位配置无效');
    seen.add(row.value);
  }
  if (!rows.length) throw new MingzhaoOrderError('冥沼凭证奖励档位缺失');
  return rows;
}
export function validateMingzhaoGains(data: GameData, raw: unknown) {
  const descriptors = parseDescriptors(raw), entries = raw && typeof raw === 'object' ? ('type' in raw ? [raw] : Object.values(raw)) : [];
  if (!descriptors.length || descriptors.length !== entries.length) throw new MingzhaoOrderError('冥沼奖励配置不完整');
  for (const d of descriptors) {
    const id = Number(d.base_id), amount = Number(d.num), attr = labelToAttr(d.label);
    if (d.type !== 'gain' || !Number.isSafeInteger(amount) || amount <= 0 ||
      (d.label === 'item' ? !Number.isSafeInteger(id) || id <= 0 || !data.record('item_data', 'get_data', id)
        : attr === undefined || attr >= 0)) throw new MingzhaoOrderError('冥沼奖励配置无效');
  }
  return descriptors;
}
export function mingzhaoLaneHasRewards(raw: unknown): boolean {
  // Original order_award deliberately uses exactly "" for absent ordinary lanes.
  // Missing/null/empty containers remain invalid configuration, as do malformed descriptors.
  return raw !== '';
}
export function grantMingzhaoRewards(ctx: GameContext, raw: unknown) {
  const descriptors = validateMingzhaoGains(ctx.world.deps.data, raw), got = grantByDesc(ctx.session.player!, raw);
  if (got.items.length + got.assets.length !== descriptors.length) throw new MingzhaoOrderError('冥沼奖励发放不完整');
  return got;
}
const unlocked = (ctx: GameContext) => ctx.session.player!.lev >= Number(ctx.world.deps.data.sheet<any>('dungeon_rune_data', 'baseCfg').unlock_lev?.val ?? 175);

/** Caller owns the player transaction, including any expiry mail and the new epoch. */
export function prepareMingzhaoOrder(ctx: GameContext): MingzhaoOrderConfig | undefined {
  const p = ctx.session.player!; if (!unlocked(ctx)) return;
  const config = mingzhaoOrderConfig(ctx.world.deps.data); if (!config) return;
  const s = getMingzhaoSave(p), now = Math.floor(ctx.world.now());
  if (!Number.isSafeInteger(now) || now <= 0) throw new MingzhaoOrderError('冥沼凭证时间无效');
  const end = now + Number(config.days) * 86400;
  if (!Number.isSafeInteger(end)) throw new MingzhaoOrderError('冥沼凭证周期溢出');
  if (!Number.isSafeInteger(s.zlExp) || s.zlExp < 0) throw new MingzhaoOrderError('冥沼凭证经验无效');
  if (!Number.isSafeInteger(s.zlStart) || !Number.isSafeInteger(s.zlEnd) || s.zlStart! <= 0 || s.zlEnd! <= s.zlStart!) {
    s.zlTermId = Number(config.term_id); s.zlStart = now; s.zlEnd = end;
    s.zlAdv = s.zlAdv === 1 ? 1 : 0; s.zlAdvClaimed ??= []; p.markDirty('mingzhao');
    return config;
  }
  if (s.zlTermId !== Number(config.term_id)) throw new MingzhaoOrderError('旧冥沼凭证配置缺失，无法安全结算');
  if (!Array.isArray(s.zlAdvClaimed)) { s.zlAdvClaimed = []; p.markDirty('mingzhao'); }
  if (now < s.zlEnd!) return config;
  const descriptors = mingzhaoOrderAwards(ctx.world.deps.data, s.zlTermId).flatMap(row => {
    if (row.value > s.zlExp) return [];
    const normal = s.zlClaimed.includes(row.value) || !mingzhaoLaneHasRewards(row.award)
      ? [] : validateMingzhaoGains(ctx.world.deps.data, row.award);
    const advanced = s.zlAdv === 1 && !s.zlAdvClaimed?.includes(row.value) && mingzhaoLaneHasRewards(row.award2)
      ? validateMingzhaoGains(ctx.world.deps.data, row.award2) : [];
    return [...normal, ...advanced];
  });
  if (descriptors.length) {
    const attach = { assets: [] as { type: number; val: number }[], items: [] as { base_id: number; bind: number; quantity: number }[] };
    for (const d of descriptors) {
      if (d.label === 'item') attach.items.push({ base_id: Number(d.base_id), bind: Number(d.bind ?? 1), quantity: Number(d.num) });
      else attach.assets.push({ type: labelToAttr(d.label)!, val: Number(d.num) });
    }
    const period = new Date((s.zlStart! + 8 * 3600) * 1000).toISOString().slice(0, 10);
    ctx.world.deps.repo.addMail({ rid: p.rid, title: `冥沼凭证到期补领 ${period}`,
      content: '本期已获得但未领取的普通和已激活进阶奖励已随信补发，未达成档位不补发。新一期已开启。', sender: '系统',
      items: JSON.stringify(attach), created_at: now, expire_at: now + MINGZHAO_LOCAL.credential.settlementMailDays * 86400 });
    p.afterCommit(() => { if (ctx.world.getOnline?.(p.rid)) pushMailList(ctx.world, p.rid); });
  }
  s.zlExp = 0; s.zlClaimed = []; s.zlAdvClaimed = []; s.zlAdv = 0;
  s.zlStart = now; s.zlEnd = end; p.markDirty('mingzhao');
  if (ctx.cmd !== 20920) ctx.session.send(20920, payload(ctx, config, s));
  return config;
}

export function mingzhaoOrderPayload(ctx: GameContext) {
  const config = prepareMingzhaoOrder(ctx), s = getMingzhaoSave(ctx.session.player!);
  return payload(ctx, config, s);
}
function payload(ctx: GameContext, config: MingzhaoOrderConfig | undefined, s: MingzhaoSave) {
  return { id: config ? Number(config.term_id) : 0, end_time: config ? s.zlEnd : 0,
    status: config && ctx.world.now() >= s.zlStart! ? 1 : 0,
    exp: s.zlExp, is_adv: config && s.zlAdv === 1 ? 1 : 0,
    count_award: config ? mingzhaoOrderAwards(ctx.world.deps.data, Number(config.term_id)).map(row => ({ exp: row.value,
      is_reward: s.zlClaimed.includes(row.value) ? 1 : 0, is_adv_reward: s.zlAdvClaimed?.includes(row.value) ? 1 : 0 })) : [] };
}

export function purchaseMingzhaoOrder(ctx: GameContext, quantity: number): ReturnType<typeof grantByDesc> {
  if (quantity !== 1 || !unlocked(ctx)) throw new MingzhaoOrderError('角色175级开启冥沼凭证，每期只能购买一次');
  const config = prepareMingzhaoOrder(ctx); if (!config || Number(config.charge_id) !== 1306) throw new MingzhaoOrderError('冥沼凭证尚未开放');
  const s = getMingzhaoSave(ctx.session.player!); if (s.zlAdv === 1) throw new MingzhaoOrderError('本期冥沼凭证已激活');
  if (ctx.world.now() < s.zlStart!) throw new MingzhaoOrderError('本期冥沼凭证尚未开始');
  const got = grantMingzhaoRewards(ctx, config.gift_award); s.zlAdv = 1; ctx.session.player!.markDirty('mingzhao');
  ctx.session.send(20920, mingzhaoOrderPayload(ctx)); return got;
}
