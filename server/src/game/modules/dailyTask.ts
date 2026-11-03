/**
 * 日常任务（协议段 305xx）。
 *
 * ```
 * 30501 S{}          -> R{task_list[{task_id,progress,status}], max_active, active_list[{status}], active}
 * 30502 R{task_id,progress}                                      ★ 进度更新推送（实时刷新进度条）
 * 30503 S{task_id}   -> R{res,msg,task_id}                       领取任务奖励
 * 30504 S{index}     -> R{res,msg,index}                         领取活跃度宝箱
 * 30505 R{max_active}                                            活跃度上限
 * ```
 *
 * ## 配置（`daily_task_data`）
 *
 * `#daily_task`（16 条）`{task_id, name, award, value}` —— `value` 是**目标次数**：
 *
 * | id | 任务 | 目标 |
 * |---|---|---|
 * | 1 | 日常登录 | 1 |
 * | 2 | 赠送好友友情点 | 5 |
 * | 3 | 进行酒肆招募 | 3 |
 * | 4 | 参与擂台挑战 | 3 |
 * | 5 | 快速作战 | 5 |
 * | 6 | 挑战或扫荡过关斩将 | 3 |
 * | 7 | 挑战任意军团副本 | 3 |
 * | 8 | 进行军团祭祀 | 1 |
 * | 9 | 参与守卫荆州 | 1 |
 * | 10 | 接受游历任务 | 3 |
 * | 11 | 参与日常副本 | 2 |
 * | 12 | 军团援助 | 5 |
 * | 13 | 挑战军团BOSS | 3 |
 * | 14 | 抢夺军团BOSS其他玩家 | 3 |
 * | 15 | 成功挑战或扫荡九州秘境 | 10 |
 * | 16 | 云游天下完成 1 轮 | 1 |
 *
 * `#task_preview`（4 个活跃度宝箱）`{id, activity, award}` —— 门槛 **25 / 50 / 75 / 100**。
 *
 * 活跃度按已领取任务的 award 中伪道具 19 求和（各项为 5/10/15），封顶 100。
 * 任务完成只变为可领取；领取时才增加活跃度，与原服登录任务待领奖时 active=0 一致。
 * 各玩法通过 dailyTaskProgress 上报，R30502 在事务提交后推送。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
import { NProto } from '../../protocol/consts.ts';
import type { Player } from '../player.ts';
import { grantByDesc, parseDescriptors, pushGainPopup } from '../services/rewards.ts';
import { pushRoleData } from './role.ts';
import { registerSystemPush, markSystemDirty, qctx } from '../services/systemSync.ts';
import { assertEconomicState, assertEconomicRewardState } from '../services/welfareValidation.ts';
import { assertDailyTaskState } from '../services/dailyTaskValidation.ts';

export interface TaskEntry {
  progress: number;
  status: number;
}

export interface DailyTaskSave {
  /** task_id -> {progress,status} */
  tasks: Record<string, TaskEntry>;
  /** 已领取的活跃宝箱下标 */
  boxes: number[];
  /** 日期标记（跨天重置） */
  day?: string;
}

/** 活跃度上限（= 最高宝箱门槛） */
const ACTIVE_MAX = 100;

/** 任务 id 常量（与 `daily_task_data#daily_task` 对齐，代码里可读一些） */
export const DAILY_TASK = {
  login: 1,
  friendPoint: 2,
  tavernRecruit: 3,
  arena: 4,
  fastBattle: 5,
  endless: 6,
  guildDungeon: 7,
  guildFete: 8,
  guardJingzhou: 9,
  travel: 10,
  dailyDungeon: 11,
  guildHelp: 12,
  guildBoss: 13,
  guildSnatch: 14,
  jiuzhou: 15,
  cloudTravel: 16,
} as const;

export function getDailyTaskSave(player: Player): DailyTaskSave {
  assertDailyTaskState(player);
  const save = player.get<DailyTaskSave>('dailyTask', () => ({ tasks: {}, boxes: [] }));
  /** ★ 老存档兜底（`player.get` 的工厂只在首次建存档时跑） */
  save.tasks ??= {};
  save.boxes ??= [];
  return save;
}

/** 跨天重置（每日 0 点） */
function rollover(save: DailyTaskSave, now: number): boolean {
  const today = new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
  if (save.day && save.day >= today) return false;
  save.day = today;
  save.tasks = {};
  save.boxes = [];
  return true;
}

interface TaskRow {
  task_id: number;
  name?: string;
  value?: number;
  award?: unknown;
}
interface BoxRow {
  id: number;
  activity?: number;
  award?: unknown;
}

/**
 * ★ **全局模块实例** —— 各玩法模块要上报进度，
 *   但它们是各自 `new` 出来的，拿不到彼此的引用，所以在这里留一个模块级单例。
 */
