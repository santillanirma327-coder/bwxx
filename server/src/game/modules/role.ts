import {prepareMazeOrder} from '../services/mazeOrder.ts';
import {vipAttrFlat} from '../services/vipAttributes.ts';
import {titleAttrFlat} from '../services/titleAttributes.ts';
import {effectiveCurrentLooks} from '../services/lookExpiry.ts';
import { soulBookFlat } from '../services/soulBookState.ts';
import { methodBalance } from '../services/heroMethodState.ts';
import { dgnEffectiveHeroes } from '../services/dgnState.ts';
import { assertFormationProgressState } from '../services/formationProgressValidation.ts';
/**
 * 角色系统（协议段 120xx）。
 *
 * 客户端的角色数据完全靠服务端**主动推送**，没有请求包:
 *   12011  R{...70 个字段}      玩家全量数据（等级/经验/货币/战力/外观/位置...）
 *   12001  R{attrs:[{key,val}]} 战斗属性（key = 属性 id）
 *   12002  R{attrs:[{key,val:string}]}
 *   12003  R{attrs:[{key,val:int64}]}
 *   12004  R{val,ratio}         单个属性变化
 *   12010  R{}                  玩家数据下发完毕标记
 *   12067  R{world_lv,...}      世界等级 / 跨服状态
 *   12075  R{old_lev,new_lev}   升级
 *   12071  S{name,sex} -> R{res,msg}   改名
 *   12072  S{name}     -> R{res,msg}   个人空间改名
 *
 * ★ S12066 是进场闸门: 客户端没有定义 R12066，它要的角色数据走 R12011
 *   （见 docs/re/boot-sequence.md §最小可玩闭环）。不回这个包，十几个等级门控系统只挂监听不发请求。
 *
 * 因此进场时必须把 12011 / 12001 / 12067 推下去，否则客户端界面是空的。
 * 经验/升级逻辑做成模块级函数，供挂机结算（14103）等其它系统复用。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import {observeLimitedGiftProgress} from '../services/limitedGifts.ts';
import {observeLuoyangGiftProgress} from '../services/luoyangGifts.ts';
import type { Session } from '../session.ts';
import { swordUnlocked } from '../services/swordState.ts';
import { dragonUnlocked } from '../services/dragonArenaState.ts';
import { crossRankUnlocked } from '../services/crossRank.ts';
import { duanWorldUnlocked } from '../services/duanRules.ts';
import type { GameData } from '../../data/configLoader.ts';
import { RES_ATTR, ROLE_CONST, parseAttrObject } from '../services/attrs.ts';
import { fightCapacity, heroFightCapacity, teamTalentAuraOf, runeHandbookOf } from '../services/fighting.ts';
import { artifactAttrOf } from './artifact.ts';
import { guildSkillPer, guildActiveLevelAttr } from './guild.ts';
import { mergeFlat } from '../services/fighting.ts';
import { getRes, getWallet, addRes, onWalletChange } from '../services/wallet.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import { currentHalo, getHeroes } from './hero.ts';
/**
 * ★★★ **VIP 等级的唯一下发口**（`vipLevel`）。
 *
 * `role.ts` 是全项目**唯一同时下发 v. `12011.vip_lev` 和 v. 大圈徽章（`looks[key=5]`）**的地方，
 * 而客户端三处都靠这个数：
 * - 大圈：`main.beautified.js:60216` `looks[f].key == lookType.vip && (g += looks[f].val)` → `office/N.png`
 * - VIP 面板：`R12401.vip_lv`（VIP 面板的大字 / 4 个任务档位）
 * - `vip_data#2` 特权：`main.beautified.js:138691` `getTqCfg(i.vip_lev, "goldpointing_pro")`
 *
 * ⚠️ 历史 bug：这里原来直接读 `player.row.vip_lev`（充值 VIP），而 `R12401` 读**另一个**
 * 字段（`recharge.vip_ach_lev`）→ 两个数不一样 → 用户看到「上面大将军(V13)、下面郎中令(V1 前档)」，
 * 而且"一买东西数字就跳"（买东西走 `R12011` 推充值 VIP，开面板走 `R12401` 又是官职等级）。
 *
 * 现在两边都走 `vipLevel(player)` ⇒ **物理上不可能再分叉** ✓
 * 口径的完整说明见 `recharge.ts` 顶部「VIP 等级口径」整段。
 */
