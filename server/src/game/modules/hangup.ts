/**
 * 主线关卡 / 挂机系统（协议段 141xx）。
 *
 *   14101 S{}          -> R{cur_id, reward_ids[], last_time, max_minute, left_free_count,
 *                            left_buy_count, is_active, next_cost, chapter_ids[], need_to_active,
 *                            pass_all, is_activity_open, reward_all, his_ext_id, show_new_task}
 *   14102 S{}          -> R{res,msg,next_id,pass_all}      推关（打赢当前关后推进）
 *   14103 S{}          -> R{res,msg,last_time}             领取挂机收益
 *   14104 S{id}        -> R{res,msg,id,reward_all}         领取挂机里程碑奖励
 *   14105 S{}          -> R{res,msg,left_free_count,left_buy_count,next_cost}  快速战斗
 *   14108 S{chapter_id}-> R{res,msg,chapter_id,next_id}    切换章节
 *   14120 S{}          -> R{end_time, task_list[]}         挂机成长任务
 *   14122 S{id}        -> R{res,msg,id}                    领取成长任务奖励
 *
 * 配置来源（真实表结构已核对）:
 *   main_guard_data.stageData[stageId] = {name, chapter, lev_limit, reward{描述符}, show_reward,
 *                                         pm_role_exp, pm_hero_exp, pm_coin, pm_info, mon_dmg, ...}
 *   main_guard_data.chapterData[chapterId] = {name, scene, list, adj_point, ...}
 *   共 601 关 / 60 章。pm_* 就是「每分钟」的挂机收益。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { previewPlayer } from '../services/previewPlayer.ts';
import type { BagSave } from './initialSave.ts';
import type { Session } from '../session.ts';
import { grantByDesc, parseDescriptors, pushNotice, pushGainPopup } from '../services/rewards.ts';
import { addRes, costRes, getRes } from '../services/wallet.ts';
import { RES_ATTR, resourceLabelOfItem, labelToAttr } from '../services/attrs.ts';
import { grantRoleExp, pushRoleData } from './role.ts';
import { BagModule, StorageType } from './bag.ts';
import { makeBattleRecord } from '../services/battle.ts';
/** ★ 日常任务进度上报（任务 5「快速作战」） */
import { dailyTaskProgress, DAILY_TASK } from './dailyTask.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
/**
 * ★★ 游历值封顶 —— 挂机是游历值的主要来源，**必须走封顶版**。
 *   客户端 `TravelConst.MAX_TRAVEL_VALUE = 22000`，游历面板的环形进度条
 *   拿它当分母画弧（`360 * travel / 22000`），超过就会画出 >360° 的弧 → 乱屏。
 *   详见 `travel.ts` 的 `addTravelCapped` 注释。
 */
import { addTravelCapped } from './travel.ts';
/** 客户端错误码推送（R12199，MIGRATE-3.1）：失败回包保留 {res:0,msg} 不动，另推表内错误码弹文案 */
import { sendLevelShort, sendCountShort, sendCurrencyShort } from './error.ts';
import { getRechargeSave, PRIVILEGE } from './recharge.ts';
import { recordQuickBattle, settleQuickActivity } from '../services/quickActivity.ts';
/**
 * ★★★ 2026-10-29 **从 DSH 分支合流**：挂机时长上限与收益倍率都要**按 VIP 算**。
 *
 * 本文件原来写死 `MAX_MINUTE = 720`（12 小时）、收益也**没乘 VIP 倍率** ✗
 * 用户实测：「这个挂机时间怎么又变回 12 了，**大将军的不是 34 小时吗**」
 * （VIP13 = 大将军，`vip_data#2.type = onhook_duration` = **34 小时**）
 */
import { vipOnhookMinutes, vipOnhookRate } from '../services/vip.ts';

/** 挂机 / 主线存档 */
export interface HangupSave {
  /** 当前待挑战的主线关卡 id */
  cur_id: number;
  /** 本次挂机开始时间（秒） */
  last_time: number;
  /** 已领取的挂机里程碑奖励 id */
  reward_ids: number[];
  /** 今日已用免费快速战斗次数 */
  free_used: number;
  /** 今日已购买快速战斗次数 */
  buy_used: number;
  /** Shanghai calendar day of the most recent quick battle. */
  fast_day?: string;
  /** 累计通关数（仅服务端统计用；下发给客户端的 pass_all 是布尔值，见 allCleared） */
  passCount: number;
  /** Legacy marker; historical rewards are not retroactively reissued. */
  exp_paid_id?: number;
  /** Most recent accepted challenge; persisted with its result and progression. */
  last_record_id?: number;
  /** Last settled banner stage, separate from ordinary milestone reward_ids. */
  his_ext_id?: number;
  /** Frozen old ordinary claims: before split delivery, those also paid reward_2. An empty array means migrated. */
  ext_legacy_ids?: number[];
}