let instance: DailyTaskModule | null = null;

/**
 * 玩法上报日常任务进度（各模块调用）。
 *
 * @param player 玩家
 * @param taskId `DAILY_TASK` 里的 id
 * @param n      本次增加的量
 */
/**
 * ★★ **注意文件名大小写**：本文件是 `dailyTask.ts`（驼峰）。
 *
 *   Node 在 Windows 上**按字符串区分大小写**解析 import —— 
 *   `./dailyTask.ts` 与 `./dailytask.ts` 虽然指向同一个物理文件，
 *   却会被加载成**两个独立的模块实例**（实测确认过）。
 *   那样 `instance` 只在其中一个里被赋值，`dailyTaskProgress()` 就静默失效。
 *   所以所有引用必须写成 `./dailyTask.ts`。
 */
export function dailyTaskProgress(player: Player, taskId: number, n = 1): void {
  instance?.progress(player, taskId, n);
}

export class DailyTaskModule implements GameModule {
  readonly name = 'dailyTask';

  register(reg: ModuleRegistrar): void {
    registerSystemPush('dailyTask', (session) => this.pushInfo(qctx(session)));
    instance = this;
    reg.on(NProto.S30501, (ctx) => this.pushInfo(ctx));
    reg.on(NProto.S30503, (ctx) => this.onClaimTask(ctx));
    reg.on(NProto.S30504, (ctx) => this.onClaimBox(ctx));
  }

  onEnter(ctx: GameContext): void {
    this.world = ctx.world;
    const player = ctx.session.player;
    if (!player) return;
    try { assertDailyTaskState(player); }
    catch { this.pushInfo(ctx); return; }
    const save = getDailyTaskSave(player);
    if (rollover(save, ctx.world.now())) player.markDirty('dailyTask');
    /** 任务 1：日常登录 */
    this.progress(player, DAILY_TASK.login, 1);
    this.pushInfo(ctx);
  }

  private rows(data: GameData): TaskRow[] {
    return data.records<TaskRow>('daily_task_data', 'daily_task');
  }

  private activityAward(row: TaskRow): number {
    return parseDescriptors(row.award)
      .filter(d => d.type === 'gain' && (d.label === 'active' || d.label === 'item' && Number(d.base_id) === 19))
      .reduce((sum, d) => sum + Number(d.num ?? 0), 0);
  }

  private activeOf(save: DailyTaskSave, data: GameData): number {
    return Math.min(ACTIVE_MAX, this.rows(data)
      .filter(row => save.tasks[String(row.task_id)]?.status === 2)
      .reduce((sum, row) => sum + this.activityAward(row), 0));
  }

  /**
   * 上报任务进度（累加），并用 `R30502` 推送新进度。
   *
   * ★ `R30502` 是客户端进度条的实时刷新来源 —— 只改存档不推的话，
   *   玩家做完事回到面板才看到变化（甚至看不到）。
   */
  progress(player: Player, taskId: number, n = 1): void {
    if (taskId <= 0) return;
    const save = getDailyTaskSave(player);
    if (rollover(save, this.world?.now() ?? Math.floor(Date.now() / 1000))) player.markDirty('dailyTask');
    const cur = save.tasks[String(taskId)] ?? { progress: 0, status: 0 };
    if (cur.status === 2) return;
    /**
     * ★★★ **达标之后不再累加、也不再推 `R30502`**（2026-10-03 用户实测）。
     *
     * 用户报：「我做完了之后顶部一直在跳这个日常获得，今日只要完成了后面就可以不要跳了」。
     * 原因：原来 `progress` 只挡 `status === 2`（**已领奖**），而"完成待领"（status 1）会继续
     * `progress++` 并每次推一条 `R30502` —— 客户端只要看到进度跨过目标值就再弹一次
     * 「任务达成」横幅，于是做完之后每打一次副本又跳一次。
     *
     * 现在把进度**夹在目标值**上：达标后再做同类操作进度不变（`next === cur.progress`）→ 直接返回，
     * 既不累加也不推包 → 横幅只弹一次 ✓。
     */
    const row = this.world
      ? this.rows(this.world.deps.data).find((r) => Number(r.task_id ?? 0) === taskId)
      : undefined;
    const target = Number(row?.value ?? 0);
    const next = target > 0 ? Math.min(target, Number(cur.progress ?? 0) + n) : Number(cur.progress ?? 0) + n;
    if (next === Number(cur.progress ?? 0)) return;
    cur.progress = next;
    if (target > 0 && next >= target) cur.status = 1;
    save.tasks[String(taskId)] = cur;
    player.markDirty('dailyTask');
    markSystemDirty(player, 'dailyTask');
    /**
     * ★ 推送新进度（`R30502 {task_id, progress}`）。
     *   客户端 `AcvCtrl` 收到后直接更新对应任务条的进度。
     */
    const progress = cur.progress;
    player.afterCommit(() => this.send(player, NProto.R30502, { task_id: taskId, progress }));
  }