import { vipLevel } from './recharge.ts';
import { tacticsAttrOf, tacticsFcBonusOf, tacticsBookFcOf } from './tactics.ts';
/** ★ 战马图鉴加成（全队 attr + power，与 `heroToProto` 同口径） */
import { horseHandbookOf } from './horse.ts';


/** 角色存档 */
export interface RoleSave {
  /** 当前等级内已积累经验 */
  exp: number;
  create_ts: number;
  /** 额外战斗属性加成（attr id -> 值），由武将/装备/系统叠加 */
  attrs: Record<string, number>;
  /** 外观（时装/头像框等） */
  looks: { key: number; val: number; str: string }[];
  rename_cnt: number;
  province: string;
  city: string;
  map_id: number;
  map_base_id: number;
  xpos: number;
  ypos: number;
}

export function getRoleSave(player: Player): RoleSave {
  return player.get<RoleSave>('role', () => ({
    exp: 0,
    create_ts: Math.floor(Date.now() / 1000),
    attrs: {},
    looks: [],
    rename_cnt: 0,
    province: '',
    city: '',
    map_id: 0,
    map_base_id: 0,
    xpos: 0,
    ypos: 0,
  }));
}

/**
 * 12011 里「资源类字段名」与属性 id 的对应表。
 * 注意不能直接用 ROLE_CONST: 客户端内部键名与协议字段名并不总是一致
 * （例如属性 -80 内部叫 attr_assets_ancient_iron，协议字段却是 ancient_iron）。
 */
const RES_FIELDS: [number, string][] = [
  [RES_ATTR.gold, 'gold'],
  [RES_ATTR.coin, 'coin'],
  [RES_ATTR.exp, 'exp'],
  [RES_ATTR.vip_lev, 'vip_lev'],
  [RES_ATTR.vip_exp, 'vip_exp'],
  [RES_ATTR.every_day_charge, 'every_day_charge'],
  [RES_ATTR.energy, 'energy'],
  [RES_ATTR.hero_soul, 'hero_soul'],
  [RES_ATTR.prestige, 'prestige'],
  [RES_ATTR.exploit, 'exploit'],
  [RES_ATTR.explore, 'explore'],
  [RES_ATTR.contribution, 'contribution'],
  [RES_ATTR.hero_exp, 'hero_exp'],
  [RES_ATTR.travel, 'travel'],
  [RES_ATTR.artifact_soul, 'artifact_soul'],
  [RES_ATTR.strategy, 'strategy'],
  [RES_ATTR.jade, 'jade'],
  [RES_ATTR.call_score, 'call_score'],
  [RES_ATTR.call_score_max, 'call_score_max'],
  [RES_ATTR.fc, 'fc'],
  [RES_ATTR.money, 'money'],
  [RES_ATTR.ware_soul, 'ware_soul'],
  /**
   * ★★★ **`horse_soul` / `horse_exp` 是两个独立的钱包字段**（2026-10-05 修）。
   *
   * 客户端（`main.beautified.js:83949`）：
   * ```js
   * this.attr_hrs     = t.horse_soul ? t.horse_soul : 0;   // 马魂
   * this.attr_hrs_exp = t.horse_exp  ? t.horse_exp  : 0;   // 战马青草（战马经验）
   * ```
   * 而 `AttrNameConst` 里 `PLAYER_HRS = 'attr_hrs'`（= **-84**）、`PLAYER_HRS_EXP = 'attr_hrs_exp'`（= **-85**）。
   * 老实现把两者都指向 `ware_soul`(-76) / `hero_exp`(-50) ⇒ **马魂和青草在客户端永远显示 0**
   * （战马升级/升星消耗的就是它们，玩家会看到"材料够了却升不了"）。
   */
  [RES_ATTR.attr_hrs, 'horse_soul'],
  [RES_ATTR.attr_hrs_exp, 'horse_exp'],
  [RES_ATTR.attr_assets_ancient_iron, 'ancient_iron'],
  [RES_ATTR.knife_stone, 'knife_stone'],
  [RES_ATTR.honour, 'honour'],
  [RES_ATTR.attr_assets_cloth, 'cloth'],
  [RES_ATTR.attr_swd, 'sword_door'],
  [RES_ATTR.reputation, 'reputation'],
  [RES_ATTR.attr_assets_zl_score, 'zl_score'],
  [RES_ATTR.military_exploit, 'military_exploit'],
  [RES_ATTR.stargaze_score, 'stargaze_score'],
  [RES_ATTR.nether_fruit, 'nether_fruit'],
  [RES_ATTR.crushed_stone, 'crushed_stone'],
  [RES_ATTR.method_1, 'method_1'],
  [RES_ATTR.method_2, 'method_2'],
  [RES_ATTR.attr_assets_secret, 'secret'],
  [RES_ATTR.attr_assets_devote_score, 'devote_score'],
  [RES_ATTR.country_pass_sum, 'country_pass_sum'],
];

