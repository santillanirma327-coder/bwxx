import {heroLinkEffective,heroLinkPeer} from '../services/heroLinkState.ts';
/**
 * ★★ **英魂**（`20090` 激活 / `20091` 升级）—— 2026-10-05 新增。
 *
 * > ⚠️ 这一对协议在缺口清单里被标成"魂石"，**其实是英魂**（司马懿英魂、低阶游魂…）。
 * > 反查依据：客户端 `send20090`（@23976）/ `send20091`（@23981）用的是
 * > `sendMsg(NProtoNum.**R**20090, …)`（常量名是 R 前缀，只搜 `S20090` 会漏掉）。
 *
 * ## 数据模型
 *
 * - **激活**：`hero_brave_soul_data#soul_data[武将base_id] = {name, is_open, loss, icon}`
 *   （`loss` = 低阶游魂 `1000600` ×50）→ `hero.brave_soul_status = 1`；
 *   前置：`soul_info.unlock_role_lev = 110`（角色等级）、`active_star = 10`（武将星级）、
 *   且 `soul_data[base].is_open === 1`（该武将**有没有**英魂）；
 * - **升级**：`hero_brave_soul_data#soul_str[{career*1000 + brave_soul_lev}]`
 *   —— 见客户端 `heroSoulUpCfg(career, soul_lev)` @81770-81773：
 *   `{career, lev, star, attr, power, loss_hero_num, loss}`；
 *   - `loss` = 游魂道具（`1000600` 低阶 → 后面换成 `1000620`）；
 *   - `loss_hero_num` = **额外要吃的同名武将个数**（客户端 `getSoulCostList` @23962-23975）；
 * - **属性/战力**：`soul_str.attr`（`27/28` 暴击/抗暴、`51/53` 生命/攻击万分比、`77~79`…）
 *   + `soul_str.power` —— 进 `heroAttrs` / `heroFightCapacity`，见 `fighting.ts: soulAttrOf`。
 *
 * ⚠️ `soul_str` 里 `star = 10`（1000~1035）和 `star = 15`（1030~1035）**ID 段重叠**，
 * 同一个 `career*1000 + lev` 只会命中一行；客户端就是按这个键**精确取**的
 * （`heroSoulUpCfg` 里 `i[1e3*t+e]`），所以我们照抄，不做 star 匹配。
 *
 * ## ★★ 有意不做的一件事：`loss_hero_num`（吃同名武将）
 *
 * `soul_str` 里 `lev = 9` / `lev = 34` 两行的 `loss` 是**空串**，改为
 * `loss_hero_num = 1 / 2` —— 客户端 `getSoulCostList`（@23962-23975）会把
 * **同名武将**当成消耗品列进去。**我们不扣**，原因：
 * 本服没有"武将碎片/多余同名卡"这层保护，直接按 `base_id` 删武将极易**误删玩家的主力**
 * （尤其是同一张卡有多个实例时无法区分"用哪个"）。宁可**少收材料**（关卡照常能升），
 * 也不做有破坏性的扣除。将来要补的话，应当由客户端在 `loss_list` 里**明确指定要献祭的实例 id**，
 * 服务端再按 id 校验并删除。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { findHero } from './hero.ts';
import { canAfford, costByDesc } from '../services/rewards.ts';
import { resourceLabelOfItem } from '../services/attrs.ts';
import { markSystemDirty } from '../services/systemSync.ts';
import { pushRoleData } from './role.ts';
import { attrFighting } from '../services/fighting.ts';

/** `soul_str` 的一行 */
export interface SoulStrRow {
  career?: number;
  lev?: number;
  star?: number;
  attr?: Record<string, unknown> | string;
  power?: number | string;
  loss_hero_num?: number;
  loss?: unknown;
}

/** `soul_data[base_id]` 的一行 */
export interface SoulDataRow {
  name?: string;
  is_open?: number;
  loss?: unknown;
  icon?: number;
}

/** `hero_brave_soul_data#soul_str[career*1000 + lev]`（客户端 `heroSoulUpCfg` 同口径） */
export function soulStrOf(data: GameData, career: number, soulLev: number): SoulStrRow | null {
  return data.record<SoulStrRow>('hero_brave_soul_data', 'soul_str', career * 1000 + soulLev) ?? null;
}

/** `hero_brave_soul_data#soul_data[武将base_id]` */
export function soulDataOf(data: GameData, heroBaseId: number): SoulDataRow | null {
  return data.record<SoulDataRow>('hero_brave_soul_data', 'soul_data', heroBaseId) ?? null;
}

