/**
 * 奖励 / 消耗 / 条件 描述符服务。
 *
 * 这是配置表里最通用的公共结构（全库 94,220 处），形态固定:
 *   { "<序号>": { "type": "gain"|"loss"|"cond", "label": "...", "base_id": ..., "bind": 1, "num": ..., "target_value": "..." } }
 * 注意:
 *   - 外层键是字符串序号，不是数组
 *   - 空串 "" 表示"无奖励"，不是空对象
 *   - target_value 是字符串（"40000"），比较前要转数字
 *
 * 用法（新系统发奖/扣费/校验直接复用这三个函数）:
 *   grantByDesc(ctx, player, cfg.award);
 *   if (!costByDesc(ctx, player, cfg.cost)) return fail(ctx, cmd, '资源不足');
 *   if (!checkConds(ctx, player, cfg.cond)) return fail(ctx, cmd, '条件不满足');
 */
import type { Player } from '../player.ts';
import type { World } from '../world.ts';
import { addItem, countItem, removeItem } from './item.ts';
import { addByLabel, addRes, costRes, getByLabel, getRes } from './wallet.ts';
import { RES_ATTR, RES_ITEM_BASE_ID, labelToAttr, resourceLabelOfItem } from './attrs.ts';
import { METHOD_RESOURCES } from './heroMethodState.ts';
import { weekStartOf } from './mingzhaoRules.ts';
import { assertMingzhaoScoreState } from './mingzhaoScoreStateValidation.ts';
import { mingzhaoQuotaLimits } from './mingzhaoQuotaStateValidation.ts';

export interface Descriptor {
  type: string;
  label: string;
  base_id?: number;
  bind?: number;
  num?: number;
  target?: string | number;
  target_value?: string;
}

/** 把配置表里的 award/loss/cond 原始值解析成数组 */
export function parseDescriptors(raw: unknown): Descriptor[] {
  if (raw === null || raw === undefined) return [];
  if (typeof raw === 'string') return []; // "" = 无
  if (Array.isArray(raw)) return raw.filter(isDescriptor) as Descriptor[];
  if (typeof raw !== 'object') return [];
  const obj = raw as Record<string, unknown>;
  // 单条描述符（含 type 字段）直接返回
  if (typeof obj.type === 'string') return isDescriptor(obj) ? [obj as unknown as Descriptor] : [];
  const out: Descriptor[] = [];
  for (const v of Object.values(obj)) {
    if (isDescriptor(v)) out.push(v as unknown as Descriptor);
  }
  return out;
}

function isDescriptor(v: unknown): v is Descriptor {
  return v !== null && typeof v === 'object' && typeof (v as { type?: unknown }).type === 'string';
}

export interface GrantResult {
  items: { base_id: number; num: number }[];
  assets: { label: string; num: number }[];
}

/** 发放奖励（只处理 type=gain） */
export function grantByDesc(player: Player, raw: unknown): GrantResult {
  const result: GrantResult = { items: [], assets: [] };
  for (const d of parseDescriptors(raw)) {
    if (d.type !== 'gain') continue;
    const num = Math.trunc(Number(d.num) || 0);
    if (num === 0) continue;
    if (d.label === 'item') {
      const baseId = Number(d.base_id);
      if (!Number.isFinite(baseId) || baseId <= 0) continue;
      /**
       * ★★★ **资源伪道具**（`group=17`：经验/元宝/铜钱/武将经验/游历值…）要走钱包，
       *   不能当道具塞背包 —— 否则"主线打完什么都没掉"（用户实测，见 `attrs.ts`
       *   的 `RES_ITEM_BASE_ID` 长注释）。
       */
      const resLabel = resourceLabelOfItem(baseId);
      if (resLabel) {
        if (addByLabel(player, resLabel, num)) result.assets.push({ label: resLabel, num });
        continue;
      }
      addItem(player, baseId, num, Number(d.bind ?? 1));
      result.items.push({ base_id: baseId, num });
    } else {
      if (addByLabel(player, d.label, num)) result.assets.push({ label: d.label, num });
    }
  }
  return result;
}

