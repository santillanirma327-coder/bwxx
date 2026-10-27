import {heroLinkEffective} from '../services/heroLinkState.ts';
/**
 * ★★★ **魂石 / 兵符**（`hero_rune_data`，协议段 **`17060~17063` + `20901~20913`**）—— 2026-10-05 重写。
 *
 * ## 用户实测线索
 * 用户发了三张图并说「**魂石和兵符有关**，你好好查一下」：
 * - 前两张是 **Wiki 的兵符搭配表**：`腾蛇/麒麟/天马/应龙/白泽/凤凰` + `全(素*松屏石12%攻击)`，
 *   总加成 `64000攻击 / 32%伤害 / 44%攻击 / 16暴击`，还有 `16灭魂+16灭蜀+16自选灭`
 * - 第三张是游戏里的 **冥沼商城**（`魂石礼包` / `庶兽符碎片` / `破军兽符碎片` …）
 *
 * ## 一、这是什么系统（证据链）
 * | 证据 | 出处 |
 * |---|---|
 * | 客户端面板 `HRuneBag`（兵符背包）/ `HHyHbUi`（**魂石图鉴**）/ `HHyCombUi`（**魂石合成**）| `main.beautified.js:57516-57552`、`:57407-57515` |
 * | 数据 `hRuneHyCfg()`→**`hero_rune_data#5`**、`hRuneCfg()`→`#2`、`hRuneSkCfg()`→`#3`、`hRuneHbCfg()`→`#4` | `main.beautified.js:81780-81795` |
 * | 合成表 `CombCtrl.gCbHyCfgDt()` = **`comb_data[12]`**（魂石升星链）、`hRuneComCfgs()` = **`comb_data[11]`**（兵符碎片） | `main.beautified.js:160586-160587`、`:81789` |
 * | 规则文案 `14200/14201`（兵符基础规则）、`14202`（分解规则） | `language.json` |
 *
 * `14201` 原文（**这就是本系统的权威规则**）：
 * ```
 * 1.兵符通过消耗对应数量的兵符碎片合成获得；已拥有的兵符不可再次进行合成；
 * 2.武将能够穿戴已拥有的兵符，穿戴后的武将将获得对应的效果，每个兵符只能给1名武将穿戴；
 * 3.兵符拥有不同数量和类型的魂石槽，武将穿戴兵符后，能够为魂石槽镶嵌对应类型的魂石；
 * 4.同一个兵符中，同名魂石只能镶嵌1个。
 * ```
 * `14202` 原文：
 * ```
 * 1.兵符碎片和魂石分解后可获得一定数量的碎石；
 * 2.已拥有兵符的兵符碎片才能进行分解；
 * 3.分解的魂石如果有对其进行培养，会直接将培养中消耗的魂石也分解成对应数量的碎石
 * ```
 *
 * ## 二、协议对照表（**逐个从客户端源码反查**，不是猜的）
 * | 协议 | 语义 | 客户端调用点 | 回包 |
 * |---|---|---|---|
 * | `S20901 {}` | 查**已合成的兵符** + 穿在谁身上 | `HeroCtrl` 初始化就发（`:17653`） | `R20901 {rune_list:[{base_id,hero_id}]}` |
 * | `S20902 {}` | 查**已激活的兵符图鉴** | 同上（`:17653`） | `R20902 {book_list:[{base_id}]}` |
 * | `S20903 {rune_id,hero_id}` | **穿戴兵符** | `sd20903(silk_base_id, target_id)`（`:86212` 兵符穿戴页 index 0） | `R20903 {res,msg,rune_id,hero_id}` |
 * | `S20904 {src_hero_id,tar_hero_id}` | **把兵符从 A 将换到 B 将**（兵符穿戴页 index 1「抢来穿」） | `:86212` | `R20904 {res,msg,src_hero_id,tar_hero_id}` |
 * | `S20905 {hero_id,item_id,pos}` | **镶嵌魂石**（`item_id` = **背包实例 id**） | `sd20905(target_id, silk_id, target_pos)`（`:86212` 魂石页 index 0） | `R20905 {res,msg,hero_id,item_id,pos}` |
 * | `S20906 {hero_id}` | **卸下兵符**（含魂石退回） | `RuneTips` 的「卸下」（`:73240`） | `R20906 {res,msg,hero_id}` |
 * | `S20907 {hero_id,pos}` | **卸下该格魂石** | `RuneHyTs` 的「卸下」（`:73169`） | `R20907 {res,msg,hero_id,pos}` |
 * | `S20908 {hero_id}` | **一键卸下**（兵符 + 全部魂石） | `HRuneUi` cp2（`:93159`） | `R20908 {res,msg,hero_id}` |
 * | `S20909 {hero_id}` | **一键穿戴**（自动挑最好兵符 + 各槽最优魂石） | `HRuneUi` cp3（`:93162`，3 秒节流 + `10804`「一键穿戴过于频繁」） | `R20909 {res,msg,hero_id}` |
 * | `S20910 {base_id}` | **激活兵符图鉴** | `:92850` | `R20910 {res,msg,base_id}` |
 * | `S20911 {page,hero_id}` | 兵符列表（page 0 未穿戴 / 1 已穿戴，客户端自己过滤） | `sd20911`（`:19769`） | `R20911 {hero_id,page,rune_list[{base_id,hero_id,hero_name,soul_list[{pos,soul_base_id}]}]}` |
 * | `S20912 {hero_id,pos}` | **该槽可镶嵌的魂石**（含别人身上的「可抢」） | `sd20912`（`:19820`） | `R20912 {soul_list[{base_id,hero_id,hero_name,pos}]}` |
 * | `S20913 {src_hero_id,src_pos,tar_hero_id,tar_pos}` | **抢魂石**（魂石页 index 1） | `:86212` | `R20913 {res,msg,...}` |
 * | `S17060 {rune_id}` | **合成兵符**（消耗 `comb_data#11[rune_id].comb_num` 个碎片） | `sd17060`（`:24572`，`HHyCombUi` 之外的「碎片合成」） | `R17060 {res,msg,rune_id}` |
 * | `S17061 {hero_id,soul_id,type,pos}` | **魂石合成/升级**（`HHyCombUi` cp10 按钮，文案 `14303`「已满级」/`14304`「合成」） | `sd17061`（`:57495`） | `R17061 {res,msg,soul_id,hero_id,type,pos}` |
 * | `S17062 {item_id,number}` | **兵符碎片分解**（`item_id` = 背包实例 id） | `sd17062`（`:24584`） | `R17062 {res,msg,item_id,number}` |
 * | `S17063 {item_id,number}` | **魂石分解** | `sd17063`（`:24590`） | `R17063 {res,msg,item_id,number}` |
 *
 * ### ⚠️ 2026-10-05 之前的三处**错**（本次修）
 * ① `S17061` 被当成了"穿戴/卸下魂石" ✗ —— 实际是**魂石合成**（`14303/14304` 的按钮文案 + `14305`
 *    「是否消耗上述魂石，将[0]升级为[1]？」）。**穿戴魂石是 `S20905`**。
 * ② `S17060` 合成兵符**不收碎片** ✗ —— `14201` 第 1 条明写"通过消耗对应数量的兵符碎片合成获得"，
 *    客户端也先判 `o.chips >= o.mChips`（`:24617/24662`）才发 `sd17060`。
 * ③ `S17062` 分解兵符碎片**不校验"已拥有该兵符"** ✗ —— `14202` 第 2 条 + 客户端
 *    `clkRsItem` 的 `isAct` 门（`:24713-24720`，未拥有时提示「未拥有该兵符，不能分解碎片」）。
 *
 * ## 三、配置
 * | sheet | 行数 | 内容 |
 * |---|---|---|
 * | `hero_rune_data#1` | 3 | `open_lev=175`、`rune_soul_max_level=8`、**`hero_star_limit=10`**（武将 ≥10 星才能穿兵符，见 `gBfLock`） |
 * | `hero_rune_data#2` | 24 | **兵符**：`{rune_id, quality(3~6), name, pos_realm_cond, fight, attr, skill}` |
 * | `hero_rune_data#3` | 18 | 兵符技能（**纯文本**，无结构化数值 ⇒ 未接线，见文末待办） |
 * | `hero_rune_data#4` | 9 | **图鉴**：`{handbook_name, rune_id_list, attr, power}` |
 * | `hero_rune_data#5` | 220 | **魂石**：`{soul_id, group, level, name, quality, attr, realm, power}` |
 * | `comb_data#11` | 24 | 兵符碎片：`{rune_chip, comb_num(20/60/100/160), return:碎石×100/150/200/300}` |
 * | `comb_data#12` | 220 | 魂石升星链：`{comb_soul_id(下级), comb_num(2), return:碎石}` |
 *
 * `pos_realm_cond` 是**逗号分隔的每槽阵营**（`0` = 不限），长度 = 魂石槽数：
 * ```
 * "0,1,2"      3 槽（3 阶兵符）
 * "1,2,3,4,4"  5 槽（6 阶兵符）
 * "0,0,1,2,3,3,4,4,4"  9 槽
 * ```
 * 客户端 `gHyPosType(runeId, pos)`（`:24233`）= `pos_realm_cond.split(",")[pos-1]`，同一张表。
 *
 * ## 四、item_data 归属（实测）
 * | 东西 | base_id | group |
 * |---|---|---|
 * | 魂石 | `#5.soul_id`（8110101…） | **38**（客户端 `BackpackConst.EItmGp.gp38`） |
 * | 兵符 | `#2.rune_id`（9003001…） | 39 |
 * | 兵符碎片 | `#11.rune_chip`（9103001…） | 40 |
 * | 碎石（分解产物） | `89` | 17（**资源伪道具 ⇒ 进钱包**，见 `services/attrs.ts`） |
 *
 * ## 五、本模块范围
 * - ✅ 上面 17 个协议全部注册
 * - ✅ 13个变更入口统一事务落盘，提交后才发送成功/刷新/完成日志；失败回滚材料、装备和钱包
 * - ✅ 魂石 `attr` 接进 `heroAttrs`；兵符 `fight` + 魂石 `power` 进固定战力
 * - ✅ **兵符图鉴**改成**玩家级 + 需激活**（`fighting.ts: runeHandbookOf`）
 * - ⏳ 兵符技能（`#3`，18 条纯文本）没有结构化数值 ⇒ 战斗里暂不生效
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
/** ★ `findItemById` / `removeItemById`：镶嵌/分解时客户端传的是**背包实例 id**（`e.id`），不是 `base_id` */
import { addItem, countItem, findItemById, getBag, notifyBagChange, removeItem, removeItemById } from '../services/item.ts';
import { markSystemDirty } from '../services/systemSync.ts';
import { getRuneSave, type RuneSave } from '../services/runeState.ts';
import { findHero, getHeroes, type HeroEntity } from './hero.ts';
import { BagModule, StorageType } from './bag.ts';
import { pushRoleData } from './role.ts';
import { grantByDesc, parseDescriptors } from '../services/rewards.ts';
import { labelToAttr } from '../services/attrs.ts';

