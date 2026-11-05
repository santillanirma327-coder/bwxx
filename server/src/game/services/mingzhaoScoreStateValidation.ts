import type { Player } from '../player.ts';
import { assertMingzhaoQuotaSave, mingzhaoQuotaLimitsFor, type MingzhaoQuotaLimits } from './mingzhaoQuotaStateValidation.ts';
import { assertMingzhaoOrderSave } from './mingzhaoOrderStateValidation.ts';
import { assertMingzhaoProgressSave } from './mingzhaoProgressStateValidation.ts';
import { assertMingzhaoTeamSave } from './mingzhaoTeamStateValidation.ts';
import { assertMingzhaoReplaySave } from './mingzhaoReplayStateValidation.ts';

type ScoreSave = { weekStart?: number; score?: number };
function fail(): never { throw Error('冥沼积分存档异常，请联系管理员修复'); }

/** Original11150 score is int32; weekly resets may lower score only in a later epoch. */
export function assertMingzhaoScoreSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    for (const key of ['weekStart', 'score']) {
      const n = (value as Record<string, unknown>)[key];
      if (n !== undefined && (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 0x7fffffff)) fail();
    }
  }
  const before = previous as ScoreSave | undefined, after = raw as ScoreSave | undefined;
  const oldWeek = before?.weekStart ?? 0, newWeek = after?.weekStart ?? 0;
  if (newWeek < oldWeek || (newWeek === oldWeek && (after?.score ?? 0) < (before?.score ?? 0))) fail();
}

/** Inspect SQL independently, then pending evidence; never repair or create a missing module. */
export function assertMingzhaoScoreState(player: Player, limits?: MingzhaoQuotaLimits): void {
  const configured = mingzhaoQuotaLimitsFor(player.repo, limits);
  // All readers install the complete guard, so a later score-only query cannot
  // remove quota protection or forget the current world's configured maxima.
  const validate = (raw: unknown, previous?: unknown) => {
    assertMingzhaoScoreSave(raw, previous);
    assertMingzhaoQuotaSave(raw, previous, configured);
    assertMingzhaoOrderSave(raw, previous);
    assertMingzhaoProgressSave(raw, previous);
    assertMingzhaoTeamSave(raw, previous);
    assertMingzhaoReplaySave(raw, previous);
  };
  player.repo.setModuleValidator('mingzhao', validate);
  const durable = player.repo.loadModule<unknown>(player.rid, 'mingzhao', undefined);
  if (durable === undefined && player.repo.listModules(player.rid).includes('mingzhao')) fail();
  validate(durable);
  validate(player.read('mingzhao'), durable);
}