/** 检查是否付得起（不扣） */
export function canAfford(player: Player, raw: unknown): { ok: boolean; lack?: Descriptor } {
  const plan = costPlan(raw);
  if (!plan) return { ok: false };
  for (const cost of plan) {
    const balance = cost.kind === 'item' ? countItem(player, cost.id) : getRes(player, cost.id);
    if (!Number.isSafeInteger(balance) || balance < cost.num) return { ok: false, lack: cost.descriptor };
  }
  return { ok: true };
}

interface PlannedCost {
  kind: 'item' | 'resource';
  id: number;
  num: number;
  descriptor: Descriptor;
}

function costPlan(raw: unknown): PlannedCost[] | null {
  if (raw !== null && raw !== undefined && raw !== '' && typeof raw !== 'object') return null;
  if (raw && typeof raw === 'object') {
    const entries = Array.isArray(raw) ? raw : 'type' in raw ? [raw] : Object.values(raw);
    if (entries.some(entry => !isDescriptor(entry) || !['gain', 'loss', 'cond'].includes(entry.type))) return null;
  }
  const costs = new Map<string, PlannedCost>();
  for (const d of parseDescriptors(raw)) {
    if (d.type !== 'loss') continue;
    if ((typeof d.num !== 'number' && typeof d.num !== 'string') || (typeof d.num === 'string' && !d.num.trim())) return null;
    const num = Number(d.num);
    if (!Number.isSafeInteger(num) || num < 0) return null;
    const baseId = Number(d.base_id);
    if (d.label === 'item' && (!Number.isSafeInteger(baseId) || baseId <= 0)) return null;
    const label = d.label === 'item' ? resourceLabelOfItem(baseId) : d.label;
    const kind = d.label === 'item' && !label ? 'item' : 'resource';
    const id = kind === 'resource' ? labelToAttr(label!) : baseId;
    if (id === undefined || !Number.isSafeInteger(id) || (kind === 'resource' && id >= 0)) return null;
    if (num === 0) continue;
    // Resource aliases and repeated item rows must share one affordability check.
    const key = `${kind}:${id}`;
    const total = (costs.get(key)?.num ?? 0) + num;
    if (!Number.isSafeInteger(total)) return null;
    costs.set(key, { kind, id, num: total, descriptor: d });
  }
  return [...costs.values()];
}

/** 扣消耗（只处理 type=loss），全部够才扣，否则原样返回 false */
export function costByDesc(player: Player, raw: unknown): boolean {
  const check = canAfford(player, raw);
  if (!check.ok) return false;
  for (const cost of costPlan(raw)!) {
    const paid = cost.kind === 'item' ? removeItem(player, cost.id, cost.num) : costRes(player, cost.id, cost.num);
    if (!paid) throw new Error(`Validated cost could not be paid: ${cost.kind}:${cost.id}`);
  }
  return true;
}

export interface CondResult {
  ok: boolean;
  failed?: Descriptor;
  reason?: string;
}

/* ------------------------------------------------------------------ */
/* 战利品提示（协议 17021 notice_type=4）                                */
/* ------------------------------------------------------------------ */

/**
 * 资源 label -> item_data 里的「伪道具」base_id（group=17 的那批）。
 * 战斗胜利结算面板（HangupUi/背包 showFightSuccess）读的就是 17021 里的 base_id，
 * 再用 item_data 取图标，所以经验和资源必须借这些假道具 id 才能显示出来。
 */
const RES_ITEM_ID: Record<string, number> = { explore_val: 14 };
for (const [baseId, label] of Object.entries(RES_ITEM_BASE_ID)) {
  RES_ITEM_ID[label] = Number(baseId);
  const attr = labelToAttr(label);
  if (attr !== undefined && attr < 0) RES_ITEM_ID[String(attr)] = Number(baseId);
}
// Method books have native asset labels and compatible wallet balances, but
// remain real bag items. Add notice mappings without making them pseudo-items.
for (const [baseId, resource] of Object.entries(METHOD_RESOURCES)) {
  RES_ITEM_ID[resource.label] = Number(baseId);
  RES_ITEM_ID[resource.key] = Number(baseId);
}

