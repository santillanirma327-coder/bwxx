import type { Player } from '../player.ts';
import { assertMingzhaoScoreState } from './mingzhaoScoreStateValidation.ts';

export interface TeamRow {
  type: number;
  pos_list: { pos: number; id: number }[];
}

export interface MingzhaoSave {
  /** 本周积分起点（上海周一00:00）；永久难度解锁不随周重置 */
  weekStart: number;
  /** 本周积分（`R11150.week_score`）*/
  score: number;
  /** 已通关层：`infoCfg.id` -> 1 */
  floors: Record<string, number>;
  /** 当前所在层（`R11150.cur_id`）；0 = 还没打过，用最小 id */
  curId: number;
  /** 今日剩余**免费**挑战次数（`R11150.fight_times`）*/
  fightTimes: number;
  /** 今日剩余**可购**次数（`R11150.buy_times`）*/
  buyTimes: number;
  /** 次数重置用的"今天"（`YYYY-MM-DD`，上海时区）*/
  dayKey: string;
  /** 最近一次得分时间（同分按先达成排名，见 `15025` 第 1 条）*/
  scoreTime: number;
  /** Last successful floor, distinct from curId which points at the next floor. */
  lastClearId?: number;
  /** Latest settled challenge, win or loss; SQL records commit with this reference and rewards. */
  lastBattle?: { floorId: number; records: number[] };
  /** `S11156` 存的两套布阵 */
  teams: TeamRow[];
  /** 战令经验（`R20920.exp`）*/
  zlExp: number;
  /** 已领的 `order_award.value` */
  zlClaimed: number[];
  /** Credential epoch: compatibility start at first eligible visit, duration from order_days.days. */
  zlTermId?: number;
  zlStart?: number;
  zlEnd?: number;
  zlAdv?: number;
  zlAdvClaimed?: number[];
  /** 累计通关次数（日志用）*/
  totalPass: number;
}

export function getMingzhaoSave(player: Player): MingzhaoSave {
  assertMingzhaoScoreState(player);
  const s = player.get<MingzhaoSave>('mingzhao', () => ({
    weekStart: 0,
    score: 0,
    floors: {},
    curId: 0,
    fightTimes: -1,
    buyTimes: -1,
    dayKey: '',
    scoreTime: 0,
    teams: [],
    zlExp: 0,
    zlClaimed: [],
    totalPass: 0,
  }));
  s.weekStart ??= 0;
  s.dayKey ??= '';
  s.fightTimes ??= -1;
  s.buyTimes ??= -1;
  s.floors ??= {};
  s.scoreTime ??= 0;
  s.teams ??= [];
  s.zlClaimed ??= [];
  s.score = Number(s.score ?? 0);
  s.curId = Number(s.curId ?? 0);
  s.zlExp = Number(s.zlExp ?? 0);
  s.totalPass = Number(s.totalPass ?? 0);
  return s;
}

