import type { Player } from "../player.ts";
import { assertDungeonProgressState } from './dungeonProgressValidation.ts';

interface HisEntry {
  dungeon_id: number;
  count: number;
  first_time: number;
  is_pass_award: number;
}

export interface DungeonSave {
  /** 守卫荆州独立历史与当日进度，不能写入过关斩将 his。 */
  trial: TrialProgress;
  /** dungeon_id -> 通关记录 */
  his: Record<string, HisEntry>;
  /** 今日已挑战次数（按类型） */
  todayPass: Record<string, number>;
  /** 今日日期（用于重置） */
  day: string;
  /** 已购买次数（按类型） */
  buyCount: Record<string, number>;
  /** 已领取首通奖励 */
  firstAward: number[];
  /**
   * ★★★ **守卫荆州（试练塔）已领取的首通档位**（`trial_data#3` 的序号：5,10,15…1000）。
   *
   * ## 为什么不复用 `his[].is_pass_award`
   *   `his[].is_pass_award` 是**每一层的里程碑宝箱**（`dungeon_data.pass_award`，
   *   只配在 1010010/1010020/… 共 120 个），客户端 `iGPassAwa()` 读它；
   *   而试练塔的「首通奖励」是 `trial_data#3` 的**200 个档位**（每 5 关一档），
   *   客户端 `rv11030.first_award_ids` / `gNextSTRwId()` / `sd11032(id)` 读的是它。
   *   两者数量、口径都不同（120 vs 200，且首通档位与层 id 无对应关系），
   *   混在一起会让「首通奖励」按钮永远点不动（`upRwrd` 里 `s > t` 判断的是档位）
   *   —— 所以单开一个数组。
   */
  endlessAward: number[];
  /**
   * ★★★ **守卫荆州（试练塔）当前这一轮的"续战状态"**（2026-10-04 补：连打 5 关 + 血量继承）。
   *
   * ## 为什么必须落盘
   *   一次增益要连推 5 关，而**每关的血量消耗会继承到下一关**
   *   （客户端玩法说明第 5 条，`main.beautified.js:10578`）。
   *   这 5 关之间玩家可能重登 / 顶号 / 服务端重启 —— 血量要是只放内存就丢了。
   *
   * ## 什么时候清空（= 回满血的时机，按客户端语义）
   *   - `S11035` 退出挑战 → `resetEndlessRun`（客户端 `rv11035` 会 `backEndlessQuit`，
   *     这一轮就结束了，下次进来是**满血**的新一轮）
   *   - 我方全灭（`S11031` 里 `hpList` 全是 0）→ 同样清空（挑战结束）
   *   - 跨天（`getSave` 的跨天重置）→ 清空
   *   ★ 打满 5 关**不清空**：按玩法说明"直到所有武将阵亡挑战结束"，
   *     第 6 关开始是新的一次 buff 选择，但**血量继续继承**。
   */
  endlessRun?: EndlessRun;
}

export interface TrialProgress {
  best: number;
  /** Present after legacy ordinary-history migration; only real trial victories advance this evidence. */
  verifiedBest?: number;
  start: number;
  next: number;
  status: 1 | 2 | 3;
  passed: number[];
}

/** 试练塔当前这一轮的续战状态（见 `DungeonSave.endlessRun`） */
export interface EndlessRun {
  /** Exact positions locked by the first battle, including the selected friend's support hero. */
  positions?: Record<string, number>;
  support?: import('../modules/help.ts').SupportSnapshot;
  /** Maximum life from the same battle snapshot, for native formation HP ratios. */
  hpMax?: Record<string, number>;
  /** 本轮的增益 id（0 = 还没选，进挑战时按 5 关一组让玩家重选） */
  buffId: number;
  /** 这个增益已经覆盖到第几关（每 5 关要重选一次；见 `ET_BUFF_SPAN`） */
  buffUntil: number;
  /** 我方各武将的**剩余血量**（`heroId -> hp`；每关打完更新，跨关继承） */
  hp: Record<string, number>;
}

/** Only an explicit world clock can advance a daily period. Pure readers never reset it. */
export function getDungeonSave(player: Player, now?: number): DungeonSave {
  const s = readDungeonSave(player);
  if (now === undefined) return s;
  const day = new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
  const old = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.day ?? '');
  if (old) {
    const canonical = `${old[1]}-${old[2].padStart(2, '0')}-${old[3].padStart(2, '0')}`;
    if (s.day !== canonical) { s.day = canonical; player.markDirty('dungeon'); }
  }
  if (!s.day) { s.day = day; player.markDirty('dungeon'); }
  else if (s.day < day) {
    s.day = day;
    s.todayPass = {};
    s.buyCount = {};
    delete s.endlessRun;
    const start = Math.max(1, s.trial.best - 10);
    s.trial = { best: s.trial.best, ...(s.trial.verifiedBest===undefined?{}:{verifiedBest:s.trial.verifiedBest}), start, next: start, status: 1, passed: [] };
    player.markDirty('dungeon');
  }
  return s;
}

/** Avoid re-reading and validating unchanged dungeon history for unrelated commands. */
export function refreshDungeonDayIfNeeded(player: Player, now: number): void {
  const cached = player.peek<DungeonSave>('dungeon');
  if (!cached) { getDungeonSave(player, now); return; }
  const day = new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);
  if (cached.day === day) return;
  getDungeonSave(player, now);
}

/** A frozen trial participant must retain its identity until the run ends. */
export function isTrialHeroLocked(player: Player, heroId: number): boolean {
  return Object.values(getDungeonSave(player).endlessRun?.positions ?? {}).includes(heroId);
}

function readDungeonSave(player: Player): DungeonSave {
  assertDungeonProgressState(player);
  const s = player.get<DungeonSave>('dungeon', () => ({
    his: {},
    todayPass: {},
    day: '',
    buyCount: {},
    firstAward: [],
    endlessAward: [],
    trial: { best: 0, start: 1, next: 1, status: 1, passed: [] },
  }));
  if (!s.trial) {
    // Old versions displayed the same history in both games. Preserve that
    // already visible progress once; all subsequent writes are independent.
    let best = Math.max(0, ...s.endlessAward ?? []);
    for (const [id, h] of Object.entries(s.his)) {
      const order = Number(id) - 1010000;
      if (h.count > 0 && order > 0 && order <= 1000) best = Math.max(best, order);
    }
    const start = Math.max(1, best - 10);
    const active = !!s.endlessRun?.positions || Object.keys(s.endlessRun?.hp ?? {}).length > 0;
    s.trial = { best, verifiedBest:0, start, next: active ? best + 1 : start, status: active ? 2 : 1,
      passed: Array.from({length: best}, (_, i) => i + 1) };
    player.markDirty('dungeon');
  }
  /**
   * ★ 老存档没有 `endlessAward`（这个字段是补试练塔时新加的）—— 就地补一个空数组。
   *   `player.get()` 只在**首次创建**存档时走工厂，已经落过盘的存档不会经过上面那个
   *   默认值，所以必须在这里兜底，否则 `save.endlessAward.push()` 会抛 undefined。
   */
  if (!Array.isArray(s.endlessAward)) s.endlessAward = [];
  return s;
}
