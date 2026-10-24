import type { GameData } from '../../data/configLoader.ts';
import type { BattleUnit } from './battle.ts';

export interface MazeRelicState {
  relics: Record<string, number>;
  relic_wins: Record<string, number>;
  relic_acquired_wins?: Record<string, number[]>;
  wins: number;
  layer: number;
  potions: number;
}
export interface MazeEffects {
  groups: Map<number, number[]>;
  frontCollapse: number;
  guardianUsed?: boolean;
  guardianPending?: boolean;
  guardianEndRound?: number;
  shieldTriggered?: boolean;
  reviveCount?: number;
  roundShield?: number;
  vulnerabilityRound?: number;
  vulnerabilityPct?: number;
  poison: { source: BattleUnit; attack: number }[];
}

export function mazeValue(unit: BattleUnit, group: number, slot = 0): number {
  return unit.maze?.groups.get(group)?.[slot] ?? 0;
}

/** Parse the installed BWXX descriptions; percentages remain percentage points. */
export function applyMazeRelics(data: GameData, state: MazeRelicState, ours: BattleUnit[], foes: BattleUnit[]): void {
  const groups = new Map<number, number[]>();
  let atk = 0, hp = 0;
  let valuable = 0;
  for (const [id, count] of Object.entries(state.relics)) {
    const row = data.record<any>('maze_data', 'maze_drop_data', id);
    if (!row || !Number.isInteger(count) || count < 1) continue;
    const group = Number(row.group);
    const values = [...String(row.detail).matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map(m => +m[1]);
    const old = groups.get(group) ?? [];
    values.forEach((v, i) => old[i] = (old[i] ?? 0) + v * count);
    // Non-percentage effects use explicit values, rather than numbers in star gates.
    if (group === 32) old[0] = (old[0] ?? 0) + Number(String(row.detail).match(/增加(\d+)点/)?.[1] ?? 0) * count;
    if (!values.length && group !== 32) old[0] = (old[0] ?? 0) + count;
    groups.set(group, old);
    if (Number(row.color) >= 2) valuable += count;
    if (group === 17 || group === 18) {
      const acquired = state.relic_acquired_wins?.[id] ?? [];
      const bonus = Array.from({ length: count }, (_, i) => Math.min(values[1],
        Math.max(0, state.wins - (acquired[i] ?? state.relic_wins[id] ?? state.wins)) * values[0])).reduce((a, b) => a + b, 0);
      if (group === 17) atk += bonus; else hp += bonus;
    }
  }
  const v = (g: number, slot = 0) => groups.get(g)?.[slot] ?? 0;
  atk += state.layer === 3 ? v(31) : 0;
  hp += state.layer === 3 ? v(31) : 0;
  atk += Math.min(v(42, 1), state.potions * v(42));
  const collection = Math.min(v(27, 2), valuable * v(27));
  hp += collection;
  const pearlCount = Object.entries(state.relics).reduce((n, [id, count]) => n +
    (Number(data.record<any>('maze_data', 'maze_drop_data', id)?.group) === 46 ? count : 0), 0);
  // Pearl thresholds accumulate; the amplifier doubles each unlocked effect once.
  const pearl = v(47) ? 2 : 1;
  const countries = [0, 1, 2, 3, 4].map(r => ours.filter(u => u.realm === r).length);
  const add = (u: BattleUnit, key: number, pct: number) => {
    u.combatAttrs ??= new Map();
    u.combatAttrs.set(key, (u.combatAttrs.get(key) ?? 0) + Math.round(pct * 100));
  };
  for (const unit of ours) {
    unit.maze = { groups, frontCollapse: 0, poison: [] };
    const healthy = unit.hp / unit.hp_max > .95;
    unit.atk = Math.max(1, Math.round(unit.atk * (1 + (atk + (healthy ? v(43) : 0)) / 100)));
    const hpRatio = unit.hp / unit.hp_max;
    unit.hp_max = Math.max(1, Math.round(unit.hp_max * (1 + hp / 100)));
    unit.hp = Math.round(unit.hp_max * hpRatio);
    unit.def = Math.round(unit.def * (1 + collection / 100));
    unit.spellDef = Math.round(unit.spellDef * (1 + collection / 100));
    const career = Number(data.record<any>('hero_data', 'heroBase', unit.base_id)?.career);
    add(unit, 82, countries[1] * v(2)); add(unit, 79, countries[2] * v(4));
    unit.critRateBonus += (countries[3] * v(6) + v(11) + (unit.pos > 3 ? v(20, 1) : 0) + (pearlCount >= 4 ? 40 * pearl : 0)) * 100;
    unit.antiCritBonus += countries[4] * v(8) * 100;
    add(unit, 18, v(12)); add(unit, 79, v(15) + (unit.pos <= 3 ? v(19, 1) : 0));
    add(unit, 22, v(13) + ([1, 2].includes(career) ? v(9) : 0) + (unit.pos > 3 ? v(20) : 0) + (pearlCount >= 3 ? 25 * pearl : 0));
    add(unit, 23, v(14) + ([3, 4].includes(career) ? v(10) : 0) + (unit.pos <= 3 ? v(19) : 0) + (pearlCount >= 2 ? 15 * pearl : 0));
    const t = unit.talents;
    if (!t) continue;
    const gates: [number, number, number][] = [
      [48,105010,5],[49,105020,5],[50,105030,5],[51,105040,6],[52,105050,6],[53,105060,6],[54,105070,5],[55,105080,9],[56,105130,5],
      [57,205010,5],[58,205020,5],[59,205030,6],[60,205040,5],[61,205050,9],[62,205060,5],[63,205070,5],[64,205080,5],[65,205130,10],
      [66,305010,5],[67,305020,5],[68,305030,6],[69,305040,9],[70,305050,0],[71,305060,5],[72,305070,6],[73,305080,5],
      [74,405010,6],[75,405020,9],[76,405030,10],[77,405040,6],[78,405050,6],[79,405060,10],[80,405070,5],[81,405080,5],
    ];
    unit.maze.groups = new Map(groups);
    for (const [g, base, stars] of gates) if (unit.base_id !== base || unit.star < stars || g === 70 && !t.invincibleDrainAllies)
      unit.maze.groups.set(g, [0]);
    const active = (g: number, base: number, stars: number) => v(g) > 0 && unit.base_id === base && unit.star >= stars;
    if (active(48, 105010, 5)) t.skillMissingEnemyPct += 15;
    if (active(49, 105020, 5)) t.freeSkillChance = 100;
    if (active(50, 105030, 5) || active(56, 105130, 5) || active(63, 205070, 5)) add(unit, 22, 15);
    if (active(52, 105050, 6)) t.receiveHealCount = 6;
    if (active(53, 105060, 6)) t.reflectPct += 50;
    if (active(57, 205010, 5)) {
      if (t.normalDamageUp) t.normalDamageUp = { ...t.normalDamageUp, pct: Math.max(20, t.normalDamageUp.pct) };
      if (unit.anger_info.selfDmgUp) unit.anger_info = { ...unit.anger_info,
        selfDmgUp: { ...unit.anger_info.selfDmgUp, pct: Math.max(20, unit.anger_info.selfDmgUp.pct) } };
    }
    if (active(59, 205030, 6)) t.receiveHealPct *= 2;
    if (active(61, 205050, 9)) t.skillTeamScope = 'all';
    if (active(65, 205130, 10)) t.unyieldRounds++;
    if (active(64, 205080, 5)) t.lostHpCritDamagePct += 5;
    if (active(66, 305010, 5)) t.missingEnemyDamagePct += 15;
    if (active(72, 305070, 6)) t.burnSkillDamagePct += 50;
    if (active(77, 405040, 6)) t.normalHitAngerDown++;
    if (active(80, 405070, 5)) t.skillStatus = '添加麻痹状态，持续1回合';
  }
  for (const unit of foes) {
    unit.maze = { groups: new Map(), frontCollapse: 0, poison: [] };
    add(unit, 85, -v(16));
  }
}
