import { denyDgnAction } from '../services/dgnState.ts';
import {heroLinkGuard} from '../services/heroLinkGuards.ts';
/**
 * 将军府（招贤纳士 / 武将置换）—— `303xx` 段。
 *
 * ## 为什么新建这个模块
 *
 * 用户报：「将军府置换也没有反应，点置换之后上面武将变成空的，再次点击就弹出来
 * 『请先保存或者取消当前置换的武将信息』」。
 * 查下来**服务端一条 `303xx` 都没注册** → 整个将军府是空的。
 *
 * ## 客户端协议（读源码反推，`ETCtrl` / 将军府）
 *
 * ```js
 * S30301 {realm_id, times} → R{res, msg, realm_id}         // 招贤纳士（按国家招）
 * S30302 {}                → R{change_list[{id, base_id}]}  // ★ 查"待保存的置换"
 * S30303 {id}              → R{res, msg, id, base_id}       // ★ 执行置换
 * S30304 {id}              → R{res, msg, id}                // 保存
 * S30305 {id}              → R{res, msg, id}                // 取消
 * ```
 *
 * ### ★★ "武将变空 + 弹提示" 的机制（`scmd30302Hdr`）
 * ```js
 * scmd30302Hdr=function(t){ var e=t.netData;
 *   if (0 == e.res) return void showErrorMsg(e.msg);
 *   if (e.change_list.length > 0) {
 *     var s = e.change_list[0];
 *     i.heroDt = this.hCtrl.getHeroDataByHeroId(s.id);
 *     i.bId = s.base_id; i.isCancel = true; i.isSave = true;
 *     this.isSave = true;                        // ★ 有待保存的置换
 *   } else {
 *     this.isSave = false; i.heroDt = null; i.bId = 0;   // ★ 空 → 清空界面
 *   }
 * }
 * clickHeroItem: if (this.isSave) return showErrorMsg("请先保存或者取消当前置换的武将信息")
 * ```
 * → 根因就是 **`30302` 没实现**（走兜底回空数组），客户端拿不到待保存状态。
 *
 * ## 玩法（客户端帮助文本原文）
 * ```
 * 1. 消耗置换玉可以对 4 星和 5 星武将进行转换
 * 2. 每次只能将武将随机转换为【同国家】的其他武将
 * 3. 新的武将继承原有武将的所有属性和装备
 * ```
 * → 置换 = **扣置换玉** + **同 `realm` 且同 `star` 随机换一个 base_id**，
 *   等级/装备/觉醒**全部保留**（只改 `base_id`）。
 *
 * ## ⚠️ 两阶段设计（重要）
 * `onReplace` **不立即改 `hero.base_id`**，只写进 `save.pending`；
 * **`onSave` 才真正落定**。好处：`onCancel` 什么都不用回滚，不会有数据不一致。
 * 原生 GnrlHeroItem 左侧使用 heroDt，右侧独立使用 30302/30303 的 bId。
 * `R20000` 始终返回真实武将，pending 只设置 replace_status 防止误作材料。
 */
import { NProto } from '../../protocol/consts.ts';
import { rememberHeroHandbook } from '../services/heroHandbook.ts';
import { recordGameplayAchievement } from '../services/achievementProgress.ts';
import type { Player } from '../player.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { HeroModule, findHero } from './hero.ts';
import { pushRoleData } from './role.ts';
import { canAfford, costByDesc, grantByDesc, parseDescriptors } from '../services/rewards.ts';
import { countItem, removeItem } from '../services/item.ts';
import { addRes } from '../services/wallet.ts';
import { RES_ATTR, RES_ITEM_BASE_ID, labelToAttr, resourceLabelOfItem } from '../services/attrs.ts';
import { isTrialHeroLocked } from '../services/dungeonState.ts';


/** 只允许置换的星级（客户端帮助文本：4 星和 5 星） */
const REPLACE_STARS = new Set([4, 5]);

