// Domain helpers live in siegeState; these re-exports preserve existing callers.
import {
  OPEN_LEV,
  REALMS,
  ZONE_ID,
  EMB_TYPES,
  EMB_UNLOCK,
  MAX_POS,
  CITY_SCORE,
  ACTIVITY_ID,
  ORDER_ID,
  ORDER_MAX_LEV,
  ORDER_ADV_LEV_UP,
  ORDER_EXP_PER_LEV,
  ORDER_LEV_PRICE,
  ACT_TASKS,
  ACT_BOXES,
  TASK_LINK,
  ST_DOING,
  ST_FINISH,
  ST_GAIN,
  type SiegeCombat,
  type SiegeGlobal,
  type SiegeTeam,
  type SiegeOrderSave,
  type SiegeRoleSave,
  day0,
  siegeCalendar,
  seasonActive,
  marchOpen,
  cityCfg,
  cityIds,
  cityType,
  cityLevel,
  type OrderTaskRow,
  orderCfg,
  levAward,
  rankAwards,
  toNum,
  grantAwardList,
  type CityRoleBrief,
  loadGlobal,
  persistGlobal,
  getSiegeSave,
  track,
  trackDmg,
  addOrderExp,
  ensureRealm,
  commandOf,
  canView,
  refreshSiege,
  myRealm,
  rewardRealm,
  canClaimSnapshot,
  isLeader,
  teamView,
  teamsOf,
  cityProto,
} from '../services/siegeState.ts';
export {
  type SiegeCityState,
  type SiegeSettleSnap,
  type SiegeGlobal,
  type SiegeTeam,
  type SiegeActSave,
  type SiegeOrderSave,
  type SiegeRoleSave,
  loadGlobal,
  persistGlobal,
  getSiegeSave,
  refreshSiege,
  SIEGE_ORDER_ADV_LEV_UP,
} from '../services/siegeState.ts';
import { heroLinkConflict, heroLinkEffective } from '../services/heroLinkState.ts';
/**
 * 攻城略地 —— 协议段 `31901~31928`（`SiegeCtrl`）+ `31881~31892` 霸业之证（战令）
 *              + `19410/19412/19413` 攻城活跃任务（activity_id=5401）。
 *
 * 兼容原生 boss 城池界面；专用Boss配置缺失时复用现有unit。
 *   - 17 城（`kf_city_data.info`：4 大本营 + 4×1级 + 4×2级 + 4×3级 + 1×4级），4 阵营（魏1/蜀2/吴3/群4）
 *   - 所有城池为 boss 城池：阵营总伤害最高者占领；无击杀榜（31910 回空）
 *   - 当前界面10627：8:00-22:00开放，夜间休息禁止攻击和迁移；旧10603另述夜战。
 *     派遣到非本方城池（S31914）触发共享战斗引擎结算实际伤害并保存回放。
 *   - 每月 8/16/25 号 24:00 三次结算：按当时排行榜快照存奖，清空城池状态与排行榜；
 *     奖励用 S31928 领取
 *
 * ## 存档
 *
 * | 数据 | 位置 | 说明 |
 * |---|---|---|
 * | 全服共享 `SiegeGlobal` | `repo.getGlobal('siege')` / `setGlobal` | period/cities/members/leaders/score/today_add/dmg_rank/settled/annoucement/min_lev/min_fc |
 * | 个人 `SiegeRoleSave` | `player.get('siege', …)` | emb（攻城队伍）/ act（19410 活跃任务）/ order（霸业之证战令） |
 *
 * ## 协议速查
 *
 * | 协议 | 功能 | 备注 |
 * |---|---|---|
 * | 31901 | 主面板（进场分配阵营/登录追踪/城池列表/指挥者/可领奖时间） | |
 * | 31902 | 城池详情（cli_flag 原样回显） | |
 * | 31903 | 对阵/战报 | 最近50场真实Boss战 |
 * | 31904/31905 | 城池阵营伤害榜 / 城池个人伤害榜(前50) | |
 * | 31906/31907 | 对战详情 / 战报录像 | 固定出战快照及14047回放 |
 * | 31908 | 阵营积分榜 | |
 * | 31909 | 个人伤害榜(前50) | |
 * | 31910 | 击杀榜 | 09-24 版已删除，回空 |
 * | 31911 | 保存攻城队伍（type=41/42/43，解锁 80/120/160 级） | |
 * | 31912/31913 | 我的攻城队伍列表 / 可派遣城池 | |
 * | 31914 | 派遣队伍到城池（非己方城 = 立即攻城） | 伤害入账 + 占领翻转 + 积分 + 军功 |
 * | 31916 | 城内玩家列表 | |
 * | 31917/31918 | 查询/设置派遣门槛（指挥者） | |
 * | 31919 | 指挥者标记城池 + R31924 通知同阵营 | |
 * | 31921 | 指挥者改公告 | |
 * | 31923/31925 | 我在某城的队伍 / 我的队伍(选队进攻) | |
 * | 31928 | 领结算奖励（rankInfo rank_type=1 阵营 / 2 个人，每期一次） | |
 * | 31881/31882 | 霸业之证信息 / 任务 | 50 级等级奖励表服务端生成 |
 * | 31886/31887/31888 | 元宝买级(600/级) / 每周经验 / 一键领取(私服扩展) | |
 * | 31889 | 领等级奖励（进阶双份）+ R31883 | |
 * | 31890/31891/31892 | 领日/5日/赛季任务经验 + R31893/R31884/R31885 | |
 * | 19410/19412/19413 | 活跃任务面板 / 领任务(+R19411/R19414) / 领宝箱 | |
 *
 * ## 推送
 *
 * | 推送 | 触发点 |
 * |---|---|
 * | R31922 城池刷新 | 攻城后（按观看者阵营逐人推，is_flag 与阵营相关） |
 * | R31924 标记通知 | 31919 标记后推同阵营在线成员 |
 * | R31920 指挥者变更 | ★ 私服增强：首次任命指挥者时推给该玩家（Python 端从未发送） |
 * | R31927 布阵状态 | ★ 私服增强：31911/31914 布阵变化后推本人（Python 端从未发送） |
 * | R31926 昼夜切换 | **保留未用**：昼夜由时间推导，无服务端事件 |
 * | R31883/31884/31885/31893 | 战令领奖后增量刷新 |
 * | R19411/R19414 | 活跃任务领奖后刷新 |
 *
 * ## 关键坑
 *
 * - **S31915 不存在**（客户端/服务端都没有），不要为它留处理器。
 * - `zone_id` 恒 1（局域网单服，boss.ts 先例）。
 * - 伤害/积分等大数字字段发 `BigInt`（boss.ts 先例，客户端按 dataNum 读）。
 * - 元宝扣费走钱包 `costRes(player, RES_ATTR.gold, n)`（Python 扣 `role['gold']` 字段，
 *   TS 端元宝在 wallet 模块；addRes/costRes 会自动通知客户端资源栏 = Python 的 push_attrs）。
 * - 军功 `military_exploit`：`addRes(player, RES_ATTR.military_exploit, n)`。
 * - 伪道具发奖 `[{base_id,quantity}]`：`resourceLabelOfItem(bid)` 有值 → 钱包，否则进背包。
 * - 配置描述符发奖（kf_city_data.rankInfo.award）：`grantByDesc(player, raw)`。
 * - 时间是 `ctx.world.now()`（秒，含 GM 偏移）的**本地时间**（对齐 Python `time.localtime`）。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { Player } from '../player.ts';


import { currentHalo, getHeroes, type HeroEntity } from './hero.ts';
import { equippedArtifactsOf } from './artifact.ts';
import { enemyUnitsFromBriefs, makeBattleRecord, ourUnits, type BattleRecord } from '../services/battle.ts';
import { unitBossId, unitHeroes } from '../services/units.ts';
import { heroFightCapacity } from '../services/fighting.ts';
import { addRes, costRes, getRes, setResourceMutationObserver } from '../services/wallet.ts';
import { RES_ATTR } from '../services/attrs.ts';

import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import {previewPlayer} from '../services/previewPlayer.ts';
import {assertEconomicState} from '../services/welfareValidation.ts';
import {assertSiegeOrderState,SiegeOrderStateError} from '../services/siegeOrderState.ts';

import { buildLooks, pushRoleData } from './role.ts';
class SiegeOrderRejection extends Error{
  readonly payload:Record<string,unknown>;
  constructor(payload:Record<string,unknown>){super('霸业战令请求被拒绝');this.payload=payload;}
}
/* ==================================================================== */
/* 模块主体                                                              */
/* ==================================================================== */

export class SiegeModule implements GameModule {
  readonly name = 'siege';
  private readonly orderMutations=new WeakSet<GameContext>();