/** 英魂系统的门槛常量（`soul_info`） */
export function soulInfoOf(data: GameData): {
  unlockRoleLev: number;
  thresholdLev: number;
  thresholdStar: number;
  activeWakeLev: number;
  activeStar: number;
  maxLev: number;
} {
  const g = (key: string, dft: number): number => {
    const row = data.record<{ val?: unknown }>('hero_brave_soul_data', 'soul_info', key);
    const v = Number(row?.val ?? NaN);
    return Number.isFinite(v) ? v : dft;
  };
  return {
    unlockRoleLev: g('unlock_role_lev', 110),
    thresholdLev: g('threshold_lev', 30),
    thresholdStar: g('threshold_star', 15),
    activeWakeLev: g('active_wake_lev', 1),
    activeStar: g('active_star', 10),
    /** 等级上限：`soul_str` 里该职业的最大 `lev`（实测 35） */
    maxLev: maxSoulLev(data),
  };
}

/** `soul_str` 里出现过的最大 `lev`（= 英魂等级上限，实测 35） */
function maxSoulLev(data: GameData): number {
  let max = 0;
  for (const row of data.records<SoulStrRow>('hero_brave_soul_data', 'soul_str')) {
    const lev = Number(row.lev ?? 0);
    if (lev > max) max = lev;
  }
  return max > 0 ? max : 35;
}

/**
 * **英魂属性**（`soul_str.attr`，含 `power`）—— `attrFighting` 把 `power` 之外的键按权重折算，
 * `power` 单独加（客户端面板上的"英魂战力"就是这个数）。
 */
export function soulAttrOf(
  data: GameData,
  hero: { career?: number; brave_soul_status?: unknown; brave_soul_lev?: unknown }
): { flat: Record<string, number>; power: number } {
  const flat: Record<string, number> = {};
  if (Number(hero?.brave_soul_status ?? 0) !== 1) return { flat, power: 0 };
  const row = soulStrOf(data, Number(hero?.career ?? 0), Number(hero?.brave_soul_lev ?? 0));
  if (!row) return { flat, power: 0 };
  const power = Math.max(0, Math.trunc(Number(row.power ?? 0)) || 0);
  if (row.attr && typeof row.attr === 'object') {
    for (const [k, v] of Object.entries(row.attr)) flat[k] = (flat[k] ?? 0) + (Number(v) || 0);
  }
  return { flat, power };
}