export interface GeneralSave {
  /**
   * 已置换但**还没保存**的武将：`{ [武将实例id]: 置换后的 base_id }`。
   *
   * - `30302` 把它回报给客户端（`change_list`）
   * - `30304` 保存（写进 `hero.base_id` + 清空该条）
   * - `30305` 取消（直接清空该条，因为还没落定，无需回滚）
   */
  pending: Record<string, number>;
}

export function getGeneralSave(player: Player): GeneralSave {
  const s = player.get<GeneralSave>('general', () => ({ pending: {} }));
  s.pending ??= {};
  return s;
}

/** Pending preview is separate from the live hero and protects it from consumption. */
export function isHeroReplacing(player: Player, heroId: number): boolean {
  return getGeneralSave(player).pending[String(heroId)] !== undefined;
}

export class GeneralModule implements GameModule {
  readonly name = 'general';

  onEnter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const legacy = Object.keys(RES_ITEM_BASE_ID).map(Number).map(baseId => ({ baseId, num: countItem(player, baseId), label: resourceLabelOfItem(baseId) }))
      .filter(entry => entry.label && Number.isSafeInteger(entry.num) && entry.num > 0);
    if (!legacy.length) return;
    if (!this.commit(ctx, () => {
      for (const entry of legacy) {
        if (!removeItem(player, entry.baseId, entry.num)) throw new Error('旧资源道具迁移失败');
        addRes(player, labelToAttr(entry.label!)!, entry.num);
      }
    })) return;
    pushRoleData(ctx.session);
    ctx.world.log.info(`资源道具迁移 rid=${player.rid} 背包→钱包 ${legacy.map(entry => `${entry.baseId}x${entry.num}`).join(',')}`);
  }

  register(reg: ModuleRegistrar): void {
    reg=heroLinkGuard(reg);
    reg.on(NProto.S30301, (ctx) => this.onRecruit(ctx));
    reg.on(NProto.S30302, (ctx) => this.onQuery(ctx));
    reg.on(NProto.S30303, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.id)))this.onReplace(ctx);});
    reg.on(NProto.S30304, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.id)))this.onSave(ctx);});
    reg.on(NProto.S30305, (ctx) => this.onCancel(ctx));
  }

  /** `heroBase` 里 `realm` 对应国家的全部武将（★ key 就是 base_id） */
  private byRealm(ctx: GameContext, realm: number): { base_id: number; star: number; name: string }[] {
    const out: { base_id: number; star: number; name: string }[] = [];
    for (const [k, v] of Object.entries(ctx.world.deps.data.sheet('hero_data', 'heroBase'))) {
      const r = v as Record<string, unknown>;
      if (Number(r.realm ?? -1) !== realm) continue;
      /** ★ 配置里**没有 `base_id` 字段**，key 才是 base_id */
      const baseId = Number(k);
      if (!baseId) continue;
      out.push({ base_id: baseId, star: Number(r.star ?? 1), name: String(r.name ?? '') });
    }
    return out;
  }

  /**
   * `S30301 {realm_id, times}` —— **招贤纳士**（按国家招武将）。
   *
   * general_data[1] 提供消耗及保底，表[5]提供各国权重。
   * 奖池字段是 item_id/number，按原生17021道具奖励完整发碎片；17051负责合成。
   */
  private onRecruit(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const realm = Number(ctx.data.realm_id ?? 0);
    const times = Number(ctx.data.times);
    const fail = (msg: string): void => ctx.session.send(NProto.R30301, { res: 0, msg, realm_id: realm });
    if (!Number.isSafeInteger(realm) || !Number.isSafeInteger(times) || times < 1 || times > 10) return fail('招贤参数无效');
    const data = ctx.world.deps.data;
    const config = data.record<{ loss: unknown; award: unknown }>('general_data', '1', realm);
    const pool = data.records<{ realm: number; item_id: number; number: number; tex: number }>('general_data', '5')
      .filter(row => Number(row.realm) === realm);
    if (!config || !pool.length) return fail('没有这个国家的招贤配置');
    if (pool.some(row => !Number.isSafeInteger(Number(row.tex)) || Number(row.tex) <= 0 ||
      !Number.isSafeInteger(Number(row.number)) || Number(row.number) <= 0 ||
      !data.record('item_data', 'get_data', Number(row.item_id)))) return fail('招贤奖池配置无效');
    const costs = parseDescriptors(config.loss).map(row => ({ ...row, num: Number(row.num) * times }));
    if (!costs.length || !canAfford(player, costs).ok) return fail('招贤令不足');
    const totalWeight = pool.reduce((sum, row) => sum + Number(row.tex), 0);
    const results = Array.from({ length: times }, () => {
      let roll = Math.random() * totalWeight;
      const pick = pool.find(row => (roll -= Number(row.tex)) < 0) ?? pool[pool.length - 1]!;
      return pick;
    });
    const awards = parseDescriptors(config.award).map(row => ({ ...row, num: Number(row.num) * times }));
    const notice = new Map<number, number>();
    const addNotice = (id: number, num: number): void => { notice.set(id, (notice.get(id) ?? 0) + num); };
    const heroMod = new HeroModule();
    if (!this.commit(ctx, () => {
      if (!costByDesc(player, costs)) throw new Error('招贤令不足');
      grantByDesc(player, awards);
      for (const award of awards) if (award.type === 'gain' && award.label === 'item') addNotice(Number(award.base_id), Number(award.num));
      for (const pick of results) {
        grantByDesc(player, { type: 'gain', label: 'item', base_id: Number(pick.item_id), bind: 1, num: Number(pick.number) });
        addNotice(Number(pick.item_id), Number(pick.number));
      }
      recordGameplayAchievement(player, 'generalDraws', times);
    })) return fail('招贤保存失败，请重试');
    heroMod.pushList(ctx.session);
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R17021, { notice_type: 5, list: [...notice].map(([base_id, num]) => ({ base_id, num })) });
    ctx.session.send(NProto.R30301, { res: 1, msg: '', realm_id: realm });
    ctx.world.log.info(`招贤纳士 rid=${player.rid} realm=${realm} ×${times} 已按配置发放碎片与保底`);
  }

  /** `S30302 {}` → 待保存的置换列表 */
  private onQuery(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getGeneralSave(player);
    const change_list = Object.entries(save.pending).map(([id, baseId]) => ({
      id: Number(id),
      base_id: Number(baseId),
    }));
    ctx.session.send(NProto.R30302, { change_list });
    ctx.world.log.info(`将军府置换查询 rid=${player.rid} 待保存 ${change_list.length} 条`);
  }

  /**
   * `S30303 {id}` —— **执行置换**（同国家、同星级，随机换一个）。
   *
   * ★ 只写 `pending`，**不立即改 `hero.base_id`**（见文件头"两阶段设计"）。
   */
  private onReplace(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id ?? 0);
    const fail = (msg: string): void => ctx.session.send(NProto.R30303, { res: 0, msg, id, base_id: 0 });
    if (!Number.isSafeInteger(id) || id <= 0) return fail('武将编号无效');
    const hero = findHero(player, id);
    if (!hero) return fail('武将不存在');
    if (isTrialHeroLocked(player, id)) return fail('本轮试练塔武将不能置换，请先退出挑战');
    if (!REPLACE_STARS.has(Number(hero.star))) return fail('只能置换 4 星和 5 星武将');

    const base = ctx.world.deps.data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
    const realm = Number(base?.realm ?? -1);
    const candidates = this.byRealm(ctx, realm).filter(
      (c) => c.base_id !== Number(hero.base_id) && Number(c.star) === Number(hero.star)
    );
    if (candidates.length === 0) return fail('没有可置换的同国家同星级武将');

    const save = getGeneralSave(player);
    if (Object.keys(save.pending).length) return fail('请先保存或者取消当前置换的武将信息');
    const config = ctx.world.deps.data.record<{ loss: unknown }>('general_data', '6', hero.star);
    if (!config || !parseDescriptors(config.loss).length) return fail('置换消耗配置缺失');
    if (!canAfford(player, config.loss).ok) return fail('置换玉不足');
    const pick = candidates[Math.floor(Math.random() * candidates.length)]!;
    if (!this.commit(ctx, () => {
      if (!costByDesc(player, config.loss)) throw new Error('置换玉不足');
      save.pending[String(id)] = pick.base_id;
      player.markDirty('general');
    })) return fail('置换保存失败，请重试');

    new HeroModule().pushList(ctx.session);
    ctx.session.send(NProto.R30303, { res: 1, msg: '', id, base_id: pick.base_id });
    ctx.world.log.info(
      `武将置换 rid=${player.rid} 武将${id} ${hero.base_id}(${base?.name ?? ''}) → ${pick.base_id}(${pick.name}) realm=${realm}`
    );
  }

  /** `S30304 {id}` —— 保存（把置换后的 `base_id` 落定到武将） */
  private onSave(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id ?? 0);
    const fail = (msg: string): void => ctx.session.send(NProto.R30304, { res: 0, msg, id });
    if (!Number.isSafeInteger(id) || id <= 0) return fail('武将编号无效');
    const save = getGeneralSave(player);
    const newBase = save.pending[String(id)];
    if (newBase === undefined) return fail('没有待保存的置换');
    const hero = findHero(player, id);
    if (!hero) return fail('武将不存在');

    const data = ctx.world.deps.data;
    if (isTrialHeroLocked(player, id)) return fail('本轮试练塔武将不能置换，请先退出挑战');
    const original = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
    const target = data.record<Record<string, unknown>>('hero_data', 'heroBase', Number(newBase));
    if (!original || !target) return fail('置换武将配置不存在');
    if (!REPLACE_STARS.has(hero.star) || Number(target.realm) !== Number(original.realm) ||
      Number(target.star) !== hero.star || Number(newBase) === hero.base_id) return fail('置换条件已变化，请取消后重试');
    if (!this.commit(ctx, () => {
      rememberHeroHandbook(player, [hero]);
      hero.base_id = Number(newBase);
      rememberHeroHandbook(player, [hero]);
      delete save.pending[String(id)];
      player.markDirty('hero');
      player.markDirty('general');
    })) return fail('武将保存失败，请重试');
    new HeroModule().pushList(ctx.session);
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R30304, { res: 1, msg: '', id });
    ctx.world.log.info(`武将置换保存 rid=${player.rid} 武将${id} → base_id=${newBase}`);
  }

  /** `S30305 {id}` —— 取消（丢弃 pending 即可，因为 `base_id` 还没改） */
  private onCancel(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id ?? 0);
    const save = getGeneralSave(player);
    const fail = (msg: string): void => ctx.session.send(NProto.R30305, { res: 0, msg, id });
    if (!Number.isSafeInteger(id) || id <= 0 || save.pending[String(id)] === undefined) return fail('没有待取消的置换');
    if (!this.commit(ctx, () => {
      delete save.pending[String(id)];
      player.markDirty('general');
    })) return fail('取消保存失败，请重试');
    new HeroModule().pushList(ctx.session);
    ctx.session.send(NProto.R30305, { res: 1, msg: '', id });
    ctx.world.log.info(`武将置换取消 rid=${player.rid} 武将${id}`);
  }

  private commit(ctx: GameContext, action: () => void): boolean {
    try { ctx.session.player!.commitMutation(action); return true; }
    catch (error) { ctx.world.log.error(`将军府结算失败: ${String(error)}`); return false; }
  }
}
