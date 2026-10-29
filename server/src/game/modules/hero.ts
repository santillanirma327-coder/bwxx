import {vipAttrFlat} from '../services/vipAttributes.ts';
import {titleAttrFlat} from '../services/titleAttributes.ts';
import { soulBookFlat } from '../services/soulBookState.ts';
import { animalSoulHeroIds, animalSoulId } from '../services/animalSoulState.ts';
/**
 * 武将系统（协议段 200xx）。
 *
 *   20000 S{}            -> R{list[{...武将对象}], max_num, buy_count}   武将列表（进场推送）
 *   20001 S{id}          -> R{...单个武将对象}                            武将详情
 *   20002 R{flag, list[]}                                                增量推送
 *   20003 R{ids[]}                                                       武将移除推送
 *   20004 S{id}          -> R{res,msg,id,lev}                            升级
 *   20005 S{id}          -> R{res,msg,id,stage}                          进阶
 *   20006 S{id,loss_list}-> R{res,msg,id,star}                           升星（带材料）
 *   20007 S{}            -> R{res,msg,max_num,buy_count}                 扩位
 *   20008 R{id,stage,attr_list} / 20009 S{id,star}->R{id,star,attr_list}  进阶推送/只读升星预览
 *
 * 武将对象结构见 recv.json[20000].list[0]，共 30+ 字段（含 8 类装备子列表）。
 * 基础数据取自配置表 hero_data 的 heroBase sheet（realm/career/name/attr）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { Session } from '../session.ts';
import type { GameData } from '../../data/configLoader.ts';
import { RES_ATTR } from '../services/attrs.ts';
import { attrMapToList, fightCapacity, haloBonus, heroAttrs, heroLevelLimit, teamTalentAuraOf, runeHandbookOf } from '../services/fighting.ts';
import type { HaloBonus } from '../services/fighting.ts';
import { canAfford, costByDesc, grantByDesc, parseDescriptors } from '../services/rewards.ts';
import { addRes, costRes, getByLabel, getRes } from '../services/wallet.ts';
import { countItem, removeItem, addItem, findItemById, removeItemById, notifyBagChange, takeEquipItem, returnEquipItem } from '../services/item.ts';
/** ★★ 系统状态自动同步（改了武将数据自动推 R20000） */
import { registerSystemPush, markSystemDirty } from '../services/systemSync.ts';
import { heroAcquisitionProgress, recordHeroAcquisition, recordGameplayAchievement, rememberHeroAwakening, rememberTacticsSlots } from '../services/achievementProgress.ts';
import { isHeroReplacing } from './general.ts';
import { pushRoleData } from './role.ts';
/** ★ 神器属性（全队绝对值加成，接进 `attrList`/fc）—— 见 `artifact.ts: artifactAttrOf` */
import { artifactAttrOf } from './artifact.ts';
import { guildSkillPer, guildActiveLevelAttr } from './guild.ts';
/** ★ 战马图鉴加成（全队 attr + power）—— 与神器/兵法图鉴同一合并口径 */
import { horseHandbookOf } from './horse.ts';
import { mergeFlat } from '../services/fighting.ts';
import {heroFightCapacityFromAttributes} from '../services/fighting.ts';
import {createHeroRosterProjection} from '../services/heroRosterProjection.ts';
import { tacticsAttrOf, tacticsFcBonusOf, tacticsBookFcOf, tacticsListOf } from './tactics.ts';
/** 客户端错误码推送（R12199，MIGRATE-3.1）：失败回包保留 {res:0,msg} 不动，另推表内错误码弹文案 */
import { sendError, sendLevelShort, sendItemShort, sendCurrencyShort } from './error.ts';
import { ErrorCode } from '../../core/errorCode.ts';
import { getDungeonSave } from '../services/dungeonState.ts';
import { rememberHeroHandbook } from '../services/heroHandbook.ts';
import { denyDgnAction, dgnConst, dgnEffectiveHero, dgnMembership, dgnResidentIds } from '../services/dgnState.ts';
import { dgnPanel } from '../services/dgnSharing.ts';
import {heroLinkGuard} from '../services/heroLinkGuards.ts';
import {heroLinkPeer,storedLinkedIds} from '../services/heroLinkState.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import { heroConversionPlan, HeroConversionError } from '../services/heroConversion.ts';
import { BagModule, StorageType, BAG_VOLUME } from './bag.ts';
import { labelToAttr } from '../services/attrs.ts';
import { setExattr, EquipAttrType } from '../services/item.ts';

export interface EquipEntry {
  id: number;
  base_id: number;
  pos: number;
  bind?: number;
  star?: number;
  /**
   * ★ 强化等级（**神兵 / 装备通用**，缺省 0 = 未强化）。
   *
   * 神兵的强化属性在 `hero_weapon_data#strengthen[lev].attr`：
   * `+1 → 280/42/14/14`、`+25 → 12800/1920/640/640`、**`+100 → 224300/33645/11215/11215`**。
   * 客户端同源（`m_heroWeaponStrengthenConfig = t.strengthen`，`main.beautified.js:81494`）。
   */
  lev?: number;
  exattr?: { type: number; target: number; value: number; desc: string }[];
}

export interface HeroEntity {
  id: number;
  /** Reciprocal peer ID for native dimensional-hero links; absent in legacy unlinked saves. */
  link_id?: number;
  base_id: number;
  lev: number;
  star: number;
  exp: number;
  stage: number;
  skin_id: number;
  wake_lev: number;
  lock_status: number;
  replace_status: number;
  arena_status: number;
  field_list: { type: number }[];
  eqm_list: EquipEntry[];
  weapon_list: EquipEntry[];
  jinnang_list: EquipEntry[];
  seal_list: EquipEntry[];
  jade_list: EquipEntry[];
  horse_list: EquipEntry[];
  dragon_eqm_list: EquipEntry[];
  tactics_list: { pos: number; base_id: number }[];
  soul_list: { pos: number; soul_base_id: number }[];
  dragon_seal_list: { pos: number; dragon_seal_lev: number; dragon_destiny_lev: number }[];
  /**
   * 佩戴兵符（`hero_rune_data#2`）：attr进入公共武将属性，fight为额外固定战力。
   * 魂石`soul_list`取#5的attr/power，按兵符合法槽位读取；图鉴另按玩家激活列表计算。
   */
  rune_id: number;
  /**
   * ★★ **英魂**（`20090/20091`）—— 2026-10-05 补。
   *
   * - `brave_soul_status`：`0` 未激活 / `1` 已激活（客户端 `heroGetSoulState` 读的就是它）；
   * - `brave_soul_lev`：英魂等级，上限见 `HeroConst.SOULLEVMAX_SGC`（配置 `soul_str` 到 35 级）。
   *
   * 属性/战力来自 `hero_brave_soul_data#soul_str[{career, lev, star}]`
   * （`career*1000 + soul_lev`，见客户端 `heroSoulUpCfg` @81770-81773）。
   */
  brave_soul_status: number;
  brave_soul_lev: number;
}

export interface HeroSave {
  next_id: number;
  heroes: HeroEntity[];
  max_num: number;
  buy_count: number;
}

export function getHeroes(player: Player): HeroSave {
  return player.get<HeroSave>('hero', () => ({ next_id: 1, heroes: [], max_num: 100, buy_count: 0 }));
}

export function findHero(player: Player, heroId: number): HeroEntity | undefined {
  return getHeroes(player).heroes.find((h) => h.id === heroId);
}

export function createHero(baseId: number, id: number, lev = 1, star = 1): HeroEntity {
  return {
    id,
    base_id: baseId,
    lev,
    star,
    exp: 0,
    stage: 0,
    skin_id: 0,
    wake_lev: 0,
    lock_status: 0,
    replace_status: 0,
    arena_status: 0,
    field_list: [],
    eqm_list: [],
    weapon_list: [],
    jinnang_list: [],
    seal_list: [],
    jade_list: [],
    horse_list: [],
    dragon_eqm_list: [],
    tactics_list: [],
    soul_list: [],
    dragon_seal_list: [],
    rune_id: 0,
    /** ★ 英魂未激活（`20090` 激活后才是 1） */
    brave_soul_status: 0,
    brave_soul_lev: 0,
  };
}

/**
 * 新增一个武将。
 *
 * ★★ **必须校验武将上限 `max_num`**（2026-10 修）。
 *
 * 用户实测：武将 `770/127` —— **超上限 643 个**。
 * 根因就是这个函数原来**完全不看 `max_num`**，直接 `push`：
 * ```ts
 * const hero = createHero(baseId, save.next_id++, lev, star);
 * save.heroes.push(hero);      // ← 想加多少加多少
 * ```
 * 后果不只是"数字难看"：武将列表数据量暴涨（770 条），
 * 客户端多处 UI（战法/阵容/融合）处理不过来，表现为**面板空白或选不中**。
 *
 * @returns 成功返回武将实体；**超出上限返回 `null`**，调用方要处理。
 */
export function addHero(player: Player, baseId: number, lev = 1, star = 1): HeroEntity | null {
  const save = getHeroes(player);
  if (save.heroes.length >= save.max_num) return null;
  const hero = createHero(baseId, save.next_id++, lev, star);
  rememberHeroHandbook(player, [...save.heroes, hero]);
  recordHeroAcquisition(player, save.heroes, hero.star);
  save.heroes.push(hero);
  player.markDirty('hero');
  /** ★★ 抽到的新武将必须立刻推给客户端，否则武将列表看不到（要刷新页面才出现） */
  markSystemDirty(player, 'hero');
  return hero;
}

export class HeroModule implements GameModule {
  readonly name = 'hero';