/**
 * 把一次结算的奖励整理成 17021 的格式并下发。
 * `list` 里既可以是真道具（{base_id,num}），也可以是资源（{label,num} / {baseId,num}）。
 *
 * ★ 客户端 `BackpackCtrl.scmd17021`: notice_type=4 时存进 `fightRwData`，
 *   战斗动画播完后 `showFightSuccess()` 用它填「获得奖励」栏 → 不推这个包奖励栏就是空的。
 */
export function pushNotice(
  session: { send: (cmd: number, data: Record<string, unknown>) => void },
  list: { base_id?: number; baseId?: number; label?: string; num: number }[]
): void {
  const out: { base_id: number; num: number }[] = [];
  for (const it of list) {
    const num = Math.trunc(Number(it.num) || 0);
    if (num <= 0) continue;
    let baseId = Number(it.base_id ?? it.baseId ?? 0);
    if (!baseId && it.label) baseId = RES_ITEM_ID[it.label] ?? 0;
    if (!baseId) {
      const attrId = it.label ? labelToAttr(it.label) : undefined;
      if (attrId !== undefined && attrId < 0) baseId = RES_ITEM_ID[String(attrId)] ?? 0;
    }
    if (baseId > 0) out.push({ base_id: baseId, num });
  }
  if (out.length === 0) return;
  session.send(17021, { notice_type: 4, list: out });
}

/** 资源 label / attr id -> 伪道具 base_id（外部系统发结算奖励时可用） */
export function labelItemId(label: string | number): number {
  return RES_ITEM_ID[String(label)] ?? 0;
}

/** Plan an exact native 17021 quantity before a caller commits any reward.
 * Each quantity and the non-empty list length are signed int32/int16 on wire.
 */