/** 魂石页签（realm）—— 客户端 `HHyHbUi` 的 `ComTabBarUi(["橙色魂石","红色魂石"])` + `gHyHbDt` 的 `r=[1,2,3,4]` */
const SOUL_REALMS = [1, 2, 3, 4];
/** 每个兵符的魂石槽数上限（实测 `pos_realm_cond` 最长 9 段，客户端按段数画圈） */
const SOUL_POS_MAX = 9;
/** 魂石在 `item_data` 里的 `group`（客户端 `BackpackConst.EItmGp.gp38`） */
const ITEM_GROUP_SOUL = 38;

/** 兵符配置行（`hero_rune_data#2`） */
interface RuneRow {
  rune_id?: unknown;
  quality?: unknown;
  name?: unknown;
  pos_realm_cond?: unknown;
  fight?: unknown;
  attr?: unknown;
  skill?: unknown;
}
/** 魂石配置行（`hero_rune_data#5`） */
interface SoulRow {
  soul_id?: unknown;
  group?: unknown;
  level?: unknown;
  name?: unknown;
  quality?: unknown;
  attr?: unknown;
  realm?: unknown;
  power?: unknown;
}
/** 图鉴配置行（`hero_rune_data#4`） */
interface BookRow {
  handbook_name?: unknown;
  rune_id_list?: unknown;
  attr?: unknown;
  power?: unknown;
}
/** `comb_data#11`（兵符碎片） */
interface ChipRow {
  rune_chip?: unknown;
  comb_num?: unknown;
  return?: unknown;
}
/** `comb_data#12`（魂石升星链） */
interface SoulCombRow {
  comb_soul_id?: unknown;
  comb_num?: unknown;
  return?: unknown;
}

export { getRuneSave, RUNE_SAVE_KEY } from '../services/runeState.ts';

export class RuneModule implements GameModule {
  readonly name = 'rune';

  register(reg: ModuleRegistrar): void {
    const mutation = (cmd: number, action: (ctx: GameContext) => void) =>
      reg.on(cmd, ctx => this.mutate(ctx, action));
    /* ---------------- 查询（客户端 HeroCtrl 初始化就发 20901/20902）---------------- */
    reg.on(NProto.S20901, (ctx) => this.onOwnedRunes(ctx));
    reg.on(NProto.S20902, (ctx) => this.onOwnedBooks(ctx));
    /* ---------------- 穿戴 / 卸下 ---------------- */
    mutation(NProto.S20903, (ctx) => this.onWearRune(ctx));
    mutation(NProto.S20904, (ctx) => this.onMoveRune(ctx));
    mutation(NProto.S20906, (ctx) => this.onTakeOffRune(ctx));
    mutation(NProto.S20908, (ctx) => this.onQuickTakeOff(ctx));
    mutation(NProto.S20909, (ctx) => this.onQuickWear(ctx));
    /* ---------------- 魂石 ---------------- */
    mutation(NProto.S20905, (ctx) => this.onInlaySoul(ctx));
    mutation(NProto.S20907, (ctx) => this.onTakeOffSoul(ctx));
    reg.on(NProto.S20912, (ctx) => this.onSoulChoices(ctx));
    mutation(NProto.S20913, (ctx) => this.onSnatchSoul(ctx));
    /* ---------------- 图鉴 ---------------- */
    mutation(NProto.S20910, (ctx) => this.onActivateBook(ctx));
    reg.on(NProto.S20911, (ctx) => this.onRuneList(ctx));
    /* ---------------- 合成 / 分解 ---------------- */
    mutation(NProto.S17060, (ctx) => this.onComposeRune(ctx));
    mutation(NProto.S17061, (ctx) => this.onComposeSoul(ctx));
    mutation(NProto.S17062, (ctx) => this.onDissolve(ctx, NProto.R17062, false));
    mutation(NProto.S17063, (ctx) => this.onDissolve(ctx, NProto.R17063, true));
  }

  /** All thirteen writes commit before replies, list refreshes or audit messages.
   * The existing Player transaction restores caches and SQLite after partial writes. */
  private mutate(ctx: GameContext, action: (ctx: GameContext) => void): void {
    const player = ctx.session.player;
    if (!player) return;
    const session = Object.create(ctx.session);
    session.send = (cmd: number, payload: Record<string, unknown>) => {
      const saved = structuredClone(payload);
      player.afterCommit(() => ctx.session.send(cmd, saved));
    };
    try {
      player.commitMutation(() => action({ ...ctx, session, reply: session.send }));
    } catch (error) {
      ctx.world.log.error(`符文操作保存失败 rid=${player.rid} cmd=${ctx.cmd}: ${String(error)}`);
      ctx.session.send(ctx.cmd, { ...ctx.data, res: 0, msg: '操作保存失败，请重试' });
    }
  }