/* ------------------------------------------------------------------ */
/* 模块级函数（供其它系统复用）                                          */
/* ------------------------------------------------------------------ */

/** 下发 12011 + 12001。顺序不可颠倒: 12001 是属性增量，客户端要求 roleData 先存在。 */
/** `SettingConst.lookType` 的 key 值（客户端硬编码） */
export const LOOK_KEY = { head: 1, headBorder: 2, figure: 3, title: 4, vip: 5, bubble: 6, back: 7 } as const;

/**
 * 组装 `12011.looks`（客户端按 key 匹配，缺项就会显示默认/无反应）。
 * 值来自 `look` 模块的存档（换装面板写入）。
 */
export function buildLooks(player: Player): { key: number; val: number; str: string }[] {
  const cur = effectiveCurrentLooks(player);
  return [
    { key: LOOK_KEY.head, val: Number(cur.head ?? 0), str: '' },
    { key: LOOK_KEY.headBorder, val: Number(cur.frame ?? 0), str: '' },
    { key: LOOK_KEY.figure, val: Number(cur.figure ?? 0), str: '' },
    { key: LOOK_KEY.title, val: Number(cur.title ?? 0), str: '' },
    { key: LOOK_KEY.vip, val: vipLevel(player), str: '' },
    { key: LOOK_KEY.bubble, val: Number(cur.bubble ?? 0), str: '' },
  ];
}

/** 外观变了要推 12201，客户端 `updateLookInfo` 才会刷新 */
export function pushLooks(session: Session): void {
  const player = session.player;
  if (!player) return;
  session.send(NProto.R12201, { list: buildLooks(player) });
}

// Full RoleInfo.update replaces values without emitting per-resource events. Existing
// panels such as MarketUi listen only to those events, so send numeric changes first.
const sentRoleResources = new WeakMap<Session, Map<number, number>>();

