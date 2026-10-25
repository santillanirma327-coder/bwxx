import type { GameContext } from '../types.ts';
import { enemyUnitsFromBriefs, type FoeBrief } from './battle.ts';
import { MINGZHAO_LOCAL, mingzhaoFloorRule } from './mingzhaoRules.ts';

/** Percentages follow infoCfg.desc; unspecified skill details are explicit local rules. */
export function mingzhaoEnemyUnits(ctx: GameContext, briefs: FoeBrief[], floorId: number) {
  const { day } = mingzhaoFloorRule(floorId);
  const units = enemyUnitsFromBriefs(ctx, briefs, 0, 0, 0, { enabled: false });
  for (const u of units) {
    const t = u.talents!;
    t.tacticsArtifactImmune = true;
    t.runeDungeon = { lifeDamageImmune: true };
    if (day <= 4) t.runeDungeon.realmDirectCut = { realms: [day, 5], pct: 40 };
    if (day >= 5) t.controlImmuneTypes = [...new Set([...(t.controlImmuneTypes ?? []), 1, 5, 6, 23, 26, 38])];
    if (day === 1) t.runeDungeon.selfRevive = { chance: 100, decrease: 20, hpPct: 20 };
    if (day === 2) t.runeDungeon.skillStatus = { ...MINGZHAO_LOCAL.combat.control };
    if (day === 3) { t.runeDungeon.skillHealPct = 10; t.runeDungeon.roundBothHpLossPct = 8; }
    if (day === 4) { t.skillTargetDown = Math.max(1, t.skillTargetDown); t.runeDungeon.roundEnemyAngerLoss = 1; }
    if (day === 5) t.runeDungeon.directCutPct = 70;
    if (day === 6) {
      t.runeDungeon.poisonPowerBonusPct = 300; t.runeDungeon.poisonHealBlock = true;
      t.runeDungeon.skillStatus = { ...MINGZHAO_LOCAL.combat.poison };
    }
  }
  return units;
}