  private audit(ctx: GameContext, message: string): void {
    ctx.session.player?.afterCommit(() => ctx.world.log.info(message));
  }

  /* ==================================================================== */
  /* 配置小工具                                                            */
  /* ==================================================================== */

  private runeRow(data: GameData, runeId: number): RuneRow | undefined {
    return data.record<RuneRow>('hero_rune_data', '2', runeId);
  }
  private soulRow(data: GameData, soulId: number): SoulRow | undefined {
    return data.record<SoulRow>('hero_rune_data', '5', soulId);
  }
  private bookRow(data: GameData, bookId: number): BookRow | undefined {
    return data.record<BookRow>('hero_rune_data', '4', bookId);
  }
  /** `comb_data#11` 按 **`rune_id`** 为键 */
  private chipRow(data: GameData, runeId: number): ChipRow | undefined {
    return data.record<ChipRow>('comb_data', '11', runeId);
  }
  /** `comb_data#12` 按 **目标魂石 `soul_id`** 为键 */
  private soulCombRow(data: GameData, soulId: number): SoulCombRow | undefined {
    return data.record<SoulCombRow>('comb_data', '12', soulId);
  }

  /** `pos_realm_cond` → 每槽要求阵营（`0` = 不限）；长度 = **魂石槽数** */
  private slotRealms(data: GameData, runeId: number): number[] {
    const raw = String(this.runeRow(data, runeId)?.pos_realm_cond ?? '');
    if (!raw) return [];
    return raw
      .split(',')
      .map((s) => Number(s.trim()) || 0)
      .slice(0, SOUL_POS_MAX);
  }

  /**
   * 一颗魂石的**一级当量** —— 与客户端 `HeroCtrl.gLvOneNum(t)`（`:24425-24428`）同一公式：
   * ```js
   * gLvOneNum(t) = level==1 ? 1
   *              : level==2 ? comb_num(t)
   *              :            comb_num(t) * gLvOneNum(comb_soul_id(t))
   * ```
   * 后两式其实一样（level 1 的下级当量为 1），所以统一写成：
   * `level == 1 ? 1 : comb_num(comb_soul_id 的当量) × comb_num`。
   *
   * 这解释了「8 级魂石 = 2^7 = 128 个 1 级魂石」——`comb_data#12` 全表 `comb_num` 都是 2。
   */
  private lvOneNum(data: GameData, soulId: number, depth = 0): number {
    if (depth > 12) return 1; // 防配置环
    const soul = this.soulRow(data, soulId);
    if (!soul) return 1;
    if (Number(soul.level ?? 0) <= 1) return 1;
    const comb = this.soulCombRow(data, soulId);
    const mat = Number(comb?.comb_soul_id ?? 0) || 0;
    const need = Math.max(1, Number(comb?.comb_num ?? 0) || 1);
    if (mat <= 0) return 1;
    return need * this.lvOneNum(data, mat, depth + 1);
  }

  /** 武将名（客户端 `R20911/20912` 的 `hero_name`） */
  private heroName(data: GameData, hero: HeroEntity): string {
    const base = data.record<{ name?: unknown }>('hero_data', 'heroBase', hero.base_id);
    return String(base?.name ?? '');
  }

  /** 兵符 `rune_id` 现在穿在哪个武将身上（0 = 没穿） */
  private wearerOf(player: Player, runeId: number): HeroEntity | undefined {
    if (runeId <= 0) return undefined;
    return getHeroes(player).heroes.find((h) => Number(h.rune_id ?? 0) === runeId);
  }

  /** 该武将的魂石列表（保证是数组） */
  private soulListOf(hero: HeroEntity): { pos: number; soul_base_id: number }[] {
    if (!Array.isArray(hero.soul_list)) hero.soul_list = [];
    return hero.soul_list as { pos: number; soul_base_id: number }[];
  }

  /** 把武将身上的魂石**全部退回背包**（换兵符 / 卸兵符时用） */
  private returnSouls(player: Player, hero: HeroEntity): number {
    const list = this.soulListOf(hero);
    let n = 0;
    for (const st of list) {
      const bid = Number(st?.soul_base_id ?? 0) || 0;
      if (bid > 0) {
        addItem(player, bid, 1, 1);
        n++;
      }
    }
    hero.soul_list = [];
    return n;
  }

  /** 合成的统一收尾：写档 + 刷武将/背包/战力 */
  private afterChange(ctx: GameContext, touchBag = true): void {
    const player = ctx.session.player;
    if (!player) return;
    player.afterCommit(() => {
      markSystemDirty(player, 'hero');
      // Bag changes use the dedicated inventory notifier, not a nonexistent
      // system-sync "bag" pusher. Defer both refresh paths until durability.
      if (touchBag) notifyBagChange(player);
      try {
        pushRoleData(ctx.session);
      } catch {
        /* 推不动不影响数据 */
      }
    });
  }

  /* ==================================================================== */
  /* 20901 / 20902 —— 已拥有兵符 / 已激活图鉴（英雄面板初始化就发）          */
  /* ==================================================================== */

  /**
   * `S20901 {}` → `R20901 {rune_list:[{base_id, hero_id}]}`
   *
   * 客户端 `rv20901`（`:24435`）把结果灌进 `_nRuneAct[base_id] = hero_id`，
   * 这个表决定了：① 兵符背包页哪些是「已合成」；② `gRuneJhStatus()`（图鉴激活条件）；
   * ③ 红点。**不发这个包 ⇒ 客户端认为玩家一个兵符都没有**。
   */
  private onOwnedRunes(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getRuneSave(player);
    const rune_list = save.runes.map((rid) => {
      const w = this.wearerOf(player, rid);
      return { base_id: rid, hero_id: w ? w.id : 0 };
    });
    ctx.session.send(NProto.R20901, { rune_list });
  }

  /** `S20902 {}` → `R20902 {book_list:[{base_id}]}`（客户端灌 `_nRuneHb`，`:24447`） */
  private onOwnedBooks(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getRuneSave(player);
    ctx.session.send(NProto.R20902, { book_list: save.books.map((id) => ({ base_id: id })) });
  }

  /* ==================================================================== */
  /* 17060 —— 合成兵符（消耗碎片）                                          */
  /* ==================================================================== */