  register(reg: ModuleRegistrar): void {
    reg=heroLinkGuard(reg);
    /**
     * ★★ 声明「武将数据变了怎么推给客户端」——
     *   任何地方改完武将（抽卡 / 升级 / 进阶 / 升星 / 装备）只要调
     *   `markSystemDirty(player, 'hero')`，就会自动收到全量 `R20000`。
     */
    registerSystemPush('hero', (session) => this.pushList(session));
    reg.on(NProto.S20000, (ctx) => this.pushList(ctx.session));
    reg.on(NProto.S20001, (ctx) => this.onDetail(ctx));
    reg.on(NProto.S20004, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.id)))this.onLevelUp(ctx);});
    reg.on(NProto.S20005, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.id)))this.onStageUp(ctx);});
    /**
     * ★★ 客户端点「进阶」按钮发的是 **`S20008 { id, stage }`**（不是 20005）！
     *   见 `HeroCtrl.send20008` → `sendMsg(NProtoNum.S20008, {id, stage})`。
     *   而 `S20005 { id }` 是**另一个**入口（自动进阶/红点一键），两个都要处理，
     *   否则客户端点了没反应（就是用户看到的"进阶按不了"）。
     */
    reg.on(NProto.S20008, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.id)))this.onStageUp(ctx);});
    reg.on(NProto.S20006, (ctx) => this.onStarUp(ctx));
    reg.on(NProto.S20009, (ctx) => this.onStarPreview(ctx));
    reg.on(NProto.S20048, (ctx) => this.onConvert(ctx));
    /**
     * ★★★ **武将觉醒（成神）** `S20015 {id, loss_list}` → `R20015 {res, msg, id, lev}`。
     *
     * ⚠️ **2026-10-05 纠正了一个语义错误**：这条协议**不是神兵强化**。
     *   客户端发它的地方是 `HeroGodUi`（`viewName = 'herogodui'`，@86921-86952）：
     *   ```js
     *   this.cost_data = this.m_curCtrl.gWakeMaterials(i.base_id, 1);          // 觉醒材料
     *   s = gHLevLimit(i.star, i.stage, i.wakeLev);                            // 当前等级上限
     *   r = gHLevLimit(i.star, i.stage, i.wakeLev + 1);                        // 觉醒后的等级上限
     *   ```
     *   面板标题/消耗都是「觉醒」，回包 `scmd20015Handler` 展示的也是
     *   「等级上限提升 + 天赋解锁」 ⇒ **`S20015` = 觉醒（`hero.wake_lev + 1`）**。
     *   神兵强化是 **`S20022`**（`weapon.ts`，已单独实现）。
     *
     * 配置：`hero_data#heroWake[目标觉醒等级] = { lev, wake_item_loss, wake_hero_loss, decompose }`。
     *   - 只有 `heroBase.wake_lev > 0` 的卡能觉醒（51 张，普通卡 `wake_lev = 0`）；
     *   - 当前表只有 **1 级**：`wake_item_loss` = 道具 `1000050` × 20000，
     *     `wake_hero_loss` = `"{self_point,6,1},{rand,9,1}"`（本体 6 星 + 随机 9 星各 1 个）；
     *   - 觉醒后 `wake_lev = 1` ⇒ `lev_limit` 按 `{star, stage, wake_lev}` 提升 + 解锁 6/9/10 星天赋。
     */
    reg.on(NProto.S20015, (ctx) => this.onWake(ctx));
    reg.on(NProto.S20007, (ctx) => this.onExpand(ctx));
    reg.on(NProto.S20010, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.hero_id),true))this.onEquip(ctx);});
    reg.on(NProto.S20011, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.hero_id),true))this.onUnequip(ctx);});
    /**
     * ★★ **武将献祭（分解）** —— 2026-10 补。
     *
     * 用户报「武将献祭献祭不了，武将格子满了这样我获取不了新的」，
     * 并用控制台 hook 抓到协议号 **`20012`**。
     * 服务端只定义了常量、**没注册处理器** → 点了没反应 → 格子永远满。
     *
     * ## 规则（客户端 `quickAddResolve` 里写死的筛选条件）
     * ```js
     * var i = 8 - this.resolveList.length;
     * if (this.resolveList.length >= 8) return void showTips("每次最多可献祭8个武将");
     * if (1 != a.lock_status)                       // 未锁定
     *   if (a.star > 3) n = !0;                     // 4 星以上要二次确认
     *   else if (!a.isDgn) { … 不在阵容里 … }
     * ```
     * → **一次最多 8 个、`lock_status != 1`、且不能是上阵/助战中的**。
     */
    reg.on(NProto.S20012, (ctx) => this.onResolve(ctx));
    reg.on(NProto.S20013, (ctx) => this.onHandbook(ctx));
    /** 锁定/解锁（`S20014 {hero_id, status}` → `R{res,msg,hero_id,status}`） */
    reg.on(NProto.S20014, (ctx) => this.onLock(ctx));
    /**
     * ★★★ **武将重生** `S20016 {id}` → `R20016 {res,msg,id,lev,stage}`（2026-10-05 新增）。
     *
     * 客户端入口 `HeroCtrl.opRsetUi(hero)`（`main.beautified.js:22376-22415`）→ `HResetUi` 面板：
     * - 面板列的"返还材料" = **当前 `careerstage` 行的 `return`** + **当前 `lev` 行的 `return`**
     *   （实测两张表的 `return` 都是**累计值**：`lev[10003].return` = `lev[1].loss + lev[2].loss`）；
     * - 预览的"重生后" = `lev = 1`、进阶回退（我们的内部口径 `stage = 0`）、**星级不变**；
     * - 客户端只在 `lev != 1` 时给按钮（1 级时提示 `8402`）。
     */
    reg.on(NProto.S20016, (ctx) => {if(!denyDgnAction(ctx,Number(ctx.data.id)))this.onHeroReset(ctx);});
    reg.on(NProto.S17051, (ctx) => this.onCombineFragment(ctx));
  }

  onEnter(ctx: GameContext): void {
    this.pushList(ctx.session);
  }

  private onHandbook(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try {
      const handbook = player.commitMutation(() => rememberHeroHandbook(player, getHeroes(player).heroes));
      ctx.session.send(NProto.R20013, handbook);
    } catch (error) {
      ctx.world.log.error(`武将图鉴保存失败 rid=${player.rid}: ${(error as Error).message}`);
    }
  }

  /** Native backpack sends fragment base id (not stack id) and number of complete groups. */
  private onCombineFragment(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = Number(ctx.data.id), groups = Number(ctx.data.num);
    const fail = (err_code: number): void => ctx.session.send(NProto.R17051, { res: 0, err_code, ids: [] });
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(groups) || groups < 1 || groups > 32767) return fail(228);
    const data = ctx.world.deps.data;
    const item = data.record<Record<string, unknown>>('item_data', 'get_data', id);
    const config = data.record<{ num: number; hero_id: number | string }>('comb_data', '2', id);
    if (!item || Number(item.group) !== 4 || !config || !Number.isSafeInteger(Number(config.num)) || Number(config.num) <= 0) return fail(18);
    const cost = Number(config.num) * groups;
    if (!Number.isSafeInteger(cost) || countItem(player, id) < cost) return fail(19);
    const save = getHeroes(player);
    if (save.heroes.length + groups > save.max_num) return fail(2160001);
    const fixedId = Number(config.hero_id), realm = Number(item.realm), star = Number(item.star);
    const elite = /精英/.test(String(item.name ?? ''));
    const pool = Object.entries(data.sheet<Record<string, unknown>>('hero_data', 'heroBase'))
      .filter(([baseId, base]) => fixedId ? Number(baseId) === fixedId :
        Number(base.star) === star && Number(base.realm) >= 1 && Number(base.realm) <= 4 &&
        (!realm || Number(base.realm) === realm) && !Number(base.is_hidden ?? 0) && (!elite || Number(base.max_star) >= 10))
      .map(([baseId, base]) => ({ base_id: Number(baseId), star: Number(base.star) }));
    if (!pool.length || pool.some(hero => !Number.isSafeInteger(hero.star) || hero.star < 1)) return fail(18);
    const ids: { base_id: number }[] = [];
    try {
      player.commitMutation(() => {
        if (!removeItem(player, id, cost)) throw new Error('武将碎片不足');
        for (let i = 0; i < groups; i++) {
          const pick = pool[Math.floor(Math.random() * pool.length)]!;
          if (!addHero(player, pick.base_id, 1, pick.star)) throw new Error('武将背包剩余空间不足');
          ids.push({ base_id: pick.base_id });
        }
      });
    } catch (error) {
      ctx.world.log.error(`武将碎片合成失败 rid=${player.rid}: ${String(error)}`);
      return fail(1001999);
    }
    this.pushList(ctx.session);
    ctx.session.send(NProto.R17051, { res: 1, err_code: 0, ids });
  }

  /* ------------------------- 下发 ------------------------- */

  pushList(session: Session, syncDragon = true): void {
    const player = session.player;
    if (!player) return;
    const save = getHeroes(player);
    const data = session.world.deps.data;
    const projection = createHeroRosterProjection(data, player);
    session.send(NProto.R20000, {
      list: save.heroes.map((h) => this.heroToProto(h, data, player, projection)),
      max_num: save.max_num,
      buy_count: save.buy_count,
    });
    if (syncDragon && player.lev >= dgnConst(data,'open_lev')) session.send(12601,dgnPanel(data,player));
  }

  private pushChanged(ctx: GameContext, hero: HeroEntity): void {
    const player = ctx.session.player!;
    // Donor level/equipment changes can affect every off-field borrower too.
    if (player.read('dgn')||storedLinkedIds(player).size) { this.pushList(ctx.session); return; }
    ctx.session.send(NProto.R20002, { flag: 1,
      list: [hero, ...getHeroes(player).heroes.filter(h => h.id !== hero.id && isOnFormation(player, h.id))]
        .map(h => this.heroToProto(h, ctx.world.deps.data, player)),
    });
    if (player.lev >= dgnConst(ctx.world.deps.data,'open_lev')) ctx.session.send(12601,dgnPanel(ctx.world.deps.data,player));
  }

  private onDetail(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const hero = findHero(player, toNum(ctx.data.id ?? ctx.data.hero_id));
    if (!hero) {
      ctx.session.send(NProto.R20001, this.emptyHero(toNum(ctx.data.id ?? ctx.data.hero_id)));
      return;
    }
    ctx.session.send(NProto.R20001, this.heroToProto(hero, ctx.world.deps.data, player));
  }

  /** 单条武将 -> 协议对象（20000.list[] / 20001 共用结构）。data 为空时只出基础字段（属性/战力为 0） */
  /**
   * 武将 → `R20000` 的一条记录。
   *
   * ⚠️ `player` 是**可选**的（`emptyHero` 那条路径没有玩家），
   *    但**有玩家时必须传** —— `field_list` 要靠它查 `formation.pos`。
   */
  heroToProto(hero: HeroEntity, data: GameData | null, player?: Player, projection?: ReturnType<typeof createHeroRosterProjection>): Record<string, unknown> {
    const dragon = player && data ? projection?.dragon.membership(hero.id) ?? dgnMembership(data, player, hero.id) : {slot:0,kind:0};
    const originalHero = hero;
    const effectiveHero = player && data ? projection?.dragon.effective(hero) ?? dgnEffectiveHero(data, player, hero) : hero;
    const dragonWeaponLevel = 'dragon_weapon_lev' in effectiveHero ? Number(effectiveHero.dragon_weapon_lev)||0 : 0;
    hero = effectiveHero;
    // 将军府右侧预览由 30302/30303.base_id 单独提供，列表与战斗始终使用已保存身份。
    const shownBaseId = Number(hero.base_id);
    const base = (data?.record<Record<string, unknown>>('hero_data', 'heroBase', shownBaseId) ?? {}) as Record<string, unknown>;
    /**
     * ★★ **国家队加成（halo）只加给「上阵」武将** —— 2026-10。
     *
     * 配置原文（`hero_data#halo[2].desc`）：「上阵同国家的 3 名武将，**全体上阵武将**
     * 可获得强大的属性加成：」⇒ 只有出现在 `formation.pos` 里的武将吃这个百分比。
     * 未上阵的武将（武将列表里那些）战力不受 halo 影响 ✓
     * —— 这样 `20000.list[].fc` 里的每个武将都还是"它自己的战力"。
     */
    const onField = player ? isOnFormation(player, hero.id) : false;
    /** ★ 用 `haloFor`（含军团技能 per），与其它界面口径一致 */
    const halo = player && data && onField ? projection ? projection.halo() : this.haloFor(player, hero, data) : null;
    const teamAura = player && data && onField
      ? teamTalentAuraOf(data, getHeroes(player).heroes.filter(h => isOnFormation(player, h.id)).map(h => projection?.dragon.effective(h) ?? dgnEffectiveHero(data, player, h))) : undefined;
    /**
     * ★★ **与 `computeFightCapacity` 同口径**（2026-10-04 修）：
     *   原来这里既没传 `extraFlat`（神器/军团活跃/兵法图鉴）、也没算固定战力，
     *   导致 `R20000.list[].fc`（布阵界面总战力就用它）比主城战力偏低。
     */
    const extraFlat =
      player && data
        ? mergeFlat(
            projection?.artifact() ?? artifactAttrOf(data, player),
            projection?.guild() ?? guildActiveLevelAttr(player, data),
            tacticsAttrOf(player, data, hero.id),
            /** ★ 战马图鉴（全队）：已领取的 `hero_horse_handbook.attr` */
            player ? (projection?.horse() ?? horseHandbookOf(data, player)).flat : {},
            (projection?.rune() ?? runeHandbookOf(data, player)).flat,
            projection?.soulBook() ?? soulBookFlat(data, player),
            titleAttrFlat(player, data),
            vipAttrFlat(player, data)
          )
        : undefined;
    const extraFcBonus =
      player && data
        ? tacticsFcBonusOf(player, data, hero.id) +
          tacticsBookFcOf(player, data, hero.id) +
          /** ★ 战马图鉴固定战力 `power` */
          (projection?.horse() ?? horseHandbookOf(data, player)).fcBonus + (projection?.rune() ?? runeHandbookOf(data, player)).fcBonus
        : 0;
    const attrList = data ? this.attrList(hero, base, data, halo, extraFlat, teamAura) : [];
    return {
      id: hero.id,
      base_id: shownBaseId,
      realm: Number(base.realm ?? 0),
      career: Number(base.career ?? 0),
      name: String(base.name ?? ''),
      lev: hero.lev,
      stage: hero.stage,
      star: hero.star,
      fc: data ? heroFightCapacityFromAttributes(data, { ...hero, halo, extraFlat, extraFcBonus, teamAura }, base, attrList) : 0,
      /**
       * ★★★ **`field_list` = "这个武将当前在哪些阵容里"**（2026-10 补）。
       *
       * ## 为什么必须有
       *
       * 服务端原来一直发 `field_list: []`（空数组，从没填过）——
       * 客户端 `HeroCtrl.checkHeroSysDiff` **完全依赖它**判断"是否上阵"：
       * ```js
       * for (var t in this.heroScmdDt) {                    // heroScmdDt = R20000 的武将
       *   var e = this.heroScmdDt[t];
       *   var i = -1 != e.field_list.indexOf(EmbattleConst.embattleType.base);  // ★ base = 1
       *   if (i) this.szHeroList.push(e);                   // 上阵的进 szHeroList
       * }
       * ```
       * 而 **`szHeroList` 就是「个人空间 → 武将展示」6 个格子的数据源**
       * （`RoleInformUi.updateInfo`：`HeroCtrl.gInst().mainSzHeroList`）——
       * 空数组 ⇒ **6 个格子全部显示"暂无武将"**（用户实测，泛游那边显示的是上阵武将）。
       *
       * ## 现在怎么填
       * `formation.pos` 是 `{位置: 武将实例id}`，凡是出现在里面的武将，
       * 就带上 `{ type: 1 }`（`EmbattleConst.embattleType.base`）。
       * ⚠️ **保持数组完整**：`hero.field_list` 里可能还有别的阵容类型（2~16），
       *    这里只**增删 base**，不覆盖其他项。
       */
      field_list: player ? fieldListOf(player, hero.id) : hero.field_list,
      lock_status: hero.lock_status,
      replace_status: player && isHeroReplacing(player, hero.id) ? 1 : hero.replace_status,
      arena_status: hero.arena_status,
      attr_list: attrList,
      eqm_list: originalHero.eqm_list,
      // Native equipment slots clone this inline record. Linked weapons are display-only negative-ID loans.
      weapon_list: player&&data&&base.realm===5&&heroLinkPeer(data,player,hero.id)?hero.weapon_list:originalHero.weapon_list,
      jinnang_list: hero.jinnang_list,
      seal_list: hero.seal_list,
      skin_id: hero.skin_id,
      wake_lev: hero.wake_lev,
      jade_list: hero.jade_list,
      horse_list: hero.horse_list,
      dragon_vein_status: dragon.slot > 0 ? 1 : 0,
      dragon_weapon_lev: dragonWeaponLevel,
      dragon_eqm_list: hero.dragon_eqm_list,
      dragon_slot: dragon.kind,
      soul_id: player && data ? animalSoulId(data, player, hero.id) : 0,
      tactics_list: player ? tacticsListOf(player, hero) : hero.tactics_list,
      dragon_seal_list: hero.dragon_seal_list,
      link_id: player&&data?heroLinkPeer(data,player,hero.id):0,
      /** ★★ 英魂（`20090/20091`）：原来恒发 0 ⇒ 客户端永远显示"未激活"、英魂面板点不动 */
      brave_soul_status: Number(hero.brave_soul_status ?? 0),
      brave_soul_lev: Number(originalHero.brave_soul_lev ?? 0),
      rune_id: hero.rune_id,
      soul_list: hero.soul_list,
    };
  }

  private emptyHero(id: number): Record<string, unknown> {
    return this.heroToProto(createHero(0, id), null);
  }

  /**
   * 武将属性 —— 客户端 `HeroCtrl.gHAttrSum` 的等价实现（见 `services/fighting.ts`）:
   * `base + lev + careerstage + careerstar + 装备`，最后按 `halo` / `careerstar.hp|dmg`
   * 做万分比放大。
   *
   * ★ `halo` 由调用方算好传进来（只有**上阵**的武将才有）。
   */
  private attrList(
    hero: HeroEntity,
    base: Record<string, unknown>,
    data: GameData,
    halo: HaloBonus | null = null,
    /** ★ 神器等**全队绝对值**加成（见 `artifactAttrOf`） */
    extraFlat?: Record<string, number>,
    teamAura?: ReturnType<typeof teamTalentAuraOf>
  ): { key: number; value: number }[] {
    return attrMapToList(heroAttrs(data, { ...hero, halo, extraFlat, teamAura }, base));
  }

  private fightCapacity(attrList: { key: number; value: number }[]): number {
    return fightCapacity(attrList);
  }

  /** 只有上阵武将吃 halo（国家队）加成，见 `heroToProto` 里的说明 */
  private haloFor(player: Player, hero: HeroEntity, data: GameData): HaloBonus | null {
    if (!isOnFormation(player, hero.id)) return null;
    const base = currentHalo(player, data);
    /** ★ 军团技能百分比（每位 40 级 = 20%，见 guildSkillPer）也一起放大 */
    const gs = guildSkillPer(player, data);
    if (gs.hpPer === 0 && gs.dmgPer === 0) return base;
    return {
      hpPer: (base?.hpPer ?? 0) + gs.hpPer,
      dmgPer: (base?.dmgPer ?? 0) + gs.dmgPer,
      dmgReducePer: base?.dmgReducePer ?? 0,
    };
  }

  /* ------------------------- 操作 ------------------------- */

  private onLevelUp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = toNum(ctx.data.id);
    const hero = findHero(player, id);
    if (!hero) {
      ctx.session.send(NProto.R20004, { res: 0, msg: '武将不存在', id, lev: 0 });
      return;
    }
    const data = ctx.world.deps.data;
    /**
     * ★ 等级上限校验: hero_data.lev_limit[{star, stage, wake_lev}].lev_limit
     *   （与客户端 gHLevLimit 同一张表、同一个键）。到顶了就该去「进阶」，
     *   客户端此时也已经把「升级」按钮换成进阶按钮了。
     */
    const maxLev = heroLevelLimitFor(data, hero);
    if (maxLev > 0 && hero.lev >= maxLev) {
      ctx.session.send(NProto.R20004, { res: 0, msg: '武将等级已达上限，请先进阶', id, lev: hero.lev });
      return;
    }
    /**
     * ★ 先按「当前等级」读消耗，再自增 —— 否则 hero.lev 已经 +1，
     *   会读到下一级的消耗（等级越高消耗越大，等于少扣材料）。
     *
     * ★★ key 是 **`10000 * career + lev`**（表里就是 10001/10002…，`career` 字段另有一列），
     *   不是裸的 `lev`！原来用 `hero.lev` 查 → 永远查不到 → **消耗从来不扣**，
     *   而且客户端连点「升5级」时服务端因为读不到 `loss` 也不会报错，
     *   表现就是"点一次只升一级/没有反馈"。
     */
    const career =
      Number((data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id) ?? {}).career ?? 0) || 1;
    const levCfg = data.record<Record<string, unknown>>('hero_data', 'lev', 10000 * career + hero.lev);
    const loss = levCfg?.loss;
    if (!levCfg) {
      ctx.session.send(NProto.R20004, { res: 0, msg: '升级配置缺失', id, lev: hero.lev });
      return;
    }
    if (!canAfford(player, loss).ok) {
      sendItemShort(ctx); // 升级材料不足: R12199 弹「物品数量不足」
      ctx.session.send(NProto.R20004, { res: 0, msg: '升级材料不足', id, lev: hero.lev });
      return;
    }
    try {
      player.commitMutation(() => {
        if (!costByDesc(player, loss)) throw new Error('升级材料不足');
        hero.lev += 1;
        if (levCfg.award) grantByDesc(player, levCfg.award);
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.error(`武将升级失败 rid=${player.rid}: ${(e as Error).message}`);
      ctx.session.send(NProto.R20004, { res: 0, msg: '升级失败，请重试', id, lev: findHero(player, id)?.lev ?? 0 });
      return;
    }
    /**
     * R20002 updates the client's stored hero before the command acknowledgement.
     * R20008 belongs to breakthrough and would open the wrong result panel.
     *
     *   R20008 是「进阶」的应答（S20008 {id,stage} -> R20008 {id,stage,attr_list}），
     *   客户端只有本机发过 S20008 时才在等它；服务端无故推一条 R20008，
     *   客户端的 `on20008` 会当成进阶成功 -> `opHPUi()` 弹出「武将进阶」结果面板
     *   （实测就是用户看到的：点「升级」却弹出进阶）。
     *   on20004 itself does not update heroScmdDt; R20002 carries the new attributes.
     */
    this.pushChanged(ctx, hero);
    ctx.session.send(NProto.R20004, { res: 1, msg: '', id, lev: hero.lev });
    // 等级变了 -> 角色总战力/属性同步刷新（客户端大数字用服务端 fc）
    pushRoleData(ctx.session);
  }

  private onStageUp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = toNum(ctx.data.id);
    const hero = findHero(player, id);
    if (!hero) {
      sendError(ctx, ErrorCode.ITEM_MISSING); // 武将不存在: 弹「物品不存在」
      ctx.session.send(NProto.R20005, { res: 0, msg: '武将不存在', id, stage: 0 });
      return;
    }
    /**
     * ★ 进阶上限与材料（配置来自 hero_data.careerstage）：
     *   `stage` sheet 只有 0..6 共 7 档（stage6 的 need_lev=999999 表示封顶），
     *   而 `careerstage[career][stage].loss` 是**升到下一阶**的消耗
     *   （stage0: 铜钱 10000 + 进阶丹 1000050 × 50，与官方面板显示的 1万/50 完全一致）。
     *
     * ⚠️ 目前**不扣材料**，原因：进阶丹的唯一产地是「过关斩将」副本（dungeon type1，1200 层），
     *    服务端还没实现那个玩法，一旦开始扣就会出现"能进阶但拿不到材料"的死结。
     *    等副本接上后把 HERO_STAGEUP_COST 改成 true 即可（下方逻辑已写好）。
     */
    /**
     * ★ `stage` 语义纠正：**`S20005` 携带的 `stage` 是客户端请求升到的目标阶**，
     *   而客户端的进阶面板数据来自 `R20008 { id, stage, attr_list }`。
     *   原来这里只改 `hero.stage += 1` 并按 `careerstage` 扣费，
     *   但**面板显示的五档"等级上限"是客户端按 (star, stage) 组合算的**，
     *   需要按请求的 stage 落到 hero.stage 上。
     */
    const maxStage = 6;
    if (hero.stage >= maxStage) {
      ctx.session.send(NProto.R20005, { res: 0, msg: '已达最高阶', id, stage: hero.stage });
      return;
    }
    const data = ctx.world.deps.data;
    const row = careerStageRow(data, hero);
    const loss = row?.loss;
    if (!row) {
      ctx.session.send(NProto.R20005, { res: 0, msg: '进阶配置缺失', id, stage: hero.stage });
      return;
    }
    if (HERO_STAGEUP_COST) {
      if (!canAfford(player, loss).ok) {
        /**
         * 分类提示缺什么（官方是铜钱 1 万 + 进阶丹 50，两者来源不同：
         * 铜钱来自挂机/副本，进阶丹来自「过关斩将」），否则玩家不知道该去哪刷。
         */
        const lack: string[] = [];
        for (const d of parseDescriptors(loss)) {
          if (d.type !== 'loss') continue;
          const num = Math.trunc(Number(d.num) || 0);
          if (num <= 0) continue;
          if (d.label === 'item') {
            if (countItem(player, Number(d.base_id)) < num) {
              lack.push(`${d.label === 'item' ? itemName(data, Number(d.base_id)) : d.label}不足`);
            }
          } else if (getByLabel(player, d.label) < num) {
            lack.push(`${d.label === 'coin' ? '铜钱' : d.label}不足`);
          }
        }
        ctx.session.send(NProto.R20005, { res: 0, msg: `进阶需要${lack.join('、') || '更多材料'}`, id, stage: hero.stage });
        sendItemShort(ctx); // 进阶材料不足: 弹「物品数量不足」
        return;
      }
    }
    /**
     * ★★ 客户端进阶时发的是**目标阶**（`S20008 { id, stage }`，`HeroCtrl.send20008`），
     *   不是"升一阶"。原来这里忽略 `stage` 只做 `+= 1`，于是：
     *   - 客户端认为自己在 stage 2（面板显示上限 50）
     *   - 服务端存档还停在 stage 0（上限 30）
     *   → **升级时服务端按 stage 0 判上限，直接把升级请求拒掉**（表现为"进阶后点升级没用"）。
     *   所以这里要**以客户端给的目标阶为准**（并保证至少 +1）。
     */
    const nextStage = Number(ctx.data.stage ?? hero.stage + 1);
    if (!Number.isInteger(nextStage) || nextStage !== hero.stage + 1) {
      ctx.session.send(NProto.R20005, { res: 0, msg: '只能逐阶进阶', id, stage: hero.stage });
      return;
    }
    if (nextStage > maxStage) {
      ctx.session.send(NProto.R20005, { res: 0, msg: '已达最高阶', id, stage: hero.stage });
      return;
    }
    /**
     * ★★ **进阶阶数不能超过星数**（客户端 `getHeroIsCanStageUp` 里的硬限制）：
     *
     * ```js
     * e.prototype.getHeroIsCanStageUp = function(t){
     *   var e = this.getHeroStageByStage(t.stage);
     *   if (!e) return false;
     *   if (t.star == t.stage) return false;      // ★ 阶段 == 星数 → 不能再进阶
     *   ...
     *   var i = this.getHeroStageAttrByCareerAndStage(t.career, t.stage);
     *   if (e.need_lev > t.lev) return false;     // 等级门槛（stage 表 need_lev）
     * }
     * ```
     *
     * 用户实测反馈：「80级突破后才到五阶然后开始+2怒，你就直接60-100了吗」
     * —— 他的黄月英 **5 星**，所以 `stage` 上限就是 **5（五阶）**：
     * `hero_data#stage` 的 `need_lev` = 30/40/50/60/80/100，
     * 即 60 级→stage4(上限80)、**80 级→stage5(上限100)**、100 级就到头了
     * （5 星 `star_lev_limit=100`，`talent_level[10*5+5]` → 天赋 lv5 = 五阶「基础怒气+2」）。
     * 这一整套和客户端完全一致 —— 60~80 那段（stage 4）**没有被跳过**。
     *
     * ⚠️ 但服务端原来**没有这条限制** → 5 星也能升到 stage 6（`lev_limit=145`），
     * 比客户端允许的高一阶（客户端会拒绝，服务端却放行）。
     */
    const starCap = Math.max(0, Number(hero.star ?? 0));
    if (nextStage > starCap) {
      ctx.session.send(NProto.R20005, {
        res: 0,
        msg: `进阶阶数不能超过星级（${starCap} 星最多 ${starCap} 阶）`,
        id,
        stage: hero.stage,
      });
      return;
    }
    /**
     * ★ 等级门槛：`hero_data#stage` 的 `need_lev`。
     *
     * ⚠️ **索引是「当前阶」不是「目标阶」**（这里差点写错）：
     * 表按行序为 `[30, 40, 50, 60, 80, 100, 999999]`，含义是
     * 「从第 N 阶进阶到第 N+1 阶需要 `need_lev` 级」：
     *
     * | 行序 | need_lev | 含义 |
     * |---|---|---|
     * | 0 | 30 | stage0 → 1 需 30 级 |
     * | 1 | 40 | 1 → 2 |
     * | 2 | 50 | 2 → 3 |
     * | 3 | 60 | 3 → 4 |
     * | 4 | **80** | **4 → 5**（用户说的"80 级突破后才到五阶"） |
     * | 5 | 100 | 5 → 6 |
     * | 6 | 999999 | 6 阶封顶 |
     *
     * 所以取 `rows[hero.stage]`（当前阶），不是 `rows[nextStage]`。
     */
    const stageCfg = data.record<Record<string, unknown>>('hero_data', 'stage', hero.stage);
    if (!stageCfg) {
      ctx.session.send(NProto.R20005, { res: 0, msg: '进阶配置缺失', id, stage: hero.stage });
      return;
    }
    const needLev = Number(stageCfg.need_lev ?? 0);
    if (needLev > 0 && Number(hero.lev) < needLev) {
      sendLevelShort(ctx); // 进阶等级门槛不够: 弹「等级不足」
      ctx.session.send(NProto.R20005, {
        res: 0,
        msg: `进阶需要等级 ${needLev}`,
        id,
        stage: hero.stage,
      });
      return;
    }
    try {
      player.commitMutation(() => {
        if (HERO_STAGEUP_COST && !costByDesc(player, loss)) throw new Error('进阶材料不足');
        hero.stage = nextStage;
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.error(`武将进阶失败 rid=${player.rid}: ${(e as Error).message}`);
      ctx.session.send(NProto.R20005, { res: 0, msg: '进阶失败，请重试', id, stage: findHero(player, id)?.stage ?? 0 });
      return;
    }
    this.pushChanged(ctx, hero);
    ctx.session.send(NProto.R20005, { res: 1, msg: '', id, stage: hero.stage });
    ctx.session.send(NProto.R20008, { id, stage: hero.stage, attr_list: this.heroToProto(hero,data,player).attr_list });
    pushRoleData(ctx.session);
  }

  /** Same-camp conversion keeps the hero ID; only original target fodder and pill fees are consumed. */
  private onConvert(ctx: GameContext): void {
    const player=ctx.session.player;if(!player)return;const original=ctx.session,session=Object.create(original);
    session.send=(cmd:number,value:Record<string,unknown>)=>{const copy=structuredClone(value);player.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
    const requestedId=ctx.data.id,id=typeof requestedId==='number'&&Number.isSafeInteger(requestedId)&&requestedId>0&&requestedId<=0x7fffffff?requestedId:0;
    try{player.commitMutation(()=>{
      const q=heroConversionPlan(ctx,protectedHeroIds(player)),data=ctx.world.deps.data,refundLabels=new Set<string>();
      // Reuse the exact trained-fodder refund/equipment lifecycle used by normal star upgrades.
      for(const h of q.materials){const raws=this.progressRefunds(h,data);if(!raws)throw new HeroConversionError('请先卸下材料武将的特殊养成');for(const raw of raws){if(raw==='')continue;const entries=raw&&typeof raw==='object'?('type'in raw?[raw]:Object.values(raw)):[],rows=parseDescriptors(raw);if(!rows.length||rows.length!==entries.length)throw new HeroConversionError('材料武将培养返还配置缺失');for(const r of rows){if(r.type!=='gain'||typeof r.num!=='number'||!Number.isSafeInteger(r.num)||r.num<0)throw new HeroConversionError('材料武将培养返还配置无效');if(r.label==='item'){const cfg=data.record<any>('item_data','get_data',Number(r.base_id));if(!cfg||cfg.group===17||typeof r.base_id!=='number'||!Number.isSafeInteger(r.base_id)||r.base_id<1||![0,1].includes(Number(r.bind)))throw new HeroConversionError('材料武将培养返还道具缺失');}else{if(!['coin','hero_exp'].includes(r.label))throw new HeroConversionError('材料武将培养返还资源无效');refundLabels.add(r.label);}}}}
      for(const label of refundLabels){const n=player.read<any>('wallet')?.res?.[String(labelToAttr(label))]??0;if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0||n>0xffffffff)throw new HeroConversionError('材料返还资源存档无效');}
      const removed={removed:[]as number[]},loss=[{ids:q.materials.map(h=>({id:h.id})),item_ids:[]}];
      if(!this.consumeLossList(player,loss,{...q.source,base_id:q.target},'{self_point,5,'+q.materials.length+'}',data,removed))throw new HeroConversionError('目标五星武将材料不符合要求');
      for(const [key,n]of q.feesById)if(!removeItemById(player,key,n))throw new HeroConversionError('转化丹数量已改变');
      for(const entry of q.returns)returnEquipItem(player,entry,entry.bind??1);
      q.source.jinnang_list=[];q.source.horse_list=[];if(q.weaponTarget!==undefined){const weapon=q.source.weapon_list[0],owned=player.read<any>('bag').items.find((i:any)=>i.id===weapon.id);if(!owned)throw new HeroConversionError('神兵背包引用缺失');weapon.base_id=owned.base_id=q.weaponTarget;owned.lev=q.weaponLevel!;owned.exattr=setExattr(structuredClone(owned.exattr??weapon.exattr??[]),EquipAttrType.weaponStren,q.weaponLevel!);weapon.lev=q.weaponLevel!;weapon.exattr=structuredClone(owned.exattr);player.markDirty('bag');notifyBagChange(player);}
      q.source.base_id=q.target;q.source.skin_id=0;for(const key of ['career','realm','name'])if(key in q.source)(q.source as any)[key]=q.next[key];
      rememberHeroHandbook(player,[q.source]);rememberHeroAwakening(player,[q.source],data);rememberTacticsSlots(player,[q.source],data);player.markDirty('hero');
      // Refunds may create fresh stacks; check the complete native result before committing anything.
      const bag=player.read<any>('bag');if(!Number.isSafeInteger(bag.next_id)||bag.next_id>0x7fffffff||bag.items.length+BAG_VOLUME>32767||bag.items.some((i:any)=>!Number.isSafeInteger(i.num)||i.num<1||i.num>0x7fffffff))throw new HeroConversionError('培养返还超出背包数量上限');
      for(const label of refundLabels){const n=player.read<any>('wallet')?.res?.[String(labelToAttr(label))]??0;if(!Number.isSafeInteger(n)||n<0||n>0xffffffff)throw new HeroConversionError('培养返还超出资源数量上限');}
      ctx.session.send(NProto.R20003,{ids:removed.removed.map(id=>({id}))});this.pushList(ctx.session);pushRoleData(ctx.session);ctx.session.send(17000,new BagModule().payload(player,StorageType.backpack));ctx.session.send(NProto.R20048,{res:1,msg:'转化成功',id:q.source.id});
    });}catch(error){ctx.world.log.error('武将转化失败 rid='+player.rid+': '+String(error));original.send(NProto.R20048,{res:0,msg:error instanceof HeroConversionError?error.message:'武将转化保存失败，请重试',id});}
  }

  /** The native star panel requests next-star attributes before selecting or paying any materials. */
  private onStarPreview(ctx: GameContext): void {
    const player=ctx.session.player;if(!player)return;
    const rawId=ctx.data.id,requested=ctx.data.star,id=typeof rawId==='number'&&Number.isSafeInteger(rawId)&&rawId>0&&rawId<=0x7fffffff?rawId:0;
    const empty=()=>ctx.session.send(NProto.R20009,{id,star:0,attr_list:[]});
    if(!id||typeof requested!=='number'||!Number.isSafeInteger(requested)||requested<1||requested>127)return empty();
    const saved=player.read<HeroSave>('hero');if(!saved||!Array.isArray(saved.heroes))return empty();
    const matches=saved.heroes.filter(h=>h.id===id);if(matches.length!==1)return empty();const source=matches[0],data=ctx.world.deps.data,base=data.record<any>('hero_data','heroBase',source.base_id);
    if(base?.realm===5)return empty();
    const cap=base?.max_star;if(!Number.isSafeInteger(cap)||cap<1||cap>15||!Number.isSafeInteger(source.star)||source.star<1||source.star>cap||requested!==source.star+1)return empty();
    const star=Math.min(requested,cap);
    if(star>=5&&!data.records<any>('hero_data','careerstar').some(row=>row.career===base.career&&row.star===star))return empty();
    try{
      const save=structuredClone(saved),hero=save.heroes.find(h=>h.id===id)!;hero.star=star;
      const view=previewPlayer(player,{hero:save}),proto=this.heroToProto(hero,data,view);
      ctx.session.send(NProto.R20009,{id,star,attr_list:proto.attr_list});
    }catch(error){ctx.world.log.error('武将升星预览失败 rid='+player.rid+': '+String(error));empty();}
  }

  private onStarUp(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = toNum(ctx.data.id);
    const hero = findHero(player, id);
    if (!hero) {
      ctx.session.send(NProto.R20006, { res: 0, msg: '武将不存在', id, star: 0 });
      return;
    }
    if (isHeroReplacing(player, id)) {
      ctx.session.send(NProto.R20006, { res: 0, msg: '请先保存或者取消当前置换的武将信息', id, star: hero.star });
      return;
    }
    const data0 = ctx.world.deps.data;
    const base0 = data0.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id) ?? {};
    /**
     * ★★★ **星级上限 = 这张卡的 `heroBase.max_star`**（2026-10-04 用户报修）。
     *
     * 用户原话：「四星合五星点两次居然合出了六星，**上限是五星**」——
     * 就是这里少了上限校验。配置实测 `heroBase.max_star` 分布：
     * `{1:5 张, 2:4, 3:8, 5:16, 9:16, 10:1, 15:50}` —— 每张卡不同。
     * 全局硬上限 15（`careerstar` 表只覆盖到 15 星，朋友参考实现 `STAR_CAP = 15`）。
     */
    const starCap = Math.max(1, Math.min(15, Number(base0.max_star) || 15));
    if (hero.star >= starCap) {
      ctx.session.send(NProto.R20006, { res: 0, msg: '已达最高星级', id, star: hero.star });
      return;
    }
    /**
     * ★★★ **必须真的消耗材料**（同一次修）。
     *
     * 用户原话：「你升星**不消耗武将材料**，然后一直按升阶就会卡 bug」。
     * 原来是 `if (lossList !== undefined && !consumeLossList(...))` ——
     * **客户端不带 `loss_list`（或给空表）时什么都不扣** ⇒ 可以无限点、一路升过上限
     * （用户实测「一次应该只升到六星却变成了十星」就是这么点出来的）。
     * 现在：没有材料清单 = 材料不足，直接拒绝（与朋友参考实现的口径一致：
     * 材料从客户端给的 `loss_list` 里扣，扣不到就 `res=0`）。
     */
    const lossList = ctx.data.loss_list;
    if (!Array.isArray(lossList) || lossList.length === 0) {
      ctx.session.send(NProto.R20006, { res: 0, msg: '升星材料不足', id, star: hero.star });
      return;
    }
    const consumed = { removed: [] as number[] };
    const starCfg = data0.record<{ loss?: unknown; item_loss?: unknown; lev_limit?: number }>('hero_data', 'star', hero.star);
    if (!starCfg || player.row.lev < Number(starCfg.lev_limit ?? 0)) {
      ctx.session.send(NProto.R20006, { res: 0, msg: '升星等级不足或配置缺失', id, star: hero.star });
      return;
    }
    try {
      player.commitMutation(() => {
        heroAcquisitionProgress(player, getHeroes(player).heroes);
        if (!this.consumeLossList(player, lossList, hero, starCfg.loss, data0, consumed) || !costByDesc(player, starCfg.item_loss)) {
          throw new Error('升星材料不足或不符合要求');
        }
        hero.star += 1;
        rememberHeroHandbook(player, [hero]);
        recordHeroAcquisition(player, getHeroes(player).heroes, hero.star);
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.warn(`升星结算拒绝 rid=${player.rid}: ${(e as Error).message}`);
      sendItemShort(ctx); // 升星材料不足: 弹「物品数量不足」
      ctx.session.send(NProto.R20006, { res: 0, msg: '升星失败，请检查材料后重试', id, star: findHero(player, id)?.star ?? 0 });
      return;
    }
    /** 被吃掉的材料武将要从客户端列表里消失（`R20003 {ids}`） */
    if (consumed.removed.length > 0) {
      ctx.session.send(NProto.R20003, { ids: consumed.removed.map((x) => ({ id: x })) });
    }
    /**
     * ★ VIP 任务 42「合成1个5星武将」（`vip_data#3` 的 `type=29, trigger_type=123`）。
     *
     * `trigger_type=123` 是**计数型**：`onVipInfo` 里按
     * 「星级 ≥ `target` 的武将个数」统计，**不需要**在这里累加计数
     * —— 有 5 星武将自然就算达成。
     *
     * ⚠️ 语义存疑：配置里没有"合成"玩法，最接近的是升星。若原版指别的玩法，
     *    改 `vipTaskValue` 的 `case 123` 即可（这里不用动）。
     */
    this.pushChanged(ctx, hero);
    ctx.session.send(NProto.R20006, { res: 1, msg: '', id, star: hero.star });
    const data = ctx.world.deps.data;
    ctx.session.send(NProto.R20009, { id, star: hero.star, attr_list: this.heroToProto(hero,data,player).attr_list });
    pushRoleData(ctx.session);
  }

  /**
   * ★★★ **武将觉醒（成神）** `S20015 {id, loss_list}` → `R20015 {res, msg, id, lev}`
   *
   * 语义纠正的完整依据见 `register()` 里那段注释。规则：
   * - 只有 `heroBase.wake_lev > 0` 的卡能觉醒，上限 = `heroBase.wake_lev`；
   * - 消耗 = `hero_data#heroWake[目标等级].wake_item_loss`（**服务端按配置扣**，
   *   不信客户端的清单 —— 它的 `loss_list[].item_ids[].id` 语义存疑，见
   *   `consumeLossList` 的注释）+ 客户端给的**材料武将**（`loss_list[].ids`，
   *   与升星同一套校验：存在、未锁定、不能是自己）；
   * - 成功后先推 `R20002` 更新武将，再通知属性和觉醒结果。
   */
  private onWake(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = toNum(ctx.data.id);
    const reply = (res: number, msg: string, lev: number): void =>
      ctx.session.send(NProto.R20015, { res, msg, id, lev });
    const hero = findHero(player, id);
    if (!hero) return reply(0, '武将不存在', 0);
    const data = ctx.world.deps.data;
    const base = data.record<{ name?: string; wake_lev?: number }>('hero_data', 'heroBase', Number(hero.base_id)) ?? {};
    const maxWake = Math.max(0, Math.trunc(Number(base.wake_lev ?? 0)));
    const cur = Math.max(0, Math.trunc(Number(hero.wake_lev ?? 0)));
    if (maxWake <= 0) return reply(0, '该武将不能觉醒', cur);
    if (cur >= maxWake) return reply(0, '已达最高觉醒等级', cur);
    if (hero.star < 10 || player.row.lev < 110) return reply(0, '觉醒需要武将10星及角色110级', cur);
    const row = data.record<{ wake_item_loss?: unknown; wake_hero_loss?: unknown }>('hero_data', 'heroWake', cur + 1);
    if (!row) return reply(0, '觉醒配置缺失', cur);
    /** ① 材料武将（客户端选的那几个）：与升星同一套校验，扣不动就整单拒绝 */
    const lossList = ctx.data.loss_list;
    if (!Array.isArray(lossList) || lossList.length === 0) return reply(0, '觉醒材料不足', cur);
    /**
     * ② **道具消耗先做「够不够」的检查**（不扣）——
     *   顺序很关键：`consumeLossList` 会**真删材料武将**，如果先删再发现道具不够，
     *   玩家就白丢武将了（这个顺序错误在写注释时才发现，专门留个说明防复发）。
     */
    if (!canAfford(player, row.wake_item_loss).ok) return reply(0, '觉醒所需道具不足', cur);
    const consumed = { removed: [] as number[] };
    try {
      player.commitMutation(() => {
        if (!this.consumeLossList(player, lossList, hero, row.wake_hero_loss, data, consumed) || !costByDesc(player, row.wake_item_loss)) {
          throw new Error('觉醒材料不足或不符合要求');
        }
        hero.wake_lev = cur + 1;
        rememberHeroAwakening(player, getHeroes(player).heroes, data);
        rememberHeroHandbook(player, [hero]);
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.warn(`觉醒结算拒绝 rid=${player.rid}: ${(e as Error).message}`);
      return reply(0, '觉醒失败，请检查材料后重试', cur);
    }
    if (consumed.removed.length > 0) {
      ctx.session.send(NProto.R20003, { ids: consumed.removed.map((x) => ({ id: x })) });
    }
    this.pushChanged(ctx, hero);
    ctx.session.send(NProto.R20009, {
      id,
      star: hero.star,
      attr_list: this.heroToProto(hero,data,player).attr_list,
    });
    pushRoleData(ctx.session);
    reply(1, '', hero.wake_lev);
    ctx.world.log.info(`武将觉醒 rid=${player.rid} hero=${id}(${base.name ?? ''}) ${cur}->${hero.wake_lev}`);
  }

  /**
   * ★★★ **武将重生** `S20016 {id}` → `R20016 {res,msg,id,lev,stage}`。
   *
   * 语义与消耗口径见 `register()` 里的长注释。要点：
   * - 只**重置等级与进阶**（`lev → 1`、`stage → 0`），**星级/觉醒/装备全都不动**；
   * - 返还 = 当前 `careerstage` 行的 `return` + 当前 `lev` 行的 `return`
   *   （两张表的 `return` 都是**累计消耗**，所以取当前这一行就够，客户端也是这么算的）；
   * - `lev = 1` 时直接拒绝（客户端的按钮也是这时不出现）。
   */
  private onHeroReset(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const id = toNum(ctx.data.id);
    const reply = (res: number, msg: string, lev: number, stage: number): void =>
      ctx.session.send(NProto.R20016, { res, msg, id, lev, stage });
    const hero = findHero(player, id);
    if (!hero) return reply(0, '武将不存在', 0, 0);
    if (Number(hero.lev) <= 1) return reply(0, '等级为 1 的武将不能重生', hero.lev, hero.stage);

    const data = ctx.world.deps.data;
    const base = data.record<{ career?: number; name?: string }>('hero_data', 'heroBase', Number(hero.base_id)) ?? {};
    const career = Number(base.career ?? 0);
    /** ① 进阶返还（`careerstage[{career,stage}].return`） */
    const stageRow = data
      .records<{ career?: number; stage?: number; return?: unknown }>('hero_data', 'careerstage')
      .find((r) => Number(r.career) === career && Number(r.stage) === Number(hero.stage));
    /** ② 等级返还（`lev[10000*career + lev].return`） */
    const levRow = data.record<{ return?: unknown }>('hero_data', 'lev', 10000 * career + Number(hero.lev));
    if (!stageRow || !levRow) return reply(0, '重生返还配置缺失', hero.lev, hero.stage);
    let returned = 0;
    try {
      player.commitMutation(() => {
        const gotStage = grantByDesc(player, stageRow.return);
        const gotLev = grantByDesc(player, levRow.return);
        returned = gotStage.items.length + gotStage.assets.length + gotLev.items.length + gotLev.assets.length;
        hero.lev = 1;
        hero.stage = 0;
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.error(`武将重生失败 rid=${player.rid}: ${(e as Error).message}`);
      const current = findHero(player, id)!;
      return reply(0, '重生失败，请重试', current.lev, current.stage);
    }
    this.pushChanged(ctx, hero);
    pushRoleData(ctx.session);
    reply(1, '', hero.lev, hero.stage);
    ctx.world.log.info(
      `武将重生 rid=${player.rid} ${id}(${base.name ?? hero.base_id}) → 1 级 / 段 0；` +
        `返还 ${returned} 项`
    );
  }

  private onExpand(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getHeroes(player);
    // HeroConst.HBUYGMLS_SGC and openHeroBuyGirdUi: five slots per purchase.
    const prices = [100, 100, 150, 200, 250, 300];
    const cost = prices[Math.min(Math.max(0, save.buy_count), prices.length - 1)];
    if (getRes(player, RES_ATTR.gold) < cost) {
      sendCurrencyShort(ctx, 'gold');
      ctx.session.send(NProto.R20007, { res: 0, msg: '元宝不足', max_num: save.max_num, buy_count: save.buy_count });
      return;
    }
    try {
      player.commitMutation(() => {
        if (!costRes(player, RES_ATTR.gold, cost)) throw new Error('元宝不足');
        save.max_num += 5;
        save.buy_count += 1;
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.error(`扩容失败 rid=${player.rid}: ${(e as Error).message}`);
      const current = getHeroes(player);
      ctx.session.send(NProto.R20007, { res: 0, msg: '扩容失败，请重试', max_num: current.max_num, buy_count: current.buy_count });
      return;
    }
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R20007, { res: 1, msg: '', max_num: save.max_num, buy_count: save.buy_count });
  }

  /** Sacrifice uses the same star, level, stage and awakening refunds as the client preview. */
  private onResolve(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getHeroes(player);
    const fail = (msg: string): void => ctx.session.send(NProto.R20012, { res: 0, msg });
    if (!Array.isArray(ctx.data.ids)) return fail('武将列表无效');
    const ids = ctx.data.ids.map((x: { id?: unknown }) => Number(x?.id));
    if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) return fail('武将列表无效或重复');
    if (ids.length === 0) return fail('请选择要献祭的武将');
    if (ids.length > RESOLVE_MAX) return fail(`每次最多可献祭 ${RESOLVE_MAX} 个武将`);
    if (ids.some(id => dgnResidentIds(player).includes(id))) return fail('请先将武将移出龙脉槽位');

    const data = ctx.world.deps.data;
    const inFormation = protectedHeroIds(player);
    const targets: HeroEntity[] = [];
    for (const id of ids) {
      const hero = save.heroes.find((h) => h.id === id);
      if (!hero) return fail('武将不存在');
      if (hero.lock_status === 1) return fail(`武将「${hero.id}」已锁定，请先解锁`);
      if (hero.replace_status || isHeroReplacing(player, id)) return fail('置换中的武将不能献祭，请先保存或取消');
      if (inFormation.has(id)) return fail('上阵中的武将不能献祭，请先下阵');
      const base = data.record<any>('hero_data', 'heroBase', hero.base_id);
      if (!base || Number(base.realm) === 5) return fail('该武将不能献祭');
      if (!this.progressRefunds(hero, data)) return fail('武将返还配置缺失或需先卸下特殊养成');
      if (!data.record<any>('hero_data', 'star', hero.star)?.decompose) return fail('献祭奖励配置缺失');
      targets.push(hero);
    }

    const removeIds = new Set(targets.map((h) => h.id));
    try {
      player.commitMutation(() => {
        rememberHeroHandbook(player, save.heroes);
        rememberHeroAwakening(player, save.heroes, data);
        rememberTacticsSlots(player, save.heroes, data);
        for (const hero of targets) {
          for (const raw of this.progressRefunds(hero, data)!) grantByDesc(player, raw);
          grantByDesc(player, data.record<any>('hero_data', 'star', hero.star)!.decompose);
          if (hero.wake_lev) grantByDesc(player, data.record<any>('hero_data', 'heroWake', hero.wake_lev)!.decompose);
          for (const equip of hero.eqm_list) returnEquipItem(player, equip, equip.bind ?? 1);
        }
        save.heroes = save.heroes.filter((h) => !removeIds.has(h.id));
        recordGameplayAchievement(player, 'sacrificedHeroes', targets.length);
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.error(`献祭失败 rid=${player.rid}: ${(e as Error).message}`);
      return fail('献祭失败，请重试');
    }
    ctx.session.send(NProto.R20003, { ids: ids.map(id => ({ id })) });
    markSystemDirty(player, 'hero');
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R20012, { res: 1, msg: '' });
    ctx.world.log.info(
      `武将献祭 rid=${player.rid} 献祭 ${targets.length} 个（${targets.map((h) => `${h.base_id}★${h.star}`).join(',')}）` +
        ` → 已按配置返还，剩余武将 ${save.heroes.length}`
    );
  }

  /**
   * `S20014 {hero_id, status}` → 锁定(1)/解锁(0)。
   *
   * ⚠️ **`hero.lock_status` 是 `number`，不能直接赋 `status`**：
   *   客户端解锁发 `status: 0`，而 `ctx.data` 取出来可能是 `0`/`false`/缺省，
   *   统一用「`=== 1` 才算锁定」的判定（与客户端 `1 != a.lock_status` 一致），
   *   否则会出现"解锁了但服务端还认为是锁定"。
   */
  private onLock(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const lock = toNum(ctx.data.status) === 1 ? 1 : 0;
    const hero = findHero(player, heroId);
    if (!hero) {
      ctx.session.send(NProto.R20014, { res: 0, msg: '武将不存在', hero_id: heroId, status: lock });
      return;
    }
    hero.lock_status = lock;
    player.markDirty('hero');
    markSystemDirty(player, 'hero');
    ctx.session.send(NProto.R20014, { res: 1, msg: '', hero_id: heroId, status: lock });
    ctx.world.log.info(`武将${lock ? '锁定' : '解锁'} rid=${player.rid} 武将${heroId}`);
  }

  /**
   * **穿戴装备**（`S20010 {hero_id, item_id}`，item_id 是**背包里的实例 id**）。
   *
   * ★★ 这里原来是「武将合成/招募」—— 完全用错了协议，于是点「一键装备」永远回"道具不足"。
   *   客户端 `HeroCtrl.sd20010` 发的是 `{hero_id: curHDt.id, item_id: 袋内装备实例id}`，
   *   只在 `res != 0` 时报错，成功后靠服务端推 `R20000` 刷新面板。
   *   `S20011 { hero_id, eqm_id }` 是**卸下**（eqm_id 传装备位 pos）。
   */
  private onEquip(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = toNum(ctx.data.hero_id);
    const itemId = toNum(ctx.data.item_id);
    const hero = findHero(player, heroId);
    if (!hero) {
      ctx.session.send(NProto.R20010, { res: 0, msg: '武将不存在', hero_id: heroId });
      return;
    }
    const bag = findItemById(player, itemId);
    if (!bag) {
      ctx.session.send(NProto.R20010, { res: 0, msg: '道具不足', hero_id: heroId });
      return;
    }
    /** 装备位 = `item_data.get_data[base_id].type`（1=武器 2=衣服 3=护腿 4=鞋） */
    const itemCfg = data.findRecord<Record<string, unknown>>('item_data', bag.base_id, ['get_data']);
    if (Number(itemCfg?.group) !== 3) {
      ctx.session.send(NProto.R20010, { res: 0, msg: '该道具不能穿戴', hero_id: heroId });
      return;
    }
    const slot = Number(itemCfg?.type ?? 0);
    if (slot < 1) {
      ctx.session.send(NProto.R20010, { res: 0, msg: '装备位无效', hero_id: heroId });
      return;
    }
    try {
      player.commitMutation(() => {
        const equipped = takeEquipItem(player, itemId);
        if (!equipped || equipped.num < 1) throw new Error('装备不存在');
        hero.eqm_list ??= [];
        const old = hero.eqm_list.find(e => Number(e.pos) === slot);
        if (old) returnEquipItem(player, old, old.bind ?? 1);
        hero.eqm_list = hero.eqm_list.filter(e => Number(e.pos) !== slot);
        hero.eqm_list.push({ id: equipped.id, pos: slot, base_id: equipped.base_id,
          bind: equipped.bind, lev: equipped.lev ?? 0, star: 1, exattr: structuredClone(equipped.exattr ?? []) });
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.error(`穿戴失败 rid=${player.rid}: ${(e as Error).message}`);
      ctx.session.send(NProto.R20010, { res: 0, msg: '穿戴失败，请重试', hero_id: heroId });
      return;
    }
    ctx.session.send(NProto.R20010, { res: 1, msg: '', hero_id: heroId });
    this.pushList(ctx.session);
    this.onDetail(ctx);
    pushRoleData(ctx.session);
  }

  /** 卸下装备（`S20011 { hero_id, eqm_id }`，eqm_id 是装备位 `pos`） */
  private onUnequip(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = toNum(ctx.data.hero_id);
    const eqmId = toNum(ctx.data.eqm_id);
    const hero = findHero(player, heroId);
    if (!hero || !hero.eqm_list?.length) {
      ctx.session.send(NProto.R20011, { res: 0, msg: '没有可卸下的装备', hero_id: heroId });
      return;
    }
    const hit = hero.eqm_list.find((e) => Number(e.pos) === eqmId);
    if (!hit) {
      ctx.session.send(NProto.R20011, { res: 0, msg: '该装备位是空的', hero_id: heroId });
      return;
    }
    try {
      player.commitMutation(() => {
        returnEquipItem(player, hit, hit.bind ?? 1);
        hero.eqm_list = hero.eqm_list.filter(e => e !== hit);
        player.markDirty('hero');
      });
    } catch (e) {
      ctx.world.log.error(`卸装失败 rid=${player.rid}: ${(e as Error).message}`);
      ctx.session.send(NProto.R20011, { res: 0, msg: '卸装失败，请重试', hero_id: heroId });
      return;
    }
    ctx.session.send(NProto.R20011, { res: 1, msg: '', hero_id: heroId });
    this.pushList(ctx.session);
    this.onDetail(ctx);
    pushRoleData(ctx.session);
  }

  /** Cumulative refunds; special progression needs its own verified return rules. */
  private progressRefunds(hero: HeroEntity, data: GameData): unknown[] | null {
    if (hero.rune_id || hero.brave_soul_status || hero.brave_soul_lev ||
      Object.entries(hero).some(([key, value]) => key.endsWith('_list') &&
        !['field_list', 'eqm_list'].includes(key) && Array.isArray(value) && value.length)) return null;
    const base = data.record<any>('hero_data', 'heroBase', hero.base_id);
    if (!base) return null;
    const lev = data.record<any>('hero_data', 'lev', Number(base.career) * 10000 + hero.lev);
    const stage = data.records<any>('hero_data', 'careerstage').find(row => Number(row.career) === Number(base.career) && Number(row.stage) === hero.stage);
    if (!lev || !stage || (hero.wake_lev && !data.record<any>('hero_data', 'heroWake', hero.wake_lev)?.decompose)) return null;
    return [lev.return, stage.return];
  }

  /** Consume exact nested {ids,item_ids} groups from BWXX loss configuration. */
  consumeBraveSoulMaterials(player:Player,raw:unknown,hero:HeroEntity,count:number,data:GameData,out:{removed:number[]}):boolean {
    // The native soul chooser explicitly selects same-name five-star magic copies too.
    const magicSoul=data.record<any>('hero_data','heroBase',hero.base_id)?.realm===5;
    return this.consumeLossList(player,raw,hero,'{self_point,5,'+count+'}',data,out,magicSoul);
  }

  private consumeLossList(player: Player, raw: unknown, hero: HeroEntity, rule: unknown,
    data: GameData, out: { removed: number[] },magicSoul=false): boolean {
    const text = String(rule ?? '').replace(/\s/g, '');
    const matches = [...text.matchAll(/\{([^{}]+)\}/g)];
    if (!text || matches.map(m => m[0]).join(',') !== text || !Array.isArray(raw) || raw.length !== matches.length) return false;
    const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
    if (!base) return false;
    const needItems = new Map<number, number>();
    const needHeroes = new Set<number>();
    const deployed = protectedHeroIds(player);
    for (const [i, match] of matches.entries()) {
      const [kind, a, b] = match[1].split(',');
      if (!['self', 'self_point', 'realm_point', 'realm_rand', 'rand'].includes(kind)) return false;
      const count = Number(kind === 'self' ? a : b);
      const star = Number(kind === 'self' ? base.star : a);
      const baseId = kind === 'self' || kind === 'self_point' ? hero.base_id : kind === 'realm_point' ? Number(base.point_hero) : 0;
      const realm = kind === 'rand' ? 0 : Number(base.realm);
      if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(star) || star <= 0) return false;
      const group = raw[i];
      if (!group || !Array.isArray(group.ids) || !Array.isArray(group.item_ids) || group.ids.length + group.item_ids.length !== count) return false;
      for (const entry of group.ids) {
        const id = Number(entry?.id);
        const h = findHero(player, id);
        if (!Number.isSafeInteger(id) || id === hero.id || needHeroes.has(id) || !h || h.lock_status ||
          h.replace_status || isHeroReplacing(player, id) || deployed.has(id)) return false;
        const material = data.record<Record<string, unknown>>('hero_data', 'heroBase', h.base_id);
        if (!material || h.star !== star || (baseId && h.base_id !== baseId) ||
          (realm && Number(material.realm) !== realm) || Number(material.realm) === 5&&!(magicSoul&&baseId===hero.base_id&&star===5)) return false;
        if (h.wake_lev > 0 || !this.progressRefunds(h, data)) return false;
        needHeroes.add(id);
      }
      for (const entry of group.item_ids) {
        if (baseId) return false;
        const id = Number(entry?.id);
        const item = findItemById(player, id);
        if (!Number.isSafeInteger(id) || !item) return false;
        const cfg = data.record<Record<string, unknown>>('item_data', 'get_data', item.base_id);
        if (!cfg || Number(cfg.group) !== 36 || Number(cfg.star) !== star ||
          (realm && Number(cfg.realm) !== 0 && Number(cfg.realm) !== realm)) return false;
        needItems.set(id, (needItems.get(id) ?? 0) + 1);
      }
    }
    for (const [id, count] of needItems) if (Number(findItemById(player, id)?.num ?? 0) < count) return false;
    for (const id of needHeroes) {
      const material = findHero(player, id)!;
      for (const raw of this.progressRefunds(material, data)!) grantByDesc(player, raw);
      for (const equip of material.eqm_list) returnEquipItem(player, equip, equip.bind ?? 1);
    }
    for (const [id, count] of needItems) if (!removeItemById(player, id, count)) throw new Error('材料扣除失败');
    const save = getHeroes(player);
    rememberHeroHandbook(player, save.heroes);
    rememberHeroAwakening(player, save.heroes, data);
    rememberTacticsSlots(player, save.heroes, data);
    save.heroes = save.heroes.filter(h => !needHeroes.has(h.id));
    out.removed.push(...needHeroes);
    player.markDirty('hero');
    return true;
  }
}

/**
 * `EmbattleConst.embattleType.base` —— **客户端阵容类型 1 = 主阵容"上阵"**。
 *
 * 客户端定义（`EmbattleConst`）：
 * ```js
 * base=1, type2=2, type3=3, type4=4, type5=5, arena=6, trial=7,
 * expedition=8, runningMan=9, guildDungeon=10, … warlords=13 …
 * ```
 * 目前服务端只维护主阵容（`formation.pos`），所以只填 `1`。
 */
const EMBATTLE_TYPE_BASE = 1;

/**
 * 算一个武将当前的 `field_list`（客户端用来判断"在哪些阵容里上阵"）。
 *
 * 见 `pushList` 里 `field_list` 的详细注释 —— **空数组会导致
 * 「个人空间 → 武将展示」6 个格子全显示"暂无武将"**。
 */
function fieldListOf(player: Player, heroId: number): { type: number }[] {
  const pos = player.get<{ pos?: Record<string, number> }>('formation', () => ({ pos: {} }))?.pos ?? {};
  const inMain = Object.values(pos).some((v) => toNum(v) === heroId);
  return inMain ? [{ type: EMBATTLE_TYPE_BASE }] : [];
}

/** 该武将是否在**主阵容**（`formation.pos`）里上阵 —— halo 只加给上阵武将 */
export function isOnFormation(player: Player, heroId: number): boolean {
  const pos = player.get<{ pos?: Record<string, number> }>('formation', () => ({ pos: {} }))?.pos ?? {};
  return Object.values(pos).some((v) => toNum(v) === heroId);
}

/**
 * 当前主阵容上阵武将触发的 halo（国家队加成）—— 没有触发返回 `null`。
 *
 * ★ 传入的是**上阵武将的 `realm`**（`heroBase[baseId].realm`），因为客户端
 *   `getMatrixHaloType` 内部就是 `GlobalCtrl.getHeroCountry(baseId)` = `heroBase[baseId].realm`。
 * ★ 加成给**全体上阵武将**（同一份 `HaloBonus` 发给每个上阵武将）。
 */
export function currentHalo(player: Player, data: GameData, formation?: Record<string, number>, extraHeroes: HeroEntity[] = []): HaloBonus | null {
  const pos = formation ?? player.get<{ pos?: Record<string, number> }>('formation', () => ({ pos: {} }))?.pos ?? {};
  const realms: number[] = [];
  for (const heroId of Object.values(pos)) {
    const h = extraHeroes.find(h => h.id === toNum(heroId)) ?? findHero(player, toNum(heroId));
    if (!h) continue;
    const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', h.base_id);
    if (!base) continue;
    realms.push(Number(base.realm ?? 0));
  }
  return haloBonus(data, realms);
}

/**
 * 一次最多献祭几个武将（客户端 `quickAddResolve` 里同样是 8）。
 */
const RESOLVE_MAX = 8;

/** Heroes referenced by any saved team or help selection cannot be consumed. */
function protectedHeroIds(player: Player): Set<number> {
  const formation = player.get<{ pos: Record<string, number>; trial?: Record<string, number>; bySign?: Record<string, Record<string, number>> }>('formation', () => ({ pos: {} }));
  const help = player.get<{ sel: Record<string, number>; dispatched: Record<string, number[]> }>('help', () => ({ sel: {}, dispatched: {} }));
  return new Set([...animalSoulHeroIds(player),...storedLinkedIds(player),...dgnResidentIds(player), ...Object.values(formation.pos), ...Object.values(formation.trial ?? {}),
    ...Object.values(getDungeonSave(player).endlessRun?.positions ?? {}),
    ...Object.values(formation.bySign ?? {}).flatMap(p => Object.values(p)),
    ...Object.values(help.sel ?? {}), ...Object.values(help.dispatched ?? {}).flat()].map(Number));
}

/**
 * 武将等级上限（实现在 services/fighting.ts，与客户端 gHLevLimit 同一张 lev_limit 表）。
 * 表里查不到时返回 0 表示"不限制"。
 */
function heroLevelLimitFor(data: GameData, hero: HeroEntity): number {
  return heroLevelLimit(data, hero);
}

/**
 * 是否开启「进阶扣材料」。
 * ✅ 已开启：进阶丹（1000050）的唯一产地「过关斩将」副本已验证可用
 *    （实测连打 3 层拿到 16 个，见 docs/re/hero-advance.md），材料链闭环。
 * 消耗来自 `hero_data.careerstage[{career, stage}].loss`
 *   （stage0→1: 铜钱 10000 + 进阶丹 50，与官方面板一致）。
 */
const HERO_STAGEUP_COST = true;

/** 道具名（提示用） */
function itemName(data: GameData, baseId: number): string {
  const row = data.findRecord<Record<string, unknown>>('item_data', baseId, ['get_data']);
  return String(row?.name ?? `道具${baseId}`);
}

/** 取 `hero_data.careerstage[{career, stage}]` 行（进阶消耗/属性都在这一行） */
function careerStageRow(data: GameData, hero: HeroEntity, base?: Record<string, unknown>): Record<string, unknown> | undefined {
  const b = base ?? (data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id) ?? {});
  const career = Number(b.career ?? 0);
  for (const row of data.records<Record<string, unknown>>('hero_data', 'careerstage')) {
    if (Number(row.career) === career && Number(row.stage) === hero.stage) return row;
  }
  return undefined;
}

function toNum(v: unknown): number {
  if (typeof v === 'bigint') return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