export function pushRoleData(session: Session): void {
  const player = session.player;
  if (!player) return;
  const save = getRoleSave(player);

  const data: Record<string, unknown> = {
    rid: BigInt(player.rid),
    name: player.name,
    zone_aid: 0,
    zone_id: player.row.zone_id,
    reg_pf: session.world.deps.config.platform ?? '',
    career: player.row.career,
    realm: player.row.realm,
    lev: player.row.lev,
    sex: player.row.sex,
    map_id: BigInt(save.map_id),
    map_base_id: save.map_base_id,
    xpos: save.xpos,
    ypos: save.ypos,
    gold: getRes(player, RES_ATTR.gold),
    gold_bind: 0,
    coin: getRes(player, RES_ATTR.coin),
    coin_bind: 0,
    charge: getRes(player, RES_ATTR.money),
    money: getRes(player, RES_ATTR.money),
    exp: BigInt(save.exp),
    exp_max: BigInt(expMaxFor(session.world.deps.data, player)),
    guild_name: String(player.row.guild_name ?? ''),
    guild_id: BigInt(Number(player.row.guild_id ?? 0)),
    guild_job: Number(player.row.guild_job ?? 0),
    guild_iden_name: '',
    contribution: Number(player.row.contribution ?? 0),
    /**
     * ★ `looks` 不能是空数组！
     * 客户端 `RoleCtrl.updateLookInfo` 是**遍历 `roleData.looks` 按 key 匹配**来更新外观的：
     *   `looks` 为空 → 头像/头像框/形象/称号/气泡永远没数据 → **点头像完全没反应**
     *   （`5223012` 处 `if (this.click && this.m_headData)` 直接跳过）。
     * key 取自 `SettingConst.lookType`: 1=头像 2=头像框 3=展示形象 4=称号 5=VIP 6=聊天气泡
     * 7=背景；`val` 是对应配置表的 id。
     */
    looks: buildLooks(player),
    rename_cnt: save.rename_cnt,
    province: save.province,
    city: save.city,
    is_new_eight_login: 0,
    /** ★ `horse_exp` 由下面的 `RES_FIELDS` 循环按 `RES_ATTR.attr_hrs_exp`(-85) 填 —— 别再写死成武将经验 */
    seal_destiny_exp: getRes(player, RES_ATTR.destiny),
    regress_point: 0,
    zone_name: '',
    account: '',
  };
  for (const [attrId, field] of RES_FIELDS) {
    if (field === 'exp' || field === 'vip_lev' || field === 'fc') continue;
    data[field] = field === 'method_1' ? methodBalance(player, 1000140) : field === 'method_2' ? methodBalance(player, 1000141) : getRes(player, attrId);
  }
  data.vip_lev = vipLevel(player);
  data.fc = computeFightCapacity(player, session.world.deps.data);

  const previous = sentRoleResources.get(session), current = new Map<number, number>();
  const resourceChanges: { key: number; val: number }[] = [];
  for (const [key, field] of RES_FIELDS) {
    const val = data[field];
    if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 0 || val > 0xffffffff) continue;
    current.set(key, val);
    if (previous && previous.get(key) !== val) resourceChanges.push({ key, val });
  }
  if (resourceChanges.length) session.send(NProto.R12001, { attrs: resourceChanges });
  session.send(NProto.R12011, data);
  session.send(NProto.R12001, { attrs: combatAttrs(player) });
  sentRoleResources.set(session, current);
}

/* ------------------------------------------------------------------ */
/* ★★ 资源变更 → 客户端顶栏同步                                          */
/* ------------------------------------------------------------------ */

/** 待同步的玩家（本 tick 内去重） */
const pendingSync = new Set<Player>();
let syncScheduled = false;

/**
 * `world` 的引用 —— 由 `onEnter` 捕获。
 *
 * 钱包变更通知只有 `Player`，没有 `Session`，需要靠 `world.getOnline(rid)` 找会话。
 * 而 `wallet.ts` 不能 import `world.ts`（循环依赖），所以走「通知 + 这里查会话」。
 * 任何玩家进场后这个引用就存在了（改资源必然发生在有玩家的场景里）。
 */
let worldRef: GameContext['world'] | null = null;

/**
 * 合并同一 tick 内的多次资源变更，只推一次 `R12011`。
 *
 * 为什么合并：一次奖励通常同时给铜钱 + 经验 + 道具，
 * 逐个推会连发 3 个 `R12011`（70 多个字段），既浪费带宽又可能让客户端闪烁。
 */