  onEnter(ctx:GameContext):void{
    if(!ctx.session.player)return;
    this.bindResourceProgress(ctx);
    // The native client opens31901 before31881; protect its save before either request.
    try{assertSiegeOrderState(ctx);}
    catch(error){ctx.world.log.error('霸业战令登录存档校验失败: '+String(error));}
  }

  private bindResourceProgress(ctx:GameContext):void{
    const player=ctx.session.player;if(!player)return;
    const session=Object.create(ctx.session);session.player=player;
    const context={...ctx,session};
    setResourceMutationObserver(player,'siege-order',(attr,delta)=>{
      if(attr!==RES_ATTR.military_exploit||player.lev<OPEN_LEV||!seasonActive(ctx.world.now()))return;
      if(!Number.isSafeInteger(delta))throw new SiegeOrderStateError('军功变动无效');
      assertSiegeOrderState(context);
      track(getSiegeSave(player,ctx.world.now()),delta>0?'exploit':'spend_exploit',Math.abs(delta));
      player.markDirty('siege');
      player.afterCommit(()=>this.orderRequest({...context,cmd:31882},c=>this.onOrderTasks(c)));
    });
  }

  register(reg: ModuleRegistrar): void {
    const registrar = reg;
    reg = { on: (cmd, handler) => registrar.on(cmd, ctx => {
      this.bindResourceProgress(ctx);
      if([31881,31882,31886,31887,31888,31889,31890,31891,31892].includes(cmd))return this.orderRequest({...ctx,cmd},handler);
      refreshSiege(ctx.world);return handler(ctx);
    }) };
    // ---- 攻城主玩法 ----
    reg.on(NProto.S31901, (ctx) => this.onBase(ctx));
    reg.on(NProto.S31902, (ctx) => this.onCityInfo(ctx));
    reg.on(NProto.S31903, (ctx) => this.onCityCombat(ctx));
    reg.on(NProto.S31904, (ctx) => this.onCityRealmRank(ctx));
    reg.on(NProto.S31905, (ctx) => this.onCityRoleRank(ctx));
    reg.on(NProto.S31906, (ctx) => this.onFightDetail(ctx));
    reg.on(NProto.S31907, (ctx) => this.onVideoDetail(ctx));
    reg.on(NProto.S31908, (ctx) => this.onRealmRank(ctx));
    reg.on(NProto.S31909, (ctx) => this.onDmgRank(ctx));
    reg.on(NProto.S31910, (ctx) => this.onKillRank(ctx));
    reg.on(NProto.S31911, (ctx) => this.onSaveEmbattle(ctx));
    reg.on(NProto.S31912, (ctx) => this.onEmbattleList(ctx));
    reg.on(NProto.S31913, (ctx) => this.onEmbCities(ctx));
    reg.on(NProto.S31914, (ctx) => this.onAssign(ctx));
    reg.on(NProto.S31916, (ctx) => this.onCityRoles(ctx));
    reg.on(NProto.S31917, (ctx) => this.onLimitQuery(ctx));
    reg.on(NProto.S31918, (ctx) => this.onLimitSet(ctx));
    reg.on(NProto.S31919, (ctx) => this.onFlag(ctx));
    reg.on(NProto.S31921, (ctx) => this.onAnnouncement(ctx));
    reg.on(NProto.S31923, (ctx) => this.onMyTeamAtCity(ctx));
    reg.on(NProto.S31925, (ctx) => this.onMyTeams(ctx));
    reg.on(NProto.S31928, (ctx) => this.onSettleReward(ctx));
    // ---- 霸业之证（战令）----
    reg.on(NProto.S31881, (ctx) => this.onOrderInfo(ctx));
    reg.on(NProto.S31882, (ctx) => this.onOrderTasks(ctx));
    reg.on(NProto.S31886, (ctx) => this.onOrderBuyLev(ctx));
    reg.on(NProto.S31887, (ctx) => this.onOrderWeekReward(ctx));
    reg.on(NProto.S31888, (ctx) => this.onOrderClaimAll(ctx));
    reg.on(NProto.S31889, (ctx) => this.onOrderLevAward(ctx));
    reg.on(NProto.S31890, (ctx) => this.claimTask(ctx, 'daily'));
    reg.on(NProto.S31891, (ctx) => this.claimTask(ctx, 'week'));
    reg.on(NProto.S31892, (ctx) => this.claimTask(ctx, 'month'));
    // ---- 19410 攻城活跃任务 ----
    reg.on(NProto.S19410, (ctx) => this.onActivity(ctx));
    reg.on(NProto.S19412, (ctx) => this.onActivityClaim(ctx));
    reg.on(NProto.S19413, (ctx) => this.onActivityBox(ctx));
  }

  /** GM「战令进阶」入口（Python systems/social.py:455）：激活进阶 + 直升 10 级 */
  static gmAdvanceOrder(player: Player, now = typeof player.now === 'function' ? player.now() : Math.floor(Date.now() / 1000)): string {
    const o = getSiegeSave(player, now).order;
    if (o.is_adv) return '战令进阶已激活';
    o.is_adv = 1;
    addOrderExp(o, ORDER_ADV_LEV_UP * ORDER_EXP_PER_LEV);
    player.markDirty('siege');
    return `战令进阶已激活, 霸业之证直升 ${ORDER_ADV_LEV_UP} 级`;
  }

  /* ------------------------- 31901 主面板 ------------------------- */