  /** 推送新进度（`R30502`）—— 离线玩家没有会话，靠 `30501` 全量补 */
  private send(player: Player, cmd: number, data: Record<string, unknown>): void {
    this.world?.getOnline(player.rid)?.send(cmd, data);
  }

  /**
   * 最近一次 `pushInfo` 拿到的 world。
   * `progress()` 只有 `player` 参数（各玩法模块调用时不方便传 ctx），
   * 所以在这里缓存一份用于推送。
   */
  private world: GameContext['world'] | null = null;

  pushInfo(ctx: GameContext): void {
    this.world = ctx.world;
    const player = ctx.session.player;
    if (!player) return;
    try { assertDailyTaskState(player); }
    catch (error) {
      ctx.world.log.error(`日常任务查询存档异常: ${String(error)}`);
      ctx.session.send(NProto.R30501, {
        task_list: this.rows(ctx.world.deps.data).map(row => ({ task_id: row.task_id, progress: 0, status: 0 })),
        max_active: ACTIVE_MAX,
        active_list: ctx.world.deps.data.records('daily_task_data', 'task_preview').map(() => ({ status: 0 })),
        active: 0,
      });
      return;
    }
    const save = getDailyTaskSave(player);
    if (rollover(save, ctx.world.now())) player.markDirty('dailyTask');
    const data = ctx.world.deps.data;
    const tasks = this.rows(data);
    const list = tasks.map((row) => {
      const cur = save.tasks[String(row.task_id)] ?? { progress: 0, status: 0 };
      /** 达标自动置为"可领取"（`doing=0 → finish=1`） */
      const status = cur.status === 2 ? 2 : cur.progress >= Number(row.value ?? 1) ? 1 : 0;
      if (status !== cur.status) {
        cur.status = status;
        save.tasks[String(row.task_id)] = cur;
        player.markDirty('dailyTask');
        markSystemDirty(player, 'dailyTask');
      }
      return { task_id: row.task_id, progress: cur.progress, status };
    });
    const active = this.activeOf(save, data);
    const boxes = data.records<BoxRow>('daily_task_data', 'task_preview');
    ctx.session.send(NProto.R30501, {
      task_list: list,
      max_active: ACTIVE_MAX,
      active_list: boxes.map((b, i) => ({
        status: save.boxes.includes(i) ? 2 : active >= Number(b.activity ?? 0) ? 1 : 0,
      })),
      active,
    });
    /**
     * ★★ **千万不要在这里发 `R30505`！**
     *
     *   客户端 `scmd30505` 的实现：
     *   ```js
     *   this.maxActive = e.max_active, this.curActive = e.active, ...
     *   ```
     *   而 `R30505` 的 schema **只有 `max_active`**（没带 `active`）——
     *   一发就把 `curActive` 覆盖成 `undefined` → 界面显示 **0/100**。
     *
     *   （我上一版就是多发了这一行，导致活跃度条直接归零，用户截图确认。）
     *   活跃度靠 `30501` 的 `active` 字段传就够了。
     */
    void boxes;
    /** 静默提示：`R30505` 是服务端**推给**客户端的，不要主动发（上面已说明原因） */
    void NProto.R30505;
  }

