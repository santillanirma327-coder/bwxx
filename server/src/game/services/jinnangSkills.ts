import type { GameData } from '../../data/configLoader.ts';

interface SilkSkill { skill_id: number; lev: number; desc: string }

/** Candidate fields do not affect combat; duplicate skill families use their highest equipped rank. */
export function equippedSilkSkills(data: GameData, list: unknown): SilkSkill[] {
  const selected = new Map<number, SilkSkill>();
  for (const entry of Array.isArray(list) ? list : []) {
    if (Number(data.record<{ type: number }>('hero_jinnang_data', 'infoBase', Number(entry?.base_id))?.type) !== 2) continue;
    for (const attr of Array.isArray(entry?.exattr) ? entry.exattr : []) {
      if (![34, 35].includes(Number(attr?.type))) continue;
      const row = data.record<SilkSkill>('hero_jinnang_data', 'skillCfg', Number(attr.value));
      if (!row || !Number.isSafeInteger(row.skill_id) || !Number.isSafeInteger(row.lev)) continue;
      if ((selected.get(row.skill_id)?.lev ?? 0) < row.lev) selected.set(row.skill_id, row);
    }
  }
  return [...selected.values()];
}

export interface SilkEffects {
  flat: Record<string, number>;
  hpPer: number;
  dmgPer: number;
  ignoreReductionPct: number;
  openingDamagePct: number;
  openingCutPct: number;
  lowLifeDamagePct: number;
  lowLifeCutPct: number;
  abnormalDamagePct: number;
  roundHealPct: number;
  repeatedCutPct: number;
  roundCutStepPct: number;
  roundDamageStepPct: number;
  cleanseChance: number;
  deathAngerChance: number;
  deathAngerLoss: number;
  deathTeamCutPct: number;
  hitReductionChance: number;
  hitReductionPct: number;
  deathTeamDamageChance: number;
  deathTeamDamagePct: number;
  reviveAttackPct: number;
  reviveEvasionPct: number;
  dodgeCutPct: number;
  controlChancePct: number;
  resistStatusPct: number;
  breakShieldChance: number;
  breakShieldPct: number;
  indirectCutPct: number;
  revealChance: number;
  curseChance: number;
  curseDotPct: number;
  controlShieldCutPct: number;
  hitWeakenChance: number;
  hitWeakenPct: number;
  directThresholdPct: number;
  realmSharePct: number;
  allyReactivateChance: number;
  teamBarrierStepPct: number;
  wearerBarrierBonusPct: number;
  attackStatusChance: Record<number, number>;
  controlResistPct: number;
  reflectBonusPct: number;
  directKillAnger: number;
  skillDrainBonusPct: number;
  lowestHealBonusPct: number;
  healShieldCutPct: number;
  poisonDrainPct: number;
  poisonPowerBonusPct: number;
  poisonExtraRounds: number;
  fireExtraRounds: number;
  dotCutPct: number;
  skillAngerRequirement: number;
  overchargeDamagePct: number;
  lowestThreeHealBonusPct: number;
  normalAlwaysCrit: boolean;
  preferLowestHp: boolean;
  surplusDamageStepPct: number;
  surplusCutStepPct: number;
  dispelInvincibleChance: number;
  openingControlShield: boolean;
  nonlethalShare: boolean;
  shareReductionPct: number;
  shieldCutBonusPct: number;
  singleAngerLoss: number;
  rowAngerLoss: number;
  burnBlocksInvincible: boolean;
  poisonBlocksHealing: boolean;
  killFollowRatePct: number;
  lootSkillAnger: boolean;
  damageDrainPct: number;
  lowestBarrierPct: number;
  beforeActionCutPct: number;
  afterActionCutPct: number;
  skillAngerBarrierPct: number;
  deathStrikeHpPct: number;
  abnormalAngerLoss: number;
  abnormalHpPct: number;
  executionBelowPct: number;
  executionChanceBonus: number;
  burningKillBanChance: number;
  executionBansRevival: boolean;
  linkedActionAngerChance: number;
  linkedInvincibleBlockChance: number;
  femaleConfusionBonus: number;
  maleSkillDamagePct: number;
  femaleReactivateChance: number;
  exactFourDamagePct: number;
  atLeastFourDamagePct: number;
  fewerFourHpPct: number;
  fewerFourHealPct: number;
  skillIgnoreInvincibleShield: boolean;
  skillAfterAnger: number;
  stealthCleanseOthers: boolean;
  fatiguePowerPct: number;
  sleepUnwakeableByInvincibility: boolean;
  cutShieldAngerFromRound: number;
  cutShieldAnger: number;
  allyDeathIndirectPct: number;
  allyDeathIndirectCap: number;
  livingShuDamagePct: number;
  livingOtherDamagePct: number;
  killNextRoundCrit: boolean;
  splitRepeatThreshold: number;
  splitTargetCount: number;
  weakSkillStackChance: number;
}