  /**
   * `S31901{type=0}` → `R31901`。
   *
   * 进场时客户端 `SiegeCtrl.sendMsg()` 会连发 31901+31881+31882+19410；
   * 等级 ≥80 才分配阵营 + 记登录进度，否则 `status=0/can_see=0`。
   */
  private onBase(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const now = ctx.world.now();
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const lev = player.lev;
    let realm = 0;
    if (lev >= OPEN_LEV) {
      player.commitMutation(() => {
        realm = ensureRealm(g, ctx.world.deps.repo, player.rid);
        const rs = getSiegeSave(player, ctx.world.now());
        if (seasonActive(now)) track(rs, 'login');
        player.markDirty('siege');
        persistGlobal(ctx.world.deps.repo, g);
      });
    }

    const lt = siegeCalendar(now);
    const openTime = day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, 1);
    const endTime = day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, 26); // 25 号 24:00
    const hour = lt.getUTCHours();
    const status = hour >= 8 && hour < 22 ? 1 : 2; // 1=行军布阵 2=夜间战斗
    const dayStart = day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, lt.getUTCDate());
    const battleSTime = hour < 22 ? dayStart + 22 * 3600 : dayStart + 86400 + 22 * 3600;

    const leaderRid = realm ? g.leaders[String(realm)] ?? 0 : 0;
    const leaderRow = leaderRid ? ctx.world.deps.repo.getRole(leaderRid) : undefined;
    const visible = canView(g, player, ctx.world.deps.data);
    const teams = teamsOf(ctx.world.deps.data, player, getSiegeSave(player, ctx.world.now()));
    const embCities = [...new Set([...teams.values()].filter((t) => t.cityId > 0 && t.posList.length > 0).map((t) => t.cityId))].sort((a, b) => a - b);
    let rewardTime = 0;
    for (let i = g.settled.length - 1; i >= 0; i--) {
      if (canClaimSnapshot(g, g.settled[i], player.rid)) {
        rewardTime = g.settled[i].settle_time;
        break;
      }
    }

    ctx.session.send(NProto.R31901, {
      status: lev >= OPEN_LEV && seasonActive(now) ? status : 0,
      open_time: openTime,
      end_time: endTime,
      city_list: cityIds(ctx.world.deps.data).map((cid) => cityProto(g, ctx.world.deps.repo, cid, visible ? realm : 0)),
      annoucement: visible ? commandOf(g, realm).announcement : '',
      can_see: visible ? 1 : 0,
      is_embattle: [...teams.values()].some((t) => t.posList.length > 0) ? 1 : 0,
      is_leader: leaderRid === player.rid && realm ? 1 : 0,
      leader_name: leaderRow?.name ?? '',
      leader_zid: leaderRow?.zone_id ?? 0,
      my_realm: realm,
      battle_s_time: battleSTime,
      emb_city_lists: embCities.map((c) => ({ city_id: c })),
      reward_time: rewardTime,
    });
  }

  /* ------------------------- 城池详情/榜单 ------------------------- */

  /** `S31902{city_id, cli_flag}` → `R31902`（cli_flag 原样回显） */
  private onCityInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const city = g.cities[String(cid)];
    if (!city) return;
    const realm = myRealm(g, player.rid);
    const occTime = city.owner ? Math.max(0, ctx.world.now() - city.occupy_time) : 0;
    ctx.session.send(NProto.R31902, {
      city_id: cid,
      occupation_time: occTime,
      occupation_type: Number(city.owner),
      realm: Number(city.owner),
      is_flag: canView(g, player, ctx.world.deps.data) ? Number(city.flags?.[String(realm)] ?? 0) : 0,
      base_id: cid > 4 ? unitBossId(ctx.world.deps.data, this.bossUnitId(cid)) : 0,
      cli_flag: toNum(ctx.data.cli_flag),
      city_status: Number(city.owner) !== realm ? 1 : 0,
    });
  }

  /** Negative sequence selects the native boss-city report view. */
  private onCityCombat(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const city = g.cities[String(cid)];
    const combats = city?.combats ?? [];
    ctx.session.send(NProto.R31903, {
      city_id: cid,
      total_combat_seq: combats.length ? -1 : 0,
      combat_seq: toNum(ctx.data.combat_seq),
      win_realm: Number(city?.owner ?? 0),
      realm_num_list: REALMS.map(realm => ({ realm, all_teams: combats.filter(c => c.realm === realm).length, remain_teams: 0 })),
      combating_list: [],
      not_combattle_list: [],
      combat_list: [...combats].reverse().map(c => ({ id: BigInt(c.recordId), role_list: [{
        realm: c.realm, role_id: BigInt(c.rid), name: c.name, lev: c.lev, zone_id: c.zoneId,
        fc: Math.min(4294967295, c.fc), looks: c.looks, is_win: c.won ? 1 : -1,
      }] })),
    });
  }

  /** `S31904{city_id}` → `R31904`：城池内阵营伤害榜 */
  private onCityRealmRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const city = g.cities[String(cid)] ?? { dmg: {}, role_dmg: {} };
    const realm = myRealm(g, player.rid);
    const rid = player.rid;
    const rows = REALMS.map((r) => {
      const dmg = Number(city.dmg?.[String(r)] ?? 0);
      const roleNum = Object.keys(city.role_dmg ?? {}).filter((k) => (g.members[k] ?? 0) === r).length;
      return { realm: r, dmg, role_num: roleNum, rank: 0 };
    }).sort((a, b) => b.dmg - a.dmg);
    let myRank = 0;
    for (let i = 0; i < rows.length; i++) {
      rows[i].rank = i + 1;
      if (rows[i].realm === realm) myRank = i + 1;
    }
    ctx.session.send(NProto.R31904, {
      city_id: cid,
      my_rank: myRank,
      my_realm: realm,
      my_dmg: BigInt(Number(city.role_dmg?.[String(rid)] ?? 0)),
      my_role_num: rows.find((r) => r.realm === realm)?.role_num ?? 0,
      realm_list: rows.map((r) => ({ rank: r.rank, realm: r.realm, dmg: BigInt(r.dmg), role_num: r.role_num })),
    });
  }

  /** `S31905{city_id}` → `R31905`：城池内个人伤害榜（前 50） */
  private onCityRoleRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const city = g.cities[String(cid)] ?? { role_dmg: {} };
    const realm = myRealm(g, player.rid);
    const rid = player.rid;
    const entries = Object.entries(city.role_dmg ?? {})
      .map(([k, v]) => [Number(k), Number(v)] as [number, number])
      .sort((a, b) => b[1] - a[1]);
    const roleList: Record<string, unknown>[] = [];
    for (let i = 0; i < Math.min(50, entries.length); i++) {
      const [rrid, dmg] = entries[i];
      const row = ctx.world.deps.repo.getRole(rrid);
      roleList.push({
        rank: i + 1,
        role_id: BigInt(rrid),
        dmg: BigInt(dmg),
        name: row?.name ?? '',
        realm: g.members[String(rrid)] ?? 0,
        zone_id: ZONE_ID,
      });
    }
    let myRank = 0;
    let myDmg = 0;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i][0] === rid) {
        myRank = i + 1;
        myDmg = entries[i][1];
        break;
      }
    }
    ctx.session.send(NProto.R31905, {
      city_id: cid,
      my_rank: myRank,
      my_role_id: BigInt(rid),
      my_dmg: BigInt(myDmg),
      my_name: player.name,
      my_realm: realm,
      my_zone_id: ZONE_ID,
      role_list: roleList,
    });
  }

  private combat(ctx: GameContext): SiegeCombat | undefined {
    return loadGlobal(ctx.world.deps.repo, ctx.world.now()).cities[String(Number(ctx.data.city_id))]?.combats
      ?.find(c => c.recordId === Number(ctx.data.id));
  }

  /** Stored snapshots stay tied to the battle even after the player changes teams. */
  private onFightDetail(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const combat = this.combat(ctx);
    const replay = combat && ctx.world.deps.repo.getBattleRecord(player.row.zone_id, combat.recordId);
    const foe = (replay?.role_list as Record<string, any>[] | undefined)?.find(role => role.group === 2);
    ctx.session.send(NProto.R31906, {
      city_id: toNum(ctx.data.city_id),
      id: BigInt(toNum(ctx.data.id)),
      record_id: BigInt(combat?.recordId ?? 0),
      role_list: combat ? [{ realm: combat.realm, role_id: BigInt(combat.rid), name: combat.name,
        zone_id: combat.zoneId, fc: BigInt(combat.fc), is_win: combat.won ? 1 : -1,
        hero_list: combat.heroes, pos_list: combat.positions }, ...(foe ? [{
          realm: 0, role_id: 0n, name: foe.name, zone_id: Number(foe.zone_id),
          fc: BigInt(foe.hero_list.reduce((sum: number, h: Record<string, unknown>) => sum + heroFightCapacity(
            ctx.world.deps.data, { ...h, stage: 0 }, ctx.world.deps.data.record('hero_data', 'heroBase', Number(h.base_id))), 0)),
          is_win: combat.won ? -1 : 1,
          hero_list: foe.hero_list.map((h: Record<string, unknown>) => ({ ...h, dragon_vein_status: 0 })),
          pos_list: foe.hero_list.map((h: Record<string, unknown>) => ({ pos: Number(h.pos), id: Number(h.id) })),
        }] : [])] : [],
    });
  }

  /** Native boss-city replay details. */
  private onVideoDetail(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const combat = this.combat(ctx);
    ctx.session.send(NProto.R31907, {
      city_id: toNum(ctx.data.city_id),
      id: BigInt(toNum(ctx.data.id)),
      role_list: combat ? [{ name: combat.name, lev: combat.lev, zone_id: combat.zoneId, realm: combat.realm,
        record_id: BigInt(combat.recordId), dmg: BigInt(combat.dmg), fc: BigInt(combat.fc),
        hero_list: combat.heroes, pos_list: combat.positions }] : [],
    });
  }

  /** `S31908{}` → `R31908`：阵营积分榜（赛季内占领城池得分） */
  private onRealmRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const realm = myRealm(g, player.rid);
    const occupy: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const c of Object.values(g.cities)) {
      if (occupy[Number(c.owner)] !== undefined) occupy[Number(c.owner)] += 1;
    }
    const rows = REALMS.map((r) => ({
      realm: r,
      occupy_num: occupy[r],
      score: g.score[String(r)] ?? 0,
      today_add: g.today_add[String(r)] ?? 0,
      rank: 0,
    })).sort((a, b) => b.score - a.score || b.occupy_num - a.occupy_num || a.realm - b.realm);
    let my = { rank: 0, occupy_num: 0, score: 0, today_add: 0 };
    for (let i = 0; i < rows.length; i++) {
      rows[i].rank = i + 1;
      if (rows[i].realm === realm) my = rows[i];
    }
    ctx.session.send(NProto.R31908, {
      my_rank: my.rank,
      my_realm: realm,
      my_occupy_num: my.occupy_num,
      my_score: my.score,
      my_today_add: my.today_add,
      rank_list: rows.map((r) => ({
        rank: r.rank,
        realm: r.realm,
        occupy_num: r.occupy_num,
        score: r.score,
        today_add: r.today_add,
      })),
    });
  }

  /** `S31909{}` → `R31909`：个人伤害榜（赛季内总伤害，前 50） */
  private onDmgRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const realm = myRealm(g, player.rid);
    const rid = player.rid;
    const entries = Object.entries(g.dmg_rank)
      .map(([k, v]) => [Number(k), Number(v)] as [number, number])
      .sort((a, b) => b[1] - a[1]);
    const roleList: Record<string, unknown>[] = [];
    for (let i = 0; i < Math.min(50, entries.length); i++) {
      const [rrid, dmg] = entries[i];
      const row = ctx.world.deps.repo.getRole(rrid);
      roleList.push({
        rank: i + 1,
        realm: g.members[String(rrid)] ?? 0,
        zone_id: ZONE_ID,
        dmg: BigInt(dmg),
        name: row?.name ?? '',
      });
    }
    let myRank = 0;
    let myDmg = 0;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i][0] === rid) {
        myRank = i + 1;
        myDmg = entries[i][1];
        break;
      }
    }
    ctx.session.send(NProto.R31909, {
      my_rank: myRank,
      my_realm: realm,
      my_zone_id: ZONE_ID,
      my_dmg: BigInt(myDmg),
      my_name: player.name,
      rank_list: roleList,
    });
  }

  /** `S31910{}` → `R31910`：击杀榜，09-24 版已删除，回空 */
  private onKillRank(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    ctx.session.send(NProto.R31910, {
      my_rank: 0,
      my_realm: myRealm(g, player.rid),
      my_zone_id: ZONE_ID,
      my_kill_num: 0,
      my_name: player.name,
      rank_list: [],
    });
  }

  /* ------------------------- 布阵 / 派遣 ------------------------- */

  /**
   * `S31911{list[{type, pos_list[{pos,id}], city_id}]}` → `R31911{res,msg}`。
   * type=41/42/43 按等级解锁；布阵后推 R31927（私服增强，客户端不依赖）。
   */
  private onSaveEmbattle(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const rs = structuredClone(getSiegeSave(player, ctx.world.now()));
    const owned = new Map(getHeroes(player).heroes.map(h => [Number(h.id), h]));
    const lev = player.lev;
    const list = Array.isArray(ctx.data.list) ? (ctx.data.list as Record<string, unknown>[]) : [];
    if (list.length === 0) {
      ctx.session.send(NProto.R31911, { res: 1, msg: '' });
      return;
    }
    const types = new Set<number>();
    let changedFormation = false;
    for (const item of list) {
      const t = toNum(item.type);
      if (!(EMB_TYPES as readonly number[]).includes(t) || types.has(t)) {
        ctx.session.send(NProto.R31911, { res: 0, msg: '队伍类型错误' });
        return;
      }
      types.add(t);
      if (lev < EMB_UNLOCK[t]) {
        ctx.session.send(NProto.R31911, { res: 0, msg: `${EMB_UNLOCK[t]}级解锁该队伍` });
        return;
      }
      const pos: Record<string, number> = {};
      const posList = Array.isArray(item.pos_list) ? (item.pos_list as Record<string, unknown>[]) : [];
      for (const p of posList) {
        const pi = toNum(p.pos);
        const hid = toNum(p.id);
        if (!Number.isInteger(pi) || pi < 1 || pi > MAX_POS || pi in pos || (hid !== 0 && Object.values(pos).includes(hid))) {
          ctx.session.send(NProto.R31911, { res: 0, msg: '站位或武将重复' }); return;
        }
        if (hid && !owned.has(hid)) {
          ctx.session.send(NProto.R31911, { res: 0, msg: '存在未拥有的武将' });
          return;
        }
        if (hid && Number(heroLinkEffective(ctx.world.deps.data,player,owned.get(hid)!).lev) < 100) {
          ctx.session.send(NProto.R31911, { res: 0, msg: '武将达到100级才能上阵' }); return;
        }
        if (hid) pos[String(pi)] = hid;
      }
      if(heroLinkConflict(ctx.world.deps.data,player,Object.values(pos))){ctx.session.send(NProto.R31911,{res:0,msg:'羁绊链接的武将不可同时上阵'});return;}
      const team = rs.emb[String(t)] ?? { city_id: 0, pos: {} };
      if (Object.keys(pos).length > 0 && (Object.keys(team.pos).length !== Object.keys(pos).length ||
          Object.keys(pos).some(key => team.pos[key] !== pos[key]))) changedFormation = true;
      team.pos = pos;
      // Placement is a separate S31914 action; editing cannot move a team around its checks.
      rs.emb[String(t)] = team;
    }
    const assigned = new Set<number>();
    for (const team of Object.values(rs.emb)) {
      for (const hid of Object.values(team.pos)) {
        if (assigned.has(hid)) { ctx.session.send(NProto.R31911, { res: 0, msg: '同一武将不能同时加入多支队伍' }); return; }
        assigned.add(hid);
      }
    }
    if (changedFormation && seasonActive(ctx.world.now())) track(rs, 'embattle');
    try { player.commitMutation(() => {
      for (const type of types) rs.emb[String(type)].snapshot = this.snapshot(ctx, rs.emb[String(type)]);
      player.set('siege', rs); persistGlobal(ctx.world.deps.repo, g);
    }); }
    catch { ctx.session.send(NProto.R31911, { res: 0, msg: '布阵保存失败，请重试' }); return; }
    ctx.session.send(NProto.R31911, { res: 1, msg: '布阵成功' });
    ctx.session.send(NProto.R31927, { is_embattle: 1 });
  }

  /** `S31912{}` → `R31912`：我的攻城队伍列表（三支队伍槽位全量下发） */
  private onEmbattleList(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const teams = teamsOf(ctx.world.deps.data, player, getSiegeSave(player, ctx.world.now()));
    const embattleList = EMB_TYPES.map((t) => {
      const team = teams.get(t);
      return {
        type: t,
        hero_list: team?.heroList ?? [],
        pos_list: team?.posList ?? [],
        fc: team?.fc ?? 0,
        city_id: team?.cityId ?? 0,
        unlock_lev: EMB_UNLOCK[t],
      };
    });
    ctx.session.send(NProto.R31912, { embattle_list: embattleList });
  }

  /** `S31913{type}` → `R31913`：队伍可派遣城池列表（局域网宽松：全部 17 城可选） */
  private onEmbCities(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const realm = myRealm(g, player.rid);
    const t = toNum(ctx.data.type);
    const lst = cityIds(ctx.world.deps.data).filter(cid => cid > 4 || cid === realm).map((cid) => {
      let num = 0;
      for (const r of ctx.world.deps.repo.allRoles()) {
        const raw = ctx.world.deps.repo.loadModule<SiegeRoleSave | null>(r.rid, 'siege', null);
        if (!raw?.emb) continue;
        for (const team of Object.values(raw.emb)) {
          if (Number(team?.city_id ?? 0) === cid && team?.pos && Object.keys(team.pos).length > 0 && (g.members[String(r.rid)] ?? 0) === realm) {
            num += 1;
          }
        }
      }
      return { city_id: cid, emb_num: num, is_flag: Number(g.cities[String(cid)]?.flags?.[String(realm)] ?? 0) };
    });
    const visible = canView(g, player, ctx.world.deps.data);
    ctx.session.send(NProto.R31913, { type: t, can_see: visible ? 1 : 0,
      embattle_city_list: lst.map(row => visible ? row : { ...row, emb_num: 0, is_flag: 0 }) });
  }

  /**
   * `S31914{city_id, type}` → `R31914{res,msg,city_id,type}`。
   *
   * 派遣队伍到城池；非己方城池由共享引擎进行真实战斗，
   * 累积到阵营总伤害与个人伤害榜；阵营总伤害反超 → 立即占领 + 阵营积分 + 军功。
   */
  private onAssign(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const t = toNum(ctx.data.type);
    const failRes = (msg: string): void => {
      ctx.session.send(NProto.R31914, { res: 0, msg, city_id: cid, type: t });
    };

    if (!cityIds(ctx.world.deps.data).includes(cid)) return failRes('城池不存在');
    if (!(EMB_TYPES as readonly number[]).includes(t)) return failRes('队伍类型错误');
    if (!marchOpen(ctx.world.now())) return failRes(seasonActive(ctx.world.now()) ? '夜间休息期不可攻击或迁移，8:00后开放' : '本赛季已结束');
    const lev = player.lev;
    if (lev < EMB_UNLOCK[t]) return failRes(`${EMB_UNLOCK[t]}级解锁该队伍`);
    const realm = myRealm(g, player.rid);
    if (!realm) return failRes('尚未加入阵营');
    if (cid <= 4 && cid !== realm) return failRes('不能派遣到其他阵营的大本营');
    const rs = structuredClone(getSiegeSave(player, ctx.world.now()));
    const teams = teamsOf(ctx.world.deps.data, player, rs);
    const team = teams.get(t);
    if (!team || team.posList.length === 0) return failRes('请先编辑队伍阵容');
    const heroIds = team.posList.map(p => p.id);
    if (heroIds.length !== Object.keys(rs.emb[String(t)].pos).length || new Set(heroIds).size !== heroIds.length
      || team.posList.some(p => !Number.isInteger(p.pos) || p.pos < 1 || p.pos > MAX_POS)
      || team.heroList.some(h => Number(h.lev) < 100)) return failRes('队伍存在无效、未满100级或重复的武将，请重新布阵');
    for (const [type, other] of Object.entries(rs.emb)) {
      if (Number(type) !== t && Object.values(other.pos).some(id => heroIds.includes(id))) return failRes('同一武将不能同时加入多支队伍');
    }
    rs.emb[String(t)].city_id = cid;

    let dmg = 0;
    try {
      rs.emb[String(t)].snapshot ??= this.snapshot(ctx, rs.emb[String(t)]);
      const record = Number(g.cities[String(cid)].owner) !== realm ? this.battle(ctx, rs.emb[String(t)], cid) : undefined;
      player.commitMutation(() => {
        player.set('siege', rs);
        if (record) dmg = this.settleAttack(ctx, g, rs, cid, t, record);
        persistGlobal(ctx.world.deps.repo, g);
      });
    } catch (error) {
      ctx.world.log.error(`攻城结算失败: ${String(error)}`);
      return failRes('攻城保存失败，请重试');
    }
    if (dmg > 0) pushRoleData(ctx.session);
    ctx.session.send(NProto.R31914, { res: 1, msg: dmg ? `攻城成功,造成伤害${dmg}` : '派遣成功', city_id: cid, type: t });
    ctx.session.send(NProto.R31927, { is_embattle: 1 });
    for (const [ridStr, r] of Object.entries(g.members)) {
      const session = ctx.world.getOnline(Number(ridStr));
      if (!session?.player) continue;
      session.send(NProto.R31922, {
        city_list: [cityProto(g, ctx.world.deps.repo, cid,
          canView(g, session.player, ctx.world.deps.data) ? Number(r) : 0)],
      });
    }
  }

  /** Reuse BWXX unit appearances; provisional server balance is keyed by city level. */
  private bossUnitId(cityId: number): number { return 10001 + ((cityId - 5) % 12 + 12) % 12; }

  private snapshot(ctx: GameContext, team: SiegeTeam): NonNullable<SiegeTeam['snapshot']> {
    const player = ctx.session.player!, data = ctx.world.deps.data;
    const owned = new Map(getHeroes(player).heroes.map(h => [Number(h.id), h]));
    const view = teamView(data, owned, { city_id: team.city_id, pos: team.pos }, player);
    return { ...view, haloId: currentHalo(player, data, team.pos)?.id ?? 0,
      artifacts: structuredClone(equippedArtifactsOf(data, player)),
      units: ourUnits(ctx, player, undefined, 1, team.pos).map(unit => {
        const { buffs, combatAttrs, ...saved } = unit;
        return { ...saved, combatAttrs: [...(combatAttrs ?? new Map())] };
      }) };
  }

  private battle(ctx: GameContext, team: SiegeTeam, cityId: number): BattleRecord {
    const balance = ctx.world.deps.data.record<Record<string, number>>('npc_balance_data', 'siege', cityLevel(ctx.world.deps.data, cityId));
    if (!balance || !Number.isInteger(balance.level) || balance.level < 1 || balance.level > 600 ||
      !Number.isInteger(balance.star) || balance.star < 1 || balance.star > 10 ||
      !Number.isInteger(balance.wake_lev) || balance.wake_lev < 0 || balance.wake_lev > 1 ||
      !Number.isFinite(balance.hpPct) || balance.hpPct < 0 || balance.hpPct > 100000 ||
      !Number.isFinite(balance.atkPct) || balance.atkPct < 0 || balance.atkPct > 10000)
      throw new Error('攻城守将数值配置缺失或无效');
    const rows = unitHeroes(ctx.world.deps.data, this.bossUnitId(cityId));
    if (!rows.length) throw new Error('攻城守将配置缺失');
    const foes = enemyUnitsFromBriefs(ctx, rows.map(row => ({
      base_id: Number(row.hero_base_id), lev: balance.level, star: balance.star, wake_lev: balance.wake_lev, pos: Number(row.pos),
      hpPct: balance.hpPct, atkPct: balance.atkPct,
    })));
    const snapshot = team.snapshot!;
    const units = structuredClone(snapshot.units).map(unit => ({ ...unit, buffs: new Map(), combatAttrs: new Map(unit.combatAttrs) }));
    return makeBattleRecord(ctx, ctx.session.player!, { type: 30, stageId: 0, sceneId: 101,
      positions: team.pos, ourUnits: units, ourArtifacts: structuredClone(snapshot.artifacts), ourHaloId: snapshot.haloId,
      foeUnits: foes, foeName: String(cityCfg(ctx.world.deps.data)[String(cityId)]?.city_name ?? '城池守将') });
  }

  /**
   * Persist the replay and award actual applied hero/artifact damage in the caller's transaction.
   */
  private settleAttack(ctx: GameContext, g: SiegeGlobal, rs: SiegeRoleSave, cityId: number, type: number, record: BattleRecord): number {
    const player = ctx.session.player!;
    const realm = myRealm(g, player.rid);
    const city = g.cities[String(cityId)];
    const teams = teamsOf(ctx.world.deps.data, player, rs);
    const team = teams.get(type)!;
    const dmg = [...(record.hero_stat ?? []), ...(record.ga_stat ?? [])]
      .filter(row => Number(row.group) === 1).reduce((sum, row) => sum + Number(row.total_dmg ?? 0), 0);
    if (!Number.isSafeInteger(dmg) || dmg < 0) throw new Error('攻城伤害超出可保存范围');
    const recordId = ctx.world.deps.repo.insertBattleRecord(player.row.zone_id, player.rid, record as unknown as Record<string, unknown>);
    city.combats ??= [];
    city.combats.push({ recordId, rid: player.rid, realm, name: player.name, lev: player.lev,
      zoneId: player.row.zone_id, fc: team.fc, looks: buildLooks(player), heroes: team.heroList,
      positions: team.posList, dmg, won: record.result === 1 });
    if (city.combats.length > 50) city.combats.splice(0, city.combats.length - 50);
    const rid = player.rid;
    city.dmg[String(realm)] = (city.dmg[String(realm)] ?? 0) + dmg;
    city.role_dmg[String(rid)] = (city.role_dmg[String(rid)] ?? 0) + dmg;
    g.dmg_rank[String(rid)] = (g.dmg_rank[String(rid)] ?? 0) + dmg;

    // 军功: 伤害每 1 万换 10 军功（保底 10），喂 19410/战令的获得军功任务
    const exploit = dmg > 0 ? Math.max(10, Math.trunc(dmg / 10000) * 10) : 0;
    addRes(player, RES_ATTR.military_exploit, exploit);
    track(rs, 'combat');
    trackDmg(rs, dmg);

    // 占领判定: 总伤害最高阵营
    let topRealm = 0;
    let topDmg = 0;
    for (const [r, d] of Object.entries(city.dmg)) {
      if (Number(d) > topDmg) {
        topDmg = Number(d);
        topRealm = Number(r);
      }
    }
    if (topDmg > 0 && topRealm !== Number(city.owner)) {
      city.owner = topRealm;
      city.occupy_time = ctx.world.now();
      const pts = CITY_SCORE[cityType(ctx.world.deps.data, cityId)] ?? 20;
      g.score[String(topRealm)] = (g.score[String(topRealm)] ?? 0) + pts;
      g.today_add[String(topRealm)] = (g.today_add[String(topRealm)] ?? 0) + pts;
      if (topRealm === realm) track(rs, 'occupy', cityLevel(ctx.world.deps.data, cityId));
    }

    return dmg;
  }

  /* ------------------------- 城内玩家 / 指挥者 ------------------------- */

  /** `S31916{city_id}` → `R31916`：城内玩家列表（同战场可见） */
  private onCityRoles(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const realm = myRealm(g, player.rid);
    const command = commandOf(g, realm);
    const visible = canView(g, player, ctx.world.deps.data) && (cid > 4 || cid === realm);
    const roleList: CityRoleBrief[] = [];
    for (const r of visible ? ctx.world.deps.repo.allRoles(player.row.zone_id) : []) {
      if (myRealm(g, r.rid) !== realm || r.zone_id !== player.row.zone_id) continue;
      const subject = ctx.world.getOnline(r.rid)?.player ?? new Player(ctx.world.deps.repo, r, () => ctx.world.now());
      const raw = subject.peek<SiegeRoleSave>('siege') ?? ctx.world.deps.repo.loadModule<SiegeRoleSave | null>(r.rid, 'siege', null);
      const emb = raw?.emb;
      if (!emb) continue;
      let fc = 0;
      const owned = new Map<number, HeroEntity>();
      for (const h of ctx.world.deps.repo.loadModule<{ heroes?: HeroEntity[] } | null>(r.rid, 'hero', null)?.heroes ?? []) {
        if (h && h.id) owned.set(Number(h.id), h);
      }
      for (const team of Object.values(emb)) {
        if (Number(team?.city_id ?? 0) === cid && team?.pos && Object.keys(team.pos).length > 0) {
          fc = teamView(ctx.world.deps.data, owned, team, subject).fc;
          break;
        }
      }
      if (fc > 0) {
        roleList.push({ id: r.rid, name: r.name, lev: r.lev, zone_id: r.zone_id, fc: Math.min(4294967295, fc), looks: buildLooks(subject) });
      }
    }
    ctx.session.send(NProto.R31916, {
      city_id: cid,
      role_list: roleList,
      can_see: visible ? 1 : 0,
      min_lev: command.min_lev,
      min_fc: command.min_fc,
    });
  }

  /** `S31917{}` → `R31917`：派遣门槛回读 */
  private onLimitQuery(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const command = commandOf(g, myRealm(g, player.rid));
    ctx.session.send(NProto.R31917, { min_lev: command.min_lev, min_fc: command.min_fc });
  }

  /** `S31918{min_lev, min_fc}` → `R31918`：指挥者设置本阵营公告/部署查看门槛 */
  private onLimitSet(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    if (!isLeader(g, player.rid)) {
      ctx.session.send(NProto.R31918, { res: 0, msg: '只有指挥官可以设置' });
      return;
    }
    const lev = Number(ctx.data.min_lev), fc = Number(ctx.data.min_fc);
    if (!Number.isSafeInteger(lev) || lev < 0 || lev > 32767 || !Number.isSafeInteger(fc) || fc < 0) {
      ctx.session.send(NProto.R31918, { res: 0, msg: '查看条件无效' }); return;
    }
    const command = commandOf(g, myRealm(g, player.rid));
    command.min_lev = lev; command.min_fc = fc;
    if (!this.commitReward(ctx, NProto.R31918, () => persistGlobal(ctx.world.deps.repo, g))) return;
    ctx.session.send(NProto.R31918, { res: 1, msg: '设置成功' });
  }

  /** `S31919{city_id, flag}` → `R31919`：指挥者标记城池 + R31924 通知同阵营在线成员 */
  private onFlag(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const flag = toNum(ctx.data.flag, -1);
    if (!cityIds(ctx.world.deps.data).includes(cid)) {
      ctx.session.send(NProto.R31919, { res: 0, msg: '城池不存在', city_id: cid, flag });
      return;
    }
    if (!isLeader(g, player.rid)) {
      ctx.session.send(NProto.R31919, { res: 0, msg: '只有指挥官可以标记', city_id: cid, flag });
      return;
    }
    if (flag !== 0 && flag !== 1) {
      ctx.session.send(NProto.R31919, { res: 0, msg: '标记无效', city_id: cid, flag: 0 }); return;
    }
    const realm = myRealm(g, player.rid);
    g.cities[String(cid)].flags[String(realm)] = flag;
    if (!this.commitReward(ctx, NProto.R31919, () => persistGlobal(ctx.world.deps.repo, g), { city_id: cid, flag })) return;
    ctx.session.send(NProto.R31919, { res: 1, msg: '', city_id: cid, flag });
    const cfg = cityCfg(ctx.world.deps.data)[String(cid)];
    const cityName = String(cfg?.city_name ?? cid);
    const notice = `指挥官${flag ? '标记' : '取消标记'}了【${cityName}】,请盟友留意!`;
    for (const [ridStr, r] of Object.entries(g.members)) {
      if (Number(r) === realm) {
        const session = ctx.world.getOnline(Number(ridStr));
        if (session?.player && canView(g, session.player, ctx.world.deps.data)) session.send(NProto.R31924, { city_id: cid, notice_msg: notice });
      }
    }
  }

  /** `S31921{annoucement}` → `R31921`：指挥者修改攻城公告（最长 200 字） */
  private onAnnouncement(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const text = String(ctx.data.annoucement ?? '').slice(0, 200);
    const realm = myRealm(g, player.rid), command = commandOf(g, realm);
    if (!isLeader(g, player.rid)) {
      ctx.session.send(NProto.R31921, { res: 0, msg: '只有指挥官可以修改公告', annoucement: '' });
      return;
    }
    command.announcement = text;
    if (!this.commitReward(ctx, NProto.R31921, () => persistGlobal(ctx.world.deps.repo, g), { annoucement: '' })) return;
    ctx.session.send(NProto.R31921, { res: 1, msg: '', annoucement: text });
    for (const [rid, memberRealm] of Object.entries(g.members)) {
      const session = ctx.world.getOnline(Number(rid));
      if (memberRealm === realm && Number(rid) !== player.rid && session?.player && canView(g, session.player, ctx.world.deps.data)) {
        session.send(NProto.R31921, { res: 1, msg: '', annoucement: text });
      }
    }
  }

  /* ------------------------- 队伍查询 ------------------------- */

  /** `S31923{city_id}` → `R31923`：我在某城的队伍阵容 */
  private onMyTeamAtCity(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const cid = toNum(ctx.data.city_id);
    const teams = teamsOf(ctx.world.deps.data, player, getSiegeSave(player, ctx.world.now()));
    const team = [...teams.values()].find((t) => t.cityId === cid);
    ctx.session.send(NProto.R31923, {
      city_id: cid,
      hero_list: team?.heroList ?? [],
      pos_list: team?.posList ?? [],
    });
  }

  /** `S31925{}` → `R31925`：我的攻城队伍列表（选队进攻，只含有阵容的） */
  private onMyTeams(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const teams = teamsOf(ctx.world.deps.data, player, getSiegeSave(player, ctx.world.now()));
    const lst = [...teams.entries()]
      .filter(([, t]) => t.posList.length > 0)
      .sort((a, b) => a[0] - b[0])
      .map(([ty, t]) => ({ city_id: t.cityId, type: ty, fc: t.fc }));
    ctx.session.send(NProto.R31925, { city_emb_lists: lst });
  }

  /* ------------------------- 结算领奖 ------------------------- */

  /** Snapshot before defaults or rollover; only successful writes may publish or persist. */
  private orderRequest(ctx:GameContext,handler:(ctx:GameContext)=>unknown):void{
    const player=ctx.session.player;if(!player)return;
    const readOnly=ctx.cmd===31881||ctx.cmd===31882,session=Object.create(ctx.session);
    try{
      assertSiegeOrderState(ctx);
      if(readOnly){session.player=previewPlayer(player);handler({...ctx,session});return;}
      if(player.lev<OPEN_LEV)throw new SiegeOrderStateError('80级开启霸业战令');
      if(!seasonActive(ctx.world.now()))throw new SiegeOrderStateError('本期霸业战令已结束');
      if(ctx.cmd===31886)assertEconomicState(ctx,['wallet']);
      else if(ctx.cmd===31889)assertEconomicState(ctx,['wallet','bag']);
      session.send=(cmd:number,payload:Record<string,unknown>)=>{
        const copy=structuredClone(payload);
        if(cmd===ctx.cmd&&copy.res===0)throw new SiegeOrderRejection(copy);
        player.afterCommit(()=>ctx.session.send(cmd,copy));
      };
      const transactional={...ctx,session};this.orderMutations.add(transactional);
      try{player.commitMutation(()=>{
        handler(transactional);
        if([31886,31887,31888,31890,31891,31892].includes(ctx.cmd)){
          // The native success handlers only show errors. Refresh claims before the level event rebuilds rows.
          this.onOrderTasks(transactional);this.onOrderInfo(transactional);
        }
      });}
      finally{this.orderMutations.delete(transactional);}
    }catch(error){
      if(error instanceof SiegeOrderRejection){ctx.session.send(ctx.cmd,error.payload);return;}
      ctx.world.log.error('霸业战令请求失败: '+String(error));
      if(readOnly){
        ctx.session.send(ctx.cmd,ctx.cmd===31881?{id:0,start_time:0,end_time:0,status:0,lev:0,exp:0,is_adv:0,is_reward_week:0,week_end_time:0,daily_end_time:0,lev_award_list:[]}
          :{id:0,status:0,lev:0,is_adv:0,lev_award:[],week_tasks:[],month_tasks:[],daily_tasks:[]});return;
      }
      const key=ctx.cmd===31886?'num':ctx.cmd===31889?'lev':ctx.cmd>=31890?'id':undefined;
      const value=key?ctx.data[key]:0,max=key==='num'?65535:key==='lev'?32767:2147483647;
      ctx.session.send(ctx.cmd,{res:0,msg:error instanceof SiegeOrderStateError?error.message:'战令保存失败，请重试',
        ...(key?{[key]:Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=max?value:0}:{})});
    }
  }

  private commitReward(ctx: GameContext, cmd: number, action: () => void, fields: Record<string, unknown> = {}): boolean {
    if(this.orderMutations.has(ctx)){action();return true;}
    try { ctx.session.player!.commitMutation(action); return true; }
    catch {
      ctx.session.send(cmd, { res: 0, msg: '奖励保存失败，请重试', ...fields });
      return false;
    }
  }

  /**
   * `S31928{}` → `R31928{res,msg}`：领取结算奖励。
   *
   * 每月 8/16/25 号 24:00 结算快照，按阵营积分排名（rank_type=1）与个人伤害排名
   * （rank_type=2）取 `kf_city_data.rankInfo` 奖励，每期只能领一次。
   */
  private onSettleReward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const g = loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const rid = player.rid;
    const snap = [...g.settled].reverse().find((x) => canClaimSnapshot(g, x, rid));
    if (!snap) {
      ctx.session.send(NProto.R31928, { res: 0, msg: '暂无可领取的结算奖励' });
      return;
    }
    const realm = rewardRealm(g, snap, rid);
    const myDmg = snap.dmg_rank.find(([rrid]) => rrid === rid)?.[1] ?? 0;
    const realmScore = snap.score_rank.find(([r]) => r === realm)?.[1] ?? 0;
    if (!realm || (!myDmg && !realmScore)) {
      ctx.session.send(NProto.R31928, { res: 0, msg: '上赛季未参与攻城,无奖励' });
      return;
    }
    const got: { items: { base_id: number; num: number }[]; assets: { label: string; num: number }[] } = { items: [], assets: [] };
    const realmRank = snap.score_rank.findIndex(([r]) => r === realm) + 1;
    if (!this.commitReward(ctx, NProto.R31928, () => {
      if (realmRank > 0 && realmScore > 0) {
        for (const row of rankAwards(ctx.world.deps.data, realmRank, 1)) {
          const r = grantByDesc(player, row.award);
          got.items.push(...r.items);
          got.assets.push(...r.assets);
        }
      }
      if (myDmg > 0) {
        const dmgRank = snap.dmg_rank.findIndex(([rrid]) => rrid === rid) + 1;
        for (const row of rankAwards(ctx.world.deps.data, dmgRank, 2)) {
          const r = grantByDesc(player, row.award);
          got.items.push(...r.items);
          got.assets.push(...r.assets);
        }
      }
      snap.claimed.push(rid);
      persistGlobal(ctx.world.deps.repo, g);
    })) return;
    pushGainPopup(ctx.session, got);
    ctx.session.send(NProto.R31928, { res: 1, msg: '结算奖励领取成功' });
  }

  /* ------------------------- 霸业之证（战令） ------------------------- */

  /** 战令任务视图（Python `_order_task_view`/`_order_views`） */
  private orderTaskView(
    o: SiegeOrderSave,
    cfgList: OrderTaskRow[],
    progress: Record<string, number>,
    claimed: number[]
  ): { id: number; value: number; target_value: number; status: number; row: OrderTaskRow }[] {
    return cfgList.map((row) => {
      const tid = toNum(row.task_id);
      const target = toNum(row.value, 1);
      const val = Math.min(progress[String(row.type ?? '')] ?? 0, target);
      const status = claimed.includes(tid) ? ST_GAIN : val >= target ? ST_FINISH : ST_DOING;
      return { id: tid, value: val, target_value: target, status, row };
    });
  }

  private stripTasks(views: { id: number; value: number; target_value: number; status: number }[]): Record<string, unknown>[] {
    return views.map((t) => ({ id: t.id, value: t.value, target_value: t.target_value, status: t.status }));
  }

  /**
   * `S31881{}` → `R31881`：霸业之证信息（id/lev/exp + 服务端生成的 50 级等级奖励表）。
   * `exp` 字段是 uint16 —— 上限被 `addOrderExp` 收敛在 1000 以内，不会溢出。
   */
  private onOrderInfo(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;

    const o = getSiegeSave(player, ctx.world.now()).order;
    const now = ctx.world.now();
    const lt = siegeCalendar(now);
    const start = day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, 1);
    const end = day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, 26);
    const weekEnd = Math.min(end, day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, Math.floor((lt.getUTCDate() - 1) / 5) * 5 + 6));
    const dailyEnd = day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, lt.getUTCDate()) + 86400;
    ctx.session.send(NProto.R31881, {
      id: ORDER_ID,
      start_time: start,
      end_time: end,
      status: player.lev>=OPEN_LEV&&seasonActive(ctx.world.now())?1:0,
      lev: o.lev,
      exp: o.exp,
      is_adv: o.is_adv,
      is_reward_week: o.reward_week ?? 0,
      week_end_time: weekEnd,
      daily_end_time: dailyEnd,
      lev_award_list: Array.from({ length: ORDER_MAX_LEV }, (_, i) => levAward(i + 1)),
    });
  }

  /** `S31882{}` → `R31882`：霸业之证任务（每日/5日/赛季 + 等级领取状态） */
  private onOrderTasks(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;

    const o = getSiegeSave(player, ctx.world.now()).order;
    const cfg = orderCfg(ctx.world.deps.data);
    const levAwardRows = Array.from({ length: ORDER_MAX_LEV }, (_, i) => i + 1)
      .filter((l) => l <= o.lev)
      .map((l) => ({
        lev: l,
        is_reward: o.claimed_lev.includes(l) ? 1 : 0,
        is_adv_reward: o.claimed_adv.includes(l) ? 1 : 0,
      }));
    ctx.session.send(NProto.R31882, {
      id: ORDER_ID,
      status: player.lev>=OPEN_LEV&&seasonActive(ctx.world.now())?1:0,
      lev: o.lev,
      is_adv: o.is_adv,
      lev_award: levAwardRows,
      week_tasks: this.stripTasks(this.orderTaskView(o, cfg.week, o.week, o.claimed_week)),
      month_tasks: this.stripTasks(this.orderTaskView(o, cfg.month, o.month, o.claimed_month)),
      daily_tasks: this.stripTasks(this.orderTaskView(o, cfg.daily, o.daily, o.claimed_daily)),
    });
  }

  /** `S31886{num}` → `R31886{res,msg,num}`：元宝购买战令等级（600 元宝/级） */
  private onOrderBuyLev(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const o = getSiegeSave(player, ctx.world.now()).order;
    let num = Math.max(0, toNum(ctx.data.num));
    if (!Number.isSafeInteger(num) || num <= 0 || o.lev >= ORDER_MAX_LEV) {
      ctx.session.send(NProto.R31886, { res: 0, msg: '无法购买', num });
      return;
    }
    num = Math.min(num, ORDER_MAX_LEV - o.lev);
    const cost = num * ORDER_LEV_PRICE;
    if (getRes(player, RES_ATTR.gold) < cost) {
      ctx.session.send(NProto.R31886, { res: 0, msg: '元宝不足', num });
      return;
    }
    if (!this.commitReward(ctx, NProto.R31886, () => {
      if (!costRes(player, RES_ATTR.gold, cost)) throw new Error('元宝不足');
      o.lev += num;
      player.markDirty('siege');
    }, { num })) return;
    ctx.session.send(NProto.R31886, { res: 1, msg: '', num });
  }

  /** `S31887{}` → `R31887{res,msg}`：领取每周霸业经验（siege_order_data['2'].week_exp） */
  private onOrderWeekReward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const o = getSiegeSave(player, ctx.world.now()).order;
    if (o.reward_week) {
      ctx.session.send(NProto.R31887, { res: 0, msg: '本周已领取' });
      return;
    }
    const exp = toNum(orderCfg(ctx.world.deps.data).act?.week_exp);
    if (!this.commitReward(ctx, NProto.R31887, () => {
      if (exp > 0) addOrderExp(o, exp);
      o.reward_week = 1;
      player.markDirty('siege');
    })) return;
    ctx.session.send(NProto.R31887, { res: 1, msg: '' });
  }

  /** 战令任务领奖公共体（31890/31891/31892 → Python `_do_claim_task`） */
  private claimTask(ctx: GameContext, group: 'daily' | 'week' | 'month'): void {
    const player = ctx.session.player;
    if (!player) return;

    const rs = getSiegeSave(player, ctx.world.now());
    const o = rs.order;
    const cfg = orderCfg(ctx.world.deps.data);
    const pick = () => {
      const rows = group === 'daily' ? cfg.daily : group === 'week' ? cfg.week : cfg.month;
      const progress = group === 'daily' ? o.daily : group === 'week' ? o.week : o.month;
      const claimed = group === 'daily' ? o.claimed_daily : group === 'week' ? o.claimed_week : o.claimed_month;
      return this.orderTaskView(o, rows, progress, claimed);
    };
    const respCmd = group === 'daily' ? NProto.R31890 : group === 'week' ? NProto.R31891 : NProto.R31892;
    const pushCmd = group === 'daily' ? NProto.R31893 : group === 'week' ? NProto.R31884 : NProto.R31885;
    const tid = toNum(ctx.data.id);
    const task = pick().find((t) => t.id === tid);
    if (!task) {
      ctx.session.send(respCmd, { res: 0, msg: '任务不存在', id: tid });
      return;
    }
    if (task.status === ST_GAIN) {
      ctx.session.send(respCmd, { res: 0, msg: '奖励已领取', id: tid });
      return;
    }
    if (task.status !== ST_FINISH) {
      ctx.session.send(respCmd, { res: 0, msg: '任务未完成', id: tid });
      return;
    }
    const exp = toNum(task.row.award);
    if (!this.commitReward(ctx, respCmd, () => {
      addOrderExp(o, exp);
      (group === 'daily' ? o.claimed_daily : group === 'week' ? o.claimed_week : o.claimed_month).push(tid);
      player.markDirty('siege');
    }, { id: tid })) return;
    ctx.session.send(respCmd, { res: 1, msg: '', id: tid });
    // 客户端增量刷新: R31893 日 / R31884 周 / R31885 月
    ctx.session.send(pushCmd, { [`${group}_tasks`]: this.stripTasks(pick()) });
  }

  /** `S31889{lev}` → `R31889`：领取战令等级奖励（普通档；is_adv=1 时连同进阶档）+ R31883 */
  private onOrderLevAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;

    const o = getSiegeSave(player, ctx.world.now()).order;
    const lev = toNum(ctx.data.lev);
    if (!Number.isSafeInteger(lev) || lev < 1 || lev > ORDER_MAX_LEV || lev > o.lev) {
      ctx.session.send(NProto.R31889, { res: 0, msg: '等级未达到', lev });
      return;
    }
    const awards: { base_id: number; quantity: number }[] = [];
    if (!o.claimed_lev.includes(lev)) {
      awards.push(...(levAward(lev).award as { base_id: number; quantity: number }[]));
    }
    if (o.is_adv && !o.claimed_adv.includes(lev)) {
      awards.push(...(levAward(lev).award2 as { base_id: number; quantity: number }[]));
    }
    if (awards.length === 0) {
      ctx.session.send(NProto.R31889, { res: 0, msg: '奖励已领取', lev });
      return;
    }
    if (!this.commitReward(ctx, NProto.R31889, () => {
      grantAwardList(player, awards);
      if (!o.claimed_lev.includes(lev)) o.claimed_lev.push(lev);
      if (o.is_adv && !o.claimed_adv.includes(lev)) o.claimed_adv.push(lev);
      player.markDirty('siege');
    }, { lev })) return;
    ctx.session.send(NProto.R31889, { res: 1, msg: '', lev });
    // R31883 刷新等级奖励领取状态
    ctx.session.send(NProto.R31883, {
      lev_award: Array.from({ length: ORDER_MAX_LEV }, (_, i) => i + 1)
        .filter((l) => l <= o.lev)
        .map((l) => ({
          lev: l,
          is_reward: o.claimed_lev.includes(l) ? 1 : 0,
          is_adv_reward: o.claimed_adv.includes(l) ? 1 : 0,
        })),
    });
  }

  /** `S31888{}` → `R31888`：一键领取所有可领的战令任务经验（私服扩展） */
  private onOrderClaimAll(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;

    const o = getSiegeSave(player, ctx.world.now()).order;
    const cfg = orderCfg(ctx.world.deps.data);
    let total = 0;
    const pending: { claimed: number[]; id: number }[] = [];
    const groups: [OrderTaskRow[], Record<string, number>, number[]][] = [
      [cfg.daily, o.daily, o.claimed_daily],
      [cfg.week, o.week, o.claimed_week],
      [cfg.month, o.month, o.claimed_month],
    ];
    for (const [rows, progress, claimed] of groups) {
      for (const t of this.orderTaskView(o, rows, progress, claimed)) {
        if (t.status === ST_FINISH) {
          total += toNum(t.row.award);
          pending.push({ claimed, id: t.id });
        }
      }
    }
    if (total <= 0) {
      ctx.session.send(NProto.R31888, { res: 0, msg: '没有可领取的奖励' });
      return;
    }
    if (!this.commitReward(ctx, NProto.R31888, () => {
      for (const task of pending) task.claimed.push(task.id);
      addOrderExp(o, total);
      player.markDirty('siege');
    })) return;
    ctx.session.send(NProto.R31888, { res: 1, msg: `领取成功,霸业经验+${total}` });
  }

  /* ------------------------- 19410 攻城活跃任务 ------------------------- */

  /** 活跃任务面板视图（Python `_act_view`） */
  private actView(rs: SiegeRoleSave): {
    taskList: Record<string, unknown>[];
    finishNum: number;
    progressList: Record<string, unknown>[];
  } {
    const act = rs.act;
    const taskList = ACT_TASKS.map((t) => {
      const prog = Math.min(act.p[t.key] ?? 0, t.max);
      const status = act.claimed.includes(t.id) ? ST_GAIN : prog >= t.max ? ST_FINISH : ST_DOING;
      return {
        id: t.id,
        name: t.name,
        progress: prog,
        max_progress: t.max,
        status,
        award: t.award,
        link: TASK_LINK,
      };
    });
    const finishNum = act.claimed.length;
    const progressList = ACT_BOXES.map((box) => {
      const status = act.boxes.includes(box.num) ? ST_GAIN : finishNum >= box.num ? ST_FINISH : ST_DOING;
      return { num: box.num, status, award: box.award };
    });
    return { taskList, finishNum, progressList };
  }

  /** `S19410{activity_id}` → `R19410`：攻城活跃任务面板（activity_id=5401） */
  private onActivity(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const actId = toNum(ctx.data.activity_id);
    if (actId !== ACTIVITY_ID) return;
    const now = ctx.world.now();
    const lt = siegeCalendar(now);
    const start = day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, 1);
    const end = day0(lt.getUTCFullYear(), lt.getUTCMonth() + 1, 26);
    const { taskList, finishNum, progressList } = this.actView(getSiegeSave(player, ctx.world.now()));
    ctx.session.send(NProto.R19410, {
      activity_id: actId,
      unique_id: 1,
      start_time: start,
      end_time: end,
      status: 1,
      entrance: 0,
      task_list: taskList,
      finish_num: finishNum,
      finish_num_max: ACT_TASKS.length,
      progress_list: progressList,
    });
  }

  /** `S19412{id}` → `R19412`：领取活跃任务奖励 + R19411/R19414 刷新 */
  private onActivityClaim(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const tid = toNum(ctx.data.id);
    const task = ACT_TASKS.find((t) => t.id === tid);
    if (!task) {
      ctx.session.send(NProto.R19412, { res: 0, msg: '任务不存在', id: tid });
      return;
    }
    const act = getSiegeSave(player, ctx.world.now()).act;
    if (act.claimed.includes(tid)) {
      ctx.session.send(NProto.R19412, { res: 0, msg: '奖励已领取', id: tid });
      return;
    }
    const prog = act.p[task.key] ?? 0;
    if (prog < task.max) {
      ctx.session.send(NProto.R19412, { res: 0, msg: '任务未完成', id: tid });
      return;
    }
    if (!this.commitReward(ctx, NProto.R19412, () => {
      grantAwardList(player, task.award);
      act.claimed.push(tid);
      player.markDirty('siege');
    }, { id: tid })) return;
    ctx.session.send(NProto.R19412, { res: 1, msg: '', id: tid });
    // R19411 任务状态刷新 + R19414 宝箱进度刷新
    ctx.session.send(NProto.R19411, { id: tid, progress: Math.min(prog, task.max), status: ST_GAIN });
    const { finishNum, progressList } = this.actView(getSiegeSave(player, ctx.world.now()));
    ctx.session.send(NProto.R19414, { finish_num: finishNum, finish_num_max: ACT_TASKS.length, progress_list: progressList });
  }

  /** `S19413{reward_num}` → `R19413`：领取活跃宝箱（完成 N 个任务） */
  private onActivityBox(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    loadGlobal(ctx.world.deps.repo, ctx.world.now());
    const num = toNum(ctx.data.reward_num);
    const box = ACT_BOXES.find((b) => b.num === num);
    if (!box) {
      ctx.session.send(NProto.R19413, { res: 0, msg: '宝箱不存在', reward_num: num });
      return;
    }
    const act = getSiegeSave(player, ctx.world.now()).act;
    if (act.boxes.includes(num)) {
      ctx.session.send(NProto.R19413, { res: 0, msg: '宝箱已领取', reward_num: num });
      return;
    }
    if (act.claimed.length < num) {
      ctx.session.send(NProto.R19413, { res: 0, msg: '完成任务数不足', reward_num: num });
      return;
    }
    if (!this.commitReward(ctx, NProto.R19413, () => {
      grantAwardList(player, box.award);
      act.boxes.push(num);
      player.markDirty('siege');
    }, { reward_num: num })) return;
    ctx.session.send(NProto.R19413, { res: 1, msg: '', reward_num: num });
  }
}