export function splitRewardQuantity(baseId: number, quantity: number): {base_id: number; num: number}[] {
  if (!Number.isSafeInteger(baseId) || baseId < 1 || baseId > 0x7fffffff
    || !Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError('奖励编号或数量无效');
  const count = Math.ceil(quantity / 0x7fffffff);
  if (count > 0x7fff) throw new RangeError('奖励数量超过客户端显示容量');
  return Array.from({length: count}, (_, index) => ({base_id: baseId, num: Math.min(0x7fffffff, quantity - index * 0x7fffffff)}));
}

/* ------------------------------------------------------------------ */
/* ★★ 通用「恭喜获得」弹窗（协议 17021 notice_type=1）                    */
/* ------------------------------------------------------------------ */

/**
 * 把奖励整理成 `17021` 的 `list`（真道具 + 资源伪道具混在一起）。
 * 跟 `pushNotice` 一样的换算逻辑，但**返回数组**而不是直接下发。
 */
function toNoticeList(
  items: { base_id?: number; baseId?: number; label?: string; num: number }[]
): { base_id: number; num: number }[] {
  const out: { base_id: number; num: number }[] = [];
  for (const it of items) {
    const num = Math.trunc(Number(it.num) || 0);
    if (num <= 0) continue;
    let baseId = Number(it.base_id ?? it.baseId ?? 0);
    if (!baseId && it.label) baseId = RES_ITEM_ID[it.label] ?? 0;
    if (!baseId) {
      const attrId = it.label ? labelToAttr(it.label) : undefined;
      if (attrId !== undefined && attrId < 0) baseId = RES_ITEM_ID[String(attrId)] ?? 0;
    }
    if (baseId > 0) out.push({ base_id: baseId, num });
  }
  return out;
}

/**
 * ★★ **通用「恭喜获得」弹窗**（客户端 `BackpackCtrl.showAwGUi` → `ViewConst.backpackGetAwardTipsUi`）。
 *
 * 客户端 `scmd17021`：
 * ```js
 * scmd17021 = function(t) {
 *   var e = t.netData;
 *   if (0 != e.notice_type) {
 *     if (1 == e.notice_type || 9 == e.notice_type) return void this.showAwGUi(e.list);
 *     if (2 != e.notice_type) { … }
 *     if (4 == e.notice_type) return void (this.fightRwData = e);   // 战斗结算（pushNotice 用这个）
 *     …
 *   }
 * }
 * ```
 *
 * 所以：
 *   - **`notice_type = 1`** → **通用「恭喜获得」弹窗**（抽卡 / 购买 / 领奖 / 神器…都用它）
 *   - `notice_type = 2` → 不弹（静默）
 *   - `notice_type = 3` → 飘字 + 弹窗
 *   - `notice_type = 4` → 战斗结算面板（`pushNotice`）
 *
 * 用法（在给出奖励的地方调一次即可）：
 * ```ts
 * const got = grantByDesc(player, row.award);
 * pushGainPopup(session, got);          // ← 玩家就会看到「恭喜获得」
 * ```
 *
 * `more` 用于额外补充（比如抽卡时把武将本体也展示出来）。
 */
export function pushGainPopup(
  session: { send: (cmd: number, data: Record<string, unknown>) => void } | undefined,
  got: GrantResult | { items?: { base_id?: number; num: number }[]; assets?: { label: string; num: number }[] },
  more: { base_id?: number; baseId?: number; label?: string; num: number }[] = []
): void {
  if (!session) return;
  const raw: { base_id?: number; baseId?: number; label?: string; num: number }[] = [];
  for (const it of got.items ?? []) raw.push({ base_id: it.base_id, num: Number(it.num) });
  for (const a of got.assets ?? []) raw.push({ label: a.label, num: Number(a.num) });
  for (const m of more) raw.push(m);
  const list = toNoticeList(raw);
  if (list.length === 0) return;
  session.send(17021, { notice_type: 1, list });
}

/**
 * 静默发放（`notice_type = 2`）—— 用于**不该弹窗**的奖励
 * （挂机持续产出、邮件附件之类），避免刷屏。
 */
export function pushSilentGain(
  session: { send: (cmd: number, data: Record<string, unknown>) => void } | undefined,
  got: GrantResult
): void {
  if (!session) return;
  const list = toNoticeList([
    ...(got.items ?? []).map((i) => ({ base_id: i.base_id, num: Number(i.num) })),
    ...(got.assets ?? []).map((a) => ({ label: a.label, num: Number(a.num) })),
  ]);
  if (list.length === 0) return;
  session.send(17021, { notice_type: 2, list });
}

export interface CondOptions {
  /** 遇到未实现的 cond label 时是否判定为不通过（默认 false = 放行，避免未实现的系统卡住玩法） */
  strict?: boolean;
}

/** 校验条件（type=cond）。已实现常见 label，未实现的默认放行。 */
export function checkConds(ctx: { world: World }, player: Player, raw: unknown, opts: CondOptions = {}): CondResult {
  if (opts.strict && raw !== undefined && raw !== null && raw !== '') {
    if (typeof raw !== 'object') return { ok: false, reason: '条件配置无效' };
    const entries = Array.isArray(raw) ? raw : 'type' in raw ? [raw] : Object.values(raw);
    if (entries.some(entry => !isDescriptor(entry) || entry.type !== 'cond'
      || typeof entry.label !== 'string' || entry.label.length === 0))
      return { ok: false, reason: '条件配置无效' };
  }
  const conds = parseDescriptors(raw).filter((d) => d.type === 'cond');
  for (const c of conds) {
    const need = Number(c.target_value);
    if (opts.strict && ['lev', 'vip_lev', 'dungeon_rune_week_score', 'kfdan_level'].includes(c.label)
      && (!['string', 'number'].includes(typeof c.target_value) || String(c.target_value).trim() === ''
        || !Number.isSafeInteger(need) || need < 0))
      return { ok: false, failed: c, reason: '条件门槛无效' };
    switch (c.label) {
      case 'lev':
        if (player.lev < need) return { ok: false, failed: c, reason: `需要等级 ${need}` };
        break;
      case 'vip_lev':
        if (player.row.vip_lev < need) return { ok: false, failed: c, reason: `需要 VIP ${need}` };
        break;
      case 'fight_capacity':
        // 服务端暂无战力计算，交由上层补充
        if (opts.strict) return { ok: false, failed: c, reason: `未实现的条件类型: ${c.label}` };
        break;
      case 'week_day': {
        /**
         * ★ 配置里有两种写法：
         *   单个数字 `"4"`、或**数组** `"[4,6,7]"`（四国之路/秘境就是数组）。
         *   原来只处理了数字，数组会被 `Number("[4,6,7]")` 变成 NaN 从而**永远放行**。
         */
        /**
         * ★ 星期换算：`Date.getDay()` 是 **0=周日**，而配置用 **ISO 记法 1=周一 … 7=周日**。
         *   不换算的话「周日」两边对不上（`getDay()` 给 0，配置写 7）。
         */
        const jsDay = new Date((ctx.world.now() + 8*3600) * 1000).getUTCDay();
        const day = jsDay === 0 ? 7 : jsDay;
        const raw2 = String(c.target_value ?? '');
        if (opts.strict) {
          let parsed: unknown;
          try { parsed = JSON.parse(raw2); } catch { return { ok: false, failed: c, reason: '开放星期配置无效' }; }
          const strictDays = Array.isArray(parsed) ? parsed : [parsed];
          if (!strictDays.length || strictDays.some(value => typeof value !== 'number'
            || !Number.isInteger(value) || value < 1 || value > 7))
            return { ok: false, failed: c, reason: '开放星期配置无效' };
        }
        const days = raw2.startsWith('[')
          ? raw2.replace(/[[\]]/g, '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n))
          : [Number(raw2)].filter((n) => Number.isFinite(n));
        if (days.length > 0 && !days.includes(day)) {
          /** 索引 1~7，实测踩过：显示成「周7」而不是「周日」 */
          const names = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
          return { ok: false, failed: c, reason: `仅在 ${days.map((d) => names[d] ?? `周${d}`).join('/')} 开放` };
        }
        break;
      }
      case 'dungeon_rune_week_score': {
        try { assertMingzhaoScoreState(player, mingzhaoQuotaLimits(ctx.world.deps.data)); }
        catch { return { ok: false, failed: c, reason: '冥沼积分存档异常，请联系管理员修复' }; }
        const saved = player.read<{ weekStart?: unknown; score?: unknown }>('mingzhao');
        const week = weekStartOf(Math.floor(ctx.world.now()));
        const score = saved?.weekStart === week && typeof saved.score === 'number' && Number.isSafeInteger(saved.score) && saved.score >= 0
          ? saved.score : 0;
        if (!Number.isSafeInteger(need) || need < 0 || score < need)
          return { ok: false, failed: c, reason: `需要冥沼周积分 ${need}` };
        break;
      }
      case 'kfdan_level': {
        // Cross-server rank is intentionally unavailable in this service. Configured
        // level 0 is unrestricted; positive thresholds cannot be proven locally.
        if (!Number.isSafeInteger(need) || need < 0 || (opts.strict && need > 0))
          return { ok: false, failed: c, reason: `未满足段位等级 ${need}` };
        break;
      }
      case 'realm':
        // 转生/境界：target 是属性 id，target_value 形如 "[{2,1}]"，服务端还没有该系统 → 放行
        if (opts.strict) return { ok: false, failed: c, reason: `未实现的条件类型: ${c.label}` };
        break;
      case 'realm_equal':
        if (opts.strict) return { ok: false, failed: c, reason: `未实现的条件类型: ${c.label}` };
        break;
      default:
        if (opts.strict) return { ok: false, failed: c, reason: `未实现的条件类型: ${c.label}` };
        break;
    }
  }
  return { ok: true };
}

/** 便捷: 给玩家加资源（按 attr id） */
export function grantRes(player: Player, attrId: number, num: number): void {
  addRes(player, attrId, num);
}

export function resOf(player: Player, attrId: number): number {
  return getRes(player, attrId);
}

export { RES_ATTR };
