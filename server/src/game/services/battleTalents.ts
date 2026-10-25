import type { GameData } from '../../data/configLoader.ts';
import { weaponTalentDesc } from './weaponTalents.ts';

export interface BattleTalents {
  /** Encounter-only passives live with talents so real exile suspends them too. */
  runeDungeon?: {
    lifeDamageImmune?: boolean;
    directCutPct?: number;
    realmDirectCut?: { realms: number[]; pct: number };
    selfRevive?: { chance: number; decrease: number; hpPct: number };
    skillHealPct?: number;
    skillStatus?: { id: number; rounds: number; chance: number };
    roundBothHpLossPct?: number;
    roundEnemyAngerLoss?: number;
    poisonPowerBonusPct?: number;
    poisonHealBlock?: boolean;
  };
  tacticsControlRefund?: { pct: number; cap: number };
  tacticsHotAnger?: { chance: number; amount: number };
  tacticsEnemyAngerLoss?: { amount: number; cap: number };
  tacticsReceiveTeamAnger?: { amount: number; cap: number };
  tacticsStatusLifeCostPct?: number;
  tacticsDamageHealCut?: { pct: number; rounds: number };
  tacticsPoisonClearDamagePct?: number;
  tacticsAllyClearSame?: boolean;
  tacticsCopyBarrierPct?: number;
  tacticsArtifactImmune?: boolean;
  tacticsReceiveReactivate?: { chance: number; step: number; bonus: number; cap: number };
  tacticsRepeatDamagePct?: number;
  tacticsAbnormalSelfCutPct?: number;
  tacticsAbnormalTargetDamagePct?: number;
  tacticsSingleSkillHealPct?: number;
  tacticsWaitAnger?: { below: number; add: number };
  tacticsAllyDeathDamage?: { pct: number; cap: number };
  tacticsDeathAngerShare?: boolean;
  tacticsSameEnemyCutPct?: number;
  tacticsRoundActionHealPct?: number;
  tacticsRoundDamage?: { pct: number; cap: number };
  tacticsHighestAngerDown?: number;
  tacticsEqualAnger?: number;
  tacticsRoundRecovery?: { below: number; heal: number; damage: number };
  tacticsGenderReaction?: { maleCut: number; femaleAnger: number };
  tacticsRealmActionDamage?: { pct: number; cap: number };
  tacticsIdleAnger?: number;
  tacticsLowHpHeal?: { below: number; heal: number };
  tacticsSkillCleanseLowest?: boolean;
  tacticsLowAngerSkillPenalty?: number;
  tacticsTreatBurning?: boolean;
  tacticsBarrierBoostPct?: number;
  tacticsSkillRealmBarrierPct?: number;
  tacticsLowHpBarrierPct?: number;
  tacticsDamageBarrierPct?: number;
  tacticsBarrierCutPct?: number;
  tacticsAngerRoundSkill?: { damage: number };
  tacticsOverflowBarrierPct?: number;
  tacticsAllyRepeatBarrier?: { pct: number; cap: number };
  tacticsShieldBypassPct?: number;
  shieldBypassPct?: number;
  tacticsFirstOutputSkillImmune?: boolean;
  tacticsBorrowAnger?: { pct: number; cap: number };
  tacticsReceiveAllyBarrierPct?: number;
  tacticsCritTeamBarrier?: { chance: number; pct: number; realmBonus: number };
  tacticsRoundRealmCritPct?: number;
  controlImmuneTypes?: number[];
  dotDamageCutPct?: number;
  artifactLifeImmune?: boolean;
  skillAnger: number;
  normalAnger: number;
  actionAnger: number;
  skillTeamAnger: number;
  skillTeamScope: 'all' | 'back';
  skillRealmLowestAnger?: { realm: number; count: number; amount: number };
  skillTargetDown: number;
  normalTargetDown: number;
  skillStunEndAngerDown?: number;
  controlSkillAngerDown?: { type: number; amount: number };
  freeSkillChance: number;
  extraNormal: boolean;
  killExtraNormal: boolean;
  killAnger: number;
  killHealPct: number;
  killDamagePct: number;
  killCritPct: number;
  killCritDamagePct: number;
  critDrainPct: number;
  confuseKillAnger: number;
  confuseKillHealPct: number;
  ignoreLinkShare: boolean;
  linkShareReductionPct: number;
  burnSkillLinkShareReductionPct?: number;
  openingDispelControlShieldChance: number;
  skillHighestStunChance: number;
  skillLowestRealmStun?: { realm: number; chancePerAlly: number };
  suppressedHpPct: number;
  suppressionTransferChance: number;
  abnormalSkillAngerDown: number;
  firstRoundCritDamagePct: number;
  criticalSkillHpPct: number;
  stunShuDamagePct: number;
  repeatNormalHpPct: number;
  skillRepeatNormalHpPct?: number;
  roundRepeatAngerEvery: number;
  maleSkillCritDamagePct: number;
  burningSkillAlwaysHit: boolean;
  femaleBurnIndirectPct: number;
  stealthCritPct: number;
  stealthCritDamagePct: number;
  stealthSkillChance: number;
  stealthExtraChance: number;
  stealthCleanse: boolean;
  enemyDeathDamagePct: number;
  enemyDeathSkill?: { rate: number; hpPct: number };
  weakKillDamagePct: number;
  openingTeamDamagePct: number;
  skillTeamDamage?: { chance: number; outputChance: number; pct: number; rounds: number; cap: number };
  retaliationSkill?: { pct: number; burnPct: number };
  executeSplashPct: number;
  overflow?: { pct: number; target: 'highestHp' | 'castLowestHp' | 'linkedLowestPct'; indirect: boolean };
  livingRealmDamage?: { realm: number; pct: number; othersOnly: boolean };
  lowAngerSkillDamage?: { below: number; pct: number };
  highAngerSkillDown?: { above: number; amount: number };
  firstRoundCrit: boolean;
  extraNormalCrit: boolean;
  alwaysCrit: boolean;
  ignoreInvincible: boolean;
  firstRoundDamagePct: number;
  normalDamageUp?: { pct: number; rounds: number };
  normalCutUpPct: number;
  receiveSkillHealHpPct: number;
  receiveSelfDrain?: { normal: number; skill: number };
  receiveHealRealm?: { realm: number; pct: number; clearPoison: boolean };
  healRealm?: { realm: number; pct: number; cleanseLowest: boolean };
  skillSelfHealAnger: number;
  normalHealControlShield: boolean;
  drainControlShield: boolean;
  skillRealmTopDamage?: { realm: number; count: number; pct: number; rounds: number };
  skillRealmTopAnger?: { realm: number; amount: number };
  hotRounds: number;
  normalHotHpPct: number;
  hotRealmExtraRound: boolean;
  hotRealmPalsyImmune: boolean;
  cutExpiryHealPct: number;
  invincibleRemovalHeal?: { realm: number; pct: number };
  skillLifeCostPct: number;
  skillLifeDamageFactor: number;
  lowHpDrain?: { below: number; pct: number };
  tornRoundHealPct: number;
  turnCleanseChance: number;
  tornCounter: boolean;
  tornDeathHealPct: number;
  skillDamageStackPct: number;
  damageAfterSkillPct?: number;
  damageAfterSkillCap?: number;
  clearSkillStackOnNormal: boolean;
  skillStatus: string;
  normalStatus: string;
  skillShield: string;
  invincibleAllyRounds: number;
  invincibleAllyAnger?: number;
  skillDrainPct: number;
  skillSelfDrainPct?: number;
  skillDrainCount: number;
  dotPowerPct: number;
  reflectPct: number;
  receiveHealPct: number;
  receiveHealCount: number;
  normalHitAngerDown: number;
  skillHotPct: number;
  normalHotPct: number;
  lostHpDamagePct: number;
  lostHpCritPct: number;
  burnSkillDamagePct: number;
  burnNormalDamagePct: number;
  burnSkillCritPct: number;
  burnIncomingCutPct: number;
  burningReceiveAnger?: number;
  burnSkillDrainPct: number;
  burnSkillAdjacentCleanse?: { realm: number; types: number[] };
  burnNormalDrainPct: number;
  firstRoundInvincible: boolean;
  invincibleRenewalPct?: number;
  killNextRoundCrit: boolean;
  abnormalDamagePct: number;
  linkSharePct: number;
  suppressedTeamDamagePct: number;
  maleSkillCrit: boolean;
  maleSkillHpPct: number;
  skillTargetCount: number;
  skillMissingEnemyPct: number;
  skillFrontAnger: number;
  skillCareerAnger: boolean;
  skillHpByAnger?: { base: number; factor: number; cap: number };
  receiveStatus: { chance: number; name: string; trigger: 'normal' | 'skill' | 'direct'; adjacentUnburned?: boolean; rounds?: number; livingOnly?: boolean }[];
  normalReceiveAnger: number;
  skillOtherTeamAnger: number;
  roundAngerBelow?: { below: number; add: number };
  actionAttackPct: number;
  lostHpAttackPct: number;
  lostHpCritDamagePct: number;
  missingEnemyDamagePct: number;
  burnCritPct: number;
  statusChance?: { name: string; chance: number; additive: boolean };
  silenceMissingTargets?: { capacity: number; pct: number };
  skillSilenceAnger?: number;
  skillTargetReduction: number;
  skillDamageBonusPct: number;
  cutShieldPct: number;
  invincibleDrainAllies: number;
  fatigueExtraRounds: number;
  femaleCleanseCount: number;
  femaleShield?: { count: number; pct: number; rounds: number };
  maleHpCountBonusPct: number;
  burningKillHealPct: number;
  burnHitAnger: number;
  burningSkillAnger?: number;
  maleHitAnger: number;
  femaleHitAnger: number;
  femaleAllyAnger: number;
  stealthAnger: number;
  healMissingHpPct: number;
  refundAngerRounds: number;
  deathStun: boolean;
  weaponFollowSkill?: { chance: number; onKill: boolean; rate: number; count: number };
  maleExtraHpPct: number;
  sleepBreakHpPct: number;
  sleepSkipAttackPct: number;
  sleepDeathStatus?: { chance: number; rounds: number };
  openingIntimidation?: { chance: number; damageCut: number; critDamageCut: number; rounds: number };
  lowestCut?: { count: number; pct: number; rounds: number };
  cutActionShieldPct: number;
  cooperateCount: number;
  cooperateAnger: number;
  allyCritNormal: boolean;
  allyActionSkillEvery: number;
  allyCritSkill?: { sameChance: number; otherChance: number; rate: number };
  realmActionBonus?: { anger: number; damage: number; cap: number };
  roundShareAnger: boolean;
  deathSkill: boolean;
  deathHealPct: number;
  deathBurnStun: boolean;
  revivePct: number;
  reviveRealmPct: number;
  allyDeathSkill: boolean;
  allyDeathRepeat: boolean;
  alwaysHit: boolean;
  skillAlwaysHit: boolean;
  angerImmune: boolean;
  burningSourceImmuneTypes?: number[];
  burningSourceAngerImmune?: boolean;
  weiAngerReserve: boolean;
  repeatSkill?: { chance: number; rate: number; onKill: boolean; isMagic: boolean; noTraits?: boolean };
  guaranteedSkillRounds: number;
  dodgeFollowSkill: boolean;
  skillCountIndirectPct: number;
  repeatSkillDamagePct: number;
  repeatSkillBonusPct: number;
  burnNormalStunChance: number;
  killStealth: boolean;
  killSplashPct: number;
  killWeaken: boolean;
  skillCleanse: boolean;
  burnRealmAnger: boolean;
  skillReactivate: boolean;
  lifeForAnger: boolean;
  unyieldRounds: number;
  unyieldAbsorbPct: number;
  linkAnger: boolean;
  fatigueBurnTeamBonus?: { damage: number; critical: number };
  fatigueActionBarrierPct?: number;
  fatigueHealCut?: { pct: number; rounds: number; cap: number };
}