export function getHangup(player: Player): HangupSave {
  return player.get<HangupSave>('hangup', () => ({
    cur_id: 1,
    last_time: Math.floor(Date.now() / 1000),
    reward_ids: [],
    free_used: 0,
    buy_used: 0,
    passCount: 0,
  }));
}

/** 是否已通关全部主线关卡（客户端 pass_all 字段的语义） */
function allCleared(save: HangupSave): boolean {
  return save.cur_id > MAX_STAGE;
}

/**
 * ⚠️ **`MAX_MINUTE` 已废弃**（2026-10-29）—— 保留只为说明"VIP0 的基准是 12 小时"。
 *
 * **不要再拿它当上限** ✗ —— 实际上限必须按 VIP 算：
 * `services/vip.ts: vipOnhookMinutes(data, vip_lev)`
 * （`vip_data#2.type = onhook_duration`：**0 档 12 小时 → 13 档 34 小时**）。
 *
 * 用户实测：「这个挂机时间怎么又变回 12 了，**大将军的不是 34 小时吗**」
 * （VIP13 = 大将军 ⇒ 34 小时）
 */
const MAX_MINUTE = 720; // 仅作 VIP0 基准的说明；**上限一律走 vipOnhookMinutes()**
const FREE_FAST_COUNT = 1;
const MAX_STAGE = 601;
const FAST_BATTLE_MINUTES = 120;
const BUY_FAST_LIMIT = 20;

function fastDay(now: number): string {
  return new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
}

function fastUsage(save: HangupSave, now: number): { free: number; buy: number } {
  // Preserve legacy usage on its first dated request; subsequent days reset at Shanghai midnight.
  return save.fast_day && save.fast_day < fastDay(now)
    ? { free: 0, buy: 0 } : { free: save.free_used, buy: save.buy_used };
}

function fastQuota(ctx: GameContext): { free: number; active: boolean } {
  const expiry = Number(getRechargeSave(ctx.session.player!).privilege[String(PRIVILEGE.fastBattle)] ?? 0);
  const active = expiry === -1 || expiry > ctx.world.now();
  return { free: active ? 3 : FREE_FAST_COUNT, active };
}

interface StageRow {
  name?: string;
  chapter?: number;
  lev_limit?: number;
  reward?: unknown;
  pm_role_exp?: number;
  pm_hero_exp?: number;
  pm_coin?: number;
  pm_info?: number;
}

type MilestoneRow = Record<string, unknown>;
function bannerRows(ctx: GameContext): MilestoneRow[] {
  return ctx.world.deps.data.records<MilestoneRow>('main_guard_data', 'bossAwardData')
    .filter(row => row.show_sign === 1 && Number.isSafeInteger(row.stage_id) && Number(row.stage_id) > 0 && Number(row.stage_id) <= MAX_STAGE)
    .sort((a, b) => Number(a.stage_id) - Number(b.stage_id));
}
function freezeLegacyBanners(save: HangupSave, rows: MilestoneRow[]): void {
  save.ext_legacy_ids ??= rows.filter(row => save.reward_ids.includes(Number(row.stage_id))).map(row => Number(row.stage_id));
}
function bannerMarker(save: HangupSave, rows: MilestoneRow[]): number {
  let marker = Number.isSafeInteger(save.his_ext_id) && Number(save.his_ext_id) >= 0 ? Number(save.his_ext_id) : 0;
  const legacy = save.ext_legacy_ids ?? save.reward_ids;
  for (const row of rows) {
    const stage = Number(row.stage_id);
    if (stage <= marker) continue;
    if (!legacy.includes(stage)) break;
    marker = stage;
  }
  return marker;
}
/** These configuration rewards use real item descriptors; validate the complete batch before touching defaults. */
function milestoneAwardFits(ctx: GameContext, player: Player, raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const entries = Array.isArray(raw) ? raw : 'type' in raw ? [raw] : Object.values(raw);
  const descriptors = parseDescriptors(raw), totals = new Map<number, number>();
  if (!descriptors.length || descriptors.length !== entries.length) return false;
  for (const d of descriptors) {
    const id = Number(d.base_id), num = Number(d.num);
    if (d.type !== 'gain' || d.label !== 'item' || !Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(num) || num <= 0 ||
        (typeof d.num !== 'number' && typeof d.num !== 'string') || Number(d.bind ?? 1) !== 1 || !ctx.world.deps.data.record('item_data', 'get_data', id)) return false;
    totals.set(id, (totals.get(id) ?? 0) + num);
  }
  const bag = player.read<BagSave>('bag');
  let fresh = 0;
  for (const [id, amount] of totals) {
    if (!Number.isSafeInteger(amount) || amount > 0x7fffffff) return false;
    const label = resourceLabelOfItem(id), attr = label ? labelToAttr(label) : undefined;
    const stack = bag?.items.find(item => item.base_id === id && item.bind === 1 && !(Array.isArray(item.exattr) && item.exattr.length > 0));
    const balance = attr !== undefined ? player.read<{res?: Record<string, unknown>}>('wallet')?.res?.[attr] ?? 0 : stack?.num ?? 0;
    if (typeof balance !== 'number' || !Number.isSafeInteger(balance) || balance < 0 || balance > 0xffffffff - amount) return false;
    if (attr === undefined && !stack) fresh++;
  }
  const nextId = bag?.next_id ?? 1000;
  return !fresh || (Number.isSafeInteger(nextId) && nextId > 0 && nextId <= 0x7fffffff - fresh);
}