function flushWalletSync(): void {
  syncScheduled = false;
  const list = [...pendingSync];
  pendingSync.clear();
  const world = worldRef;
  if (!world) return;
  for (const player of list) {
    /** 只处理**在线**玩家（离线时改了资源，下次登录会全量下发，不用管） */
    try {
      const session = world.getOnline(player.rid);
      if (session) pushRoleData(session);
    } catch {
      /* 忽略单个玩家失败，别影响其它人 */
    }
  }
}

/**
 * 订阅钱包变更（模块加载时执行一次）。
 *
 * ★ 客户端顶部的元宝/铜钱/经验栏读的是 `R12011` 的字段，
 *   而服务端改资源只落库不推包 → **玩家要刷新页面才看到新余额**。
 *   这里补上推送。
 */
onWalletChange((player) => {
  pendingSync.add(player);
  if (syncScheduled) return;
  syncScheduled = true;
  /** `setTimeout(0)` = 当前同步代码跑完再推，天然实现合并 */
  setTimeout(flushWalletSync, 0);
});

export function pushWorldInfo(session: Session): void {  session.send(NProto.R12067, {
    world_lv: session.world.deps.config.worldLevel,
    kfwarlords_status: 0,
    kfrank_status: crossRankUnlocked(session.world) ? 1 : 0,
    kfdan_status: duanWorldUnlocked(session.world) ? 1 : 0,
    kfarena_status: swordUnlocked(session.world) ? 1 : 0,
    kf_multiarena_status: dragonUnlocked(session.world) ? 1 : 0,
    kf_siege_status: 1,
  });
}

/** 战斗属性列表（key = 属性 id） */
export function combatAttrs(player: Player): { key: number; val: number }[] {
  const save = getRoleSave(player);
  const out: { key: number; val: number }[] = [];
  for (const [k, v] of Object.entries(save.attrs)) out.push({ key: Number(k), val: Number(v) });
  return out;
}

/**
 * 角色总战力（12011.fc）—— **上阵武将 fc 之和**。
 *
 * ★ 真实公式（客户端逆向，见 services/fighting.ts 的完整推导与出处）:
 *     单武将 fc = floor(dmg*1 + phy_def*3 + spell_def*3 + hp_max*0.15)
 *     角色 fc   = Σ **上阵**武将 fc
 *   权重表来自客户端 GlobalCtrl.getAttrCoef / getFighting（bundle 偏移 ~491611），
 *   不是估值；其余属性（暴击/增伤/百分比等）权重为 0。
 *
 * ## ★★ 2026-10 修正：从「全部武将之和」改成「**上阵武将之和**」
 *
 * 用户原话：「**下武将战力不会有变化**」。
 *
 * 根因：本函数原来遍历 `save.heroes`（**全部武将**，88 个）,所以下阵一个武将
 * 对 12011.fc 毫无影响。而客户端各处显示的都是「上阵之和」:
 * ```js
 * // EmbattleCtrl.embattleBackList（偏移 ~6573）
 * o && (n.baseId = o.base_id, s.power += o.fc)        // s 就是该队伍的战力
 * // EmbattleCtrl.scmd14012Handler（偏移 ~10395）
 * if (c && (d.baseId = c.base_id, i.power += c.fc), …) // i.power = 布阵页大数字
 * ```
 * 只有 `R12011.fc` 是服务端直接下发的（`RoleCtrl.on12011` → `roleData.update(e)`，
 * 主城/排行榜读 `RoleCtrl.gInst().getRoleInfo().fc`）。
 * ⇒ 服务端若按"全部武将"求和，**布阵页的 Σ 与主城大数字会差一大截**，
 *   而且下阵/上阵时主城数字纹丝不动（就是用户看到的现象）。
 *
 * ## 与 `20000.list[].fc` 的区别（**故意不同**，不要"改成一致"）
 *
 * | 字段 | 口径 |
 * |---|---|
 * | `20000.list[].fc` / `20001.fc` | **该武将自己的战力**（每个武将都有，与是否上阵无关） |
 * | `12011.fc` | **只算上阵的那些**（= 客户端布阵页 `Σ hero.fc`） |
 *
 * 由 `Σ(上阵武将 fc) == 12011.fc` 保证两个界面数字一致；
 * 而"下阵后 12011.fc 变小、该武将自己的 `20000.list[].fc` 不变"就是本次回归的断言点。
 *
 * ⚠️ 旧实现还有一段占位估算（`val*0.5`），导致「上阵 6 人显示 5401」而真值是 10806
 *    —— 正好差一倍，那个问题在上一轮已修掉。
 *
 * ⚠️ **需要玩家参数**才能读 `formation`：`world.rankEntries()` 对**离线玩家**用的是
 *    临时 `Player`，这里用 `player.get('formation', …)` 读（与 `hero.ts:fieldListOf`
 *    同一写法）—— 存档里没有该模块时给空阵容，**不会**为了一个数字去伪造阵容。
 *    对临时 Player 而言这只是内存里的默认值，不会落盘。
 */