export class BraveSoulModule implements GameModule {
  readonly name = 'braveSoul';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S20090, (ctx) => this.onActivate(ctx));
    reg.on(NProto.S20091, (ctx) => this.onUpgrade(ctx));
  }

  /**
   * `S20090 {hero_id}` → `R20090 {res, msg, hero_id, brave_soul_status}`
   *
   * 消耗 `soul_data[base_id].loss`（低阶游魂 ×50），激活后 `status = 1`。
   */
  private onActivate(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const reply = (res: number, msg: string, status: number): void =>
      ctx.session.send(NProto.R20090, { res, msg, hero_id: heroId, brave_soul_status: status });
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在', 0);
    if(ctx.world.deps.data.record<any>('hero_data','heroBase',hero.base_id)?.realm===5&&(!heroLinkPeer(ctx.world.deps.data,player,hero.id)||heroLinkEffective(ctx.world.deps.data,player,hero).star<soulInfoOf(ctx.world.deps.data).activeStar))return reply(0,'请先链接达到英魂激活星级的武将',0);
    if (Number(hero.brave_soul_status) === 1) return reply(0, '英魂已经激活了', 1);

    const data = ctx.world.deps.data;
    const info = soulInfoOf(data);
    const row = soulDataOf(data, Number(hero.base_id));
    if (!row || Number(row.is_open) !== 1) return reply(0, '该武将没有英魂', 0);
    if (Number(player.row.lev ?? player.lev ?? 0) < info.unlockRoleLev) {
      return reply(0, `主角 ${info.unlockRoleLev} 级才开启英魂`, 0);
    }
    if (Number(heroLinkEffective(data,player,hero).star ?? 0) < info.activeStar) {
      return reply(0, `武将达到 ${info.activeStar} 星才能激活英魂`, 0);
    }
    const afford = canAfford(player, row.loss);
    if (!afford.ok) return reply(0, `英魂激活需要${afford.lack ? lackName(ctx, afford.lack) : '更多材料'}`, 0);
    costByDesc(player, row.loss);

    hero.brave_soul_status = 1;
    hero.brave_soul_lev = 0;
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    pushRoleData(ctx.session);
    this.push(ctx, player, hero);
    ctx.world.log.info(`英魂激活 rid=${player.rid} ${heroId}(${row.name ?? hero.base_id})`);
    reply(1, '', 1);
  }

  /**
   * `S20091 {hero_id, loss_list}` → `R20091 {res, msg, hero_id, brave_soul_lev}`
   *
   * ⚠️ 客户端传的 `loss_list[{ids[], item_ids[]}]` 是**它自己选中的同名武将/道具**，
   * 但服务端的权威口径是 `soul_str[{career,lev}].loss` + `loss_hero_num` ——
   * 消耗以**配置**为准（客户端那份只是它 UI 上勾的东西，不能拿来做扣费依据）。
   */
  private onUpgrade(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const reply = (res: number, msg: string, lev: number): void =>
      ctx.session.send(NProto.R20091, { res, msg, hero_id: heroId, brave_soul_lev: lev });
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在', 0);
    if (Number(hero.brave_soul_status) !== 1) return reply(0, '英魂还没激活', 0);

    const data = ctx.world.deps.data;
    const info = soulInfoOf(data);
    const cur = Number(hero.brave_soul_lev ?? 0);
    if(Number(heroLinkEffective(data,player,hero).brave_soul_status)!==1)return reply(0,'请先链接达到英魂激活星级的武将',cur);
    if (cur >= info.maxLev) return reply(0, '英魂已满级', cur);
    const row = soulStrOf(data, Number(careerOf(data, hero.base_id)), cur);
    if (!row) return reply(0, '英魂升级配置缺失', cur);
    const afford = canAfford(player, row.loss);
    if (!afford.ok) return reply(0, `英魂升级需要${afford.lack ? lackName(ctx, afford.lack) : '更多材料'}`, cur);
    costByDesc(player, row.loss);

    hero.brave_soul_lev = cur + 1;
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    pushRoleData(ctx.session);
    this.push(ctx, player, hero);
    ctx.world.log.info(`英魂升级 rid=${player.rid} ${heroId} ${cur} → ${hero.brave_soul_lev}`);
    reply(1, '', hero.brave_soul_lev);
  }

  /**
   * 主动推送由 `markSystemDirty(player, 'hero')` 统一负责（推 `R20000` 列表），
   * 这里只留空实现以便将来单独补展示刷新。
   */
  private push(_ctx: GameContext, _player: Player, _hero: { id: number }): void {
    /* R20000 由 markSystemDirty 推送 */
  }
}

function careerOf(data: GameData, heroBaseId: number): number {
  const base = data.record<{ career?: unknown }>('hero_data', 'heroBase', heroBaseId);
  return Number(base?.career ?? 0);
}

/**
 * 缺的那个东西叫什么（用于文案）。
 *
 * ⚠️ 别用 `if (!canAfford(...))` —— 它返回的是 **`{ok, lack}` 对象**（永远是真值），
 * 第一版就是那么写的，结果**没材料也能激活**（测试直接抓到 `res=1` 却没扣道具）。
 */
function lackName(ctx: GameContext, lack: { label?: string; base_id?: unknown }): string {
  const data = ctx.world.deps.data;
  if (lack?.label === 'coin') return '铜钱';
  if (lack?.label === 'item') {
    const resLabel = resourceLabelOfItem(Number(lack.base_id));
    if (resLabel) return RES_LABEL_NAME[resLabel] ?? resLabel;
    const name = data.record<{ name?: unknown }>('item_data', 'get_data', Number(lack.base_id))?.name;
    return String(name ?? `道具${lack.base_id}`);
  }
  return String(lack?.label ?? '材料');
}

/** 资源 label 的中文名（只列英魂会遇到的） */
const RES_LABEL_NAME: Record<string, string> = {
  coin: '铜钱',
  gold: '元宝',
  hero_exp: '武将经验',
  horse_soul: '马魂',
  horse_exp: '战马青草',
};

/** 供测试/属性侧复用的权重折算（`attrFighting` 的薄封装） */
export function soulFightingOf(attr: Record<string, number>): number {
  let sum = 0;
  for (const [k, v] of Object.entries(attr)) sum += attrFighting(Number(k), Number(v));
  return Math.floor(sum);
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}