// Use the unlocked detailed talent rows, whose durations can differ from the overview.
export function battleTalentsOf(data: GameData, hero: {
  base_id: number; star?: number; stage?: number; wake_lev?: number; weapon_list?: unknown;
  tactics_list?: { pos: number; base_id: number }[];
}): BattleTalents {
  const out: BattleTalents = {
    skillAnger: 0, normalAnger: 0, actionAnger: 0, skillTeamAnger: 0, skillTeamScope: 'all',
    skillTargetDown: 0, normalTargetDown: 0, freeSkillChance: 0, extraNormal: false,
    killExtraNormal: false, killAnger: 0, killHealPct: 0, killDamagePct: 0, killCritPct: 0,
    killCritDamagePct: 0, firstRoundCrit: false, extraNormalCrit: false, alwaysCrit: false,
    critDrainPct: 0, confuseKillAnger: 0, confuseKillHealPct: 0,
    ignoreLinkShare: false, linkShareReductionPct: 0, openingDispelControlShieldChance: 0,
    skillHighestStunChance: 0, stunShuDamagePct: 0,
    suppressedHpPct: 0, suppressionTransferChance: 0, abnormalSkillAngerDown: 0,
    firstRoundCritDamagePct: 0, criticalSkillHpPct: 0,
    repeatNormalHpPct: 0, roundRepeatAngerEvery: 0, maleSkillCritDamagePct: 0,
    burningSkillAlwaysHit: false, femaleBurnIndirectPct: 0,
    stealthCritPct: 0, stealthCritDamagePct: 0, stealthSkillChance: 0, stealthExtraChance: 0, stealthCleanse: false,
    enemyDeathDamagePct: 0, weakKillDamagePct: 0, openingTeamDamagePct: 0,
    executeSplashPct: 0,
    ignoreInvincible: false, firstRoundDamagePct: 0, skillDamageStackPct: 0,
    clearSkillStackOnNormal: false, skillStatus: '', normalStatus: '', skillShield: '',
    invincibleAllyRounds: 0, skillDrainPct: 0, skillDrainCount: 1, dotPowerPct: 0, reflectPct: 0,
    receiveHealPct: 0, receiveHealCount: 0, normalHitAngerDown: 0, skillHotPct: 0, normalHotPct: 0,
    lostHpDamagePct: 0, lostHpCritPct: 0, burnSkillDamagePct: 0, burnNormalDamagePct: 0,
    burnSkillCritPct: 0, burnIncomingCutPct: 0, burnSkillDrainPct: 0, burnNormalDrainPct: 0,
    firstRoundInvincible: false, killNextRoundCrit: false, abnormalDamagePct: 0, linkSharePct: 0,
    suppressedTeamDamagePct: 0, maleSkillCrit: false, maleSkillHpPct: 0, skillTargetCount: 0,
    skillMissingEnemyPct: 0, skillFrontAnger: 0, skillCareerAnger: false, receiveStatus: [],
    normalReceiveAnger: 0, skillOtherTeamAnger: 0, actionAttackPct: 0, lostHpAttackPct: 0,
    lostHpCritDamagePct: 0, missingEnemyDamagePct: 0, burnCritPct: 0, skillTargetReduction: 0,
    skillDamageBonusPct: 0, cutShieldPct: 0, invincibleDrainAllies: 0, fatigueExtraRounds: 0,
    femaleCleanseCount: 0, maleHpCountBonusPct: 0,
    burningKillHealPct: 0, burnHitAnger: 0, maleHitAnger: 0, femaleHitAnger: 0,
    femaleAllyAnger: 0, stealthAnger: 0, healMissingHpPct: 0, refundAngerRounds: 0,
    deathStun: false, maleExtraHpPct: 0, sleepBreakHpPct: 0, sleepSkipAttackPct: 0,
    cutActionShieldPct: 0,
    cooperateCount: 0, cooperateAnger: 0, allyCritNormal: false,
    allyActionSkillEvery: 0, roundShareAnger: false,
    deathSkill: false, deathHealPct: 0, deathBurnStun: false, revivePct: 0,
    reviveRealmPct: 0, allyDeathSkill: false, allyDeathRepeat: false,
    alwaysHit: false, skillAlwaysHit: false, angerImmune: false, weiAngerReserve: false,
    guaranteedSkillRounds: 0, dodgeFollowSkill: false,
    skillCountIndirectPct: 0, repeatSkillDamagePct: 0, repeatSkillBonusPct: 0, burnNormalStunChance: 0,
    killStealth: false, killSplashPct: 0, killWeaken: false,
    skillCleanse: false, burnRealmAnger: false, skillReactivate: false,
    lifeForAnger: false, unyieldRounds: 0, unyieldAbsorbPct: 0, linkAnger: false,
    normalCutUpPct: 0, receiveSkillHealHpPct: 0, skillSelfHealAnger: 0,
    normalHealControlShield: false, drainControlShield: false, hotRounds: 2,
    normalHotHpPct: 0, hotRealmExtraRound: false, hotRealmPalsyImmune: false, cutExpiryHealPct: 0,
    skillLifeCostPct: 0, skillLifeDamageFactor: 0, tornRoundHealPct: 0, turnCleanseChance: 0,
    tornCounter: false, tornDeathHealPct: 0,
  };
  // Activity boss passives have skill rows instead of player unlockable talent rows.
  const activityBoss = data.sheet<any>('year_beast_data', 'base');
  if (hero.base_id === Number(activityBoss.show_figure?.val)) {
    const body = String(data.record<any>('skill_data', 'skillData', Number(activityBoss.skill3_show?.val))?.desc ?? '');
    const control = String(data.record<any>('skill_data', 'skillData', Number(activityBoss.skill4_show?.val))?.desc ?? '');
    if (/免疫神器百分比伤害/.test(body)) out.artifactLifeImmune = true;
    out.dotDamageCutPct = Number(body.match(/持续伤害效果降低([\d.]+)%/)?.[1] ?? 0);
    if (/免疫控制.*麻痹.*沉默.*眩晕.*沉睡/.test(control)) out.controlImmuneTypes = [1, 5, 6, 38];
  }
  const level = Number(data.record<any>('hero_talent_data', 'talent_level',
    Number(hero.star ?? 0) * 10 + Number(hero.stage ?? 0))?.level ?? 0);
  for (let i = 6; i <= Math.min(level, 10); i++) {
    const row = data.record<any>('hero_talent_data', 'talent', hero.base_id * 100 + i);
    if (!row?.performance) continue;
    const d = String(hero.wake_lev ? row.waked_dec || row.dec : row.dec).replace(/<[^>]*>/g, '').split('激活：')[1] ?? '';
    let m: RegExpMatchArray | null;
    if ((m = d.match(/敌方武将被击杀后，徐庶会再次施放技能，攻击敌方两纵排，对其造成原伤害([\d.]+)%法术伤害/)))
      out.enemyDeathSkill = { rate: +m[1], hpPct: Number(d.match(/额外造成生命上限([\d.]+)%伤害/)?.[1] ?? 0) };
    if ((m = d.match(/同时处于疲劳状态与燃烧状态.*己方吴国武将.*伤害提升([\d.]+)%，暴击伤害提升([\d.]+)%/)))
      out.fatigueBurnTeamBonus = { damage: +m[1], critical: +m[2] };
    if ((m = d.match(/敌方处于疲劳状态的武将行动后.*屏障状态（吸收其([\d.]+)%生命上限伤害）/))) out.fatigueActionBarrierPct = +m[1];
    if ((m = d.match(/敌方疲劳状态的扣除生命效果触发时.*治疗量降低([\d.]+)%.*持续(\d+)回合，可叠加，最多叠加(\d+)次/)))
      out.fatigueHealCut = { pct: +m[1], rounds: +m[2], cap: +m[3] };
    if (/对敌方造成伤害时，始终视敌人处于燃烧状态/.test(d)) out.tacticsTreatBurning = true;
    if (/敌方处于链接符状态的单位怒气增加时，陈宫也会同样怒气增加/.test(d)) out.linkAnger = true;
    if (/消耗自身一定生命.*来补足怒气/.test(d)) out.lifeForAnger = true;
    if ((m = d.match(/死亡后会进入父佑状态.*持续(\d+)回合/))) out.unyieldRounds = +m[1];
    if ((m = d.match(/父佑状态期间受到的伤害的([\d.]+)%比例会吸收为伤害/))) out.unyieldAbsorbPct = +m[1];
    if (/^必定命中/.test(d)) out.alwaysHit = true;
    if (/施放技能时，该技能必定命中/.test(d) && !/前\d+回合(?:施放|释放)/.test(d)) out.skillAlwaysHit = true;
    if (/^施放技能后，自己怒气增加\d+点，该技能必定命中/.test(d)) out.skillAlwaysHit = true;
    if (/免疫怒气减少效果/.test(d)) out.angerImmune = true;
    if (/受到处于燃烧状态的武将攻击时，免疫其添加的怒气减少和控制（眩晕、沉默、麻痹）状态/.test(d)) {
      out.burningSourceImmuneTypes = [1,6,5]; out.burningSourceAngerImmune = true;
    }
    if (/受到处于燃烧状态的武将攻击时，免疫其添加的中毒和燃烧状态/.test(d)) out.burningSourceImmuneTypes = [2,8];
    if ((m = d.match(/暴击后，伤害的([\d.]+)%比例会吸收为生命治疗自己/))) out.critDrainPct = +m[1];
    if ((m = d.match(/行动后，该回合每混乱或直接伤害击杀1名敌方武将，自己怒气增加(\d+)点(?:，恢复自己([\d.]+)%生命)?/))) {
      out.confuseKillAnger = +m[1]; out.confuseKillHealPct = +(m[2] ?? 0);
    }
    if (/直接伤害会忽略无敌盾状态、分摊伤害状态/.test(d)) out.ignoreLinkShare = true;
    if ((m = d.match(/如果该伤害被分摊，则分摊比例降低([\d.]+)%/))) {
      if (/施放技能时，如果目标处于燃烧状态/.test(d)) out.burnSkillLinkShareReductionPct = +m[1];
      else out.linkShareReductionPct = +m[1];
    }
    if ((m = d.match(/首回合施放技能前，有([\d.]+)%概率清除目标的免疫控制/))) out.openingDispelControlShieldChance = +m[1];
    if ((m = d.match(/有([\d.]+)%概率额外为敌方攻击最高的1名武将添加眩晕状态/))) out.skillHighestStunChance = +m[1];
    if ((m = d.match(/有概率（([\d.]+)%\*己方场上其他魏国武将数量）额外为敌方生命最少的1名单位添加眩晕状态/)))
      out.skillLowestRealmStun = { realm: 1, chancePerAlly: +m[1] };
    if ((m = d.match(/首回合必定暴击，暴击伤害提升([\d.]+)%/))) out.firstRoundCritDamagePct = +m[1];
    if ((m = d.match(/技能造成暴击时，会额外对目标造成生命上限([\d.]+)%伤害/))) out.criticalSkillHpPct = +m[1];
    if ((m = d.match(/同时对其额外造成([\d.]+)%生命上限伤害，每回合同一武将只能受到10次额外伤害/))) out.suppressedHpPct = +m[1];
    if ((m = d.match(/有概率（([\d.]+)%\*己方场上群雄武将数量）将压制效果转移至周围/))) out.suppressionTransferChance = +m[1];
    if ((m = d.match(/施放技能时，如果目标处于异常状态（中毒、链接符、压制、疲劳、麻痹、眩晕、沉默、混乱），则使其怒气减少(\d+)点/))) out.abnormalSkillAngerDown = +m[1];
    if ((m = d.match(/处于诸葛亮添加的眩晕状态，则己方蜀国武将对其造成伤害时，该伤害提升([\d.]+)%/))) out.stunShuDamagePct = +m[1];
    if ((m = d.match(/再次施放的普攻会额外对目标造成生命上限([\d.]+)%伤害/))) out.repeatNormalHpPct = +m[1];
    if ((m = d.match(/技能再次施放的普攻会对目标造成生命上限([\d.]+)%伤害/))) out.skillRepeatNormalHpPct = +m[1];
    if ((m = d.match(/整体回合结束时，赵云每再次施放普攻或技能(\d+)次，自己怒气增加1点/))) out.roundRepeatAngerEvery = +m[1];
    if ((m = d.match(/该技能必定暴击，暴击伤害提升([\d.]+)%/))) out.maleSkillCritDamagePct = +m[1];
    if (/如果目标处于燃烧状态，则技能必定命中/.test(d)) out.burningSkillAlwaysHit = true;
    if ((m = d.match(/如果目标处于燃烧状态，则会额外对其造成原伤害([\d.]+)%比例间接伤害/))) out.femaleBurnIndirectPct = +m[1];
    if ((m = d.match(/处于隐身状态的己方武将，暴击概率提升([\d.]+)%，暴击伤害提升([\d.]+)%/))) {
      out.stealthCritPct = +m[1]; out.stealthCritDamagePct = +m[2];
    }
    if ((m = d.match(/施放技能时的隐身概率提升至([\d.]+)%，并有([\d.]+)%概率使隐身目标提升至2名/))) {
      out.stealthSkillChance = +m[1]; out.stealthExtraChance = +m[2];
    }
    if (/己方武将的隐身状态解除时，会清除己方随机1名单位的控制状态/.test(d)) out.stealthCleanse = true;
    if ((m = d.match(/敌方武将被击杀后，孙策伤害提升([\d.]+)%/))) out.enemyDeathDamagePct = +m[1];
    if ((m = d.match(/己方武将击杀敌方处于虚弱状态的武将后，自身伤害提升([\d.]+)%/))) out.weakKillDamagePct = +m[1];
    if ((m = d.match(/战斗开始后，首回合使己方全体伤害提升([\d.]+)%，持续1回合/))) out.openingTeamDamagePct = +m[1];
    if ((m = d.match(/施放技能后，有([\d.]+)%概率使己方每名武将（每名武将概率独立计算(?:，输出武将概率提升至([\d.]+)%)?）伤害提升([\d.]+)%，持续(\d+)回合，可叠加，最多叠加(\d+)次/)))
      out.skillTeamDamage = { chance: +m[1], outputChance: +(m[2] ?? m[1]), pct: +m[3], rounds: +m[4], cap: +m[5] };
    if ((m = d.match(/施放技能后，会再次施放普攻，并使自己怒气增加(\d+)点/))) out.skillAnger = Math.max(out.skillAnger, +m[1]);
    if ((m = d.match(/施放技能时，如果目标在当前回合内对张昭造成过直接伤害，则该技能伤害提升([\d.]+)%（如果目标处于燃烧状态，则提升至([\d.]+)%）/)))
      out.retaliationSkill = { pct: +m[1], burnPct: +m[2] };
    if ((m = d.match(/直接伤害击杀敌方武将或为其添加暴毙状态时，恢复自己([\d.]+)%生命/))) out.killHealPct = Math.max(out.killHealPct, +m[1]);
    if (/直接伤害击杀敌方武将或为其添加暴毙状态时，会再次施放普攻/.test(d)) out.killExtraNormal = true;
    if ((m = d.match(/敌方武将因暴毙状态死亡后，会对其周围的敌方武将造成张昭攻击([\d.]+)%法术伤害/))) out.executeSplashPct = +m[1];
    if ((m = d.match(/技能直接伤害击杀敌方武将后，将会额外攻击(敌方生命最高的|本次目标中生命最少的|敌方处于链接符、压制状态中生命百分比最少的)1名武将，对其造成技能所溢出伤害的([\d.]+)%(间接)?伤害/)))
      out.overflow = { pct: +m[2], target: m[1].includes('百分比') ? 'linkedLowestPct' : m[1].includes('最高') ? 'highestHp' : 'castLowestHp', indirect: !!m[3] };
    if ((m = d.match(/(?:该次伤害提升|伤害\+)([\d.]+)%\*己方场上(其他)?(魏国|群雄)武将数量/)))
      out.livingRealmDamage = { realm: m[3] === '魏国' ? 1 : 4, pct: +m[1], othersOnly: !!m[2] };
    if ((m = d.match(/如果目标怒气小于(\d+)点，则技能伤害提升([\d.]+)%/))) out.lowAngerSkillDamage = { below: +m[1], pct: +m[2] };
    if ((m = d.match(/如果目标怒气大于(\d+)点，会使其怒气额外减少(\d+)点/))) out.highAngerSkillDown = { above: +m[1], amount: +m[2] };
    if (/曹操的怒气补足该武将缺少怒气后，仍大于等于4点/.test(d)) out.weiAngerReserve = true;
    if ((m = d.match(/前(\d+)回合(?:施放|释放)(?:技能时，该技能|的技能|技能)必定命中/))) out.guaranteedSkillRounds = +m[1];
    if ((m = d.match(/施放技能后，有([\d.]+)%概率再次施放技能，攻击敌方后排，对其造成([\d.]+)%法术伤害/)))
      out.repeatSkill = { chance: +m[1], rate: +m[2], onKill: false, isMagic: true };
    if ((m = d.match(/直接伤害击杀敌方武将后，会再次施放技能，攻击敌方单体，对其造成([\d.]+)%物理伤害/)))
      out.repeatSkill = { chance: 100, rate: +m[1], onKill: true, isMagic: false, noTraits: /不触发特性/.test(d) };
    if ((m = d.match(/额外造成自己攻击([\d.]+)%\*（本回合技能施放次数/))) out.skillCountIndirectPct = +m[1];
    if ((m = d.match(/该次技能伤害提升([\d.]+)%\*本回合内再次施放技能次数/))) out.repeatSkillDamagePct = +m[1];
    if ((m = d.match(/再次施放技能时，该技能伤害提升([\d.]+)%/))) out.repeatSkillBonusPct = +m[1];
    if (/己方其他武将暴击或敌方武将闪避后/.test(d)) out.dodgeFollowSkill = true;
    if ((m = d.match(/普通攻击（包括追击普攻）处于灼烧状态下的目标时有([\d.]+)%概率使其眩晕/))) out.burnNormalStunChance = +m[1];
    if (/击杀目标后立即进入隐身状态/.test(d)) out.killStealth = true;
    if ((m = d.match(/击杀目标后对敌方全体造成攻击力([\d.]+)%的间接伤害/))) out.killSplashPct = +m[1];
    if (/并使其伤害降低18%，伤害减免降低18%/.test(d)) out.killWeaken = true;
    if (/施放技能后，会为己方处于异常状态的随机1名武将清除其异常状态/.test(d)) out.skillCleanse = true;
    if (/己方与敌方场上燃烧单位数量一致的吴国武将怒气增加1点/.test(d)) out.burnRealmAnger = true;
    if (/己方怒气最少的其他吴国武将添加再动状态/.test(d)) out.skillReactivate = true;
    if ((m = d.match(/(?:^|。)施放技能后，自己怒气增加(\d+)点/))) out.skillAnger = Math.max(out.skillAnger, +m[1]);
    if ((m = d.match(/施放技能后，自己怒气增加\d+点，如果目标中有处于燃烧状态的单位，则自己怒气额外增加(\d+)点/))) out.burningSkillAnger = +m[1];
    if ((m = d.match(/技能所造成的沉默概率额外提升([\d.]+)%\*（(\d+)-技能目标数量）/))) out.silenceMissingTargets = { capacity: +m[2], pct: +m[1] };
    if ((m = d.match(/如果成功为目标添加沉默状态，自己怒气增加(\d+)点/))) out.skillSilenceAnger = +m[1];
    if ((m = d.match(/^施放普攻后，(?:会为其添加免疫控制（[^）]+）护盾，持续\d+回合，同时)?自己怒气增加(\d+)点/))) out.normalAnger = Math.max(out.normalAnger, +m[1]);
    if ((m = d.match(/(?:^|。)行动后，自己怒气增加(\d+)点/))) out.actionAnger = Math.max(out.actionAnger, +m[1]);
    if ((m = d.match(/^施放技能后，己方(全体(?:武将)?|后排武将)怒气增加(\d+)点/))) {
      out.skillTeamAnger = Math.max(out.skillTeamAnger, +m[2]);
      out.skillTeamScope = m[1].includes('后排') ? 'back' : 'all';
    }
    if ((m = d.match(/己方怒气最少的(\d+)名群雄武将怒气额外增加(\d+)点/)))
      out.skillRealmLowestAnger = { realm: 4, count: +m[1], amount: +m[2] };
    if ((m = d.match(/其伤害的([\d.]+)%比例会吸收为生命治疗己方生命最少的其他武将/)))
      out.skillDrainPct = Math.max(out.skillDrainPct, +m[1]);
    if ((m = d.match(/施放技能后，自己怒气增加\d+点，其伤害的([\d.]+)%比例会吸收为生命治疗自己/))) out.skillSelfDrainPct = +m[1];
    if ((m = d.match(/(?:^|。)施放技能后，目标怒气减少(\d+)点/))) out.skillTargetDown = Math.max(out.skillTargetDown, +m[1]);
    if ((m = d.match(/(?:^|。)施放普攻后，目标怒气减少(\d+)点/))) out.normalTargetDown = Math.max(out.normalTargetDown, +m[1]);
    if ((m = d.match(/技能所添加的眩晕状态结束后，会使其怒气减少(\d+)点/))) out.skillStunEndAngerDown = +m[1];
    if ((m = d.match(/如果目标处于(眩晕|麻痹)状态，会使其怒气额外减少(\d+)点/)))
      out.controlSkillAngerDown = { type: m[1] === '眩晕' ? 1 : 5, amount: +m[2] };
    if ((m = d.match(/施放技能前，([\d.]+)%概率使自己本次技能不消耗怒气/))) out.freeSkillChance = Math.max(out.freeSkillChance, +m[1]);
    if (/^施放技能后，会再次施放普攻/.test(d)) out.extraNormal = true;
    if (/(?:直接伤害击杀敌方武将|击杀目标)后，?(?:自己怒气增加\d+点，并)?(?:会再次施放|追加1次)普攻/.test(d)) out.killExtraNormal = true;
    for (const trigger of d.matchAll(/直接伤害击杀敌方武将后，([^。]+)/g)) {
      const reward = trigger[1];
      if ((m = reward.match(/自己怒气增加(\d+)点/))) out.killAnger = Math.max(out.killAnger, +m[1]);
      if ((m = reward.match(/治疗自己([\d.]+)%生命/))) out.killHealPct = Math.max(out.killHealPct, +m[1]);
      if ((m = reward.match(/(?:^|，)(?:自己)?伤害提升([\d.]+)%/))) out.killDamagePct = Math.max(out.killDamagePct, +m[1]);
      if ((m = reward.match(/自己暴击概率提升([\d.]+)%/))) out.killCritPct = Math.max(out.killCritPct, +m[1]);
      if ((m = reward.match(/自己暴击伤害提升([\d.]+)%/))) out.killCritDamagePct = Math.max(out.killCritDamagePct, +m[1]);
    }
    if (/^战斗开始后，首回合必定暴击/.test(d)) out.firstRoundCrit = true;
    if (/^再次施放普攻时，该普攻必定暴击/.test(d)) out.extraNormalCrit = true;
    if (/^必定命中、必定暴击/.test(d)) out.alwaysCrit = true;
    if (/^必定命中、必定暴击.*直接伤害会忽略无敌盾/.test(d)) out.ignoreInvincible = true;
    if ((m = d.match(/^战斗开始后，首回合伤害提升([\d.]+)%/))) out.firstRoundDamagePct = +m[1];
    if ((m = d.match(/^战斗开始后，首回合必定暴击，伤害提升([\d.]+)%/))) out.firstRoundDamagePct = +m[1];
    if ((m = d.match(/^施放普攻后，自己伤害提升([\d.]+)%，(?:免伤提升([\d.]+)%，)?持续(\d+)回合，可叠加/))) {
      out.normalDamageUp = { pct: +m[1], rounds: +m[3] }; out.normalCutUpPct = +(m[2] ?? 0);
    }
    if ((m = d.match(/受到技能伤害时，会额外恢复己方生命最少的1名武将([\d.]+)%生命/))) out.receiveSkillHealHpPct = +m[1];
    if ((m = d.match(/如果治疗目标为魏国武将，会清除其中毒状态，并使治疗量提升([\d.]+)%/)))
      out.receiveHealRealm = { realm: 1, pct: +m[1], clearPoison: true };
    if ((m = d.match(/治疗己方蜀国武将时，治疗量提升([\d.]+)%/)))
      out.healRealm = { realm: 2, pct: +m[1], cleanseLowest: /己方生命最少的蜀国武将处于控制状态，会清除其控制状态/.test(d) };
    if ((m = d.match(/如果技能目标包含自己在内，自己怒气额外增加(\d+)点/))) out.skillSelfHealAnger = +m[1];
    if (/施放普攻后，会为其添加免疫控制/.test(d)) out.normalHealControlShield = true;
    if (/同时为其添加免疫控制/.test(d)) out.drainControlShield = true;
    if ((m = d.match(/己方攻击最高的(\d+)名魏国武将添加伤害提升状态（伤害提升([\d.]+)%），持续(\d+)回合/)))
      out.skillRealmTopDamage = { realm: 1, count: +m[1], pct: +m[2], rounds: +m[3] };
    if ((m = d.match(/施放技能后，己方攻击最高的蜀国武将怒气增加(\d+)点/))) out.skillRealmTopAnger = { realm: 2, amount: +m[1] };
    if (/持续治疗状态/.test(d)) {
      if ((m = d.match(/持续(\d+)回合/))) out.hotRounds = Math.max(out.hotRounds, +m[1]);
      if ((m = d.match(/施放普攻后.*与自己([\d.]+)%的生命/))) out.normalHotHpPct = +m[1];
      if (/治疗目标为吴国武将，持续治疗状态持续回合数提升1回合/.test(d)) out.hotRealmExtraRound = true;
      if (/处于持续治疗状态的吴国武将免疫麻痹/.test(d)) out.hotRealmPalsyImmune = true;
    }
    if ((m = d.match(/由马超添加的免伤护盾消失时，会为其恢复([\d.]+)%生命/))) out.cutExpiryHealPct = +m[1];
    if ((m = d.match(/己方魏国武将的无敌盾消失或被清除时，会为其恢复([\d.]+)%生命/)))
      out.invincibleRemovalHeal = { realm: 1, pct: +m[1] };
    if ((m = d.match(/施放技能时，会消耗自身当前([\d.]+)%生命，对技能目标造成（([\d.]+)\*所消耗生命）的间接伤害/))) {
      out.skillLifeCostPct = +m[1]; out.skillLifeDamageFactor = +m[2];
    }
    if ((m = d.match(/自身当前生命小于([\d.]+)%，则本次直接伤害的([\d.]+)%比例会吸收为生命治疗自己/)))
      out.lowHpDrain = { below: +m[1], pct: +m[2] };
    if ((m = d.match(/整体回合开始时.*生命上限（([\d.]+)%\*敌方处于撕裂状态武将数量）/))) out.tornRoundHealPct = +m[1];
    if ((m = d.match(/自身回合行动前，有([\d.]+)%概率清除自身的控制状态/))) out.turnCleanseChance = +m[1];
    if (/处于撕裂状态的武将攻击我方蜀国武将后/.test(d)) out.tornCounter = true;
    if ((m = d.match(/处于撕裂状态的武将死亡后，己方全体恢复关银屏攻击([\d.]+)%的生命/))) out.tornDeathHealPct = +m[1];
    if ((m = d.match(/(?:^|[。；])施放技能后，(?:自己)?(技能)?伤害提升([\d.]+)%([^。；]*)/))) {
      if (m[1]) out.skillDamageStackPct = Math.max(out.skillDamageStackPct, +m[2]);
      else {
        out.damageAfterSkillPct = Math.max(out.damageAfterSkillPct ?? 0, +m[2]);
        const cap = m[3].match(/最多叠加(\d+)次/);
        if (cap) out.damageAfterSkillCap = +cap[1];
      }
      out.clearSkillStackOnNormal = /施放普攻时会清除/.test(d);
    }
    if ((m = d.match(/(?:^|[。；])(施放技能后，(?:如果目标处于燃烧状态，则)?有[\d.]+%概率为(?:目标|其)添加[^。；]*)/))) out.skillStatus = m[1];
    if ((m = d.match(/(?:^|[。；])(施放普攻后，(?:如果目标处于燃烧状态，则)?有[\d.]+%概率[为对](?:目标|其)添加[^。；]*)/))) out.normalStatus = m[1];
    if (/^施放技能后，会为己方前排武将添加免伤/.test(d)) out.skillShield = d;
    if ((m = d.match(/^施放技能后，会为己方生命最少的1名其他武将添加无敌盾状态，持续(\d+)回合/))) out.invincibleAllyRounds = +m[1];
    if ((m = d.match(/添加无敌盾状态，持续\d+回合，并使自己与目标怒气增加(\d+)点/))) out.invincibleAllyAnger = +m[1];
    if ((m = d.match(/施放技能后，(?:己方后排武将怒气增加\d+点，)?(?:伤害的|其中)([\d.]+)%比例会吸收为生命治疗己方生命最少的(\d+)名其他武将/))) {
      out.skillDrainPct = +m[1]; out.skillDrainCount = +m[2];
    }
    if ((m = d.match(/对敌方造成伤害时，如果目标具有吸收直接伤害护盾，则该伤害的([\d.]+)%比例会无视护盾/))) out.shieldBypassPct = +m[1];
    if ((m = d.match(/所造成的中毒状态，伤害由自身攻击的[\d.]+%提升至([\d.]+)%/))) out.dotPowerPct = +m[1];
    if ((m = d.match(/^受到直接伤害时，会以反弹方式对攻击者造成此伤害([\d.]+)%/))) out.reflectPct = Math.max(out.reflectPct, +m[1]);
    if ((m = d.match(/^受到直接伤害时，(?:伤害的|其中)([\d.]+)%比例会吸收为生命治疗己方(全体武将|全体|生命最少的(\d+)名武将)/))) {
      out.receiveHealPct = Math.max(out.receiveHealPct, +m[1]); out.receiveHealCount = m[3] ? +m[3] : 6;
    }
    if ((m = d.match(/^受到普攻后，会使得攻击者怒气减少(\d+)点/))) out.normalHitAngerDown = Math.max(out.normalHitAngerDown, +m[1]);
    if ((m = d.match(/受到普攻后，会使得攻击者怒气减少\d+点，同时伤害的([\d.]+)%比例会吸收为生命治疗自己/)))
      out.receiveSelfDrain = { normal: +m[1], skill: out.receiveSelfDrain?.skill ?? 0 };
    if ((m = d.match(/受到技能后，伤害的([\d.]+)%比例会吸收为生命治疗自己/)))
      out.receiveSelfDrain = { normal: out.receiveSelfDrain?.normal ?? 0, skill: +m[1] };
    if ((m = d.match(/^施放(技能|普攻)后，会为目标添加持续治疗状态（行动前恢复大乔攻击([\d.]+)%(?:与自己[\d.]+%的生命|的生命)）/))) {
      if (m[1] === '技能') out.skillHotPct = +m[2]; else out.normalHotPct = +m[2];
    }
    if ((m = d.match(/自己生命降低10%，伤害提升([\d.]+)%/))) out.lostHpDamagePct = +m[1];
    if ((m = d.match(/自己生命降低10%，(?:伤害提升[\d.]+%，)?暴击概率提升([\d.]+)%/))) out.lostHpCritPct = +m[1];
    if ((m = d.match(/施放技能[时后]，(?:自己怒气增加\d+点，)?如果目标处于燃烧状态，则该技能伤害提升([\d.]+)%/))) out.burnSkillDamagePct = +m[1];
    if ((m = d.match(/(?:施放普攻时，如果目标处于燃烧状态，则该普攻伤害提升|普攻对燃烧目标的伤害提升)([\d.]+)%/))) out.burnNormalDamagePct = +m[1];
    if ((m = d.match(/施放技能时，如果目标处于燃烧状态，则该技能暴击概率提升([\d.]+)%/))) out.burnSkillCritPct = +m[1];
    if ((m = d.match(/受到燃烧状态敌人伤害时，直接伤害降低([\d.]+)%/))) out.burnIncomingCutPct = +m[1];
    if ((m = d.match(/受到燃烧状态敌人伤害时，直接伤害降低[\d.]+%，并使自己怒气增加(\d+)点/))) out.burningReceiveAnger = +m[1];
    if ((m = d.match(/施放技能时，如果目标处于燃烧状态，则该技能(?:伤害)?([\d.]+)%比例会吸收为生命治疗自己/))) out.burnSkillDrainPct = +m[1];
    if (/施放技能时，如果目标处于燃烧状态.*同时会清除周围吴国武将的异常状态（眩晕、沉默、麻痹、混乱）/.test(d))
      out.burnSkillAdjacentCleanse = { realm: 3, types: [1,6,5,26] };
    if ((m = d.match(/施放普攻时，如果目标处于燃烧状态，则该普攻([\d.]+)%比例会吸收为生命治疗自己/))) out.burnNormalDrainPct = +m[1];
    if (/战斗开始后，首回合为自己添加无敌盾状态，不会被清除/.test(d)) out.firstRoundInvincible = true;
    if ((m = d.match(/无敌盾结束时，有([\d.]+)%概率为自己再次添加无敌盾，概率逐次减半/)))
      out.invincibleRenewalPct = +m[1];
    if (/直接伤害击杀敌方武将后，下回合(?:自己)?必定暴击/.test(d)) out.killNextRoundCrit = true;
    if ((m = d.match(/伤害提升([\d.]+)%\*异常状态数量/))) out.abnormalDamagePct = +m[1];
    if ((m = d.match(/链接符状态，平摊伤害比例由[\d.]+%提升至([\d.]+)%/))) out.linkSharePct = +m[1];
    if ((m = d.match(/如果敌方武将处于压制状态，则己方武将对其造成伤害时，该伤害提升([\d.]+)%/))) out.suppressedTeamDamagePct = +m[1];
    if (/施放技能时，如果目标是男性武将，则该技能必定暴击/.test(d)) out.maleSkillCrit = true;
    if ((m = d.match(/如果目标是男性武将，则会额外对其造成([\d.]+)%生命上限伤害/))) out.maleSkillHpPct = +m[1];
    if ((m = d.match(/如果目标是男性武将，则会额外对其造成（([\d.]+)\+([\d.]+)\/目标中男性武将数量）%生命上限伤害/))) {
      out.maleSkillHpPct = +m[1]; out.maleHpCountBonusPct = +m[2];
    }
    if ((m = d.match(/如果目标是女性武将，则会清除己方生命最少的(\d+)名单位的控制状态/))) out.femaleCleanseCount = +m[1];
    if ((m = d.match(/如果目标是女性武将，则会为己方生命最少的(\d+)名单位添加能吸收其([\d.]+)%生命上限直接伤害的护盾，持续(\d+)回合/))) out.femaleShield = { count: +m[1], pct: +m[2], rounds: +m[3] };
    if ((m = d.match(/技能选择目标提升至(\d+)名/))) out.skillTargetCount = +m[1];
    if ((m = d.match(/施放技能时，技能伤害提升([\d.]+)%\*（6-敌方场上武将数量）/))) out.skillMissingEnemyPct = +m[1];
    if ((m = d.match(/施放技能后，己方站位最靠前的武将怒气增加(\d+)点/))) out.skillFrontAnger = +m[1];
    if (/施放技能后，己方输出\/控制武将怒气增加2点，辅助\/肉盾武将怒气增加1点/.test(d)) out.skillCareerAnger = true;
    if ((m = d.match(/敌方因受到攻击解除沉睡状态时，会额外受到自身生命上限([\d.]+)%的间接伤害/))) out.sleepBreakHpPct = +m[1];
    if ((m = d.match(/敌方武将如果因为沉睡状态而无法行动，则会扣除其相当于魔张飞攻击力([\d.]+)%的生命值/))) out.sleepSkipAttackPct = +m[1];
    if ((m = d.match(/受到直接伤害时，有([\d.]+)%概率为攻击方添加沉睡状态，持续(\d+)回合/)))
      out.receiveStatus.push({ chance: +m[1], name: '沉睡', trigger: 'direct', rounds: +m[2], livingOnly: true });
    if ((m = d.match(/敌方处于沉睡状态的单位死亡时，有([\d.]+)%概率为敌方随机1名未沉睡目标添加沉睡状态，持续(\d+)回合/)))
      out.sleepDeathStatus = { chance: +m[1], rounds: +m[2] };
    if ((m = d.match(/战斗开始前，有([\d.]+)%概率威慑敌方攻击最高的1名单位，使其伤害降低([\d.]+)%，暴击伤害降低([\d.]+)%，持续(\d+)回合/)))
      out.openingIntimidation = { chance: +m[1], damageCut: +m[2], critDamageCut: +m[3], rounds: +m[4] };
    if ((m = d.match(/施放技能后，会为己方生命百分比最少的(\d+)名武将添加免伤([\d.]+)%的护盾，持续(\d+)回合/))) out.lowestCut = { count: +m[1], pct: +m[2], rounds: +m[3] };
    if ((m = d.match(/处于魔吕布免伤护盾状态的武将自身行动后，会为自身添加生命上限([\d.]+)%的屏障/))) out.cutActionShieldPct = +m[1];
    if ((m = d.match(/己方攻击最低的(\d+)名其他武将添加联协状态/))) out.cooperateCount = +m[1];
    if (/己方其他同阵营武将触发暴击时/.test(d)) out.allyCritNormal = true;
    if ((m = d.match(/己方其他同阵营武将每累计行动(\d+)次/))) out.allyActionSkillEvery = +m[1];
    if ((m = d.match(/己方其他武将暴击(?:或敌方武将闪避)?后，法正有([\d.]+)%\/([\d.]+)%（蜀国\/非蜀国）概率再次施放技能.*原伤害([\d.]+)%/))) out.allyCritSkill = { sameChance: +m[1], otherChance: +m[2], rate: +m[3] };
    if ((m = d.match(/己方其他群雄武将行动后，吕玲绮怒气增加(\d+)点，伤害提升([\d.]+)%，可叠加，最多叠加(\d+)次/))) out.realmActionBonus = { anger: +m[1], damage: +m[2], cap: +m[3] };
    if (/整体回合结束时，己方怒气最少的1名其他武将增加己方魔吕布当前怒气50%/.test(d)) out.roundShareAnger = true;
    if (/^死亡后，会再次施放技能/.test(d)) {
      out.deathSkill = true;
      if ((m = d.match(/额外恢复己方全体([\d.]+)%生命/))) out.deathHealPct = +m[1];
      out.deathBurnStun = /如果目标处于燃烧状态，则有100%概率为其添加眩晕/.test(d);
    }
    if (/己方武将死亡时，会将其复活/.test(d) && (m = d.match(/恢复([\d.]+)%(?:\/([\d.]+)%)?/))) {
      out.revivePct = +m[1]; out.reviveRealmPct = m[2] ? +m[2] : +m[1];
    }
    // The awakened description writes the second percentage only once after the slash.
    if (/己方武将死亡时，会将其复活/.test(d) && (m = d.match(/恢复([\d.]+)\/([\d.]+)%/))) {
      out.revivePct = +m[1]; out.reviveRealmPct = +m[2];
    }
    if (/己方其他武将死亡后，吕玲绮会再次施放技能/.test(d)) {
      out.allyDeathSkill = true;
      out.allyDeathRepeat = /再次施放的技能击杀敌方武将后/.test(d);
    }
    if ((m = d.match(/对目标造成（([\d.]+)\+(?:([\d.]+)\*)?目标当前怒气数量）%生命上限伤害（最高不超过([\d.]+)%）/))) {
      out.skillHpByAnger = { base: +m[1], factor: m[2] ? +m[2] : 1, cap: +m[3] };
    }
    for (const match of d.matchAll(/受到(直接伤害时|普攻后|技能伤害时)，有([\d.]+)%概率为攻击者添加(燃烧|中毒)状态/g)) {
      out.receiveStatus.push({ chance: +match[2], name: match[3], trigger: match[1] === '普攻后' ? 'normal' : match[1] === '技能伤害时' ? 'skill' : 'direct' });
    }
    if ((m = d.match(/受到直接伤害时，有([\d.]+)%概率为攻击者与其周围没有处于燃烧状态的敌方武将添加燃烧状态/)))
      out.receiveStatus.push({ chance: +m[1], name: '燃烧', trigger: 'direct', adjacentUnburned: true });
  }
  const w = weaponTalentDesc(data, hero);
  let m: RegExpMatchArray | null;
  if ((m = w.match(/^行动后自己怒气增加(\d+)点/))) out.actionAnger += +m[1];
  if ((m = w.match(/^释放技能后回复自身(\d+)点怒气/))) out.skillAnger += +m[1];
  else if ((m = w.match(/^施放技能后，(?:自己|自身)怒气增加(\d+)点/))) out.skillAnger += +m[1];
  if ((m = w.match(/^被普攻直接伤害后，自己怒气增加(\d+)点/))) out.normalReceiveAnger += +m[1];
  if ((m = w.match(/^施放技能后，己方其他武将怒气增加(\d+)点/))) out.skillOtherTeamAnger += +m[1];
  if ((m = w.match(/(?:全体|整体)回合结束[后时]，?(?:若|如果)(?:自己)?怒气[小低]于(\d+)点?，(?:自己怒气增加|额外回复)(\d+)点/))) out.roundAngerBelow = { below: +m[1], add: +m[2] };
  if ((m = w.match(/^施放(技能|普攻)后，目标怒气减少(\d+)点/))) {
    if (m[1] === '技能') out.skillTargetDown += +m[2]; else out.normalTargetDown += +m[2];
  }
  if (/会再次施放普攻/.test(w) && !/技能攻击男性/.test(w)) {
    if (/目标被击杀后/.test(w)) out.killExtraNormal = true; else out.extraNormal = true;
  }
  if ((m = w.match(/目标被击杀后，自己怒气增加(\d+)点/))) out.killAnger += +m[1];
  if ((m = w.match(/^技能造成的直接伤害中，([\d.]+)%比例会吸收为生命治疗己方生命最少的其他武将/))) out.skillDrainPct += +m[1];
  if ((m = w.match(/^被直接伤害后，([\d.]+)%比例会吸收为生命治疗己方全体/))) { out.receiveHealPct += +m[1]; out.receiveHealCount = 6; }
  if ((m = w.match(/^每次行动后，自己攻击提升([\d.]+)%/))) out.actionAttackPct = +m[1];
  if ((m = w.match(/^自己生命减少10%，攻击提升([\d.]+)%/))) out.lostHpAttackPct = +m[1];
  if ((m = w.match(/^自己生命减少10%，暴击伤害提升([\d.]+)%/))) out.lostHpCritDamagePct = +m[1];
  if ((m = w.match(/^场上减少1个目标，伤害提高([\d.]+)%/))) out.missingEnemyDamagePct = +m[1];
  if ((m = w.match(/^自己对燃烧目标的暴击概率提升([\d.]+)%/))) out.burnCritPct = +m[1];
  if ((m = w.match(/^普攻对燃烧目标伤害提升([\d.]+)%/))) out.burnNormalDamagePct += +m[1];
  if ((m = w.match(/^技能效果中的(眩晕|麻痹|燃烧|中毒|压制|撕裂)概率(提升至|提高至|提升)([\d.]+)%/))) out.statusChance = { name: m[1], chance: +m[3], additive: m[2] === '提升' };
  if ((m = w.match(/^被普攻直接伤害后，([\d.]+)%概率给攻击者添加燃烧状态/))) out.receiveStatus.push({ name: '燃烧', chance: +m[1], trigger: 'normal' });
  if ((m = w.match(/^技能效果中的持续治疗效果提升至大乔攻击的([\d.]+)%/))) out.skillHotPct = Math.max(out.skillHotPct, +m[1]);
  if ((m = w.match(/^天赋效果中的被燃烧目标攻击免伤比例提升([\d.]+)%/))) out.burnIncomingCutPct += +m[1];
  if ((m = w.match(/^技能目标减少(\d+)个，技能伤害提升([\d.]+)%/))) { out.skillTargetReduction = +m[1]; out.skillDamageBonusPct = +m[2]; }
  if ((m = w.match(/^技能效果中的减伤盾免伤比例提升至([\d.]+)%/))) out.cutShieldPct = +m[1];
  if ((m = w.match(/^施放技能后，己方生命最少的(\d+)名其他武将会获得无敌吸血盾/))) out.invincibleDrainAllies = +m[1];
  if ((m = w.match(/^技能效果中的疲劳状态持续时间提升(\d+)回合/))) out.fatigueExtraRounds = +m[1];
  if ((m = w.match(/^直接伤害攻击燃烧目标，目标被击杀后，治疗自己([\d.]+)%生命/))) out.burningKillHealPct = +m[1];
  if ((m = w.match(/^攻击敌方武将时，如果目标处于燃烧状态，则会使自身怒气增加(\d+)点/))) out.burnHitAnger = +m[1];
  if ((m = w.match(/技能攻击男性武将时，自己怒气增加(\d+)点/))) out.maleHitAnger = +m[1];
  if ((m = w.match(/技能攻击女性武将时，自己怒气增加(\d+)点/))) out.femaleHitAnger = +m[1];
  if ((m = w.match(/技能攻击女性武将时，己方攻击最高的武将怒气增加(\d+)点/))) out.femaleAllyAnger = +m[1];
  if ((m = w.match(/本次隐身的目标和自己怒气增加(\d+)点/))) out.stealthAnger = +m[1];
  if ((m = w.match(/^治疗目标的血量每减少10%，对其治疗量提升([\d.]+)%/))) out.healMissingHpPct = +m[1];
  if ((m = w.match(/^战斗开始后，前(\d+)回合所施放的技能会返还消耗的怒气/))) out.refundAngerRounds = +m[1];
  out.deathStun = /^被直接伤害击杀后，会释放愤怒使得击杀武将陷入眩晕/.test(w);
  if ((m = w.match(/^施放技能之后，有([\d.]+)%概率施放第2次技能，使对方全体受到([\d.]+)%法术伤害/))) out.weaponFollowSkill = { chance: +m[1], onKill: false, rate: +m[2], count: 6 };
  if ((m = w.match(/^直接伤害攻击目标，目标被击杀后，会再次施放技能，对敌方血量比例最低的(\d+)个目标造成([\d.]+)%法术伤害/))) out.weaponFollowSkill = { chance: 100, onKill: true, rate: +m[2], count: +m[1] };
  if ((m = w.match(/技能攻击男性武将时，会再次施放普攻，造成目标([\d.]+)%生命上限伤害/))) out.maleExtraHpPct = +m[1];
  if ((m = w.match(/己方处于联协状态的武将自身回合行动后，张春华会增加(\d+)点怒气/))) out.cooperateAnger = +m[1];
  const worn = new Set((hero.tactics_list ?? []).filter(slot => Number.isInteger(slot.pos) && slot.pos >= 1 && slot.pos <= 3)
    .map(slot => slot.base_id).filter(id => id > 0));
  for (const id of worn) {
    const row = data.record<any>('tactics_data', 'tactics_data', id);
    if (!row) continue;
    const allowed = String(row.suit_hero ?? '').split(',').map(Number).filter(Boolean);
    if (allowed.length && !allowed.includes(hero.base_id)) continue;
    const desc = String(row.desc ?? '');
    if ((m = desc.match(/^当自己被添加异常状态.*会失去([\d.]+)%生命，免疫其状态/))) out.tacticsStatusLifeCostPct = +m[1];
    if ((m = desc.match(/^对敌方造成伤害时，会为目标添加降疗状态（治疗量降低([\d.]+)%），持续(\d+)回合，不可叠加$/))) out.tacticsDamageHealCut = { pct: +m[1], rounds: +m[2] };
    if ((m = desc.match(/^此战法的佩戴者为敌方添加的中毒状态被清除时，会对其造成生命上限([\d.]+)%伤害$/))) out.tacticsPoisonClearDamagePct = +m[1];
    if (/^己方其他武将的异常状态.*被清除时，自己也会清除同样的异常状态$/.test(desc)) out.tacticsAllyClearSame = true;
    if ((m = desc.match(/^敌方武将被添加屏障状态时，自己也会添加相当于其([\d.]+)%的屏障状态/))) out.tacticsCopyBarrierPct = +m[1];
    if (/^敌方神器所造成的效果完全免疫/.test(desc)) out.tacticsArtifactImmune = true;
    if ((m = desc.match(/^受到直接伤害时，有([\d.]+)%概率.*自己血量每减少([\d.]+)%，触发概率提升([\d.]+)%，每回合最多触发(\d+)次$/))) out.tacticsReceiveReactivate = { chance: +m[1], step: +m[2], bonus: +m[3], cap: +m[4] };
    if ((m = desc.match(/^施放技能后，如果对敌方武将添加控制状态失败，则会返回此次技能所消耗的([\d.]+)%怒气，最多返回(\d+)点$/))) out.tacticsControlRefund = { pct: +m[1], cap: +m[2] };
    if ((m = desc.match(/^为己方添加的持续治疗效果生效时，有([\d.]+)%概率使自己怒气增加(\d+)点$/))) out.tacticsHotAnger = { chance: +m[1], amount: +m[2] };
    if ((m = desc.match(/^敌方武将因非神器行动造成怒气减少时，自己怒气增加(\d+)点，每回合最多触发(\d+)次$/))) out.tacticsEnemyAngerLoss = { amount: +m[1], cap: +m[2] };
    if ((m = desc.match(/^受到直接伤害时，己方全体怒气增加(\d+)点，每回合最多触发(\d+)次$/))) out.tacticsReceiveTeamAnger = { amount: +m[1], cap: +m[2] };
    if ((m = desc.match(/^施放普攻后，自己怒气增加(\d+)点$/))) out.normalAnger += +m[1];
    if ((m = desc.match(/^施放技能后，自己怒气增加(\d+)点$/))) out.skillAnger += +m[1];
    if ((m = desc.match(/^攻击敌方处于燃烧状态的目标时，自己怒气增加(\d+)点$/))) out.burnHitAnger += +m[1];
    if ((m = desc.match(/^再次施放的普攻或技能伤害提升([\d.]+)%$/))) out.tacticsRepeatDamagePct = +m[1];
    if ((m = desc.match(/^自己处于异常状态.*免伤\+([\d.]+)%$/))) out.tacticsAbnormalSelfCutPct = +m[1];
    if ((m = desc.match(/^对敌方处于异常状态.*伤害提升([\d.]+)%$/))) out.tacticsAbnormalTargetDamagePct = +m[1];
    if ((m = desc.match(/^受到敌方单体技能伤害时，恢复自己([\d.]+)%生命$/))) out.tacticsSingleSkillHealPct = +m[1];
    if ((m = desc.match(/^行动前，如果自己怒气小于(\d+)点，则会跳过行动，并使自己怒气增加(\d+)点$/))) out.tacticsWaitAnger = { below: +m[1], add: +m[2] };
    if ((m = desc.match(/^己方每死亡1名武将，自己伤害提升([\d.]+)%，可叠加，最多叠加(\d+)次$/))) out.tacticsAllyDeathDamage = { pct: +m[1], cap: +m[2] };
    if (/^死亡后，自己剩余怒气会翻倍并平分给其他己方武将/.test(desc)) out.tacticsDeathAngerShare = true;
    if ((m = desc.match(/^回合内受到同一敌方武将攻击时，每受到1次伤害，其伤害降低([\d.]+)%$/))) out.tacticsSameEnemyCutPct = +m[1];
    if ((m = desc.match(/^全局回合结束后，自己恢复（([\d.]+)%\*己方所有武将回合内行动次数）生命$/))) out.tacticsRoundActionHealPct = +m[1];
    if ((m = desc.match(/^全局回合结束后，自己伤害提升([\d.]+)%，可叠加，最多叠加(\d+)次$/))) out.tacticsRoundDamage = { pct: +m[1], cap: +m[2] };
    if ((m = desc.match(/^施放技能时，使敌方怒气最多的1名武将怒气额外减少(\d+)点$/))) out.tacticsHighestAngerDown = +m[1];
    if ((m = desc.match(/^全局回合结束后，如果己方其他武将怒气与自己相等，则会使其与自己怒气增加(\d+)点$/))) out.tacticsEqualAnger = +m[1];
    if ((m = desc.match(/^全局回合结束时，如果自己生命小于([\d.]+)%，则会恢复自己([\d.]+)%生命，如果大于等于[\d.]+%，则使自己伤害提升([\d.]+)%，持续1回合$/))) out.tacticsRoundRecovery = { below: +m[1], heal: +m[2], damage: +m[3] };
    if ((m = desc.match(/^受到敌方男性武将直接伤害时，免伤提升([\d.]+)%，受到敌方女性武将直接伤害时，自己怒气增加(\d+)点$/))) out.tacticsGenderReaction = { maleCut: +m[1], femaleAnger: +m[2] };
    if ((m = desc.match(/^己方其他同阵营武将行动后，自己伤害提升([\d.]+)%，可叠加，最多叠加(\d+)次$/))) out.tacticsRealmActionDamage = { pct: +m[1], cap: +m[2] };
    if ((m = desc.match(/^全局回合结束后，如果自己没有行动，则会使自己怒气增加(\d+)点，并获得免疫控制/))) out.tacticsIdleAnger = +m[1];
    if ((m = desc.match(/^当自己生命降低到([\d.]+)%以下时，立即清除自己异常状态.*并恢复自己([\d.]+)%生命，每回合最多触发1次$/))) out.tacticsLowHpHeal = { below: +m[1], heal: +m[2] };
    if (/^施放技能后，会清除己方生命最低的1名武将的异常状态/.test(desc)) out.tacticsSkillCleanseLowest = true;
    if ((m = desc.match(/^施放技能时，如果当前怒气小于4点，也能施放技能，技能伤害降低([\d.]+)%\*（4-当前怒气数量）$/))) out.tacticsLowAngerSkillPenalty = +m[1];
    if (/^对敌方造成伤害时，始终视敌人处于燃烧状态$/.test(desc)) out.tacticsTreatBurning = true;
    if ((m = desc.match(/^添加给此战法佩戴者的屏障状态，效果提升([\d.]+)%$/))) out.tacticsBarrierBoostPct = +m[1];
    if ((m = desc.match(/^施放技能后，如果目标与自己阵营一致，则为其添加屏障状态（吸收([\d.]+)%生命上限伤害）$/))) out.tacticsSkillRealmBarrierPct = +m[1];
    if ((m = desc.match(/^当自己生命降低到50%以下时，会为自己添加屏障状态（吸收([\d.]+)%生命上限伤害），每回合最多触发1次$/))) out.tacticsLowHpBarrierPct = +m[1];
    if ((m = desc.match(/^对敌方造成伤害时，伤害的([\d.]+)%比例会转化为屏障状态给自己添加$/))) out.tacticsDamageBarrierPct = +m[1];
    if ((m = desc.match(/^自己处于屏障状态时，免伤提升([\d.]+)%$/))) out.tacticsBarrierCutPct = +m[1];
    if ((m = desc.match(/^施放技能时，如果该次技能消耗怒气大于当前回合数.*本次技能伤害提升([\d.]+)%$/))) out.tacticsAngerRoundSkill = { damage: +m[1] };
    if ((m = desc.match(/^施放技能后，如果治疗效果溢出，则溢出部分的([\d.]+)%比例会转化为屏障状态添加给溢出的单位$/))) out.tacticsOverflowBarrierPct = +m[1];
    if ((m = desc.match(/^己方其他武将再次施放普攻或技能时，会使自己添加屏障效果（吸收([\d.]+)%生命上限伤害），每回合最多触发(\d+)次$/))) out.tacticsAllyRepeatBarrier = { pct: +m[1], cap: +m[2] };
    if ((m = desc.match(/^对敌方造成伤害时，如果其具有吸收直接伤害护盾，则该伤害的([\d.]+)%比例会无视护盾$/))) out.tacticsShieldBypassPct = +m[1];
    if (/^每回合的第一次敌方输出武将对自己造成的技能伤害会被免疫/.test(desc)) out.tacticsFirstOutputSkillImmune = true;
    if ((m = desc.match(/^施放技能时，如果该次技能所需消耗的怒气不足.*伤害提升([\d.]+)%\*此次借取的怒气数量，最多提升([\d.]+)%/))) out.tacticsBorrowAnger = { pct: +m[1], cap: +m[2] };
    if ((m = desc.match(/^受到直接伤害时，伤害的([\d.]+)%比例会转化为屏障状态添加给己方生命最少的其他武将$/))) out.tacticsReceiveAllyBarrierPct = +m[1];
    if ((m = desc.match(/^受到敌方武将暴击伤害时，有([\d.]+)%概率为己方全体添加屏障状态（吸收([\d.]+)%生命上限伤害），与该战法的佩戴者同阵营时，效果提升([\d.]+)%$/))) out.tacticsCritTeamBarrier = { chance: +m[1], pct: +m[2], realmBonus: +m[3] };
    if ((m = desc.match(/^全局回合开始前，己方全体暴击概率提升（([\d.]+)%\*己方场上其他同阵营武将数量），持续1回合$/))) out.tacticsRoundRealmCritPct = +m[1];
  }
  return out;
}