  /**
   * `S17060 {rune_id}` → `R17060 {res,msg,rune_id}`。
   *
   * `14201` 第 1 条：「兵符通过**消耗对应数量的兵符碎片**合成获得；**已拥有的兵符不可再次合成**」。
   * 客户端在发这个包之前自己先判 `o.chips >= o.mChips`（`:24617/24662`），
   * 服务端**必须自己再判一次**（客户端判断只是 UI 门）。
   */
  private onComposeRune(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const runeId = Number(ctx.data.rune_id ?? 0) || 0;
    const fail = (msg: string): void => ctx.session.send(NProto.R17060, { res: 0, msg, rune_id: runeId });

    const row = this.runeRow(data, runeId);
    if (!row) return fail('没有这个兵符');
    const save = getRuneSave(player);
    /** `14201`：「已拥有的兵符不可再次进行合成」 */
    if (save.runes.includes(runeId)) return fail('已拥有该兵符，不能重复合成');
    /** 等级门槛（`hero_rune_data#1.open_lev = 175`） */
    const openLev = Number(
      (data.record<{ val?: unknown }>('hero_rune_data', '1', 'open_lev')?.val as unknown) ?? 175
    ) || 175;
    if (Number(player.row.lev ?? 0) < openLev) return fail(`角色 ${openLev} 级开启`);

    const chip = this.chipRow(data, runeId);
    const chipId = Number(chip?.rune_chip ?? 0) || 0;
    const need = Math.max(1, Number(chip?.comb_num ?? 0) || 0);
    if (chipId <= 0) return fail('该兵符没有碎片合成配置');
    const have = countItem(player, chipId);
    if (have < need) return fail(`兵符碎片不足（${have}/${need}）`);

    removeItem(player, chipId, need);
    save.runes.push(runeId);
    player.markDirty('rune');
    // rv17060 and the following rv20901 rebuild chip rows immediately.
    new BagModule().pushChange(ctx, StorageType.backpack);
    ctx.session.send(NProto.R17060, { res: 1, msg: '', rune_id: runeId });
    this.audit(ctx,
      `兵符合成 rid=${player.rid} rune=${runeId}（${String(row.name ?? '')}）消耗碎片${chipId}×${need}（剩 ${have - need}）`
    );
    /** 客户端 `rv17060` 会自己 `_nRuneAct[rune_id]=0`，但仍重推一次 20901 保证图鉴红点同步 */
    this.onOwnedRunes(ctx);
    this.afterChange(ctx);
  }

  /* ==================================================================== */
  /* 20903 / 20904 / 20906 / 20908 / 20909 —— 兵符穿戴                      */
  /* ==================================================================== */

  /** Native rune tab: role open_lev, gIsSBf(max_star > 9), then gBfLock. */
  private checkHeroWearable(ctx: GameContext, hero: HeroEntity): { ok: true } | { ok: false; msg: string } {
    const data = ctx.world.deps.data;
    const openLevel = Number(data.record<{ val?: number }>('hero_rune_data', '1', 'open_lev')?.val ?? 175);
    if (ctx.session.player!.lev < openLevel) return { ok: false, msg: `主角达到 ${openLevel} 级开启兵符` };
    const base = data.record<{ max_star?: number }>('hero_data', 'heroBase', hero.base_id);
    if (Number(base?.max_star ?? 0) <= 9) return { ok: false, msg: '该武将不支持穿戴兵符' };
    const starLimit = Number(data.record<{ val?: number }>('hero_rune_data', '1', 'hero_star_limit')?.val ?? 10);
    if (Number(heroLinkEffective(data,ctx.session.player!,hero).star ?? 0) < starLimit) return { ok: false, msg: `需要 ${starLimit} 星武将才能穿戴兵符` };
    return { ok: true };
  }

  /** 穿戴公共门槛 + 兵符配置和已合成校验。 */
  private checkWearable(
    ctx: GameContext,
    hero: HeroEntity,
    runeId: number
  ): { ok: true } | { ok: false; msg: string } {
    const data = ctx.world.deps.data;
    const player = ctx.session.player!;
    const eligible = this.checkHeroWearable(ctx, hero);
    if (!eligible.ok) return eligible;
    if (!this.runeRow(data, runeId)) return { ok: false, msg: '没有这个兵符' };
    if (!getRuneSave(player).runes.includes(runeId)) return { ok: false, msg: '还没有合成这个兵符' };
    return { ok: true };
  }

  /**
   * `S20903 {rune_id,hero_id}` → `R20903 {res,msg,rune_id,hero_id}` —— **穿戴兵符**。
   *
   * `14201` 第 2 条：「每个兵符只能给 1 名武将穿戴」⇒ 如果这个兵符正在别人身上，
   * 直接从那个人身上摘下来（这就是客户端「更换」的语义，另一种走 `S20904`）。
   * 换兵符时**原来槽位上的魂石全部退回背包** —— 新兵符的槽数与阵营条件都不一样，
   * 留着会造成"魂石在不存在的槽里"的脏数据。
   */
  private onWearRune(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const runeId = Number(ctx.data.rune_id ?? 0) || 0;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20903, { res, msg, rune_id: runeId, hero_id: heroId });

    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');
    const chk = this.checkWearable(ctx, hero, runeId);
    if (!chk.ok) return reply(0, chk.msg);
    if (Number(hero.rune_id ?? 0) === runeId) return reply(1, ''); // 幂等