export class HangupModule implements GameModule {
  readonly name = 'hangup';

  register(reg: ModuleRegistrar): void {
    registerSystemPush('hangup', (session) => this.pushHangup(qctx(session)));
    reg.on(NProto.S14101, (ctx) => this.pushHangup(ctx));
    reg.on(NProto.S14102, (ctx) => this.onPassStage(ctx));
    reg.on(NProto.S14103, (ctx) => this.onClaimHangup(ctx));
    reg.on(NProto.S14104, (ctx) => this.onClaimMilestone(ctx));
    reg.on(NProto.S14105, (ctx) => this.onFastBattle(ctx));
    reg.on(NProto.S14108, (ctx) => this.onSwitchChapter(ctx));
    /**
     * ★ 2026-10-28 **合流 DSH 分支**：`S14109` —— **领取「阶段奖励」**。
     *
     * 本仓库原来没有这个协议 ⇒ 客户端那个「阶段奖励」横幅**点了没反应** ✗
     * （`R14109 {res,msg,id}`，档位来自 `main_guard_data#bossAwardData` 里
     *  `show_sign == 1` 的行，见 `onClaimExtAward` 的注释）
     */
    reg.on(NProto.S14109, (ctx) => this.onClaimExtAward(ctx));
    reg.on(NProto.S14120, (ctx) => this.pushGrowTask(ctx.session));
    reg.on(NProto.S14122, (ctx) => ctx.session.send(NProto.R14122, { res: 0, msg: '没有可领取的成长任务奖励', id: Number(ctx.data.id) || 0 }));
  }

  onEnter(ctx: GameContext): void {
    this.pushHangup(ctx);
    this.pushGrowTask(ctx.session);
  }

  /* ------------------------- 下发 ------------------------- */