export function computeFightCapacity(player: Player, data?: GameData | null, positions?: Record<string, number>): number {
  if (!data) return fightCapacity(getRoleSave(player).attrs);
  assertFormationProgressState(player);
  /** 上阵武将（主阵容 `formation.pos`，`{位置: 武将实例id}`） */
  const formation = player.get<{ pos?: Record<string, number> }>('formation', () => ({ pos: {} }));
  const onField = new Set<number>();
  for (const v of Object.values(positions ?? formation?.pos ?? {})) {
    const id = Number(v) || 0;
    if (id > 0) onField.add(id);
  }
  if (onField.size === 0) return 0;

  const save = getHeroes(player);
  const halo = currentHalo(player, data, positions, save.heroes);
  // Reuse effective deployed heroes within this synchronous calculation only. The full
  // saved roster remains available to dragon-vein and linked-hero donor projections.
  const heroes = dgnEffectiveHeroes(data, player, save.heroes.filter(h => onField.has(h.id)));
  const teamAura = teamTalentAuraOf(data, heroes);
  /** ★ 军团技能的百分比加成也一起放大（用户面板实证：每位 40 级 = 20%） */
  const gs = guildSkillPer(player, data);
  // Initialize lazily in the original first-hero order, including missing-module defaults.
  // Keep maps separate so mergeFlat retains its exact floating-point addition order.
  let artifact: ReturnType<typeof artifactAttrOf> | undefined;
  let guildActive: ReturnType<typeof guildActiveLevelAttr> | undefined;
  let horseBook: ReturnType<typeof horseHandbookOf> | undefined;
  let runeBook: ReturnType<typeof runeHandbookOf> | undefined;
  let soulBook: ReturnType<typeof soulBookFlat> | undefined;
  let total = 0;
  for (const hero of heroes) {
    const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
    /** ★ 上阵武将带 halo 百分比；口径必须与 `heroToProto` 完全一致，否则两个界面会打架 */
    /** ★ 神器（上阵每级属性 + 羁绊图鉴）是全队加成 —— 灌给每个上阵武将 */
    total += heroFightCapacity(
      data,
      {
        ...hero,
        teamAura,
        halo: halo
          ? { ...halo, hpPer: (halo.hpPer ?? 0) + gs.hpPer, dmgPer: (halo.dmgPer ?? 0) + gs.dmgPer }
          : gs.hpPer + gs.dmgPer > 0
            ? { hpPer: gs.hpPer, dmgPer: gs.dmgPer, dmgReducePer: 0 }
            : null,
        extraFlat: mergeFlat(
          artifact ??= artifactAttrOf(data, player),
          guildActive ??= guildActiveLevelAttr(player, data),
          tacticsAttrOf(player, data, hero.id, hero),
          /** ★ 战马图鉴（全队）—— 与 `hero.ts: heroToProto` 同一口径 */
          (horseBook ??= horseHandbookOf(data, player)).flat,
          (runeBook ??= runeHandbookOf(data, player)).flat,
          soulBook ??= soulBookFlat(data, player),
          // Time-sensitive title reads keep the existing player-clock behavior.
          titleAttrFlat(player, data),
          vipAttrFlat(player, data)
        ),
        /** ★ 兵法固定战力（`tactics_data.power` + 图鉴 `power`）+ 战马图鉴 `power` */
        extraFcBonus:
          tacticsFcBonusOf(player, data, hero.id, hero) +
          tacticsBookFcOf(player, data, hero.id) +
          horseBook!.fcBonus + runeBook!.fcBonus,
      },
      base
    );
  }
  return total;
}