export type SilkBonus = 'deathCut' | 'deathDamage' | 'reviveAttack' | 'reviveEvasion' |
  'dodgeCut' | 'reductionDown' | 'shieldCut' | 'weaken';
export type SilkState = Partial<Record<SilkBonus, { pct: number; until: number }>>;

export function silkBonus(state: SilkState | undefined, key: SilkBonus, round: number): number {
  const effect = state?.[key];
  return effect && effect.until >= round ? effect.pct : 0;
}

/** Stacking effects refresh their lifetime; the death protection uses the strongest value only. */
export function grantSilkBonus(state: SilkState, key: SilkBonus, pct: number, round: number, duration: number, cap = pct, stack = false) {
  const current = silkBonus(state, key, round);
  state[key] = { pct: Math.min(cap, stack ? current + pct : Math.max(current, pct)), until: round + duration - 1 };
}

/** Numeric effects come from BWXX skill descriptions, including the lower-ranked variants. */
export function silkEffectsOf(data: GameData, list: unknown, heroBaseId?: number, heroLevel = 100): SilkEffects {
  const out: SilkEffects = { flat: {}, hpPer: 0, dmgPer: 0, ignoreReductionPct: 0,
    openingDamagePct: 0, openingCutPct: 0, lowLifeDamagePct: 0, lowLifeCutPct: 0,
    abnormalDamagePct: 0, roundHealPct: 0, repeatedCutPct: 0, roundCutStepPct: 0, roundDamageStepPct: 0,
    cleanseChance: 0, deathAngerChance: 0, deathAngerLoss: 0, deathTeamCutPct: 0, hitReductionChance: 0, hitReductionPct: 0,
    deathTeamDamageChance: 0, deathTeamDamagePct: 0, reviveAttackPct: 0, reviveEvasionPct: 0, dodgeCutPct: 0,
    controlChancePct: 0, resistStatusPct: 0, breakShieldChance: 0, breakShieldPct: 0, indirectCutPct: 0,
    revealChance: 0, curseChance: 0, curseDotPct: 0, controlShieldCutPct: 0, hitWeakenChance: 0, hitWeakenPct: 0,
    directThresholdPct: 0, realmSharePct: 0, allyReactivateChance: 0, teamBarrierStepPct: 0, wearerBarrierBonusPct: 0,
    attackStatusChance: {}, controlResistPct: 0, reflectBonusPct: 0, directKillAnger: 0,
    skillDrainBonusPct: 0, lowestHealBonusPct: 0, healShieldCutPct: 0, poisonDrainPct: 0,
    poisonPowerBonusPct: 0, poisonExtraRounds: 0, fireExtraRounds: 0, dotCutPct: 0,
    skillAngerRequirement: 0, overchargeDamagePct: 0, lowestThreeHealBonusPct: 0, normalAlwaysCrit: false,
    preferLowestHp: false, surplusDamageStepPct: 0, surplusCutStepPct: 0, dispelInvincibleChance: 0, openingControlShield: false,
    nonlethalShare: false, shareReductionPct: 0, shieldCutBonusPct: 0, singleAngerLoss: 0, rowAngerLoss: 0,
    burnBlocksInvincible: false, poisonBlocksHealing: false, killFollowRatePct: 0, lootSkillAnger: false, damageDrainPct: 0,
    lowestBarrierPct: 0, beforeActionCutPct: 0, afterActionCutPct: 0, skillAngerBarrierPct: 0, deathStrikeHpPct: 0,
    abnormalAngerLoss: 0, abnormalHpPct: 0, executionBelowPct: 0, executionChanceBonus: 0,
    burningKillBanChance: 0, executionBansRevival: false, linkedActionAngerChance: 0, linkedInvincibleBlockChance: 0,
    femaleConfusionBonus: 0, maleSkillDamagePct: 0, femaleReactivateChance: 0, exactFourDamagePct: 0,
    atLeastFourDamagePct: 0, fewerFourHpPct: 0, fewerFourHealPct: 0,
    skillIgnoreInvincibleShield: false, skillAfterAnger: 0, stealthCleanseOthers: false,
    fatiguePowerPct: 0, sleepUnwakeableByInvincibility: false, cutShieldAngerFromRound: 0, cutShieldAnger: 0,
    allyDeathIndirectPct: 0, allyDeathIndirectCap: 0, livingShuDamagePct: 0, livingOtherDamagePct: 0, killNextRoundCrit: false,
    splitRepeatThreshold: 0, splitTargetCount: 0, weakSkillStackChance: 0 };
  const addFlat = (key: number, value: number) => { out.flat[String(key)] = (out.flat[String(key)] ?? 0) + value; };
  for (const id of new Set((Array.isArray(list) ? list : []).map(entry => Number(entry?.base_id)))) {
    const row = data.record<{ type: number; desc: string; limit: Record<string, string> }>('hero_jinnang_data', 'infoBase', id);
    if (row?.type !== 1 || heroBaseId !== undefined && Object.keys(row.limit ?? {}).length &&
      !Object.values(row.limit).some(id => Number(id) === heroBaseId)) continue;
    const p = [...String(row.desc).matchAll(/(\d+(?:\.\d+)?)%/g)].map(m => Number(m[1]));
    const growth = row.desc.match(/^(攻击|生命|防御)\+(\d+)，武将等级大于(\d+)级后每提升1级，额外\+(\d+)/);
    if (growth) {
      const value = Number(growth[2]) + Math.max(0, Math.trunc(heroLevel) - Number(growth[3])) * Number(growth[4]);
      for (const key of growth[1] === '攻击' ? [13] : growth[1] === '生命' ? [11] : [29, 30]) addFlat(key, value);
    }
    for (const [label, key] of [['暴击伤害', 18], ['抗暴概率', 78], ['暴击概率', 77], ['伤害', 22], ['免伤', 23], ['技能治疗量', 99]] as const) {
      const match = row.desc.match(new RegExp(`^${label}\\+([\\d.]+)%`));
      if (match) addFlat(key, Number(match[1]) * 100);
    }
    const anger = row.desc.match(/^基础怒气\+(\d+)/);
    if (anger) addFlat(83, Number(anger[1]));
    const statusTypes: Record<number, number> = { 9040010: 6, 9040120: 1, 9040130: 5, 9040170: 8, 9040210: 2, 9050080: 8 };
    const type = statusTypes[id];
    if (type) out.attackStatusChance[type] = (out.attackStatusChance[type] ?? 0) + Number(row.desc.match(/（([\d.]+)\/最大攻击目标数量）%/)?.[1] ?? 0);
    if (id === 9040190) out.controlResistPct += p[0] ?? 0;
    if (id === 9040020) out.reflectBonusPct += p[0] ?? 0;
    if (id === 9040040) out.directKillAnger += Number(row.desc.match(/怒气增加(\d+)点/)?.[1] ?? 0);
    if (id === 9040050) out.skillDrainBonusPct += p[0] ?? 0;
    if (id === 9040060) out.lowestHealBonusPct += p[0] ?? 0;
    if (id === 9040140) out.healShieldCutPct = p[1] ?? 0;
    if (id === 9040180) out.poisonDrainPct += p[0] ?? 0;
    if (id === 9040230) out.poisonPowerBonusPct += Number(row.desc.match(/（([\d.]+)\/最大攻击目标数量）%/)?.[1] ?? 0);
    if (id === 9050070) out.fireExtraRounds += Number(row.desc.match(/持续回合数提升(\d+)回合/)?.[1] ?? 0);
    if (id === 9050130) out.poisonExtraRounds += Number(row.desc.match(/持续回合数提升(\d+)回合/)?.[1] ?? 0);
    if (id === 9060040) out.dotCutPct += p[0] ?? 0;
    if (id === 9050010) { out.skillAngerRequirement = Number(row.desc.match(/怒气提升至(\d+)点/)?.[1] ?? 0); out.overchargeDamagePct = p[0] ?? 0; }
    if (id === 9050020) out.lowestThreeHealBonusPct += p[0] ?? 0;
    if (id === 9050030) out.dispelInvincibleChance += Number(row.desc.match(/（([\d.]+)\/最大攻击目标数量）%/)?.[1] ?? 0);
    if (id === 9050050) out.normalAlwaysCrit = true;
    if (id === 9050090) out.openingControlShield = true;
    if (id === 9050160) out.preferLowestHp = true;
    if (id === 9050180) out.surplusDamageStepPct += p[1] ?? 0;
    if (id === 9050190) out.surplusCutStepPct += p[1] ?? 0;
    if (id === 9050060) out.nonlethalShare = true;
    if (id === 9060010) out.shareReductionPct += p[0] ?? 0;
    if (id === 9040100) out.shieldCutBonusPct += Number(row.desc.match(/（([\d.]+)\/添加免伤盾目标数量）%/)?.[1] ?? 0);
    if (id === 9040220) out.singleAngerLoss += Number(row.desc.match(/怒气额外减少(\d+)点/)?.[1] ?? 0);
    if (id === 9050040) out.rowAngerLoss += Number(row.desc.match(/怒气额外减少(\d+)点/)?.[1] ?? 0);
    if (id === 9050100) out.burnBlocksInvincible = true;
    if (id === 9050110) out.poisonBlocksHealing = true;
    if (id === 9050170) out.killFollowRatePct = p[0] ?? 0;
    if (id === 9060020) out.lootSkillAnger = true;
    if (id === 9050120) out.damageDrainPct += p[0] ?? 0;
    if (id === 9060082) out.lowestBarrierPct = p[0] ?? 0;
    if (id === 9060084) { out.beforeActionCutPct = p[0] ?? 0; out.afterActionCutPct = p[1] ?? 0; }
    if (id === 9060087) out.skillAngerBarrierPct = p[0] ?? 0;
    if (id === 9060088) out.deathStrikeHpPct = p[0] ?? 0;
    if (id === 9060081) out.abnormalAngerLoss = Number(row.desc.match(/怒气减少(\d+)点/)?.[1] ?? 0);
    if (id === 9060083) out.abnormalHpPct = p[0] ?? 0;
    if (id === 9060090) out.executionBelowPct = p[1] ?? 0;
    if (id === 9060100) { out.executionChanceBonus=p[0] ?? 0; out.burningKillBanChance=p[1] ?? 0; out.executionBansRevival=true; }
    if (id === 9060110) out.linkedActionAngerChance=p[0] ?? 0;
    if (id === 9060120) out.linkedInvincibleBlockChance=p[0] ?? 0;
    if (id === 9060130) { out.femaleConfusionBonus=p[0] ?? 0; out.maleSkillDamagePct+=p[1] ?? 0; }
    if (id === 9060140) { out.exactFourDamagePct=p[0] ?? 0; out.fewerFourHpPct=p[1] ?? 0; }
    if (id === 9060150) { out.femaleReactivateChance=p[0] ?? 0; out.maleSkillDamagePct+=p[1] ?? 0; }
    if (id === 9060180) { out.atLeastFourDamagePct=p[0] ?? 0; out.fewerFourHealPct=p[1] ?? 0; }
    if (id === 9060160) { out.skillIgnoreInvincibleShield=true; out.skillAfterAnger=Number(row.desc.match(/怒气增加(\d+)点/)?.[1] ?? 0); }
    if (id === 9060170) out.stealthCleanseOthers=true;
    if (id === 9060190) out.fatiguePowerPct=p[0] ?? 0;
    if (id === 9060210) out.sleepUnwakeableByInvincibility=true;
    if (id === 9060230) { out.cutShieldAngerFromRound=Number(row.desc.match(/第(\d+)回合/)?.[1] ?? 0); out.cutShieldAnger=Number(row.desc.match(/回复(\d+)点怒气/)?.[1] ?? 0); }
    if (id === 9060220) { out.allyDeathIndirectPct=p[0] ?? 0; out.allyDeathIndirectCap=Number(row.desc.match(/最多叠加(\d+)次/)?.[1] ?? 0); }
    if (id === 9060240) { out.livingShuDamagePct=p[0] ?? 0; out.livingOtherDamagePct=p[1] ?? 0; }
    if (id === 9060260) { out.directKillAnger+=Number(row.desc.match(/回复自身(\d+)点怒气/)?.[1] ?? 0); out.killNextRoundCrit=true; }
    if (id === 9060200) { out.splitRepeatThreshold=Number(row.desc.match(/累计达到(\d+)点/)?.[1] ?? 0); out.splitTargetCount=Number(row.desc.match(/提升至(\d+)名/)?.[1] ?? 0); }
    if (id === 9060250) out.weakSkillStackChance=p[0] ?? 0;
    if (id === 9060060) out.directThresholdPct = p[0] ?? 0;
    if (id === 9060070) out.realmSharePct = p[0] ?? 0;
    if (id === 9060085) out.allyReactivateChance = p[0] ?? 0;
    if (id === 9060086) { out.teamBarrierStepPct = p[0] ?? 0; out.wearerBarrierBonusPct = p[1] ?? 0; }
  }
  for (const row of equippedSilkSkills(data, list)) {
    const percentages = [...String(row.desc).matchAll(/(\d+(?:\.\d+)?)%/g)].map(m => Number(m[1]));
    const a = percentages[0] ?? 0, b = percentages[1] ?? 0;
    switch (row.skill_id) {
      case 101: out.hpPer += a * 100; out.dmgPer -= b * 100; break;
      case 102: out.dmgPer += a * 100; out.hpPer -= b * 100; break;
      case 103: addFlat(18, a * 100); break;
      case 104: addFlat(70, a * 100); break;
      case 105: addFlat(82, a * 100); break;
      case 106: addFlat(79, a * 100); break;
      case 107: out.ignoreReductionPct = a; break;
      case 108: out.openingDamagePct = a; break;
      case 109: out.openingCutPct = a; break;
      case 110: out.lowLifeDamagePct = b; break;
      case 111: out.lowLifeCutPct = b; break;
      case 112: out.abnormalDamagePct = a; break;
      case 113: out.cleanseChance = a; break;
      case 114: out.deathAngerChance = a; out.deathAngerLoss = Number(row.desc.match(/怒气减少(\d+)点/)?.[1] ?? 0); break;
      case 115: out.deathTeamCutPct = a; break;
      case 116: out.roundHealPct = a; break;
      case 117: out.hitReductionChance = a; out.hitReductionPct = b; break;
      case 118: out.repeatedCutPct = a; break;
      case 119: out.deathTeamDamageChance = a; out.deathTeamDamagePct = b; break;
      case 120: out.reviveAttackPct = a; break;
      case 121: out.reviveEvasionPct = a; break;
      case 122: addFlat(85, a * 100); out.roundCutStepPct = b; break;
      case 123: out.dodgeCutPct = a; break;
      case 124: out.roundDamageStepPct = a; break;
      case 125: addFlat(77, -a * 100); out.controlChancePct = b; break;
      case 126: out.resistStatusPct = a; break;
      case 127: out.breakShieldChance = a; out.breakShieldPct = b; break;
      case 128: out.indirectCutPct = a; break;
      case 129: out.revealChance = a; break;
      case 130: out.curseChance = a; out.curseDotPct = b; break;
      case 131: out.controlShieldCutPct = a; break;
      case 132: out.hitWeakenChance = a; out.hitWeakenPct = b; break;
    }
  }
  return out;
}