  pushHangup(ctx: GameContext): void {
    const session = ctx.session;
    const player = session.player;
    if (!player) return;
    const save = getHangup(player);
    const data = ctx.world.deps.data;
    const usage = fastUsage(save, ctx.world.now());
    const quota = fastQuota(ctx);

    /**
     * ★★ **里程碑（BOSS 奖励）的 `reward_ids` 语义**（2026-10 修，用户报「左上角领不了」）。
     *
     * ## 原来错了
     *
     * ```ts
     * reward_ids: save.reward_ids.map((id) => ({ id })),   // ★ 只发"已领取"的 → 空数组
     * ```
     *
     * ## 客户端怎么用它（`HangupCtrl.recvHangupBaseInfo`）
     *
     * ```js
     * var n = e.reward_ids;
     * if (n) {
     *   for (var o = 0; o < n.length; o++) this.m_gainStageIdGroup[n[o].id] = true;   // ★ 已领取
     *   for (var h = 1; ;) {
     *     var p = this.m_curModel.getBossItemAwardData(h);      // 配置主键就是序号 1,2,3…
     *     if (!p) break;
     *     var d = p.stage_id;
     *     if (!(d < e.cur_id || d == e.cur_id && (0 != this.m_needActiveChapterId || 1 == e.pass_all))) break;
     *     this.m_gainStageIdGroup[d] || (this.m_ungainStageIdGroup[d] = !0), h++;   // ★ 未领取
     *   }
     * }
     * ```
     *
     * 所以 `reward_ids` 装的是 **已领取**的 `stage_id` 集合；
     * 客户端拿它去**排除**，剩下的就是"可领取"（`m_ungainStageIdGroup`）——
     * **也就是说这里必须发"已领取"的 id，不能发"未领取"的**。
     * 原来发空数组 → 客户端把所有达标档位都标成可领取 → **点了没反应**
     * （`reqGetStageAwards` 要 id，而它其实能拿到；真正的问题是**服务端没发奖励**）。
     *
     * ## 配置
     *
     * `main_guard_data#bossAwardData`（**80 行**）：`stage_id` = 通关关卡门槛
     * （1/5/10/15/20/25/30/40…）。普通列表展示并领取reward，show_sign横幅单独领取reward_2。
     */
    // Build once per projection, not once per chapter. Keep it request-local so edited config is visible.
    const chapterStarts = data.has('main_guard_data') ? firstStagesByChapter(data) : new Map<number, number>();
    session.send(NProto.R14101, {
      cur_id: save.cur_id,
      reward_ids: save.reward_ids.map((id) => ({ id })),
      last_time: save.last_time,
      /** ★ 上限按 VIP 算（`vip_data#2.type = onhook_duration`）：VIP0 = 12 小时、VIP13 = **34 小时** */
      max_minute: vipOnhookMinutes(data, Number(player.row.vip_lev ?? 0)),
      left_free_count: Math.max(0, quota.free - usage.free),
      left_buy_count: Math.max(0, BUY_FAST_LIMIT - usage.buy),
      is_active: quota.active ? 1 : 0,
      next_cost: usage.free < quota.free ? 0 : this.fastCost(usage.buy),
      // ★ chapter_ids 是对象数组 [{chapter_id}]，客户端读的是 u.chapter_id；
      //   若传纯数字，编码器会取 .chapter_id 得到 undefined 再补成 0，章节目录就全废了
      chapter_ids: data.has('main_guard_data')
        ? Object.keys(data.sheet('main_guard_data', 'chapterData'))
            .map((k) => Number(k))
            .filter((n) => Number.isFinite(n) && (chapterStarts.get(n) ?? 0) <= save.cur_id)
            .map((chapter_id) => ({ chapter_id }))
        : [],
      need_to_active: 0,
      /**
       * ★ pass_all 是**布尔值**（1 = 已全部通关），不是累计通关数！
       * 客户端 comfirmUpdateChanllageView(): pass_all==1 -> 按钮显示「已通关」并禁止挑战。
       * 之前当成计数器递增，导致玩家推过第 1 关后按钮就永久变成「已通关」，卡死主线。
       */
      pass_all: allCleared(save) ? 1 : 0,
      is_activity_open: 0,
      reward_all: 0,
      his_ext_id: bannerMarker(save, bannerRows(ctx)),
      show_new_task: 0,
    });
  }

  pushGrowTask(session: Session): void {
    if (!session.player) return;
    session.send(NProto.R14120, {
      end_time: session.world.now() + 86400,
      task_list: [],
    });
  }

  /* ------------------------- 推关 ------------------------- */