/**
 * 发放角色经验并处理连续升级（供主线推关、挂机结算、任务奖励复用）。
 * 升级后推送 12075，并顺带发放 exp_data 里该级的银币奖励。
 */
export function grantRoleExp(ctx: GameContext, exp: number, notify = true): { leveled: boolean; oldLev: number; newLev: number } {
  const player = ctx.session.player;
  if (!player || exp <= 0) return { leveled: false, oldLev: 0, newLev: 0 };
  const save = getRoleSave(player);
  save.exp += exp;
  const data = ctx.world.deps.data;
  const oldLev = player.row.lev;
  const maxLev = Number(data.dynamic('maxLev', 200)) || 200;
  let leveled = false;
  for (let guard = 0; guard < 200; guard++) {
    if (player.row.lev >= maxLev) break;
    const need = expMaxFor(data, player);
    if (save.exp < need) break;
    save.exp -= need;
    player.row.lev += 1;
    leveled = true;
  }
  player.markDirty('role');
  if (leveled) {
    player.updateRole({ lev: player.row.lev });
    observeLimitedGiftProgress(ctx);
    observeLuoyangGiftProgress(ctx);
    prepareMazeOrder(ctx);
    if (notify) ctx.session.send(NProto.R12075, { old_lev: oldLev, new_lev: player.row.lev });
    const gold = expGoldFor(data, oldLev, player.row.lev);
    if (gold > 0) addRes(player, RES_ATTR.coin, gold);
    ctx.world.log.info(`角色升级 rid=${player.rid} ${oldLev} -> ${player.row.lev}`);
  }
  return { leveled, oldLev, newLev: player.row.lev };
}

type DataSource = { record: <T>(name: string, sheet: string | number | undefined, id: number | string) => T | undefined };

/** 第 3 次及以后的改名消耗（客户端 UI 文案是「改名需消耗200」） */
const RENAME_COST_GOLD = 200;

/** 升到下一级所需经验（来自 exp_data sheet "1"，key = 当前等级） */
export function expMaxFor(data: DataSource, player: Player): number {
  const row = data.record<{ exp?: number }>('exp_data', '1', player.row.lev);
  const need = Number(row?.exp ?? 0);
  return need > 0 ? need : Number.MAX_SAFE_INTEGER;
}

function expGoldFor(data: DataSource, from: number, to: number): number {
  let sum = 0;
  for (let l = from; l < to; l++) {
    const row = data.record<{ gold?: number }>('exp_data', '1', l);
    sum += Number(row?.gold ?? 0);
  }
  return sum;
}

/* ------------------------------------------------------------------ */
/* 模块注册                                                            */
/* ------------------------------------------------------------------ */