  private onClaimTask(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    const taskId = Number(ctx.data.task_id) || 0;
    const row = this.rows(ctx.world.deps.data).find((r) => Number(r.task_id) === taskId);
    if (!row) {
      ctx.session.send(NProto.R30503, { res: 0, msg: '任务不存在', task_id: taskId });
      return;
    }
    try {
      assertDailyTaskState(player);
      assertEconomicState(ctx, ['wallet', 'bag']);
    } catch (error) {
      ctx.world.log.error(`日常任务经济存档异常: ${String(error)}`);
      ctx.session.send(NProto.R30503, { res: 0, msg: '奖励存档异常，请稍后重试', task_id: taskId });
      return;
    }
    const save = getDailyTaskSave(player);
    if (rollover(save, ctx.world.now())) player.markDirty('dailyTask');
    const cur = save.tasks[String(taskId)] ?? { progress: 0, status: 0 };
    if (cur.status === 2) {
      ctx.session.send(NProto.R30503, { res: 0, msg: '奖励已领取', task_id: taskId });
      return;
    }
    if (cur.progress < Number(row.value ?? 1)) {
      ctx.session.send(NProto.R30503, { res: 0, msg: '任务未完成', task_id: taskId });
      return;
    }
    let got: ReturnType<typeof grantByDesc>;
    try {
      got = player.commitMutation(() => {
        const previous = { ...(player.peek<{res: Record<string, number>}>('wallet')?.res ?? {}) };
        // Activity is derived from the persisted claim markers; it is not a bag item.
        const awarded = grantByDesc(player, parseDescriptors(row.award)
          .filter(d => d.label !== 'active' && !(d.label === 'item' && Number(d.base_id) === 19)));
        assertEconomicRewardState(ctx, previous);
        cur.status = 2;
        save.tasks[String(taskId)] = cur;
        player.markDirty('dailyTask');
        return awarded;
      });
    } catch (error) {
      ctx.world.log.error(`保存日常任务奖励失败: ${String(error)}`);
      ctx.session.send(NProto.R30503, { res: 0, msg: '奖励保存失败，请稍后重试', task_id: taskId });
      return;
    }
    markSystemDirty(player, 'dailyTask');
    ctx.session.send(NProto.R30503, { res: 1, msg: '', task_id: taskId });
    /** ★★ 「恭喜获得」弹窗（领任务奖励也要弹） */
    pushGainPopup(ctx.session, got, [{ base_id: 19, num: this.activityAward(row) }]);
    ctx.world.log.info(`日常任务领取 rid=${player.rid} ${taskId} ${row.name ?? ''} 道具${got.items.length}种`);
    pushRoleData(ctx.session);
    this.pushInfo(ctx);
  }

  private onClaimBox(ctx: GameContext): void {
    const player = ctx.session.player;
    if (!player) return;
    /**
     * ★★ **宝箱下标是 1-based！**
     *
     *   客户端 `send30504Msg = function(t){ e.index = t + 1, ... }` —— 
     *   点第 1 个宝箱时发的是 **index=1**，第 4 个发 **index=4**。
     *
     *   原来直接 `boxes[index]` 当 0-based 用 → 点第 1 个宝箱却去查**第 2 档（门槛 50）**，
     *   活跃度 30 < 50 → 弹「活跃度不足」（用户实测截图确认）。
     *
     *   所以：**查配置要用 index-1，回包要原样回 index**（客户端靠它更新 `tskStateLs`）。
     */
    const index = Number(ctx.data.index) || 0;
    try {
      assertDailyTaskState(player);
      assertEconomicState(ctx, ['wallet', 'bag']);
    } catch (error) {
      ctx.world.log.error(`活跃宝箱经济存档异常: ${String(error)}`);
      ctx.session.send(NProto.R30504, { res: 0, msg: '奖励存档异常，请稍后重试', index });
      return;
    }
    const save = getDailyTaskSave(player);
    if (rollover(save, ctx.world.now())) player.markDirty('dailyTask');
    const boxes = ctx.world.deps.data.records<BoxRow>('daily_task_data', 'task_preview');
    const box = boxes[index - 1];
    if (index < 1 || !box) {
      ctx.session.send(NProto.R30504, { res: 0, msg: '宝箱不存在', index });
      return;
    }
    /** 已领取判定也要用 0-based 的下标（存档里存的是 0-based） */
    const boxIdx = index - 1;
    if (save.boxes.includes(boxIdx)) {
      ctx.session.send(NProto.R30504, { res: 0, msg: '宝箱已领取', index });
      return;
    }
    if (this.activeOf(save, ctx.world.deps.data) < Number(box.activity ?? 0)) {
      ctx.session.send(NProto.R30504, { res: 0, msg: '活跃度不足', index });
      return;
    }
    let got: ReturnType<typeof grantByDesc>;
    try {
      got = player.commitMutation(() => {
        const previous = { ...(player.peek<{res: Record<string, number>}>('wallet')?.res ?? {}) };
        const awarded = grantByDesc(player, box.award);
        assertEconomicRewardState(ctx, previous);
        save.boxes.push(boxIdx);
        player.markDirty('dailyTask');
        return awarded;
      });
    } catch (error) {
      ctx.world.log.error(`保存活跃宝箱奖励失败: ${String(error)}`);
      ctx.session.send(NProto.R30504, { res: 0, msg: '奖励保存失败，请稍后重试', index });
      return;
    }
    markSystemDirty(player, 'dailyTask');
    ctx.session.send(NProto.R30504, { res: 1, msg: '', index });
    /** ★★ 「恭喜获得」弹窗（活跃宝箱） */
    pushGainPopup(ctx.session, got);
    ctx.world.log.info(
      `活跃宝箱领取 rid=${player.rid} index=${index}(门槛${box.activity}) 活跃度=${this.activeOf(save, ctx.world.deps.data)} 道具${got.items.length}种`
    );
    pushRoleData(ctx.session);
    this.pushInfo(ctx);
  }
}