  private onPassStage(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getHangup(player);
    const data = ctx.world.deps.data;

    if (save.cur_id > MAX_STAGE) {
      ctx.session.send(NProto.R14102, { res: 0, msg: '已经通关全部主线关卡', next_id: save.cur_id, pass_all: 1 });
      return;
    }

    const stage = data.record<StageRow>('main_guard_data', 'stageData', save.cur_id);
    if (!stage) {
      ctx.session.send(NProto.R14102, { res: 0, msg: '关卡配置不存在', next_id: save.cur_id, pass_all: 0 });
      return;
    }
    const needLev = Number(stage.lev_limit ?? 1);
    if (player.lev < needLev) {
      sendLevelShort(ctx); // 挑战等级不足: R12199 弹「等级不足」
      ctx.session.send(NProto.R14102, {
        res: 0,
        msg: `等级不足，需要 ${needLev} 级`,
        next_id: save.cur_id,
        pass_all: 0,
      });
      return;
    }

    // 先生成战报（不立即下发）
    const chapterId = Number(stage.chapter ?? 1);
    const chapter = data.record<Record<string, unknown>>('main_guard_data', 'chapterData', chapterId) ?? {};
    const sceneId = Number(chapter.scene ?? 0);
    /**
     * ★★★ 怪物来自**关卡配置**（`main_guard_data.stageData[stage].city_mon`）——
     *   用户报「主线六百关对面的怪是你自己编的」。
     *   `enemyUnits()` 现在优先读 `city_mon`（位置#hero_base_id，每关 6 格写死的人），
     *   只有老配置缺 `city_mon` 时才退化成 `mon_warehouse` 那个大池子。
     */
    const record = makeBattleRecord(ctx, player, { type: 1, stageId: save.cur_id, sceneId });
    const win = record.result === 1;

    /**
     * ★★★ **结算奖励要在推战报之前发好，并用 `17021 notice_type=4` 推给客户端**
     *   （2026-10-03 用户报「打完该掉的东西都不掉」）。
     *
     * 客户端主线的收尾分支（`executeFinishFight`）：
     * ```js
     * if (this.m_fightType == FightConst.ERoundFightType.hangup) {
     *   e ? (this.showFightSuccess(), HangupCtrl.gInst().updateChanllageView(3)) : this.showFightFailUi()
     * }
     * … 最后 BackpackCtrl.showFightEndReward() → 读 fightRwData（= 17021 notice_type=4）弹「恭喜获得」
     * ```
     * 也就是说**它只认 `17021`**，光把资源加进存档、不推这个包，玩家看到的就是"什么都没掉"。
     */
    let drops: { base_id?: number; label?: string; num: number }[] = [];
    const oldLev = player.lev;
    let bagChanged = false;
    try {
      player.commitMutation(() => {
        if (win) {
          // The reward descriptors already include all clear rewards, including resource pseudo-items.
          const rewards = parseDescriptors(stage.reward).filter(d => d.type === 'gain');
          const label = (d: typeof rewards[number]) => d.label === 'item' ? resourceLabelOfItem(Number(d.base_id)) : d.label;
          const roleExp = rewards.filter(d => label(d) === 'exp').reduce((sum, d) => sum + Number(d.num ?? 0), 0);
          const travel = rewards.filter(d => label(d) === 'travel').reduce((sum, d) => sum + Number(d.num ?? 0), 0);
          const granted = grantByDesc(player, rewards.filter(d => !['exp', 'travel'].includes(label(d) ?? '')));
          if (roleExp > 0) grantRoleExp(ctx, roleExp, false);
          const info = addTravelCapped(player, travel);
          save.exp_paid_id = Math.max(Number(save.exp_paid_id ?? 0), save.cur_id);
          bagChanged = granted.items.length > 0;
          drops = [
            ...granted.items.map((it) => ({ base_id: it.base_id, num: it.num })),
            ...granted.assets.map((a) => ({ label: a.label, num: a.num })),
            ...(roleExp > 0 ? [{ label: 'exp', num: roleExp }] : []),
            ...(info > 0 ? [{ label: 'travel', num: info }] : []),
          ];
          save.cur_id += 1;
          save.passCount += 1;
        }
        save.last_record_id = ctx.world.deps.repo.insertBattleRecord(player.row.zone_id, player.rid,
          record as unknown as Record<string, unknown>);
        player.markDirty('hangup');
      });
    } catch (error) {
      ctx.world.log.error(`保存主线结算失败: ${String(error)}`);
      ctx.session.send(NProto.R14102, { res: 0, msg: '结算保存失败，请稍后重试', next_id: getHangup(player).cur_id, pass_all: 0 });
      return;
    }
    if (win) {
      if (player.lev > oldLev) ctx.session.send(NProto.R12075, { old_lev: oldLev, new_lev: player.lev });
      if (bagChanged) new BagModule().pushChange(ctx, StorageType.backpack);
      pushNotice(ctx.session, drops);
      markSystemDirty(player, 'hangup');
    }

    /**
     * ★ 顺序很重要：
     *   先回 R14102（res=1，表示「挑战已受理」），再推战报 14002，
     *   由战报的 result 决定胜负。
     *   之前是先推战报、失败时回 res=0 —— 客户端一边播战斗一边收到错误响应，直接卡死。
     */
    ctx.session.send(NProto.R14102, { res: 1, msg: '', next_id: save.cur_id, pass_all: allCleared(save) ? 1 : 0 });
    ctx.session.send(NProto.R14002, record as unknown as Record<string, unknown>);
    ctx.world.log.info(
      `战报已推送 rid=${player.rid} 关卡=${save.cur_id} 回合=${record.round} 结果=${win ? '胜' : '败'}` +
        (win ? ` 掉落 ${drops.length} 项` : '')
    );

    // 战败：不推进关卡、不发奖励
    if (!win) {
      return;
    }

    ctx.world.log.info(
      `推关成功 rid=${player.rid} 通过第 ${save.cur_id - 1} 关(${stage.name ?? ''}) -> 下一关 ${save.cur_id}，掉落 ${drops.length} 项`
    );

    this.pushHangup(ctx);
    pushRoleData(ctx.session);
  }

  /* ------------------------- 挂机收益 ------------------------- */