    /** 同一个兵符不能同时穿在两个人身上 */
    const other = this.wearerOf(player, runeId);
    if (other && other.id !== hero.id) {
      this.returnSouls(player, other);
      other.rune_id = 0;
    }
    /** 换兵符 ⇒ 旧兵符的魂石退回背包 */
    const old = Number(hero.rune_id ?? 0) || 0;
    let back = 0;
    if (old > 0 && old !== runeId) back = this.returnSouls(player, hero);
    hero.rune_id = runeId;
    player.markDirty('hero');
    reply(1, '');
    this.audit(ctx,
      `兵符穿戴 rid=${player.rid} hero=${heroId} rune=${runeId}${old > 0 ? `（换下 ${old}，退回魂石 ${back} 颗）` : ''}`
    );
    this.onOwnedRunes(ctx);
    this.afterChange(ctx);
  }

  /**
   * `S20904 {src_hero_id,tar_hero_id}` → **把兵符（连同魂石）从源武将换到目标武将**。
   * 客户端「抢来穿」页（`pageIndex = 1`）走的就是它（`:86212`）。
   */
  private onMoveRune(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const srcId = Number(ctx.data.src_hero_id ?? 0) || 0;
    const tarId = Number(ctx.data.tar_hero_id ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20904, { res, msg, src_hero_id: srcId, tar_hero_id: tarId });

    const src = findHero(player, srcId);
    const tar = findHero(player, tarId);
    if (!src || !tar) return reply(0, '武将不存在');
    const runeId = Number(src.rune_id ?? 0) || 0;
    if (runeId <= 0) return reply(0, '该武将没有穿戴兵符');
    const chk = this.checkWearable(ctx, tar, runeId);
    if (!chk.ok) return reply(0, chk.msg);

    /** 目标身上原来的兵符与魂石退回背包 */
    if (Number(tar.rune_id ?? 0) > 0 && Number(tar.rune_id) !== runeId) this.returnSouls(player, tar);
    else if (Number(tar.rune_id ?? 0) === runeId) return reply(1, ''); // 幂等
    tar.rune_id = runeId;
    tar.soul_list = this.soulListOf(src).map((s) => ({ pos: Number(s.pos ?? 0), soul_base_id: Number(s.soul_base_id ?? 0) }));
    src.rune_id = 0;
    src.soul_list = [];
    player.markDirty('hero');
    reply(1, '');
    this.audit(ctx, `兵符换将 rid=${player.rid} rune=${runeId} ${srcId} → ${tarId}（含魂石 ${(tar.soul_list as unknown[]).length} 颗）`);
    this.onOwnedRunes(ctx);
    this.afterChange(ctx);
  }

  /** `S20906 {hero_id}` → **卸下兵符**（兵符留下、魂石全退回背包） */
  private onTakeOffRune(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20906, { res, msg, hero_id: heroId });
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');
    if (Number(hero.rune_id ?? 0) <= 0) return reply(1, ''); // 幂等：本来就没穿
    const back = this.returnSouls(player, hero);
    hero.rune_id = 0;
    player.markDirty('hero');
    reply(1, '');
    this.audit(ctx, `兵符卸下 rid=${player.rid} hero=${heroId} 退回魂石${back}颗`);
    this.onOwnedRunes(ctx);
    this.afterChange(ctx);
  }

  /** `S20908 {hero_id}` → **一键卸下**（等价于 `S20906`，客户端两个按钮） */
  private onQuickTakeOff(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20908, { res, msg, hero_id: heroId });
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');
    const back = this.returnSouls(player, hero);
    const hadRune = Number(hero.rune_id ?? 0) > 0;
    hero.rune_id = 0;
    player.markDirty('hero');
    reply(1, '');
    this.audit(ctx, `一键卸下 rid=${player.rid} hero=${heroId} 兵符=${hadRune ? '有' : '无'} 退回魂石${back}颗`);
    this.onOwnedRunes(ctx);
    this.afterChange(ctx);
  }

  /**
   * `S20909 {hero_id}` → **一键穿戴**。
   *
   * 客户端 `93162` 那句 `10804`「一键穿戴过于频繁，请稍后再试」证明这就是"一键穿戴"
   * （3 秒节流是**客户端**做的，服务端只负责结果）。
   *
   * 规则（**只挑玩家已合成/已拥有的东西，不凭空造**）：
   * 1. 没穿兵符 ⇒ 挑一个**已合成、且没被别人穿**的兵符里 `quality` 最高（同品质比 `fight`）的穿上
   * 2. 每个魂石槽 ⇒ 从**背包**里挑阵营匹配、`power` 最高的魂石（同一兵符里同 `group` 只镶 1 个）
   * 3. 已经穿着的魂石**保持不动**（一键穿戴不该把人家的搭配拆了）
   */
  private onQuickWear(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20909, { res, msg, hero_id: heroId });
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');

    const save = getRuneSave(player);
    const eligible = this.checkHeroWearable(ctx, hero);
    if (!eligible.ok) return reply(0, eligible.msg);
    let changed = false;
    /** ① 挑兵符 */
    if (Number(hero.rune_id ?? 0) <= 0) {
      const busy = new Set(
        getHeroes(player)
          .heroes.filter((h) => h.id !== hero.id)
          .map((h) => Number(h.rune_id ?? 0) || 0)
      );
      const best = save.runes
        .filter((rid) => !busy.has(rid))
        .map((rid) => {
          const r = this.runeRow(data, rid);
          return { rid, q: Number(r?.quality ?? 0) || 0, fight: Number(r?.fight ?? 0) || 0 };
        })
        .sort((a, b) => b.q - a.q || b.fight - a.fight)[0];
      if (best) {
        const chk = this.checkWearable(ctx, hero, best.rid);
        if (chk.ok) {
          hero.rune_id = best.rid;
          changed = true;
        }
      }
    }
    const runeId = Number(hero.rune_id ?? 0) || 0;
    if (runeId <= 0) return reply(0, '没有可穿戴的兵符');

    /** ② 逐槽挑魂石（只用背包里的） */
    const realms = this.slotRealms(data, runeId);
    const list = this.soulListOf(hero);
    const usedGroups = new Set(
      list.map((s) => Number(this.soulRow(data, Number(s.soul_base_id ?? 0))?.group ?? 0) || 0)
    );
    const bag = getBag(player).items ?? [];
    /** 背包里所有魂石（按 base_id 汇总数量） */
    const bagSouls = new Map<number, number>();
    for (const it of bag) {
      const bid = Number(it?.base_id ?? 0) || 0;
      if (bid <= 0) continue;
      const row = this.soulRow(data, bid);
      if (!row) continue;
      bagSouls.set(bid, (bagSouls.get(bid) ?? 0) + (Number(it.num ?? 0) || 0));
    }
    for (let pos = 1; pos <= realms.length; pos++) {
      if (list.some((x) => Number(x.pos ?? 0) === pos)) continue;
      const req = realms[pos - 1] ?? 0;
      let pick = 0;
      let bestPower = -1;
      for (const [bid, cnt] of bagSouls) {
        if (cnt <= 0) continue;
        const row = this.soulRow(data, bid)!;
        if (req !== 0 && Number(row.realm ?? 0) !== req) continue;
        if (usedGroups.has(Number(row.group ?? 0) || 0)) continue;
        const power = Number(row.power ?? 0) || 0;
        if (power > bestPower) {
          bestPower = power;
          pick = bid;
        }
      }
      if (pick <= 0) continue;
      removeItem(player, pick, 1);
      bagSouls.set(pick, (bagSouls.get(pick) ?? 1) - 1);
      usedGroups.add(Number(this.soulRow(data, pick)?.group ?? 0) || 0);
      list.push({ pos, soul_base_id: pick });
      changed = true;
    }
    hero.soul_list = list;
    if (!changed) return reply(0, '没有可穿戴的装备');
    player.markDirty('hero');
    reply(1, '');
    this.audit(ctx, `一键穿戴 rid=${player.rid} hero=${heroId} rune=${runeId} 魂石${list.length}颗`);
    this.onOwnedRunes(ctx);
    this.afterChange(ctx);
  }

  /* ==================================================================== */
  /* 20905 / 20907 / 20912 / 20913 —— 魂石镶嵌                              */
  /* ==================================================================== */

  /**
   * `S20905 {hero_id,item_id,pos}` → **镶嵌魂石**。
   *
   * ⚠️ `item_id` 客户端给的是**背包实例 id**（`p.silk_id = l.id`，`:19816`），
   *   不是 `base_id`（base 走 `silk_base_id`）。这里先按实例找，找不到再当 `base_id` 兜底
   *   （客户端有两个入口，历史版本字段含义不稳）。
   *
   * 校验（全部来自 `14201` 第 3/4 条 + 客户端 `isHySy` `:24833`）：
   * - 必须**先穿戴兵符**（魂石槽是兵符给的）
   * - `pos` 必须在兵符的槽位范围内；该槽的 `pos_realm_cond` 与魂石 `realm` 一致（`0` = 不限）
   * - **同一兵符里同 `group`（同名）魂石只能 1 个**
   * - 魂石必须在**背包**里（在别人身上要走 `S20913` 抢）
   */
  private onInlaySoul(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const itemId = Number(ctx.data.item_id ?? 0) || 0;
    const pos = Number(ctx.data.pos ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20905, { res, msg, hero_id: heroId, item_id: itemId, pos });

    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');
    const runeId = Number(hero.rune_id ?? 0) || 0;
    if (runeId <= 0) return reply(0, '请先穿戴兵符');
    const eligible = this.checkHeroWearable(ctx, hero);
    if (!eligible.ok) return reply(0, eligible.msg);
    const realms = this.slotRealms(data, runeId);
    if (pos < 1 || pos > realms.length) return reply(0, '魂石槽不存在');

    /** 实例 id → base_id 兜底 */
    const inst = findItemById(player, itemId);
    const soulId = inst ? Number(inst.base_id ?? 0) || 0 : itemId;
    const soul = this.soulRow(data, soulId);
    if (!soul) return reply(0, '没有这颗魂石');
    const req = realms[pos - 1] ?? 0;
    if (req !== 0 && Number(soul.realm ?? 0) !== req) return reply(0, '该槽位只能镶嵌对应阵营的魂石');
    const list = this.soulListOf(hero);
    const group = Number(soul.group ?? 0) || 0;
    for (const s of list) {
      if (Number(s.pos ?? 0) === pos) continue;
      if (Number(this.soulRow(data, Number(s.soul_base_id ?? 0))?.group ?? 0) === group) {
        return reply(0, '同一兵符中同名魂石只能镶嵌 1 个');
      }
    }
    if (countItem(player, soulId) <= 0) return reply(0, '背包里没有这颗魂石');

    /** 该格原来的魂石退回背包 */
    const old = list.find((s) => Number(s.pos ?? 0) === pos);
    if (old && Number(old.soul_base_id ?? 0) > 0) addItem(player, Number(old.soul_base_id), 1, 1);
    const keep = list.filter((s) => Number(s.pos ?? 0) !== pos);
    removeItem(player, soulId, 1);
    keep.push({ pos, soul_base_id: soulId });
    hero.soul_list = keep;
    player.markDirty('hero');
    reply(1, '');
    this.audit(ctx, `魂石镶嵌 rid=${player.rid} hero=${heroId} rune=${runeId} pos=${pos} soul=${soulId}`);
    this.afterChange(ctx);
  }

  /** `S20907 {hero_id,pos}` → **卸下该格魂石**（退回背包） */
  private onTakeOffSoul(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const pos = Number(ctx.data.pos ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20907, { res, msg, hero_id: heroId, pos });
    const hero = findHero(player, heroId);
    if (!hero) return reply(0, '武将不存在');
    const list = this.soulListOf(hero);
    const cur = list.find((s) => Number(s.pos ?? 0) === pos);
    if (!cur) return reply(1, ''); // 幂等：本来就没镶嵌
    const bid = Number(cur.soul_base_id ?? 0) || 0;
    if (bid > 0) addItem(player, bid, 1, 1);
    hero.soul_list = list.filter((s) => Number(s.pos ?? 0) !== pos);
    player.markDirty('hero');
    reply(1, '');
    this.audit(ctx, `魂石卸下 rid=${player.rid} hero=${heroId} pos=${pos} soul=${bid}`);
    this.afterChange(ctx);
  }

  /**
   * `S20912 {hero_id,pos}` → `R20912 {soul_list:[{base_id,hero_id,hero_name,pos}]}`。
   *
   * 客户端 `rv20912`（`:24547`）把每条塞进通用选择列表，用 `isHySy` 判断「可镶嵌」。
   * 这里只返回其它武将已镶嵌的匹配魂石；rv20912把每项都当作「抢来穿」。
   * 背包项由客户端未穿戴页直接读取，不能混入本响应成为hero_id=0的抢占请求。
   * 客户端自己会过滤 `is_sy` 与排序，服务端不做筛选，只保证字段齐。
   */
  private onSoulChoices(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const pos = Number(ctx.data.pos ?? 0) || 0;
    const hero = findHero(player, heroId);
    if (!hero) {
      ctx.session.send(NProto.R20912, { soul_list: [] });
      return;
    }
    const runeId = Number(hero.rune_id ?? 0) || 0;
    const realms = this.slotRealms(data, runeId);
    if (!Number.isInteger(pos) || pos < 1 || pos > realms.length) {
      ctx.session.send(NProto.R20912, { soul_list: [] });
      return;
    }
    const req = realms[pos - 1] ?? 0;
    const fit = (soulId: number): boolean => {
      const row = this.soulRow(data, soulId);
      if (!row) return false;
      const realm = Number(row.realm ?? 0) || 0;
      return req === 0 || realm === req;
    };
    const soul_list: { base_id: number; hero_id: number; hero_name: string; pos: number }[] = [];
    /** 别人身上的合法槽位（可抢），不把无兵符的孤立旧存档当已穿戴。 */
    for (const h of getHeroes(player).heroes) {
      if (h.id === hero.id) continue;
      const slots = this.slotRealms(data, Number(h.rune_id ?? 0));
      for (const s of Array.isArray(h.soul_list) ? h.soul_list : []) {
        const sourcePos = Number(s.pos ?? 0);
        if (!Number.isInteger(sourcePos) || sourcePos < 1 || sourcePos > slots.length) continue;
        const bid = Number(s.soul_base_id ?? 0) || 0;
        if (bid <= 0 || !fit(bid)) continue;
        soul_list.push({
          base_id: bid,
          hero_id: h.id,
          hero_name: this.heroName(data, h),
          pos: Number(s.pos ?? 0) || 0,
        });
      }
    }
    ctx.session.send(NProto.R20912, { soul_list });
  }

  /**
   * `S20913 {src_hero_id,src_pos,tar_hero_id,tar_pos}` → **抢魂石**（把别人身上的镶到自己身上）。
   * 目标槽的校验与 `S20905` 完全一致。
   */
  private onSnatchSoul(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const srcId = Number(ctx.data.src_hero_id ?? 0) || 0;
    const srcPos = Number(ctx.data.src_pos ?? 0) || 0;
    const tarId = Number(ctx.data.tar_hero_id ?? 0) || 0;
    const tarPos = Number(ctx.data.tar_pos ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20913, { res, msg, src_hero_id: srcId, src_pos: srcPos, tar_hero_id: tarId, tar_pos: tarPos });

    const src = findHero(player, srcId);
    const tar = findHero(player, tarId);
    if (!src || !tar) return reply(0, '武将不存在');
    if (srcId === tarId) return reply(0, '不能抢占同一武将的魂石');
    const eligible = this.checkHeroWearable(ctx, tar);
    if (!eligible.ok) return reply(0, eligible.msg);
    const srcList = this.soulListOf(src);
    const from = srcList.find((s) => Number(s.pos ?? 0) === srcPos);
    if (!from) return reply(0, '源槽位没有魂石');
    const soulId = Number(from.soul_base_id ?? 0) || 0;
    const soul = this.soulRow(data, soulId);
    if (!soul) return reply(0, '魂石配置不存在');

    const tarRune = Number(tar.rune_id ?? 0) || 0;
    if (tarRune <= 0) return reply(0, '请先给目标武将穿戴兵符');
    const realms = this.slotRealms(data, tarRune);
    if (tarPos < 1 || tarPos > realms.length) return reply(0, '魂石槽不存在');
    const req = realms[tarPos - 1] ?? 0;
    if (req !== 0 && Number(soul.realm ?? 0) !== req) return reply(0, '该槽位只能镶嵌对应阵营的魂石');
    const tarList = this.soulListOf(tar);
    const group = Number(soul.group ?? 0) || 0;
    for (const s of tarList) {
      if (Number(s.pos ?? 0) === tarPos) continue;
      if (Number(this.soulRow(data, Number(s.soul_base_id ?? 0))?.group ?? 0) === group) {
        return reply(0, '同一兵符中同名魂石只能镶嵌 1 个');
      }
    }
    /** 摘下来 + 装上 */
    const old = tarList.find((s) => Number(s.pos ?? 0) === tarPos);
    if (old && Number(old.soul_base_id ?? 0) > 0) addItem(player, Number(old.soul_base_id), 1, 1);
    src.soul_list = srcList.filter((s) => Number(s.pos ?? 0) !== srcPos);
    const keep = tarList.filter((s) => Number(s.pos ?? 0) !== tarPos);
    keep.push({ pos: tarPos, soul_base_id: soulId });
    tar.soul_list = keep;
    player.markDirty('hero');
    reply(1, '');
    this.audit(ctx, `魂石抢占 rid=${player.rid} hero${srcId}.${srcPos} → hero${tarId}.${tarPos} soul=${soulId}`);
    this.afterChange(ctx);
  }

  /* ==================================================================== */
  /* 20910 / 20911 —— 图鉴 / 兵符列表                                      */
  /* ==================================================================== */

  /**
   * `S20910 {base_id}` → **激活兵符图鉴**。
   *
   * 客户端 `gRuneHbStatus`（`:24219`）：
   * ```js
   * if (null != _nRuneHb[t]) return 0;                 // 0 = 已激活
   * for (rune_id_list) if (!gRuneJhStatus(rune)) return 1;   // 1 = 条件不足
   * return 2;                                          // 2 = 可激活（红点）
   * ```
   * ⇒ 激活条件 = **`#4.rune_id_list` 里的兵符全部已合成**，且激活是**玩家级**（与武将无关）。
   */
  private onActivateBook(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const bookId = Number(ctx.data.base_id ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R20910, { res, msg, base_id: bookId });
    const book = this.bookRow(data, bookId);
    if (!book) return reply(0, '没有这个图鉴');
    const save = getRuneSave(player);
    if (save.books.includes(bookId)) return reply(1, ''); // 幂等
    const need = String(book.rune_id_list ?? '')
      .split(',')
      .map((x) => Number(x.trim()) || 0)
      .filter((x) => x > 0);
    const miss = need.filter((rid) => !save.runes.includes(rid));
    if (miss.length > 0) return reply(0, `还需先合成 ${miss.length} 个兵符`);
    save.books.push(bookId);
    player.markDirty('rune');
    reply(1, '');
    this.audit(ctx, `兵符图鉴激活 rid=${player.rid} book=${bookId}（${String(book.handbook_name ?? '')}）`);
    this.onOwnedBooks(ctx);
    this.afterChange(ctx, false);
  }

  /**
   * `S20911 {page,hero_id}` → `R20911 {hero_id,page,rune_list[…]}`。
   *
   * `page` 由**客户端自己过滤**（`rv20911`：`0 == r` 只看未穿戴、否则只看已穿戴，
   * 见 `:24519-24521`），所以服务端两种页都返回全量即可。
   */
  private onRuneList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const page = Number(ctx.data.page ?? 0) || 0;
    const save = getRuneSave(player);
    const rune_list = save.runes.map((rid) => {
      const w = this.wearerOf(player, rid);
      return {
        base_id: rid,
        hero_id: w ? w.id : 0,
        hero_name: w ? this.heroName(data, w) : '',
        soul_list: w
          ? (Array.isArray(w.soul_list) ? w.soul_list : []).map((s) => ({ pos: Number(s.pos ?? 0) || 0, soul_base_id: Number(s.soul_base_id ?? 0) || 0 }))
          : [],
      };
    });
    ctx.session.send(NProto.R20911, { hero_id: heroId, page, rune_list });
  }

  /* ==================================================================== */
  /* 17061 —— 魂石合成 / 升级                                              */
  /* ==================================================================== */

  /**
   * ★★★ **`S17061 {hero_id,soul_id,type,pos}` → 魂石合成（升级）** —— 2026-10-05 纠正。
   *
   * ## 客户端依据
   * `HHyCombUi`（魂石合成面板）的确认按钮（`:57492-57496`）：
   * ```js
   * case this.cp10:                       // 按钮文案：isMax ? 14303「已满级」: 14304「合成」
   *   if (i.isMax) return void e.shLang("14301");       // 「当前魂石已达最高等级」
   *   e.sd17061(i.hero_id, i.tHyDt.baseid, i.isSelect ? 1 : 0)   // ★ 发的是**目标等级**的魂石
   * ```
   * `14305` 的确认文案：「是否消耗上述魂石，将 `[0]` 升级为 `[1]`？(快速合成将会选取相同类型的其他等级魂石作为材料)」
   * ⇒ `soul_id` = **合成后的目标魂石**，`pos` = 放进哪个槽，`type` = 是否快速合成。
   *
   * ## 材料口径（`comb_data#12`）
   * ```json
   * {"8110102":{"comb_soul_id":8110101,"comb_num":2,"return":{…"base_id":89,"num":60}}}
   * ```
   * ⇒ 目标 `soul_id` 需要 `comb_num` 份 `comb_soul_id`。逐级递归后，
   * **一颗 L 级魂石 = `∏ comb_num` 个 1 级魂石**（`comb_num` 全表都是 2 ⇒ `2^(L-1)`）。
   *
   * ## 实现（按"一级当量"扣料）
   * - `needValue = lvOneNum(目标)`
   * - 可用材料 = **同 `group` 且等级低于目标**的魂石：该槽位现有的那一颗 + 背包里的
   * - 与客户端 gClLs 一致，按当量从大到小选料，最多扣剩余当量，恰好满足才提交。
   * - 以种类计数避免大堆叠逐颗展开；旧槽未参与材料则退回背包，避免覆盖丢物。
   *
   * ## 结果
   * 合成出的目标魂石**直接镶进 `pos` 槽**（面板就是从某个槽打开的）；槽位非法时退回背包。
   */
  private onComposeSoul(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const heroId = Number(ctx.data.hero_id ?? 0) || 0;
    const soulId = Number(ctx.data.soul_id ?? 0) || 0;
    const type = Number(ctx.data.type ?? 0) || 0;
    const pos = Number(ctx.data.pos ?? 0) || 0;
    const reply = (res: number, msg: string): void =>
      ctx.session.send(NProto.R17061, { res, msg, soul_id: soulId, hero_id: heroId, type, pos });

    const target = this.soulRow(data, soulId);
    if (!target) return reply(0, '没有这颗魂石');
    const comb = this.soulCombRow(data, soulId);
    const matId = Number(comb?.comb_soul_id ?? 0) || 0;
    if (matId <= 0) return reply(0, '最高等级的魂石不能再合成');
    const targetLevel = Number(target.level ?? 0) || 0;
    const targetGroup = Number(target.group ?? 0) || 0;
    const needValue = this.lvOneNum(data, soulId);

    const hero = heroId > 0 ? findHero(player, heroId) : undefined;
    const runeId = hero ? Number(hero.rune_id ?? 0) || 0 : 0;
    const realms = runeId > 0 ? this.slotRealms(data, runeId) : [];
    const slotOk = !!hero && runeId > 0 && pos >= 1 && pos <= realms.length;
    if (slotOk) {
      const eligible = this.checkHeroWearable(ctx, hero!);
      if (!eligible.ok) return reply(0, eligible.msg);
      const req = realms[pos - 1] ?? 0;
      if (req !== 0 && Number(target.realm ?? 0) !== req) return reply(0, '该槽位只能镶嵌对应阵营的魂石');
      if (this.soulListOf(hero!).some(s => Number(s.pos) !== pos &&
        Number(this.soulRow(data, Number(s.soul_base_id))?.group) === targetGroup)) {
        return reply(0, '同一兵符中同名魂石只能镶嵌 1 个');
      }
    }

    /** 按种类计数，避免按背包数量展开；旧槽未被选作材料时必须返还。 */
    const units: { soulId: number; value: number; fromSlot: boolean; count: number }[] = [];
    const cur = slotOk && hero ? this.soulListOf(hero).find(s => Number(s.pos) === pos) : undefined;
    const curId = Number(cur?.soul_base_id ?? 0) || 0;
    if (curId > 0) {
      const curRow = this.soulRow(data, curId);
      if (curRow && Number(curRow.group ?? 0) === targetGroup && Number(curRow.level ?? 0) < targetLevel) {
        units.push({ soulId: curId, value: this.lvOneNum(data, curId), fromSlot: true, count: 1 });
      }
    }
    const bagAvail = new Map<number, number>();
    for (const it of getBag(player).items ?? []) {
      const bid = Number(it?.base_id ?? 0) || 0;
      if (bid <= 0) continue;
      const row = this.soulRow(data, bid);
      if (!row) continue;
      if (Number(row.group ?? 0) !== targetGroup) continue;
      if (Number(row.level ?? 0) >= targetLevel) continue;
      bagAvail.set(bid, (bagAvail.get(bid) ?? 0) + (Number(it.num ?? 0) || 0));
    }
    for (const [bid, cnt] of bagAvail) {
      const value = this.lvOneNum(data, bid);
      if (Number.isSafeInteger(cnt) && cnt > 0 && Number.isSafeInteger(value) && value > 0) {
        units.push({ soulId: bid, value, fromSlot: false, count: cnt });
      }
    }

    /**
     * 选料：**非快速合成**只允许用直接下级 `comb_soul_id`（与客户端 `gHyCbCost` 展示的完全一致）；
     * **快速合成**（`type == 1`）才允许用同组任意低等级魂石。
     */
    // 原客户端 gClLs 由高到低列材料；当前配置的当量为 2 的幂。
    // 每次最多扣剩余当量，绝不因凑满而多扣一颗；同级优先用已镶嵌材料。
    const pool = (type === 1 ? units : units.filter((u) => u.soulId === matId))
      .sort((a, b) => b.value - a.value || Number(b.fromSlot) - Number(a.fromSlot));
    let acc = 0;
    const take: typeof pool = [];
    for (const u of pool) {
      if (acc >= needValue) break;
      const count = Math.min(u.count, Math.floor((needValue - acc) / u.value));
      if (count <= 0) continue;
      take.push({ ...u, count });
      acc += u.value * count;
    }
    if (!Number.isSafeInteger(needValue) || needValue <= 0 || acc !== needValue) {
      return reply(0, `魂石不足（当量 ${acc}/${needValue}）`);
    }

    /** 扣料（先扣该槽位现有的那一颗，再扣背包） */
    for (const u of take) {
      if (u.fromSlot) {
        if (hero) hero.soul_list = this.soulListOf(hero).filter((s) => Number(s.pos ?? 0) !== pos);
      } else {
        if (!removeItem(player, u.soulId, u.count)) throw Error('魂石合成扣料失败');
      }
    }
    /** 出料：镶进槽位（槽位非法 ⇒ 进背包） */
    if (slotOk && hero) {
      if (curId > 0 && !take.some(u => u.fromSlot)) addItem(player, curId, 1, 1);
      const list = this.soulListOf(hero).filter((s) => Number(s.pos ?? 0) !== pos);
      list.push({ pos, soul_base_id: soulId });
      hero.soul_list = list;
      player.markDirty('hero');
    } else {
      addItem(player, soulId, 1, 1);
      player.markDirty('bag');
    }
    // rv17061 immediately rebuilds the next cost panel from PropsCtrl's bag.
    // Queue its full replacement before success; the transaction wrapper still
    // defers both packets until commit and discards them together on rollback.
    new BagModule().pushChange(ctx, StorageType.backpack);
    reply(1, '');
    this.audit(ctx,
      `魂石合成 rid=${player.rid} hero=${heroId} pos=${pos} → ${soulId}(${String(target.name ?? '')})` +
        ` 消耗[${take.map((u) => `${u.soulId}x${u.count}`).join(',')}] 当量${acc}/${needValue} type=${type}`
    );
    this.afterChange(ctx);
  }

  /* ==================================================================== */
  /* 17062 / 17063 —— 分解                                                 */
  /* ==================================================================== */

  /**
   * `S17062/17063 {item_id, number}` —— **兵符碎片 / 魂石分解**。
   *
   * ## 客户端语义（`main.beautified.js:24742 opRRslv`）
   * ```js
   * 0 == i ? this.sd17062(e.id, t)          // 页签 0 ⇒ 兵符碎片分解
   *       : 1 == i && this.sd17063(e.id, t) // 页签 1 ⇒ 魂石分解
   * ```
   * ⚠️ 传的是**背包实例 id**（`e.id`），不是 `base_id` —— 先按实例找 `base_id`。
   *
   * ## 返还表
   * | 协议 | 表 | 键 | 返还 |
   * |---|---|---|---|
   * | `S17062` 兵符碎片 | `comb_data#11` | `rune_chip`（碎片道具） | `return` = **碎石 `89`** ×100/150/200/300 |
   * | `S17063` 魂石 | `comb_data#12` | **就是魂石 `soul_id`** | `return` = **碎石 `89`**（`14202` 第 3 条：已培养的会连培养消耗一起折算） |
   *
   * ## ★ 两个必须的校验（2026-10-05 补）
   * - `14202` 第 2 条「**已拥有兵符的兵符碎片才能进行分解**」⇒ 碎片对应的 `rune_id` 必须在 `save.runes` 里
   * - 数量：`inst.num >= number`
   */
  private onDissolve(ctx: GameContext, replyCmd: number, isSoul: boolean): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const instanceId = Number(ctx.data.item_id ?? 0) || 0;
    const number = Number(ctx.data.number ?? 0);
    const fail = (msg: string): void => ctx.session.send(replyCmd, { res: 0, msg, item_id: instanceId, number });
    if (!Number.isSafeInteger(number) || number <= 0) return fail('分解数量必须为正整数');

    /** ① 先按**背包实例 id** 找道具（客户端传的是 `e.id`，不是 base_id） */
    const inst = findItemById(player, instanceId);
    if (!inst) return fail('背包里没有这件道具');
    const baseId = Number(inst.base_id ?? 0) || 0;
    if (baseId <= 0) return fail('道具异常');
    const have = Number(inst.num ?? 0) || 0;
    if (have < number) return fail('数量不足');

    /** ② 查返还表 + 兵符碎片要"已拥有该兵符" */
    let returns: Record<string, { base_id?: unknown; num?: unknown }> | undefined;
    if (isSoul) {
      returns = (this.soulCombRow(data, baseId)?.return ?? undefined) as
        | Record<string, { base_id?: unknown; num?: unknown }>
        | undefined;
    } else {
      /** `#11` 的键是 `rune_id`，得按 `rune_chip` 反查（24 行，很便宜） */
      for (const [key, row] of Object.entries(
        data.sheet<ChipRow>('comb_data', '11') as Record<string, ChipRow>
      )) {
        if (Number(row?.rune_chip ?? 0) !== baseId) continue;
        const runeId = Number(key) || 0;
        if (!getRuneSave(player).runes.includes(runeId)) return fail('未拥有该兵符，不能分解碎片');
        returns = row.return as Record<string, { base_id?: unknown; num?: unknown }>;
        break;
      }
    }
    if (!returns || typeof returns !== 'object') return fail('这件道具不能分解');
    const parsed = parseDescriptors(returns);
    if (parsed.length !== Object.keys(returns).length) return fail('分解返还配置异常');
    const rewards = parsed.map(d => ({ ...d, num: Number(d.num) * number }));
    if (!rewards.length || rewards.some(d => d.type !== 'gain' || !Number.isSafeInteger(d.num) || d.num <= 0 ||
      (d.label === 'item' ? !Number.isSafeInteger(d.base_id) || Number(d.base_id) <= 0 ||
        !data.record('item_data', 'get_data', Number(d.base_id)) : labelToAttr(d.label) === undefined))) {
      return fail('分解返还配置异常');
    }

    /** ③ 扣道具 + 发返还（都按 `number` 倍） */
    if (!removeItemById(player, instanceId, number)) return fail('数量不足');
    const granted = grantByDesc(player, rewards);
    if (granted.items.length + granted.assets.length !== rewards.length) throw Error('分解返还未完整发放');
    const got = [...granted.items.map(d => `${d.base_id}×${d.num}`), ...granted.assets.map(d => `${d.label}×${d.num}`)];
    player.markDirty('bag');
    ctx.session.send(replyCmd, { res: 1, msg: '', item_id: instanceId, number });
    this.audit(ctx,
      `符文/魂石分解 rid=${player.rid} ${isSoul ? '魂石' : '兵符碎片'} base=${baseId}×${number} → ${got.join(',')}`
    );
    this.afterChange(ctx);
    /** 客户端 `rv17062/17063` 会自己重拉分解列表；这里顺手刷一次背包弹窗 */
    try {
      new BagModule().pushChange(ctx, StorageType.backpack);
    } catch {
      /* 推不动不影响分解 */
    }
  }
}

/** 魂石配置里用到的属性 id（供 `fighting.ts` 复用） */
export const SOUL_ATTR_IDS = [
  11, 13, 22, 23, 27, 28, 29, 30, 51, 53, 77, 78, 79, 82, 142, 143, 144, 145, 146, 147, 148, 149,
] as const;

export { SOUL_REALMS, SOUL_POS_MAX };
export type { GameData, RuneSave };