export class RoleModule implements GameModule {
  readonly name = 'role';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S12022, () => {
      /* 设备指纹上报，服务端记录即可 */
    });
    reg.on(NProto.S12066, (ctx) => pushRoleData(ctx.session));
    reg.on(NProto.S12020, (ctx) => pushRoleData(ctx.session));
    reg.on(NProto.S12085, (ctx) => pushWorldInfo(ctx.session));
    reg.on(NProto.S12071, (ctx) => this.onRename(ctx, NProto.R12071));
    reg.on(NProto.S12072, (ctx) => this.onRename(ctx, NProto.R12072));
    /**
     * ⚠️ **`S11201` 已移交给 `GuideModule`**（`guide.ts`）。
     *
     * 这里原来是硬编码 `{ id: 0 }`，注释写着"服务端没有引导系统，回 0 让客户端跳过" ——
     * 结果是**新手引导 + 语音全部消失**（用户报：「以前不是还有新手引导还有语音吗，怎么都没了」）。
     *
     * 正确做法见 `guide.ts`：`R11201 { id }` 的 `id` 是**引导分组 id**
     * （`guide_data#1` 的 31 行之一），客户端拿到后会自己走完该引导内部的 130 个步骤。
     *
     * **不要再在这里注册 `S11201`** —— 两个处理器会互相覆盖。
     */
  }

  onEnter(ctx: GameContext): void {
    /** ★ 捕获 world 引用，供资源变更后同步顶栏用（见 `flushWalletSync`） */
    worldRef = ctx.world;
    pushRoleData(ctx.session);
    pushWorldInfo(ctx.session);
    ctx.session.send(NProto.R12010, {});
  }

  /** Original guide12071 and personal-space12072 share naming rules and one durable mutation. */
  private onRename(ctx: GameContext, cmd: number): void {
    const player = ctx.session.player;
    if (!player) return;
    const name = String(ctx.data.name ?? '').trim();
    const sex = cmd === NProto.R12071 ? Number(ctx.data.sex ?? player.row.sex) : player.row.sex;
    const fail = (msg: string): void => ctx.reply(cmd, { res: 0, msg });
    if (name.length < 2 || name.length > 7) return fail('角色名长度需要 2~7 个字');
    if (sex !== 0 && sex !== 1) return fail('角色性别无效');
    const existing = ctx.world.deps.repo.getRoleByName(name, player.row.zone_id);
    if (existing && existing.rid !== player.rid) return fail('该角色名已被使用');

    const preview = previewPlayer(player), count = getRoleSave(preview).rename_cnt;
    // Personal-space repeats have always been free. Guide repeats are inert after formal naming.
    if (name === player.name && sex === player.row.sex && (cmd === NProto.R12072 || count > 0)) {
      ctx.reply(cmd, { res: 1, msg: '' });
      return;
    }
    if (!Number.isSafeInteger(count) || count < 0 || count >= 65535) return fail('改名次数异常或已达上限');
    // Original guide naming and first subsequent rename are free; the native dialog then quotes200.
    const free = count <= 1;
    if (!free) {
      const gold = getWallet(preview).res[String(RES_ATTR.gold)] ?? 0;
      if (!Number.isSafeInteger(gold) || gold < 0 || gold > 0xffffffff) return fail('元宝余额异常或超过上限');
      if (gold < RENAME_COST_GOLD) return fail(`元宝不足，改名需要 ${RENAME_COST_GOLD} 元宝`);
    }
    try {
      player.commitMutation(() => {
        if (!free) {
          // Notify only after commit through pushRoleData; a rolled-back debit must not enqueue a push.
          const wallet = getWallet(player), key = String(RES_ATTR.gold);
          wallet.res[key] -= RENAME_COST_GOLD;
          player.markDirty('wallet');
        }
        player.updateRole({ name, sex });
        const save = getRoleSave(player);
        save.rename_cnt = count + 1;
        player.markDirty('role');
      });
    } catch (error) {
      ctx.world.log.error(`角色改名保存失败 rid=${player.rid}: ${String(error)}`);
      return fail('改名保存失败，请重试');
    }
    ctx.world.invalidateRank();
    ctx.reply(cmd, { res: 1, msg: '' });
    pushRoleData(ctx.session);
    ctx.world.notifyRoleProfileChanged(player.rid);
    ctx.world.log.info(`角色改名(${cmd}) rid=${player.rid} -> ${name}（第 ${count + 1} 次，${free ? '免费' : '消耗 ' + RENAME_COST_GOLD + ' 元宝'}）`);
  }

}

export { ROLE_CONST, parseAttrObject };