  private onClaimHangup(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getHangup(player);
    const now = ctx.world.now();
    const data = ctx.world.deps.data;
    const vip = Number(player.row.vip_lev ?? 0);
    /**
     * ★★★ **上限按 VIP 算**（2026-10-29 修「VIP 加成」）。
     *
     * 以前是硬编码 `MAX_MINUTE = 720`（12 小时），**完全没接 VIP** ——
     * 而官方 `vip_data#2.type = onhook_duration` 明确给到 lev13 = **34 小时**
     * （文案「离线挂机收益时长+22小时」，`value` 是**绝对值**不是加成值）。
     */
    const cap = vipOnhookMinutes(data, vip);
    const minutes = Math.min(Math.max(0, Math.floor((now - save.last_time) / 60)), cap);
    if (minutes < 1) {
      ctx.session.send(NProto.R14103, { res: 0, msg: '挂机时间不足 1 分钟', last_time: save.last_time });
      return;
    }

    const oldLev = player.lev;
    let rewards: { base_id: number; bind: number; num: number }[] = [];
    try {
      player.commitMutation(() => {
        rewards = this.grantTimedRewards(ctx, minutes);
        save.last_time = now;
        player.markDirty('hangup');
      });
    } catch (error) {
      ctx.world.log.error(`保存挂机收益失败: ${String(error)}`);
      ctx.session.send(NProto.R14103, { res: 0, msg: '收益保存失败，请稍后重试', last_time: getHangup(player).last_time });
      return;
    }
    if (player.lev > oldLev) ctx.session.send(NProto.R12075, { old_lev: oldLev, new_lev: player.lev });
    markSystemDirty(player, 'hangup');

    ctx.session.send(NProto.R14103, { res: 1, msg: '', last_time: save.last_time });
    this.pushHangup(ctx);
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R14106, { type: 1, res: minutes * 60, list: rewards });
  }

  /** Ordinary boss list displays reward; reward_2 belongs to the separate14109 banner. */
  private onClaimMilestone(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const data = ctx.world.deps.data;
    const save = getHangup(previewPlayer(player));
    const id = Number(ctx.data.id);
    const fail = (msg: string): void =>
      ctx.session.send(NProto.R14104, { res: 0, msg, id, reward_all: save.reward_ids.length });

    const row = data
      .records<Record<string, unknown>>('main_guard_data', 'bossAwardData')
      .find((r) => Number(r.stage_id ?? 0) === id);
    if (!Number.isSafeInteger(id) || !row || !parseDescriptors(row.reward).length) return fail('该奖励不存在');
    if (!milestoneAwardFits(ctx, player, row.reward)) return fail('奖励配置无效或数量已达上限');
    // cur_id is the next stage to challenge, not the last cleared stage.
    if (save.cur_id <= id) return fail(`通关 ${id} 关后才能领取`);
    /** ③ 去重 */
    if (save.reward_ids.includes(id)) return fail('该奖励已领取');

    let items = 0;
    let settled: HangupSave;
    try {
      player.commitMutation(() => {
        settled = getHangup(player);
        freezeLegacyBanners(settled, bannerRows(ctx));
        const got = grantByDesc(player, row.reward);
        items = got.items.length + got.assets.length;
        settled.reward_ids.push(id);
        player.markDirty('hangup');
      });
    } catch (error) {
      ctx.world.log.error(`保存主线里程碑失败: ${String(error)}`);
      ctx.session.send(NProto.R14104, { res: 0, msg: '奖励保存失败，请稍后重试', id, reward_all: save.reward_ids.length });
      return;
    }
    markSystemDirty(player, 'hangup');
    ctx.session.send(NProto.R14104, { res: 1, msg: '', id, reward_all: settled!.reward_ids.length });
    this.pushHangup(ctx);
    pushRoleData(ctx.session);
    ctx.world.log.info(
      `挂机里程碑领取 rid=${player.rid} 第 ${id} 关档位（当前 ${save.cur_id} 关）→ 奖励 ${items} 项`
    );
  }

  /* ------------------------- 快速战斗 ------------------------- */

  private fastCost(buyUsed: number): number {
    return 50 + buyUsed * 20;
  }

  private grantTimedRewards(ctx: GameContext, minutes: number): { base_id: number; bind: number; num: number }[] {
    const player = ctx.session.player!;
    // Both BWXX reward previews use the current stage, including before its boss is cleared.
    const stageId = Math.min(MAX_STAGE, Math.max(1, getHangup(player).cur_id));
    const stage = ctx.world.deps.data.record<StageRow>('main_guard_data', 'stageData', stageId);
    if (!stage) throw new Error('挂机关卡配置不存在');
    /**
     * ★★★ **收益倍率也按 VIP 算**（2026-10-29 从 DSH 分支合流）。
     *
     * `vip_data#2` 的 `onhook_*_pro` 是**万分比**：
     * ```json
     * {"type":"onhook_exp_pro","value":1000}   // lev4  ⇒ ×1.1
     * {"type":"onhook_exp_pro","value":10000}  // lev13 ⇒ ×2.0
     * ```
     * 本文件原来**完全没乘** ⇒ 高 VIP 玩家的挂机收益与低 VIP 一样 ✗
     * （`游历值`（`pm_info`）**不乘** —— 官方只给三档经验/铜钱加成 ✓）
     */
    const vip = Number(player.row.vip_lev ?? 0);
    const data = ctx.world.deps.data;
    const roleExp = Math.round(Number(stage.pm_role_exp ?? 0) * minutes * vipOnhookRate(data, vip, 'onhook_exp_pro'));
    const coin = Math.round(Number(stage.pm_coin ?? 0) * minutes * vipOnhookRate(data, vip, 'onhook_coin_pro'));
    const heroExp = Math.round(Number(stage.pm_hero_exp ?? 0) * minutes * vipOnhookRate(data, vip, 'onhook_hero_exp_pro'));
    if (roleExp > 0) grantRoleExp(ctx, roleExp, false);
    if (coin > 0) addRes(player, RES_ATTR.coin, coin);
    if (heroExp > 0) addRes(player, RES_ATTR.hero_exp, heroExp);
    const travel = addTravelCapped(player, Number(stage.pm_info ?? 0) * minutes);
    return [[1, roleExp], [4, coin], [13, heroExp], [14, travel]]
      .filter(([, num]) => num > 0).map(([base_id, num]) => ({ base_id, bind: 1, num }));
  }

  private onFastBattle(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    try { settleQuickActivity(ctx.world); }
    catch (error) {
      ctx.world.log.error('速战上期结算失败: '+String(error));
      const usage=fastUsage(getHangup(player),ctx.world.now()),quota=fastQuota(ctx);
      ctx.session.send(NProto.R14105,{res:0,msg:'速战活动结算失败，请稍后重试',
        left_free_count:Math.max(0,quota.free-usage.free),left_buy_count:Math.max(0,BUY_FAST_LIMIT-usage.buy),
        next_cost:usage.free<quota.free?0:this.fastCost(usage.buy)});
      return;
    }
    const save = getHangup(player);
    const usage = fastUsage(save, ctx.world.now());
    const quota = fastQuota(ctx);

    if (usage.free >= quota.free) {
      if (usage.buy >= BUY_FAST_LIMIT) {
        sendCountShort(ctx); // 今日快速战斗次数用完: 弹「次数不足」
        ctx.session.send(NProto.R14105, {
          res: 0,
          msg: '今日快速战斗次数已用完',
          left_free_count: 0,
          left_buy_count: 0,
          next_cost: this.fastCost(usage.buy),
        });
        return;
      }
      const cost = this.fastCost(usage.buy);
      if (getRes(player, RES_ATTR.gold) < cost) {
        sendCurrencyShort(ctx, 'gold'); // 弹「元宝不足」
        ctx.session.send(NProto.R14105, {
          res: 0,
          msg: '元宝不足',
          left_free_count: 0,
          left_buy_count: BUY_FAST_LIMIT - usage.buy,
          next_cost: cost,
        });
        return;
      }
    }

    const oldLev = player.lev;
    let rewards: { base_id: number; bind: number; num: number }[] = [];
    try {
      player.commitMutation(() => {
        save.free_used = usage.free;
        save.buy_used = usage.buy;
        save.fast_day = save.fast_day && save.fast_day > fastDay(ctx.world.now()) ? save.fast_day : fastDay(ctx.world.now());
        if (save.free_used >= quota.free) {
          if (!costRes(player, RES_ATTR.gold, this.fastCost(save.buy_used))) throw new Error('快速战斗扣费失败');
          save.buy_used += 1;
        } else save.free_used += 1;
        rewards = this.grantTimedRewards(ctx, FAST_BATTLE_MINUTES);
        player.markDirty('hangup');
        dailyTaskProgress(player, DAILY_TASK.fastBattle, 1);
        recordQuickBattle(ctx.world,player);
      });
    } catch (error) {
      ctx.world.log.error(`保存快速战斗失败: ${String(error)}`);
      const current = fastUsage(getHangup(player), ctx.world.now());
      ctx.session.send(NProto.R14105, { res: 0, msg: '快速战斗保存失败，请稍后重试',
        left_free_count: Math.max(0, quota.free - current.free),
        left_buy_count: Math.max(0, BUY_FAST_LIMIT - current.buy),
        next_cost: current.free < quota.free ? 0 : this.fastCost(current.buy) });
      return;
    }
    if (player.lev > oldLev) ctx.session.send(NProto.R12075, { old_lev: oldLev, new_lev: player.lev });
    markSystemDirty(player, 'hangup');
    ctx.session.send(NProto.R14105, {
      res: 1,
      msg: '',
      left_free_count: Math.max(0, quota.free - save.free_used),
      left_buy_count: Math.max(0, BUY_FAST_LIMIT - save.buy_used),
      next_cost: save.free_used < quota.free ? 0 : this.fastCost(save.buy_used),
    });
    this.pushHangup(ctx);
    pushRoleData(ctx.session);
    ctx.session.send(NProto.R14106, { type: 2, res: FAST_BATTLE_MINUTES * 60, list: rewards });
  }

  /* ------------------------- 章节切换 ------------------------- */

  private onSwitchChapter(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getHangup(player);
    const chapterId = Number(ctx.data.chapter_id) || 0;
    const data = ctx.world.deps.data;
    const chapter = chapterId > 0 ? data.record('main_guard_data', 'chapterData', chapterId) : undefined;
    if (!chapter) {
      ctx.session.send(NProto.R14108, { res: 0, msg: '章节不存在', chapter_id: chapterId, next_id: save.cur_id });
      return;
    }
    const first = firstStageOfChapter(data, chapterId);
    if (first === 0) {
      ctx.session.send(NProto.R14108, { res: 0, msg: '章节配置缺失', chapter_id: chapterId, next_id: save.cur_id });
      return;
    }
    if (first > save.cur_id) {
      ctx.session.send(NProto.R14108, { res: 0, msg: '尚未解锁该章节', chapter_id: chapterId, next_id: save.cur_id });
      return;
    }
    // Repeated activation must never rewind progression and re-enable clear rewards.
    ctx.session.send(NProto.R14108, { res: 1, msg: '', chapter_id: chapterId, next_id: save.cur_id });
    this.pushHangup(ctx);
  }

  /** Banner rewards follow the native sorted show_sign list, using cleared stages and an atomic paid marker. */
  private onClaimExtAward(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const save = getHangup(previewPlayer(player)), rows = bannerRows(ctx);
    const previous = bannerMarker(save, rows);
    const fail = (msg: string) => ctx.session.send(NProto.R14109, {res: 0, msg, id: previous});
    const raw = save.his_ext_id ?? 0;
    if (!Number.isSafeInteger(raw) || raw < 0 || (raw !== 0 && !rows.some(row => Number(row.stage_id) === raw)))
      return fail('阶段奖励存档异常');
    const next = rows.find(row => Number(row.stage_id) > previous);
    if (!next) return fail('没有可领取的奖励');
    const stage = Number(next.stage_id);
    // Mainline cur_id is the next uncleared stage; the native client subtracts one too.
    if (!Number.isSafeInteger(save.cur_id) || save.cur_id <= stage) return fail('通关 '+stage+' 关后可领取');
    if (!milestoneAwardFits(ctx, player, next.reward_2)) return fail('奖励配置无效或数量已达上限');
    let marker = previous, got: ReturnType<typeof grantByDesc>;
    try {
      player.commitMutation(() => {
        const current = getHangup(player);
        freezeLegacyBanners(current, rows);
        got = grantByDesc(player, next.reward_2);
        current.his_ext_id = stage;
        // A sparse old ordinary claim can have paid a later banner already.
        current.his_ext_id = marker = bannerMarker(current, rows);
        player.markDirty('hangup');
      });
    } catch (error) {
      ctx.world.log.error('挂机阶段奖励保存失败: '+String(error));
      return fail('奖励保存失败，请稍后重试');
    }
    markSystemDirty(player, 'hangup');
    ctx.session.send(NProto.R14109, {res: 1, msg: '', id: marker});
    pushGainPopup(ctx.session, got!);
    this.pushHangup(ctx);
    pushRoleData(ctx.session);
  }

}

/** 求某章节的第一关（stageData 里 chapter 字段匹配的最小 stageId） */
function firstStageOfChapter(
  data: { sheet: (name: string, sheetKey?: string | number) => Record<string, StageRow> },
  chapterId: number
): number {
  return firstStagesByChapter(data).get(chapterId) ?? 0;
}

/** One pass over stages; the zero sentinel and row traversal order match the original lookup. */
function firstStagesByChapter(
  data: { sheet: (name: string, sheetKey?: string | number) => Record<string, StageRow> }
): Map<number, number> {
  const stages = data.sheet('main_guard_data', 'stageData');
  const starts = new Map<number, number>();
  for (const [idStr, row] of Object.entries(stages)) {
    const chapterId = Number(row.chapter);
    if (Number.isNaN(chapterId)) continue;
    const id = Number(idStr);
    if (!Number.isFinite(id)) continue;
    const best = starts.get(chapterId) ?? 0;
    if (best === 0 || id < best) starts.set(chapterId, id);
  }
  return starts;
}
