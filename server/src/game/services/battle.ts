import {atticEffects,atticRoll,type AtticEffects} from './heroAtticCombat.ts';
import {atticAttributes} from './heroAtticState.ts';
import {heroLinkConflict} from './heroLinkState.ts';
import { animalSoulAttack } from './animalSoulState.ts';
import {heroMethodEffects,methodBorrowRoll,type HeroMethodEffects} from './heroMethodCombat.ts';
import { runeCombatOf, type RuneCombatEffects, type RuneCombatState } from './runeCombat.ts';
import { soulBookEffectsOf, type SoulBookEffects } from './soulBookCombat.ts';
import { soulBookFlat } from './soulBookState.ts';
import { dgnEffectiveHero, dgnMembership } from './dgnState.ts';
/**
 * 战斗战报生成（协议 14002，服务端 -> 客户端推送）。
 *
 * ★ 这是「能打出战斗」的关键：
 *   客户端**不自己算战斗**，而是等服务端下发完整战报（role_list + round_list），
 *   然后按 round_list 播放回合制动画（技能、伤害飘字、增益）。
 *   只回 R14102 而不推 14002，客户端就没有东西可播 -> 直接跳过战斗。
 *
 * 共享战斗模拟负责技能、怒气、状态、血量和客户端可播放的完整动作账本。
 */
import type { GameContext } from '../types.ts';
import type { Player } from '../player.ts';
import { getFormationFor } from '../modules/formation.ts';
import { currentHalo, findHero, getHeroes } from '../modules/hero.ts';
import type { HeroEntity } from '../modules/hero.ts';
import { titleAttrBonus } from '../modules/title.ts';
import { heroAttrs, mergeFlat, teamTalentAuraOf, runeHandbookOf } from './fighting.ts';
import { battleTalentsOf, type BattleTalents } from './battleTalents.ts';
import { artifactAttrOf, equippedArtifactsOf } from '../modules/artifact.ts';
import { guildSkillPer, guildActiveLevelAttr } from '../modules/guild.ts';
import { tacticsAttrOf, tacticsListOf } from '../modules/tactics.ts';
import { horseHandbookOf } from '../modules/horse.ts';
import { vipAchAttr } from './progress.ts';
/** ★ MIGRATE-2.1：性别目标过滤（孙鲁班「全体男性」/ 邓艾「全体未混乱的女性」） */
import { genderOf } from '../../data/heroGender.ts';
/** ★ 新手保护配置（MIGRATE-1.3）：读 ServerConfig.newbieProtection，可在 config.json 里覆盖 */
import type { NewbieProtectionConfig } from '../../core/config.ts';
/** ★ 战斗数值配置（MIGRATE-1.2 伤害公式融合）：读 config.json `battle` 段，可覆盖 */
import { battleConfigOf, DEFAULT_BATTLE_CONFIG } from '../../core/battleConfig.ts';
import type { BattleConfig } from '../../core/battleConfig.ts';
/** ★ 我方总战力（新手保护的「战力 < 阈值」条件用） */
import { computeFightCapacity } from '../modules/role.ts';
import { mazeValue, type MazeEffects } from './mazeRelics.ts';
import { silkEffectsOf, silkBonus, grantSilkBonus, type SilkEffects, type SilkState } from './jinnangSkills.ts';

/**
 * ★★★ 敌我双方共用一套属性口径（2026-10-04 修「100 级打死 600 级怪 / 战力显示很低」）。
 *
 * ## 改之前的病根：**同一件事有两套实现**
 *
 * | 位置 | 口径 | 曹休 lev=100 star=6 得到的 hp/atk/def |
 * |---|---|---|
 * | 战力侧 `fighting.ts:heroAttrs()`（= 客户端 `gHAttrSum`） | `heroBase + lev表 + careerstage + careerstar + 装备` + 星级万分比放大 | 91208 / 13682 / 3518 |
 * | 战斗侧 `battle.ts:ourUnits()`（**自己编的**） | `base × (1+(lev-1)×0.08) × (1+(star-1)×0.15)` | 24976 / 2665 / 555 |
 *
 * ⇒ 界面上按 13682 攻击算出来的 fc，打起来只有 2665 攻击 ——
 *   **战力数字和战斗强度彻底脱节**（用户原话：「武将输出也有问题…战力显示也非常低」）。
 *
 * 现在两边都走 `heroAttrs()`（客户端公式），`fc` 才真正等于战斗强度。
 *
 * ## 敌方侧的病根（「100 级打死 600 级怪」）
 *
 * `enemyUnitsFromBriefs()` 里配置的等级 `lev` **只被钳制、完全没参与属性计算**：
 * ```ts
 * const lev = Math.max(1, Math.min(600, ...));          // 读进来了
 * const rawHp  = base_hp * (1 + lev * 0.03);            // 600 级只有 19 倍
 * const rawAtk = base_atk * 1.2;                        // ★ 与 lev 完全无关！
 * const def    = base_def * (1 + lev * 0.01);
 * ```
 * 再加上「按我方总血量收敛」的 `hpCap/atkCap`（`min`），
 * 100 级和 600 级的怪被压成**几乎同一只**，越级屠杀就成立了。
 * 现在改成 `heroAttrs(foe 在它自己的 lev)`（`hero_data#lev` 表 600 级攻击 = 425277，
 * 100 级只有 4074，天然差 100 倍），收敛上限只做「可玩性下限」，
 * 且对 `hp/atk/def` 三个量都是**单调不降**的 ⇒ 600 级怪永远不弱于 100 级怪。
 */
export const ENEMY_LEV_MAX = 600;

/** 战报里的一个单位 */
export interface BattleUnit {
  dragon_vein_status?: number;
  silk?: SilkEffects;
  silkRoundStacks?: number;
  silkState?: SilkState;
  silkRound?: number;
  silkRollSerial?: number;
  silkDirectRound?: number;
  silkDirectDamage?: number;
  /** Actual HP damage awaiting one post-frame all-damage drain settlement. */
  silkDrainPending?: number;
  battleGroup?: number;
  /** Per-encounter mode, reset by makeBattleRecord; never a hero/save attribute. */
  pvpBattle?: boolean;
  silkActedRound?: number;
  onSilkDamage?: (target: BattleUnit, damage: number, maxTargets: number) => void;
  onInvincibilityAttempt?: () => boolean;
  silkGuardianInvincible?: boolean;
  silkFemaleReactRound?: number;
  onInvincibilityGranted?: () => void;
  onCutShieldGiven?: (target: BattleUnit) => void;
  silkAllyDeathStacks?: number;
  silkSplitPoints?: number;
  silkSplitReady?: boolean;
  onSilkSkillCast?: () => void;
  /** Encounter-only rules; never persisted in a hero's progression. */
  challenge?: { damagePct?: number; physicalCutPct?: number; magicCutPct?: number; healCutPct?: number;
    normalAngerCut?: number; roundHpLossPct?: number; roundAnger?: number; buffIds?: number[] };
  /** Present only in maze fights; never written back to the hero roster. */
  maze?: MazeEffects;
  onSkillStart?: (order: number) => void;
  id: number;
  base_id: number;
  name: string;
  lev: number;
  star: number;
  pos: number;
  /** 行动速度（客户端属性 33），用于每回合全体行动排序 */
  speed: number;
  anger: number;
  hp: number;
  hp_max: number;
  hp_def: number;
  sworn: number;
  realm: number;
  skin_id: number;
  wake_lev: number;
  soul_id: number;
  /** 普通攻击技能 id（hero_data.heroBase.normal_skill） */
  normal_skill: number;
  /** 怒气技能 id（hero_data.heroBase.anger_skill） */
  anger_skill: number;
  talents?: BattleTalents;
  soulBook?: SoulBookEffects;
  runeCombat?: RuneCombatEffects;
  heroMethod?: HeroMethodEffects;
  heroAttic?: AtticEffects;
  atticFragile?: {pct:number;round:number};
  atticBoost?: {pct:number;round:number};
  atticBoostUsedRound?:number;
  atticRollSerial?:number;
  methodGuard?: {cut:number;damage:number};
  methodWeaken?: {cut:number;evasion:number};
  methodRollSerial?: number;
  methodEnemies?: () => BattleUnit[];
  runeState?: RuneCombatState;
  runeRollSerial?: number;
  runeBlockedAtDeath?: boolean;
  /** Current HP for conditional equipment passives; the simulation owns this read-only closure. */
  currentBattleHp?: () => number;
  soulBarrierRound?: number;
  soulStrikeRound?: number;
  soulBookRollSerial?: number;
  exiledTalents?: BattleTalents;
  artifactPursuitCutPct?: number;
  combatAttrs?: Map<number, number>;
  damageStackPct?: number;
  damageAfterSkillStacks?: number;
  tacticsDeathStacks?: number;
  tacticsRoundStacks?: number;
  tacticsRealmStacks?: number;
  tacticsTemporaryDamage?: { round: number; pct: number };
  tacticsHitRound?: number;
  tacticsHits?: Map<BattleUnit, number>;
  tacticsLowHealRound?: number;
  tacticsLowBarrierRound?: number;
  tacticsBeforeDamage?: number;
  tacticsFirstOutputImmuneRound?: number;
  tacticsBorrowedAnger?: { round: number; amount: number };
  tacticsSkillSpent?: number;
  tacticsControlFailed?: boolean;
  tacticsExileImmuneUsed?: boolean;
  onStatusAttempt?: (bid: number) => boolean;
  onBuffCleared?: (bid: number, buff: NonNullable<ReturnType<BattleUnit['buffs']['get']>>) => void;
  onBarrierAdded?: (amount: number) => void;
  tacticsOverheals?: { target: BattleUnit; amount: number }[];
  tacticsRoundCrit?: { round: number; pct: number };
  skillStackPct?: number;
  lastActionKills?: number;
  lastBurningKills?: number;
  turnConfuseKills?: number;
  followupsRound?: number;
  followupsThisRound?: number;
  onStealthRemoved?: () => void;
  weakAtDeath?: boolean;
  suppressedAtDeath?: boolean;
  sleepingAtDeath?: boolean;
  suppressedHitRound?: number;
  suppressedHits?: number;
  executionSource?: BattleUnit;
  directHitRound?: number;
  directAttackers?: Set<number>;
  guaranteedCritRound?: number;
  guaranteedCritRounds?: Set<number>;
  actionAttackStackPct?: number;
  allyActionCount?: number;
  realmActionStacks?: number;
  angerShareCount?: number;
  deathHandled?: boolean;
  tornAtDeath?: boolean;
  reviveUsed?: boolean;
  reviveCount?: number;
  encounterDeaths?: number;
  revivalBanned?: boolean;
  skillCounterRound?: number;
  skillCastCount?: number;
  repeatSkillCount?: number;
  unyieldActive?: boolean;
  unyieldUsed?: boolean;
  unyieldEndRound?: number;
  unyieldDamage?: number;
  onAngerGain?: (amount: number) => void;
  onAngerLoss?: (amount: number) => void;
  /** 普攻技能语义（解析自 skill_data.desc） */
  normal_info: SkillInfo;
  /** 怒气技语义 */
  anger_info: SkillInfo;
  /**
   * 真实防御（attr.29）—— 只用于服务端伤害计算。
   * ★ 协议字段 `hp_def` 是**御甲（护盾）**，新手期恒为 0，别把防御塞进去。
   */
  def: number;
  /**
   * ★★ MIGRATE-1.2 双防分离：法术防御（attr 30，客户端 `Player_spell_def`）。
   *   法术/策略技能打这个单位时扣它（而不是 `def` / attr 29）。
   *   兜底口径：配置/等级表没有 attr 30 时 = `def`（与 Python `get('spell_def', get('def'))` 一致）。
   */
  spellDef: number;
  /**
   * ★ MIGRATE-1.2 暴击：attr 77（客户端 `Player_crit_pro_per`「暴击几率」，万分比）。
   *   实际暴击率 = `BATTLE_CONFIG.critRateBase% + attr77/10000×100%`（见 `critChanceOf()`）。
   */
  critRateBonus: number;
  /**
   * ★ MIGRATE-1.2 抗暴：attr 78（客户端 `Player_again_crit_per`「抗暴几率」，万分比）。
   *   直接从攻击者的暴击率里扣（任务书原稿把 78 写成「暴击伤害」，与客户端枚举不符，已按真实语义实现）。
   */
  antiCritBonus: number;
  /** 本场累计造成的伤害（结算面板 hero_stat.total_dmg 用，客户端直接读这个字段） */
  dealt: number;
  /** 本场累计治疗量（hero_stat.total_heal） */
  healed: number;
  /** 本场技能额外加怒（hero_stat.add_anger，不含基础 key=9） */
  angerAdded: number;
  /** 本场技能额外减怒（hero_stat.dec_anger，不含基础 key=9） */
  angerSpent: number;
  /** ★ 被**眩晕**跳过出手的回合数（`hero_stat.stun_count`） */
  stunCount: number;
  /** ★ 被**麻痹**跳过出手的回合数（`hero_stat.palsy_count`） */
  palsyCount: number;
  /** ★ 处于**沉默**的回合数（`hero_stat.silence_count`；沉默只禁怒气技，不跳过出手） */
  silenceCount: number;
  /** 身上生效的增益（buff_id -> {left 剩余回合, src 施法者, value 增益数值(%, 仅增伤类用)}） */
  buffs: Map<number, { left: number; src: BattleUnit; value?: number; stack?: number; autoId?: number; duration?: number; hits?: number; shieldLeft?: number; roundEnd?: number; healHpPct?: number; immuneTypes?: number[]; endAngerDown?: number; damageCut?: number; critDamageCut?: number; silkDotPct?: number; silkHealBlock?: boolean; silkInvincibleBlock?: boolean; noDamageTraits?: boolean; damageTargetCapacity?: number }>;
  /** 被控制（眩晕/麻痹/沉默/放逐/混乱）时跳过的出手次数 */
  skipTurns: number;
  /** 眩晕/麻痹等控制是否生效中（本回合是否还能出手） */
  controlled: boolean;
  /**
   * 护盾值（`eff_type` 3/10/19/25）—— 受伤时**先扣护盾再扣血**，归零即移除。
   * 19 是「按生命上限百分比」的护盾，25 是「按治疗量」的护盾。
   */
  shield: number;
  openingShieldPct?: number;
  /** 无敌（`eff_type` 7/13/15）：本回合免疫所有伤害 */
  invincible: boolean;
  /**
   * 常驻伤害减免（0~0.9 的小数）—— 只来自**国家队 halo** 的「伤害减免+5%/10%」。
   *
   * 该属性**不进战力**（客户端 `getAttrCoef` 对它权重为 0），所以它只影响战斗结算；
   * 与 `eff_type=3` 的减伤 buff 走同一条乘法（`calcDamage`）。
   */
  dmgCut: number;
}

/* ------------------------------------------------------------------ */
/* 增益（skill_buff_data.buffData，518 条 / 34 种 eff_type）              */
/* ------------------------------------------------------------------ */

/**
 * `skill_data.desc` 里提到的状态 → buff 名（用于把技能和 buff 配置对上）。
 * 例：「并有30%概率为其添加燃烧状态」→ 燃烧。
 */
const BUFF_NAME_PATTERNS: [number, RegExp][] = [
  [1, /眩晕|晕眩/],
  [5, /麻痹/],
  [6, /沉默/],
  [2, /中毒/],
  [8, /燃烧|灼烧/],
  [3, /伤害降低|减伤/],
  [4, /持续加血|回复.*每回合/],
  [7, /无敌/],
  [23, /放逐/],
  [26, /混乱/],
  [32, /隐身/],
  [33, /疲劳/],
  [42, /撕裂/],
  [24, /链接符/],
  [31, /压制/],
  [38, /沉睡/],
  [43, /虚弱/],
];

/**
 * 跳过出手：眩晕 1 / 放逐 23 / 沉睡 38。
 *
 * ⚠️ **6（沉默）不在这里** —— 沉默是"**只能普攻、不能放怒气技，满怒保留**"，
 * 原来把它也算进"跳过出手"是错的。依据：
 *   - `skill_buff_data.buffData[601] = 沉默 | 沉默1回合`；
 *   - 朋友那份 Python 实现的效果表（`Phase2-B9-buff系统实现.md` §2）：
 *     `6 | 沉默 | 只能普攻，满怒保留，结束后可释放怒气技`。
 */
const CONTROL_TYPES = new Set([1, 23, 38]);
/** 沉默（6）：只能普攻（不跳过出手） */
const SILENCE_TYPES = new Set([6]);

/** 该 `eff_type` 是否会**跳过出手**（供测试锁语义：`isControlType(6)` 必须是 `false`） */
export function isControlType(effType: number): boolean {
  return CONTROL_TYPES.has(Number(effType));
}

/**
 * ★★ **被控制的统计**：每回合结束时统一数一次（眩晕 1 / 麻痹 5 / 沉默 6）。
 *
 * ## 为什么不在 `buildAction` 的 `hasControl` 分支里数（2026-10-05 排查记录）
 * 每回合是「我方全体 → 敌方全体」依次过 `buildAction`：
 * - **被眩晕的单位如果在敌方阶段**，它那一刻还没有眩晕 buff（是我方本回合刚挂上去的）
 *   ⇒ 在 `hasControl` 里数会**少一个回合**（实测：眩晕 2 回合只记到 1）；
 * - **阵亡单位**压根不会再轮到出手，它的计数永远数不到。
 * 所以改成回合结束时遍历还活着的单位，谁身上有控制就 +1。
 */
export function countControls(ctx: GameContext, list: BattleUnit[], hp: Map<number, number>): void {
  for (const u of list) {
    if (!isLiving(u, hp)) continue;
    const types = new Set<number>();
    for (const id of u.buffs.keys()) {
      const bi = buffInfoOf(ctx, id);
      if (bi) types.add(bi.effType);
    }
    if (types.has(1)) u.stunCount += 1;
    if (types.has(5)) u.palsyCount += 1;
    /** 沉默只禁怒气技、不跳过出手，单独统计（`silence_count`） */
    if (types.has(6)) u.silenceCount += 1;
  }
}

/** 该 `eff_type` 是否是**沉默**（只禁怒气技，不跳过出手） */
export function isSilenceType(effType: number): boolean {
  return SILENCE_TYPES.has(Number(effType));
}
/** DOT / 持续治疗类 eff_type */
const DOT_TYPES = new Set([2, 8, 4]);
/**
 * ★ 护盾类分两种机制，别搞混（看 `desc` 就能区分）：
 *   - **`eff_type` 3 = 伤害降低 N%**（例：`伤害降低20%护盾1回合`）
 *     → 减伤系数，不是吸收盾
 *   - **`eff_type` 10/19/25 = 吸收伤害护盾**（例：`吸收伤害护盾（6%生命上限）`）
 *     → 真护盾，先扣盾再扣血
 */
const SHIELD_TYPES = new Set([10, 19, 25]);

// The native HP handlers absorb shields, including DOT key 27 and negative key 5.
// Temporarily remove and restore the existing balance in the same attribute frame.
// Key 31 cannot be used here: its native execution handler removes living targets too.
function isLiving(unit: BattleUnit, hp: Map<number, number>): boolean {
  return (hp.get(unit.id) ?? unit.hp) > 0 || !!unit.unyieldActive;
}

function increaseAnger(unit: BattleUnit, amount: number, extra = true) {
  if (unit.buffs.has(1331)) return;
  unit.anger += amount;
  if (extra) unit.angerAdded += amount;
  if (amount > 0) unit.onAngerGain?.(amount);
}

// Father protection keeps the native actor at zero HP. Damage still reaches it,
// but cannot kill it; awakened Liu Shan stores a fraction for his next skill.
function atticIncoming(unit:BattleUnit):number{return unit.atticFragile&&unit.atticFragile.round===unit.silkRound?1+unit.atticFragile.pct/100:1;}
function atticSupport(source:BattleUnit,target:BattleUnit,amount:number,round:number):void{
 const effect=source.heroAttic?.support;if(!effect||source===target||amount<=0||source.buffs.has(1331)||source.buffs.has(10701)||target.buffs.has(1331)||target.atticBoostUsedRound===round)return;
 if(atticRoll(source.id,target.id,round,source.atticRollSerial=(source.atticRollSerial??0)+1,amount*effect.chancePerAnger)){
  target.atticBoostUsedRound=round;target.atticBoost={pct:effect.damage,round};
 }
}
function damageLoss(unit: BattleUnit, before: number, damage: number, amplify=true): number {
  if (unit.buffs.has(1331)) return 0;
  const amount = Math.max(0, Math.round(damage*(amplify?atticIncoming(unit):1)));
  if (amount > 0 && before > 0) unit.tacticsBeforeDamage ??= before;
  if (unit.unyieldActive) {
    unit.unyieldDamage = (unit.unyieldDamage ?? 0) + amount * (unit.talents?.unyieldAbsorbPct ?? 0) / 100;
    return amount;
  }
  if (before > 0 && amount >= before && mazeValue(unit, 26) && !unit.maze!.guardianUsed) {
    unit.maze!.guardianUsed = true; unit.maze!.guardianPending = true;
    unit.silkGuardianInvincible = canAcquireInvincibility(unit,7);
    unit.invincible ||= unit.silkGuardianInvincible;
    return Math.max(0, before - 1);
  }
  return Math.min(before, amount);
}

function recordDamage(source: BattleUnit, target: BattleUnit, amount: number, traitDamage = amount, maxTargets = 1) {
  source.dealt += amount;
  if (source.battleGroup !== target.battleGroup && traitDamage > 0) {
    if (source.silk?.damageDrainPct) source.silkDrainPending = (source.silkDrainPending ?? 0) + traitDamage;
    source.onSilkDamage?.(target,traitDamage,maxTargets);
  }
}

function clearDeadState(ctx: GameContext, unit: BattleUnit) {
  if (unit.unyieldActive || !unit.unyieldUsed && (unit.talents?.unyieldRounds ?? 0) > 0) return;
  if ([...unit.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 35)) unit.revivalBanned = true;
  unit.tornAtDeath ||= [...unit.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 42);
  unit.runeBlockedAtDeath ||= unit.buffs.has(1331) || unit.buffs.has(10701);
  unit.weakAtDeath ||= [...unit.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 43);
  unit.suppressedAtDeath ||= [...unit.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 31);
  unit.sleepingAtDeath ||= [...unit.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 38);
  unit.buffs.clear(); unit.shield = 0; unit.invincible = false;
  unit.silkState = {};unit.atticFragile=undefined;unit.atticBoost=undefined;
  unit.silkDrainPending = 0;
  unit.silkSplitPoints = 0; unit.silkSplitReady = false;
  if (unit.maze) unit.maze.poison = [];
}

function indirectEffects(shield: number, key: number, delta: number, restoreShield = shield) {
  return [
    ...(shield > 0 && delta < 0 ? [{ key: 44, val: -shield }] : []),
    { key, val: delta },
    ...(restoreShield > 0 && delta < 0 ? [{ key: 44, val: restoreShield }] : []),
  ];
}

/** A refreshed shield replaces its own balance; unrelated shields retain theirs. */
function replaceShield(unit: BattleUnit, bid: number, amount: number, copied = false, additive = false): number {
  const rec = unit.buffs.get(bid)!;
  const before = unit.shield;
  const other = Math.max(0, before - (rec.shieldLeft ?? 0));
  rec.shieldLeft = Math.max(0, Math.min((additive ? rec.shieldLeft ?? 0 : 0) + Math.round(amount * (1 + (unit.talents?.tacticsBarrierBoostPct ?? 0) / 100) *
    Math.max(0, 1 - silkBonus(unit.silkState, 'shieldCut', unit.silkRound ?? 0) / 100)), unit.hp_max - other));
  unit.shield = other + rec.shieldLeft;
  const granted = additive ? Math.max(0, unit.shield - before) : rec.shieldLeft;
  if (!copied && granted > 0) unit.onBarrierAdded?.(granted);
  return unit.shield - before;
}

function removeShield(unit: BattleUnit, bid: number): number {
  const rec = unit.buffs.get(bid);
  const loss = Math.min(unit.shield, rec?.shieldLeft ?? 0);
  if (rec) rec.shieldLeft = 0;
  unit.shield -= loss;
  return loss;
}

function absorbShield(unit: BattleUnit, damage: number): number {
  let remaining = Math.min(unit.shield, damage);
  const absorbed = remaining;
  // Consume the oldest instance first, preserving the balance of later shields.
  for (const rec of unit.buffs.values()) {
    if (!remaining) break;
    const loss = Math.min(rec.shieldLeft ?? 0, remaining);
    if (loss) rec.shieldLeft! -= loss;
    remaining -= loss;
  }
  unit.shield -= absorbed;
  return absorbed;
}
/** 减伤类 eff_type（伤害降低 N%） */
const DMG_CUT_TYPES = new Set([3, 41]);

/* ------------------------------------------------------------------ */
/* 技能/怒气常量（★ 集中在这里，方便按实测微调）                          */
/* ------------------------------------------------------------------ */

/**
 * 怒气基础规则（8827 的 8 回合回放与 BWXX 客户端共同核对）:
 *   - 4 点是释放门槛和消耗，溢出怒气保留；客户端支持显示大于 4 的数值。
 *   - **一动回 2 点**怒气
 *   - 初始怒气为 2 加实际属性 83；有五阶基础怒气天赋的武将通常为 4。
 *   - 客户端**不会**自己涨怒/清零，全靠服务端下发 change_effs
 */
const ANGER_SKILL_COST = 4;
/** 出手一次获得的怒气 */
const ANGER_PER_ACTION = 2;
/** 基础初始怒气，额外部分来自属性 83。 */
const ANGER_INIT_BEFORE_BREAK = 2;
/**
 * MIGRATE-1.1：受击回怒常量已随「被攻击者不回怒」修复移除（对齐 Python
 * battle.py —— 那里 `ANGER_ON_HIT = 2` 也只剩死代码，没有任何引用）。
 */
/** 怒气技的目标数：act_type=5（纵排）时打同一列的敌人 */
const ANGER_ROW_TARGETS = 1;

/**
 * 技能伤害倍率（万分比）。
 * `skill_data.desc` 里写的是「造成235%物理伤害」，但服务端才是权威数值来源，
 * 这里按技能类型给固定倍率：普攻 100%、怒气技 235%（当前所有怒气技都是这个档）。
 */
const NORMAL_SKILL_RATE = 10000;
const ANGER_SKILL_RATE = 23500;

/** 属性变更 key（客户端 attrChangeBack 里硬编码比较的数字，不是 AttrNameConst） */
/**
 * 伤害。★ 用 **2**（普通伤害）/ **3**（暴击）：客户端 `executeFrameFloat` 会把这条数值
 *   按技能的 `frame_count` **分摊到骨骼动作的每个 atk 事件帧**上 —— 一串飘字、血条分段下掉，
 *   这才是官方战斗的打击感。一次性掉血（key=5）只有一个飘字，很"鸡肋"。
 *   key=5 只留给治疗/回血（客户端把它当"立即生效"）。
 */
const EFF_DMG = 2;
const EFF_CRIT = 3;
const EFF_HP = 5;
/** 怒气增减（带飘字 + 特效 1010008/1010009） */
const EFF_ANGER = 4;
/** 普攻回怒/怒气技消耗，不计技能额外加减怒统计。 */
const EFF_ANGER_BASE = 9;

/* ------------------------------------------------------------------ */
/* 技能描述解析（skill_data.desc 是唯一可靠的技能语义来源）                 */
/* ------------------------------------------------------------------ */

/**
 * 目标范围 —— **完全按 `skill_data.desc` 的文本解析**（用户要求："武将打人应该根据他的文本来"）。
 *
 * 全部 286 个技能的文本开头只有 42 种（`build/skill_scope.mjs` 统计过），
 * 归成下面这些语义。
 *
 * ★★ 位置几何（MIGRATE-2.1 与 Python 审计对齐，浏览器实测验证：
 *    赵云「纵排」→ 敌方 1、4；张飞「前排」→ 敌方 1、2、3）：
 * ```
 * 前排 = pos 1~3      后排 = pos 4~6      纵排/列 = (pos-1)%3（1↔4、2↔5、3↔6）
 * 3×2 阵型：row = ⌊(pos-1)/3⌋（后排单体/周边几何用），col = (pos-1)%3
 * ```
 */
const FoeScope = {
  /** 单体（默认） */
  single: 1,
  /** 纵排：锚点所在的那一**列**（(pos-1)%3）→ 1↔4 / 2↔5 / 3↔6 */
  row: 2,
  /** 前排：pos 1~3 全部 */
  front: 3,
  /** 后排：pos 4~6（`后排单体` 只取 1 个） */
  back: 4,
  /** 随机/按条件选 N 个（N 与筛选方式见 `SkillInfo.pickCount` / `pickBy`） */
  pick: 5,
  /** 全体 */
  all: 6,
  /** 主目标 + 其周边（3×2 阵型内曼哈顿距离 ≤ 1 的相邻站位） */
  splash: 7,
  /** 两个纵排（优先选人多的一排） */
  twoRows: 8,
} as const;

function maximumAttackTargets(info: { scope: number; pickCount: number }): number {
  return info.scope === FoeScope.all ? 6 : info.scope === FoeScope.twoRows || info.scope === FoeScope.splash ? 4 :
    info.scope === FoeScope.row ? 2 : info.scope === FoeScope.front ? (info.pickCount === 1 ? 1 : 3) :
    info.scope === FoeScope.back ? (info.pickCount === 1 ? 1 : 3) : info.scope === FoeScope.pick ? Math.max(1, info.pickCount) : 1;
}

/** `pick` 范围的挑选依据 */
type PickBy = 'random' | 'lowestHp' | 'lowestHpPct' | 'topAtk' | 'lowestAnger';

interface SkillInfo {
  directHpPct?: number;
  additionalHpPct?: number;
  /** 伤害万分比（100% → 10000） */
  rate: number;
  /**
   * ★★ MIGRATE-1.2：伤害类型 —— 物理技能扣目标**物理防御**（attr 29），
   *   法术/策略技能扣目标**法术防御**（attr 30）—— 移植 Python `battle.py` 的双防分离。
   *   识别规则与 Python 一致：desc 里含「法术伤害」或「策略伤害」即法术，否则物理。
   */
  isMagic: boolean;
  scope: number;
  /** `scope = pick` 时选几个 */
  pickCount: number;
  /** `scope = pick` 时按什么挑 */
  pickBy: PickBy;
  /** 纯治疗技能（desc 里没有"造成…伤害"） */
  isHeal: boolean;
  /** 治疗万分比 */
  healRate: number;
  /** 治疗目标: self=自己, lowest=生命最少的己方, all=己方全体 */
  healTarget: 'self' | 'lowest' | 'all' | 'none';
  /** 治疗目标个数（"治疗己方生命最少的3名单位" → 3） */
  healCount: number;
  /** 吸血万分比（"其中X%比例会吸收为生命"） */
  drainRate: number;
  /** 吸血目标（MIGRATE-2.2）：self=治疗自己，ally_lowest=治疗己方生命最少的其他武将 */
  drainTarget: 'self' | 'ally_lowest';
  /** 伤害后给自己加怒（"并使自己怒气增加1点"） */
  selfAnger: number;
  /** 伤害后给己方其他武将加怒（"并使己方其他武将怒气增加1点"） */
  teamAnger: number;
  targetAngerDown: number;
  buffRounds: number;
  buffPower: number;
  consumeAllAnger: boolean;
  angerDamageRate: number;
  extraNormal: boolean;
  extraNormalNoTraits?: boolean;
  selfAngerMinTargets: number;
  fewerTargetBonus: number;
  stealthChance: number;
  fallback: SkillInfo | null;
  burnHealPct: number;
  /** 该技能会施加的增益 id（0 = 无；来自 `skill_buff_data.buffData`） */
  buffId: number;
  /**
   * ★ MIGRATE-2.2：debuff 命中概率（百分比 0~100，默认 100）。
   *   来自技能描述「并有45%概率为其添加眩晕状态」。**必须掷概率** ——
   *   原来无条件挂载，45% 的眩晕变成了 100% 眩晕。
   */
  buffChance: number;
  /**
   * ★ MIGRATE-2.2：自我增伤增益（「并使自己伤害提升10%，持续7回合，可叠加」，
   *   太史慈/文鸯类）。挂在**攻击者自己**身上（不是被打的目标），
   *   数值存 buff 实例的 `value`，`calcDamage` 按攻击者身上 eff_type=16 的总值加成。
   */
  selfDmgUp: { pct: number; rounds: number; stackable: boolean } | null;
  allyDmgCut: { pct: number; rounds: number; target: 'self' | 'front' | 'all' } | null;
  /**
   * ★★ MIGRATE-2.1：性别条件（0 = 无，1 = 只打男性，2 = 只打女性）。
   * 来自技能描述「…男性武将 / …女性武将」（孙鲁班 / 邓艾）。
   */
  gender: 0 | 1 | 2;
  /** 「全体未混乱的女性武将」：排除身上带混乱 buff（eff_type 26）的目标 */
  noConfuse: boolean;
  /** 该技能的附加效果是否要求目标处于燃烧状态 */
  requiresBurn: boolean;
  /** 目标燃烧时额外提升本次伤害的百分比 */
  burnDamageUpPct: number;
  /** 目标燃烧时额外提升暴击概率的百分比 */
  burnCritUpPct: number;
  /** 燃烧目标低于生命线时的概率斩杀（0 表示无此效果） */
  burnExecuteBelowPct: number;
  burnExecuteChance: number;
  /** 目标带屏障/吸收护盾时追加的间接伤害倍率（万分比） */
  shieldExtraRate: number;
  /** 「攻击最高的1单位**和随机2名其他**单位」（魔·张飞）：最高攻击锚点外再随机 N 个 */
  highestRandom: number;
  /**
   * 性别回退时的特殊规则（Python `_select_targets`）：无匹配性别目标时回退对方性别，
   * 若描述里还带「生命百分比最少」，回退后按 hp_pct 选 3 名（否则按 hp 选 1 名）。
   */
  genderFallbackPct: boolean;
}

/**
 * 仅供自检脚本调用：把 `skill_data.desc` 解析成范围信息（`build/dump_scope.mjs` 用）。
 * 生产代码不要用它 —— 正常路径是 `skillInfoOf()`（带缓存）。
 */
export function parseSkillForTest(desc?: string, actType?: number): SkillInfo {
  return parseSkill(desc, actType);
}

function parseSkill(desc?: string, actType?: number): SkillInfo {
  const full = String(desc ?? '');
  const alternate = full.split('改为')[1]?.split(/\n|<font/)[0];
  const d = alternate ? full.split('如果敌方场上没有')[0] : full;
  const out: SkillInfo = {
    rate: 10000,
    /** ★ 双防分离：desc 含「法术伤害/策略伤害」→ 法术技能（扣 attr 30） */
    isMagic: /(?:法术|策略)伤害/.test(d),
    scope: FoeScope.single,
    pickCount: 1,
    pickBy: 'lowestHp',
    isHeal: false,
    healRate: 0,
    healTarget: 'none',
    healCount: 1,
    drainRate: 0,
    drainTarget: 'self',
    selfAnger: 0,
    teamAnger: 0,
    targetAngerDown: 0, buffRounds: 0, buffPower: 0,
    consumeAllAnger: false, angerDamageRate: 0, extraNormal: false, selfAngerMinTargets: 0,
    fewerTargetBonus: 0,
    stealthChance: 0, fallback: null, burnHealPct: 0,
    buffId: 0,
    buffChance: 100,
    selfDmgUp: null,
    allyDmgCut: null,
    gender: 0,
    noConfuse: false,
    requiresBurn: false,
    burnDamageUpPct: 0,
    burnCritUpPct: 0,
    burnExecuteBelowPct: 0,
    burnExecuteChance: 0,
    shieldExtraRate: 0,
    highestRandom: 0,
    genderFallbackPct: false,
  };
  // 伤害倍率："造成235%物理伤害" / "造成315%法术伤害"
  const dmg = d.match(/造成\s*([\d.]+)\s*%/);
  // 治疗/恢复倍率："恢复90%攻击的生命" / "生命恢复30%"
  const heal = d.match(/恢复\s*([\d.]+)\s*%/) ?? d.match(/生命恢复\s*([\d.]+)\s*%/);
  // 吸血："其中30%比例会吸收为生命"
  const drain = d.match(/其中\s*([\d.]+)\s*%/);
  if (dmg) out.rate = Math.round(parseFloat(dmg[1]) * 100);
  if (heal) out.healRate = Math.round(parseFloat(heal[1]) * 100);
  if (drain) out.drainRate = Math.round(parseFloat(drain[1]) * 100);
  /**
   * ★ MIGRATE-2.2 吸血目标（与 Python `simulate_battle` 同口径）：
   *   「吸收为生命治疗自己」→ 自己；「治疗己方生命最少的其他武将」→ 友方最低血（非自己）。
   */
  if (out.drainRate > 0) {
    out.drainTarget = /治疗己方生命最少的其他武将/.test(d) ? 'ally_lowest' : 'self';
  }
  /**
   * ★ MIGRATE-2.2 debuff 概率：「并有45%概率为其添加眩晕状态」→ 45。
   *   不写概率的（如「为其添加…」直挂）保持 100%。
   */
  const buffChanceM = d.match(/([\d.]+)\s*%\s*(?:的)?概率/);
  if (buffChanceM) out.buffChance = Math.min(100, Math.max(0, parseFloat(buffChanceM[1])));
  /**
   * ★ MIGRATE-2.2 自我增伤：「并使自己伤害提升10%，持续7回合，可叠加」。
   *   回合数取描述里的「持续N回合」，缺省 7（配置表两条都写 7）。
   */
  const dmgUpM = d.match(/使自己伤害提升\s*([\d.]+)\s*%/);
  if (dmgUpM) {
    const roundsM = d.match(/持续\s*(\d+)\s*回合/);
    out.selfDmgUp = {
      pct: parseFloat(dmgUpM[1]),
      rounds: Math.max(1, Number(roundsM?.[1] ?? 7)),
      stackable: /可叠加/.test(d),
    };
  }
  /** 条件技能：燃烧目标才触发附加伤害/状态。 */
  out.requiresBurn = /目标(?:处于|具有)燃烧状态/.test(d);
  const burnDamageM = d.match(/目标处于燃烧状态[^。]*?伤害提升\s*([\d.]+)\s*%/);
  if (burnDamageM) out.burnDamageUpPct = Math.max(0, parseFloat(burnDamageM[1]));
  const burnCritM = d.match(/目标处于燃烧状态[^。]*?暴击概率提升\s*([\d.]+)\s*%/);
  if (burnCritM) out.burnCritUpPct = Math.max(0, parseFloat(burnCritM[1]));
  const executeM = d.match(/目标处于燃烧状态且生命小于\s*([\d.]+)\s*%[^。]*?([\d.]+)\s*%\s*概率为其添加暴毙状态/);
  if (executeM) {
    out.burnExecuteBelowPct = Math.max(0, parseFloat(executeM[1]));
    out.burnExecuteChance = Math.min(100, Math.max(0, parseFloat(executeM[2])));
  }
  const shieldExtraM = d.match(/目标具有屏障或吸收护盾状态[^。]*?额外造成\s*([\d.]+)\s*%\s*攻击/);
  if (shieldExtraM) out.shieldExtraRate = Math.max(0, Math.round(parseFloat(shieldExtraM[1]) * 100));
  const cutM = d.match(/(?:使得|使)?(自己|己方前排武将|己方全体)获得免伤\s*([\d.]+)%\s*(?:的)?护盾，持续\s*(\d+)回合/);
  if (cutM) out.allyDmgCut = {
    pct: Number(cutM[2]), rounds: Math.max(1, Number(cutM[3])),
    target: cutM[1] === '自己' ? 'self' : cutM[1] === '己方前排武将' ? 'front' : 'all',
  };

  // 怒气加成："并使自己怒气增加1点" / "并使己方其他武将怒气增加1点"
  const selfAngerM = d.match(/自己怒气增加\s*(\d+)\s*点/);
  if (selfAngerM) out.selfAnger = Number(selfAngerM[1]);
  const teamAngerM = d.match(/己方其他武将怒气增加\s*(\d+)\s*点/) ?? d.match(/己方.*怒气增加\s*(\d+)\s*点/);
  if (teamAngerM) out.teamAnger = Number(teamAngerM[1]);
  out.targetAngerDown = Number(d.match(/使其怒气减少\s*(\d+)\s*点/)?.[1] ?? 0);
  out.buffRounds = Number(d.match(/持续\s*(\d+)\s*回合/)?.[1] ?? 0);
  out.buffPower = Number(d.match(/施放者攻击力\s*([\d.]+)%/)?.[1] ?? 0);
  out.consumeAllAnger = /消耗全部怒气/.test(d);
  out.angerDamageRate = Number(d.match(/造成\s*([\d.]+)%\s*\*\s*当前怒气/)?.[1] ?? 0) * 100;
  out.extraNormal = /再次施放普攻/.test(d);
  out.extraNormalNoTraits = /再次施放的普攻不会增加怒气和触发特性/.test(d);
  out.selfAngerMinTargets = Number(d.match(/目标数量大于\s*(\d+)/)?.[1] ?? 0);
  out.fewerTargetBonus = Number(d.match(/(?:技能目标减少1个，技能伤害提升|目标每减少一名，该伤害提升|敌方减少1个目标，自己伤害提升)\s*([\d.]+)%/)?.[1] ?? 0);
  out.stealthChance = Number(d.match(/([\d.]+)%概率为己方攻击力最高的其他武将添加隐身/)?.[1] ?? 0);
  if (alternate) {
    out.fallback = parseSkill(alternate, actType);
    if (!/造成\s*[\d.]+\s*%/.test(alternate)) out.fallback.rate = out.rate;
  }
  out.burnHealPct = Number(d.match(/目标处于燃烧状态[^。]*自己与己方生命最少的1名其他武将生命恢复\s*([\d.]+)%/)?.[1] ?? 0);

  /**
   * ★ 纯治疗 vs 附带恢复：
   *   「治疗己方全体，为其恢复90%攻击的生命」（刘备/大乔/华佗）、
   *   「治疗己方生命最少的3名单位，为其恢复175%攻击的生命」（荀彧）→ 纯治疗（没有"造成伤害"）
   *   「攻击敌方单体，对其造成315%物理伤害，并使自己生命恢复30%」（孙坚）→ 伤害 + 自我恢复
   *   原来只判断"有恢复且没有造成伤害"，把孙坚这种算成治疗是错的。
   */
  const healsParty = /治疗己方|治疗友方|为友方|己方.*恢复|恢复.*己方/.test(d);
  const healsSelf = /自己.*恢复|恢复.*自己|自身.*恢复/.test(d);
  if (heal && !dmg && (healsParty || healsSelf)) {
    out.isHeal = true;
    out.healTarget = healsParty ? (/全体/.test(d) ? 'all' : 'lowest') : 'self';
    /** 「治疗己方生命最少的3名单位」→ 3 个；「治疗己方全体」→ 全体 */
    const n = d.match(/治疗己方.*?(\d+)\s*[名个]/);
    out.healCount = out.healTarget === 'all' ? 99 : Math.max(1, Number(n?.[1] ?? 1));
    out.rate = 0;
  } else if (heal && dmg && healsSelf && !out.burnHealPct) {
    // 伤害技能顺带回自己血（孙坚）：当吸血处理，治疗目标固定为自己
    out.healTarget = 'self';
  }

  /**
   * ★★ 目标范围：**按文本逐条判**（顺序即优先级，先判更具体的）。
   *   只有"主动攻击/治疗"的技能才有范围；被动/光环（`战斗开始时`/`回合结束`/`【被动】`/`免疫…`）
   *   不主动出手 —— 但它们的 `desc` 也不会以"攻击敌方"开头 ✓，所以走默认单体即可。
   */
  if (!out.isHeal) {
    const num = (re: RegExp): number => {
      const m = d.match(re);
      return Math.max(1, Number(m?.[1] ?? 1));
    };
    /**
     * ★★ MIGRATE-2.1：**目标范围/性别/单体只看第一分句**（与 Python `_skill_info` 同口径：
     * `clause = desc.split('，',1)[0]`）。后面分句是附加效果（吸血治疗/回怒/概率状态等），
     * 不改主目标范围 —— 否则黄月英「攻击敌方后排单体，…并吸血治疗生命最少的其他友军」
     * 会被后半句的「生命最少」改成打 1 个残血。
     */
    const head = d.split('，', 1)[0];
    if (/女性武将/.test(head)) out.gender = 2;
    else if (/男性武将/.test(head)) out.gender = 1;
    out.noConfuse = /未混乱/.test(head);
    const extraRandom = head.match(/随机\s*(\d+)\s*名其他/);
    out.highestRandom = extraRandom ? Number(extraRandom[1]) : 0;
    out.genderFallbackPct = out.gender !== 0 && /生命百分比最少/.test(d); // Python 用全描述判断这条回退
    if (/敌方全体|敌方所有|全体未混乱的女性武将|敌方全体男性武将/.test(head)) {
      out.scope = FoeScope.all;
      out.pickCount = 99; // 全体：目标数不限制（Python count=99）
    } else if (/敌方两纵排|两纵排/.test(d)) {
      out.scope = FoeScope.twoRows;
      out.pickCount = 99;
    } else if (/及其周边|及周围/.test(head)) {
      out.scope = FoeScope.splash;
      out.pickCount = 99;
    } else if (/攻击敌方随机\s*\d+\s*[名人]|对敌方随机\s*\d+\s*人/.test(head)) {
      out.scope = FoeScope.pick;
      out.pickCount = num(/随机\s*(\d+)\s*[名人]/);
      out.pickBy = 'random';
    } else if (/生命百分比最少/.test(head)) {
      out.scope = FoeScope.pick;
      out.pickCount = num(/生命百分比最少的\s*(\d+)\s*[名个]/);
      out.pickBy = 'lowestHpPct';
    } else if (/生命最少/.test(head)) {
      out.scope = FoeScope.pick;
      out.pickCount = num(/生命最少的\s*(\d+)\s*[名个]/);
      out.pickBy = 'lowestHp';
    } else if (/攻击最高/.test(head)) {
      out.scope = FoeScope.pick;
      out.pickCount = num(/攻击最高的\s*(\d+)\s*[名个位]/);
      out.pickBy = 'topAtk';
      /** 「攻击最高的1单位和随机2名其他单位」→ 锚点 1 个 + 随机 2 个（`highestRandom`，MIGRATE-2.1） */
    } else if (/怒气最少/.test(head)) {
      out.scope = FoeScope.pick;
      out.pickCount = num(/怒气最少的\s*(\d+)\s*[名个]/);
      out.pickBy = 'lowestAnger';
    } else if (/敌方纵排/.test(head)) {
      out.scope = FoeScope.row;
      out.pickCount = 99;
    } else if (/敌方前排/.test(head)) {
      out.scope = FoeScope.front;
      out.pickCount = 99;
    } else if (/敌方后排/.test(head)) {
      /** 「攻击敌方后排」= 后排整列；「攻击敌方后排单体」= 后排 1 个 */
      out.scope = FoeScope.back;
      out.pickCount = /后排单体/.test(head) ? 1 : 0;
    } else if (actType === 5) {
      /** `act_type=5` 的动作本身就是群攻动作（配置里与纵排技能对应） */
      out.scope = FoeScope.row;
    } else {
      out.scope = FoeScope.single;
    }
    /** 「…单体」覆盖：Python `if '单体' in clause: count = 1`（后排单体/单体女性武将等） */
    if (/单体/.test(head)) out.pickCount = 1;
  }

  return out;
}

/**
 * 读一个技能的语义。
 * ★ 返回**必须**是完整的 SkillInfo —— 少一个字段就会在 `info.selfAnger > 0`
 *   这类判断上抛 TypeError，整个 buildAction 崩掉，那个武将就"整场不动"
 *   （大乔不动就是这个原因：他 skillId=0 走了兜底分支，而兜底对象漏了字段）。
 */
function defaultSkillInfo(): SkillInfo {
  return parseSkill();
}

/** 一次增益施加的记录（用于生成战报的 `buff_action_list`） */
interface PendingBuff {
  action?: Record<string, unknown>;
  beforeAction?: boolean;
  actionType?: number;
  hpDelta?: number;
  shieldDelta?: number;
  /** A separate HP attribute action; key 31 is reserved for execution deaths. */
  indirect?: boolean;
  bypassShield?: number;
  restoreShield?: number;
  /** 所属动作的 order（与 skill_action_list 共用编号空间） */
  order: number;
  autoId: number;
  buffId: number;
  stack: number;
  duration: number;
  durationLeft: number;
  casterId: number;
  casterGroup: number;
  targetId: number;
  targetGroup: number;
}

/** 读一个技能增益的语义（`skill_buff_data.buffData[buff_id]`） */
interface BuffInfo {
  id: number;
  name: string;
  effType: number;
  desc: string;
}

interface HitReaction {
  source: BattleUnit;
  attacker: BattleUnit;
  sourceGroup: number;
  attackerGroup: number;
  damage: number;
  normal: boolean;
  singleSkill?: boolean;
  critical?: boolean;
  attackerBurning?: boolean;
}

function buffInfoOf(ctx: GameContext, buffId: number): BuffInfo | null {
  const row = ctx.world.deps.data.record<Record<string, unknown>>('skill_buff_data', 'buffData', buffId);
  if (!row) return null;
  return {
    id: buffId,
    name: String(row.name ?? ''),
    effType: Number(row.eff_type ?? 0),
    desc: String(row.desc ?? ''),
  };
}

function activeRune(unit: BattleUnit): RuneCombatEffects { return unit.buffs.has(1331) ? {} : unit.runeCombat ?? {}; }
/** Equipment rolls do not consume silk/book trigger entropy. */
function runeProc(source:BattleUnit,target:BattleUnit,salt:number,chance:number):boolean {
 if(chance<=0)return false;if(chance>=100)return true;
 const serial=source.runeRollSerial=(source.runeRollSerial??0)+1;
 let seed=Math.imul(source.id,83492791)^Math.imul(target.id,104729)^Math.imul(source.silkRound??0,73856093)^Math.imul(salt+serial,19349663);
 seed^=seed>>>16;seed=Math.imul(seed,0x85ebca6b);seed^=seed>>>13;
 return (seed>>>0)/0x100000000*100<chance;
}
function currentHp(unit: BattleUnit): number { return unit.currentBattleHp?.() ?? unit.hp; }

function healingAmount(source: BattleUnit, target: BattleUnit, base: number, skill = false, receive = false, skillExtraPct = 0): number {
  if (source.buffs.has(1331) || target.buffs.has(1331) || [...target.buffs.values()].some(rec => rec.silkHealBlock)) return 0;
  const rune = activeRune(source).lowTargetHeal;
  const runeHeal = rune && source.battleGroup === target.battleGroup && currentHp(target) * 100 < target.hp_max * rune.below ? rune.pct : 0;
  const realm = source.talents?.healRealm;
  const received = receive ? source.talents?.receiveHealRealm : undefined;
  return Math.max(0, Math.round(base * (1 + runeHeal / 100) *
    Math.max(0, 1 - (source.challenge?.healCutPct ?? 0) / 100) *
    (1 - Math.min(1, Math.max(target.buffs.has(10601) ? .5 : 0,
      target.buffs.has(10602) ? (target.buffs.get(10602)!.value ?? 27) * (target.buffs.get(10602)!.stack ?? 1) / 100 : 0))) *
    Math.max(0, 1 + ((source.combatAttrs?.get(84) ?? 0) + (skill ? (source.combatAttrs?.get(99) ?? 0) + skillExtraPct * 100 : 0)) / 10000) *
    Math.max(0, 1 + (target.combatAttrs?.get(85) ?? 0) / 10000) *
    (1 + (realm?.realm === target.realm ? realm.pct : 0) / 100) *
    (1 + (received?.realm === target.realm ? received.pct : 0) / 100)));
}

function burningSource(ctx: GameContext, source?: BattleUnit): boolean {
  return !!source && [...source.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 8);
}

function angerReductionImmune(ctx: GameContext, target: BattleUnit, source?: BattleUnit): boolean {
  return ((target.silkRound ?? 0) > 0 && (target.silkRound ?? 0) <= (activeRune(target).openingAngerImmuneRounds ?? 0)) || !!target.talents?.angerImmune || !!target.talents?.burningSourceAngerImmune && burningSource(ctx, source);
}

function blocksInvincibility(unit: BattleUnit): boolean { return [...unit.buffs.values()].some(rec => rec.silkInvincibleBlock); }

function canAcquireInvincibility(unit: BattleUnit, type: number): boolean {
  return !([7,15].includes(type) && blocksInvincibility(unit)) && (type !== 7 || (unit.onInvincibilityAttempt?.() ?? true));
}

function canApplyStatus(ctx: GameContext, target: BattleUnit, bid: number, source?: BattleUnit): boolean {
  if (target.buffs.has(1331)) return false;
  const type = buffInfoOf(ctx, bid)?.effType ?? 0;
  if ([7,15].includes(type) && blocksInvincibility(target)) return false;
  if (target.talents?.controlImmuneTypes?.includes(type)) return false;
  if (target.talents?.burningSourceImmuneTypes?.includes(type) && burningSource(ctx, source)) return false;
  for (const [id, rec] of target.buffs) {
    if (rec.immuneTypes?.includes(type)) return false;
    if (buffInfoOf(ctx, id)?.effType === 28 && !rec.immuneTypes && [1, 5, 6, 23, 26, 38].includes(type)) return false;
    if (type === 5 && target.realm === 3 && buffInfoOf(ctx, id)?.effType === 4 && rec.src.talents?.hotRealmPalsyImmune) return false;
  }
  return type !== 7 || (target.onInvincibilityAttempt?.() ?? true);
}

function silkProc(source: BattleUnit, target: BattleUnit, salt: number, chance: number): boolean {
  if (chance <= 0) return false;
  if (chance >= 100) return true;
  const serial = source.silkRollSerial = (source.silkRollSerial ?? 0) + 1;
  let seed = Math.imul(source.id, 83492791) ^ Math.imul(target.id, 104729) ^
    Math.imul(source.silkRound ?? 0, 73856093) ^ Math.imul(salt + serial, 19349663);
  seed ^= seed >>> 16; seed = Math.imul(seed, 0x85ebca6b); seed ^= seed >>> 13;
  return (seed >>> 0) / 0x100000000 * 100 < chance;
}

/** Keep book rolls independent of equipped silk triggers. */
function soulBookProc(source: BattleUnit, target: BattleUnit, salt: number, chance: number): boolean {
  if (chance <= 0) return false;
  if (chance >= 100) return true;
  const serial = source.soulBookRollSerial = (source.soulBookRollSerial ?? 0) + 1;
  let seed = Math.imul(source.id, 83492791) ^ Math.imul(target.id, 104729) ^
    Math.imul(source.silkRound ?? 0, 73856093) ^ Math.imul(salt + serial, 19349663);
  seed ^= seed >>> 16; seed = Math.imul(seed, 0x85ebca6b); seed ^= seed >>> 13;
  return (seed >>> 0) / 0x100000000 * 100 < chance;
}

function statusChanceOf(ctx: GameContext, target: BattleUnit, bid: number, source: BattleUnit | undefined, chance: number): number {
  const type = buffInfoOf(ctx, bid)?.effType ?? 0;
  const rune = activeRune(target).lowSelfControlResist;
  const runeResist = rune && currentHp(target) * 100 < target.hp_max * rune.below && [1,5,6,26,38].includes(type) ? rune.pct : 0;
  return Math.max(0, Math.min(100, chance - runeResist + ([1, 5, 6, 26].includes(type) ? source?.silk?.controlChancePct ?? 0 : 0) -
    ([1, 5, 6, 26, 2, 8, 31, 24, 33].includes(type) ? target.silk?.resistStatusPct ?? 0 : 0) -
    ([1, 5, 6].includes(type) ? target.silk?.controlResistPct ?? 0 : 0)));
}

function attemptStatus(ctx: GameContext, target: BattleUnit, bid: number, source?: BattleUnit, chance = 100, roll?: number): boolean {
  if (!canApplyStatus(ctx, target, bid, source)) return false;
  const adjusted = statusChanceOf(ctx, target, bid, source, chance);
  if (roll === undefined ? !silkProc(source ?? target, target, bid, adjusted) : roll >= adjusted) return false;
  return target.onStatusAttempt?.(bid) ?? true;
}

/** Successful applications, including reaction and artifact statuses, share the same silk hooks. */
function setBattleBuff(ctx: GameContext, target: BattleUnit, bid: number, rec: BattleUnit['buffs'] extends Map<number, infer T> ? T : never, maxTargets = 1) {
  const type = buffInfoOf(ctx, bid)?.effType ?? 0;
  const source = rec.src;
  if (type === 2 && (source.silk?.poisonBlocksHealing || source.talents?.runeDungeon?.poisonHealBlock)) rec.silkHealBlock = true;
  if (type === 2 && source.talents?.runeDungeon?.poisonPowerBonusPct) rec.value =
    (rec.value ?? Number(buffInfoOf(ctx, bid)?.desc.match(/([\d.]+)%/)?.[1] ?? 100)) *
    (1 + source.talents.runeDungeon.poisonPowerBonusPct / 100);
  if (type === 8 && source.silk?.burnBlocksInvincible) rec.silkInvincibleBlock = true;
  if (type === 2 && source.silk?.poisonPowerBonusPct) rec.value = (rec.value ?? Number(buffInfoOf(ctx, bid)?.desc.match(/([\d.]+)%/)?.[1] ?? 100)) *
    (1 + source.silk.poisonPowerBonusPct / Math.max(1, maxTargets) / 100);
  const extraRounds = type === 2 ? source.silk?.poisonExtraRounds ?? 0 : type === 8 ? source.silk?.fireExtraRounds ?? 0 : 0;
  if (extraRounds) { rec.duration = (rec.duration ?? rec.left) + extraRounds; rec.left += extraRounds;
    if (rec.roundEnd !== undefined) rec.roundEnd += extraRounds; }
  if ([2, 8].includes(type) && source.silk?.curseChance && silkProc(source, target, 130, source.silk.curseChance))
    rec.silkDotPct = source.silk.curseDotPct;
  if ([1, 5, 6, 26].includes(type) && source.silk?.controlShieldCutPct)
    grantSilkBonus(target.silkState ??= {}, 'shieldCut', source.silk.controlShieldCutPct, target.silkRound ?? 0, 2, Infinity, true);
  target.buffs.set(bid, rec);
  if([7,13,15].includes(type))target.onInvincibilityGranted?.();
  if((type===41||type===3&&/盾/.test((buffInfoOf(ctx,bid)?.name ?? '')+(buffInfoOf(ctx,bid)?.desc ?? '')))&&!rec.noDamageTraits)
    source.onCutShieldGiven?.(target);
  return rec;
}

// Active removal is distinct from natural expiry and death cleanup.
function clearStatus(unit: BattleUnit, bid: number) {
  const buff = unit.buffs.get(bid);
  if (!buff) return;
  unit.buffs.delete(bid);
  unit.onBuffCleared?.(bid, buff);
}

/**
 * ★ MIGRATE-2.2：单位身上 eff_type=16（「伤害提升N%」增益）的总百分比。
 * 数值存 buff 实例的 `value`（来自技能描述，不是 buffData 的笼统文案）。
 */
function dmgUpPctOf(ctx: GameContext, unit: BattleUnit): number {
  let total = 0;
  for (const [bid, rec] of unit.buffs) {
    const bi = buffInfoOf(ctx, bid);
    if (bi && bi.effType === 16) total += Number(rec.value ?? 0);
  }
  return total;
}

/** MIGRATE-2.2：找 eff_type=16 的 buffData 行（自我增伤增益的图标/展示 id 用）。 */
function dmgUpBuffId(ctx: GameContext): number {
  const sheet = ctx.world.deps.data.sheet<Record<string, Record<string, unknown>>>('skill_buff_data', 'buffData');
  for (const [idStr, row] of Object.entries(sheet)) {
    if (Number(row?.eff_type) === 16) return Number(idStr);
  }
  return 0;
}

/**
 * 按技能 desc 找该技能会施加的增益 id。
 * 例：「攻击敌方纵排…并有30%概率为其添加眩晕状态」→ 找 buffData 里名字含「晕」的第一条。
 */
function findBuffByDesc(ctx: GameContext, desc: string): number {
  // Conditions, cleansing and explanatory tooltips do not apply a status.
  const d = String(desc ?? '').split(/\n|<font/)[0];
  const applied = [...d.matchAll(/添加([^，。；（]*)/g)].map(m => m[1]).join('，');
  for (const [effType, re] of BUFF_NAME_PATTERNS) {
    if (!re.test(applied)) continue;
    if (effType === 32) continue; // Stealth is applied to a separate allied target.
    /**
     * ★ `skill_buff_data.buffData` 的**每行没有 `id` 字段**（key 就是 buff id，
     *   字段只有 name/eft_group/eff_type/caster_eff/desc）。
     *   所以必须从 `sheet()` 的 key 里取 id —— 用 `records()` 拿不到。
     *   （踩过：`Number(hit.id)` → NaN → 增益永远挂不上）
     */
    const sheet = ctx.world.deps.data.sheet<Record<string, Record<string, unknown>>>('skill_buff_data', 'buffData');
    const power = Number(String(desc).match(/施放者攻击力\s*([\d.]+)%/)?.[1] ?? 0);
    const candidates = Object.entries(sheet).filter(([, row]) => Number(row?.eff_type) === effType && !Number(row.caster_eff));
    const match = power > 0 ? candidates.find(([, row]) => Number(String(row.desc).match(/([\d.]+)%/)?.[1]) === power) : undefined;
    return Number((match ?? candidates[0])?.[0] ?? 0);
  }
  return 0;
}

function skillInfoOf(ctx: GameContext, skillId: number): SkillInfo {
  if (!skillId) return defaultSkillInfo();
  const row = ctx.world.deps.data.record<Record<string, unknown>>('skill_data', 'skillData', skillId);
  if (!row) return defaultSkillInfo();
  const info = parseSkill(row.desc as string | undefined, Number(row.act_type ?? 3));
  /** 该技能会施加的增益（按 desc 匹配 buffData） */
  const description = String(row.desc ?? '');
  info.buffId = findBuffByDesc(ctx, info.fallback ? description.split('如果敌方场上没有')[0] : description);
  if (info.fallback) info.fallback.buffId = findBuffByDesc(ctx, String(row.desc ?? '').split('改为')[1] ?? '');
  return info;
}

/** 从英雄配置里取技能号；没有配置时返回 0（客户端会退化成无动作推进） */
function skillOf(base: Record<string, unknown>, key: string): number {
  const v = Number(base[key]);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

export interface BattleRecord {
  type: number;
  result: number;
  record_type: number;
  start_time: number;
  round: number;
  max_round: number;
  scene_id: number;
  role_list: Record<string, unknown>[];
  round_list: Record<string, unknown>[];
  /** 结算统计（客户端战斗结算界面用） */
  hero_stat?: Record<string, unknown>[];
  ga_stat?: Record<string, unknown>[];
  is_skip?: number;
  /**
   * ★ 本局**真正打赢了几关**（连续战斗用；普通单关恒为 0 或 1）。
   *   ★ 与 `stages_fought` 的区别：最后一关打输时 `fought = N` 但 `cleared = N-1`。
   *   ★ 这两个字段**不在 `recv.json[14002]` 的编码表里**（编码按 schema 逐字段写，
   *     多出来的键会被直接忽略），所以只对服务端内部可见，不会污染下发给客户端的包。
   */
  stages_fought?: number;
  stages_cleared?: number;
  /** ★ 我方打完后的剩余血量 `{ heroId: hp }`（连续战斗写回存档用；同样不下发） */
  our_hp_left?: Record<string, number>;
  /** Enemy HP after simulation, for modes which explicitly commit a failed challenge. */
  foe_hp_left?: Record<string, number>;
  /** 连战各关的独立播放快照，仅供服务端逐关下发，不进入协议编码。 */
  stage_records?: BattleRecord[];
}

/**
 * 战报里的一组敌人（**连续战斗**用，见 `makeBattleRecord` 的 `opts.stages`）。
 *
 * ★ 只有试练塔（守卫荆州）用得到：一次增益要连打 5 关，
 *   而客户端一条 `R14002` 里只能播一串回合，所以 5 关要**拼成一条连续战报**。
 */
export interface BattleStageGroup {
  /** 这一关的敌方阵容（`dungeon_data.unit_id` → `unit_data.hero`） */
  foes: FoeBrief[];
  /** 敌方队伍名（战报里显示在对面） */
  foeName?: string;
  /** 这一关的 `dungeon_data` id（只用来在主线场景兜底取怪，正常走 `foes`） */
  stageId?: number;
}

const MAX_ROUND = 20;

/**
 * ★ MIGRATE-1.2：旧硬编码常量已迁移到 `src/core/battleConfig.ts`（config.json `battle` 段可覆盖）：
 *   - `BATTLE_DAMAGE_SCALE = 0.45` → `BattleConfig.damageScale`
 *   - `CRIT_RATE = 15` → `BattleConfig.critRateBase`
 *   - `CRIT_MUL = 1.5` → `BattleConfig.critDamageMultiplier`
 * 保留这两个名字作为**默认值别名**，老引用/调试脚本还能用；生产路径一律读 `battleConfigOf()`。
 */
const CRIT_RATE = DEFAULT_BATTLE_CONFIG.critRateBase;
/** 暴击倍率 */
const CRIT_MUL = DEFAULT_BATTLE_CONFIG.critDamageMultiplier;

/**
 * ★★★ MIGRATE-1.2 伤害公式融合版 —— **Python 双防分离 + TypeScript 暴击 + 全局旋钮**。
 *
 * ## Python 侧（`kimi/bwxx/server/systems/battle.py:calculate_damage`）——双防分离
 *
 * ```python
 * defense = target.get('spell_def') if spell else target.get('def')
 * reduction = min(0.75, max(0.0, defense * 0.001))
 * return max(1, int(base_damage * (1.0 - reduction)))
 * ```
 *   - 物理技能扣**物理防御 attr 29**（客户端 `Player_phy_def`）
 *   - 法术/策略技能扣**法术防御 attr 30**（客户端 `Player_spell_def`）
 *   - 每点防御减伤 0.1%（`defenseReductionPerPoint`），上限 75%（`maxDefenseReduction`），负防御不减伤
 *
 * ## TypeScript 侧（保留的既有能力）
 *
 *   - **暴击**：确定性伪随机（同一场战报可重放），暴击率 = 基础值 + 攻击者 attr 77/10000 − 目标 attr 78/10000；
 *     暴击飘字走 key=3（普通伤害 key=2）
 *   - **全局伤害旋钮 `damageScale`**（默认 0.45）：desc 的倍率天然把后期武将放大好几倍
 *     （333% vs 90%），用这个系数把整体强度拉回「能正常推关」的区间
 *   - 目标常驻减伤（国家队 halo 的「伤害减免+N%」）与原有 `dmgCut` 乘法
 *   - 技能倍率从 desc 里的百分比结算（「造成235%物理伤害」→ ×2.35）
 *
 * ★ 不吃对方的 `hp_def`（御甲）—— 那是护盾字段，且 skillCutHp 不参与减伤（见 `ourUnits` 长注释）。
 * ★ 系数都来自 `config/battleConfig.ts` 的 `BattleConfig`（config.json `battle` 段可覆盖）。
 *   改完**必须**跑 `node server/tools/battleBalance.ts` 复测（推关胜率会随旋钮整体波动）。
 *
 * @param attacker 出手单位
 * @param target  目标单位
 * @param info    技能语义（`rate` 万分比 + `isMagic` 伤害类型）
 * @param order   动作序号（确定性暴击/浮动种子）
 * @param isCrit  本次是否暴击（调用方已判好；暴击 × `critDamageMultiplier`）
 * @param cfg     战斗配置（不传 = 默认值；战斗入口统一从 `battleConfigOf(ctx.world.deps)` 取）
 */
function challengeDamageFactor(attacker: BattleUnit, isMagic?: boolean): number {
  const typeCut = isMagic === undefined ? 0 : isMagic ? attacker.challenge?.magicCutPct ?? 0 : attacker.challenge?.physicalCutPct ?? 0;
  return (1 + (attacker.challenge?.damagePct ?? 0) / 100) * Math.max(0, 1 - typeCut / 100);
}

/** Only HP-derived damage is blocked; ATK poison, fixed damage and HP costs remain separate. */
function lifeDamage(target: BattleUnit, amount: number): number {
  return target.talents?.runeDungeon?.lifeDamageImmune ? 0 : amount;
}

function attributeDamageFactor(attacker: BattleUnit, target: BattleUnit): number {
  // Native language#12127: kill selects the TARGET faction, resistance selects
  // the ATTACKER faction. Demon (5) has no corresponding 142..149 attribute.
  // Their additive placement follows this local engine's existing 22/23
  // channels; no original-server stacking formula is available in the client.
  const realmRate = (unit: BattleUnit, realm: number, first: number) => Number.isInteger(realm) && realm >= 1 && realm <= 4
    ? Math.max(0, toNum(unit.combatAttrs?.get(first + (realm - 1) * 2))) : 0;
  const kill = realmRate(attacker, target.realm, 142);
  const resist = realmRate(target, attacker.realm, 143);
  const pvp = attacker.pvpBattle === true && target.pvpBattle === true;
  const pvpDamage = pvp ? Math.max(0, toNum(attacker.combatAttrs?.get(86))) : 0;
  const pvpCut = pvp ? Math.max(0, toNum(target.combatAttrs?.get(87))) : 0;
  const weaken = 1800 * Math.min(3, target.buffs?.get(11011)?.stack ?? 0);
  const cut = Math.min(9000, Math.max(0, toNum(target.dmgCut) * 10000 + toNum(target.combatAttrs?.get(23)) + resist + pvpCut + (target.methodGuard?.cut??0)*100) - weaken - (target.methodWeaken?.cut??0)*100);
  // Combine basis points before dividing: 5%/5% must yield .9975 rather
  // than 1.05*.95=.9974999999999999 and rounding an exact 997.5 to 997.
  return (10000 + Math.max(0, toNum(attacker.combatAttrs?.get(22))) + kill + pvpDamage + (attacker.methodGuard?.damage??0)*100 + (attacker.atticBoost&&attacker.atticBoost.round===attacker.silkRound?attacker.atticBoost.pct*100:0)) * (10000 - cut) / 1e8 * atticIncoming(target);
}

export function calcDamage(
  attacker: BattleUnit,
  target: BattleUnit,
  info: { rate: number; isMagic: boolean },
  order: number,
  isCrit = false,
  cfg: BattleConfig = DEFAULT_BATTLE_CONFIG,
  /** MIGRATE-2.2：攻击者身上的增伤 buff 总百分比（eff_type 16「伤害提升N%」） */
  dmgUpPct = 0
): number {
  const skillMul = (Number.isFinite(info.rate) && info.rate > 0 ? info.rate : 10000) / 10000;
  /** 1. 基础伤害 = 攻击 × 技能倍率（同 Python：`atk * skill_rate / 10000`）×(1+增伤%) */
  const baseDamage = Math.max(0, toNum(attacker.atk)) * skillMul * (1 + Math.max(0, dmgUpPct) / 100);
  /**
   * 2. 双防分离（Python 的核心优势）：
   *    法术技能扣 attr 30（`spellDef`），物理技能扣 attr 29（`def`）。
   *    兜底：`spellDef` 在构造时已保证 ≥ `def`，这里再兜一层防御没加载的情况。
   */
  const defense = Math.max(0, info.isMagic ? (target.spellDef ?? target.def) : target.def);
  const reduction = Math.min(cfg.maxDefenseReduction, Math.max(0, defense * cfg.defenseReductionPerPoint));
  const damageAfterDefense = baseDamage * (1 - reduction);
  /** 3. 暴击（TypeScript 的核心优势，Python 没有） */
  const crit = isCrit ? Math.max(1, cfg.critDamageMultiplier +
    ((attacker.combatAttrs?.get(18) ?? 0) - (target.combatAttrs?.get(70) ?? 0)) / 10000) : 1;
  /** ★ 目标常驻减伤（国家队 halo 的「伤害减免+N%」，不进战力、只进战斗） */
  /** 4. 全局平衡旋钮（TypeScript 的调节能力）→ 5. 保底伤害 */
  const t = target.talents?.runeDungeon;
  const encounter = challengeDamageFactor(attacker, info.isMagic) * Math.max(0, 1 - (t?.directCutPct ?? 0) / 100) *
    Math.max(0, 1 - (t?.realmDirectCut?.realms.includes(attacker.realm) ? t.realmDirectCut.pct : 0) / 100);
  return Math.max(cfg.minDamage, Math.round(damageAfterDefense * crit * attributeDamageFactor(attacker, target) * cfg.damageScale * encounter));
}

/**
 * MIGRATE-1.2：暴击率判定（百分比，0~100）。
 *
 *   暴击率 = `critRateBase`（默认 15，兼容旧行为）+ 攻击者 attr 77/10000×100 − 目标 attr 78/10000×100
 *
 * attr 77 = 客户端 `Player_crit_pro_per`「暴击几率」（万分比），78 = `Player_again_crit_per`「抗暴几率」。
 * 两者都没配置（基础表只有 11/13/29/30）时退化为原来的固定 15%。
 */
export function critChanceOf(attacker: BattleUnit, target: BattleUnit, cfg: BattleConfig = DEFAULT_BATTLE_CONFIG, conditionalPct = 0): number {
  const bonus = (toNum(attacker.critRateBonus) - toNum(target.antiCritBonus)) / 100;
  return Math.min(100, Math.max(0, cfg.critRateBase + bonus + conditionalPct));
}

export interface BattleTeamBonus {
  atkPct?: number;
  hpPct?: number;
  defensePct?: number;
  attrs?: Record<number, number>;
  recoverPct?: number;
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 从 `heroAttrs()` 的结果里取一个属性，**取不到或为 0 时用兜底值**。
 * `fallback` 只在属性缺失/为 0 时生效（老存档没有 `attr_list` 时也不会变成 0 血 0 攻）。
 */
function attrOr(attrs: Map<number, number>, key: number, fallback: number): number {
  const v = Math.round(attrs.get(key) ?? 0);
  return v > 0 ? v : fallback;
}

/**
 * 生成一个「动作」（skill_action_list 的一项）。
 *
 * ★ 客户端游标规则（逆向自 main.min，详见 docs/re/battle-record.md）：
 *   - `order` 与 `buff_action_list[].order` **共用同一编号空间**，必须从 1 开始连续；
 *     跳号会让本回合提前结束。
 *   - `sub_order` 必须从 1 开始连续；跳号会让后续子帧永久跳过。
 *   - 内层 `order` 字段客户端从不读取，填 0。
 *   - 伤害用 `target_change_effs[{key:2}]`（普通）/ `key=3`（暴击）——
 *     ⚠️ **不是 key=5**：`key=5` 是"回血"（持续治疗那帧用的就是它，见 `EFF_HP`）。
 *     这条注释以前写反了，已按 2026-10-05 的核对（客户端枚举 + 朋友实现 §4）更正。
 *   - 怒气用 key=4（带飘字+特效）；清零用 key=12（绝对值）。怒气上限 4 格；
 *     **只发真实变化**（满怒时不再发假增长）。
 *
 * @param attacker 出手单位
 * @param targets  可攻击的敌方单位（已过滤死亡）
 * @param selfGroup 出手方阵营 1=我方 2=敌方
 * @param foeGroup  目标阵营
 * @param order    本回合动作序号（从 1 开始）
 * @param hp       当前血量表（会就地扣减）
 */
/** 从一组单位里挑当前血量最低的（用于集火 / 治疗目标 / 纵排与周边的锚点） */
function pickLowestHp(list: BattleUnit[], hp: Map<number, number>): BattleUnit {
  let best = list[0];
  let min = Number.MAX_SAFE_INTEGER;
  for (const u of list) {
    const cur = hp.get(u.id) ?? u.hp;
    /**
     * ★ MIGRATE-2.1：平局规则与 Python `_select_targets` 一致 ——
     * `min(hp, pos, id)`：同血量先打站位靠前的，同站位打 id 小的
     * （审计报告：徐盛「其余攻击同值，站位打破平局」同款规则）。
     */
    if (
      cur > 0 &&
      (cur < min ||
        (cur === min && (u.pos < best.pos || (u.pos === best.pos && u.id < best.id))))
    ) {
      min = cur;
      best = u;
    }
  }
  return best;
}

/**
 * 按技能语义选敌方目标。
 * 单体 → 集火残血；纵排 → 站位 1↔4/2↔5/3↔6；前排 → pos 1..3；后排 → pos 4..6；
 * 随机3人 → 前 3 个残血；全体 → 全部。
 */
/**
 * 按技能语义选敌方/友方目标（MIGRATE-2.1：逐条对齐 Python `battle.py: _select_targets`）。
 *
 * ## 修复（对齐审计后的 Python，119 个目标规则缺陷）
 * ```
 * 前排/后排      pos ≤ 3 / pos > 3，排内全部存活目标；排空回退全阵
 * 默认锚点      本列前排；对应前排阵亡时选其余前排最低 HP，前排全空后再选后排
 * 后排单体      筛后排后按本列优先、最低 HP 回退
 * 纵排          由默认锚点确定列 (pos-1)%3 → 1↔4 / 2↔5 / 3↔6
 * 两纵排        按列分组，取存活人数多的 2 列（平局按列号），最后按站位排序
 * 全体          全部存活敌人
 * 周边及本身    锚点 + 曼哈顿距离 ≤ 1（3×2 阵型内）
 * 随机 N 名     无放回抽样（服务端用确定性乱序，保证战报可重放）
 * 优先级        生命/生命百分比/怒气/攻击排序，pos/id 破平局
 * 最高攻+随机   攻击最高锚点 + 随机 N 名其他（魔·张飞）
 * 性别/未混乱   性别匹配 + 排除混乱（eff 26）；无匹配回退对方性别，
 *              再无则按 hp（或 hp_pct×3）回退 —— 与 Python 同口径
 * 治疗己方      友方最低 HP N 名 / 全体（在 buildAction 治疗分支，同套平局规则）
 * ```
 * 多目标仍然共用同一个 `(order, sub_order=1)`（一次施法同时命中）。
 *
 * ## 位置几何（与 Python 审计一致，浏览器实测验证：赵云纵排 → 敌方1、4）
 * ```
 * 前排 = pos 1~3        后排 = pos 4~6        纵排/列 = (pos-1)%3（1↔4、2↔5、3↔6）
 * 3×2 阵型：row = ⌊(pos-1)/3⌋，col = (pos-1)%3
 * ```
 *
 * @param confusedIds 带「混乱」状态（eff_type 26）的单位 id（「未混乱」过滤用；
 *                    由调用方从 buff 表预计算 —— 本函数拿不到 GameContext）
 *
 * ★ 导出供离线目标审计测试用（`tools/skillTargetsTest.ts`，与 Python test_skill_targets.py 对齐）。
 */
export function pickTargets(
  attacker: BattleUnit,
  targets: BattleUnit[],
  info: SkillInfo,
  hp: Map<number, number>,
  confusedIds: ReadonlySet<number> = new Set()
): BattleUnit[] {
  const alive = targets.filter((t) => isLiving(t, hp) && !t.buffs?.has(1331));
  if (alive.length === 0) return [];
  const hpOf = (u: BattleUnit): number => hp.get(u.id) ?? u.hp;
  const maxHpOf = (u: BattleUnit): number => Math.max(1, u.hp_max);
  /** Python 平局键 `(值, pos, id)` —— 排序比较器统一用它破平局 */
  const tie = (a: BattleUnit, b: BattleUnit): number => a.pos - b.pos || a.id - b.id;
  /** 确定性「随机」：按 id 哈希乱序（同一份战报可重放；Python 用 random.sample） */
  const shuffled = (list: BattleUnit[]): BattleUnit[] =>
    [...list].sort((a, b) => ((a.id * 7919) % 1000) - ((b.id * 7919) % 1000));

  // Reference replay: living front rows block default attacks, even when the matching column is empty.
  const primary = (list: BattleUnit[]): BattleUnit => {
    if (info.gender !== 0 || attacker.silk?.preferLowestHp) return pickLowestHp(list, hp);
    const front = list.filter(t => t.pos <= 3);
    const pool = front.length ? front : list;
    return pool.find(t => (t.pos - 1) % 3 === (attacker.pos - 1) % 3) ?? pickLowestHp(pool, hp);
  };

  let scoped = alive;

  // 1. ★ 性别过滤 + 未混乱 + 回退（Python `_select_targets` 的 gender 分支）
  if (info.gender !== 0) {
    const matching = alive.filter(
      (u) => genderOf(u) === info.gender && (!info.noConfuse || !confusedIds.has(u.id))
    );
    if (matching.length > 0) {
      scoped = matching;
    } else {
      // 描述明确规定无匹配时的男性/女性回退目标
      const opposite = alive.filter(
        (u) => genderOf(u) === (3 - info.gender) && (!info.noConfuse || !confusedIds.has(u.id))
      );
      if (opposite.length === 0) return [];
      scoped = opposite;
      // 回退后改按优先级选：生命百分比最少 3 名，否则生命最少 1 名（Python 同口径）
      const sorted = [...scoped].sort((a, b) =>
        info.genderFallbackPct
          ? hpOf(a) / maxHpOf(a) - hpOf(b) / maxHpOf(b) || tie(a, b)
          : hpOf(a) - hpOf(b) || tie(a, b)
      );
      return sorted.slice(0, info.genderFallbackPct ? 3 : 1);
    }
  }

  switch (info.scope) {
    case FoeScope.all:
      return [...scoped].sort(tie);
    case FoeScope.front: {
      const front = scoped.filter((t) => t.pos <= 3);
      const list = front.length > 0 ? front : scoped;
      return info.pickCount === 1 ? [primary(list)] : [...list].sort(tie);
    }
    case FoeScope.back: {
      const back = scoped.filter((t) => t.pos > 3);
      const list = back.length > 0 ? back : scoped;
      /** 后排单体优先本列后排：1→4、2→5、3→6。 */
      return info.pickCount === 1 ? [primary(list)] : [...list].sort(tie);
    }
    case FoeScope.row: {
      /** 纵排优先自身对应列；该列全空才回退其他存活列。 */
      const first = primary(scoped);
      const col = (first.pos - 1) % 3;
      const list = scoped.filter((t) => (t.pos - 1) % 3 === col);
      return list.length > 0 ? [...list].sort(tie) : [first];
    }
    case FoeScope.twoRows: {
      /** 「攻击敌方两纵排（优先选择目标多的纵排）」：按列分组，取人数多的 2 列（平局按列号） */
      const byCol: BattleUnit[][] = [[], [], []];
      for (const t of scoped) byCol[(t.pos - 1) % 3].push(t);
      const cols = [0, 1, 2]
        .sort((a, b) => byCol[b].length - byCol[a].length || a - b)
        .slice(0, 2);
      const out = cols.flatMap((c) => byCol[c]).sort(tie);
      return out.length > 0 ? out : [primary(scoped)];
    }
    case FoeScope.splash: {
      /**
       * 「攻击敌方及其周边目标」：锚点（最低 HP）+ 3×2 阵型内曼哈顿距离 ≤ 1 的相邻站位
       * （Python 同款：row=⌊(pos-1)/3⌋，col=(pos-1)%3）。
       */
      const first = primary(scoped);
      const row = Math.floor((first.pos - 1) / 3);
      const col = (first.pos - 1) % 3;
      const near = scoped.filter(
        (t) =>
          Math.abs(Math.floor((t.pos - 1) / 3) - row) + Math.abs(((t.pos - 1) % 3) - col) <= 1
      );
      return near.length > 0 ? [...near].sort(tie) : [first];
    }
    case FoeScope.pick: {
      /**
       * 按条件挑 N 个（随机 / 生命最少 / 生命百分比最少 / 攻击最高 / 怒气最少），
       * 平局按 (pos, id) 破 —— 与 Python 的排序键完全一致。
       * 「随机」用确定性乱序，保证同一份战报可重放（Python 用 random.sample）。
       */
      /** 魔·张飞「攻击最高的1单位和随机2名其他单位」：锚点 + 随机 N 个其他 */
      if (info.pickBy === 'topAtk' && info.highestRandom > 0) {
        const anchor = [...scoped].sort((a, b) => b.atk - a.atk || tie(a, b))[0];
        const others = shuffled(scoped.filter((u) => u !== anchor));
        return [anchor, ...others.slice(0, info.highestRandom)];
      }
      const n = Math.max(1, Math.min(info.pickCount, scoped.length));
      const sorted = [...scoped].sort((a, b) => {
        switch (attacker.silk?.preferLowestHp ? 'lowestHp' : info.pickBy) {
          case 'lowestHp':
            return hpOf(a) - hpOf(b) || tie(a, b);
          case 'lowestHpPct':
            return hpOf(a) / maxHpOf(a) - hpOf(b) / maxHpOf(b) || tie(a, b);
          case 'topAtk':
            return b.atk - a.atk || tie(a, b);
          case 'lowestAnger':
            return a.anger - b.anger || tie(a, b);
          default:
            return ((a.id * 7919) % 1000) - ((b.id * 7919) % 1000);
        }
      });
      return sorted.slice(0, n);
    }
    default:
      /**
       * 没有明确选目标规则的单体攻击按站位对位。
       * 普攻以及只写了「攻击敌方单体」的技能都走这里；对位已经阵亡
       * 或不存在时，才回退到当前血量最低的存活目标。
       */
      return [primary(scoped)];
  }
}

function buildAction(
  ctx: GameContext,
  attacker: BattleUnit,
  targets: BattleUnit[],
  allies: BattleUnit[],
  selfGroup: number,
  foeGroup: number,
  order: number,
  hp: Map<number, number>,
  pending: PendingBuff[] = [],
  autoIdSeq = { v: 0 },
  /** ★ MIGRATE-1.2 战斗配置（不传 = 默认值；`simulate()` 统一从 config.json 的 `battle` 段取） */
  battleCfg: BattleConfig = DEFAULT_BATTLE_CONFIG,
  /** ★ MIGRATE-2.2 当前回合号（debuff 概率掷点的熵源之一，见 buffRoll） */
  round = 0,
  extraNormal = false,
  reactions: HitReaction[] = [],
  forced?: { kind: 'skill' | 'normal'; info?: Partial<SkillInfo>; noTraits?: boolean; noAnger?: boolean; allowDead?: boolean;
    passive?: boolean; fixedDamage?: number; targetTeam?: BattleUnit[] },
  skillNormalFollow = false
): Record<string, unknown> | null {
  // 回合队列在轮初构建；轮到出手前可能已经被击杀，不能向客户端发送死者动作。
  if (!isLiving(attacker, hp) && !forced?.allowDead) return null;
  if (extraNormal && forced?.kind !== 'skill' && attacker.unyieldActive) return null;
  /**
   * ★ 控制类增益（眩晕 1 / 麻痹 5 / 放逐 23 / 混乱 26）会让目标**跳过出手**；
   *   **沉默（6）不跳过**，只是不能放怒气技（见 `CONTROL_TYPES` 的注释）。
   *   顺手把「被控制/被沉默的回合数」记下来 —— 结算面板的
   *   `hero_stat.stun_count / palsy_count / silence_count` 原来**恒为 0**。
   */
  const activeTypes = new Set<number>();
  for (const id of attacker.buffs.keys()) {
    const info = buffInfoOf(ctx, id);
    if (info) activeTypes.add(info.effType);
  }
  /**
   * ★★ `selfEffs`（自己的怒气变化帧）是否已经**真的挂出去过**。
   *
   * ⚠️ 原来的判断是 `plays.length === 0`（"这是第一帧才挂"），可攻击帧**永远先 push**，
   * 所以等它执行时 `plays.length` 早就不为 0 ⇒ **`selfEffs` 一次都没发出去**！
   * 后果：怒气技的 `key=12` 清零帧、「自己加怒」的 `key=4` 帧全丢，
   * `hero_stat.add_anger/dec_anger` 与帧对不上（`battleStatTest` 抓到 21 处）。
   * 现在改成显式标记：谁先 push 谁带上（后面的帧不带，避免重复飘字）。
   *
   * ⚠️ 声明必须在**治疗分支之前** —— 治疗分支比 `const plays` 更早 push，放后面会 TDZ 报错。
   */
  let emittedSelf = false;
  const rune = activeRune(attacker).naturalControlBypass;
  if(!forced&&!extraNormal&&rune&&!activeTypes.has(23)&&[1,5,6,26,38].some(t=>activeTypes.has(t))&&runeProc(attacker,attacker,2008,rune.chance))
    for(const type of [1,5,6,26,38])activeTypes.delete(type);
  const runeFree = !forced&&!extraNormal&&rune&&attacker.anger_skill>0&&![1,5,6,23,26,38].some(t=>activeTypes.has(t))&&
    attacker.anger<Math.max(ANGER_SKILL_COST,attacker.silk?.skillAngerRequirement??0)&&
    (attacker.runeState?.freeUses??0)<rune.freeCap&&runeProc(attacker,attacker,2808,rune.freeChance);
  const intrinsic = forced?.passive || forced?.noTraits ? battleTalentsOf(ctx.world.deps.data, { base_id: 0 })
    : (attacker.talents ??= battleTalentsOf(ctx.world.deps.data, attacker));
  const requiredAnger = Math.max(ANGER_SKILL_COST, attacker.silk?.skillAngerRequirement ?? 0);
  const lifeAnger = !runeFree && !forced && !extraNormal && intrinsic.lifeForAnger && attacker.anger_skill > 0 &&
    ![1, 6, 23, 26, 38].some(t => activeTypes.has(t)) ? Math.max(0, requiredAnger - attacker.anger) : 0;
  const canUseAnger = forced ? forced.kind === 'skill' : !extraNormal && !activeTypes.has(6) && !activeTypes.has(26) &&
    (runeFree || attacker.anger + lifeAnger >= requiredAnger || requiredAnger === ANGER_SKILL_COST && !!intrinsic.tacticsLowAngerSkillPenalty) && attacker.anger_skill > 0;
  const hasControl = activeTypes.has(23) || !forced && ([...activeTypes].some((t) => CONTROL_TYPES.has(t)) || (activeTypes.has(5) && !canUseAnger));
  if (hasControl) {
    /**
     * ★★ 被控制**跳过这一手**：不发任何怒气（MIGRATE-1.1，对齐 Python battle.py 口径：
     *   怒气只来自「自己出手普攻 +2」，受击/被控/被奶一律不回怒）。
     *   仍然补一帧空动作，让客户端知道这一手被跳过（帧序号连续），
     *   但 `self_change_effs` 为空 —— 不再发 `key=4` 的假增长。
     */
    return {
      order,
      skill_play_list: [
        {
          order: 0,
          sub_order: 1,
          action_type: 1,
          skill_id: 0, // 客户端属性帧路径；被控者不能播放一次无目标普攻。
          self_type: 1,
          self_id: attacker.id,
          self_group: selfGroup,
          /** 被控制时不能出手，也不回怒（MIGRATE-1.1） */
          self_change_effs: [],
          target_id: attacker.id,
          target_group: selfGroup,
          target_change_effs: [],
        },
      ],
    };
  }
  /**
   * ★★ **被控制的统计**放在这里数，而不是在 `hasControl` 那一支里数。
   *
   * ## 为什么（2026-10-05 排查记录，绕了很久）
   * 每回合每个单位都要过一遍 `buildAction`，但**行动顺序在"被控单位"之前就结束了**：
   * `for (const attacker of ourAlive) { const a = buildAction(...); if (a) { order++; actions.push(a) } }`
   * —— 我方回合循环跑完就轮到敌方，而敌方里**先手把被打死的人**（或我方先手打死的敌）
   * 造成的效果是：**阵亡单位压根不会再轮到出手**，它的 `stun_count` 永远数不到。
   * 更关键的是：`makeBattleRecord` 每回合是按「我方全体 → 敌方全体」调用的，
   * 被眩晕的单位如果**在敌方阶段**，它那一刻还没有眩晕 buff（是我方本回合刚挂的）
   * ⇒ 数在 `hasControl` 里会**少一个回合**（实测：眩晕 2 回合只记到 1）。
   * 所以改成：**每回合结束时**统一遍历还活着的单位，谁身上有控制就 +1。
   */
  const countControls = (list: BattleUnit[]): void => {
    for (const u of list) {
      if ((hp.get(u.id) ?? 0) <= 0) continue;
      const types = new Set<number>();
      for (const id of u.buffs.keys()) {
        const bi = buffInfoOf(ctx, id);
        if (bi) types.add(bi.effType);
      }
      if (types.has(1)) u.stunCount += 1;
      if (types.has(5)) u.palsyCount += 1;
      /** 沉默只禁怒气技、不跳过出手，单独统计（`silence_count`） */
      if (types.has(6)) u.silenceCount += 1;
    }
  };

  const waitAnger = intrinsic.tacticsWaitAnger;
  if (!forced && !extraNormal && waitAnger && attacker.anger < waitAnger.below) {
    const gain = attacker.buffs.has(1331) ? 0 : waitAnger.add;
    if (gain) increaseAnger(attacker, gain);
    return { order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1, skill_id: 0,
      self_type: 1, self_id: attacker.id, self_group: selfGroup, self_change_effs: [],
      target_id: attacker.id, target_group: selfGroup, target_change_effs: gain ? [{ key: EFF_ANGER, val: gain }] : [] }] };
  }
  const soulTargetAnger = new Map(targets.map(u=>[u.id,u.anger]));
  const useAnger = canUseAnger;
  const skillId = useAnger ? attacker.anger_skill : attacker.normal_skill;
  const talents = forced?.noTraits ? battleTalentsOf(ctx.world.deps.data, { base_id: 0 })
    : intrinsic;
  if (!forced?.passive && attacker.skillCounterRound !== round) {
    attacker.skillCounterRound = round; attacker.skillCastCount = 0; attacker.repeatSkillCount = 0;
  }
  attacker.lastActionKills = 0;
  attacker.lastBurningKills = 0;
  let silkLootedAnger = 0;
  const silkSkillAngerTargets = new Set<number>();
  const damageTraits = !forced?.noTraits && !forced?.passive;
  let info = { ...(useAnger ? attacker.anger_info : attacker.normal_info), ...forced?.info };
  if (forced?.noAnger) info = { ...info, selfAnger: 0, teamAnger: 0 };
  if (!forced && activeTypes.has(26)) {
    // Confusion performs a single normal attack against a random living ally.
    targets = allies.filter(u => u.id !== attacker.id && isLiving(u, hp));
    if (!targets.length) targets = [attacker];
    foeGroup = selfGroup;
    info = { ...info, scope: FoeScope.pick, pickCount: 1, pickBy: 'random', isHeal: false };
  }
  if (!info.isHeal && targets.length && targets.every(u => [...u.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 32))) return null;
  if (!forced?.passive && !forced?.allowDead) attacker.silkActedRound = round;

  if (useAnger && damageTraits && attacker.silk?.lowestBarrierPct) {
    const recipients = allies.filter(u => isLiving(u,hp) && !u.buffs.has(1331) && !u.unyieldActive)
      .sort((a,b)=>(hp.get(a.id) ?? a.hp)-(hp.get(b.id) ?? b.hp)||a.pos-b.pos||a.id-b.id).slice(0,3);
    for (const unit of recipients) {
      const bid=1001,old=unit.buffs.get(bid),autoId=old?.autoId ?? ++autoIdSeq.v;
      unit.buffs.set(bid,{src:attacker,left:MAX_ROUND,duration:MAX_ROUND,autoId,shieldLeft:old?.shieldLeft ?? 0,roundEnd:Number.MAX_SAFE_INTEGER});
      const shieldDelta=replaceShield(unit,bid,unit.hp_max*attacker.silk.lowestBarrierPct/100);
      pending.push({order,beforeAction:true,autoId,buffId:bid,stack:1,duration:MAX_ROUND,durationLeft:MAX_ROUND,
        casterId:attacker.id,casterGroup:selfGroup,targetId:unit.id,targetGroup:selfGroup,shieldDelta});
    }
  }

  if (useAnger && !forced?.passive) {
    attacker.onSkillStart?.(order);
    attacker.skillCastCount = (attacker.skillCastCount ?? 0) + 1;
    if (forced && !forced.allowDead) attacker.repeatSkillCount = (attacker.repeatSkillCount ?? 0) + 1;
  }
  const storedUnyieldDamage = useAnger && !forced?.passive ? Math.round(attacker.unyieldDamage ?? 0) : 0;
  if (useAnger && !forced?.passive) attacker.unyieldDamage = 0;

  const selfEffs: { key: number; val: number }[] = [];
  const lifeBeforeSkill = hp.get(attacker.id) ?? attacker.hp;
  const skillLifeCost = useAnger && !attacker.unyieldActive ? Math.floor(lifeBeforeSkill * talents.skillLifeCostPct / 100) : 0;
  if (skillLifeCost > 0) {
    hp.set(attacker.id, lifeBeforeSkill - skillLifeCost);
    selfEffs.push({ key: 13, val: lifeBeforeSkill - skillLifeCost });
  }
  if (lifeAnger) {
    const before = hp.get(attacker.id) ?? attacker.hp;
    const shu = allies.filter(u => u.realm === 2 && isLiving(u, hp)).length;
    const cost = Math.round(attacker.hp_max * Math.max(0, 10 - shu) / 100 * lifeAnger);
    const after = attacker.unyieldActive ? 0 : Math.max(1, before - cost);
    hp.set(attacker.id, after);
    selfEffs.push({ key: 13, val: after }, { key: EFF_ANGER, val: lifeAnger });
    increaseAnger(attacker, lifeAnger);
  }
  const skillStartingAnger = attacker.anger;
  if (!forced?.passive) { attacker.tacticsSkillSpent = 0; attacker.tacticsOverheals = []; attacker.tacticsControlFailed = false; }
  if (useAnger) {
    if (info.angerDamageRate > 0) info.rate = info.angerDamageRate * attacker.anger;
    const free = ((Math.imul(round, 73856093) ^ Math.imul(order, 19349663) ^ Math.imul(attacker.id, 83492791)) >>> 0) % 100 < talents.freeSkillChance;
    const spent = !forced && requiredAnger > ANGER_SKILL_COST ? attacker.anger : forced || free || runeFree ? 0 : info.consumeAllAnger ? attacker.anger : Math.min(attacker.anger, ANGER_SKILL_COST);
    if(runeFree){const state=attacker.runeState??={};state.freeUses=(state.freeUses??0)+1;}
    selfEffs.push({ key: EFF_ANGER_BASE, val: -spent });
    attacker.anger -= spent;
    if (!forced?.passive && spent > 0) attacker.onAngerLoss?.(spent);
    if (!forced?.passive) attacker.tacticsSkillSpent = spent;
  } else if (!extraNormal && !forced) {
    const gain = Math.max(0, ANGER_PER_ACTION - (attacker.challenge?.normalAngerCut ?? 0));
    selfEffs.push({ key: EFF_ANGER_BASE, val: gain });
    increaseAnger(attacker, gain, false);
  }

  if (useAnger && !forced?.passive && talents.tacticsHighestAngerDown) {
    const target = targets.filter(u => isLiving(u, hp)).sort((a, b) => b.anger - a.anger || a.pos - b.pos || a.id - b.id)[0];
    if (target && !angerReductionImmune(ctx, target, attacker) && !target.buffs.has(1331) &&
      ![...target.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 31)) {
      const loss = Math.min(target.anger, talents.tacticsHighestAngerDown);
      if (loss) {
        target.anger -= loss; target.angerSpent += loss;
        target.onAngerLoss?.(loss);
        pending.push({ order, beforeAction: true, autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0,
          casterId: attacker.id, casterGroup: selfGroup, targetId: target.id, targetGroup: foeGroup,
          action: { skill_play_list: [{ order: 0, sub_order: 1, action_type: 1, skill_id: 0,
            self_type: 1, self_id: attacker.id, self_group: selfGroup, self_change_effs: [],
            target_id: target.id, target_group: foeGroup, target_change_effs: [{ key: EFF_ANGER, val: -loss }] }] } });
      }
    }
  }
  const controlShield = (target: BattleUnit) => {
    const bid = 10501; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
    target.buffs.set(bid, { left: 1, duration: 1, src: attacker, autoId, immuneTypes: [1, 5, 6] });
    pending.push({ order, autoId, buffId: bid, stack: 1, duration: 1, durationLeft: 1,
      casterId: attacker.id, casterGroup: selfGroup, targetId: target.id, targetGroup: selfGroup });
  };
  const clearControl = (target: BattleUnit) => {
    for (const [bid, buff] of [...target.buffs]) {
      if (![1, 5, 6, 26, 38].includes(buffInfoOf(ctx, bid)?.effType ?? 0)) continue;
      clearStatus(target, bid);
      pending.push({ order, actionType: 0, autoId: buff.autoId ?? 0, buffId: bid, stack: buff.stack ?? 1,
        duration: buff.duration ?? buff.left, durationLeft: 0, casterId: buff.src.id,
        casterGroup: allies.includes(buff.src) ? selfGroup : foeGroup, targetId: target.id, targetGroup: selfGroup });
    }
  };

  /**
   * ★ 纯治疗技能（刘备「治疗己方全体」/荀彧「治疗己方生命最少的3名单位」）：
   *   desc 里没有"造成…伤害"，目标是自己人，效果是回血。
   *   原来是"所有怒气技都打敌方"，把奶妈当输出用。
   */
  const teamAngerEffs: { id: number; group: number; val: number }[] = [];
  const grantSkillTeamAnger=()=>{if (info.teamAnger > 0) {
    for (const ally of allies) {
      if (ally.id === attacker.id) continue;
      if (!isLiving(ally, hp) || ally.buffs.has(1331)) continue;
      if ([...ally.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 31)) continue;
      const add = info.teamAnger;
      if (add <= 0) continue;
      const oldAnger=ally.anger;increaseAnger(ally, add);
      if(useAnger&&damageTraits&&isLiving(attacker,hp))atticSupport(attacker,ally,ally.anger-oldAnger,round);

      teamAngerEffs.push({ id: ally.id, group: selfGroup, val: add });
    }
  }};

  if (info.isHeal) {
    const alive = allies.filter((u) => (hp.get(u.id) ?? u.hp) > 0 && !u.buffs.has(1331));
    const pool = alive.length > 0 ? alive : [attacker];
    const healTargets =
      info.healTarget === 'all'
        ? pool
        : info.healTarget === 'self'
          ? [attacker]
          : /** 「治疗己方生命最少的N名单位」（荀彧 N=3）—— 按血量升序取前 N 个
             *   ★ MIGRATE-2.1：平局规则与 Python 一致（hp, pos, id） */
            [...pool].sort(
              (a, b) =>
                (hp.get(a.id) ?? a.hp) - (hp.get(b.id) ?? b.hp) || a.pos - b.pos || a.id - b.id
            ).slice(0, Math.max(1, info.healCount));
    if(useAnger&&!forced?.passive&&!forced?.allowDead)attacker.onSilkSkillCast?.();
    /**
     * ★★ 群体治疗也走**同一帧多条 play**（`sub_order` 都是 1）：
     *   客户端 `enemyIdGroup/friendIdGroup` 按 `target_id` 各自累积 ⇒ **一次治疗动画奶到所有人** ✓，
     *   而结算面板的「总治疗」读的是 `hero_stat`（我们用 `attacker.healed` 累计 ✓），
     *   所以"合并成一条"既不必要、还会让治疗动画只放一次却只显示一个飘字。
     */
    const plays: Record<string, unknown>[] = [];
    const lowest = [...pool].sort((a,b) => (hp.get(a.id) ?? a.hp) - (hp.get(b.id) ?? b.hp) || a.pos - b.pos || a.id - b.id).slice(0,3);
    const cleanseTarget = useAnger && talents.healRealm?.cleanseLowest ? pool
      .filter(u => u.realm === talents.healRealm!.realm)
      .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos)[0] : undefined;
    for (const t of healTargets) {
      const before = hp.get(t.id) ?? t.hp;
      const amount = healingAmount(attacker, t, (attacker.atk * (info.healRate || 10000)) / 10000 *
        (1 + Math.floor(Math.max(0, 1 - before / t.hp_max) * 10 + 1e-9) * talents.healMissingHpPct / 100), useAnger, false,
        !forced?.noTraits && !forced?.passive ? (t === lowest[0] ? attacker.silk?.lowestHealBonusPct ?? 0 : 0) +
          (lowest.includes(t) ? attacker.silk?.lowestThreeHealBonusPct ?? 0 : 0) : 0);
      const after = before <= 0 ? before : Math.min(t.hp_max, before + amount);
      hp.set(t.id, after);
      const gained = after - before;
      if (useAnger && gained >= 0 && amount > gained) attacker.tacticsOverheals?.push({ target: t, amount: amount - gained });
      attacker.healed += gained;
      const hotPct = useAnger ? talents.skillHotPct : talents.normalHotPct;
      if (hotPct > 0) {
        const bid = hotPct === 32 ? (talents.hotRounds >= 3 ? 404 : 402) : (talents.hotRounds >= 3 ? 403 : 401);
        const autoId = t.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
        const duration = talents.hotRounds + (mazeValue(attacker, 68) ? 1 : 0) + (talents.hotRealmExtraRound && t.realm === 3 ? 1 : 0);
        t.buffs.set(bid, { left: duration, duration, src: attacker, value: hotPct, autoId,
          healHpPct: useAnger ? 0 : talents.normalHotHpPct });
        pending.push({ order, autoId, buffId: bid, stack: 1, duration, durationLeft: duration,
          casterId: attacker.id, casterGroup: selfGroup, targetId: t.id, targetGroup: selfGroup });
      }
      if (!useAnger && talents.normalHealControlShield) controlShield(t);
      if (useAnger && !forced?.noTraits && !forced?.passive && attacker.silk?.healShieldCutPct && isLiving(t, hp) && !t.unyieldActive) {
        const bid = 307, duration = 1, autoId = t.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
        setBattleBuff(ctx,t,bid,{src:attacker,left:duration,duration,value:attacker.silk.healShieldCutPct,autoId});
        pending.push({ order, autoId, buffId: bid, stack: 1, duration, durationLeft: duration,
          casterId: attacker.id, casterGroup: selfGroup, targetId: t.id, targetGroup: selfGroup });
      }
      // 治疗目标不回怒（MIGRATE-1.1，对齐 Python：怒气只来自自己普攻出手）
      plays.push({
        order: 0,
        sub_order: 1,
        action_type: 1,
        skill_id: skillId,
        self_type: 1,
        self_id: attacker.id,
        self_group: selfGroup,
        /** 自己身上的变化只挂第一条（`emittedSelf`：谁先 push 谁带上） */
        self_change_effs: emittedSelf
          ? []
          : (() => {
              emittedSelf = true;
              return selfEffs;
            })(),
        target_id: t.id,
        target_group: selfGroup, // 同阵营 = 友方
        target_change_effs: gained > 0 ? [{ key: EFF_HP, val: gained }] : [],
      });
    }
    if (cleanseTarget) clearControl(cleanseTarget);
    grantSkillTeamAnger();for(const e of teamAngerEffs)pending.push({order,action:{skill_play_list:[{order:0,sub_order:1,action_type:1,skill_id:0,self_type:1,self_id:attacker.id,self_group:selfGroup,self_change_effs:[],target_id:e.id,target_group:selfGroup,target_change_effs:[{key:EFF_ANGER,val:e.val}]}]},autoId:0,buffId:0,stack:1,duration:0,durationLeft:0,casterId:attacker.id,casterGroup:selfGroup,targetId:e.id,targetGroup:selfGroup});
    // A valid cast still consumes its turn and anger when healing is suppressed.
    // Its action must reach the client, and its post-cast talents must still run.
    if (plays.length === 0) return null;
    return { order, skill_play_list: plays, soulBookTargets: healTargets.map(t=>t.id),...(useAnger&&damageTraits&&teamAngerEffs.length?{silkSkillAngerTargets:teamAngerEffs.map(e=>e.id)}:{}) };
  }

  /**
   * ★★ **没有目标 / 没选中目标时，也要把 `selfEffs`（怒气变化）送出去**（2026-10-05 修）。
   *
   * 原来这里是 `return null` —— 一手"空过"（敌方死光了、技能是纯伤害但目标都没了），
   * 服务端怒气已经变了（攻 +2 / 怒气技清零），**却一帧都不发**：
   * 客户端看不到怒气变化，`hero_stat.add_anger/dec_anger` 与帧对不上
   * （`battleStatTest` 剩下那 19 处"统计比帧多 2"，全部是这种"空过"）。
   * 用 `skipPlay()` 发一条只有 `self_change_effs` 的帧，语义是"这一手没打到人"。
   */
  const skipPlay = (): Record<string, unknown> => ({
    order,
    skill_play_list: [
      {
        order: 0,
        sub_order: 1,
        action_type: 1,
        skill_id: 0,
        self_type: 1,
        self_id: attacker.id,
        self_group: selfGroup,
        self_change_effs: selfEffs,
        target_id: attacker.id,
        target_group: selfGroup,
        target_change_effs: [],
      },
    ],
  });
  if (targets.length === 0) {
    const empty = skipPlay();
    if (forced?.allowDead) ((empty.skill_play_list as any[])[0]).skill_id = skillId;
    return empty;
  }
  const hasType = (unit: BattleUnit, type: number) => [...unit.buffs.keys()].some(id => buffInfoOf(ctx, id)?.effType === type);
  const clearBuff = (unit: BattleUnit, bid: number, group: number, beforeAction = false) => {
    const rec = unit.buffs.get(bid);
    if (!rec) return;
    const shieldLoss = removeShield(unit, bid);
    clearStatus(unit, bid);
    if (shieldLoss) pending.push({ order, beforeAction, actionType: 2, shieldDelta: -shieldLoss,
      autoId: rec.autoId ?? 0, buffId: bid, stack: rec.stack ?? 1,
      duration: rec.duration ?? rec.left, durationLeft: 0,
      casterId: rec.src.id, casterGroup: allies.includes(rec.src) ? selfGroup : foeGroup,
      targetId: unit.id, targetGroup: group });
    pending.push({ order, beforeAction, actionType: 0, autoId: rec.autoId ?? 0, buffId: bid,
      stack: rec.stack ?? 1, duration: rec.duration ?? rec.left, durationLeft: 0,
      casterId: rec.src.id, casterGroup: allies.includes(rec.src) ? selfGroup : foeGroup,
      targetId: unit.id, targetGroup: group });
    if (buffInfoOf(ctx, bid)?.effType === 32) unit.onStealthRemoved?.();
  };
  const visible = targets.filter(u => !hasType(u, 32));
  const targetTeam = forced?.targetTeam ?? targets;
  const teamSurplus = allies.filter(u => isLiving(u, hp) && !u.buffs.has(1331)).length - targetTeam.filter(u => isLiving(u, hp) && !u.buffs.has(1331)).length;
  const silkLivingTeamDamage = damageTraits ? allies.filter(u=>u!==attacker&&isLiving(u,hp)&&!u.buffs.has(1331))
    .reduce((sum,u)=>sum+(u.realm===2?attacker.silk?.livingShuDamagePct ?? 0:attacker.silk?.livingOtherDamagePct ?? 0),0) : 0;
  targets = visible;
  /**
   * ★ MIGRATE-2.1：「全体**未混乱**的女性武将」（邓艾）—— 预先算出带混乱（eff_type 26）
   * 的目标 id（buff id → effType 需要 ctx 查表，pickTargets 拿不到）。
   */
  const confusedIds = new Set<number>();
  if (info.noConfuse) {
    for (const u of targets) {
      for (const bid of u.buffs.keys()) {
        const bi = buffInfoOf(ctx, bid);
        if (bi && bi.effType === 26) confusedIds.add(u.id);
      }
    }
  }
  if (info.fallback && info.gender && !targets.some(u => genderOf(u) === info.gender && (!info.noConfuse || !confusedIds.has(u.id)))) {
    info = { ...info.fallback };
  }
  const status = useAnger ? talents.skillStatus : talents.normalStatus;
  if (status) {
    const buffId = findBuffByDesc(ctx, status);
    if (buffId) {
      info.buffId = buffId;
      info.buffChance = Number(status.match(/([\d.]+)%概率/)?.[1] ?? 100);
      info.buffRounds = Number(status.match(/持续(\d+)回合/)?.[1] ?? info.buffRounds);
      info.requiresBurn = /如果目标处于燃烧状态/.test(status);
    }
  }
  info.targetAngerDown = Math.max(info.targetAngerDown, useAnger ? talents.skillTargetDown : talents.normalTargetDown);
  if (useAnger) info.targetAngerDown += (mazeValue(attacker, 55) ? 3 : 0) + (mazeValue(attacker, 75) ? 1 : 0);
  if (useAnger && mazeValue(attacker, 78)) info.targetAngerDown = Number.MAX_SAFE_INTEGER;
  if (useAnger && [67, 73].some(g => mazeValue(attacker, g)) && buffInfoOf(ctx, info.buffId)?.effType === 8) info.buffRounds++;
  if (useAnger && talents.skillDrainPct > 0) {
    info.drainRate = Math.max(info.drainRate, talents.skillDrainPct * 100);
    info.drainTarget = 'ally_lowest';
  }
  if (useAnger && talents.skillSelfDrainPct) {
    info.drainRate = Math.max(info.drainRate, talents.skillSelfDrainPct * 100);
    info.drainTarget = 'self';
  }
  if (useAnger && !forced?.noTraits && !forced?.passive && info.drainRate > 0) info.drainRate += (attacker.silk?.skillDrainBonusPct ?? 0) * 100;
  if (useAnger && damageTraits && info.burnExecuteChance > 0 && info.burnExecuteBelowPct > 0) {
    info.burnExecuteBelowPct = Math.max(info.burnExecuteBelowPct,attacker.silk?.executionBelowPct ?? 0);
    info.burnExecuteChance = Math.min(100,info.burnExecuteChance+(attacker.silk?.executionChanceBonus ?? 0));
  }
  if (useAnger && talents.skillTargetCount) info.pickCount = Math.max(info.pickCount, talents.skillTargetCount);
  if (useAnger && talents.statusChance && buffInfoOf(ctx, info.buffId)?.name.includes(talents.statusChance.name)) {
    info.buffChance = Math.min(100, talents.statusChance.additive
      ? info.buffChance + talents.statusChance.chance : talents.statusChance.chance);
  }
  if (useAnger && talents.fatigueExtraRounds && buffInfoOf(ctx, info.buffId)?.effType === 33) info.buffRounds += talents.fatigueExtraRounds;
  if (useAnger && talents.cutShieldPct && info.allyDmgCut) info.allyDmgCut = { ...info.allyDmgCut, pct: talents.cutShieldPct };
  if (useAnger && talents.skillShield) {
    const m = talents.skillShield.match(/添加免伤([\d.]+)%的护盾，持续(\d+)回合/);
    if (m) info.allyDmgCut = { pct: +m[1], rounds: +m[2], target: 'front' };
  }
  if (useAnger && mazeValue(attacker, 60) && info.allyDmgCut) info.allyDmgCut = { ...info.allyDmgCut, pct: info.allyDmgCut.pct + 20 };
  if (!useAnger && talents.normalDamageUp) {
    info.selfDmgUp = { ...talents.normalDamageUp, stackable: true };
  }
  const attackBonus = (forced?.passive ? 0 : attacker.combatAttrs?.get(useAnger ? 98 : 100) ?? 0) / 100 +
    (!forced?.passive && (extraNormal || forced && !forced.allowDead) ? talents.tacticsRepeatDamagePct ?? 0 : 0) +
    (useAnger && forced && !forced.allowDead ? intrinsic.repeatSkillDamagePct * (attacker.repeatSkillCount ?? 0) : 0) +
    // The explicit repeat-skill modifier also applies to a weapon cast that cannot trigger traits.
    (useAnger && forced && !forced.allowDead && !forced.passive
      ? (attacker.talents ??= battleTalentsOf(ctx.world.deps.data, attacker)).repeatSkillBonusPct : 0) +
    (useAnger ? attacker.skillStackPct ?? 0 : 0) + (round === 1 ? talents.firstRoundDamagePct : 0) +
    (useAnger ? talents.skillMissingEnemyPct * Math.max(0, 6 - targets.length) + talents.skillDamageBonusPct : 0) +
    talents.missingEnemyDamagePct * Math.max(0, 6 - targets.length);
  info.rate = Math.round(info.rate * (1 + attackBonus / 100));
  if (useAnger && !forced?.passive && talents.tacticsAngerRoundSkill && (attacker.tacticsSkillSpent ?? 0) <= round)
    info.rate = Math.round(info.rate * (1 + talents.tacticsAngerRoundSkill.damage / 100));
  if (useAnger && !forced && talents.tacticsBorrowAnger && attacker.tacticsBorrowedAnger?.round === round)
    info.rate = Math.round(info.rate * (1 + Math.min(talents.tacticsBorrowAnger.cap, attacker.tacticsBorrowedAnger.amount * talents.tacticsBorrowAnger.pct) / 100));
  if (useAnger && !forced && talents.tacticsLowAngerSkillPenalty && skillStartingAnger < ANGER_SKILL_COST)
    info.rate = Math.round(info.rate * Math.max(0, 1 - talents.tacticsLowAngerSkillPenalty * (ANGER_SKILL_COST - skillStartingAnger) / 100));
  const useSilkSplit=useAnger&&damageTraits&&!forced&&attacker.silkSplitReady;
  if(useSilkSplit&&maximumAttackTargets(info)<(attacker.silk?.splitTargetCount ?? 0))
    info={...info,scope:FoeScope.pick,pickCount:attacker.silk!.splitTargetCount};
  let picked = pickTargets(attacker, targets, info, hp, confusedIds);
  if (useAnger && talents.skillTargetReduction) picked = picked.slice(0, Math.max(1, picked.length - talents.skillTargetReduction));
  if (picked.length === 0) return skipPlay();
  const soulHpPct=Number(ctx.world.deps.data.record<any>('hero_data','heroBase',attacker.base_id)?.career)===1
    ? attacker.soulBook?.naturalHpOutput : attacker.soulBook?.naturalHpOther;
  const soulHpDamage=useAnger&&!forced&&!extraNormal&&!attacker.buffs.has(1331)&&foeGroup!==selfGroup&&soulHpPct&&
    skillStartingAnger>=(soulTargetAnger.get(picked[0].id)??picked[0].anger)?attacker.hp_max*soulHpPct/100/picked.length:0;
  if(useSilkSplit)attacker.silkSplitReady=false;
  // This item counts actual repeated casts, including her native no-trait death follow-up.
  if(useAnger&&forced&&!forced.passive&&!forced.allowDead&&attacker.silk?.splitRepeatThreshold) {
    attacker.silkSplitPoints=(attacker.silkSplitPoints ?? 0)+1;
    if(attacker.silkSplitPoints>=attacker.silk.splitRepeatThreshold){attacker.silkSplitPoints=0;attacker.silkSplitReady=true;}
  }
  if(useAnger&&!forced?.passive&&!forced?.allowDead)attacker.onSilkSkillCast?.();
  if (useAnger && talents.silenceMissingTargets && buffInfoOf(ctx, info.buffId)?.effType === 6)
    info.buffChance = Math.min(100, info.buffChance + talents.silenceMissingTargets.pct *
      Math.max(0, talents.silenceMissingTargets.capacity - picked.length));
  if (attacker.followupsRound !== round) { attacker.followupsRound = round; attacker.followupsThisRound = 0; }
  if (!forced?.passive && (extraNormal || forced && !forced.allowDead)) attacker.followupsThisRound = (attacker.followupsThisRound ?? 0) + 1;
  if (useAnger && round === 1 && talents.openingDispelControlShieldChance) {
    for (const target of picked) {
      const roll = ((Math.imul(round, 7919) ^ Math.imul(order, 19349663) ^
        Math.imul(attacker.id, 104729) ^ Math.imul(target.id, 83492791)) >>> 0) % 100;
      if (roll >= talents.openingDispelControlShieldChance) continue;
      for (const [bid, buff] of [...target.buffs]) if (buffInfoOf(ctx, bid)?.effType === 28 &&
        (!buff.immuneTypes || buff.immuneTypes.some(type => [1, 5, 6].includes(type)))) clearBuff(target, bid, foeGroup, true);
    }
  }
  let hitBurningTarget = false;
  let overflowDamage = 0;
  const linkedAtStart = targetTeam.flatMap(unit => [...unit.buffs].filter(([id]) => buffInfoOf(ctx, id)?.effType === 24)
    .map(([bid, buff]) => ({ unit, bid, buff })));
  const linkHits: { applied: number; reduction: number }[] = [];
  const silkTargetCapacity = maximumAttackTargets(info);
  if (!forced?.passive && !forced?.noTraits) info.buffChance +=
    (attacker.silk?.attackStatusChance[buffInfoOf(ctx, info.buffId)?.effType ?? 0] ?? 0) / silkTargetCapacity;
  // One barrier application per attack, before any simultaneous target takes damage.
  // Career 1 is the native output-hero category (also used by tactics immunity).
  if (!forced?.passive && foeGroup !== selfGroup && Number(ctx.world.deps.data.record<any>('hero_data', 'heroBase', attacker.base_id)?.career) === 1) {
    const wearer = picked.find(u => u.silk?.teamBarrierStepPct && isLiving(u, hp) && !u.buffs.has(1331));
    if (wearer && picked.length > 1) for (const unit of targetTeam.filter(u => isLiving(u, hp) && !u.buffs.has(1331) && !u.unyieldActive)) {
      const bid = 1001, old = unit.buffs.get(bid), autoId = old?.autoId ?? ++autoIdSeq.v;
      unit.buffs.set(bid, { src: wearer, left: MAX_ROUND, duration: MAX_ROUND, autoId,
        shieldLeft: old?.shieldLeft ?? 0, roundEnd: Number.MAX_SAFE_INTEGER });
      const shieldDelta = replaceShield(unit, bid, unit.hp_max * wearer.silk!.teamBarrierStepPct * (picked.length - 1) / 100 *
        (unit === wearer ? 1 + wearer.silk!.wearerBarrierBonusPct / 100 : 1));
      pending.push({ order, beforeAction: true, autoId, buffId: bid, stack: 1, duration: MAX_ROUND, durationLeft: MAX_ROUND,
        casterId: wearer.id, casterGroup: foeGroup, targetId: unit.id, targetGroup: foeGroup, shieldDelta });
    }
  }
  if (useAnger && !forced?.passive && attacker.silk?.breakShieldChance) for (const target of picked) {
    if (!target.shield || !silkProc(attacker, target, 127, attacker.silk.breakShieldChance / silkTargetCapacity)) continue;
    const loss = absorbShield(target, Math.round(target.hp_max * attacker.silk.breakShieldPct / 100));
    if (!loss) continue;
    pending.push({ order, beforeAction: true, action: { skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
      skill_id: 0, self_type: 1, self_id: attacker.id, self_group: selfGroup, self_change_effs: [],
      target_id: target.id, target_group: foeGroup, target_change_effs: [{ key: 44, val: -loss }] }] },
      autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0,
      casterId: attacker.id, casterGroup: selfGroup, targetId: target.id, targetGroup: foeGroup });
  }
  if (info.fewerTargetBonus > 0) {
    const capacity = info.scope === FoeScope.all ? 6 : info.scope === FoeScope.twoRows ? 4 : 3;
    info.rate = Math.round(info.rate * (1 + Math.max(0, capacity - picked.length) * info.fewerTargetBonus / 100));
  }

  /**
   * ★★★ **一次动画打多个目标**（2026-10-04 用户实测："群攻武将怎么是打一个一个的，
   *   放大招也是打一个放一次动画"）。
   *
   * ## 客户端是怎么消费的（`main.beautified.js:141890-141984` 原文）
   * ```js
   * // 同一个 (order, sub_order) 的**每一条**都会被累加，且按 target_id 分组：
   * for (var L = h.target_id, A = 0; A < this.enemyIdGroup.length; A++) {
   *   if (L == enemyIdGroup[A]) { ...累加... } else { enemyIdGroup.push(L); enemyAttrGroup.push([...]) }
   * }
   * // 而技能动画/特效只在"本帧第一条"初始化一次：
   * if (!this.m_frameAttkInfo.isInit) { ...atkActInfo/effectInfo/skillId... this.m_frameAttkInfo.isInit = true }
   * ```
   * ⇒ **同一 `sub_order` 里的多条 play = 一次动画 + 多个目标各自掉血/飘字** ✓✓
   *   而"每个目标占一个 sub_order"会变成**每 100ms 放一次动画** ✗（就是我原来的写法）。
   *
   * ⚠️ `docs/re/battle-playback-spec.md` §2 结论 4 原来写的是"打 3 个人必须 3 个子帧" —— **那是错的**，
   *    已在那份文档里更正（同一个 sub_order 才是官方表现）。
   */
  const plays: Record<string, unknown>[] = [];
  const subOrder = 1;
  /** 本次出手的真实伤害总量（吸血按比例回血的基数，MIGRATE-2.2） */
  let totalApplied = 0;
  const atticEnemies=attacker.methodEnemies?.()??targets;
  const atticAliveBefore=new Set(atticEnemies.filter(u=>isLiving(u,hp)));
  const atticIndirect=(target:BattleUnit,amount:number)=>{
   if(!isLiving(target,hp)||target.invincible||attacker.buffs.has(10701)||attacker.buffs.has(1331))return;
   const before=hp.get(target.id)??target.hp,barrier=target.shield,loss=damageLoss(target,before,amount*Math.max(0,1-(target.silk?.indirectCutPct??0)/100));if(!loss)return;
   hp.set(target.id,Math.max(0,before-loss));recordDamage(attacker,target,loss,damageTraits?Math.min(before,loss):0,silkTargetCapacity);
   pending.push({order,indirect:true,hpDelta:-loss,bypassShield:barrier,autoId:0,buffId:0,stack:1,duration:0,durationLeft:0,casterId:attacker.id,casterGroup:selfGroup,targetId:target.id,targetGroup:foeGroup});
   if(!isLiving(target,hp))clearDeadState(ctx,target);
  };
  let conditionalDrain = 0;
  /**
   * ★★ `selfEffs` 是否已经**真的挂出去过**（这里只是重复说明，声明在上面 ——
   *    治疗分支 `info.isHeal` 比这一行**更早**执行，声明放这里会 TDZ 报错）。
   *
   * ⚠️ 原来的判断是 `plays.length === 0` —— 只有"这是第一帧"才挂，
   * 可攻击帧**永远先 push**（下面 `for (const target of picked)`），所以等到它执行时
   * `plays.length` 早就不为 0 ⇒ **`selfEffs` 一次都没发出去**！
     * 后果：基础怒气的 `key=9` 帧、以及「自己加怒」的 `key=4` 帧全丢，
   * `hero_stat.add_anger/dec_anger` 与帧对不上（`battleStatTest` 抓到 21 处）。
   * 现在改成一个显式标记：谁先 push 谁负责带上（首帧带，后面的帧不带，避免重复飘字）。
   */
  /**
   * ★ desc 里的「并使自己怒气增加1点 / 并使己方其他武将怒气增加1点」
   *   （乐进/曹操/张辽/张郃/典韦…共 26 个技能有这条）。
   *
   * ⚠️ 2026-10-05 修两处统计/帧的漏洞（做 `battleStatTest` 时被抓出来）：
   *   ① `selfAnger` 原来**只发帧、不计入 `angerAdded`** ⇒ `hero_stat.add_anger` 比帧少；
   *   ② `teamAnger` 原来**既不发帧也不统计** ⇒ 队友怒气在服务端涨了、客户端完全看不到。
   *   现在两边都按"真实变化"处理：只加实际增量、既计数又发帧。
   *   （队友的帧要**挂在攻击帧之后**，否则 `plays.length === 0` 的判断会让攻击者自己的加怒帧丢失。）
   */
  if (info.selfAnger > 0 && picked.length > info.selfAngerMinTargets) {
    const add = info.selfAnger;
    if (add > 0) {
      selfEffs.push({ key: EFF_ANGER, val: add });
      increaseAnger(attacker, add);
      if (useAnger && damageTraits) silkSkillAngerTargets.add(attacker.id);
    }
  }
  /** 队友加怒：先记下来，等攻击帧 push 完再补帧（顺序见上） */
  grantSkillTeamAnger();if(useAnger&&damageTraits)for(const e of teamAngerEffs)silkSkillAngerTargets.add(e.id);

  const soulBookTargets: number[] = [];
  for (const [targetIndex, target] of picked.entries()) {
    if (!isLiving(target, hp)) continue;
    const ignoresInvincibility = talents.ignoreInvincible || useAnger && damageTraits && attacker.silk?.skillIgnoreInvincibleShield &&
      ![...target.buffs.keys()].some(bid=>buffInfoOf(ctx,bid)?.effType===15);
    const targetBurning = !!talents.tacticsTreatBurning || [...target.buffs.keys()].some((bid) => buffInfoOf(ctx, bid)?.effType === 8);
    const attackRune = forced?.passive || forced?.noTraits ? {} : activeRune(attacker);
    const defenseRune = activeRune(target);
    const highTarget = attackRune.highTargetCritical && (hp.get(target.id) ?? 0) * 100 > target.hp_max * attackRune.highTargetCritical.above ? attackRune.highTargetCritical : undefined;
    const healthyHit = attackRune.healthyHit && (hp.get(attacker.id) ?? 0) * 100 > attacker.hp_max * attackRune.healthyHit.above ? attackRune.healthyHit.pct : 0;
    const barrierDefense = target.shield > 0 ? defenseRune.barrierCriticalDefense : undefined;
    const lifeDefense = defenseRune.lifeDefense;
    const lowDefense = !!lifeDefense && (hp.get(target.id) ?? 0) * 100 < target.hp_max * lifeDefense.threshold;
    const runeCriticalCut = (barrierDefense?.damage ?? 0) + (lifeDefense && !lowDefense ? lifeDefense.critical : 0);
    const artifactHit = [...attacker.buffs.keys()].some(bid => [1303, 1304, 1306, 1307, 1308, 1309].includes(bid)) ? 1200 : 0;
    const hitChance = Math.max(0, Math.min(10000, 10000 + (attacker.combatAttrs?.get(82) ?? 0) + artifactHit + healthyHit * 100 -
      (target.combatAttrs?.get(79) ?? 0) - silkBonus(target.silkState, 'reviveEvasion', round) * 100 + (target.methodWeaken?.evasion??0)*100));
    let hitSeed = Math.imul(round, 0x9e3779b1) ^ Math.imul(order, 0x85ebca6b) ^
      Math.imul(attacker.id, 0xc2b2ae35) ^ Math.imul(target.id, 0x27d4eb2d);
    hitSeed ^= hitSeed >>> 16; hitSeed = Math.imul(hitSeed, 0x85ebca6b); hitSeed ^= hitSeed >>> 13;
    const guaranteedHit = forced?.fixedDamage !== undefined || intrinsic.alwaysHit || useAnger && (intrinsic.skillAlwaysHit || round <= intrinsic.guaranteedSkillRounds || targetBurning && talents.burningSkillAlwaysHit);
    if (!guaranteedHit && (hitSeed >>> 0) % 10000 >= hitChance) {
      if (target.silk?.dodgeCutPct && foeGroup !== selfGroup)
        grantSilkBonus(target.silkState ??= {}, 'dodgeCut', target.silk.dodgeCutPct, round, 1, target.silk.dodgeCutPct * 5, true);
      if (useAnger && !forced?.passive && [1, 5, 6, 23, 26, 38].includes(buffInfoOf(ctx, info.buffId)?.effType ?? 0)) attacker.tacticsControlFailed = true;
      plays.push({ order: 0, sub_order: subOrder, action_type: 1, skill_id: skillId,
        self_type: 1, self_id: attacker.id, self_group: selfGroup,
        self_change_effs: emittedSelf ? [] : selfEffs,
        target_id: target.id, target_group: foeGroup, target_change_effs: [{ key: 1, val: 1 }] });
      if(useAnger&&damageTraits&&foeGroup!==selfGroup&&attacker.heroAttic?.control&&!attacker.buffs.has(10701)&&!attacker.buffs.has(1331)&&[1,5,6,23,26,38].includes(buffInfoOf(ctx,info.buffId)?.effType??0)&&(!info.requiresBurn||targetBurning))target.atticFragile={pct:Math.max(target.atticFragile?.round===round?target.atticFragile.pct:0,attacker.heroAttic.control.fragile),round};
      emittedSelf = true;
      continue;
    }
    soulBookTargets.push(target.id);
    const wasLinked = linkedAtStart.some(link => link.unit === target);
    /** 确定性暴击（无随机源，保证同一场战报可重放） */
    /**
     * 确定性暴击（无随机源，保证同一场战报可重放）。
     * ★ MIGRATE-1.2：暴击率不再是固定 15%，而是 `critRateBase% + 攻击者 attr 77/100 − 目标 attr 78/100`
     *   （attr 77 = 客户端「暴击几率」、78 = 「抗暴几率」），见 `critChanceOf()`。
     */
    if (targetBurning) hitBurningTarget = true;
    const fatigueBurnSources = targetBurning && hasType(target, 33) && attacker.realm === 3
      ? allies.filter(unit => isLiving(unit, hp) && !unit.buffs.has(1331)).map(unit => unit.talents?.fatigueBurnTeamBonus) : [];
    const fatigueBurnDamage = Math.max(0, ...fatigueBurnSources.map(bonus => bonus?.damage ?? 0));
    const fatigueBurnCritical = Math.max(0, ...fatigueBurnSources.map(bonus => bonus?.critical ?? 0));
    const missingHpSteps = Math.floor(Math.max(0, 1 - (hp.get(attacker.id) ?? 0) / attacker.hp_max) * 10 + 1e-9);
    const targetTalents = target.talents ??= battleTalentsOf(ctx.world.deps.data, target);
    const hidden = hasType(attacker, 32);
    const stealthCrit = hidden ? Math.max(0, ...allies.filter(u => isLiving(u, hp)).map(u => u.talents?.stealthCritPct ?? 0)) : 0;
    const stealthCritDamage = hidden ? Math.max(0, ...allies.filter(u => isLiving(u, hp)).map(u => u.talents?.stealthCritDamagePct ?? 0)) : 0;
    const critChance = Math.min(
      100,
      critChanceOf(attacker, target, battleCfg, (highTarget?.chance ?? 0) - (barrierDefense?.chance ?? 0)) + stealthCrit + missingHpSteps * talents.lostHpCritPct +
      (attacker.tacticsRoundCrit?.round === round ? attacker.tacticsRoundCrit.pct : 0) +
      ([...attacker.buffs.keys()].some(bid => [1304, 1307, 1308, 1309].includes(bid)) ? 12 : 0) +
      (targetBurning ? info.burnCritUpPct + talents.burnCritPct + (useAnger ? talents.burnSkillCritPct : 0) : 0)
    );
    const isCrit = forced?.fixedDamage === undefined && (!useAnger && !forced?.noTraits && !forced?.passive && attacker.silk?.normalAlwaysCrit || talents.alwaysCrit || (round === 1 && talents.firstRoundCrit) ||
      attacker.guaranteedCritRound === round || attacker.guaranteedCritRounds?.has(round) || (useAnger && talents.maleSkillCrit && genderOf(target) === 1) ||
      (extraNormal && talents.extraNormalCrit) || (((order * 31 + target.pos * 7 + attacker.id) >>> 0) % 100) < critChance);
    if (foeGroup !== selfGroup && useAnger && !forced?.passive && targetTalents.tacticsFirstOutputSkillImmune &&
      Number(ctx.world.deps.data.record<any>('hero_data', 'heroBase', attacker.base_id)?.career) === 1 && target.tacticsFirstOutputImmuneRound !== round) {
      target.tacticsFirstOutputImmuneRound = round;
      plays.push({ order: 0, sub_order: subOrder, action_type: 1, skill_id: skillId, self_type: 1,
        self_id: attacker.id, self_group: selfGroup, self_change_effs: emittedSelf ? [] : selfEffs,
        target_id: target.id, target_group: foeGroup, target_change_effs: [{ key: 1, val: 1 }] });
      emittedSelf = true; continue;
    }
    const retaliation = useAnger && talents.retaliationSkill && attacker.directHitRound === round && attacker.directAttackers?.has(target.id)
      ? targetBurning ? talents.retaliationSkill.burnPct : talents.retaliationSkill.pct : 0;
    const burnBonus = (targetBurning ? Math.max(info.burnDamageUpPct, useAnger ? talents.burnSkillDamagePct : talents.burnNormalDamagePct) : 0) + retaliation +
      (useAnger && talents.lowAngerSkillDamage && target.anger < talents.lowAngerSkillDamage.below ? talents.lowAngerSkillDamage.pct : 0);
    const damageInfo =
      burnBonus > 0
        ? { ...info, rate: Math.round(info.rate * (1 + burnBonus / 100)) }
        : info;
    const abnormalCount = new Set([...target.buffs.keys()].map(id => buffInfoOf(ctx, id)?.effType)
      .filter(type => [1, 2, 5, 6, 8, 26].includes(type ?? 0))).size;
    const suppressed = hasType(target, 31);
    const suppressedBonus = suppressed
      ? Math.max(0, ...allies.filter(u => isLiving(u, hp)).map(u => u.talents?.suppressedTeamDamagePct ?? 0)) : 0;
    const suppressedHpPct = suppressed ? Math.max(0, ...allies.filter(u => isLiving(u, hp)).map(u => u.talents?.suppressedHpPct ?? 0)) : 0;
    const abnormalAnger = useAnger && [...target.buffs.keys()].some(bid => [2, 24, 31, 33, 5, 1, 6, 26].includes(buffInfoOf(ctx, bid)?.effType ?? 0))
      ? talents.abnormalSkillAngerDown : 0;
    const stunRealmBonus = attacker.realm === 2 ? Math.max(0, ...[...target.buffs].map(([bid, buff]) =>
      buffInfoOf(ctx, bid)?.effType === 1 ? buff.src.talents?.stunShuDamagePct ?? 0 : 0)) : 0;
    const dynamicAttack = (attacker.actionAttackStackPct ?? 0) + missingHpSteps * talents.lostHpAttackPct + silkBonus(attacker.silkState, 'reviveAttack', round);
    const nuwaCrit = Math.max(0, ...[...attacker.buffs.keys()].map(bid => ({ 1305: 8, 1306: 12, 1307: 16, 1308: 20, 1309: 24 }[bid] ?? 0)));
    const intimidation = [...attacker.buffs].filter(([bid]) => buffInfoOf(ctx, bid)?.effType === 39).map(([, buff]) => buff);
    const intimidationDamageCut = Math.max(0, ...intimidation.map(buff => buff.damageCut ?? 0));
    const intimidationCritCut = Math.max(0, ...intimidation.map(buff => buff.critDamageCut ?? 0));
    const extraCritDamage = (highTarget?.damage ?? 0) - runeCriticalCut + missingHpSteps * talents.lostHpCritDamagePct + stealthCritDamage + nuwaCrit + fatigueBurnCritical - intimidationCritCut +
      (round === 1 ? talents.firstRoundCritDamagePct : 0) +
      (useAnger && genderOf(target) === 1 ? talents.maleSkillCritDamagePct : 0);
    const surplusDamage = !forced?.noTraits && !forced?.passive ? Math.max(0, teamSurplus) * (attacker.silk?.surplusDamageStepPct ?? 0) : 0;
    const damageAttacker = dynamicAttack || extraCritDamage || surplusDamage ? {
      ...attacker, atk: Math.round(attacker.atk * (1 + dynamicAttack / 100)),
      combatAttrs: new Map(attacker.combatAttrs).set(18, (attacker.combatAttrs?.get(18) ?? 0) + extraCritDamage * 100)
        .set(22, (attacker.combatAttrs?.get(22) ?? 0) + surplusDamage * 100),
    } : attacker;
    const silk = forced?.passive ? undefined : attacker.silk;
    const targetSilk = target.silk;
    const silkAbnormalCount = new Set([...target.buffs.keys()].map(id => buffInfoOf(ctx, id)?.effType).filter(type => [1, 2, 5, 6, 8].includes(type ?? 0))).size;
    const conditionalSkillDamage = useAnger && damageTraits ?
      (genderOf(target)===1 ? silk?.maleSkillDamagePct ?? 0 : 0) +
      (picked.length===4 ? silk?.exactFourDamagePct ?? 0 : 0) +
      (picked.length>=4 ? silk?.atLeastFourDamagePct ?? 0 : 0) : 0;
    const runeDamage = (attackRune.allyDeathDamage??0)*(attacker.runeState?.deathStacks??0) +
      (attackRune.lowInvincibility && round <= (attacker.runeState?.guardDamageEnd??0) ? attackRune.lowInvincibility.damage : 0) +
      (attackRune.teamSizeDamage && allies.filter(u=>isLiving(u,hp)).length > attackRune.teamSizeDamage.above ? attackRune.teamSizeDamage.pct : 0) +
      (attackRune.roundDamage && round >= attackRune.roundDamage.from ? attackRune.roundDamage.pct : 0);
    const silkDamage = runeDamage + silkLivingTeamDamage + conditionalSkillDamage + (round <= 2 ? silk?.openingDamagePct ?? 0 : 0) +
      ((hp.get(attacker.id) ?? 0) < attacker.hp_max * .5 ? silk?.lowLifeDamagePct ?? 0 : 0) +
      silkAbnormalCount * (silk?.abnormalDamagePct ?? 0) + Math.min(attacker.silkRoundStacks ?? 0, 5) * (silk?.roundDamageStepPct ?? 0) +
      silkBonus(attacker.silkState, 'deathDamage', round) + (useAnger && !forced ? (silk?.overchargeDamagePct ?? 0) * Math.max(0, skillStartingAnger - ANGER_SKILL_COST) : 0);
    const runeCut = (defenseRune.roundCut && round >= defenseRune.roundCut.from ? defenseRune.roundCut.pct : 0) + (lowDefense ? lifeDefense!.cut : 0);
    const silkCut = runeCut + (round <= 2 ? targetSilk?.openingCutPct ?? 0 : 0) +
      ((hp.get(target.id) ?? 0) < target.hp_max * .5 ? targetSilk?.lowLifeCutPct ?? 0 : 0) +
      Math.min(target.silkRoundStacks ?? 0, 5) * (targetSilk?.roundCutStepPct ?? 0) +
      silkBonus(target.silkState, 'dodgeCut', round) - silkBonus(target.silkState, 'reductionDown', round);
    const reductionFactor = 1 - (silk?.ignoreReductionPct ?? 0) / 100;
    const surplusCut = Math.max(0, -teamSurplus) * (target.silk?.surplusCutStepPct ?? 0);
    const damageTarget = silkCut || reductionFactor !== 1 || surplusCut ? { ...target,
      dmgCut: (target.dmgCut + silkCut / 100) * reductionFactor,
      combatAttrs: new Map(target.combatAttrs).set(23, ((target.combatAttrs?.get(23) ?? 0) + surplusCut * 100) * reductionFactor)
        .set(87, (target.combatAttrs?.get(87) ?? 0) * reductionFactor) } : target;
    let dmg = calcDamage(damageAttacker, damageTarget, damageInfo, order, isCrit, battleCfg,
      dmgUpPctOf(ctx, attacker) + (attacker.damageStackPct ?? 0) +
      (attacker.tacticsTemporaryDamage?.round === round ? attacker.tacticsTemporaryDamage.pct : 0) + missingHpSteps * talents.lostHpDamagePct +
      talents.abnormalDamagePct * abnormalCount + ([1, 2, 5, 6, 26].some(type => hasType(target, type))
        ? talents.tacticsAbnormalTargetDamagePct ?? 0 : 0) + suppressedBonus + stunRealmBonus + fatigueBurnDamage +
      (talents.livingRealmDamage ? talents.livingRealmDamage.pct * allies.filter(u => isLiving(u, hp) &&
        u.realm === talents.livingRealmDamage!.realm && (!talents.livingRealmDamage!.othersOnly || u !== attacker)).length : 0) +
      mazeValue(attacker, 39) * Math.max(0, (hp.get(target.id) ?? 0) / target.hp_max) +
      mazeValue(attacker, 40) * Math.max(0, 1 - (hp.get(attacker.id) ?? 0) / attacker.hp_max) + silkDamage);
    if (target.maze?.vulnerabilityRound === round) dmg = Math.round(dmg * (1 + (target.maze.vulnerabilityPct ?? 0) / 100));
    if (info.directHpPct) dmg = lifeDamage(target, Math.round(target.hp_max * info.directHpPct / 100 * challengeDamageFactor(attacker, damageInfo.isMagic) *
      (1 + silkDamage / 100) * attributeDamageFactor(damageAttacker, damageTarget)));
    if (useAnger && attacker.unyieldActive) dmg = Math.round(dmg * .5);
    if (useAnger) dmg += storedUnyieldDamage;
    if (hasType(attacker, 8) && targetTalents.burnIncomingCutPct) dmg = Math.round(dmg * (1 - targetTalents.burnIncomingCutPct / 100));
    if (targetTalents.tacticsAbnormalSelfCutPct && [1, 2, 5, 6, 8, 26].some(type => hasType(target, type)))
      dmg = Math.round(dmg * (1 - targetTalents.tacticsAbnormalSelfCutPct / 100));
    for (const [bid, buff] of attacker.buffs) {
      const effect = buffInfoOf(ctx, bid)?.effType;
      if (effect === 43) dmg = Math.round(dmg * (1 - 0.15 * Math.min(3, buff.stack ?? 1)));
      if (bid === 11011) dmg = Math.round(dmg * (1 - .18 * Math.min(3, buff.stack ?? 1)));
      if (effect === 33 && Math.floor(target.base_id / 100000) === 3) dmg = Math.round(dmg * 0.64);
    }
    // Sample the shield before this hit consumes it. This is a separate indirect
    // hit, unaffected by criticals, direct damage reduction, shields or drain.
    const shieldExtra = info.shieldExtraRate > 0 && target.shield > 0 && !target.invincible
      ? Math.max(1, Math.round(attacker.atk * info.shieldExtraRate / 10000)) : 0;
    /**
     * ★ 无敌（`eff_type` 7/13/15）：免疫本回合所有伤害。
     * ★ 减伤（`eff_type` 3：伤害降低 N%）与吸收护盾（10/19/25）都从目标身上生效的 buff 里取。
     */
    let shieldAbsorbed = 0; let shieldBypass = 0;
    // Overflow is already a resolved damage amount: do not apply attack,
    // defence or critical multipliers twice. The recipient's barriers still apply.
    if (forced?.fixedDamage !== undefined) dmg = forced.fixedDamage;
    dmg = Math.round(dmg * Math.max(0, 1 - silkBonus(target.silkState, 'deathCut', round) / 100) *
      Math.max(0, 1 - silkBonus(attacker.silkState, 'weaken', round) / 100));
    if (targetSilk?.beforeActionCutPct) dmg = Math.round(dmg * (1 -
      (target.silkActedRound === round ? targetSilk.afterActionCutPct : targetSilk.beforeActionCutPct) / 100));
    if (targetSilk?.repeatedCutPct && (extraNormal && !forced?.passive || forced && !forced.passive && !forced.allowDead))
      dmg = Math.round(dmg * (1 - targetSilk.repeatedCutPct / 100));
    if (intimidationDamageCut && forced?.fixedDamage === undefined)
      dmg = Math.round(dmg * Math.max(0, 1 - intimidationDamageCut / 100));
    if (foeGroup !== selfGroup && targetTalents.tacticsGenderReaction && genderOf(attacker) === 1)
      dmg = Math.round(dmg * (1 - targetTalents.tacticsGenderReaction.maleCut / 100));
    if (target.shield > 0 && targetTalents.tacticsBarrierCutPct) dmg = Math.round(dmg * (1 - targetTalents.tacticsBarrierCutPct / 100));
    if (target.tacticsHitRound !== round) { target.tacticsHitRound = round; target.tacticsHits = new Map(); }
    if (foeGroup !== selfGroup && targetTalents.tacticsSameEnemyCutPct)
      dmg = Math.round(dmg * Math.max(0, 1 - (target.tacticsHits!.get(attacker) ?? 0) * targetTalents.tacticsSameEnemyCutPct / 100));
    if(foeGroup!==selfGroup&&!target.buffs.has(1331)&&target.soulBook?.hitCutChance&&
      soulBookProc(target,attacker,8100,target.soulBook.hitCutChance))dmg=Math.round(dmg*(1-(target.soulBook.hitCut??0)/100));
    const pursuitFactor = extraNormal || forced && !forced.allowDead && !forced.passive ? 1 - (target.artifactPursuitCutPct ?? 0) / 100 : 1;
    dmg = Math.round(dmg * pursuitFactor);
    if (target.invincible && !ignoresInvincibility) {
      dmg = 0;
    } else {
      for (const [bid, buff] of target.buffs) {
        const bi = buffInfoOf(ctx, bid);
        if (!bi) continue;
        if (DMG_CUT_TYPES.has(bi.effType)) {
          const cut = Number(buff.value ?? (bi.desc.match(/([\d.]+)\s*%/) ?? [])[1] ?? 0) / 100;
          if (cut > 0) dmg = Math.round(dmg * (1 - Math.min(0.9, cut)));
        }
      }
      if (target.silkDirectRound !== round) { target.silkDirectRound = round; target.silkDirectDamage = 0; }
      if (targetSilk?.directThresholdPct && (target.silkDirectDamage ?? 0) > target.hp_max * targetSilk.directThresholdPct / 100 && dmg > 0) dmg = 1;
      // The transfer is resolved damage: no second defense roll, on-hit traits,
      // reflection, threshold counter or recursive sharing on its recipient.
      const protector = foeGroup !== selfGroup ? targetTeam.find(u => u !== target && u.realm === target.realm &&
        u.silk?.realmSharePct && isLiving(u, hp) && !u.buffs.has(1331)) : undefined;
      if (protector && dmg > 0) {
        let transferred = Math.round(dmg * protector.silk!.realmSharePct / 100 * Math.max(0, 1 - (attacker.silk?.shareReductionPct ?? 0) / 100));
        dmg -= transferred;
        const beforeShare = hp.get(protector.id) ?? protector.hp;
        const absorbed = protector.invincible ? 0 : absorbShield(protector, transferred);
        transferred = protector.invincible ? 0 : transferred - absorbed;
        const loss = protector.unyieldActive ? transferred : Math.min(beforeShare, transferred);
        hp.set(protector.id, Math.max(0, beforeShare - loss)); recordDamage(attacker, protector, loss, 0);
        if (loss || absorbed) pending.push({ order, indirect: true, hpDelta: -loss, shieldDelta: -absorbed, bypassShield: protector.shield,
          autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0, casterId: attacker.id, casterGroup: selfGroup,
          targetId: protector.id, targetGroup: foeGroup });
        if (beforeShare > 0 && !isLiving(protector, hp)) clearDeadState(ctx, protector);
      }
      if (target.shield > 0) {
        shieldBypass = Math.round(dmg * Math.max(talents.tacticsShieldBypassPct ?? 0, talents.shieldBypassPct ?? 0) / 100);
        dmg -= shieldBypass;
        shieldAbsorbed = absorbShield(target, dmg);
        dmg -= shieldAbsorbed;
      }
    }
    const before = hp.get(target.id) ?? target.hp;
    let directAmount = dmg + shieldBypass;
    if (target.silk?.nonlethalShare && directAmount > 0 && directAmount < before && foeGroup !== selfGroup) {
      const recipients = targetTeam.filter(u => u !== target && isLiving(u,hp) && !u.buffs.has(1331))
        .sort((a,b) => (hp.get(b.id) ?? b.hp) - (hp.get(a.id) ?? a.hp) || a.pos - b.pos || a.id - b.id).slice(0,2);
      if (recipients.length) {
        const total = Math.round(directAmount * Math.max(0,1-(attacker.silk?.shareReductionPct ?? 0)/100));
        directAmount -= total;
        for (const [i,unit] of recipients.entries()) {
          const quota = Math.floor(total/recipients.length) + (i < total%recipients.length ? 1 : 0), oldHp = hp.get(unit.id) ?? unit.hp;
          const shield = unit.shield, loss = unit.invincible ? 0 : damageLoss(unit,oldHp,quota*(1-(unit.silk?.indirectCutPct ?? 0)/100));
          hp.set(unit.id,Math.max(0,oldHp-loss)); recordDamage(attacker, unit, loss, damageTraits ? Math.min(oldHp,loss) : 0,silkTargetCapacity);
          if (loss) pending.push({ order, indirect:true, hpDelta:-loss, bypassShield:shield, autoId:0,buffId:0,stack:1,duration:0,durationLeft:0,
            casterId:attacker.id,casterGroup:selfGroup,targetId:unit.id,targetGroup:foeGroup });
          if (oldHp>0&&!isLiving(unit,hp)) clearDeadState(ctx,unit);
        }
      }
    }
    let applied = damageLoss(target, before, directAmount,false);
    target.silkDirectDamage = (target.silkDirectDamage ?? 0) + Math.min(before, applied);
    const bypassApplied = Math.min(shieldBypass, Math.max(0, applied - dmg));
    if (bypassApplied > 0) pending.push({ order, indirect: true, hpDelta: -bypassApplied, bypassShield: target.shield,
      autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0, casterId: attacker.id, casterGroup: selfGroup,
      targetId: target.id, targetGroup: foeGroup });
    if (foeGroup !== selfGroup && applied + shieldAbsorbed > 0)
      target.tacticsHits!.set(attacker, (target.tacticsHits!.get(attacker) ?? 0) + 1);
    const after = Math.max(0, before - applied);
    if (useAnger && talents.overflow && foeGroup !== selfGroup && before > 0 && after === 0 &&
      !target.unyieldActive && (target.unyieldUsed || !target.talents?.unyieldRounds))
      overflowDamage += Math.max(0, dmg - before);
    hp.set(target.id, after);
    if (applied > 0 && foeGroup !== selfGroup && attacker.silk?.hitReductionChance &&
      isLiving(target, hp) && silkProc(attacker, target, 117, attacker.silk.hitReductionChance / silkTargetCapacity))
      grantSilkBonus(target.silkState ??= {}, 'reductionDown', attacker.silk.hitReductionPct, round, 2, attacker.silk.hitReductionPct * 3, true);
    if (applied > 0 && foeGroup !== selfGroup) {
      if (target.directHitRound !== round) { target.directHitRound = round; target.directAttackers = new Set(); }
      target.directAttackers!.add(attacker.id);
    }
    if (after <= 0) {
      // 死亡单位不再保留控制/护盾状态，避免后续 buff 帧把死亡特效播出来。
      clearDeadState(ctx, target);
    }
    /** 累计真实伤害 —— 客户端结算面板直接读 hero_stat.total_dmg（偏移 445975） */
    recordDamage(attacker, target, applied, damageTraits ? Math.min(before,applied) : 0,silkTargetCapacity);
    totalApplied += applied;
    if(foeGroup!==selfGroup&&applied>0&&isLiving(target,hp)&&!target.unyieldActive&&target.heroAttic?.tank&&
      !target.buffs.has(10701)&&!target.buffs.has(1331)&&ctx.world.deps.data.record('hero_data','heroBase',attacker.base_id)){
     const bid=1001,old=target.buffs.get(bid),autoId=old?.autoId??++autoIdSeq.v;
     target.buffs.set(bid,{src:target,left:MAX_ROUND,duration:MAX_ROUND,autoId,shieldLeft:old?.shieldLeft??0,roundEnd:Number.MAX_SAFE_INTEGER});
     const shieldDelta=replaceShield(target,bid,Math.min(before,applied)*target.heroAttic.tank/100,false,true);
     pending.push({order,autoId,buffId:bid,stack:1,duration:MAX_ROUND,durationLeft:MAX_ROUND,casterId:target.id,casterGroup:foeGroup,targetId:target.id,targetGroup:foeGroup,shieldDelta});
    }
    // Borrowed damage uses actual direct HP loss (not overkill or absorbed shield),
    // and only the opposite row in the same formation column. It never re-enters buildAction.
    const borrow=attacker.heroMethod?.borrow;
    if(borrow&&applied>0&&foeGroup!==selfGroup&&!attacker.buffs.has(10701)&&!attacker.buffs.has(1331)&&
      methodBorrowRoll(attacker.id,target.id,round,attacker.methodRollSerial=(attacker.methodRollSerial??0)+1,borrow.chance)) {
      for(const neighbor of (attacker.methodEnemies?.()??targets).filter(u=>u!==target&&Number.isInteger(u.pos)&&u.pos>=1&&u.pos<=6&&
        Number.isInteger(target.pos)&&target.pos>=1&&target.pos<=6&&Math.abs(u.pos-target.pos)===3&&isLiving(u,hp))) {
        const oldHp=hp.get(neighbor.id)??neighbor.hp,barrier=neighbor.shield;
        const loss=neighbor.invincible?0:damageLoss(neighbor,oldHp,
          (applied*borrow.damage/100+lifeDamage(neighbor,neighbor.hp_max*borrow.hp/100))*Math.max(0,1-(neighbor.silk?.indirectCutPct??0)/100));
        if(!loss)continue;
        hp.set(neighbor.id,Math.max(0,oldHp-loss));recordDamage(attacker,neighbor,loss,damageTraits?Math.min(oldHp,loss):0,silkTargetCapacity);
        pending.push({order,indirect:true,hpDelta:-loss,bypassShield:barrier,autoId:0,buffId:0,stack:1,duration:0,durationLeft:0,
          casterId:attacker.id,casterGroup:selfGroup,targetId:neighbor.id,targetGroup:foeGroup});
        if(!isLiving(neighbor,hp))clearDeadState(ctx,neighbor);
      }
    }
    reactions.push({ source: target, attacker, sourceGroup: foeGroup, attackerGroup: selfGroup,
      damage: applied, normal: !useAnger, critical: isCrit, attackerBurning: hasType(attacker, 8), singleSkill: useAnger && info.pickCount === 1 &&
        [FoeScope.single, FoeScope.front, FoeScope.back, FoeScope.pick].includes(info.scope as never) });
    const angerHp = useAnger && !forced && talents.skillHpByAnger
      ? Math.round(target.hp_max * Math.min(talents.skillHpByAnger.cap,
        talents.skillHpByAnger.base + talents.skillHpByAnger.factor * target.anger) / 100) : 0;
    const maleHp = useAnger && genderOf(target) === 1 ? Math.round(target.hp_max *
      (talents.maleSkillHpPct + talents.maleHpCountBonusPct / Math.max(1, picked.filter(u => genderOf(u) === 1).length)) / 100) : 0;
    const countedSkillDamage = useAnger ? Math.round(attacker.atk * intrinsic.skillCountIndirectPct * Math.min(4, attacker.skillCastCount ?? 0) / 100) : 0;
    const pursuitHp = extraNormal ? Math.round(target.hp_max * (talents.repeatNormalHpPct +
      (skillNormalFollow ? talents.skillRepeatNormalHpPct ?? 0 : 0)) / 100) : 0;
    const femaleBurnDamage = useAnger && targetBurning && genderOf(target) === 2 ? Math.round(applied * talents.femaleBurnIndirectPct / 100) : 0;
    const criticalSkillDamage = useAnger && isCrit ? Math.round(target.hp_max * talents.criticalSkillHpPct / 100) : 0;
    const additionalHpDamage = useAnger ? Math.round(target.hp_max * (info.additionalHpPct ?? 0) / 100) : 0;
    const silkFewHpDamage = useAnger && damageTraits && picked.length<4 ? Math.round(target.hp_max*(attacker.silk?.fewerFourHpPct ?? 0)/100) : 0;
    const silkDeathDamage = damageTraits ? Math.round(attacker.atk*(attacker.silk?.allyDeathIndirectPct ?? 0)*(attacker.silkAllyDeathStacks ?? 0)/100) : 0;
    if (target.suppressedHitRound !== round) { target.suppressedHitRound = round; target.suppressedHits = 0; }
    const suppressionDamage = applied > 0 && suppressedHpPct && (target.suppressedHits ?? 0) < 10
      ? Math.round(target.hp_max * suppressedHpPct / 100) : 0;
    if (suppressionDamage) target.suppressedHits = (target.suppressedHits ?? 0) + 1;
    const indirectApplied = damageLoss(target, after, (target.invincible && !ignoresInvincibility || attacker.buffs.has(10701)) ? 0 :
      ((shieldExtra + lifeDamage(target, angerHp + maleHp + pursuitHp + criticalSkillDamage + additionalHpDamage + silkFewHpDamage + suppressionDamage + soulHpDamage) + countedSkillDamage + silkDeathDamage + skillLifeCost * talents.skillLifeDamageFactor) *
        challengeDamageFactor(attacker) + femaleBurnDamage) * pursuitFactor * (1 - (target.silk?.indirectCutPct ?? 0) / 100));
    if (indirectApplied > 0) {
      hp.set(target.id, Math.max(0, after - indirectApplied));
      recordDamage(attacker, target, indirectApplied, damageTraits ? Math.min(after,indirectApplied) : 0,silkTargetCapacity);
      const bypassShield = target.shield;
      if (indirectApplied === after) {
        clearDeadState(ctx, target);
      }
      pending.push({ order, indirect: true, hpDelta: -indirectApplied, bypassShield, restoreShield: target.shield,
        autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0,
        casterId: attacker.id, casterGroup: selfGroup, targetId: target.id, targetGroup: foeGroup });
    }
    if (targetBurning) conditionalDrain += Math.round(applied * (useAnger ? talents.burnSkillDrainPct : talents.burnNormalDrainPct) / 100);
    if (talents.lowHpDrain && (hp.get(attacker.id) ?? 0) * 100 < attacker.hp_max * talents.lowHpDrain.below)
      conditionalDrain += Math.round(applied * talents.lowHpDrain.pct / 100);
    if (isCrit && talents.critDrainPct) conditionalDrain += Math.round(applied * talents.critDrainPct / 100);
    // Sleep breaks after three direct hero hits; indirect damage does not count.
    for (const [bid, rec] of target.buffs) {
      if (buffInfoOf(ctx, bid)?.effType === 38) {
        rec.hits = (rec.hits ?? 0) + 1;
        if (rec.hits >= 3) {
          clearBuff(target, bid, foeGroup);
          const sleepDamagePct = Math.max(0, ...allies.filter(u => isLiving(u, hp))
            .map(u => u.talents?.sleepBreakHpPct ?? 0));
          const source = allies.find(u => (u.talents?.sleepBreakHpPct ?? 0) === sleepDamagePct);
          const remaining = hp.get(target.id) ?? 0;
          const loss = target.invincible || source?.buffs.has(10701) ? 0 : damageLoss(target, remaining,
            lifeDamage(target, target.hp_max * sleepDamagePct / 100) * (1 - (target.silk?.indirectCutPct ?? 0) / 100));
          if (loss && source) {
            const bypassShield = target.shield;
            hp.set(target.id, remaining - loss); recordDamage(source, target, loss, Math.min(remaining,loss));
            pending.push({ order, indirect: true, hpDelta: -loss, bypassShield,
              autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0,
              casterId: source.id, casterGroup: selfGroup, targetId: target.id, targetGroup: foeGroup });
            if (loss === remaining) clearDeadState(ctx, target);
          }
        }
      }
    }
    /**
     * ★ 技能带增益时给它挂上（眩晕/燃烧/护盾…，配置来自 `skill_buff_data.buffData`）。
     *   控制类（eff_type 1/5/6/23/26）会让目标下一手跳过。
     *   无随机源：确定性伪随机，含回合号（每回合掷点不同，统计上收敛到描述概率；
     *   不含回合号的话同一站位组合每回合掷点恒定，会退化成"必中/必不中"）。
     *   战报可重放：round/order/pos/id 全部由战报内容决定，重放结果一致。
     *   ⚠️ 目标已阵亡（after<=0）不挂 —— 与「存活目标才加」口径一致。
     */
    /**
     * Stable pseudo-random roll for skill effects.
     * A linear modulo expression is deterministic but biased for fixed hero ids
     * and repeated positions (the 45% stun sample was only 27.4%). Mix every
     * input first, then reduce the unsigned hash to 0..99.
     */
    let buffSeed =
      Math.imul(round | 0, 0x9e3779b1) ^
      Math.imul(order | 0, 0x85ebca6b) ^
      Math.imul(target.pos | 0, 0xc2b2ae35) ^
      Math.imul(attacker.id | 0, 0x27d4eb2d);
    buffSeed ^= buffSeed >>> 16;
    buffSeed = Math.imul(buffSeed, 0x85ebca6b);
    buffSeed ^= buffSeed >>> 13;
    buffSeed = Math.imul(buffSeed, 0xc2b2ae35);
    buffSeed ^= buffSeed >>> 16;
    const buffRoll = (buffSeed >>> 0) % 100;
    if (!useAnger && targetBurning && intrinsic.burnNormalStunChance > 0 && isLiving(target, hp) && attemptStatus(ctx, target, 101, attacker, intrinsic.burnNormalStunChance, buffRoll)) {
      const bid = 101; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
      setBattleBuff(ctx, target, bid, { left: 1, duration: 1, src: attacker, autoId });
      pending.push({ order, autoId, buffId: bid, stack: 1, duration: 1, durationLeft: 1,
        casterId: attacker.id, casterGroup: selfGroup, targetId: target.id, targetGroup: foeGroup });
    }
    let runeKilled=false;
    const runeStrike = damageTraits && foeGroup!==selfGroup ? activeRune(attacker).onDamage : undefined;
    if(runeStrike&&applied+shieldAbsorbed>0&&isLiving(target,hp)&&target.atk<damageAttacker.atk*runeStrike.attackRatio&&
      !attacker.buffs.has(10701)&&!target.invincible&&!target.buffs.has(1331)){
      const remaining=hp.get(target.id)??0,barrier=target.shield;
      const loss=damageLoss(target,remaining,damageAttacker.atk*runeStrike.pct/100*challengeDamageFactor(attacker)*Math.max(0,1-(target.silk?.indirectCutPct??0)/100));
      hp.set(target.id,Math.max(0,remaining-loss));recordDamage(attacker,target,loss,Math.min(remaining,loss));
      if(!isLiving(target,hp)){clearDeadState(ctx,target);runeKilled=true;}
      if(loss)pending.push({order,indirect:true,hpDelta:-loss,bypassShield:barrier,restoreShield:target.shield,autoId:0,buffId:0,stack:1,duration:0,durationLeft:0,casterId:attacker.id,casterGroup:selfGroup,targetId:target.id,targetGroup:foeGroup});
      const state=attacker.runeState??={};
      if(isLiving(target,hp)&&!target.unyieldActive&&(hp.get(target.id)??0)*100<target.hp_max*runeStrike.executeBelow&&
        (state.executeUses??0)<runeStrike.executeCap&&runeProc(attacker,target,2003,runeStrike.executeChance)){
        const before=hp.get(target.id)??0,shield=target.shield;hp.set(target.id,0);recordDamage(attacker,target,before,before);
        state.executeUses=(state.executeUses??0)+1;target.executionSource=attacker;clearDeadState(ctx,target);runeKilled=true;
        pending.push({order,indirect:true,hpDelta:-before,bypassShield:shield,restoreShield:0,autoId:0,buffId:0,stack:1,duration:0,durationLeft:0,casterId:attacker.id,casterGroup:selfGroup,targetId:target.id,targetGroup:foeGroup});
      }
    }
    let executed = false;
    if (
      targetBurning &&
      info.burnExecuteBelowPct > 0 &&
      info.burnExecuteChance > 0 &&
      !target.unyieldActive && (!target.invincible || ignoresInvincibility) &&
      (hp.get(target.id) ?? 0) > 0 &&
      (hp.get(target.id) ?? 0) * 100 < target.hp_max * info.burnExecuteBelowPct &&
      buffRoll < info.burnExecuteChance
    ) {
      // 暴毙直接扣完余血；结算、统计和播放帧必须包含这部分伤害。
      // 否则服务端已判死，客户端仍留着残血单位，回放无法正常结束。
      const remaining = hp.get(target.id) ?? 0;
      hp.set(target.id, 0);
      applied += remaining;
      recordDamage(attacker, target, remaining, damageTraits ? remaining : 0,silkTargetCapacity);
      totalApplied += remaining;
      clearDeadState(ctx, target);
      target.executionSource = attacker;
      executed = true;
    }
    const protectedDeath = target.unyieldActive || !target.unyieldUsed && (targetTalents.unyieldRounds ?? 0) > 0;
    if (damageTraits && foeGroup !== selfGroup && !protectedDeath &&
      (executed && attacker.silk?.executionBansRevival || after <= 0 && targetBurning && attacker.silk?.burningKillBanChance &&
        silkProc(attacker,target,9060100,attacker.silk.burningKillBanChance))) target.revivalBanned = true;
    const lootAnger = useAnger && !forced?.noTraits && !forced?.passive && attacker.silk?.lootSkillAnger &&
      foeGroup !== selfGroup && !protectedDeath && (after <= 0 || executed || runeKilled) ? Math.max(0,target.anger) : 0;
    silkLootedAnger += lootAnger;
    if (foeGroup !== selfGroup && !protectedDeath && (after <= 0 || executed || runeKilled)) {
      attacker.lastActionKills++;
      attacker.turnConfuseKills = (attacker.turnConfuseKills ?? 0) + 1;
    }
    if (foeGroup !== selfGroup && !protectedDeath && applied >= before && targetBurning) attacker.lastBurningKills++;
    const extraStun = useAnger && !targetBurning && mazeValue(attacker, 71) > 0;
    const femaleConfusionBonus = useAnger && damageTraits && genderOf(target)===2 && buffInfoOf(ctx,info.buffId)?.effType===26 ? attacker.silk?.femaleConfusionBonus ?? 0 : 0;
    const statusChance = statusChanceOf(ctx, target, info.buffId, attacker, (extraStun || info.highestRandom > 0 && targetIndex > 0 ? 50 : info.buffChance)+femaleConfusionBonus);
    if (useAnger && !forced?.passive && foeGroup !== selfGroup && isLiving(target, hp) &&
      [1, 5, 6, 23, 26, 38].includes(buffInfoOf(ctx, info.buffId)?.effType ?? 0) &&
      (!info.requiresBurn || targetBurning || extraStun) && (!canApplyStatus(ctx, target, info.buffId, attacker) || buffRoll >= statusChance))
      attacker.tacticsControlFailed = true;
    const attemptsBuff = info.buffId > 0 && isLiving(target, hp) && (!info.requiresBurn || targetBurning || extraStun) && buffRoll < statusChance;
    const acceptsBuff = attemptsBuff && canApplyStatus(ctx, target, info.buffId, attacker) && (target.onStatusAttempt?.(info.buffId) ?? true);
    if (attemptsBuff && !acceptsBuff && useAnger && !forced?.passive && foeGroup !== selfGroup &&
      [1, 5, 6, 23, 26, 38].includes(buffInfoOf(ctx, info.buffId)?.effType ?? 0)) attacker.tacticsControlFailed = true;
    if (acceptsBuff) {
      const bi = buffInfoOf(ctx, info.buffId);
      if (bi) {
        const rounds = info.buffRounds || Number((bi.desc.match(/(\d+)\s*回合/) ?? [])[1] ?? 2);
        const dur = Math.max(1, rounds);
        const previous = target.buffs.get(info.buffId);
        if (bi.effType === 26 && foeGroup !== selfGroup && !hasType(target, 26))
          attacker.turnConfuseKills = (attacker.turnConfuseKills ?? 0) + 1;
        const stack = [42, 43].includes(bi.effType) ? Math.min(bi.effType === 42 ? 2 : 3, Number(previous?.stack ?? 0) + 1) : 1;
        const autoId = previous?.autoId ?? ++autoIdSeq.v;
        let shieldDelta = 0;
        const appliedBuff = setBattleBuff(ctx, target, info.buffId, { left: dur, src: attacker, stack, autoId, duration: dur, noDamageTraits: !damageTraits, damageTargetCapacity:silkTargetCapacity,
          ...(useAnger && bi.effType === 1 && talents.skillStunEndAngerDown ? { endAngerDown: talents.skillStunEndAngerDown } : {}),
          ...(previous?.shieldLeft !== undefined ? { shieldLeft: previous.shieldLeft } : {}),
          ...(bi.effType === 2 && talents.dotPowerPct ? { value: talents.dotPowerPct } : {}) }, silkTargetCapacity);
        if (useAnger && bi.effType === 6 && talents.skillSilenceAnger) {
          increaseAnger(attacker, talents.skillSilenceAnger);
          pending.push({ order, action: { skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
            skill_id: 0, self_type: 1, self_id: attacker.id, self_group: selfGroup, self_change_effs: [],
            target_id: attacker.id, target_group: selfGroup, target_change_effs: [{ key: EFF_ANGER, val: talents.skillSilenceAnger }] }] },
            autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0,
            casterId: attacker.id, casterGroup: selfGroup, targetId: attacker.id, targetGroup: selfGroup });
        }
        /**
         * ★ 护盾/无敌类增益还要落到单位字段上：
         *   - 无敌（7/13/15）→ `invincible = true`
         *   - 护盾（3/10/19/25）→ 累加 `shield`
         *     19 是「按生命上限百分比」（desc 里写 N% 生命上限），25 是按治疗量。
         */
        if (bi.effType === 7 || bi.effType === 13 || bi.effType === 15) {
          target.invincible = true;
        } else if (SHIELD_TYPES.has(bi.effType)) {
          /** 吸收护盾：19 = 按生命上限百分比；10/25 = 未写百分比时按攻击力的一半 */
          const pct = Number((bi.desc.match(/(\d+)\s*%/) ?? [])[1] ?? 0) / 100;
          const amount =
            bi.effType === 19 && pct > 0
              ? Math.round(target.hp_max * pct)
              : Math.max(1, Math.round(attacker.atk * (pct > 0 ? pct : 0.5)));
          shieldDelta = replaceShield(target, info.buffId, amount);
        }
        // eff_type 3（伤害降低 N%）不需要额外字段，伤害结算时从 buffs 里读
        /**
         * ★ 同时记一条 buff 动作，供战报下发（客户端靠它画 buff 图标/特效）。
         *   `order` 与本次攻击动作**同一个值** —— `skill_action_list` 和
         *   `buff_action_list` 共用 `order` 编号空间（见 docs/re/battle-playback-spec.md）。
         */
        pending.push({
          order,
          autoId,
          buffId: info.buffId,
          stack,
          duration: appliedBuff.duration ?? dur,
          durationLeft: appliedBuff.left,
          casterId: attacker.id,
          casterGroup: selfGroup,
          targetId: target.id,
          targetGroup: foeGroup,
          shieldDelta,
        });
      }
    }
    /**
     * ★★ MIGRATE-1.1：**被攻击者不回怒**（对齐 Python battle.py 修复口径）。
     *   怒气唯一来源是「自己出手普攻 +2」（见上文 attacker 的更新），
     *   受击、被奶、被控一律不加；`hero_stat.add_anger` 与帧自然一致。
     *   旧逻辑（被打 +2）已删除。
     */
    const atticControl=attacker.heroAttic?.control;
    if(atticControl&&useAnger&&damageTraits&&foeGroup!==selfGroup&&isLiving(target,hp)&&!attacker.buffs.has(10701)&&!attacker.buffs.has(1331)&&
      [1,5,6,23,26,38].includes(buffInfoOf(ctx,info.buffId)?.effType??0)&&(!info.requiresBurn||targetBurning||extraStun)){
     if(acceptsBuff)atticIndirect(target,Math.min(before,applied)*atticControl.damage/100);
     else target.atticFragile={pct:Math.max(target.atticFragile?.round===round?target.atticFragile.pct:0,atticControl.fragile),round};
    }
    const extraAngerDown = useAnger && talents.highAngerSkillDown &&
      target.anger - info.targetAngerDown > talents.highAngerSkillDown.above ? talents.highAngerSkillDown.amount : 0;
    const controlAngerDown = useAnger && talents.controlSkillAngerDown && hasType(target, talents.controlSkillAngerDown.type)
      ? talents.controlSkillAngerDown.amount : 0;
    const silkAngerDown = !forced?.noTraits && !forced?.passive && applied + shieldAbsorbed > 0 ?
      (silkTargetCapacity === 1 ? attacker.silk?.singleAngerLoss ?? 0 : 0) + (info.scope === FoeScope.row ? attacker.silk?.rowAngerLoss ?? 0 : 0) : 0;
    const angerDown = Math.min(target.anger, Math.max(lootAnger, angerReductionImmune(ctx, target, attacker) ? 0 :
      info.targetAngerDown + extraAngerDown + abnormalAnger + controlAngerDown + silkAngerDown));
    if (angerDown > 0) {
      target.anger -= angerDown;
      target.angerSpent += angerDown;
      if (!forced?.passive && !lootAnger) target.onAngerLoss?.(angerDown);
    }
    plays.push({
      order: 0,
      /** ★★ 全都用 `sub_order = 1` ⇒ 客户端把它们当**同一帧**处理：一次动画 + 各自飘字 ✓ */
      sub_order: subOrder,
      action_type: 1, // ERoundAtkType.attack
      skill_id: skillId,
      self_type: 1, // ERoundObjType.hero
      self_id: attacker.id,
      self_group: selfGroup,
      /** 自己身上的变化只发一次（谁先 push 谁带上，见上面的 `emittedSelf`） */
      self_change_effs: emittedSelf
        ? []
        : (() => {
            emittedSelf = true;
            return selfEffs;
          })(),
      target_id: target.id,
      target_group: foeGroup,
      /**
       * 伤害用 key=2（普通）/ key=3（暴击）：客户端会按技能帧数分摊成多次飘字。
       * 暴击判定：用 (order*31+目标 pos*7)%10000 做确定性伪随机（服务端无随机源，
       * 这样重放同一场战报结果稳定），暴击率暂用 15%。
       */
      target_change_effs: [
        // Native attack animation consumes yujia before HP; key 44 runs only
        // afterwards, so sending net HP plus key 44 would absorb this hit twice.
        { key: isCrit ? EFF_CRIT : EFF_DMG, val: -(applied - bypassApplied + shieldAbsorbed) },
        // key 5 with a negative value is applied once after the direct animation.
        ...(angerDown > 0 ? [{ key: EFF_ANGER, val: -angerDown }] : []),
        /** MIGRATE-1.1: 受击不再回怒，目标帧只有伤害 */
      ],
    });
    if (!forced?.noTraits && !forced?.passive && foeGroup !== selfGroup && attacker.silk?.dispelInvincibleChance &&
      [...target.buffs.keys()].some(bid => buffInfoOf(ctx,bid)?.effType === 7) &&
      silkProc(attacker, target, 9050030, attacker.silk.dispelInvincibleChance / silkTargetCapacity))
      for (const bid of [...target.buffs.keys()]) if (buffInfoOf(ctx,bid)?.effType === 7) clearBuff(target, bid, foeGroup);
    if (!wasLinked && applied > 0 && !talents.ignoreLinkShare) linkHits.push({ applied,
      reduction: Math.max(talents.linkShareReductionPct, useAnger && targetBurning ? talents.burnSkillLinkShareReductionPct ?? 0 : 0) });
  }

  if(damageTraits&&foeGroup!==selfGroup&&attacker.heroAttic?.output&&totalApplied>0&&picked.length&&
    ![...atticAliveBefore].some(u=>!isLiving(u,hp)))atticIndirect(picked[0],totalApplied*attacker.heroAttic.output/picked.length/100);

  if (useAnger && !forced?.passive && attacker.silk?.revealChance &&
    silkProc(attacker, attacker, 129, attacker.silk.revealChance / silkTargetCapacity)) {
    const hidden = targetTeam.filter(unit => isLiving(unit, hp) && [...unit.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 32));
    const target = hidden[((Math.imul(round, 7919) ^ Math.imul(order, 19349663) ^ Math.imul(attacker.id, 104729)) >>> 0) % hidden.length];
    if (target) for (const [bid] of [...target.buffs]) if (buffInfoOf(ctx, bid)?.effType === 32) clearBuff(target, bid, foeGroup);
  }

  // Resolve all direct hits in this simultaneous skill before link transfers.
  for (const { applied, reduction } of linkHits) {
      const linked = linkedAtStart.filter(({ unit }) => isLiving(unit, hp) && hasType(unit, 24));
      for (const { unit, bid, buff } of linked.filter(({ unit }) => !unit.buffs.has(1331))) {
        const pct = buff.src.talents?.linkSharePct || Number(buffInfoOf(ctx, bid)!.desc.match(/([\d.]+)%/)?.[1] ?? 40);
        const before = hp.get(unit.id) ?? 0;
        const loss = unit.invincible || buff.src.buffs.has(10701) ? 0 : damageLoss(unit, before,
          applied * pct / 100 * (1 - reduction / 100) * Math.max(0,1-(attacker.silk?.shareReductionPct ?? 0)/100) / linked.length * (1 - (unit.silk?.indirectCutPct ?? 0) / 100));
        if (!loss) continue;
        hp.set(unit.id, Math.max(0, before - loss));
        recordDamage(buff.src, unit, loss, buff.noDamageTraits ? 0 : Math.min(before,loss),linked.length);
        pending.push({ order, actionType: 2, hpDelta: -loss, bypassShield: unit.shield, autoId: buff.autoId ?? 0,
          buffId: bid, stack: buff.stack ?? 1, duration: buff.duration ?? buff.left,
          durationLeft: buff.left, casterId: buff.src.id,
          casterGroup: allies.includes(buff.src) ? selfGroup : foeGroup,
          targetId: unit.id, targetGroup: foeGroup });
        if (loss === before) clearDeadState(ctx, unit);
      }
  }

  // These relics extend the skill's status to the opposite row without extending
  // its damage targets. Each additional target has an independent 50% roll.
  if (useAnger && [54, 58, 74, 81].some(g => mazeValue(attacker, g)) && info.buffId > 0 &&
    plays.some(p => p.target_group === foeGroup && p.skill_id === skillId &&
      !(p.target_change_effs as any[]).some(e => e.key === 1))) {
    const extraFront = mazeValue(attacker, 58) > 0;
    for (const target of targets.filter(u => (u.pos <= 3) === extraFront && !picked.includes(u) && isLiving(u, hp))) {
      let seed = Math.imul(round, 0x9e3779b1) ^ Math.imul(order, 0x85ebca6b) ^
        Math.imul(target.id, 0xc2b2ae35) ^ Math.imul(attacker.id, 0x27d4eb2d);
      seed ^= seed >>> 16; seed = Math.imul(seed, 0x85ebca6b); seed ^= seed >>> 13;
      const femaleConfusionBonus = useAnger && damageTraits && genderOf(target)===2 && buffInfoOf(ctx,info.buffId)?.effType===26 ? attacker.silk?.femaleConfusionBonus ?? 0 : 0;
      if (!attemptStatus(ctx, target, info.buffId, attacker, 50+femaleConfusionBonus, (seed >>> 0) % 100)) continue;
      const bi = buffInfoOf(ctx, info.buffId);
      const duration = Math.max(1, info.buffRounds || Number(bi?.desc.match(/(\d+)\s*回合/)?.[1] ?? 2));
      const autoId = target.buffs.get(info.buffId)?.autoId ?? ++autoIdSeq.v;
      const appliedBuff = setBattleBuff(ctx, target, info.buffId, { left: duration, duration, src: attacker, autoId, noDamageTraits: !damageTraits, damageTargetCapacity:silkTargetCapacity,
        ...(bi?.effType === 2 && talents.dotPowerPct ? { value: talents.dotPowerPct } : {}) }, silkTargetCapacity);
      pending.push({ order, autoId, buffId: info.buffId, stack: 1, duration: appliedBuff.duration ?? duration, durationLeft: appliedBuff.left,
        casterId: attacker.id, casterGroup: selfGroup, targetId: target.id, targetGroup: foeGroup });
    }
  }

  // Retaliatory book barriers resolve after this whole hit, including its indirect component.
  if(foeGroup!==selfGroup)for(const target of picked){
    const effect=target.soulBook;
    if(!effect?.hitBarrierChance||!isLiving(target,hp)||target.unyieldActive||target.buffs.has(1331)||
      !plays.some(p=>p.skill_id===skillId&&p.target_id===target.id&&!(p.target_change_effs as any[]).some(e=>e.key===1))||
      !soulBookProc(target,attacker,8101,effect.hitBarrierChance))continue;
    const bid=1001,old=target.buffs.get(bid),autoId=old?.autoId??++autoIdSeq.v;
    target.buffs.set(bid,{left:MAX_ROUND,duration:MAX_ROUND,src:target,autoId,shieldLeft:old?.shieldLeft??0,roundEnd:Number.MAX_SAFE_INTEGER});
    const shieldDelta=replaceShield(target,bid,target.hp_max*(effect.hitBarrier??0)/100,false,true);
    pending.push({order,autoId,buffId:bid,stack:1,duration:MAX_ROUND,durationLeft:MAX_ROUND,
      casterId:target.id,casterGroup:foeGroup,targetId:target.id,targetGroup:foeGroup,shieldDelta});
  }
  if (conditionalDrain > 0 && (hp.get(attacker.id) ?? 0) > 0) {
    const before = hp.get(attacker.id)!;
    const gain = Math.min(attacker.hp_max - before, Math.round(conditionalDrain *
      (1 + (attacker.combatAttrs?.get(84) ?? 0) / 10000) * (1 + (attacker.combatAttrs?.get(85) ?? 0) / 10000)));
    hp.set(attacker.id, before + gain); attacker.healed += gain;
    // The native client merges a skill's plays in reverse order. A self heal in
    // this skill would be applied before its absolute HP cost (key 13), losing
    // the heal. Keep the recovery after the cast and its indirect damage frames.
    if (gain > 0) pending.push({ order, indirect: true, hpDelta: gain,
      autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0,
      casterId: attacker.id, casterGroup: selfGroup, targetId: attacker.id, targetGroup: selfGroup });
  }

  if (useAnger && hitBurningTarget && talents.burnSkillAdjacentCleanse) {
    const effect = talents.burnSkillAdjacentCleanse;
    const row = Math.floor((attacker.pos - 1) / 3); const col = (attacker.pos - 1) % 3;
    for (const unit of allies.filter(u => u !== attacker && isLiving(u, hp) && !u.buffs.has(1331) && u.realm === effect.realm &&
      Math.abs(Math.floor((u.pos - 1) / 3) - row) + Math.abs((u.pos - 1) % 3 - col) === 1))
      for (const bid of [...unit.buffs.keys()]) if (effect.types.includes(buffInfoOf(ctx, bid)?.effType ?? 0)) clearBuff(unit, bid, selfGroup);
  }

  if (info.burnHealPct > 0 && hitBurningTarget) {
    const other = allies.filter(u => u !== attacker && (hp.get(u.id) ?? 0) > 0)
      .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos)[0];
    for (const unit of [attacker, ...(other ? [other] : [])]) {
      const before = hp.get(unit.id) ?? 0;
      if (before <= 0) continue;
      const gain = Math.min(unit.hp_max - before, Math.round(unit.hp_max * info.burnHealPct / 100));
      hp.set(unit.id, before + gain); attacker.healed += gain;
      plays.push({ order: 0, sub_order: 1, action_type: 1, skill_id: skillId,
        self_type: 1, self_id: attacker.id, self_group: selfGroup, self_change_effs: [],
        target_id: unit.id, target_group: selfGroup, target_change_effs: [{ key: EFF_HP, val: gain }] });
      for (const bid of unit.buffs.keys()) if ([2, 8].includes(buffInfoOf(ctx, bid)?.effType ?? 0)) clearBuff(unit, bid, selfGroup);
    }
  }

  // Zhuge Jin's pursuit explicitly preserves his kill-triggered stealth.
  if (!forced?.passive && !(extraNormal && intrinsic.killStealth)) {
    for (const bid of attacker.buffs.keys()) if (buffInfoOf(ctx, bid)?.effType === 32) clearBuff(attacker, bid, selfGroup);
  }
  if (info.stealthChance > 0) {
    const roll = ((Math.imul(round + 1, 7919) ^ Math.imul(attacker.id, 104729)) >>> 0) % 100;
    const countRoll = ((Math.imul(round, 83492791) ^ Math.imul(order, 19349663) ^ Math.imul(attacker.id, 104729)) >>> 0) % 100;
    const pool = allies.filter(u => u !== attacker && isLiving(u, hp) && !u.buffs.has(1331))
      .sort((a, b) => b.atk - a.atk || a.pos - b.pos || a.id - b.id);
    if (roll < (talents.stealthSkillChance || info.stealthChance)) for (const ally of pool.slice(0, countRoll < talents.stealthExtraChance ? 2 : 1)) {
      if(!canApplyStatus(ctx,ally,2401,attacker))continue;
      const dur = info.buffRounds || 1;
      const autoId = ally.buffs.get(2401)?.autoId ?? ++autoIdSeq.v;
      ally.buffs.set(2401, { left: dur, duration: dur, src: attacker, autoId });
      pending.push({ order, autoId, buffId: 2401, stack: 1, duration: dur, durationLeft: dur,
        casterId: attacker.id, casterGroup: selfGroup, targetId: ally.id, targetGroup: selfGroup });
      if(damageTraits&&attacker.silk?.stealthCleanseOthers) for(const bid of [...ally.buffs.keys()])
        if([5,1,6,26,2,8].includes(buffInfoOf(ctx,bid)?.effType ?? 0))clearBuff(ally,bid,selfGroup);
    }
  }

  /**
   * ★ MIGRATE-2.2 吸血 / 伤害后自恢复（对齐 Python `simulate_battle` 口径）：
   *   - 吸血（「其中30%比例会吸收为生命」）：按本次真实伤害总量 × 比例，
   *     「治疗自己」→ 自己；「治疗己方生命最少的其他武将」→ 友方最低血（非自己）
   *   - 自恢复（「并使自己生命恢复30%」，孙坚类）：按自己生命上限 × 百分比
   *   回血帧目标是自己人（target_group = selfGroup），计入 attacker.healed。
   */
  if (totalApplied > 0 && !info.isHeal) {
    let healUnit: BattleUnit | null = null;
    let amount = 0;
    if (info.drainRate > 0) {
      amount = Math.round((totalApplied * info.drainRate) / 10000);
      if (info.drainTarget === 'ally_lowest') {
        const pool = allies
          .filter((u) => u.id !== attacker.id && (hp.get(u.id) ?? u.hp) > 0 && !u.unyieldActive && !u.buffs.has(1331))
          .sort((a, b) => (hp.get(a.id) ?? a.hp) - (hp.get(b.id) ?? b.hp) || a.pos - b.pos || a.id - b.id);
        healUnit = pool[0] ?? null;
      } else {
        healUnit = attacker;
      }
    } else if (info.healTarget === 'self' && info.healRate > 0) {
      amount = Math.round((attacker.hp_max * info.healRate) / 10000);
      healUnit = attacker;
    }
    const drainAllies = info.drainTarget === 'ally_lowest' && useAnger && talents.skillDrainCount > 1
      ? allies.filter(u => u !== attacker && isLiving(u, hp) && !u.unyieldActive && !u.buffs.has(1331))
        .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos || a.id - b.id)
        .slice(0, talents.skillDrainCount) : [];
    const healRecipients = new Set([...(healUnit ? [healUnit] : []), ...drainAllies,
      ...(useAnger && mazeValue(attacker, 62) && info.drainRate > 0 && isLiving(attacker, hp) ? [attacker] : [])]);
    // Death skills can heal living allies, but ordinary recovery cannot revive a corpse.
    for (const healUnit of healRecipients) if ((hp.get(healUnit.id) ?? healUnit.hp) > 0 && !healUnit.unyieldActive && !healUnit.buffs.has(1331) && amount > 0) {
      const hb = hp.get(healUnit.id) ?? healUnit.hp;
      const gained = Math.max(0, Math.min(healingAmount(attacker, healUnit, amount, useAnger), healUnit.hp_max - hb));
      if (useAnger && talents.drainControlShield && healUnit !== attacker) controlShield(healUnit);
      if (gained > 0) {
        hp.set(healUnit.id, hb + gained);
        attacker.healed += gained;
        plays.push({
          order: 0,
          sub_order: subOrder,
          action_type: 1,
          skill_id: skillId,
          self_type: 1,
          self_id: attacker.id,
          self_group: selfGroup,
          self_change_effs: emittedSelf
            ? []
            : (() => {
                emittedSelf = true;
                return selfEffs;
              })(),
          target_id: healUnit.id,
          target_group: selfGroup,
          target_change_effs: [{ key: EFF_HP, val: gained }],
        });
      }
    }
  }

  if (!useAnger && talents.normalCutUpPct && talents.normalDamageUp) {
    const bid = 310; const old = attacker.buffs.get(bid); const duration = talents.normalDamageUp.rounds;
    const autoId = old?.autoId ?? ++autoIdSeq.v;
    attacker.buffs.set(bid, { left: duration, duration, src: attacker, autoId,
      value: (old?.value ?? 0) + talents.normalCutUpPct });
    pending.push({ order, autoId, buffId: bid, stack: 1, duration, durationLeft: duration,
      casterId: attacker.id, casterGroup: selfGroup, targetId: attacker.id, targetGroup: selfGroup });
  }

  /**
   * ★ MIGRATE-2.2 自我增伤增益（「并使自己伤害提升10%，持续7回合，可叠加」）：
   *   挂在**攻击者自己**身上（eff_type 16），数值存 buff 实例 `value`，
   *   下次出手由 `calcDamage` 的 `dmgUpPctOf` 加成。可叠加的叠加数值并刷新回合。
   */
  if (info.selfDmgUp) {
    const bid = dmgUpBuffId(ctx);
    if (bid > 0) {
      const up = info.selfDmgUp;
      const exist = attacker.buffs.get(bid);
      const autoId = exist?.autoId ?? ++autoIdSeq.v;
      if (exist && up.stackable) {
        exist.value = (exist.value ?? 0) + up.pct;
        exist.left = Math.max(exist.left, up.rounds);
        exist.autoId = autoId;
        exist.duration = exist.left;
      } else {
        attacker.buffs.set(bid, { left: up.rounds, src: attacker, value: up.pct, autoId, duration: up.rounds });
      }
      pending.push({
        order,
        autoId,
        buffId: bid,
        stack: 1,
        duration: up.rounds,
        durationLeft: up.rounds,
        casterId: attacker.id,
        casterGroup: selfGroup,
        targetId: attacker.id,
        targetGroup: selfGroup,
      });
    }
  }

  // 免伤护盾属于施法者一方；不是被攻击目标的负面效果，也不增加吸收盾血量。
  if (info.allyDmgCut) {
    const cut = info.allyDmgCut;
    const sheet = ctx.world.deps.data.sheet<Record<string, Record<string, unknown>>>('skill_buff_data', 'buffData');
    const match = Object.entries(sheet).find(([, b]) => Number(b.eff_type) === 3 &&
      Number((String(b.desc).match(/([\d.]+)\s*%/) ?? [])[1]) === cut.pct &&
      Number((String(b.desc).match(/(\d+)\s*回合/) ?? [])[1]) === cut.rounds);
    {
      const bid = Number(match?.[0] ?? 301);
      const recipients = (cut.target === 'self' ? [attacker] : allies.filter(u => cut.target === 'all' || u.pos <= 3)).filter(u => isLiving(u,hp)&&!u.buffs.has(1331));
      const extraCut = useAnger && !forced?.noTraits && !forced?.passive ? (attacker.silk?.shieldCutBonusPct ?? 0)/Math.max(1,recipients.length) : 0;
      for (const recipient of recipients) {
        const autoId = recipient.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
        setBattleBuff(ctx,recipient,bid,{left:cut.rounds,src:attacker,value:cut.pct+extraCut,autoId,duration:cut.rounds,noDamageTraits:!damageTraits});
        pending.push({ order, autoId, buffId: bid, stack: 1, duration: cut.rounds,
          durationLeft: cut.rounds, casterId: attacker.id, casterGroup: selfGroup,
          targetId: recipient.id, targetGroup: selfGroup });
      }
    }
  }

  /**
   * ★ 队友加怒的帧（挂在攻击帧之后，目标是自己人；见上面 `teamAngerEffs` 的注释）。
   *
   * ⚠️ 这里也要带 `self_change_effs` —— 之前只在攻击帧上挂（`plays.length === 0`），
   *    如果这次出手**没有任何攻击帧**（目标都死了 / 只加怒），攻击者自己的
   *    加怒帧或怒气技扣怒帧（`key=9`）就会**整条丢失**：
   *    客户端看不到怒气变化，`hero_stat` 与帧也对不上（`battleStatTest` 抓到的 21 处不一致，
   *    包括"统计比帧多"或"花了怒却没有扣怒帧"）。
   */
  for (const e of teamAngerEffs) {
    plays.push({
      order: 0,
      sub_order: subOrder,
      action_type: 1,
      skill_id: skillId,
      self_type: 1,
      self_id: attacker.id,
      self_group: selfGroup,
      self_change_effs: emittedSelf
        ? []
        : (() => {
            emittedSelf = true;
            return selfEffs;
          })(),
      target_id: e.id,
      target_group: e.group,
      target_change_effs: [{ key: EFF_ANGER, val: e.val }],
    });
  }

  /**
   * ★★ **兜底：`selfEffs` 必须发出去**（2026-10-05 修）。
   *
   * `selfEffs` 挂在 `plays.length === 0` 的那一帧上；但**怒气技**（`key=9` 扣4）
   * 和「自己加怒」（`key=4`）都只在 `selfEffs` 里 —— 如果攻击者那一手**没能造成
   * 任何伤害帧**（目标被别的队友先打死 / 招募目标为空 / 目标是友军且没走治疗分支），
   * 这条帧就永远不会被 push ⇒ 客户端看不到怒气变化，
   * 而服务端已经改了怒气（`hero_stat.add_anger/dec_anger` 与帧对不上）。
   * 必须保证数值变化与客户端接收的效果帧一致。
   */
  /** 前面帧（攻击帧/队友帧）已经发过就跳过；否则补一帧把自己的变化送出去 */
  if (selfEffs.length > 0 && !emittedSelf) {
    emittedSelf = true;
    plays.push({
      order: 0,
      sub_order: subOrder,
      action_type: 1,
      skill_id: 0,
      self_type: 1,
      self_id: attacker.id,
      self_group: selfGroup,
      self_change_effs: selfEffs,
      target_id: attacker.id,
      target_group: selfGroup,
      target_change_effs: [],
    });
  }

  if (plays.length === 0) {
    plays.push({
      order: 0,
      sub_order: subOrder,
      action_type: 1,
      skill_id: skillId,
      self_type: 1,
      self_id: attacker.id,
      self_group: selfGroup,
      self_change_effs: selfEffs,
      target_id: picked[0]?.id ?? 0,
      target_group: foeGroup,
      target_change_effs: [],
    });
  }

  if (overflowDamage > 0 && talents.overflow) {
    const effect = talents.overflow;
    const candidates = (effect.target === 'castLowestHp' ? picked : targets).filter(u => isLiving(u, hp) &&
      (effect.target !== 'linkedLowestPct' || [...u.buffs.keys()].some(bid => [24, 31].includes(buffInfoOf(ctx, bid)?.effType ?? 0))));
    candidates.sort((a, b) => (effect.target === 'highestHp' ? (hp.get(b.id) ?? 0) - (hp.get(a.id) ?? 0)
      : effect.target === 'castLowestHp' ? (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0)
      : (hp.get(a.id) ?? 0) / a.hp_max - (hp.get(b.id) ?? 0) / b.hp_max) || a.pos - b.pos || a.id - b.id);
    const target = candidates[0];
    const amount = Math.round(overflowDamage * effect.pct / 100);
    if (target && amount > 0) {
      if (effect.indirect) {
        const before = hp.get(target.id) ?? 0;
        const shield = target.shield;
        const loss = damageLoss(target, before, target.invincible || attacker.buffs.has(10701) ? 0 : amount * (1 - (target.silk?.indirectCutPct ?? 0) / 100));
        hp.set(target.id, Math.max(0, before - loss)); recordDamage(attacker, target, loss, damageTraits ? Math.min(before,loss) : 0,silkTargetCapacity);
        if (loss) pending.push({ order, indirect: true, hpDelta: -loss, bypassShield: shield,
          autoId: 0, buffId: 0, stack: 1, duration: 0, durationLeft: 0,
          casterId: attacker.id, casterGroup: selfGroup, targetId: target.id, targetGroup: foeGroup });
        if (loss && loss >= before) clearDeadState(ctx, target);
      } else {
        const kills = attacker.lastActionKills ?? 0; const burningKills = attacker.lastBurningKills ?? 0;
        const extraPending: PendingBuff[] = [];
        const action = buildAction(ctx, attacker, [target], allies, selfGroup, foeGroup, order, hp,
          extraPending, autoIdSeq, battleCfg, round, false, reactions,
          { kind: 'skill', noTraits: true, noAnger: true, passive: true, fixedDamage: amount, targetTeam,
            info: { ...defaultSkillInfo(), scope: FoeScope.all, isMagic: info.isMagic } });
        attacker.lastActionKills = kills + (attacker.lastActionKills ?? 0);
        attacker.lastBurningKills = burningKills + (attacker.lastBurningKills ?? 0);
        if (action) pending.push({ order, action, autoId: 0, buffId: 0, stack: 1, duration: 0,
          durationLeft: 0, casterId: attacker.id, casterGroup: selfGroup, targetId: target.id, targetGroup: foeGroup });
        pending.push(...extraPending);
      }
    }
  }
  return { order, skill_play_list: plays, soulBookTargets, ...(silkLootedAnger ? { silkLootedAnger } : {}),
    ...(useAnger&&damageTraits ? {silkSkillSelection:{count:picked.length,female:picked.some(u=>genderOf(u)===2)}} : {}),
    ...(silkSkillAngerTargets.size ? { silkSkillAngerTargets:[...silkSkillAngerTargets] } : {}) };
}
/**
 * 我方单位：取阵型里的武将，**可选追加一个助战武将**。
 *
 * ★★ `assist`（2026-10-05 新增）：守卫荆州 / 单骑救主 / 远征的「助战」
 * （`S11031/S11033` 里的 `assist_role_id/assist_pos`）。本服没有好友/跨服，
 * 具体借哪个武将来自 `help` 模块存档里选中的那个（`modules/help.ts`）。
 * 追加规则：不在阵型里、站位优先用 `assist.pos`、被占了找空位、满 6 个则不追加。
 */
export function ourUnits(
  ctx: GameContext,
  player: Player,
  assist?: { heroId?: number; pos?: number },
  formationSign = 1,
  positions?: Record<string, number>,
  extraHeroes: HeroEntity[] = []
): BattleUnit[] {
  const data = ctx.world.deps.data;
  const roster = [...getHeroes(player).heroes, ...extraHeroes];
  const pos = positions ?? getFormationFor(player, formationSign);
  const onField = new Set(Object.values(pos).map(Number));
  // Legacy or bypassed teams cannot fight a reciprocal pair together, including local assists.
  if(heroLinkConflict(data,player,[...onField,...(assist?.heroId?[assist.heroId]:[])]))return [];
  const teamAura = teamTalentAuraOf(data, roster.filter(h => onField.has(h.id)).map(h => dgnEffectiveHero(data, player, h)));
  const out: BattleUnit[] = [];
  /**
   * ★ 称号属性加成（`designation_data.attr`，例如「十大战力」攻击+200/生命+2000）。
   *   属性 id 与武将属性一致：11=生命 13=攻击 29=防御。
   */
  const titleBonus = titleAttrBonus(player, data);
  /**
   * ★★ **VIP 官职加成**（`vip_data#1[任务等级].attr`）。
   *
   * 2026-10-03 补：`recharge.ts` 的注释一直写着"由 `vipAttrBonus` 汇总"，但那个函数
   * **根本不存在** ⇒ 玩家升了官职（"获得官职[令史] 全体攻击+180 全体生命+1800"）
   * 属性一分没加（用户实测："实际上的增益也没有"）。
   * 现在和称号走同一条加法 ✓。
   */
  const vipBonus = vipAchAttr(player, data);
  const tHp = (titleBonus.get(11) ?? 0) + (vipBonus.get(11) ?? 0);
  const tAtk = (titleBonus.get(13) ?? 0) + (vipBonus.get(13) ?? 0);
  const tDef = (titleBonus.get(29) ?? 0) + (vipBonus.get(29) ?? 0);
  /**
   * ★★★ 国家队加成（halo = 阵法）—— **全体上阵武将吃同一条**。
   *
   * 配置 `hero_data#halo` 的 `desc` 原文：「上阵同国家的 3 名武将，**全体上阵武将**可获得
   * 强大的属性加成：」；`buff_desc` 给的是百分比（如「生命+12%   攻击+8%」）。
   * 客户端只用它画阵法图标/名字（`EmbattleCtrl.getMatrixHaloType` → `gMatDt`），
   * **百分比本身是服务端施加的** ⇒ 这里和 `hero.ts:attrList()` 用同一个 `currentHalo()`，
   * 保证「武将面板 / 战力 / 战斗」三处一致。
   */
  const formationHalo = currentHalo(player, data, pos, extraHeroes);
  const guildPer = guildSkillPer(player, data);
  const halo = {
    hpPer: (formationHalo?.hpPer ?? 0) + guildPer.hpPer,
    dmgPer: (formationHalo?.dmgPer ?? 0) + guildPer.dmgPer,
    dmgReducePer: formationHalo?.dmgReducePer ?? 0,
  };
  const teamFlat = mergeFlat(artifactAttrOf(data, player), guildActiveLevelAttr(player, data), horseHandbookOf(data, player).flat, runeHandbookOf(data, player).flat, soulBookFlat(data, player));
  /** halo 的「伤害减免+5%/10%」不进战力，只在战斗结算里生效 */
  const haloDmgCut = Math.min(0.9, Math.max(0, (halo?.dmgReducePer ?? 0) / 1e4));
  /** 已占用的站位（保证同侧不重复，见下面 pos 的注释） */
  const usedSlots = new Set<number>();
  /**
   * ★★ **造一个我方单位**（上阵武将 / **助战武将** 共用）—— 2026-10-05 抽成函数：
   *   助战要往我方队伍里**追加**一个单位，原来这段内联在阵型循环里，
   *   复制一份必然出现"两套口径"（这个项目已经踩过好几次）。
   */
  const buildUnit = (hero: HeroEntity, slot: number): BattleUnit => {
    const dragonStatus = dgnMembership(data, player, hero.id).slot > 0 ? 1 : 0;
    hero = dgnEffectiveHero(data, player, hero);
    const base = (data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id) ?? {}) as Record<string, unknown>;
    const lev = Math.max(1, toNum(hero.lev));
    const star = Math.max(1, toNum(hero.star));
    /**
     * ★★★ **战斗属性 = 客户端公式（`gHAttrSum`），与战力（fc）同一套**（2026-10-04 修）。
     *
     * 改之前这里是自己编的经验公式
     * `base × (1+(lev-1)×0.08) × (1+(star-1)×0.15)`，它**完全不含**：
     *   - `hero_data#lev[10000*career+lev]`（等级累计表，100 级攻击 4074，是主项）
     *   - `careerstage` / `careerstar`（升阶/升星给的属性，用户点名要算的）
     *   - 装备 `eqm_list`（穿上装备战斗中没变化）
     *   - `careerstar` 自带的 `hp/dmg` 万分比放大（6 星 +30%）
     *   - 国家队 halo
     * ⇒ 战斗侧与战力侧是**两套数**（用户实测：战力很低却越级碾压）。
     *
     * 现在直接调 `heroAttrs()` —— 与 `hero.ts:attrList()` / `role.ts:computeFightCapacity()`
     * 同一个函数，`fc` 从此等于真实战斗强度。
     */
    const attrs = heroAttrs(data, {
      ...hero, halo, teamAura, attic_attrs:atticAttributes(data,player,Number(base.career??0),true), animal_soul_attack_per: animalSoulAttack(data, player),
      extraFlat: mergeFlat(teamFlat, tacticsAttrOf(player, data, hero.id)),
    }, base);
    /** 三围取值（配置缺行时的兜底与旧实现一致，保证极端存档不会 0 血 0 攻） */
    const hpMax = attrOr(attrs, 11, 1600) + tHp;
    const atk = attrOr(attrs, 13, 240) + tAtk;
    const defTotal = attrOr(attrs, 29, 80) + tDef;
    const normalSkill = skillOf(base, 'normal_skill');
    const angerSkill = skillOf(base, 'anger_skill');
    /** Use the same initial-anger talent as the hero attributes panel. */
    const initialAnger = ANGER_INIT_BEFORE_BREAK + Math.max(0, Math.trunc(attrs.get(83) ?? 0));
    return {
      id: hero.id,
      dragon_vein_status: dragonStatus,
      base_id: hero.base_id,
      name: String(base.name ?? `武将${hero.base_id}`),
      lev,
      star,
      /**
       * ★★ `pos` 必须 ∈ 1..6 且**同侧不重复**，否则会卡死客户端！
       *   客户端站位由 `pos - 1` 直接当下标（偏移 4777400）：
       *   - `pos-1 > 5` → `m_selfPosGroup[pos-1]` 为 undefined → 读 `o.x` 抛异常
       *   - 同侧 `pos` 重复 → `m_atkActorGroup[pos]` 后写覆盖 → 另一个武将从 `getHeroById`
       *     查不到 → 那一帧 `i = none` → **之后没人再调 `executeRemainFrames`，整场卡死**
       *   （存档里的站位是玩家/客户端写的，可能越界或重复，所以这里强制规整）
       */
      pos: slot,
      /** 速度属性缺失时按客户端默认值 100，保证排序始终确定。 */
      speed: attrOr(attrs, 33, 100),
      anger: initialAnger,
      hp: hpMax,
      hp_max: hpMax,
      /**
       * ★ `hp_def` 在客户端里是**御甲（护盾）**，不是防御力
       *   （fightPlayerAppear 里 `updateFightAttri("yujia", l.hp_def)`，
       *     skillCutHp 会先扣御甲再扣血）。
       *   御甲是「神兵 100 级」之后才有的系统，新手期一律 0 —— 否则等于白送一层盾，
       *   而且服务端算伤害时再扣一次，玩家实际承受的等效血量翻倍。
       *   真正的防御属性是 attr.29（见下面 calcDamage 的处理）。
       */
      hp_def: 0,
      atk,
      def: defTotal,
      /** ★★ MIGRATE-1.2 双防分离：法术防御 = attr 30（等级表与 heroBase 都有），缺省兜底 = 物理防御 */
      spellDef: attrOr(attrs, 30, defTotal),
      /** ★ 暴击/抗暴：attr 77/78（万分比）。基础表没有这两项，-extra 来源（英魂 soul_str 等）有就生效 */
      critRateBonus: Math.round(attrs.get(77) ?? 0),
      antiCritBonus: Math.max(0, Math.round(attrs.get(78) ?? 0)),
      dealt: 0,
      healed: 0,
      angerAdded: 0,
      angerSpent: 0,
      stunCount: 0,
      palsyCount: 0,
      silenceCount: 0,
      buffs: new Map(),
      skipTurns: 0,
      controlled: false,
      shield: 0,
      openingShieldPct: hero.weapon_list.some(w =>
        w.base_id === Number(data.record<any>('hero_weapon_data', 'base_info', hero.base_id)?.weapon_id) &&
        Number(w.lev) >= 100) ? 20 : 0,
      invincible: false,
      /** ★ 国家队 halo 的「伤害减免+5%/10%」（只影响战斗，不进战力） */
      dmgCut: haloDmgCut,
      sworn: 0,
      realm: toNum(base.realm),
      skin_id: 0,
      wake_lev: Math.max(0, Number(hero.wake_lev ?? 0)),
      soul_id: Number((hero as any).animal_soul_id) || 0,
      normal_skill: normalSkill,
      anger_skill: angerSkill,
      talents: battleTalentsOf(data, { ...hero, tactics_list: tacticsListOf(player, hero) }),
      soulBook: soulBookEffectsOf(data, player),
      runeCombat: runeCombatOf(data, hero),
      heroMethod: heroMethodEffects(data, player),
      heroAttic: atticEffects(data,player,Number(base.career??0)),
      silk: silkEffectsOf(data, hero.jinnang_list, hero.base_id, hero.lev),
      combatAttrs: attrs,
      normal_info: skillInfoOf(ctx, normalSkill),
      anger_info: skillInfoOf(ctx, angerSkill),
    };
  };

  for (const [posStr, heroId] of Object.entries(pos)) {
    const hero = roster.find(h => h.id === toNum(heroId));
    if (!hero) continue;
    /** 规整站位：优先用存档里的（1..6），被占了就找下一个空位 */
    let slot = toNum(posStr);
    if (!Number.isFinite(slot) || slot < 1 || slot > 6 || usedSlots.has(slot)) {
      slot = 1;
      while (usedSlots.has(slot) && slot <= 6) slot++;
      if (slot > 6) continue; // 6 个位置都满了，忽略多出来的
    }
    usedSlots.add(slot);
    out.push(buildUnit(hero, slot));
  }
  /**
   * ★★ **助战武将追加进我方队伍**（2026-10-05）——
   * `S11031 {assist_role_id, assist_pos, buff_id}` / `S11033 {assist_role_id, assist_pos}`。
   * 本服的 `assist_role_id` 只会是玩家自己的 rid，具体武将见 `modules/help.ts` 的存档。
   */
  if (assist && Number(assist.heroId) > 0 && !out.some((u) => Number(u.id) === Number(assist.heroId))) {
    const helper = findHero(player, Number(assist.heroId));
    if (helper) {
      let slot = toNum(assist.pos);
      if (!Number.isFinite(slot) || slot < 1 || slot > 6 || usedSlots.has(slot)) {
        slot = 1;
        while (usedSlots.has(slot) && slot <= 6) slot++;
      }
      if (slot <= 6) {
        usedSlots.add(slot);
        out.push(buildUnit(helper, slot));
      }
    }
  }
  // 阵型为空时兜底放一个武将，避免战报没有我方单位
  if (out.length === 0 && positions === undefined) {
    const first = getHeroes(player).heroes[0];
    if (first) out.push(buildUnit(first, 1));
  }
  return out.sort((a, b) => a.pos - b.pos);
}

/* ------------------------------------------------------------------ */
/* ★★★ 新手保护（MIGRATE-1.3）：Python 真实数值 + TypeScript 收敛保护         */
/* ------------------------------------------------------------------ */

/**
 * 我方队伍摘要 —— 新手保护判断与收敛上限的**全部基准**。
 *
 * `makeBattleRecord` 从玩家上阵阵容算出；离线测试可以手工构造。
 * 任何一项为 0 表示「不可评估」，对应条件**不触发**、对应上限**不生效**
 * （这保证老调用方（扫荡等只传 ourCount 的）行为完全不变）。
 */
export interface NewbieProfile {
  /** 我方上阵人数 */
  count: number;
  /** 我方总血量（hp_max 之和） */
  hpTotal: number;
  /** 我方平均攻击 */
  atkAvg: number;
  /** 我方队伍平均等级（0 = 不可评估，等级条件不触发） */
  level: number;
  /** 我方总战力（0 = 不可评估，战力条件不触发） */
  power: number;
  /** 无我方信息时的兜底敌人数量（老 `enemyUnits` 的 `count` 参数，默认 5） */
  defaultCount?: number;
}

/**
 * 新手保护默认值 —— 与 `ServerConfig.newbieProtection` 的缺省一致。
 * 运行时**以 `ctx.world.deps.config.newbieProtection` 为准**（config.json / GM 指令可改），
 * 这里只作为缺省兑底（离线测试没传 config 时也能跑）。
 */
export const DEFAULT_NEWBIE_PROTECTION: NewbieProtectionConfig = {
  enabled: true,
  maxStageId: 100,
  maxPlayerLevel: 10,
  maxPlayerPower: 50000,
  hpRatio: 0.35,
  atkRatio: 0.08,
  defRatio: 0.6,
};

/** 读生效中的新手保护配置（config.json 的 `newbieProtection` 覆盖缺省值） */
export function newbieProtectionOf(ctx: GameContext): NewbieProtectionConfig {
  const over = (
    ctx.world?.deps as { config?: { newbieProtection?: Partial<NewbieProtectionConfig> } } | undefined
  )?.config?.newbieProtection;
  return { ...DEFAULT_NEWBIE_PROTECTION, ...over };
}

/**
 * 判断本场是否启用新手保护（满足**任一**条件即启用，全部可在 config.json 配置）：
 *
 *   ① 关卡号在 `maxStageId` 内（前 N 关；`stageId < 1` 表示本场无关卡号——副本等，跳过此条件）
 *   ② 我方队伍平均等级 < `maxPlayerLevel`
 *   ③ 我方总战力 < `maxPlayerPower`
 *
 * 总开关 `enabled = false` 时恒 false ⇒ **完全使用配置表真实数值**（Python 的正确做法）。
 */
export function shouldApplyNewbieProtection(
  ctx: GameContext,
  stageId: number,
  profile: NewbieProfile
): boolean {
  const cfg = newbieProtectionOf(ctx);
  if (!cfg.enabled) return false;
  if (stageId >= 1 && stageId <= cfg.maxStageId) return true;
  if (profile.level > 0 && profile.level < cfg.maxPlayerLevel) return true;
  if (profile.power > 0 && profile.power < cfg.maxPlayerPower) return true;
  return false;
}

/**
 * 应用新手保护收敛（TypeScript 的保护机制，系数来自配置）。
 *
 * ```
 * 每敌血量 ≤ 我方总血量 × hpRatio × 人数/(人数+1)
 * 每敌攻击 ≤ 我方总血量 × atkRatio × 人数/(人数+1)
 * 每敌防御 ≤ 我方平均攻击 × defRatio
 * ```
 *
 * ★ 全部是 `min(真实值, 上限)`：
 *   - 真实值对怪等级单调不降、上限在同一场里是常数 ⇒ 收敛后**依然单调不降**，
 *     「600 级怪比 100 级怪弱」在数学上不可能（见 `enemyUnitsFromBriefs` 长注释）。
 *   - 上限是我方强度的函数 ⇒ 玩家变强后上限自动抬高、超过真实值时就是 no-op，
 *     等价于「只用配置表真实数值」。
 *   - `hpTotal/atkAvg` 为 0（老调用方没传）时对应上限不生效，行为与改动前一致。
 */
export function applyNewbieProtection(
  stats: { hp: number; atk: number; def: number },
  profile: NewbieProfile,
  cfg: NewbieProtectionConfig = DEFAULT_NEWBIE_PROTECTION
): { hp: number; atk: number; def: number } {
  const n = Math.max(1, profile.count);
  const scale = n / (n + 1);
  const hpCap = profile.hpTotal > 0 ? Math.max(1, Math.round(profile.hpTotal * cfg.hpRatio * scale)) : 0;
  const atkCap = profile.hpTotal > 0 ? Math.max(1, Math.round(profile.hpTotal * cfg.atkRatio * scale)) : 0;
  const defCap = profile.atkAvg > 0 ? Math.max(1, Math.round(profile.atkAvg * cfg.defRatio)) : 0;
  return {
    hp: hpCap > 0 ? Math.min(stats.hp, hpCap) : stats.hp,
    atk: atkCap > 0 ? Math.min(stats.atk, atkCap) : stats.atk,
    def: defCap > 0 ? Math.min(stats.def, defCap) : stats.def,
  };
}

/**
 * ★★★ 敌方单位：**用关卡表里的真实配置**（融合版入口，MIGRATE-1.3）。
 *
 *   main_guard_data.stageData[stageId]:
 *     mon_warehouse  "205010;205030;205050;..."  敌方武将 base_id（存在 hero_data.heroBase 里，有模型）
 *     monster_count  "2:20;4:20;5:40;6:20"       位置:数量
 *     mon_dmg        2600                        怪物攻击力
 *     city_mon       "2#405040;4#304020;..."     攻城怪物
 *
 * ★ 之前我自己编了 base_id（100200 之类），配置表里不存在 -> 客户端找不到模型 -> 敌方隐形。
 *
 * ## 融合策略（Python 真实数值 + TypeScript 新手保护）
 *
 *   ① **默认配置表真实数值**（Python 的正确做法）：
 *      - 超出新手曲线窗口（`NEWBIE_CURVE_MAX` 关）后，血/攻/防取
 *        「配置曲线」与「heroAttrs(怪自己的等级)」的**较大值** —— 配置说它多强它就多强。
 *   ② **新手期可选保护**（TypeScript 的收敛机制）：
 *      - `shouldApplyNewbieProtection()` 为 true 时（前 maxStageId 关 / 队伍均级低 /
 *        总战力低，全部可配），对最终数值套 `applyNewbieProtection()` 的 `min` 上限。
 *   ③ 收敛用 `min` 保证**单调不降**，修复了 Python 审计报告 CRITICAL-2 的「低伤害秒杀」
 *      （旧收敛把敌方血量压到我方总量的 ~5%/人：1 个 20 级武将面对 6160 血的怪只遇到 601 血）。
 */
export function generateEnemyUnits(
  ctx: GameContext,
  stageId: number,
  profile: NewbieProfile
): BattleUnit[] {
  const data = ctx.world.deps.data;
  /**
   * ★★★ MIGRATE-1.3：新手保护开关与判断（config.json `newbieProtection` 可配）。
   * `newbie` 为 true 时，下面算出的**配置表真实数值**会被 `applyNewbieProtection()`
   * 的 `min` 上限封顶；false（或老调用方没传我方信息）⇒ 完全真实数值。
   */
  const npCfg = newbieProtectionOf(ctx);
  const newbie = shouldApplyNewbieProtection(ctx, stageId, profile);
  const count = Math.max(1, Math.round(profile.defaultCount ?? 5));
  const ourCount = Math.max(0, Math.round(profile.count));
  const ourHpTotal = Math.max(0, Math.round(profile.hpTotal));
  const stage = (data.record<Record<string, unknown>>('main_guard_data', 'stageData', stageId) ?? {}) as Record<string, unknown>;

  /** 解析 "a;b;c" 形式的 base_id 列表 */
  const parseIds = (raw: unknown): number[] =>
    String(raw ?? '')
      .split(';')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n) && n > 0);

  /**
   * ★★★ **怪物用关卡配置里"设计好的那一队"**（`city_mon`），不是 `mon_warehouse` 那个大池子。
   *
   * 用户反馈：「主线六百关对面的怪是你自己编的，你从文件里找到 1-600 关怪物的数据吗」——
   * 找得到，就是这里。客户端自己也是这么读的（`main.min_e2686cb9.js`）：
   * ```js
   * getStageBossMonster(t) {                       // ★ 每格 BOSS 怪 = 位置 → hero base_id
   *   var i = e.city_mon, s = i.split(';');        //   "1#404020;2#105060;3#404020;4#301010;…"
   *   for (…) { var a = s[n].split('#'); r[a[0]] = a[1] }
   * }
   * getStageMonsterGroup(t) { return e.mon_warehouse.split(';') }      // 备用怪池（挂机刷怪用）
   * getStageMonsCountGroup(t){ return e.monster_count.split(';') }     // "2:20;4:20;…" 每格数量
   * getMonsterAtkValue(t)   { return Math.floor(e.mon_dmg * (95..105)/100) }   // ★ 怪物攻击
   * ```
   * 所以：**`city_mon` 优先**（第 1~600 关每关 6 个位置都是配置表里写死的人），
   * `mon_warehouse` 只作为兜底（老配置缺 `city_mon` 时）。
   */
  const cityMon: { pos: number; baseId: number }[] = [];
  for (const seg of String(stage.city_mon ?? '').split(';')) {
    const [p, b] = seg.split('#');
    const pos = parseInt(p ?? '', 10);
    const baseId = parseInt(b ?? '', 10);
    if (Number.isFinite(pos) && Number.isFinite(baseId) && baseId > 0) cityMon.push({ pos, baseId });
  }
  cityMon.sort((a, b) => a.pos - b.pos);
  const monIds = cityMon.length > 0 ? cityMon.map((x) => x.baseId) : parseIds(stage.mon_warehouse);
  const ids = monIds;
  /** `city_mon` 的站位也要照搬（客户端按 `pos` 摆位，位置不同"谁站前排"就不一样） */
  const posOf = (i: number): number => cityMon[i]?.pos ?? i + 1;

  /** 怪物数量配置 "2:20;4:20" -> 取冒号后的数作为该位的血量倍率参考 */
  const countMap = new Map<number, number>();
  for (const seg of String(stage.monster_count ?? '').split(';')) {
    const [p, c] = seg.split(':').map((x) => parseInt(x, 10));
    if (Number.isFinite(p) && Number.isFinite(c)) countMap.set(p, c);
  }

  const monDmg = Math.max(100, toNum(stage.mon_dmg) || 1000);
  const out: BattleUnit[] = [];
  /**
   * ★★★ **新手期敌人血量按「我方队伍总血量」缩放**（2026-10 修）
   *
   * 用户反馈：「你的新手关设置的太难了 新玩家只有一个曹休打不过他们」
   *
   * ## 为什么必须按我方缩放，而不是按怪的 base 属性
   *
   * 敌人血量原来取的是**怪自己的 `heroBase.attr.11`**（如赵云 3000×1.03=3090），
   * 这跟**玩家强度完全无关**。新号只有 1 个 1 级曹休（血 1600、攻 240）：
   *
   * ```
   * 每回合伤害 = (240 − 20×0.5) × 0.45 ≈ 103
   * 打死 3090 血要 30 回合 > MAX_ROUND(20)  ⇒ 必败
   * ```
   * 实测：把血量砍到 45% 后**第 1 关能赢（18 回合）**，但第 2 关又超时
   * —— 因为敌人血量是绝对值，而玩家没变强。
   *
   * ## 规则
   *
   * 前 `NEWBIE_STAGE_MAX` 关：**每个敌人血量 ≤ 我方总血量的 35%**
   * （我方 1 人 1600 血 → 每敌 560；1v2 共 1120，
   *  20 回合内 103×20 = 2060 伤害 ⇒ 稳赢且不至于秒杀）。
   * 之后的关卡恢复原曲线。**没传 `ourHpTotal`（扫荡等）时走原逻辑。**
   */
  /**
   * ★ 新手**曲线窗口**：前 15 关的血量/攻击用配置曲线原值（mon_dmg 体系），
   *   窗口外取「曲线 / heroAttrs 等级表」较大值 —— 这是「配置表真实数值」本身，
   *   **不再承担保护职责**；保护收敛统一由下面的 `applyNewbieProtection()` 按
   *   config.json 的 `newbieProtection`（默认前 maxStageId=100 关 / 均级 <10 / 战力 <5万）执行。
   *   （原 `NEWBIE_STAGE_MAX` 硬编码「前 15 关收敛」的旧机制已并入保护开关。）
   */
  const NEWBIE_CURVE_MAX = 15;
  // Only the configured newcomer protection may reduce a stage team.
  // Otherwise preserve every city_mon entry, duplicate hero and position.
  const configuredCount = cityMon.length > 0 ? cityMon.length : count;
  const capped = newbie && ourCount > 0 ? Math.min(6, ourCount + 1) : configuredCount;
  const n = Math.max(1, Math.min(capped, ids.length || capped, 6));

  for (let i = 0; i < n; i++) {
    const baseId = ids[i % Math.max(1, ids.length)] ?? 0;
    const base = (data.record<Record<string, unknown>>('hero_data', 'heroBase', baseId) ?? {}) as Record<string, unknown>;
    /**
     * ★ 主线的「等级」是**按关卡号合成的展示等级**（`main_guard_data` 里没有逐怪等级字段），
     *   它**不参与属性计算** —— 主线难度由配置的 `mon_dmg` 与关卡号曲线给出：
     *   ```
     *   攻击 = mon_dmg × 0.6        防御 = mon_dmg × 0.2        血量 = 该怪 heroBase 血 × (1 + 关卡号×0.03)
     *   ```
     *   这三个式子对**关卡号**单调递增（`mon_dmg` 每关 +100），所以主线的强弱关系是对的；
     *   已实测曲线见 `docs/re/battle-balance.md`。
     *   ⚠️ 与 `enemyUnitsFromBriefs()`（副本/守卫荆州/单骑救主，等级来自 `unit_data.hero.lev`）
     *      是**两套不同的难度来源**：那边等级是真参与 `heroAttrs()` 计算的。
     *      主线这里 `lev ≤ 200`，玩家看不到 600 级怪，用户报的「100 级打死 600 级怪」不在主线上。
     */
    const lev = Math.max(1, Math.min(200, Math.round(stageId * 0.8) + 1));
    const star = Math.max(1, toNum(base.star) || 1);
    /**
     * 敌方属性:
     *   血量 取同 base_id 武将的生命值，随关卡小幅成长（不额外放大倍数，否则太肉）
     *   攻击 = mon_dmg * 0.6，防御 = mon_dmg * 0.2
     *   这样 1 级打第 1 关能赢；等级不达标时会被压制（mon_dmg 每关 +100）
     *
     * ★★ **新手期敌人血量必须收敛**（2026-10 修，用户实测新号打不过第 1 关）
     *
     * 用户反馈：「你的新手关设置的太难了 新玩家只有一个曹休打不过他们」
     *
     * 实测数值（读代码算出来的，非估算）：
     * ```
     * 曹休 lv1 : 血 1600,  攻 240,  防 80
     * 第1关怪  : 血 3090（= 赵云 heroBase.attr.11 = 3000 × 1.03）, 攻 60, 防 20
     * 每回合伤害 = (240 − 20×0.5) × 0.45 ≈ 103
     * → 打死 1 个要 30 回合，而 MAX_ROUND = 20 ⇒ **打不死，判定失败**
     * ```
     *
     * 所以前 `NEWBIE_STAGE_MAX` 关把敌方血量压到**我方血量量级**，
     * 让"1 个 1 级武将能靠 20 回合内打死对面"成立；之后关卡恢复原曲线。
     */
    const foeBaseHp = toNum((base.attr as Record<string, unknown> | undefined)?.['11']) || 1600;
    /**
     * ★★★ **2026-10-04（用户报「1 级能打赢 70 级怪」）—— 超出新手期后，敌人按自己的等级取属性。**
     *
     * 原来（上面那段注释）主线敌人是"另一个体系"：等级只用于显示，
     * 血量 `heroBase 血 × (1+关卡×0.03)`、攻击 `mon_dmg × 0.6`、防御 `mon_dmg × 0.2`。
     * 问题在于**血量几乎不随关卡涨**（第 86 关的 70 级周泰只有 2400×3.58 ≈ 8.6k 血），
     * 而玩家武将走 `heroAttrs`（等级表 + 星级 + 阶 + 装备 + 光环），于是**越级也能赢**。
     *
     * 现在改成与 `enemyUnitsFromBriefs()`（副本/守卫荆州那套）**同一口径**：
     * - 等级真的参与：`heroAttrs(base_id, lev = 关卡合成等级, star = 配置星级)`
     * - 血量取"等级表血量"与"原曲线"的**较大值**（高级关卡只会更肉，不会更脆）
     * - 攻击取"配置 `mon_dmg`"与"等级表攻击"的**较大值** ——
     *   `mon_dmg` 就是官方的怪物攻击（客户端 `getMonsterAtkValue()` 直接显示它），
     *   **不再乘 0.6**（那个系数是我们自己压难度加的，"越级也能赢"的帮凶之一）
     * - 防御同理取较大值
     *
     * ⚠️ **新手期（前 `NEWBIE_STAGE_MAX` 关）完全保持原样**（血量/攻击都按我方强度收敛），
     *    这样"1 个 1 级曹休能过第 1 关"这条体验不会被破坏（`newbieStageTest` 38/0 守着它）。
     */
    const lvAttrs = heroAttrs(data, { base_id: baseId, lev, star, stage: 0 }, base);
    const rawHp = Math.max(1, Math.round(foeBaseHp * (1 + stageId * 0.03)));
    const lvHp = attrOr(lvAttrs, 11, 0);
    // 曲线窗口内用配置曲线原值；窗口外取「曲线 / 等级表」较大值（Python 真实数值，越往后越强）
    let hp = stageId <= NEWBIE_CURVE_MAX ? rawHp : Math.max(rawHp, lvHp);
    /**
     * ★★ **新手期敌人攻击也必须收敛**（和血量同一个坑，2026-10 补修）
     *
     * `mon_dmg` 每关 +100 → 第 1 关攻 60、**第 5 关攻 300**。
     * 血量收敛后仍然败在第 5 关，原因就是：2 个敌人每回合 `300×2×0.45 = 270`，
     * 我方 1600 血 ⇒ **3 回合暴毙**。
     *
     * 所以前 `NEWBIE_STAGE_MAX` 关把敌方攻击也按我方血量封顶
     * （每个敌人攻击 ≤ 我方总血量的 **8%/回合** ⇒ 2 个敌人大约 6 回合打空我方血，
     *  而我方能在 5~10 回合内解决战斗）。
     */
    const lvAtk = attrOr(lvAttrs, 13, 0);
    let foeAtk = stageId <= NEWBIE_CURVE_MAX ? Math.round(monDmg * 0.6) : Math.max(monDmg, lvAtk);
    let foeDef =
      stageId <= NEWBIE_CURVE_MAX
        ? Math.round(monDmg * 0.2)
        : Math.max(Math.round(monDmg * 0.2), attrOr(lvAttrs, 29, 0));
    /** ★ MIGRATE-1.2 双防分离：敌人法防（attr 30），与物防同一条曲线（等级表里 29/30 同值） */
    const foeSpellDef =
      stageId <= NEWBIE_CURVE_MAX ? foeDef : Math.max(Math.round(monDmg * 0.2), attrOr(lvAttrs, 30, 0));
    /**
     * ★★★ 新手保护收敛（MIGRATE-1.3 融合点）：上面是**配置表真实数值**，
     * 本场被判为新手局（前 maxStageId 关 / 队伍均级 < maxPlayerLevel / 总战力 < maxPlayerPower，
     * 系数 config.json `newbieProtection` 可配，默认 血35%/攻8%/防≤均攻60%）时套 `min` 上限。
     * `min` 保证对怪物等级**单调不降**，且玩家变强后上限自动失效（回归真实数值）。
     */
    if (newbie) {
      const cappedStats = applyNewbieProtection({ hp, atk: foeAtk, def: foeDef }, profile, npCfg);
      hp = cappedStats.hp;
      foeAtk = cappedStats.atk;
      foeDef = cappedStats.def;
    }
    /** 单位构造统一走 `foeUnit`（与 `enemyUnitsFromBriefs` 共用同一份字段口径） */
    out.push(
      foeUnit(ctx, {
        id: 90000 + i,
        baseId,
        lev,
        star,
        /** ★ 站位照搬 `city_mon`（配置里 `1#…` 就是第 1 格） */
        pos: posOf(i),
        hp,
        atk: foeAtk,
        def: foeDef,
        /** ★ MIGRATE-1.2 双防分离：法防不走新手保护收敛（保护只压攻击/血量/物防） */
        spellDef: newbie ? Math.min(foeSpellDef, Math.max(foeDef, 1)) : foeSpellDef,
      })
    );
  }
  return out;
}

/**
 * 兼容旧签名的主线敌人生成入口（委托给融合版 `generateEnemyUnits`，MIGRATE-1.3）。
 *
 * 老调用方只传 `ourCount/ourHpTotal`、不传等级/战力 ⇒ 新手保护的「等级/战力」
 * 条件不可评估（不触发）；收敛上限只取决于 `ourHpTotal`（为 0 则完全不收敛），
 * 与改动前行为一致。
 */
export function enemyUnits(
  ctx: GameContext,
  stageId: number,
  count = 5,
  ourCount = 0,
  ourHpTotal = 0
): BattleUnit[] {
  return generateEnemyUnits(ctx, stageId, {
    count: ourCount,
    hpTotal: ourHpTotal,
    atkAvg: 0,
    level: 0,
    power: 0,
    defaultCount: count,
  });
}

function heroToProto(u: BattleUnit, initialAnger?: number): Record<string, unknown> {
  return {
    id: u.id, base_id: u.base_id, name: u.name, lev: u.lev, star: u.star, pos: u.pos,
    dragon_vein_status: u.dragon_vein_status ?? 0,
    /** role_list is the battle-entry snapshot; simulation mutates u.anger. */
    anger: initialAnger ?? u.anger, hp: u.hp, hp_max: u.hp_max, hp_def: u.hp_def, atk: u.atk,
    sworn: u.sworn, realm: u.realm, skin_id: u.skin_id, wake_lev: u.wake_lev, soul_id: u.soul_id,
  };
}

/** 战报里的敌方武将（来自 `unit_data.hero`，见 `services/units.ts`） */
export interface FoeBrief {
  base_id: number;
  lev?: number;
  star?: number;
  /** Explicit awakening from unit_data; omitted enemies remain ordinary. */
  wake_lev?: number;
  pos?: number;
  /**
   * ★ 「**BOSS 侧**」加成（百分比，`50` = +50%）—— 2026-10 为「单骑救主」补（`actBs.ts`）。
   *
   * 配置 `year_beast_data#buff` 的 **组 4 伤害强化**（「BOSS造成的伤害增加50%」）与
   * **组 5 血量强化**（「BOSS的基础血量上升50%」）原文就是**直接改 BOSS 面板**的，
   * 所以只能挂在敌方 brief 上 —— `makeBattleRecord` 的 `ourBuff` 是**加强我方**的，
   * 表达不了"怪更强"。
   *
   * ★ 默认不传 = **完全不影响**任何老调用方（副本/过关斩将/挂机/爬塔…）。
   */
  atkPct?: number;
  hpPct?: number;
  /** 开场怒气；未指定时按普通未突破单位的 2 点处理。 */
  anger?: number;
}

/** 造一个敌方单位（`enemyUnits` 与 `enemyUnitsFromBriefs` 共用，避免两份 30 字段的重复） */
function foeUnit(
  ctx: GameContext,
  p: {
    id: number; baseId: number; lev: number; star: number; pos: number; hp: number; atk: number; def: number;
    /** 速度（优先使用等级属性计算结果，缺失时从 heroBase.attr.33 取） */
    speed?: number;
    /** ★ MIGRATE-1.2：显式传法防（不传 = 从 heroBase.attr.30 取，再兜底 = def） */
    spellDef?: number;
    /** 特殊敌方战斗可显式覆盖开场怒气，默认 2 点。 */
    anger?: number;
    wakeLev?: number;
    combatAttrs?: Map<number, number>;
  }
): BattleUnit {
  const base = (ctx.world.deps.data.record<Record<string, unknown>>('hero_data', 'heroBase', p.baseId) ?? {}) as Record<string, unknown>;
  const normalSkill = skillOf(base, 'normal_skill');
  const angerSkill = skillOf(base, 'anger_skill');
  /**
   * ★ MIGRATE-1.2 双防分离：敌人也带 attr 30（基础表/等级表都有）。
   *   调用方没传法防时用 attrOr 从自身配置取，取不到兜底 = 物防。
   */
  const spellDef =
    p.spellDef !== undefined ? p.spellDef : Math.max(0, Math.round(Number((base.attr as Record<string, unknown> | undefined)?.['30'] ?? 0))) || p.def;
  const wakeLev = Math.max(0, Math.trunc(toNum(p.wakeLev)));
  const combatAttrs = p.combatAttrs ?? heroAttrs(ctx.world.deps.data, { base_id: p.baseId, lev: p.lev, star: p.star, stage: 0, wake_lev: wakeLev }, base);
  return {
    id: p.id,
    base_id: p.baseId,
    name: String(base.name ?? `敌将${p.pos}`),
    lev: p.lev,
    star: p.star,
    pos: p.pos,
    speed: Math.max(0, Math.round(Number(p.speed ?? (base.attr as Record<string, unknown> | undefined)?.['33'] ?? 100))) || 100,
    anger: Number.isFinite(p.anger ?? ANGER_INIT_BEFORE_BREAK) ? Math.max(0, Math.round(p.anger ?? ANGER_INIT_BEFORE_BREAK)) : ANGER_INIT_BEFORE_BREAK,
    hp: p.hp,
    hp_max: p.hp,
    /** ★ 御甲（`hp_def`）是「神兵」系统的东西，怪物一律 0（理由见 `ourUnits` 的长注释） */
    hp_def: 0,
    atk: p.atk,
    def: p.def,
    /** ★ MIGRATE-1.2 双防分离：敌人法术防御（attr 30），从配置取，取不到 = 物防 */
    spellDef,
    critRateBonus: combatAttrs.get(77) ?? 0,
    antiCritBonus: combatAttrs.get(78) ?? 0,
    dealt: 0,
    healed: 0,
    angerAdded: 0,
    angerSpent: 0,
    stunCount: 0,
    palsyCount: 0,
    silenceCount: 0,
    buffs: new Map(),
    skipTurns: 0,
    controlled: false,
    shield: 0,
    invincible: false,
    /** 怪物没有国家队加成（halo 只作用于玩家的上阵阵容） */
    dmgCut: 0,
    sworn: 0,
    realm: toNum(base.realm),
    skin_id: 0,
    wake_lev: wakeLev,
    soul_id: 0,
    normal_skill: normalSkill,
    anger_skill: angerSkill,
    talents: battleTalentsOf(ctx.world.deps.data, { base_id: p.baseId, star: p.star, stage: 0, wake_lev: wakeLev }),
    combatAttrs,
    normal_info: skillInfoOf(ctx, normalSkill),
    anger_info: skillInfoOf(ctx, angerSkill),
  };
}

/**
 * 用**显式给定的敌方阵容**造敌队 —— 副本 / 守卫荆州(试练塔) / 单骑救主 / 过关斩将用
 * （`enemyUnits` 是主线关卡专用，读 `stageData`）。
 *
 * ## 数值口径（2026-10-04 修「100 级打死 600 级怪」）
 *
 * ```
 * ① 先用 heroAttrs(foe 在自己的 lev/star) 算出 rawHp / rawAtk / rawDef   ← 与战力同一套
 * ② 再套「按我方强度收敛」的上限（保证新号也打得动）：
 *      每人血量 ≤ 我方总血量 × 35% × 人数/(人数+1)
 *      每人攻击 ≤ 我方总血量 ×  8% × 人数/(人数+1)
 *      每人防御 ≤ 我方平均攻击 × 60%
 * ③ 人数 ≤ min(6, 我方人数 + 1)
 * ```
 * 步骤 ② 的 `min` 对怪物等级**单调不降**，所以「600 级怪比 100 级怪还弱」在数学上不可能再出现。
 * 理由见 `enemyUnitsFromBriefs` 函数体里的长注释。
 * 副本本身在服务端**是无条件结算奖励的**，所以战报还额外用 `forceWin` 兜底（见 `dungeon.ts`）。
 */
export function enemyUnitsFromBriefs(
  ctx: GameContext,
  briefs: FoeBrief[],
  ourCount = 0,
  ourHpTotal = 0,
  ourAtkAvg = 0,
  /**
   * ★ MIGRATE-1.3 新手保护的我方信息（可选）：队伍平均等级 / 总战力。
   * `makeBattleRecord` 会传真实值；老调用方不传 ⇒ 两个条件不可评估（不触发），
   * 行为与改动前一致。
   */
  newbieInfo: { level?: number; power?: number; enabled?: boolean } = {}
): BattleUnit[] {
  const data = ctx.world.deps.data;
  const list = briefs.filter((b) => Number(b.base_id) > 0).map(brief => ({
    ...brief, wake_lev: Math.max(0, Math.trunc(toNum(brief.wake_lev))),
  }));
  /**
   * 三条「可玩性下限」，**全部是我方强度的函数**：
   * ```
   * 每人血量 ≤ 我方总血量 × 35% × 人数/(人数+1)
   * 每人攻击 ≤ 我方总血量 ×  8% × 人数/(人数+1)
   * 每人防御 ≤ 我方平均攻击 × 60%          ← 2026-10-04 新增
   * ```
   * ## 为什么必须是 `min` 而不是"直接赋值"
   * 怪物的自身属性先按**它自己的等级**用 `heroAttrs()` 算出来（`rawHp/rawAtk/rawDef`），
   * 再 `min(rawX, capX)`。因为 `rawX` 对等级单调不降、`capX` 与怪无关（同一场里是常数），
   * `min` 的结果**对怪物等级依然单调不降** ⇒
   * **600 级的怪永远不可能比 100 级的怪弱**（这正是用户报的「100 级打死 600 级怪」）。
   *
   * ## 为什么防御也要上限
   * 600 级怪的 `phy_def` 高达 14 万（`hero_data#lev` 表），而 `calcDamage`
   * 是 `攻击 − 防御×0.5`，不封顶的话**任何等级差都是"我方每刀 1 点"**（战斗必然超时失败），
   * 玩家会觉得"选了高难关卡却完全打不动"而不是"打不过"。封到"我方平均攻击的 60%"
   * ⇒ 每刀大约还能打出 70% 攻击的伤害，输赢由血量/攻击的真实比值决定，仍然随怪等级变化。
   */
  /**
   * ★★★ MIGRATE-1.3 融合点（副本侧）：收敛系数不再硬编码 0.35/0.08/0.6，
   * 统一走 `applyNewbieProtection()`（config.json `newbieProtection` 可配）。
   *
   * ## 触发条件（`shouldApplyNewbieProtection`，任一满足）
   * ```
   * 队伍平均等级 < maxPlayerLevel（默认 10）
   * 总战力       < maxPlayerPower （默认 5 万）
   * ```
   * （副本没有主线关卡号，stageId 传 -1 跳过「前 N 关」条件。）
   *
   * ## 行为
   * - **新手局**：真实数值先算好，再套 `min` 上限 —— 保护新手不被秒杀，
   *   且 `min` 保证对怪等级单调不降（600 级怪仍 ≥ 100 级怪）。
   * - **老练玩家**（默认配置下等级/战力都不满足）⇒ 完全使用配置表真实数值
   *   （Python 的正确做法；2026-10-04 「第三刀」的越级修复保持不变）。
   */
  const profile: NewbieProfile = {
    count: ourCount,
    hpTotal: ourHpTotal,
    atkAvg: ourAtkAvg,
    level: newbieInfo.level ?? 0,
    power: newbieInfo.power ?? 0,
  };
  const newbie = newbieInfo.enabled !== false && shouldApplyNewbieProtection(ctx, -1, profile);
  // Only the explicit newcomer protection may reduce a configured enemy formation.
  const cap = newbie && ourCount > 0 ? Math.min(6, ourCount + 1) : 6;
  const n = Math.min(cap, list.length);
  const teamAura = teamTalentAuraOf(data, list.slice(0, n).map(brief => ({
    base_id: Number(brief.base_id), lev: Number(brief.lev ?? 1), star: Number(brief.star ?? 1), stage: 0, wake_lev: brief.wake_lev,
  })));

  const out: BattleUnit[] = [];
  const usedPos = new Set<number>();
  for (let i = 0; i < n; i++) {
    const brief = list[i % list.length];
    const baseId = Number(brief.base_id);
    const base = (data.record<Record<string, unknown>>('hero_data', 'heroBase', baseId) ?? {}) as Record<string, unknown>;
    /**
     * ★★ 等级**真的参与属性计算**（2026-10-04 修「100 级打死 600 级怪」）。
     *
     * 改之前：`lev` 只用来 `min(600)` 后就丢掉 ——
     *   `rawHp = base_hp × (1 + lev×0.03)`（600 级才 19 倍）
     *   `rawAtk = base_atk × 1.2`（**跟等级一点关系都没有**）
     * ⇒ 配置里 100 级和 600 级的怪，属性几乎一样，越级屠杀成立。
     *
     * 现在走 `heroAttrs()`（= 客户端 `gHAttrSum`）读 `hero_data#lev[10000*career+lev]`：
     *   100 级攻击 4074 / 600 级攻击 425277（`career=1`），差 **104 倍**。
     *
     * 上限 `ENEMY_LEV_MAX = 600` 是**表边界**（`hero_data#lev` 只覆盖 4 career × 600 级，
     * 配置里极少量的 999 级行查不到属性行，所以按表上限取）。
     * 怪物没有进阶信息（`unit_data.hero` 只有 `pos/hero_base_id/lev/star/wake_lev`），
     * 所以 `stage` 固定 0（= 不加 careerstage，与配置能给出的信息一致，不硬造数值）。
     */
    const lev = Math.max(1, Math.min(ENEMY_LEV_MAX, Math.round(Number(brief.lev ?? 1))));
    const star = Math.max(1, Math.round(Number(brief.star ?? 1)) || 1);
    const attrs = heroAttrs(data, { base_id: baseId, lev, star, stage: 0, wake_lev: brief.wake_lev, teamAura }, base);
    const rawHp = attrOr(attrs, 11, 1600);
    const rawAtk = attrOr(attrs, 13, 240);
    const rawDef = Math.round(attrs.get(29) ?? 0);
    const speed = attrOr(attrs, 33, 100);
    /**
     * ★★★ **2026-10-04（第三刀）：副本 / 守卫荆州 / 单骑救主 的敌人不再"按我方强度收敛"。**
     *
     * 原来这三行是：
     * ```ts
     * const hp  = hpCap  > 0 ? Math.min(rawHp,  hpCap)  : rawHp;    // hpCap  = 我方总血 × 35%
     * const atk = atkCap > 0 ? Math.min(rawAtk, atkCap) : rawAtk;   // atkCap = 我方总血 × 8%
     * const def = defCap > 0 ? Math.min(rawDef, defCap) : rawDef;   // defCap = 我方均攻 × 60%
     * ```
     * 那三条上限**与敌人自身等级无关** ⇒ 只要敌人等级再高，血量/攻击也会被压到"我们打得起"的量级，
     * 于是**越级也能赢**（用户报的「1 级打赢 70 级」）。objectives 明确要求"让越级战斗会失败"，
     * 所以这里改成**完全按敌人自己的等级/星级取属性**（`heroAttrs`，与主线同一口径）：
     * 配置说它多强，它就是多强；打不过是玩家该去练级。
     *
     * （新手体验由**主线前 15 关**的收敛兜底，副本本来就是"等级到了再来"的玩法。）
     */
    let hp = rawHp;
    let atk = rawAtk;
    let def = rawDef;
    /**
     * ★ 新手保护：只在 `shouldApplyNewbieProtection()` 判定要保护时收敛（MIGRATE-1.3）。
     * 默认配置下只有新号（队伍均级 <10 或总战力 <5 万）会命中；
     * 老练玩家拿到的是与 `heroAttrs()` 完全一致的配置表真实数值。
     */
    if (newbie) {
      const cappedStats = applyNewbieProtection(
        { hp: rawHp, atk: rawAtk, def: rawDef },
        profile,
        newbieProtectionOf(ctx)
      );
      hp = cappedStats.hp;
      atk = cappedStats.atk;
      def = cappedStats.def;
    }
    /**
     * ★★ 「BOSS 侧」强化必须在 **`hpCap` / `atkCap` 收敛之后**再乘。
     *
     * 上面那两条上限是"按我方总血量收敛"的（`hp = min(rawHp, hpCap)`），
     * 先乘会被 `min` 直接削掉 → 玩家选了「BOSS 血量上升 200%」却一点感觉都没有
     * （`battle.ts` 里 `ourBuff` 那段注释记的是同一类坑：增益/削弱"白选"会被玩家立刻发现）。
     *
     * 只在调用方**显式**给了 `atkPct/hpPct` 时才生效，默认 0 = 一行都不改。
     */
    const atkPct = toNum(brief.atkPct);
    const hpPct = toNum(brief.hpPct);
    const hpBoosted = hpPct !== 0 ? Math.max(1, Math.round(hp * (1 + hpPct / 100))) : hp;
    const atkBoosted = atkPct !== 0 ? Math.max(1, Math.round(atk * (1 + atkPct / 100))) : atk;
    /** 站位规整到 1..6 且不重复（客户端拿 `pos-1` 当数组下标，重复会卡死战斗） */
    let pos = Math.round(Number(brief.pos ?? i + 1));
    if (!Number.isFinite(pos) || pos < 1 || pos > 6 || usedPos.has(pos)) {
      pos = 1;
      while (usedPos.has(pos) && pos <= 6) pos++;
      if (pos > 6) break;
    }
    usedPos.add(pos);
    out.push(foeUnit(ctx, {
      id: 90000 + i, baseId, lev, star, pos, hp: hpBoosted, atk: atkBoosted, def,
      speed,
      anger: brief.anger,
      wakeLev: brief.wake_lev,
      combatAttrs: attrs,
      spellDef: newbie ? Math.min(Math.round(attrs.get(30) ?? rawDef), def) : Math.round(attrs.get(30) ?? rawDef),
    }));
  }
  return out;
}


/**
 * 生成战报。
 * 简化模拟：每回合双方各出一刀，按攻击力扣血；我方全灭则失败，20 回合内敌方全灭则胜利。
 *
 * `opts.foes` 给了就**按这套敌方阵容打**（副本/过关斩将走 `unit_data`），
 * 否则按 `opts.stageId` 去主线 `main_guard_data.stageData` 里取怪。
 *
 * ★★ `opts.stages` 给了就是**连续战斗**：逐关打、**血量跨关继承**、阵亡的武将后面不再出手，
 *    一条战报里回合号连续累加（详见 `stages` 的注释与 `groups` 循环）。
 */
export function makeBattleRecord(
  ctx: GameContext,
  player: Player,
  opts: {
    type: number;
    /** Explicit competitive mode (including arena NPCs); real foePlayer defaults to PvP. */
    pvp?: boolean;
    stageId: number;
    sceneId: number;
    forceWin?: boolean;
    /** 与备战查询使用同一个 sign；未传时使用主阵容。 */
    formationSign?: number;
    /** Level-gated modes may always require configured enemy strength and headcount. */
    newbieProtection?: boolean;
    /** Mode configuration may shorten combat, without changing other modes' default. */
    maxRounds?: number;
    /** Dragon's three-team matches break a surviving-team timeout by actual damage. */
    timeoutHigherDamage?: boolean;
    /** Explicit team positions, including a deliberately empty team; never changes saved formations. */
    positions?: Record<string, number>;
    foes?: FoeBrief[];
    /** Prebuilt PvP snapshots bypass PvE difficulty and newcomer scaling. */
    foeUnits?: BattleUnit[];
    /** Real PvP defender; its equipped artifacts use the same events as the attacker. */
    foePlayer?: Player;
    /** PvP defender can keep a separate formation and its own halo. */
    foeFormationSign?: number;
    /** Solo adventure keeps passive equipment attributes but has no artifact actors. */
    includeArtifacts?: boolean;
    /** Modes with explicitly saved teams can retain the equipment present when the team was saved. */
    ourArtifacts?: ReturnType<typeof equippedArtifactsOf>;
    ourHaloId?: number;
    /** Mode-specific team assembled without temporarily changing the player's roster. */
    ourUnits?: BattleUnit[];
    foeName?: string;
    /**
     * ★★★ **本场作用于我方全体的增益**（试练塔/守卫荆州的「增益选择」，2026-10 补）。
     *
     * `{ atkPct: 10, hpPct: 10 }` = 全体攻击 +10%、全体气血 +10%。
     *
     * ## 为什么放在这里而不是调用方自己改
     * 敌方阵容是**按我方属性缩放**的（`enemyUnits*` 的 hpCap/atkCap 都取 `ourHpTotal`）。
     * 如果在调用方先把增益乘到我方身上再去造怪，敌人会跟着一起变强 ——
     * 增益等于**白选**（玩家实测会立刻发现"选了没感觉"）。
     * 这里在 `enemyUnitsFromBriefs` **之后**才应用，敌人的缩放基准就是**增益前**的我方 ✓
     *
     * 临时属性使用真实属性号；恢复在继承血量后应用。
     */
    ourBuff?: BattleTeamBonus;
    /**
     * ★★★ **我方入场时的血量**（`武将实例 id -> hp`，试练塔"扣血继承"用，2026-10-04 补）。
     *
     * 客户端玩法说明第 5 条（`main.beautified.js:10578`）：
     * > 战斗过程中不得更换武将，战斗中【武将血量的消耗】都会被下一关继承；
     * > 直到所有武将阵亡，挑战结束
     *
     * 所以同一轮里第 2 关的开场血量 = 第 1 关打完剩下的血。
     * 服务端把上一关的 `our_hp_left` 存进存档，下一关通过这个字段带回来。
     * - 不传 / 武将 id 不在表里 → 满血（行为与本参数引入前完全一致 ✓）
     * - 传 0 → 阵亡（`alive()` 会滤掉，不再出手、也不会复活）✓
     */
    ourHp?: Record<string, number>;
    /**
     * ★★★ **连续战斗的关卡队列**（试练塔一次 buff 连打 5 关，2026-10-04 补）。
     *
     * ## 为什么需要它（客户端依据原文）
     * 守卫荆州的玩法说明就在客户端里（`main.beautified.js:10578`，`ETCtrl.onClickWh`）：
     * ```
     * 1.该玩法中，玩家必须用一个队伍（最多6个武将）连续战斗多场，每一关的难度都会比上一关更大…
     * 5.战斗过程中不得更换武将，战斗中【武将血量的消耗】都会被下一关继承；直到所有武将阵亡，挑战结束
     * 7.进入挑战后玩家需要选择一种【增益效果】，此后【每5关】会提供一次选择机会
     * ```
     * 而一条 `R14002`（`round_list`）里只能播一串连续回合 —— "一关一条战报"做不到
     * "选一次 buff 连推 5 关"（客户端拿到 `R11031.ids` 后要把 5 个关卡排队逐个播，
     * 而服务端只有 `S11034` 这一刻能生成战报，见 `dungeon.ts: onEndlessChallenge` 的注释）。
     * 所以把这 5 关**拼成一条连续战报**：回合号连续、我方血量跨关继承、阵亡不再复活。
     *
     * ## 与"一关一条"的行为差异（有意为之）
     *   - 播报里只出现**最后一关的敌人**（前面几关的敌人打完了就没了；`role_list` 只有两侧各一队）
     *   - 我方开场血条 = **上一关剩下的血**（这就是"扣血继承"玩家能看到的表现）
     *   - 回合数 = 各关之和（每关仍各自受 `MAX_ROUND` 限制）
     */
    stages?: BattleStageGroup[];
    /**
     * ★★ **助战武将**（2026-10-05）：`S11031/S11033` 的 `assist_role_id/assist_pos` 解析出来的。
     * 见 `ourUnits()` 的说明；本服借的是玩家自己在「助战」面板里选的那个武将。
     */
    assist?: { heroId?: number; pos?: number };
  }
): BattleRecord {
  const maxRounds = Number.isSafeInteger(opts.maxRounds) && opts.maxRounds! > 0
    ? Math.min(MAX_ROUND, opts.maxRounds!) : MAX_ROUND;
  const ours = opts.ourUnits ?? ourUnits(ctx, player, opts.assist, opts.formationSign, opts.positions);
  const pvpBattle = opts.pvp === true || (opts.pvp === undefined && !!opts.foePlayer);
  for (const unit of ours) unit.pvpBattle = pvpBattle;
  /**
   * ★ **把「我方上阵人数」传给敌方生成** —— 敌方数量/属性按我方缩放，
   *   否则新号（1 个武将）第一关就要 1 打 5，必败（用户实测）。
   */
  /**
   * ★ **把「我方上阵人数」传给敌方生成** —— 敌方数量/属性按我方缩放，
   *   否则新号（1 个武将）第一关就要 1 打 5，必败（用户实测）。
   *
   * ★★ 连续战斗（`opts.stages`）时这两个基准取的是**开场**（满血、增益前）的值，
   *   不是"打到第 3 关时剩下的血" —— 否则敌人会一关比一关弱（难度反而退化）。
   */
  const ourCount = ours.length;
  /** Preserve opening anger separately from the mutable simulation state. */
  const initialAnger = new Map<number, number>();
  for (const u of ours) initialAnger.set(u.id, u.anger);
  const ourHpTotal = ours.reduce((a, u) => a + u.hp_max, 0);
  /**
   * ★ **我方平均攻击** —— 只用于给敌方 `def` 封顶（见 `enemyUnitsFromBriefs` 的 `defCap`）。
   *   与 `ourHpTotal` 一样取**开场、增益前**的值：否则玩家选的增益会连带把敌人也加强，
   *   增益就"白选"了（同一个坑见下面 `opts.ourBuff` 的注释）。
   */
  const ourAtkAvg = ourCount > 0 ? Math.round(ours.reduce((a, u) => a + u.atk, 0) / ourCount) : 0;

  /**
   * ★★★ MIGRATE-1.3 新手保护基准（**增益前**的开场值，同 `ourHpTotal` 的理由）。
   *
   * - `level`：我方队伍**平均等级** —— 新手保护的「均级 < maxPlayerLevel」条件
   * - `power`：我方**总战力**（`computeFightCapacity`） —— 「总战力 < maxPlayerPower」条件
   * 两者都随玩家成长自动超出阈值 ⇒ 保护自动失效，回归配置表真实数值。
   */
  const ourLevel = ourCount > 0 ? Math.round(ours.reduce((a, u) => a + u.lev, 0) / ourCount) : 0;
  const ourPower = computeFightCapacity(player, ctx.world.deps.data);
  const newbieProfile: NewbieProfile = {
    count: ourCount,
    hpTotal: ourHpTotal,
    atkAvg: ourAtkAvg,
    level: ourLevel,
    power: ourPower,
  };

  /**
   * ★★★ 增益**必须在敌人造好之后**才应用（理由见 `opts.ourBuff` 的注释）。
   *   `ours` 是 `ourUnits()` 现造的数组（不是玩家存档），就地改是安全的。
   */
  const buff = opts.ourBuff;
  if (buff) {
    const atkMul = 1 + Math.max(0, Number(buff.atkPct ?? 0)) / 100;
    const hpMul = 1 + Math.max(0, Number(buff.hpPct ?? 0)) / 100;
    const defenseMul = 1 + Math.max(0, Number(buff.defensePct ?? 0)) / 100;
    for (const u of ours) {
      if (atkMul > 1) u.atk = Math.max(1, Math.round(u.atk * atkMul));
      if (hpMul > 1) {
        u.hp_max = Math.max(1, Math.round(u.hp_max * hpMul));
        /** 开局满血（战报只按血条上限显示，hp 也要跟着填满） */
        u.hp = u.hp_max;
      }
      if (defenseMul > 1) {
        u.def = Math.round(u.def * defenseMul);
        u.spellDef = Math.round(u.spellDef * defenseMul);
      }
      if (buff.attrs) {
        u.combatAttrs ??= new Map();
        for (const [key, value] of Object.entries(buff.attrs)) {
          if (Number.isFinite(value)) u.combatAttrs.set(+key, (u.combatAttrs.get(+key) ?? 0) + value);
        }
        u.critRateBonus += buff.attrs[77] ?? 0;
        u.antiCritBonus += buff.attrs[78] ?? 0;
      }
    }
  }

  const battleCfg = battleConfigOf(ctx.world?.deps);
  const artifacts = (opts.includeArtifacts === false ? [] : [
    ...(opts.ourArtifacts ?? equippedArtifactsOf(ctx.world.deps.data, player)).map(snapshot => ({ ...snapshot, group: 1 })),
    ...(opts.foePlayer ? equippedArtifactsOf(ctx.world.deps.data, opts.foePlayer).map(snapshot => ({ ...snapshot, group: 2 })) : []),
  ]).map(snapshot => {
    // Separate actor namespace: artifact position 1 may coexist with hero id 1.
    const actor = { id: -snapshot.base_id - (snapshot.group === 2 ? 1000000000 : 0), base_id: snapshot.base_id, name: snapshot.name,
      lev: snapshot.lev, star: snapshot.star, pos: snapshot.id, speed: 0, anger: 0, hp: 1, hp_max: 1,
      hp_def: 0, sworn: 0, realm: 0, skin_id: 0, wake_lev: 0, soul_id: 0, pvpBattle,
      normal_skill: 0, anger_skill: snapshot.skill_id, normal_info: defaultSkillInfo(), anger_info: defaultSkillInfo(),
      talents: battleTalentsOf(ctx.world.deps.data, { base_id: 0 }), combatAttrs: new Map(),
      atk: Number(snapshot.attrs['13'] ?? 0), def: Number(snapshot.attrs['29'] ?? 0), spellDef: Number(snapshot.attrs['30'] ?? 0),
      critRateBonus: -10000, antiCritBonus: 0, dealt: 0, healed: 0, angerAdded: 0, angerSpent: 0,
      stunCount: 0, palsyCount: 0, silenceCount: 0, buffs: new Map(), skipTurns: 0, controlled: false,
      shield: 0, invincible: false, dmgCut: 0 } as BattleUnit;
    return { ...snapshot, actor, uses: 0, lastRound: 0, kills: 0, passiveRound: 0, marks: new Set<BattleUnit>(),
      constrained: new Set<BattleUnit>(), exiled: new Set<BattleUnit>(), exileCount: 0 };
  });
  const groupOf = (unit: BattleUnit): number => ours.includes(unit) ? 1 : artifacts.find(a => a.actor === unit)?.group ?? 2;

  /**
   * ★★★ **这一局的血量账本**（连续战斗的关键）。
   *
   * `hp` 在**所有关之间共用**：换关时**不清空**，所以我方残血会带进下一关 ✓；
   * 阵亡（0）的武将后面会被 `alive()` 滤掉，不再出手、也不会复活 ✓。
   * 第一关开始前用 `u.hp` 初始化 —— 调用方（试练塔）会把存档里"上一轮结束时的血量"
   * 写进 `u.hp`；其它玩法不传就是满血（与改动前完全一致）。
   */
  const hp = new Map<number, number>();
  for (const artifact of artifacts) hp.set(artifact.actor.id, 1);
  for (const u of ours) {hp.set(u.id, u.hp);u.currentBattleHp=()=>hp.get(u.id)??u.hp;}
  /**
   * ★★★ **扣血继承**（试练塔）：用调用方给的"上一关打完剩下的血"覆盖开场血量。
   *
   * 注意顺序：必须在**增益把 `hp_max` 抬高之后**、并且在 `hp` 账本初始化之后。
   * 增益抬高 `hp_max` 时会把 `u.hp` 填满（那一步只影响"没传 ourHp"的情况），
   * 这里再用存档值覆盖，两者不冲突 ✓。
   *
   * 上限按**增益后**的 `hp_max` 夹（存档里的值可能是上一轮还没加增益时的血，
   * 不夹的话血条会超过上限；下限 0 = 阵亡）✓
   */
  if (opts.ourHp) {
    for (const u of ours) {
      const saved = opts.ourHp[String(u.id)];
      if (saved === undefined) continue;
      const n = Number(saved);
      if (!Number.isFinite(n)) continue;
      u.hp = Math.max(0, Math.min(u.hp_max, Math.round(n)));
      // A corpse inherited from an earlier fight has already had its death resolved.
      u.deathHandled = u.hp <= 0;
      hp.set(u.id, u.hp);
    }
  }

  /**
   * 连续战斗的关卡队列；没给 `opts.stages` 就是"只有一关"（此时行为与改动前一致）。
   * `foesOf` 就是原来那一行三元表达式，只是逐关调用。
   */
  if ((buff?.recoverPct ?? 0) > 0) for (const u of ours) {
    if (u.hp <= 0) continue;
    u.hp = Math.min(u.hp_max, u.hp + healingAmount(u, u, u.hp_max * buff!.recoverPct! / 100));
    hp.set(u.id, u.hp);
  }
  const groups: BattleStageGroup[] =
    opts.stages && opts.stages.length > 0
      ? opts.stages
      : [{ foes: opts.foes ?? [], foeName: opts.foeName, stageId: opts.stageId }];
  const foesOf = (g: BattleStageGroup): BattleUnit[] => {
    const units = opts.foeUnits ?? (g.foes.length > 0
      ? enemyUnitsFromBriefs(ctx, g.foes, ourCount, ourHpTotal, ourAtkAvg, {...newbieProfile, enabled: opts.newbieProtection})
      : generateEnemyUnits(ctx, g.stageId ?? opts.stageId, newbieProfile));
    for (const unit of units) unit.pvpBattle = pvpBattle;
    return units;
  };
  let foes = foesOf(groups[0]);
  for (const a of artifacts) if (a.base_id === 13040060 && a.change_lev && a.star >= 3)
    for (const unit of a.group === 1 ? ours : foes) unit.artifactPursuitCutPct = a.star >= 6 ? 24 : a.star >= 4 ? 18 : 12;
  let foeName = groups[0].foeName || opts.foeName || '敌军';
  for (const u of foes) initialAnger.set(u.id, u.anger);
  for (const u of foes) hp.set(u.id, u.hp);
  /** 本局真正打了的关数（我方全灭时提前结束，后面的关不再打） */
  let stagesFought = 0;
  const stageSnapshots: { ours: Record<string, unknown>[]; foes: Record<string, unknown>[]; name: string; rounds: Record<string, unknown>[]; won: boolean; stats: Record<string, unknown>[]; gaStats: Record<string, unknown>[]; hpLeft: Record<string, number> }[] = [];

  const roundList: Record<string, unknown>[] = [];
  /** 增益实例 id 自增（战报 `auto_id`，客户端用它区分同一个 buff 的不同实例） */
  const autoIdSeq = { v: 0 };
  for (const unit of [...ours,...foes]) unit.currentBattleHp = () => hp.get(unit.id) ?? unit.hp;
  const invincibleRenewals = new Map<BattleUnit, number>();
  let round = 0;

  for (let gi = 0; gi < groups.length; gi++) {
    if (gi > 0) {
      /**
       * ★★ 换关：**只重建敌人**。`ours` 与 `hp` 都保留 —— "血量继承"就是这一行不做任何重置。
       *    缩放基准仍用开场的 `ourCount/ourHpTotal`（见上面注释）。
       */
      foes = foesOf(groups[gi]);
      foeName = groups[gi].foeName || opts.foeName || '敌军';
      for (const u of foes) {hp.set(u.id, u.hp);u.currentBattleHp = () => hp.get(u.id) ?? u.hp;}
    }
    stagesFought = gi + 1;
    const stageStart = roundList.length;
    const stageSnapshot = {
      ours: ours.map(u => heroToProto({ ...u, hp: hp.get(u.id) ?? u.hp }, u.anger)),
      foes: foes.map(u => heroToProto(u, u.anger)),
      name: foeName, rounds: [] as Record<string, unknown>[], won: false,
      stats: [] as Record<string, unknown>[], gaStats: [] as Record<string, unknown>[], hpLeft: {} as Record<string, number>,
    };
    const startArtifactStats = artifacts.map(a => ({ dmg: a.actor.dealt, heal: a.actor.healed, add: a.actor.angerAdded, dec: a.actor.angerSpent, kills: a.kills }));
    for (const u of [...ours,...foes]) { u.battleGroup = groupOf(u); u.silkDrainPending = 0; u.methodEnemies=()=>ours.includes(u)?foes:ours;
      if (gi === 0) {u.atticFragile=undefined;u.atticBoost=undefined;u.atticBoostUsedRound=undefined;u.atticRollSerial=0;u.methodGuard=undefined;u.methodWeaken=undefined;u.methodRollSerial=0;u.runeState={};u.runeRollSerial=0;u.runeBlockedAtDeath=false;u.silkActedRound=undefined;u.silkFemaleReactRound=undefined;} }
    const startStats = new Map([...ours, ...foes].map(u => [u, { dealt: u.dealt, healed: u.healed, added: u.angerAdded, spent: u.angerSpent, palsy: u.palsyCount, stun: u.stunCount, silence: u.silenceCount }]));
    /**
     * ★ **每一关各自最多 `MAX_ROUND` 轮**（用这一关自己的计数，不能用全局 `round` 当界 ——
     *   全局 `round` 是跨关累加的，拿它算上界会让后面几关的回合数越算越少）。
     */
    let roundsThisStage = 0;
    while (roundsThisStage < maxRounds) {
      roundsThisStage++;
      round++;
      // A role-wide method remains active when a particular bearer falls. A
      // single assignment per side prevents stacking once for every deployed hero.
      for(const [side,enemy]of [[ours,foes],[foes,ours]]) {
        const weaken=round>=3?enemy.find(u=>u.heroMethod?.weaken)?.heroMethod?.weaken:undefined;
        for(const unit of side)unit.methodWeaken=weaken?{...weaken}:undefined;
      }
      const actions: Record<string, unknown>[] = [];
      const tacticsActions = new Map<BattleUnit, number>();
      const tacticsRepeatBarriers = new Map<BattleUnit, number>();
      const tacticsReceivedAnger = new Map<BattleUnit, number>();
      const tacticsReactivations = new Map<BattleUnit, number>();
      const tacticsStatusCosts: { target: BattleUnit; loss: number; shield: number }[] = [];
      const tacticsClears: { target: BattleUnit; bid: number; source: BattleUnit; endAngerDown?: number }[] = [];
      const tacticsBarrierCopies: { target: BattleUnit; amount: number }[] = [];
      const invincibilityWakeups:{target:BattleUnit;bid:number;buff:NonNullable<ReturnType<BattleUnit['buffs']['get']>>}[]=[];
      const cutShieldAnger:{source:BattleUnit;target:BattleUnit;amount:number}[]=[];
      const silkEnemySkills:BattleUnit[]=[];
      for (const unit of [...ours, ...foes]) {
        unit.silkRound = round;
        unit.onSilkSkillCast=()=>silkEnemySkills.push(unit);
        unit.onInvincibilityAttempt=()=>{
          if(![...unit.buffs.keys()].some(bid=>buffInfoOf(ctx,bid)?.effType===24))return true;
          for(const observer of ours.includes(unit)?foes:ours) if(isLiving(observer,hp)&&!observer.buffs.has(1331)&&
            observer.silk?.linkedInvincibleBlockChance&&silkProc(observer,unit,9060120,observer.silk.linkedInvincibleBlockChance))return false;
          return true;
        };
        unit.onBuffCleared = (bid, buff) => {
          if ([7, 13, 15].includes(buffInfoOf(ctx, bid)?.effType ?? 0))
            unit.invincible = [...unit.buffs.keys()].some(id => [7, 13, 15].includes(buffInfoOf(ctx, id)?.effType ?? 0));
          tacticsClears.push({ target: unit, bid, source: buff.src, endAngerDown: buff.endAngerDown });
        };
        unit.onBarrierAdded = amount => tacticsBarrierCopies.push({ target: unit, amount });
        unit.onInvincibilityGranted=()=>{
          if(!isLiving(unit,hp)||unit.buffs.has(1331))return;
          for(const [bid,buff]of [...unit.buffs])if(buffInfoOf(ctx,bid)?.effType===38&&
            !(buff.src.silk?.sleepUnwakeableByInvincibility&&!buff.noDamageTraits)) {
            clearStatus(unit,bid);invincibilityWakeups.push({target:unit,bid,buff});
          }
        };
        unit.onCutShieldGiven=target=>{
          if(unit.silk?.cutShieldAnger&&round>=unit.silk.cutShieldAngerFromRound&&groupOf(unit)===groupOf(target))
            cutShieldAnger.push({source:unit,target,amount:unit.silk.cutShieldAnger});
        };
        unit.onStatusAttempt = bid => {
          const pct = unit.talents?.tacticsStatusLifeCostPct;
          if (!pct || unit.unyieldActive || ![1, 2, 5, 6, 8, 26].includes(buffInfoOf(ctx, bid)?.effType ?? 0)) return true;
          const before = hp.get(unit.id) ?? 0, cost = Math.round(unit.hp_max * pct / 100);
          if (before < cost || before <= 0) return true;
          hp.set(unit.id, before - cost);
          tacticsStatusCosts.push({ target: unit, loss: cost, shield: unit.shield });
          if (before === cost) clearDeadState(ctx, unit);
          return false;
        };
      }
      const lifecycleBuffs: Record<string, unknown>[] = [];
      let order = 0;
      const alive = (list: BattleUnit[]): BattleUnit[] => list.filter((u) => isLiving(u, hp));
      if (round === 1) for (const unit of alive([...ours,...foes])) {
        if (!unit.silk?.openingControlShield || unit.buffs.has(10501) || unit.buffs.has(1331)) continue;
        const bid = 10501, autoId = ++autoIdSeq.v;
        unit.buffs.set(bid, { src: unit, autoId, duration: 1, left: 1, roundEnd: round, immuneTypes: [1,5,6] });
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 1,
          auto_id: autoId, buff_id: bid, stack: 1, duration: 1, duration_left: 1, caster_id: unit.id, caster_group: ours.includes(unit) ? 1 : 2,
          target_id: unit.id, target_group: ours.includes(unit) ? 1 : 2, target_change_effs: [] }] });
      }
      if (round === 1) for (const source of alive([...ours, ...foes])) {
        const status = source.talents?.openingIntimidation;
        if (!status || source.buffs.has(1331)) continue;
        const group = ours.includes(source) ? 1 : 2;
        const target = alive(group === 1 ? foes : ours).sort((a,b) => b.atk - a.atk || a.pos - b.pos || a.id - b.id)[0];
        const roll = ((Math.imul(source.id, 83492791) ^ Math.imul(target?.id ?? 0, 104729)) >>> 0) % 100;
        if (!target || !attemptStatus(ctx, target, 10951, source, status.chance, roll)) continue;
        const bid = 10951; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
        setBattleBuff(ctx, target, bid, { left: status.rounds, duration: status.rounds, roundEnd: status.rounds, src: source, autoId,
          damageCut: status.damageCut, critDamageCut: status.critDamageCut });
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 1,
          auto_id: autoId, buff_id: bid, stack: 1, duration: status.rounds, duration_left: status.rounds,
          caster_id: source.id, caster_group: group, target_id: target.id, target_group: group === 1 ? 2 : 1, target_change_effs: [] }] });
      }
      // A new stage rebuilds native actors, including zero-HP father protection.
      if (gi > 0 && roundsThisStage === 1) for (const u of ours.filter(u => u.unyieldActive)) {
        actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
          skill_id: 0, self_type: 1, self_id: u.id, self_group: 1, self_change_effs: [{ key: 23, val: 1 }],
          target_id: u.id, target_group: 1, target_change_effs: [] }] });
      }
      if (round === 1) for (const unit of alive([...ours, ...foes])) {
        if (!unit.openingShieldPct) continue;
        const bid = 1512; const autoId = ++autoIdSeq.v;
        unit.buffs.set(bid, { left: MAX_ROUND + 1, duration: MAX_ROUND + 1, src: unit, autoId });
        const delta = replaceShield(unit, bid, unit.hp_max * unit.openingShieldPct / 100);
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1,
          action_type: 1, auto_id: autoId, buff_id: bid, stack: 1,
          duration: MAX_ROUND + 1, duration_left: MAX_ROUND + 1,
          caster_id: unit.id, caster_group: ours.includes(unit) ? 1 : 2,
          target_id: unit.id, target_group: ours.includes(unit) ? 1 : 2,
          target_change_effs: [{ key: 44, val: delta }] }] });
      }
      if (round === 1) for (const unit of alive([...ours, ...foes])) {
        if (!unit.talents?.firstRoundInvincible) continue;
        const bid = 10201; const autoId = ++autoIdSeq.v;
        const duration = 1 + (mazeValue(unit, 69) ? 1 : 0);
        // This unremovable shield lasts for whole rounds, regardless of speed.
        setBattleBuff(ctx,unit,bid,{left:duration,duration,roundEnd:duration,src:unit,autoId});unit.invincible=true;
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1,
          action_type: 1, auto_id: autoId, buff_id: bid, stack: 1, duration, duration_left: duration,
          caster_id: unit.id, caster_group: ours.includes(unit) ? 1 : 2,
          target_id: unit.id, target_group: ours.includes(unit) ? 1 : 2, target_change_effs: [] }] });
      }
      if (round === 1) for (const source of alive([...ours, ...foes])) {
        const pct = source.talents?.openingTeamDamagePct ?? 0;
        if (!pct) continue;
        const group = ours.includes(source) ? 1 : 2;
        const bid = pct === 12 ? 933 : 932;
        for (const target of alive(group === 1 ? ours : foes)) {
          const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          target.buffs.set(bid, { left: 1, duration: 1, src: source, autoId, value: pct, roundEnd: 1 });
          lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1,
            action_type: 1, auto_id: autoId, buff_id: bid, stack: 1, duration: 1, duration_left: 1,
            caster_id: source.id, caster_group: group, target_id: target.id, target_group: group, target_change_effs: [] }] });
        }
      }
      // 每关客户端重建单位；将跨关仍有效的增益先恢复，再播放本回合持续效果。
      if (gi > 0 && roundsThisStage === 1) {
        for (const u of alive(ours)) for (const [bid, buff] of u.buffs) {
          lifecycleBuffs.push({ order: ++order, buff_play_list: [{
            order: 0, sub_order: 1, action_type: 1, auto_id: buff.autoId ?? 0,
            buff_id: bid, stack: buff.stack ?? 1, duration: buff.duration ?? buff.left,
            duration_left: buff.left, caster_id: buff.src.id,
            caster_group: groupOf(buff.src), target_id: u.id, target_group: 1,
            target_change_effs: buff.shieldLeft ? [{ key: 44, val: buff.shieldLeft }] : [],
          }] });
        }
      }

      // Reference dungeon replay: stun 101 applied after hero 1 acted in round 1
      // suppresses its round 2 turn (left=0), then clears before round 3.
      // Burn 801 also ticks immediately before its target's turn, including the
      // application round when the target has not acted yet.
      const beforeTurn = (actor: BattleUnit) => {
      for (const u of [...ours, ...foes]) {
      if (!isLiving(u, hp)) {
        u.buffs.clear();
        continue;
      }
      if (u.buffs.has(1331)) continue;
      for (const [bid, rec] of [...u.buffs.entries()]) {
        if (!isLiving(u, hp)) break;
        const bi = buffInfoOf(ctx, bid);
        if (rec.roundEnd !== undefined) continue;
        // Beneficial barriers expire on the caster's turn (reference buff 304).
        // Target-based control and periodic effects consume the target's turns.
        const casterClock = bi && [3, 7, 10, 13, 15, 16, 19, 25, 32, 40, 41].includes(bi.effType);
        if ((casterClock ? rec.src : u) !== actor) continue;
        const hpBeforeTick = hp.get(u.id) ?? u.hp;
        let poisonDrain = 0;
        let emittedUnyieldDamage = false;
        const emitBuff = (actionType: number, delta = 0) => {
          lifecycleBuffs.push({ order: ++order, buff_play_list: [{
            order: 0, sub_order: 1, action_type: actionType,
            auto_id: rec.autoId ?? 0, buff_id: bid, stack: rec.stack ?? 1,
            duration: rec.duration ?? rec.left, duration_left: Math.max(0, rec.left),
            caster_id: rec.src.id, caster_group: groupOf(rec.src),
            target_id: u.id, target_group: ours.includes(u) ? 1 : 2,
            // Positive periodic healing is only consumed as key 5 by the native client.
            target_change_effs: delta === 0 ? [] : indirectEffects(u.shield, delta > 0 ? EFF_HP : 27, delta),
          }] });
        };
        if (bi && [27, 30, 34, 42].includes(bi.effType)) continue;
        rec.left -= 1;
        const turnEffect = bi && (DOT_TYPES.has(bi.effType) ||
          [1, 5, 6, 23, 24, 26, 31, 33, 38, 43].includes(bi.effType));
        if (rec.left < 0 || (!turnEffect && rec.left === 0)) {
          const shieldLoss = removeShield(u, bid);
          // Clear frames do not consume key 44 in the native client; publish it first.
          if (shieldLoss) lifecycleBuffs.push({ order: ++order, buff_play_list: [{
            order: 0, sub_order: 1, action_type: 2, auto_id: rec.autoId ?? 0, buff_id: bid,
            stack: rec.stack ?? 1, duration: rec.duration ?? rec.left, duration_left: 0,
            caster_id: rec.src.id, caster_group: groupOf(rec.src),
            target_id: u.id, target_group: ours.includes(u) ? 1 : 2,
            target_change_effs: [{ key: 44, val: -shieldLoss }] }] });
          emitBuff(0);
          u.buffs.delete(bid);
          if (bi?.effType === 32) u.onStealthRemoved?.();
          healOnShieldRemoval(u, bid, rec.src);
          if (bi?.effType === 1 && rec.endAngerDown) grantAnger(rec.src, u, -rec.endAngerDown);
          if (bi && [7, 13, 15].includes(bi.effType)) {
            u.invincible = [...u.buffs.keys()].some(id => [7, 13, 15].includes(buffInfoOf(ctx, id)?.effType ?? 0));
          }
          continue;
        }
        if (bi && DOT_TYPES.has(bi.effType)) {
          // Buffs 801/802 omit their power. The actual burn skill descriptions
          // (3040102, 3050202, 3050802, 3050902, 3051602) all specify 20% ATK.
          const pct = Number(rec.value ?? (bi.desc.match(/(\d+)\s*%/) ?? [])[1] ?? (bi.effType === 8 ? 20 : 100)) / 100;
          const delta = bi.effType === 4 ? healingAmount(rec.src, u,
            rec.src.atk * pct + rec.src.hp_max * (rec.healHpPct ?? 0) / 100) : Math.max(1, Math.round(rec.src.atk * pct *
              challengeDamageFactor(rec.src) *
              ([2, 8].includes(bi.effType) ? Math.max(0, 1 - ((u.talents?.dotDamageCutPct ?? 0) + (u.silk?.dotCutPct ?? 0)) / 100) * (1 + (rec.silkDotPct ?? 0) / 100) : 1)));
          const before = hp.get(u.id) ?? u.hp;
          if (bi.effType === 4 && !u.unyieldActive) {
            const after = Math.min(u.hp_max, before + delta);
            hp.set(u.id, after);
            rec.src.healed += after - before;
            const hot = rec.src.talents?.tacticsHotAnger;
            if (hot && after > before && groupOf(rec.src) === groupOf(u) && isLiving(rec.src, hp) &&
              mazeRoll(rec.src, u, bid, hot.chance)) grantAnger(rec.src, rec.src, hot.amount);
          } else if (bi.effType !== 4 && !u.invincible) {
            const loss = damageLoss(u, before, delta);
            hp.set(u.id, Math.max(0, before - loss));
            recordDamage(rec.src, u, loss, rec.noDamageTraits ? 0 : Math.min(before,loss),rec.damageTargetCapacity ?? 1);
            if (bi.effType === 2) poisonDrain = Math.min(before, loss) * (rec.src.silk?.poisonDrainPct ?? 0) / 100;
            if (u.unyieldActive && loss) { emitBuff(2, -loss); emittedUnyieldDamage = true; }
          }
        }
        const hpDelta = (hp.get(u.id) ?? u.hp) - hpBeforeTick;
        if (hpDelta !== 0) emitBuff(2, hpDelta);
        else if (turnEffect && !emittedUnyieldDamage) emitBuff(2);
        if (poisonDrain > 0) mazeHeal(rec.src, rec.src, poisonDrain);
        if (silkDamageEvents.length) flushPending(); else flushSilkDrain();
        if (!isLiving(u, hp)) {
          clearDeadState(ctx, u);
        }
      }
      }
    };

    const ourAlive = alive(ours);
    const foeAlive = alive(foes);
    if (ourAlive.length === 0 || foeAlive.length === 0) {
      // 持续伤害可直接结束战斗，致死帧仍必须下发给客户端。
      if (lifecycleBuffs.length) roundList.push({ round, skill_action_list: [], buff_action_list: lifecycleBuffs });
      break;
    }

    /**
     * ★★ `order` 只在**动作真正生成后**才自增。
     *   `++order` 作为实参传进去的话，`buildAction` 返回 null（眩晕跳过 / 治疗量为 0 /
     *   没有目标）时号也被消耗 → order 出现缺口 → 客户端游标走到缺口时
     *   `t` 仍为 true → `m_curRoundIndex++` → **本回合提前结束，后面的动作静默消失**
     *   （不是跳过该动作！）。校验不变量：每回合的 order 必须严格等于 1..N。
     */
    /**
     * ★★★ 本回合双方的出手动作（`skill_action_list`）按速度统一排序。
     *
     * 客户端回合是全体单位的一条行动队列：速度高的单位先出手，
     * 速度相同时先按站位交错，同站位再由 PVE 玩家方先手，最后按 id 稳定破平局。不能把双方
     * 强行拆成两个循环，否则慢速玩家会在快速敌人之后错误地整队出手。
     */
    const roundBuffs: PendingBuff[] = [];
    const reactions: HitReaction[] = [];
    const silkDeathHits = new Map<BattleUnit,number>();
    const silkDamageEvents: {source:BattleUnit;target:BattleUnit;anger:number;hpPct:number}[] = [];
    for (const source of [...ours,...foes]) {
      source.onSilkDamage=undefined;
      if(!source.silk?.abnormalAngerLoss&&!source.silk?.abnormalHpPct)continue;
      const angerUsed=new Set<BattleUnit>(),damageUsed=new Set<BattleUnit>();
      source.onSilkDamage=(target,_damage,maxTargets)=>{
        if(!isLiving(source,hp)||!isLiving(target,hp)||source.buffs.has(1331)||target.buffs.has(1331))return;
        const types=new Set([...target.buffs.keys()].map(bid=>buffInfoOf(ctx,bid)?.effType ?? 0));
        const anger=source.silk?.abnormalAngerLoss&&!angerUsed.has(target)&&[2,1,6,5,24,31,33].some(type=>types.has(type))?source.silk.abnormalAngerLoss:0;
        const count=[8,2,1,6,5,26,24,31,33].filter(type=>types.has(type)).length;
        const hpPct=source.silk?.abnormalHpPct&&!damageUsed.has(target)&&count?Math.min(3,count)*source.silk.abnormalHpPct/Math.max(1,maxTargets):0;
        if(anger)angerUsed.add(target);if(hpPct)damageUsed.add(target);
        if(anger||hpPct)silkDamageEvents.push({source,target,anger,hpPct});
      };
    }
    for (const unit of [...ours, ...foes]) unit.onStealthRemoved = () => {
      const side = ours.includes(unit) ? ours : foes;
      const group = ours.includes(unit) ? 1 : 2;
      for (const source of alive(side).filter(u => u.talents?.stealthCleanse)) {
        const pool = alive(side).sort((a, b) => a.pos - b.pos || a.id - b.id);
        const seed = (Math.imul(round, 7919) ^ Math.imul(order + roundBuffs.length, 19349663) ^
          Math.imul(unit.id, 104729) ^ Math.imul(source.id, 83492791)) >>> 0;
        const target = pool[seed % pool.length];
        if (!target) continue;
        for (const [bid, buff] of [...target.buffs]) if ([1, 5, 6, 26].includes(buffInfoOf(ctx, bid)?.effType ?? 0)) {
          clearStatus(target, bid);
          roundBuffs.push({ order, actionType: 0, autoId: buff.autoId ?? 0, buffId: bid,
            stack: buff.stack ?? 1, duration: buff.duration ?? buff.left, durationLeft: 0,
            casterId: buff.src.id, casterGroup: groupOf(buff.src),
            targetId: target.id, targetGroup: group });
        }
      }
    };
    const linkedAnger: { observer: BattleUnit; amount: number }[] = [];
    const linkedAngerUsed = new Map<BattleUnit, number>();
    const tacticsAngerLossQueue: BattleUnit[] = [];
    const tacticsAngerLossUsed = new Map<BattleUnit, number>();
    for (const unit of [...ours, ...foes]) unit.onAngerLoss = amount => {
      if (amount > 0) tacticsAngerLossQueue.push(unit);
    };
    for (const unit of [...ours, ...foes]) unit.onAngerGain = amount => {
      if (![...unit.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 24)) return;
      for (const observer of alive(ours.includes(unit) ? foes : ours)) {
        if (observer.talents?.linkAnger) linkedAnger.push({ observer, amount });
      }
    };
    // Apply each status to the playback immediately after the action that caused it.
    // Buff and skill actions must occupy separate, consecutive order numbers.
    const mazeBuff = (unit: BattleUnit, bid: number, duration: number, pctShield = 0, source = unit, invincibilityChecked = false) => {
      if (!invincibilityChecked && !canAcquireInvincibility(unit,buffInfoOf(ctx,bid)?.effType ?? 0)) return;
      const old = unit.buffs.get(bid); const autoId = old?.autoId ?? ++autoIdSeq.v;
      unit.buffs.set(bid, { left: duration, duration, src: source, autoId,
        roundEnd: round + duration - 1, shieldLeft: old?.shieldLeft ?? 0 });
      if([7,13,15].includes(buffInfoOf(ctx,bid)?.effType ?? 0))unit.onInvincibilityGranted?.();
      const shieldDelta = pctShield ? replaceShield(unit, bid, unit.hp_max * pctShield / 100) : 0;
      lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1,
        action_type: 1, auto_id: autoId, buff_id: bid, stack: 1, duration, duration_left: duration,
        caster_id: source.id, caster_group: ours.includes(source) ? 1 : 2,
        target_id: unit.id, target_group: ours.includes(unit) ? 1 : 2,
        target_change_effs: shieldDelta ? [{ key: 44, val: shieldDelta }] : [] }] });
    };
    const syncMazeGuards = () => {
      for (const unit of [...ours, ...foes]) if (unit.maze?.guardianPending) {
        unit.maze.guardianPending = false; unit.maze.guardianEndRound = round;
        const permission=unit.silkGuardianInvincible; unit.silkGuardianInvincible=undefined;
        if(permission!==false&&isLiving(unit,hp))mazeBuff(unit,40050,1,0,unit,permission===true);
      }
    };
    const mazeEffect = (source: BattleUnit, target: BattleUnit, key: number, val: number) => {
      if (!val) return;
      actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
        skill_id: 0, self_type: 1, self_id: source.id, self_group: ours.includes(source) ? 1 : 2,
        self_change_effs: [], target_id: target.id, target_group: ours.includes(target) ? 1 : 2,
        target_change_effs: key === EFF_HP && val < 0 ? indirectEffects(target.shield, key, val,
          isLiving(target,hp) || !target.unyieldUsed && (target.talents?.unyieldRounds??0)>0 ? target.shield : 0) : [{ key, val }] }] });
    };
    const mazeHeal = (source: BattleUnit, target: BattleUnit, amount: number) => {
      if (!isLiving(target, hp) || target.unyieldActive) return;
      const before = hp.get(target.id) ?? 0;
      const gain = Math.max(0, Math.min(target.hp_max - before, healingAmount(source, target, amount)));
      hp.set(target.id, before + gain); source.healed += gain; mazeEffect(source, target, EFF_HP, gain);
    };
    const flushSilkDrain = () => {
      for (const source of [...ours,...foes]) {
        const damage = source.silkDrainPending ?? 0;
        source.silkDrainPending = 0;
        if (damage > 0) mazeHeal(source,source,damage * (source.silk?.damageDrainPct ?? 0) / 100);
      }
    };
    const healOnShieldRemoval = (target: BattleUnit, bid: number, caster: BattleUnit) => {
      if (!isLiving(target, hp) || target.unyieldActive || target.buffs.has(1331)) return;
      const type = buffInfoOf(ctx, bid)?.effType ?? 0;
      if (type === 3 && caster.talents?.cutExpiryHealPct)
        mazeHeal(caster, target, target.hp_max * caster.talents.cutExpiryHealPct / 100);
      if (![7, 13, 15].includes(type)) return;
      for (const source of alive(ours.includes(target) ? ours : foes)) {
        const heal = source.talents?.invincibleRemovalHeal;
        if (heal?.realm === target.realm && !source.buffs.has(1331))
          mazeHeal(source, target, target.hp_max * heal.pct / 100);
      }
    };
    const mazeDamage = (source: BattleUnit, target: BattleUnit, amount: number, nonlethal = false) => {
      if (!isLiving(target, hp) || target.invincible) return;
      const before = hp.get(target.id) ?? 0;
      const loss = damageLoss(target, before, nonlethal ? Math.min(amount*atticIncoming(target), Math.max(0, before - 1)) : amount, !nonlethal);
      hp.set(target.id, Math.max(0, before - loss)); recordDamage(source, target, loss, Math.min(before,loss));
      mazeEffect(source, target, EFF_HP, -loss);
      if (!isLiving(target, hp)) clearDeadState(ctx, target);
      syncMazeGuards();
    };
    const mazeRollValue = (source: BattleUnit, target: BattleUnit, salt: number) =>
      ((Math.imul(round, 73856093) ^ Math.imul(order + salt, 19349663) ^
        Math.imul(source.id, 83492791) ^ Math.imul(target.id, 104729)) >>> 0) % 100;
    const mazeRoll = (source: BattleUnit, target: BattleUnit, salt: number, chance: number) => mazeRollValue(source, target, salt) < chance;
    const tacticsCleanse = (target: BattleUnit) => {
      for (const [bid, buff] of [...target.buffs]) if ([1, 2, 5, 6, 8, 26].includes(buffInfoOf(ctx, bid)?.effType ?? 0)) {
        clearStatus(target, bid);
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 0,
          auto_id: buff.autoId ?? 0, buff_id: bid, stack: buff.stack ?? 1, duration: buff.duration ?? buff.left, duration_left: 0,
          caster_id: buff.src.id, caster_group: groupOf(buff.src), target_id: target.id, target_group: groupOf(target), target_change_effs: [] }] });
      }
    };
    const tacticsBarrier = (source: BattleUnit, target: BattleUnit, amount: number, copied = false, additive = false) => {
      if (amount <= 0 || !isLiving(target, hp) || target.unyieldActive || target.buffs.has(1331) || source.buffs.has(1331)) return;
      const bid = 1001; const old = target.buffs.get(bid); const autoId = old?.autoId ?? ++autoIdSeq.v;
      // No duration is stated for these barriers: retain them until consumed.
      target.buffs.set(bid, { left: MAX_ROUND, duration: MAX_ROUND, src: source, autoId,
        shieldLeft: old?.shieldLeft ?? 0, roundEnd: Number.MAX_SAFE_INTEGER });
      const shieldDelta = replaceShield(target, bid, amount, copied, additive);
      lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 1,
        auto_id: autoId, buff_id: bid, stack: 1, duration: MAX_ROUND, duration_left: MAX_ROUND,
        caster_id: source.id, caster_group: groupOf(source), target_id: target.id, target_group: groupOf(target),
        target_change_effs: shieldDelta ? [{ key: 44, val: shieldDelta }] : [] }] });
    };
    const mazeAttr = (unit: BattleUnit, key: number, pct: number) => {
      unit.combatAttrs ??= new Map(); unit.combatAttrs.set(key, (unit.combatAttrs.get(key) ?? 0) + pct * 100);
    };
    for (const unit of foes) unit.onSkillStart = actionOrder => {
      const recipients = alive(ours).filter(u => mazeValue(u, 45) && !u.maze!.shieldTriggered);
      if (!recipients.length) return;
      for (const target of ours) if (target.maze) target.maze.shieldTriggered = true;
      for (const target of recipients) {
        const bid = 40040; const autoId = ++autoIdSeq.v;
        target.buffs.set(bid, { left: 1, duration: 1, src: target, autoId, roundEnd: round });
        const shieldDelta = replaceShield(target, bid, target.hp_max * mazeValue(target, 45) / 100);
        roundBuffs.push({ order: actionOrder, beforeAction: true, autoId, buffId: bid, stack: 1,
          duration: 1, durationLeft: 1, casterId: target.id, casterGroup: 1,
          targetId: target.id, targetGroup: 1, shieldDelta });
      }
    };
    const flushPending = () => {
      syncMazeGuards();
      for (const pb of roundBuffs.splice(0)) {
        let buffOrder = ++order;
        if (pb.beforeAction) {
          buffOrder = pb.order;
          for (const frame of [...actions, ...lifecycleBuffs]) if (Number(frame.order) >= buffOrder) frame.order = Number(frame.order) + 1;
        }
        if (pb.action) { actions.push({ ...pb.action, order: buffOrder }); continue; }
        if (pb.indirect) {
          actions.push({ order: buffOrder, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
            skill_id: 0, self_type: 1, self_id: pb.casterId, self_group: pb.casterGroup,
            self_change_effs: [], target_id: pb.targetId, target_group: pb.targetGroup,
            target_change_effs: [...(pb.shieldDelta ? [{ key: 44, val: pb.shieldDelta }] : []),
              ...indirectEffects(pb.bypassShield ?? 0, EFF_HP, pb.hpDelta ?? 0, pb.restoreShield ?? pb.bypassShield ?? 0)] }] });
          continue;
        }
        lifecycleBuffs.push({ order: buffOrder, buff_play_list: [{
        order: 0, sub_order: 1, action_type: pb.actionType ?? 1,
        auto_id: pb.autoId, buff_id: pb.buffId, stack: pb.stack,
        duration: pb.duration, duration_left: pb.durationLeft,
        caster_id: pb.casterId, caster_group: pb.casterGroup,
        target_id: pb.targetId, target_group: pb.targetGroup,
        target_change_effs: [
          ...(pb.shieldDelta ? [{ key: 44, val: pb.shieldDelta }] : []),
          ...(pb.hpDelta ? indirectEffects(pb.bypassShield ?? 0, pb.hpDelta > 0 ? EFF_HP : 27, pb.hpDelta) : []),
        ],
      }] });
      }
      for(const {target,bid,buff}of invincibilityWakeups.splice(0))lifecycleBuffs.push({order:++order,buff_play_list:[{
        order:0,sub_order:1,action_type:0,auto_id:buff.autoId ?? 0,buff_id:bid,stack:buff.stack ?? 1,
        duration:buff.duration ?? buff.left,duration_left:0,caster_id:buff.src.id,caster_group:groupOf(buff.src),
        target_id:target.id,target_group:groupOf(target),target_change_effs:[]}]});
      for(const {source,target,amount}of cutShieldAnger.splice(0))if(isLiving(source,hp)&&isLiving(target,hp))grantAnger(source,target,amount);
      for(const actor of silkEnemySkills.splice(0)) {
        if(!isLiving(actor,hp)||actor.buffs.has(1331))continue;
        for(const observer of alive(ours.includes(actor)?foes:ours)) {
          if(observer.buffs.has(1331)||!observer.silk?.weakSkillStackChance)continue;
          const entry=[...actor.buffs].find(([bid])=>buffInfoOf(ctx,bid)?.effType===43);
          if(!entry)break;
          const [bid,previous]=entry;
          if(!attemptStatus(ctx,actor,bid,observer,observer.silk.weakSkillStackChance))continue;
          const duration=Math.max(1,previous.duration ?? previous.left),stack=Math.min(3,(previous.stack ?? 1)+1);
          const buff=setBattleBuff(ctx,actor,bid,{...previous,src:observer,left:duration,duration,stack,noDamageTraits:false,
            ...(previous.roundEnd!==undefined?{roundEnd:round+duration-1}:{})});
          lifecycleBuffs.push({order:++order,buff_play_list:[{order:0,sub_order:1,action_type:1,auto_id:buff.autoId ?? 0,
            buff_id:bid,stack,duration,duration_left:buff.left,caster_id:observer.id,caster_group:groupOf(observer),
            target_id:actor.id,target_group:groupOf(actor),target_change_effs:[]}]});
        }
      }
      while(silkDamageEvents.length) {
        const {source,target,anger,hpPct}=silkDamageEvents.shift()!;
        if(!isLiving(source,hp)||!isLiving(target,hp)||source.buffs.has(1331)||target.buffs.has(1331))continue;
        if(anger&&!angerReductionImmune(ctx,target,source)) {
          const loss=Math.min(target.anger,anger);
          if(loss){target.anger-=loss;target.angerSpent+=loss;target.onAngerLoss?.(loss);mazeEffect(source,target,EFF_ANGER,-loss);}
        }
        if(hpPct&&!source.buffs.has(10701))mazeDamage(source,target,lifeDamage(target,target.hp_max*hpPct/100)*(1-(target.silk?.indirectCutPct ?? 0)/100));
      }
      for (const event of tacticsStatusCosts.splice(0)) {
        actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
          skill_id: 0, self_type: 1, self_id: event.target.id, self_group: groupOf(event.target), self_change_effs: [],
          target_id: event.target.id, target_group: groupOf(event.target),
          target_change_effs: indirectEffects(event.shield, EFF_HP, -event.loss) }] });
      }
      while (tacticsClears.length) {
        const event = tacticsClears.shift()!, type = buffInfoOf(ctx, event.bid)?.effType ?? 0;
        healOnShieldRemoval(event.target, event.bid, event.source);
        if (type === 1 && event.endAngerDown) grantAnger(event.source, event.target, -event.endAngerDown);
        if (type === 2 && groupOf(event.source) !== groupOf(event.target) && event.source.talents?.tacticsPoisonClearDamagePct &&
          !event.source.buffs.has(1331) && !event.source.buffs.has(10701))
          mazeDamage(event.source, event.target, lifeDamage(event.target, event.target.hp_max * event.source.talents.tacticsPoisonClearDamagePct / 100));
        if (![1, 2, 5, 6, 8, 26].includes(type)) continue;
        for (const observer of alive(groupOf(event.target) === 1 ? ours : foes)) {
          if (observer === event.target || !observer.talents?.tacticsAllyClearSame || observer.buffs.has(1331)) continue;
          for (const [bid, buff] of [...observer.buffs]) if (buffInfoOf(ctx, bid)?.effType === type) {
            clearStatus(observer, bid);
            lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 0,
              auto_id: buff.autoId ?? 0, buff_id: bid, stack: buff.stack ?? 1, duration: buff.duration ?? buff.left, duration_left: 0,
              caster_id: buff.src.id, caster_group: groupOf(buff.src), target_id: observer.id, target_group: groupOf(observer), target_change_effs: [] }] });
          }
        }
      }
      for (const event of tacticsBarrierCopies.splice(0)) for (const observer of alive(groupOf(event.target) === 1 ? foes : ours)) {
        if (observer.talents?.tacticsCopyBarrierPct)
          tacticsBarrier(observer, observer, event.amount * observer.talents.tacticsCopyBarrierPct / 100, true);
      }
      while (tacticsAngerLossQueue.length) {
        const target = tacticsAngerLossQueue.shift()!;
        for (const observer of alive(ours.includes(target) ? foes : ours)) {
          const bonus = observer.talents?.tacticsEnemyAngerLoss;
          const used = tacticsAngerLossUsed.get(observer) ?? 0;
          if (!bonus || used >= bonus.cap || observer.buffs.has(1331)) continue;
          tacticsAngerLossUsed.set(observer, used + 1); grantAnger(observer, observer, bonus.amount);
        }
      }
      while (linkedAnger.length) {
        const { observer, amount } = linkedAnger.shift()!;
        const used = linkedAngerUsed.get(observer) ?? 0;
        const add = Math.min(amount, 3 - used);
        if (add <= 0 || !isLiving(observer, hp)) continue;
        linkedAngerUsed.set(observer, used + add);
        grantAnger(observer, observer, add);
      }
      flushSilkDrain();
      if(silkDamageEvents.length)flushPending();
    };
    const flushReactions = () => {
      for (const event of reactions.splice(0)) {
        const { source, attacker, sourceGroup, attackerGroup, damage, normal } = event;
        const talent = source.talents ??= battleTalentsOf(ctx.world.deps.data, source);
        if (damage > 0 && sourceGroup !== attackerGroup) {
          if (isLiving(source, hp) && source.silk?.cleanseChance && silkProc(source, attacker, 113, source.silk.cleanseChance)) {
            for (const [bid, buff] of [...source.buffs]) if ([31, 24, 33].includes(buffInfoOf(ctx, bid)?.effType ?? 0)) {
              clearStatus(source, bid);
              roundBuffs.push({ order, actionType: 0, autoId: buff.autoId ?? 0, buffId: bid, stack: buff.stack ?? 1,
                duration: buff.duration ?? buff.left, durationLeft: 0, casterId: buff.src.id,
                casterGroup: groupOf(buff.src), targetId: source.id, targetGroup: sourceGroup });
            }
          }
          if (isLiving(attacker, hp) && source.silk?.hitWeakenChance && silkProc(source, attacker, 132, source.silk.hitWeakenChance))
            grantSilkBonus(attacker.silkState ??= {}, 'weaken', source.silk.hitWeakenPct, round, 2, source.silk.hitWeakenPct * 4, true);
        }
        const plays: Record<string, unknown>[] = [];
        const effect = (target: BattleUnit, group: number, key: number, val: number) => {
          if (!val) return;
          plays.push({ order: 0, sub_order: 1, action_type: 1, skill_id: 0,
            self_type: 1, self_id: source.id, self_group: sourceGroup, self_change_effs: [],
            target_id: target.id, target_group: group, target_change_effs: val < 0 && key === EFF_HP
              ? indirectEffects(target.shield, key, val) : [{ key, val }] });
        };
        if (normal && talent.normalHitAngerDown > 0 && !angerReductionImmune(ctx, attacker, source) && isLiving(attacker, hp)) {
          const loss = Math.min(attacker.anger, talent.normalHitAngerDown);
          attacker.anger -= loss; attacker.angerSpent += loss; effect(attacker, attackerGroup, EFF_ANGER, -loss);
          if (loss > 0) attacker.onAngerLoss?.(loss);
        }
        const runeReceiveAnger = activeRune(source).normalAnger?.receive ?? 0;
        if (normal && damage > 0 && (talent.normalReceiveAnger || runeReceiveAnger) && isLiving(source, hp)) {
          increaseAnger(source, talent.normalReceiveAnger + runeReceiveAnger);
          effect(source, sourceGroup, EFF_ANGER, talent.normalReceiveAnger + runeReceiveAnger);
        }
        if (damage > 0 && sourceGroup !== attackerGroup && event.attackerBurning && talent.burningReceiveAnger && isLiving(source, hp))
          grantAnger(source, source, talent.burningReceiveAnger);
        if (damage > 0 && sourceGroup !== attackerGroup && talent.tacticsGenderReaction && genderOf(attacker) === 2 && isLiving(source, hp)) {
          increaseAnger(source, talent.tacticsGenderReaction.femaleAnger);
          effect(source, sourceGroup, EFF_ANGER, talent.tacticsGenderReaction.femaleAnger);
        }
        if (damage > 0 && (hp.get(source.id) ?? 0) <= 0 && !source.unyieldActive &&
          !(source.talents?.unyieldRounds && !source.unyieldUsed) && talent.deathStun && isLiving(attacker, hp) && attemptStatus(ctx, attacker, 101, source)) {
          const bid = 101; const duration = 1; const autoId = attacker.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          setBattleBuff(ctx, attacker, bid, { left: duration, duration, src: source, autoId });
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration, durationLeft: duration,
            casterId: source.id, casterGroup: sourceGroup, targetId: attacker.id, targetGroup: attackerGroup });
        }
        for (const status of talent.receiveStatus) {
          if (status.livingOnly && (damage <= 0 || sourceGroup === attackerGroup || !isLiving(source, hp) || source.buffs.has(1331))) continue;
          if (!isLiving(attacker, hp) || (status.trigger === 'normal' && !normal) ||
            (status.trigger === 'skill' && normal)) continue;
          const roll = ((Math.imul(round + 1, 0x85ebca6b) ^ Math.imul(order, 0xc2b2ae35) ^
            Math.imul(source.id, 7919) ^ Math.imul(attacker.id, 104729)) >>> 0) % 100;
          const duration = status.rounds ?? 2;
          const bid = findBuffByDesc(ctx, `添加${status.name}状态，持续${duration}回合`);
          if (!bid) continue;
          const recipients = status.adjacentUnburned
            ? alive(attackerGroup === 1 ? ours : foes).filter(unit => unit === attacker ||
              ![...unit.buffs.keys()].some(id => buffInfoOf(ctx, id)?.effType === 8) &&
              Math.abs(Math.floor((unit.pos - 1) / 3) - Math.floor((attacker.pos - 1) / 3)) +
              Math.abs((unit.pos - 1) % 3 - (attacker.pos - 1) % 3) === 1) : [attacker];
          for (const recipient of recipients) {
            if (!attemptStatus(ctx, recipient, bid, source, status.chance, roll)) continue;
            const autoId = recipient.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
            const appliedBuff = setBattleBuff(ctx, recipient, bid, { left: duration, duration, src: source, autoId,
              ...(status.name === '中毒' && talent.dotPowerPct ? { value: talent.dotPowerPct } : {}) });
            roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: appliedBuff.duration ?? duration, durationLeft: appliedBuff.left,
              casterId: source.id, casterGroup: sourceGroup, targetId: recipient.id, targetGroup: attackerGroup });
          }
        }
        const reflectPct = talent.reflectPct + (source.silk?.reflectBonusPct ?? 0);
        if (damage > 0 && reflectPct > 0 && !attacker.invincible) {
          const before = hp.get(attacker.id) ?? 0;
          const loss = damageLoss(attacker, before, Math.min(damage * reflectPct / 100, source.hp_max * 1.5) *
            (1 - (attacker.silk?.indirectCutPct ?? 0) / 100));
          hp.set(attacker.id, Math.max(0, before - loss)); recordDamage(source, attacker, loss, Math.min(before,loss)); effect(attacker, attackerGroup, EFF_HP, -loss);
          if (loss === before) clearDeadState(ctx, attacker);
        }
        const selfDrain = normal ? talent.receiveSelfDrain?.normal : talent.receiveSelfDrain?.skill;
        if (damage > 0 && selfDrain && isLiving(source, hp) && !source.unyieldActive) {
          const before = hp.get(source.id) ?? 0;
          const gain = Math.min(source.hp_max - before, healingAmount(source, source, damage * selfDrain / 100));
          if (gain > 0) { hp.set(source.id, before + gain); source.healed += gain; effect(source, sourceGroup, EFF_HP, gain); }
        }
        if (damage > 0 && talent.receiveHealPct > 0) {
          const recipients = (sourceGroup === 1 ? alive(ours) : alive(foes)).filter(u => !u.unyieldActive && !u.buffs.has(1331))
            .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos || a.id - b.id)
            .slice(0, talent.receiveHealCount);
          for (const unit of recipients) {
            const before = hp.get(unit.id) ?? 0;
            const gain = Math.min(unit.hp_max - before, healingAmount(source, unit, damage * talent.receiveHealPct / 100, false, true));
            hp.set(unit.id, before + gain); source.healed += gain; effect(unit, sourceGroup, EFF_HP, gain);
            if (talent.receiveHealRealm?.clearPoison && unit.realm === talent.receiveHealRealm.realm) {
              for (const [bid, buff] of [...unit.buffs]) if (buffInfoOf(ctx, bid)?.effType === 2) {
                clearStatus(unit, bid);
                roundBuffs.push({ order, actionType: 0, autoId: buff.autoId ?? 0, buffId: bid, stack: buff.stack ?? 1,
                  duration: buff.duration ?? buff.left, durationLeft: 0, casterId: buff.src.id,
                  casterGroup: groupOf(buff.src), targetId: unit.id, targetGroup: sourceGroup });
              }
            }
          }
        }
        if (plays.length) actions.push({ order: ++order, skill_play_list: plays });
        if (damage > 0 && sourceGroup !== attackerGroup && attacker.talents?.tacticsDamageBarrierPct)
          tacticsBarrier(attacker, attacker, damage * attacker.talents.tacticsDamageBarrierPct / 100);
        if (damage > 0 && sourceGroup !== attackerGroup && attacker.talents?.tacticsDamageHealCut && isLiving(source, hp)) {
          const cut = attacker.talents.tacticsDamageHealCut;
          mazeBuff(source, 10601, cut.rounds, 0, attacker);
        }
        if (damage > 0 && talent.tacticsReceiveReactivate && isLiving(source, hp) && !source.buffs.has(1331)) {
          const bonus = talent.tacticsReceiveReactivate, used = tacticsReactivations.get(source) ?? 0;
          const missing = Math.max(0, source.hp_max - (hp.get(source.id) ?? 0));
          const chance = Math.min(100, bonus.chance + Math.floor(missing * 100 / source.hp_max / bonus.step) * bonus.bonus);
          if (used < bonus.cap && mazeRoll(source, attacker, 8000320, chance)) {
            tacticsReactivations.set(source, used + 1);
            turnQueue.splice(turnIndex + 1, 0, { unit: source, group: sourceGroup, foeGroup: attackerGroup });
          }
        }
        if (damage > 0 && sourceGroup !== attackerGroup && talent.tacticsReceiveAllyBarrierPct) {
          const target = alive(sourceGroup === 1 ? ours : foes).filter(u => u !== source)
            .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos || a.id - b.id)[0];
          if (target) tacticsBarrier(source, target, damage * talent.tacticsReceiveAllyBarrierPct / 100);
        }
        if (damage > 0 && sourceGroup !== attackerGroup && event.critical && talent.tacticsCritTeamBarrier && isLiving(source, hp)) {
          const bonus = talent.tacticsCritTeamBarrier;
          if (mazeRoll(source, attacker, 8000321, bonus.chance)) for (const target of alive(sourceGroup === 1 ? ours : foes))
            tacticsBarrier(source, target, target.hp_max * bonus.pct / 100 * (target.realm === source.realm ? 1 + bonus.realmBonus / 100 : 1));
        }
        if (event.singleSkill && damage > 0 && talent.tacticsSingleSkillHealPct && isLiving(source, hp))
          mazeHeal(source, source, source.hp_max * talent.tacticsSingleSkillHealPct / 100);
        if (damage > 0 && talent.tacticsReceiveTeamAnger && isLiving(source, hp) && !source.buffs.has(1331)) {
          const bonus = talent.tacticsReceiveTeamAnger, used = tacticsReceivedAnger.get(source) ?? 0;
          if (used < bonus.cap) {
            tacticsReceivedAnger.set(source, used + 1);
            for (const target of alive(sourceGroup === 1 ? ours : foes)) grantAnger(source, target, bonus.amount);
          }
        }
        if (!normal && damage > 0 && talent.receiveSkillHealHpPct) {
          const lowest = (sourceGroup === 1 ? alive(ours) : alive(foes)).filter(u => !u.unyieldActive && !u.buffs.has(1331))
            .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos)[0];
          if (lowest) mazeHeal(source, lowest, lowest.hp_max * talent.receiveSkillHealHpPct / 100);
        }
        if (damage > 0 && ours.includes(attacker)) {
          if (round === 1 && mazeValue(attacker, 24)) for (const target of alive([...ours, ...foes])) {
            if (target !== source) mazeDamage(attacker, target, damage * mazeValue(attacker, 24) / 100);
          }
          if (mazeValue(attacker, 25) && mazeRoll(attacker, source, 25, mazeValue(attacker, 25)))
            mazeDamage(attacker, source, attacker.atk);
          if (normal && !attacker.normal_info.isHeal && mazeValue(attacker, 34) && isLiving(source, hp) &&
            mazeRoll(attacker, source, 34, mazeValue(attacker, 34))) {
            source.maze ??= { groups: new Map(), frontCollapse: 0, poison: [] };
            source.maze.poison.push({ source: attacker, attack: attacker.atk * mazeValue(attacker, 34, 1) / 100 });
            mazeBuff(source, 40060, MAX_ROUND + 1, 0, attacker);
            const poison = source.buffs.get(40060)!; poison.stack = source.maze.poison.length;
            (lifecycleBuffs.at(-1)!.buff_play_list as any[])[0].stack = poison.stack;
          }
          for (const g of [35, 36]) if (mazeValue(attacker, g) && isLiving(source, hp) &&
            mazeRoll(attacker, source, g, mazeValue(attacker, g))) {
            const pct = mazeValue(attacker, g, 1); const key = g === 35 ? 22 : 23;
            mazeAttr(source, key, -pct);
            if (mazeValue(attacker, g === 35 ? 36 : 35)) mazeAttr(attacker, key, pct);
          }
        }
        flushPending();
      }
      resolveDeaths();
    };
    const turnQueue = [
      ...ourAlive.map((unit) => ({ unit, group: 1, foeGroup: 2 })),
      ...foeAlive.map((unit) => ({ unit, group: 2, foeGroup: 1 })),
    ].sort((a, b) =>
      b.unit.speed - a.unit.speed ||
      a.unit.pos - b.unit.pos ||
      a.group - b.group ||
      a.unit.id - b.unit.id
    );
    const indirect = (unit: BattleUnit, bid: number, buff: ReturnType<BattleUnit['buffs']['get']>, amount: number) => {
      if (!buff) return;
      const before = hp.get(unit.id) ?? 0;
      // Restraint suppresses attack-triggered indirect hits, not ticks from
      // existing fatigue, sleep or torn statuses on another unit's clock.
      const loss = unit.invincible ? 0 : damageLoss(unit, before, amount);
      if (!loss) return;
      hp.set(unit.id, Math.max(0, before - loss)); recordDamage(buff.src, unit, loss, buff.noDamageTraits ? 0 : Math.min(before,loss),buff.damageTargetCapacity ?? 1);
      lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1,
        action_type: 2, auto_id: buff.autoId ?? 0, buff_id: bid, stack: buff.stack ?? 1,
        duration: buff.duration ?? buff.left, duration_left: buff.left,
        caster_id: buff.src.id, caster_group: groupOf(buff.src),
        target_id: unit.id, target_group: ours.includes(unit) ? 1 : 2,
        target_change_effs: indirectEffects(unit.shield, 27, -loss) }] });
      if (loss === before) clearDeadState(ctx, unit);
    };
    let onArtifactDeath: (dead: BattleUnit) => void = () => {};
    const deathFollowups: { unit: BattleUnit; rate: number; hpPct: number }[] = [];
    let drainDeathFollowups = () => {};
    let fatigueAfter: (attacker: BattleUnit, action: Record<string, unknown>) => void = () => {};
    let resolvingDeaths = false;
    const runeThresholds = () => {
      for(const unit of alive([...ours,...foes])){
        if(!isLiving(unit,hp)||unit.buffs.has(1331)||unit.unyieldActive)continue;
        const effects=activeRune(unit),state=unit.runeState??={},nowHp=()=>hp.get(unit.id)??0;
        const guard=effects.lowInvincibility;
        if(guard&&nowHp()*100<unit.hp_max*guard.below&&(state.guardAt===undefined||round-state.guardAt>=guard.cooldown)){
          state.guardAt=round;state.guardDamageEnd=round+guard.damageRounds-1;
          if(canAcquireInvincibility(unit,7)){mazeBuff(unit,701,guard.rounds,0,unit,true);unit.invincible=true;}
        }
        const recovery=effects.lowHeal;
        if(recovery&&nowHp()*100<unit.hp_max*recovery.below&&(state.healAt===undefined||round-state.healAt>=recovery.cooldown)){
          state.healAt=round;mazeHeal(unit,unit,unit.hp_max*recovery.self/100);
          const target=alive(ours.includes(unit)?ours:foes).filter(u=>!u.buffs.has(1331)).sort((a,b)=>(hp.get(a.id)??0)/a.hp_max-(hp.get(b.id)??0)/b.hp_max||a.pos-b.pos||a.id-b.id)[0];
          if(target)mazeHeal(unit,target,target.hp_max*recovery.ally/100);
        }
        const revenge=effects.revenge;
        if(revenge&&nowHp()*100<unit.hp_max*revenge.below&&(state.revengeAt===undefined||round-state.revengeAt>=revenge.cooldown)){
          state.revengeAt=round;
          const pool=alive(ours.includes(unit)?foes:ours).filter(u=>!u.buffs.has(1331));
          // One independently seeded permutation per trigger; no duplicate targets.
          const ranked=pool.map(u=>({u,key:(()=>{let h=Math.imul(u.id,104729)^Math.imul(unit.id,83492791)^Math.imul(round,73856093);h^=h>>>16;h=Math.imul(h,0x85ebca6b);return h>>>0})()})).sort((a,b)=>a.key-b.key||a.u.pos-b.u.pos);
          if(!unit.buffs.has(10701))for(const {u}of ranked.slice(0,revenge.count))mazeDamage(unit,u,lifeDamage(u,u.hp_max*revenge.pct/100)*challengeDamageFactor(unit)*Math.max(0,1-(u.silk?.indirectCutPct??0)/100));
        }
      }
    };
    const resolveDeaths = () => {
      syncMazeGuards();
      if (resolvingDeaths) return;
      resolvingDeaths = true;
      try {
        runeThresholds();
        for (const unit of [...ours, ...foes]) {
          const before = unit.tacticsBeforeDamage; unit.tacticsBeforeDamage = undefined;
          const current = hp.get(unit.id) ?? 0; const t = unit.talents!;
          if (before === undefined || current <= 0 || unit.unyieldActive || unit.buffs.has(1331)) continue;
          const recovery = t.tacticsLowHpHeal;
          if (recovery && before >= unit.hp_max * recovery.below / 100 && current < unit.hp_max * recovery.below / 100 && unit.tacticsLowHealRound !== round) {
            unit.tacticsLowHealRound = round; tacticsCleanse(unit); mazeHeal(unit, unit, unit.hp_max * recovery.heal / 100);
          }
          if (t.tacticsLowHpBarrierPct && before >= unit.hp_max * .5 && current < unit.hp_max * .5 && unit.tacticsLowBarrierRound !== round) {
            unit.tacticsLowBarrierRound = round; tacticsBarrier(unit, unit, unit.hp_max * t.tacticsLowHpBarrierPct / 100);
          }
        }
        const executioner = alive(ours).find(u => mazeValue(u, 22));
        if (executioner) for (const target of alive(foes)) if ((hp.get(target.id) ?? 0) / target.hp_max < mazeValue(executioner, 22) / 100)
          mazeDamage(executioner, target, hp.get(target.id) ?? 0);
        // A death skill may kill another unit or reflection may kill its caster.
        // Mark each death before executing it so nested reaction flushes cannot repeat it.
        for (;;) {
          const dead = [...ours, ...foes].find(u => (hp.get(u.id) ?? 0) <= 0 && !u.deathHandled);
          if (!dead) break;
          dead.deathHandled = true;
          const group = ours.includes(dead) ? 1 : 2; const side = group === 1 ? ours : foes;
          const enemy = group === 1 ? foes : ours;
          const talent = dead.talents!;
          // One party-wide reaction per actual death, never one copy per surviving owner.
          if(dead.soulBook?.deathHeal||dead.soulBook?.deathBarrier)for(const target of alive(side).filter(u=>u!==dead&&!u.buffs.has(1331))){
            mazeHeal(target,target,target.hp_max*(dead.soulBook.deathHeal??0)/100);
            tacticsBarrier(target,target,target.hp_max*(dead.soulBook.deathBarrier??0)/100,false,true);
          }
          const father = !dead.unyieldUsed && talent.unyieldRounds > 0;
          const encounterRevive = talent.runeDungeon?.selfRevive;
          const deaths = dead.encounterDeaths ?? 0;
          if (encounterRevive) dead.encounterDeaths = deaths + 1;
          const selfRevive = !father && !dead.revivalBanned && encounterRevive &&
            mazeRoll(dead, dead, 11151 + deaths, Math.max(0, encounterRevive.chance - deaths * encounterRevive.decrease));
          const reviver = father || dead.revivalBanned ? undefined : selfRevive ? dead : alive(side).find(u =>
            (u.reviveCount ?? (u.reviveUsed ? 1 : 0)) < (mazeValue(u, 76) ? 2 : 1) && (u.talents?.revivePct ?? 0) > 0);
          if (reviver && !selfRevive) { reviver.reviveUsed = true; reviver.reviveCount = (reviver.reviveCount ?? 0) + 1; }
          const deathSkill = talent.deathSkill;
          // Flags belong on the fatal frame: the native client scans them before damage.
          const frames = [...actions, ...lifecycleBuffs].sort((a, b) => Number(b.order) - Number(a.order));
          const fatalFrame = frames.find(a => ((a.skill_play_list ?? a.buff_play_list ?? []) as any[]).some(p =>
            p.target_group === group && p.target_id === dead.id && p.target_change_effs.some((e: any) => [2, 3, 5, 26, 27, 31, 41].includes(e.key) && e.val < 0)));
          const fatal = fatalFrame && ((fatalFrame.skill_play_list ?? fatalFrame.buff_play_list) as any[]).find(p =>
            p.target_group === group && p.target_id === dead.id && p.target_change_effs.some((e: any) => [2, 3, 5, 26, 27, 31, 41].includes(e.key) && e.val < 0));
          if (fatal && (father || deathSkill || reviver)) {
            if ((father || deathSkill) && fatalFrame!.buff_play_list) {
              // Buff pre-scanning only recognizes key 40. Arm key 14 in a separate
              // property frame before the lethal DOT, while the actor still exists.
              const beforeOrder = Number(fatalFrame!.order);
              for (const frame of [...actions, ...lifecycleBuffs]) if (Number(frame.order) >= beforeOrder) frame.order = Number(frame.order) + 1;
              order++;
              actions.push({ order: beforeOrder, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
                skill_id: 0, self_type: 1, self_id: dead.id, self_group: group, self_change_effs: [],
                target_id: dead.id, target_group: group, target_change_effs: [{ key: father ? 23 : 14, val: 1 }] }] });
            } else fatal.target_change_effs.push({ key: father ? 23 : deathSkill ? 14 : 40, val: 1 });
          }
          if (father) {
            dead.unyieldActive = true; dead.unyieldUsed = true;
            dead.unyieldEndRound = round + talent.unyieldRounds - 1;
            dead.revivalBanned = true;
            continue;
          }
          onArtifactDeath(dead);
          if(fatal)for(const observer of alive(side))if(activeRune(observer).allyDeathDamage){const state=observer.runeState??={};state.deathStacks=(state.deathStacks??0)+1;}
          if(fatal&&!dead.runeBlockedAtDeath&&dead.runeCombat?.revenge){
            const target=alive(enemy).filter(u=>!u.buffs.has(1331)).sort((a,b)=>b.atk-a.atk||a.pos-b.pos||a.id-b.id)[0];
            if(target)mazeDamage(dead,target,lifeDamage(target,target.hp_max*dead.runeCombat.revenge.death/100)*challengeDamageFactor(dead)*Math.max(0,1-(target.silk?.indirectCutPct??0)/100));
          }
          if(fatal)for(const observer of alive(side))if(observer.silk?.allyDeathIndirectPct&&!observer.buffs.has(1331))
            observer.silkAllyDeathStacks=Math.min(observer.silk.allyDeathIndirectCap,(observer.silkAllyDeathStacks ?? 0)+1);
          const silk = dead.silk;
          if (fatal && silk?.deathStrikeHpPct) {
            const target = alive(enemy).filter(u=>!u.buffs.has(1331)).sort((a,b)=>b.atk-a.atk||a.pos-b.pos||a.id-b.id)[0];
            if (target) {
              const hits=silkDeathHits.get(target) ?? 0,before=hp.get(target.id) ?? 0;
              mazeDamage(dead,target,lifeDamage(target,target.hp_max*silk.deathStrikeHpPct/100)*Math.pow(.5,hits)*(1-(target.silk?.indirectCutPct ?? 0)/100));
              if ((hp.get(target.id) ?? 0)<before) silkDeathHits.set(target,hits+1);
            }
          }
          if (silk?.deathAngerChance) for (const target of alive(enemy)) {
            if (silkProc(dead, target, 114, silk.deathAngerChance)) grantAnger(dead, target, -silk.deathAngerLoss);
          }
          if (silk?.deathTeamCutPct) for (const target of alive(side))
            grantSilkBonus(target.silkState ??= {}, 'deathCut', silk.deathTeamCutPct, round, 1, Infinity);
          if (silk?.deathTeamDamageChance && silkProc(dead, dead, 119, silk.deathTeamDamageChance)) for (const target of alive(side))
            grantSilkBonus(target.silkState ??= {}, 'deathDamage', silk.deathTeamDamagePct, round, 2, Infinity, true);
          if (dead.sleepingAtDeath) for (const source of alive(enemy)) {
            const status = source.talents?.sleepDeathStatus;
            if (!status || source.buffs.has(1331)) continue;
            const candidates = alive(side).filter(u => u !== dead &&
              ![...u.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 38));
            if (!candidates.length) continue;
            const index = ((Math.imul(round, 0x85ebca6b) ^ Math.imul(order, 0xc2b2ae35) ^
              Math.imul(source.id, 7919) ^ Math.imul(dead.id, 104729)) >>> 0) % candidates.length;
            const target = candidates[index]; const bid = 10901;
            if (!attemptStatus(ctx, target, bid, source, status.chance, mazeRollValue(source, dead, dead.id))) continue;
            const autoId = ++autoIdSeq.v;
            setBattleBuff(ctx, target, bid, { left: status.rounds, duration: status.rounds, src: source, autoId });
            roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: status.rounds, durationLeft: status.rounds,
              casterId: source.id, casterGroup: group === 1 ? 2 : 1, targetId: target.id, targetGroup: group });
          }
          for (const observer of alive(enemy)) {
            const follow = observer.talents?.enemyDeathSkill;
            if (follow && !observer.buffs.has(1331)) deathFollowups.push({ unit: observer, ...follow });
          }
          for (const observer of alive(side)) {
            const bonus = observer.talents?.tacticsAllyDeathDamage;
            if (!bonus || (observer.tacticsDeathStacks ?? 0) >= bonus.cap) continue;
            observer.tacticsDeathStacks = (observer.tacticsDeathStacks ?? 0) + 1;
            observer.damageStackPct = (observer.damageStackPct ?? 0) + bonus.pct;
          }
          if (talent.tacticsDeathAngerShare) {
            const recipients = alive(side).filter(u => u !== dead);
            const amount = Math.max(1, Math.floor(dead.anger * 2 / Math.max(1, recipients.length)));
            for (const target of recipients) grantAnger(dead, target, amount);
          }
          const killerGroup = Number(fatal?.self_group ?? fatal?.caster_group);
          for (const observer of alive(enemy)) {
            const t = observer.talents!;
            const pct = t.enemyDeathDamagePct + (dead.weakAtDeath && killerGroup === (group === 1 ? 2 : 1) ? t.weakKillDamagePct : 0);
            if (pct) observer.damageStackPct = (observer.damageStackPct ?? 0) + pct;
          }
          if (dead.suppressedAtDeath) for (const observer of alive(enemy)) {
            const chance = observer.talents!.suppressionTransferChance * alive(enemy).filter(u => u.realm === 4).length;
            if (!chance) continue;
            const row = Math.floor((dead.pos - 1) / 3); const col = (dead.pos - 1) % 3;
            for (const target of alive(side).filter(u => u !== dead &&
              Math.abs(Math.floor((u.pos - 1) / 3) - row) + Math.abs((u.pos - 1) % 3 - col) === 1 &&
              [...u.buffs.keys()].some(bid => [15, 7, 13, 2, 24, 1, 5, 6, 26].includes(buffInfoOf(ctx, bid)?.effType ?? 0)))) {
              if (!attemptStatus(ctx, target, 2301, observer, Math.min(100, chance), mazeRollValue(observer, target, dead.id))) continue;
              const bid = 2301; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
              setBattleBuff(ctx, target, bid, { src: observer, left: 1, duration: 1, autoId });
              roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: 1, durationLeft: 1,
                casterId: observer.id, casterGroup: group === 1 ? 2 : 1, targetId: target.id, targetGroup: group });
            }
          }
          if (dead.tornAtDeath) for (const observer of alive(enemy)) {
            const pct = observer.talents?.tornDeathHealPct ?? 0;
            if (pct) for (const target of alive(enemy)) mazeHeal(observer, target, observer.atk * pct / 100);
          }
          const executor = dead.executionSource;
          if (executor?.talents?.executeSplashPct && isLiving(executor, hp)) {
            const row = Math.floor((dead.pos - 1) / 3); const col = (dead.pos - 1) % 3;
            const targets = alive(side).filter(u => u !== dead &&
              Math.abs(Math.floor((u.pos - 1) / 3) - row) + Math.abs((u.pos - 1) % 3 - col) === 1);
            if (targets.length) {
              const savedKills = executor.lastActionKills;
              const savedBurningKills = executor.lastBurningKills;
              const cast = buildAction(ctx, executor, targets, alive(enemy), group === 1 ? 2 : 1, group,
                order + 1, hp, roundBuffs, autoIdSeq, battleCfg, round, false, reactions,
                { kind: 'skill', noTraits: true, noAnger: true, passive: true, targetTeam: alive(side),
                  info: { ...defaultSkillInfo(), scope: FoeScope.all, rate: executor.talents.executeSplashPct * 100, isMagic: true } });
              if (cast) { order++; actions.push(cast); flushPending(); flushReactions(); }
              executor.lastActionKills = savedKills; executor.lastBurningKills = savedBurningKills;
            }
          }
          for (const unit of alive(ours)) {
            const pct = mazeValue(unit, group === 2 ? 37 : 38);
            if (pct) {
              mazeAttr(unit, 22, pct); mazeAttr(unit, 23, pct);
              mazeBuff(unit, group === 2 ? 40030 : 40031, MAX_ROUND + 1);
            }
            if (unit.pos > 3 && !alive(ours).some(u => u.pos <= 3) && !unit.maze?.frontCollapse && mazeValue(unit, 21)) {
              unit.maze!.frontCollapse = mazeValue(unit, 21); mazeAttr(unit, 23, unit.maze!.frontCollapse);
            }
          }
          if (dead.maze?.vulnerabilityRound === round) {
            const candidates = alive(side).filter(u => u !== dead);
            const target = candidates[((Math.imul(round, 7919) ^ Math.imul(dead.id, 104729)) >>> 0) % candidates.length];
            if (target?.maze) {
              target.maze.vulnerabilityRound = round; target.maze.vulnerabilityPct = dead.maze.vulnerabilityPct;
              mazeBuff(target, 40080, 1);
            }
          }
          if (deathSkill) {
            const info = talent.deathBurnStun ? { ...dead.anger_info, buffId: 101, buffChance: 100, buffRounds: 1, requiresBurn: true } : dead.anger_info;
            const cast = buildAction(ctx, dead, alive(enemy), alive(side), group, group === 1 ? 2 : 1,
              order + 1, hp, roundBuffs, autoIdSeq, battleCfg, round, true, reactions,
              { kind: 'skill', noTraits: true, noAnger: true, allowDead: true, info });
            if (cast) {
              // Native death casters leave via useSkillDead before attrChangeBack;
              // healing (key 5) must therefore execute in a separate property action.
              const healing: any[] = [];
              for (const play of cast.skill_play_list as any[]) {
                const gains = play.target_change_effs.filter((e: any) => e.key === EFF_HP && e.val > 0);
                if (!gains.length) continue;
                play.target_change_effs = play.target_change_effs.filter((e: any) => !gains.includes(e));
                healing.push({ ...play, skill_id: 0, self_change_effs: [], target_change_effs: gains });
              }
              order++; actions.push(cast);
              if (healing.length) actions.push({ order: ++order, skill_play_list: healing });
              flushPending(); flushReactions();
            }
            if (talent.deathHealPct) {
              const plays: any[] = [];
              for (const target of alive(side).filter(u => !u.unyieldActive)) {
                const before = hp.get(target.id) ?? 0; const gain = Math.min(target.hp_max - before, Math.round(target.hp_max * talent.deathHealPct / 100));
                if (!gain) continue;
                hp.set(target.id, before + gain); dead.healed += gain;
                plays.push({ order: 0, sub_order: 1, action_type: 1, skill_id: 0, self_type: 1,
                  self_id: dead.id, self_group: group, self_change_effs: [], target_id: target.id,
                  target_group: group, target_change_effs: [{ key: EFF_HP, val: gain }] });
              }
              if (plays.length) actions.push({ order: ++order, skill_play_list: plays });
            }
          }
          if (reviver) {
            const pct = selfRevive ? encounterRevive!.hpPct : dead.realm === reviver.realm ? reviver.talents!.reviveRealmPct : reviver.talents!.revivePct;
            const restored = Math.max(1, Math.round(dead.hp_max * pct / 100));
            hp.set(dead.id, restored); dead.deathHandled = false; dead.tornAtDeath = false; dead.weakAtDeath = false; dead.suppressedAtDeath = false; dead.sleepingAtDeath = false; dead.runeBlockedAtDeath = false;
            dead.executionSource = undefined; reviver.healed += restored;
            if (dead.silk?.reviveAttackPct) grantSilkBonus(dead.silkState ??= {}, 'reviveAttack', dead.silk.reviveAttackPct, round, 2);
            if (dead.silk?.reviveEvasionPct) grantSilkBonus(dead.silkState ??= {}, 'reviveEvasion', dead.silk.reviveEvasionPct, round, 2);
            actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
              skill_id: 0, self_type: 1, self_id: reviver.id, self_group: group, self_change_effs: [],
              target_id: dead.id, target_group: group, target_change_effs: [{ key: 11, val: 1 },
                { key: 44, val: -dead.hp_max }, { key: 13, val: restored }] }] });
            // The native friend-target branch ignores key 39. Rebuild with key 13,
            // then clear the revival reservation through the revived actor's own attrs.
            actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
              skill_id: 0, self_type: 1, self_id: dead.id, self_group: group,
              self_change_effs: [{ key: 39, val: restored }], target_id: dead.id,
              target_group: group, target_change_effs: [] }] });
          }
          for (const observer of alive(side).filter(u => u !== dead && u.talents?.allyDeathSkill)) {
            for (let repeat = 0; repeat < (observer.talents!.allyDeathRepeat ? 2 : 1); repeat++) {
              const targets = alive(enemy).filter(u => [...u.buffs.keys()].some(bid => [31, 24, 2, 8, 1, 5, 6, 26].includes(buffInfoOf(ctx, bid)?.effType ?? 0)))
                .sort((a, b) => (hp.get(a.id) ?? 0) / a.hp_max - (hp.get(b.id) ?? 0) / b.hp_max || a.pos - b.pos).slice(0, 1);
              if (!targets.length || !isLiving(observer, hp)) break;
              const cast = buildAction(ctx, observer, targets, alive(side), group, group === 1 ? 2 : 1, order + 1,
                hp, roundBuffs, autoIdSeq, battleCfg, round, true, reactions, { kind: 'skill', noTraits: true, noAnger: true, targetTeam: alive(enemy),
                  info: { ...defaultSkillInfo(), rate: observer.anger_info.rate * .5, isMagic: false } });
              if (!cast) break;
              order++; actions.push(cast); flushPending(); flushReactions();
              if (repeat === 0) grantAnger(observer, observer, 2);
              fatigueAfter(observer,cast);
              if (!(observer.lastActionKills ?? 0)) break;
            }
          }
        }
        // Stealth ends immediately when every other ally has fallen.
        for (const side of [ours, foes]) {
          const living = alive(side);
          if (living.length !== 1) continue;
          const unit = living[0];
          for (const [bid, buff] of [...unit.buffs]) if (buffInfoOf(ctx, bid)?.effType === 32) {
            clearStatus(unit, bid);
            roundBuffs.push({ order, actionType: 0, autoId: buff.autoId ?? 0, buffId: bid,
              stack: buff.stack ?? 1, duration: buff.duration ?? buff.left, durationLeft: 0,
              casterId: buff.src.id, casterGroup: groupOf(buff.src),
              targetId: unit.id, targetGroup: ours.includes(unit) ? 1 : 2 });
            unit.onStealthRemoved?.();
          }
        }
        flushPending();
      } finally { resolvingDeaths = false; }
    };
    const critTriggers = new Set<string>();
    const grantAnger = (source: BattleUnit, target: BattleUnit, amount: number,fromSkill=false) => {
      if (!amount || !isLiving(target, hp) || target.buffs.has(1331) || source.buffs.has(1331) || source !== target &&
        [...target.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 31)) return;
      const delta = Math.max(-target.anger, Math.trunc(amount));
      if (delta < 0 && source !== target && angerReductionImmune(ctx, target, source)) return;
      if (!delta) return;
      if (delta > 0) {increaseAnger(target, delta);if(fromSkill&&isLiving(source,hp))atticSupport(source,target,delta,round);}
      else { target.anger += delta; target.angerSpent -= delta; target.onAngerLoss?.(-delta); }
      actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
        skill_id: 0, self_type: 1, self_id: source.id, self_group: ours.includes(source) ? 1 : 2,
        self_change_effs: [], target_id: target.id, target_group: ours.includes(target) ? 1 : 2,
        target_change_effs: [{ key: EFF_ANGER, val: delta }] }] });
    };
    const reactivationChains = new Map<object, number[]>();
    let currentTurn: object = {};
    let turnIndex = 0;
    fatigueAfter = (attacker: BattleUnit, action: Record<string, unknown>) => {
      const first = (action.skill_play_list as Record<string, unknown>[])[0];
      if (Number(first?.skill_id) <= 0) return;
      if(isLiving(attacker,hp)&&!attacker.buffs.has(1331)&&[...attacker.buffs.keys()].some(bid=>buffInfoOf(ctx,bid)?.effType===24)) {
        for(const observer of alive(ours.includes(attacker)?foes:ours)) if(!observer.buffs.has(1331)&&observer.silk?.linkedActionAngerChance&&
          !angerReductionImmune(ctx,attacker,observer)&&silkProc(observer,attacker,9060110,observer.silk.linkedActionAngerChance)) {
          const loss=Math.min(1,attacker.anger);
          if(loss){attacker.anger-=loss;attacker.angerSpent+=loss;attacker.onAngerLoss?.(loss);mazeEffect(observer,attacker,EFF_ANGER,-loss);}
        }
      }
      const fatigued = [...attacker.buffs].filter(([bid]) => buffInfoOf(ctx, bid)?.effType === 33);
      const observers = alive(ours.includes(attacker) ? foes : ours).filter(unit => !unit.buffs.has(1331));
      for (const [bid, buff] of fatigued) {
        const before = hp.get(attacker.id) ?? 0;
        indirect(attacker,bid,buff,buff.src.atk*(buff.noDamageTraits?160:buff.src.silk?.fatiguePowerPct||160)/100);
        if ((hp.get(attacker.id) ?? 0) >= before || !isLiving(attacker, hp)) continue;
        const source = observers.filter(unit => unit.talents?.fatigueHealCut)
          .sort((a, b) => b.talents!.fatigueHealCut!.pct - a.talents!.fatigueHealCut!.pct || a.pos - b.pos)[0];
        if (!source || !attemptStatus(ctx, attacker, 10602, source)) continue;
        const cut = source.talents!.fatigueHealCut!, old = attacker.buffs.get(10602), stack = Math.min(cut.cap, (old?.stack ?? 0) + 1);
        const autoId = old?.autoId ?? ++autoIdSeq.v;
        attacker.buffs.set(10602, { left: cut.rounds, duration: cut.rounds, roundEnd: round + cut.rounds - 1,
          src: source, autoId, stack, value: cut.pct });
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 1,
          auto_id: autoId, buff_id: 10602, stack, duration: cut.rounds, duration_left: cut.rounds,
          caster_id: source.id, caster_group: groupOf(source), target_id: attacker.id, target_group: groupOf(attacker), target_change_effs: [] }] });
      }
      if (fatigued.length) for (const source of observers.filter(unit => unit.talents?.fatigueActionBarrierPct)) {
        const recipient = alive(ours.includes(source) ? ours : foes).filter(unit => !unit.unyieldActive)
          .sort((a, b) => (hp.get(a.id) ?? 0) / a.hp_max - (hp.get(b.id) ?? 0) / b.hp_max || a.pos - b.pos)[0];
        if (recipient) tacticsBarrier(source, recipient, recipient.hp_max * source.talents!.fatigueActionBarrierPct! / 100);
      }
      resolveDeaths();
    };
    const afterSoulBookAction = (attacker: BattleUnit, action: Record<string, unknown>) => {
      const group = ours.includes(attacker) ? 1 : 2; const foeGroup = group === 1 ? 2 : 1;
      const first = (action.skill_play_list as Record<string, unknown>[])[0];
      if (Number(first?.skill_id) <= 0 || !isLiving(attacker, hp)) return;
      const eligibleAllies = () => alive(group === 1 ? ours : foes).filter(u => !u.buffs.has(1331));
      const skill = first.skill_id === attacker.anger_skill;
      if(skill&&!attacker.buffs.has(1331)){
        const career=Number(ctx.world.deps.data.record<any>('hero_data','heroBase',attacker.base_id)?.career),book=attacker.soulBook;
        const plays=action.skill_play_list as any[];
        const hitIds=new Set<number>(action.soulBookTargets as number[] ?? []);
        if(book?.skillBarrier&&[3,4].includes(career)&&attacker.soulBarrierRound!==round&&hitIds.size){
          attacker.soulBarrierRound=round;
          const recipients=eligibleAllies().filter(u=>!u.unyieldActive).sort((a,b)=>mazeRollValue(attacker,a,8300)-mazeRollValue(attacker,b,8300)||a.pos-b.pos).slice(0,hitIds.size);
          for(const target of recipients)tacticsBarrier(attacker,target,attacker.hp_max*book.skillBarrier/100,false,true);
        }
        const damaged=new Set<number>(plays.filter(p=>p.target_group===foeGroup&&hitIds.has(p.target_id)&&p.target_change_effs.some((e:any)=>[2,3,5,26,27,31,41].includes(e.key)&&e.val<0)).map(p=>p.target_id));
        if(book?.skillStrike&&[1,2].includes(career)&&attacker.soulStrikeRound!==round&&damaged.size&&!attacker.buffs.has(10701)){
          attacker.soulStrikeRound=round;
          for(const target of alive(group===1?foes:ours).filter(u=>damaged.has(u.id)))mazeDamage(attacker,target,attacker.atk*book.skillStrike/100*challengeDamageFactor(attacker)*(1-(target.silk?.indirectCutPct??0)/100));
        }
      }
    };
    const afterAction = (attacker: BattleUnit, action: Record<string, unknown>, mode: 'turn' | 'repeatSkill' | 'followNormal' = 'turn', angerEffects = true) => {
      const group = ours.includes(attacker) ? 1 : 2; const foeGroup = group === 1 ? 2 : 1;
      const extra = mode === 'followNormal';
      const natural = mode === 'turn';
      const first = (action.skill_play_list as Record<string, unknown>[])[0];
      if (Number(first?.skill_id) <= 0 || !isLiving(attacker, hp)) return;
      const t = attacker.talents!;
      const eligibleAllies = () => alive(group === 1 ? ours : foes).filter(u => !u.buffs.has(1331));
      const skill = first.skill_id === attacker.anger_skill;
      afterSoulBookAction(attacker,action);
      if (skill && t.runeDungeon?.skillHealPct) mazeHeal(attacker, attacker, attacker.hp_max * t.runeDungeon.skillHealPct / 100);
      if (skill && t.runeDungeon?.skillStatus) {
        const status = t.runeDungeon.skillStatus;
        const targets = new Set<number>((action.skill_play_list as any[]).filter(p => p.target_group !== group).map(p => p.target_id));
        for (const target of alive(group === 1 ? foes : ours).filter(u => targets.has(u.id))) {
          if (!attemptStatus(ctx, target, status.id, attacker, status.chance)) continue;
          mazeBuff(target, status.id, status.rounds, 0, attacker);
          // Skill statuses expire on the target's turns, unlike round-end auras.
          delete target.buffs.get(status.id)!.roundEnd;
          // Use the shared status hooks, including poison power and healing prohibition.
          setBattleBuff(ctx, target, status.id, target.buffs.get(status.id)!);
        }
      }
      const selection=action.silkSkillSelection as {count:number;female:boolean}|undefined;
      if(skill&&selection) {
        if(selection.count<4&&attacker.silk?.fewerFourHealPct)mazeHeal(attacker,attacker,attacker.hp_max*attacker.silk.fewerFourHealPct/100);
        if(selection.female&&attacker.silk?.femaleReactivateChance&&attacker.silkFemaleReactRound!==round&&
          silkProc(attacker,attacker,9060150,attacker.silk.femaleReactivateChance)) {
          attacker.silkFemaleReactRound=round;
          const next={unit:attacker,group,foeGroup},chain=reactivationChains.get(currentTurn) ?? [];
          reactivationChains.set(next,[...chain,attacker.id]);turnQueue.splice(turnIndex+1,0,next);
        }
      }
      if (skill && attacker.silk?.skillAngerBarrierPct) for (const id of new Set<number>(action.silkSkillAngerTargets as number[] ?? [])) {
        const target=eligibleAllies().find(u=>u.id===id);
        if(target)tacticsBarrier(attacker,target,target.hp_max*attacker.silk.skillAngerBarrierPct/100);
      }
      if (natural) {
        const wearer = eligibleAllies().find(u => u !== attacker && u.realm === attacker.realm && u.silk?.allyReactivateChance);
        const chain = reactivationChains.get(currentTurn) ?? [];
        if (wearer && !chain.includes(wearer.id) && silkProc(wearer, attacker, 9060085, wearer.silk!.allyReactivateChance)) {
          const next = { unit: wearer, group, foeGroup };
          reactivationChains.set(currentTurn, [...chain, wearer.id]);
          reactivationChains.set(next, [...chain, wearer.id]);
          turnQueue.splice(turnIndex + 1, 0, next);
        }
      }
      if (skill && attacker.tacticsControlFailed && t.tacticsControlRefund) {
        const refund = Math.min(t.tacticsControlRefund.cap, Math.floor((attacker.tacticsSkillSpent ?? 0) * t.tacticsControlRefund.pct / 100));
        grantAnger(attacker, attacker, refund); attacker.tacticsControlFailed = false;
      }
      const plays = action.skill_play_list as any[];
      const enemiesHit = (group === 1 ? foes : ours).filter(u => plays.some(p => p.target_group === foeGroup && p.target_id === u.id && p.skill_id > 0 && !p.target_change_effs.some((e: any) => e.key === 1)));
      if (skill && t.tacticsSkillCleanseLowest) {
        const target = eligibleAllies().sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos || a.id - b.id)[0];
        if (target) tacticsCleanse(target);
      }
      if (skill && t.tacticsAngerRoundSkill && (attacker.tacticsSkillSpent ?? 0) > round) {
        const target = eligibleAllies().sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos || a.id - b.id)[0];
        if (target) tacticsCleanse(target);
      }
      if (skill && t.tacticsOverflowBarrierPct) for (const overheal of attacker.tacticsOverheals ?? [])
        tacticsBarrier(attacker, overheal.target, overheal.amount * t.tacticsOverflowBarrierPct / 100);
      attacker.tacticsOverheals = [];
      if (skill && t.tacticsSkillRealmBarrierPct) for (const target of eligibleAllies()) {
        if (target.realm === attacker.realm && plays.some(p => p.target_group === group && p.target_id === target.id && p.skill_id === attacker.anger_skill))
          tacticsBarrier(attacker, target, target.hp_max * t.tacticsSkillRealmBarrierPct / 100);
      }
      const kills = attacker.lastActionKills ?? 0;
      const effects: Record<string, unknown>[] = [];
      const addAnger = (unit: BattleUnit, amount: number) => {
        if (!angerEffects || !amount || !isLiving(unit, hp) || unit.buffs.has(1331)) return;
        if (unit !== attacker && [...unit.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 31)) return;
        increaseAnger(unit, amount);
        effects.push({ order: 0, sub_order: 1, action_type: 1, skill_id: 0,
          self_type: 1, self_id: attacker.id, self_group: group, self_change_effs: [],
          target_id: unit.id, target_group: group, target_change_effs: [{ key: EFF_ANGER, val: amount }] });
      };
      addAnger(attacker, ((natural ? t.actionAnger : 0) + (skill ? t.skillAnger : t.normalAnger + (activeRune(attacker).normalAnger?.after ?? 0))) +
        kills * (t.killAnger + (attacker.silk?.directKillAnger ?? 0)) + Number(action.silkLootedAnger ?? 0) +
        (skill&&selection ? attacker.silk?.skillAfterAnger ?? 0 : 0));
      if (skill && plays.some(p => p.target_group === group && p.target_id === attacker.id)) addAnger(attacker, t.skillSelfHealAnger);
      if (skill && t.skillRealmTopAnger) {
        const target = eligibleAllies().filter(u => u.realm === t.skillRealmTopAnger!.realm)
          .sort((a, b) => b.atk - a.atk || a.pos - b.pos)[0];
        if (target) addAnger(target, t.skillRealmTopAnger.amount);
      }
      if (skill && t.skillRealmTopDamage) {
        const bonus = t.skillRealmTopDamage;
        for (const target of eligibleAllies().filter(u => u.realm === bonus.realm)
          .sort((a, b) => b.atk - a.atk || a.pos - b.pos).slice(0, bonus.count)) {
          const bid = 909; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          target.buffs.set(bid, { left: bonus.rounds, duration: bonus.rounds, src: attacker, autoId, value: bonus.pct });
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: bonus.rounds, durationLeft: bonus.rounds,
            casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: group });
        }
      }
      if (skill && t.skillTeamDamage) {
        const bonus = t.skillTeamDamage;
        const bid = bonus.pct === 10 ? 937 : 936;
        for (const target of eligibleAllies()) {
          const career = Number(ctx.world.deps.data.record<any>('hero_data', 'heroBase', target.base_id)?.career);
          if (!mazeRoll(attacker, target, bid, career === 1 ? bonus.outputChance : bonus.chance)) continue;
          const old = target.buffs.get(bid);
          const stack = Math.min(bonus.cap, (old?.stack ?? 0) + 1);
          const autoId = old?.autoId ?? ++autoIdSeq.v;
          target.buffs.set(bid, { src: attacker, autoId, stack, left: bonus.rounds, duration: bonus.rounds, value: bonus.pct * stack });
          roundBuffs.push({ order, autoId, buffId: bid, stack, duration: bonus.rounds, durationLeft: bonus.rounds,
            casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: group });
        }
      }
      if (!extra && skill) {
        if (enemiesHit.some(u => genderOf(u) === 1)) addAnger(attacker, t.maleHitAnger);
        if (enemiesHit.some(u => genderOf(u) === 2)) {
          addAnger(attacker, t.femaleHitAnger);
          const highest = eligibleAllies().sort((a, b) => b.atk - a.atk || a.pos - b.pos)[0];
          if (highest) addAnger(highest, t.femaleAllyAnger);
        }
        if (round <= t.refundAngerRounds) {
          const spent = plays.flatMap(p => p.self_change_effs).filter(e => e.key === EFF_ANGER_BASE && e.val < 0)
            .reduce((n, e) => n - e.val, 0);
          addAnger(attacker, spent);
        }
        if (t.stealthAnger) {
          const hidden = eligibleAllies().filter(u => [...u.buffs].some(([bid, b]) => b.src === attacker && buffInfoOf(ctx, bid)?.effType === 32));
          if (hidden.length) for (const unit of new Set([attacker, ...hidden])) addAnger(unit, t.stealthAnger);
        }
      }
      if (t.burnHitAnger && enemiesHit.some(u => t.tacticsTreatBurning || [...u.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 8))) addAnger(attacker, t.burnHitAnger);
      if (skill && t.burningSkillAnger && enemiesHit.some(u => t.tacticsTreatBurning ||
        [...u.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 8))) addAnger(attacker, t.burningSkillAnger);
      if (natural) attacker.actionAttackStackPct = (attacker.actionAttackStackPct ?? 0) + t.actionAttackPct;
      if (skill && !extra && t.skillOtherTeamAnger) for (const unit of group === 1 ? alive(ours) : alive(foes)) {
        if (unit !== attacker) addAnger(unit, t.skillOtherTeamAnger);
      }
      if (skill && !extra && t.skillTeamAnger) {
        for (const unit of group === 1 ? alive(ours) : alive(foes)) {
          if (t.skillTeamScope === 'all' || unit.pos > 3) addAnger(unit, t.skillTeamAnger);
        }
      }
      if (skill && !extra && t.skillRealmLowestAnger) {
        const gift = t.skillRealmLowestAnger;
        for (const unit of eligibleAllies().filter(u => u.realm === gift.realm)
          .sort((a, b) => a.anger - b.anger || a.pos - b.pos).slice(0, gift.count)) addAnger(unit, gift.amount);
      }
      if (skill && t.skillHighestStunChance) {
        const target = alive(group === 1 ? foes : ours).sort((a, b) => b.atk - a.atk || a.pos - b.pos)[0];
        if (target && attemptStatus(ctx, target, 101, attacker, t.skillHighestStunChance, mazeRollValue(attacker, target, 205020))) {
          const bid = 101; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          setBattleBuff(ctx, target, bid, { left: 1, duration: 1, src: attacker, autoId });
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: 1, durationLeft: 1,
            casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: foeGroup });
        }
      }
      if (skill && t.skillLowestRealmStun) {
        const effect = t.skillLowestRealmStun;
        const chance = Math.min(100, effect.chancePerAlly * alive(group === 1 ? ours : foes).filter(u => u !== attacker && u.realm === effect.realm).length);
        const target = alive(group === 1 ? foes : ours).sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos)[0];
        if (target && attemptStatus(ctx, target, 101, attacker, chance, mazeRollValue(attacker, target, 105080))) {
          const bid = 101; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          setBattleBuff(ctx, target, bid, { src: attacker, left: 1, duration: 1, autoId });
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: 1, durationLeft: 1,
            casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: foeGroup });
        }
      }
      if (skill && !extra && t.burnRealmAnger) {
        const count = (group === 1 ? alive(foes) : alive(ours)).filter(u =>
          [...u.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 8)).length;
        for (const unit of eligibleAllies().filter(u => u.realm === 3)
          .sort((a, b) => a.anger - b.anger || a.pos - b.pos).slice(0, count)) addAnger(unit, 1);
      }
      if (skill && !extra && t.skillReactivate) {
        const chain = reactivationChains.get(currentTurn) ?? [];
        const target = eligibleAllies().filter(u => u !== attacker && u.realm === 3)
          .sort((a, b) => a.anger - b.anger || a.pos - b.pos)[0];
        // An immediate chain can visit each reactivation caster once; separate
        // natural turns may start new chains, while duplicate Xiao Qiaos cannot loop forever.
        if (target && !chain.includes(attacker.id)) {
          const next = { unit: target, group, foeGroup };
          reactivationChains.set(currentTurn, [...chain, attacker.id]);
          reactivationChains.set(next, [...chain, attacker.id]);
          turnQueue.splice(turnIndex + 1, 0, next);
        }
      }
      if (skill && !extra && t.skillFrontAnger) {
        const front = eligibleAllies().sort((a, b) => a.pos - b.pos || a.id - b.id)
          .slice(0, mazeValue(attacker, 79) ? 2 : 1);
        for (const unit of front) addAnger(unit, mazeValue(attacker, 79) ? 4 : t.skillFrontAnger);
      }
      if (skill && !extra && t.skillCareerAnger) {
        for (const unit of group === 1 ? alive(ours) : alive(foes)) {
          const career = Number(ctx.world.deps.data.record<any>('hero_data', 'heroBase', unit.base_id)?.career);
          addAnger(unit, career === 1 || career === 2 ? 2 : 1);
        }
      }
      if (kills > 0) {
        if (t.killStealth) {
          const bid = 2401; const autoId = attacker.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          attacker.buffs.set(bid, { left: 1, duration: 1, src: attacker, autoId });
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: 1, durationLeft: 1,
            casterId: attacker.id, casterGroup: group, targetId: attacker.id, targetGroup: group });
        }
        if (t.killSplashPct) for (const target of group === 1 ? alive(foes) : alive(ours)) {
          const before = hp.get(target.id) ?? 0;
          const loss = target.invincible || attacker.buffs.has(10701) ? 0 : damageLoss(target, before,
            attacker.atk * t.killSplashPct / 100 * (1 - (target.silk?.indirectCutPct ?? 0) / 100));
          hp.set(target.id, Math.max(0, before - loss)); recordDamage(attacker, target, loss, Math.min(before,loss));
          if (loss) effects.push({ order: 0, sub_order: 1, action_type: 1, skill_id: 0,
            self_type: 1, self_id: attacker.id, self_group: group, self_change_effs: [],
            target_id: target.id, target_group: foeGroup, target_change_effs: indirectEffects(target.shield, EFF_HP, -loss) });
          if (loss === before) { clearDeadState(ctx, target); continue; }
          if (t.killWeaken) {
            const bid = 11011; const old = target.buffs.get(bid); const autoId = old?.autoId ?? ++autoIdSeq.v;
            const stack = Math.min(3, (old?.stack ?? 0) + 1);
            target.buffs.set(bid, { left: 3, duration: 3, src: attacker, autoId, stack });
            roundBuffs.push({ order, autoId, buffId: bid, stack, duration: 3, durationLeft: 3,
              casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: foeGroup });
          }
        }
        if (t.killNextRoundCrit || attacker.silk?.killNextRoundCrit) {
          attacker.guaranteedCritRound = round + 1;
          (attacker.guaranteedCritRounds ??= new Set()).add(round+1);
        }
        attacker.damageStackPct = (attacker.damageStackPct ?? 0) + kills * t.killDamagePct;
        attacker.critRateBonus += kills * t.killCritPct * 100;
        if (t.killCritDamagePct) attacker.combatAttrs?.set(18, (attacker.combatAttrs.get(18) ?? 0) + kills * t.killCritDamagePct * 100);
        const before = hp.get(attacker.id) ?? 0;
        const gain = Math.min(attacker.hp_max - before, Math.round(attacker.hp_max *
          (kills * (t.killHealPct + mazeValue(attacker, 33)) + (attacker.lastBurningKills ?? 0) * t.burningKillHealPct) / 100));
        if (gain > 0 && !attacker.unyieldActive) {
          hp.set(attacker.id, before + gain); attacker.healed += gain;
          effects.push({ order: 0, sub_order: 1, action_type: 1, skill_id: 0,
            self_type: 1, self_id: attacker.id, self_group: group, self_change_effs: [],
            target_id: attacker.id, target_group: group, target_change_effs: [{ key: EFF_HP, val: gain }] });
        }
      }
      if (skill) attacker.skillStackPct = (attacker.skillStackPct ?? 0) + t.skillDamageStackPct;
      else if (!extra && t.clearSkillStackOnNormal) attacker.skillStackPct = 0;
      if (skill && t.damageAfterSkillPct && (t.damageAfterSkillCap === undefined ||
        (attacker.damageAfterSkillStacks ?? 0) < t.damageAfterSkillCap)) {
        attacker.damageStackPct = (attacker.damageStackPct ?? 0) + t.damageAfterSkillPct;
        attacker.damageAfterSkillStacks = (attacker.damageAfterSkillStacks ?? 0) + 1;
      }
      if (effects.length) actions.push({ order: ++order, skill_play_list: effects });
      flushPending(); resolveDeaths();
      if (skill && !extra && t.skillCleanse) {
        const abnormal = [1, 5, 6, 26, 38, 31, 33];
        const candidates = eligibleAllies().filter(u =>
          [...u.buffs.keys()].some(bid => abnormal.includes(buffInfoOf(ctx, bid)?.effType ?? 0)));
        const selected = candidates[((Math.imul(round, 7919) ^ Math.imul(order, 104729)) >>> 0) % candidates.length];
        if (selected) for (const [bid, buff] of [...selected.buffs]) {
          if (!abnormal.includes(buffInfoOf(ctx, bid)?.effType ?? 0)) continue;
          clearStatus(selected, bid);
          roundBuffs.push({ order, actionType: 0, autoId: buff.autoId ?? 0, buffId: bid,
            stack: buff.stack ?? 1, duration: buff.duration ?? buff.left, durationLeft: 0,
            casterId: buff.src.id, casterGroup: groupOf(buff.src), targetId: selected.id, targetGroup: group });
        }
        flushPending();
      }
      const femaleTarget = skill && !extra && enemiesHit.some(u => genderOf(u) === 2);
      if (femaleTarget && (t.femaleCleanseCount || t.femaleShield)) {
        const lowest = eligibleAllies()
          .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos || a.id - b.id);
        for (const target of lowest.slice(0, t.femaleCleanseCount)) for (const [bid, buff] of [...target.buffs]) {
          if (![1, 5, 6, 26].includes(buffInfoOf(ctx, bid)?.effType ?? 0)) continue;
          clearStatus(target, bid);
          roundBuffs.push({ order, actionType: 0, autoId: buff.autoId ?? 0, buffId: bid, stack: buff.stack ?? 1,
            duration: buff.duration ?? buff.left, durationLeft: 0, casterId: buff.src.id,
            casterGroup: groupOf(buff.src), targetId: target.id, targetGroup: group });
        }
        if (t.femaleShield) for (const target of lowest.slice(0, t.femaleShield.count)) {
          const { pct, rounds: duration } = t.femaleShield; const bid = 1513;
          const old = target.buffs.get(bid); const autoId = old?.autoId ?? ++autoIdSeq.v;
          target.buffs.set(bid, { left: duration, duration, src: attacker, autoId, shieldLeft: old?.shieldLeft ?? 0 });
          const shieldDelta = replaceShield(target, bid, target.hp_max * pct / 100);
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration, durationLeft: duration,
            casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: group, shieldDelta });
        }
        flushPending();
      }
      if (skill && !extra && t.invincibleDrainAllies) {
        const recipients = eligibleAllies().filter(u => u !== attacker)
          .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos || a.id - b.id)
          .slice(0, t.invincibleDrainAllies);
        for (const target of recipients) {
          const bid = 703; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          const duration = 1 + (mazeValue(attacker, 70) ? 1 : 0);
          if (!canApplyStatus(ctx,target,bid,attacker)) continue;
          setBattleBuff(ctx,target,bid,{left:duration,duration,src:attacker,autoId});target.invincible=true;
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration, durationLeft: duration,
            casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: group });
        }
        flushPending();
      }
      if (skill && !extra && t.invincibleAllyRounds) {
        const recipients = eligibleAllies().filter(u => u !== attacker)
          .sort((a, b) => (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos || a.id - b.id)
          .slice(0, mazeValue(attacker, 51) ? 2 : 1);
        for (const target of recipients) {
          const bid = t.invincibleAllyRounds === 2 ? 702 : 701;
          const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          const duration = t.invincibleAllyRounds;
          if (!canApplyStatus(ctx,target,bid,attacker)) continue;
          setBattleBuff(ctx,target,bid,{left:duration,duration,src:attacker,autoId});target.invincible=true;
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration, durationLeft: duration,
            casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: group });
          flushPending();
          if (t.invincibleAllyAnger) grantAnger(attacker, target, t.invincibleAllyAnger,true);
        }
        if (recipients.length && t.invincibleAllyAnger) grantAnger(attacker, attacker, t.invincibleAllyAnger);
      }
      if (skill && !extra && t.lowestCut) {
        const { count, pct, rounds: duration } = t.lowestCut;
        const recipients = eligibleAllies()
          .sort((a, b) => (hp.get(a.id) ?? 0) / a.hp_max - (hp.get(b.id) ?? 0) / b.hp_max || a.pos - b.pos).slice(0, count);
        for (const target of recipients) {
          const bid = pct === 36 ? 309 : 308; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          setBattleBuff(ctx,target,bid,{left:duration,duration,value:pct,src:attacker,autoId});
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration, durationLeft: duration,
            casterId: attacker.id, casterGroup: group, targetId: target.id, targetGroup: group });
        }
        flushPending();
      }
      if (natural) for (const [bid, buff] of [...attacker.buffs]) {
        const pct = buff.src.talents?.cutActionShieldPct ?? 0;
        if (!pct || buffInfoOf(ctx, bid)?.effType !== 41) continue;
        const shieldId = 1514; const old = attacker.buffs.get(shieldId); const autoId = old?.autoId ?? ++autoIdSeq.v;
        attacker.buffs.set(shieldId, { left: 1, duration: 1, src: attacker, autoId, shieldLeft: old?.shieldLeft ?? 0 });
        const shieldDelta = replaceShield(attacker, shieldId, attacker.hp_max * pct / 100);
        roundBuffs.push({ order, autoId, buffId: shieldId, stack: 1, duration: 1, durationLeft: 1,
          casterId: attacker.id, casterGroup: group, targetId: attacker.id, targetGroup: group, shieldDelta });
        flushPending();
        break;
      }
    };
    // Natural turns advance action talents. Critical follow-ups can trigger another ally,
    // but each observer/ally pair can trigger at most once per round.
    type ActionEvent = { actor: BattleUnit; action: Record<string, unknown>; natural: boolean; kills: number; ownFollow: boolean };
    let onArtifactFollowup: (actor: BattleUnit, action: Record<string, unknown>, buffStart: number) => void = () => {};
    let onArtifactAfterAction: (actor: BattleUnit, action: Record<string, unknown>, natural: boolean) => void = () => {};
    const appendOwnFollowups = (event: ActionEvent, queue: ActionEvent[]) => {
      const { actor: attacker, action: a, kills } = event;
      const group = ours.includes(attacker) ? 1 : 2; const foeGroup = group === 1 ? 2 : 1;
      const first = (a.skill_play_list as any[])[0]; const t = attacker.talents!;
      if (!event.ownFollow || !first?.skill_id || !isLiving(attacker, hp) || !alive(ours).length || !alive(foes).length) return;
      const append = (next: Record<string, unknown> | null, ownFollow: boolean, skillTraits = false) => {
        if (!next) return;
        const nextKills = attacker.lastActionKills ?? 0;
        const buffStart = lifecycleBuffs.length;
        order++; actions.push(next); flushPending(); flushReactions();
        onArtifactFollowup(attacker, next, buffStart);
        if (ownFollow) afterAction(attacker, next, 'followNormal');
        else if (skillTraits) afterAction(attacker, next, 'repeatSkill');
        else afterSoulBookAction(attacker, next);
        fatigueAfter(attacker, next);
        onArtifactAfterAction(attacker, next, false);
        queue.push({ actor: attacker, action: next, natural: false, kills: nextKills, ownFollow });
      };
      const follow = t.weaponFollowSkill;
      const repeat = t.repeatSkill;
      if (kills > 0 && attacker.silk?.killFollowRatePct) append(buildAction(ctx,attacker,group===1?alive(foes):alive(ours),
        group===1?alive(ours):alive(foes),group,foeGroup,order+1,hp,roundBuffs,autoIdSeq,battleCfg,round,false,reactions,
        {kind:'skill',noTraits:true,noAnger:true,info:{...defaultSkillInfo(),scope:FoeScope.pick,pickCount:1,rate:attacker.silk.killFollowRatePct*100,isMagic:false}}),false);
      if (repeat && (repeat.onKill ? kills > 0 : first.skill_id === attacker.anger_skill) &&
        ((Math.imul(round, 7919) ^ Math.imul(attacker.id, 104729) ^ Math.imul(order, 19349663)) >>> 0) % 100 < repeat.chance) {
        append(buildAction(ctx, attacker, group === 1 ? alive(foes) : alive(ours),
          group === 1 ? alive(ours) : alive(foes), group, foeGroup, order + 1, hp, roundBuffs,
          autoIdSeq, battleCfg, round, false, reactions, { kind: 'skill', noTraits: repeat.noTraits, noAnger: true,
            info: { ...defaultSkillInfo(), rate: repeat.rate * 100, isMagic: repeat.isMagic,
              scope: repeat.onKill ? FoeScope.pick : FoeScope.back, pickCount: 1 } }), false, !repeat.noTraits);
      }
      if (follow && (follow.onKill ? kills > 0 : first.skill_id === attacker.anger_skill) &&
        ((Math.imul(round, 7919) ^ Math.imul(attacker.id, 104729) ^ Math.imul(order, 19349663)) >>> 0) % 100 < follow.chance) {
        append(buildAction(ctx, attacker, group === 1 ? alive(foes) : alive(ours),
          group === 1 ? alive(ours) : alive(foes), group, foeGroup, order + 1, hp, roundBuffs,
          autoIdSeq, battleCfg, round, false, reactions, { kind: 'skill', noTraits: true, noAnger: true,
            info: { ...defaultSkillInfo(), rate: follow.rate * 100, isMagic: true, scope: FoeScope.pick,
              pickCount: follow.count, pickBy: 'lowestHpPct' } }), false);
      }
      if (t.maleExtraHpPct && first.skill_id === attacker.anger_skill && isLiving(attacker, hp) && alive(ours).length && alive(foes).length) {
        const males = (group === 1 ? alive(foes) : alive(ours)).filter(u => genderOf(u) === 1 &&
          (a.skill_play_list as any[]).some(p => p.target_id === u.id && p.target_group === foeGroup && !p.target_change_effs.some((e: any) => e.key === 1)));
        if (males.length) append(buildAction(ctx, attacker, males, group === 1 ? alive(ours) : alive(foes),
          group, foeGroup, order + 1, hp, roundBuffs, autoIdSeq, battleCfg, round, true, reactions,
          { kind: 'normal', noTraits: true, noAnger: true, targetTeam: alive(group === 1 ? foes : ours), info: { ...defaultSkillInfo(),
            scope: FoeScope.all, directHpPct: t.maleExtraHpPct } }), false);
      }
      if ((first.skill_id === attacker.anger_skill && (attacker.anger_info.extraNormal || t.extraNormal) ||
        t.killExtraNormal && kills > 0) && !attacker.unyieldActive && isLiving(attacker, hp) && alive(ours).length && alive(foes).length) {
        const noTraits = first.skill_id === attacker.anger_skill && attacker.anger_info.extraNormalNoTraits;
        append(buildAction(ctx, attacker, group === 1 ? alive(foes) : alive(ours),
          group === 1 ? alive(ours) : alive(foes), group, foeGroup, order + 1, hp, roundBuffs,
          autoIdSeq, battleCfg, round, true, reactions, noTraits ? { kind: 'normal', noTraits: true, noAnger: true } : undefined,
          first.skill_id === attacker.anger_skill), !noTraits);
      }
    };
    const dispatchAllyEvents = (actor: BattleUnit, action: Record<string, unknown>, natural: boolean, kills: number) => {
      const queue: ActionEvent[] = [{ actor, action, natural, kills, ownFollow: true }];
      for (let cursor = 0; cursor < queue.length; cursor++) {
        const event = queue[cursor];
        const plays = event.action.skill_play_list as any[];
        if (!plays.some(p => p.skill_id > 0)) continue;
        tacticsActions.set(event.actor, (tacticsActions.get(event.actor) ?? 0) + 1);
        const group = ours.includes(event.actor) ? 1 : 2;
        const side = group === 1 ? ours : foes;
        const critical = plays.some(p => p.target_group !== group && p.target_change_effs.some((e: any) => e.key === EFF_CRIT));
        const dodgers = (group === 1 ? foes : ours).filter(u => plays.some(p =>
          p.target_group !== group && p.target_id === u.id && p.target_change_effs.some((e: any) => e.key === 1)));
        const followups: { unit: BattleUnit; kind: 'skill' | 'normal'; rate: number; all?: boolean; counter?: BattleUnit; indirectPct?: number }[] = [];
        for (const observer of alive(side)) {
          const t = observer.talents!;
          if (!event.natural && observer !== event.actor && t.tacticsAllyRepeatBarrier &&
            (tacticsRepeatBarriers.get(observer) ?? 0) < t.tacticsAllyRepeatBarrier.cap) {
            tacticsRepeatBarriers.set(observer, (tacticsRepeatBarriers.get(observer) ?? 0) + 1);
            tacticsBarrier(observer, observer, observer.hp_max * t.tacticsAllyRepeatBarrier.pct / 100);
          }
          const realmBonus = t.tacticsRealmActionDamage;
          if (observer !== event.actor && observer.realm === event.actor.realm && realmBonus &&
            (observer.tacticsRealmStacks ?? 0) < realmBonus.cap) {
            observer.tacticsRealmStacks = (observer.tacticsRealmStacks ?? 0) + 1;
            observer.damageStackPct = (observer.damageStackPct ?? 0) + realmBonus.pct;
          }
          if (observer === event.actor) {
            if (event.natural && plays[0]?.skill_id === observer.anger_skill && t.cooperateCount) {
              for (const target of alive(side).filter(u => u !== observer).sort((a, b) => a.atk - b.atk || a.pos - b.pos).slice(0, t.cooperateCount)) {
                const bid = 10961; const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
                target.buffs.set(bid, { left: 1, duration: 1, src: observer, autoId });
                roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: 1, durationLeft: 1,
                  casterId: observer.id, casterGroup: group, targetId: target.id, targetGroup: group });
              }
              flushPending();
            }
            if (!t.dodgeFollowSkill || !dodgers.length) continue;
          }
          if (event.natural) {
            if (t.realmActionBonus && event.actor.realm === observer.realm) {
              const b = t.realmActionBonus;
              // The whole gain is capped by the description's four stacks.
              if ((observer.realmActionStacks ?? 0) < b.cap) {
                observer.realmActionStacks = (observer.realmActionStacks ?? 0) + 1;
                observer.damageStackPct = (observer.damageStackPct ?? 0) + b.damage;
                grantAnger(observer, observer, b.anger);
              }
            }
            if (t.allyActionSkillEvery && event.actor.realm === observer.realm) {
              observer.allyActionCount = (observer.allyActionCount ?? 0) + 1;
              if (observer.allyActionCount % t.allyActionSkillEvery === 0) followups.push({ unit: observer, kind: 'skill', rate: .5 });
            }
            if ([...event.actor.buffs].some(([bid, b]) => b.src === observer && buffInfoOf(ctx, bid)?.effType === 40)) {
              grantAnger(observer, observer, t.cooperateAnger);
              followups.push({ unit: observer, kind: 'skill', rate: 1 });
            }
          }
          const triggers = [...(critical && observer !== event.actor ? [event.actor] : []), ...(t.dodgeFollowSkill ? dodgers : [])];
          for (const trigger of triggers) {
            const key = `${group}:${observer.id}:${ours.includes(trigger) ? 1 : 2}:${trigger.id}`;
            if (critTriggers.has(key)) continue;
            if (side.includes(trigger) && t.allyCritNormal && trigger.realm === observer.realm) {
              critTriggers.add(key); followups.push({ unit: observer, kind: 'normal', rate: 1 });
            } else if (t.allyCritSkill) {
              critTriggers.add(key);
              const chance = trigger.realm === observer.realm ? t.allyCritSkill.sameChance : t.allyCritSkill.otherChance;
              const roll = ((Math.imul(round, 7919) ^ Math.imul(observer.id, 104729) ^ Math.imul(trigger.id, 19349663)) >>> 0) % 100;
              if (roll < chance) followups.push({ unit: observer, kind: 'skill', rate: t.allyCritSkill.rate / 100, all: true });
            }
          }
        }
        if ([...event.actor.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 42)) {
          const attacked = (group === 1 ? foes : ours).filter(u => plays.some(p =>
            p.target_group !== group && p.target_id === u.id && p.skill_id > 0 &&
            p.target_change_effs.some((e: any) => [EFF_DMG, EFF_CRIT].includes(e.key))));
          for (const observer of alive(group === 1 ? foes : ours)) {
            if (!observer.talents?.tornCounter || !attacked.length) continue;
            const key = `torn:${observer.id}:${event.actor.id}`;
            if (critTriggers.has(key)) continue;
            const shu = attacked.some(u => u.realm === 2);
            critTriggers.add(key);
            if (mazeRoll(observer, event.actor, 42, shu ? 100 : 50))
              followups.push({ unit: observer, kind: 'normal', rate: 1, counter: event.actor, indirectPct: shu ? 50 : 25 });
          }
        }
        for (const follow of followups) {
          const unit = follow.unit;
          if (!isLiving(unit, hp) || !alive(ours).length || !alive(foes).length) continue;
          if (follow.counter && !isLiving(follow.counter, hp)) continue;
          const info = follow.kind === 'skill' ? unit.anger_info : unit.normal_info;
          const followGroup = ours.includes(unit) ? 1 : 2;
          const next = buildAction(ctx, unit, follow.counter ? [follow.counter] : followGroup === 1 ? alive(foes) : alive(ours),
            alive(followGroup === 1 ? ours : foes), followGroup, followGroup === 1 ? 2 : 1,
            order + 1, hp, roundBuffs, autoIdSeq, battleCfg, round, true, reactions,
            { kind: follow.kind, noAnger: follow.all, targetTeam: alive(followGroup === 1 ? foes : ours), info: follow.all
              ? { ...defaultSkillInfo(), scope: FoeScope.all, rate: info.rate * follow.rate, isMagic: true }
              : { rate: info.rate * follow.rate } });
          if (!next) continue;
          const kills = unit.lastActionKills ?? 0;
          const buffStart = lifecycleBuffs.length;
          order++; actions.push(next); flushPending(); flushReactions();
          onArtifactFollowup(unit, next, buffStart);
          if (follow.counter && follow.indirectPct) mazeDamage(unit, follow.counter, unit.atk * follow.indirectPct / 100);
          // Fa Zheng explicitly excludes skill/weapon anger from his repeated cast.
          afterAction(unit, next, follow.kind === 'skill' ? 'repeatSkill' : 'followNormal', !follow.all);
          fatigueAfter(unit, next);
          onArtifactAfterAction(unit, next, false);
          queue.push({ actor: unit, action: next, natural: false, kills, ownFollow: true });
        }
        appendOwnFollowups(event, queue);
      }
      drainDeathFollowups();
    };
    let drainingDeaths = false;
    drainDeathFollowups = () => {
      if (drainingDeaths) return;
      drainingDeaths = true;
      try {
        // Each queued entry belongs to one handled death. New kills append to
        // this queue instead of recursively replaying the same death chain.
        while (deathFollowups.length) {
          const follow = deathFollowups.shift()!, unit = follow.unit;
          if (!isLiving(unit, hp) || unit.buffs.has(1331) || !alive(ours).length || !alive(foes).length) continue;
          const group = groupOf(unit), enemies = alive(group === 1 ? foes : ours);
          const next = buildAction(ctx, unit, enemies, alive(group === 1 ? ours : foes), group, 3 - group,
            order + 1, hp, roundBuffs, autoIdSeq, battleCfg, round, false, reactions,
            { kind: 'skill', targetTeam: enemies, info: { scope: FoeScope.twoRows,
              rate: unit.anger_info.rate * follow.rate / 100, isMagic: true, additionalHpPct: follow.hpPct } });
          if (!next) continue;
          const kills = unit.lastActionKills ?? 0, buffStart = lifecycleBuffs.length;
          order++; actions.push(next); flushPending(); flushReactions();
          onArtifactFollowup(unit, next, buffStart);
          afterAction(unit, next, 'repeatSkill'); fatigueAfter(unit, next);
          onArtifactAfterAction(unit, next, false);
          dispatchAllyEvents(unit, next, false, kills);
        }
      } finally { drainingDeaths = false; }
    };
    if (round === 1) for (const unit of alive([...ours, ...foes]))
      for (const bid of unit.challenge?.buffIds ?? []) mazeBuff(unit, bid, maxRounds + 1);
    for (const source of alive([...ours, ...foes])) {
      const pct = source.talents?.tacticsRoundRealmCritPct;
      if (!pct || source.buffs.has(1331)) continue;
      const side = alive(groupOf(source) === 1 ? ours : foes);
      const bonus = pct * side.filter(u => u !== source && u.realm === source.realm).length;
      for (const target of side) {
        const previous = target.tacticsRoundCrit?.round === round ? target.tacticsRoundCrit.pct : 0;
        target.tacticsRoundCrit = { round, pct: previous + bonus };
      }
    }
    // Relics resolve before natural turns, using the same HP/anger ledger and native frames.
    for (const unit of alive([...ours, ...foes])) if (unit.talents?.tornRoundHealPct) {
      const count = alive(ours.includes(unit) ? foes : ours).filter(u =>
        [...u.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 42)).length;
      mazeHeal(unit, unit, unit.hp_max * unit.talents.tornRoundHealPct * count / 100);
    }
    for (const unit of alive(ours)) {
      if (round === 1) mazeHeal(unit, unit, unit.hp_max * mazeValue(unit, 29) / 100);
      if (unit.realm === 1 && mazeRoll(unit, unit, 1, mazeValue(unit, 1))) grantAnger(unit, unit, 1);
      if (unit.realm === 2 && mazeValue(unit, 3)) unit.actionAttackStackPct =
        (unit.actionAttackStackPct ?? 0) + mazeValue(unit, 3);
      if (unit.realm === 3) mazeHeal(unit, unit, (unit.hp_max - (hp.get(unit.id) ?? 0)) * mazeValue(unit, 5) / 100);
      if (unit.realm === 4 && mazeValue(unit, 7)) mazeBuff(unit, 40020, 1, mazeValue(unit, 7));
      if (unit.pos > 3 && !alive(ours).some(u => u.pos <= 3) && !unit.maze?.frontCollapse && mazeValue(unit, 21)) {
        unit.maze!.frontCollapse = mazeValue(unit, 21); mazeAttr(unit, 23, unit.maze!.frontCollapse);
      }
    }
    const mazeSource = alive(ours).find(u => u.maze);
    if (mazeSource) {
      if (round === 1) {
        for (const unit of alive([...ours, ...foes])) grantAnger(mazeSource, unit, mazeValue(mazeSource, 32));
        const candidates = alive(foes);
        const target = candidates[((Math.imul(mazeSource.id, 7919) ^ Math.imul(foes.length, 104729)) >>> 0) % candidates.length];
        if (target?.maze && mazeValue(mazeSource, 44)) {
          target.maze.vulnerabilityRound = round; target.maze.vulnerabilityPct = mazeValue(mazeSource, 44);
          mazeBuff(target, 40080, 1, 0, mazeSource);
        }
      }
      if (round === 2) {
        const target = alive(ours).filter(u => !u.unyieldActive).sort((a, b) =>
          (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos)[0];
        if (target) mazeHeal(mazeSource, target, target.hp_max * mazeValue(mazeSource, 30) / 100);
      }
      if (round === 3 && mazeValue(mazeSource, 23)) for (const unit of alive(foes)) {
        mazeDamage(mazeSource, unit, unit.hp_max * mazeValue(mazeSource, 23) / 100, true);
        if (isLiving(unit, hp) && attemptStatus(ctx, unit, 101, mazeSource, mazeValue(mazeSource, 23, 1), mazeRollValue(mazeSource, unit, 23))) {
          const bid = 101; const autoId = unit.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
          setBattleBuff(ctx, unit, bid, { left: 1, duration: 1, src: mazeSource, autoId });
          roundBuffs.push({ order, autoId, buffId: bid, stack: 1, duration: 1, durationLeft: 1,
            casterId: mazeSource.id, casterGroup: 1, targetId: unit.id, targetGroup: 2 });
        }
      }
    }
    type ArtifactActor = typeof artifacts[number];
    const artifactAllies = (artifact: ArtifactActor) => artifact.group === 1 ? ours : foes;
    const artifactEnemies = (artifact: ArtifactActor) => artifact.group === 1 ? foes : ours;
    const artifactImmune = (artifact: ArtifactActor, target: BattleUnit, exile = false) => {
      if (artifact.group === groupOf(target) || !target.talents?.tacticsArtifactImmune) return false;
      if (!exile) return true;
      if (target.tacticsExileImmuneUsed) return false;
      target.tacticsExileImmuneUsed = true; return true;
    };
    const artifactAction = (artifact: ArtifactActor, plays: { target: BattleUnit; group: number; effects: { key: number; val: number }[] }[], skillId = artifact.skill_id) => {
      if (!plays.length) return;
      actions.push({ order: ++order, skill_play_list: plays.map(p => ({ order: 0, sub_order: 1, action_type: 1,
        skill_id: skillId, self_type: 2, self_id: artifact.id, self_group: artifact.group, self_change_effs: [],
        target_id: p.target.id, target_group: p.group, target_change_effs: p.effects })) });
    };
    const artifactAnger = (artifact: ArtifactActor, targets: BattleUnit[], amount: number, skillId = artifact.skill_id) => {
      artifactAction(artifact, targets.filter(target => !artifactImmune(artifact, target)).map(target => {
        const blocked = target.buffs.has(1331) || amount < 0 && angerReductionImmune(ctx, target, artifact.actor) ||
          [...target.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 31);
        const delta = blocked ? 0 : Math.max(-target.anger, amount);
        if (delta > 0) { increaseAnger(target, delta, false); artifact.actor.angerAdded += delta; }
        else if (delta < 0) { target.anger += delta; artifact.actor.angerSpent -= delta; }
        return { target, group: ours.includes(target) ? 1 : 2, effects: delta ? [{ key: EFF_ANGER, val: delta }] : [] };
      }), skillId);
    };
    const artifactHeal = (artifact: ArtifactActor, targets: BattleUnit[], amount: (target: BattleUnit) => number) => {
      artifactAction(artifact, targets.filter(u => isLiving(u, hp) && !u.unyieldActive && !artifactImmune(artifact, u)).map(target => {
        const before = hp.get(target.id) ?? 0;
        const gain = Math.min(target.hp_max - before, healingAmount(artifact.actor, target, amount(target)));
        hp.set(target.id, before + gain); artifact.actor.healed += gain;
        return { target, group: groupOf(target), effects: gain ? [{ key: EFF_DMG, val: gain }] : [] };
      }));
    };
    const artifactBuff = (artifact: ArtifactActor, targets: BattleUnit[], bid: number, value: number) => {
      for (const target of targets.filter(u => !artifactImmune(artifact, u))) {
        const autoId = target.buffs.get(bid)?.autoId ?? ++autoIdSeq.v;
        target.buffs.set(bid, { left: 1, duration: 1, src: artifact.actor, value, autoId, roundEnd: round + 1 });
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 1,
          auto_id: autoId, buff_id: bid, stack: 1, duration: 1, duration_left: 1,
          caster_id: 0, caster_group: 0, target_id: target.id, target_group: groupOf(target), target_change_effs: [] }] });
      }
    };
    const artifactStatus = (artifact: ArtifactActor, targets: BattleUnit[], bid: number, duration: number, atEnd = false, shieldPct = 0, bypassImmunity = false) => {
      for (const target of targets.filter(u => isLiving(u, hp) && !u.buffs.has(1331) && !artifactImmune(artifact, u))) {
        if (bypassImmunity && !canAcquireInvincibility(target,buffInfoOf(ctx,bid)?.effType ?? 0)) continue;
        if (!bypassImmunity && !attemptStatus(ctx, target, bid, artifact.actor)) continue;
        const old = target.buffs.get(bid); const autoId = old?.autoId ?? ++autoIdSeq.v;
        setBattleBuff(ctx, target, bid, { left: duration, duration, src: artifact.actor, autoId,
          ...(bid === 10701 ? {} : { roundEnd: round + duration - (atEnd ? 0 : 1) }),
          ...(shieldPct ? { shieldLeft: old?.shieldLeft ?? 0 } : {}) });
        const shieldDelta = shieldPct ? replaceShield(target, bid, target.hp_max * shieldPct / 100) : 0;
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 1,
          auto_id: autoId, buff_id: bid, stack: 1, duration, duration_left: duration, caster_id: 0, caster_group: 0,
          target_id: target.id, target_group: ours.includes(target) ? 1 : 2,
          target_change_effs: shieldDelta ? [{ key: 44, val: shieldDelta }] : [] }] });
      }
    };
    const artifactAttack = (artifact: ArtifactActor, targets: BattleUnit[], rate: number, isMagic: boolean) => {
      targets = targets.filter(u => !u.buffs.has(1331) && !artifactImmune(artifact, u));
      if (!targets.length) return;
      const pending: PendingBuff[] = [];
      const action = buildAction(ctx, artifact.actor, targets, [], artifact.group, 3 - artifact.group, order + 1, hp, pending, autoIdSeq,
        battleCfg, round, false, [], { kind: 'skill', noTraits: true, noAnger: true, passive: true, targetTeam: alive(artifactEnemies(artifact)),
          info: { ...defaultSkillInfo(), rate: rate * 100, isMagic, scope: FoeScope.all } });
      if (!action) return;
      for (const play of action.skill_play_list as any[]) { play.self_type = 2; play.self_id = artifact.id; }
      actions.push(action); order++; artifact.kills += artifact.actor.lastActionKills ?? 0;
      for (const pb of pending) {
        if (pb.indirect && pb.casterId === artifact.actor.id) {
          actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
            skill_id: 0, self_type: 2, self_id: artifact.id, self_group: artifact.group, self_change_effs: [],
            target_id: pb.targetId, target_group: pb.targetGroup,
            target_change_effs: indirectEffects(pb.bypassShield ?? 0, EFF_HP, pb.hpDelta ?? 0, pb.restoreShield ?? pb.bypassShield ?? 0) }] });
        } else roundBuffs.push(pb);
      }
      flushPending(); resolveDeaths();
    };
    const artifactLifeDamage = (artifact: ArtifactActor, targets: BattleUnit[], pct: number, mark = false, execute = false, fixedAmount?: number, leavePct = 0) => {
      // Xuanyuan's animation only applies its opening marks; its later splash has no attack-hurt frame.
      const xuanyuanSplash = artifact.base_id === 13040020 && !mark;
      const plays = targets.filter(u => isLiving(u, hp) && !u.buffs.has(1331) && !artifactImmune(artifact, u) &&
        !((u.talents?.artifactLifeImmune || u.talents?.runeDungeon?.lifeDamageImmune) && !execute && fixedAmount === undefined)).map(target => {
        const before = hp.get(target.id) ?? 0;
        const shield = target.shield;
        const protectedDeath = execute && (target.unyieldActive || !target.unyieldUsed && (target.talents?.unyieldRounds ?? 0) > 0);
        const amount = fixedAmount ?? (execute ? before : target.hp_max * pct / 100);
        const capped = leavePct ? Math.min(amount*atticIncoming(target), Math.max(0, before - Math.ceil(target.hp_max * leavePct / 100))) : amount;
        const loss = target.invincible || protectedDeath ? 0 : damageLoss(target, before, capped,!leavePct);
        hp.set(target.id, Math.max(0, before - loss)); recordDamage(artifact.actor, target, loss, 0);
        if (loss && before > 0 && loss >= before && !target.unyieldActive) artifact.kills++;
        if (!isLiving(target, hp)) clearDeadState(ctx, target);
        // Animated hits apply key 2 before attrChangeBack can remove shields.
        // Native key 41 bypasses shields during the hurt frame itself.
        const effects = !mark && !xuanyuanSplash && shield > 0
          ? [{ key: 41, val: -loss }]
          : indirectEffects(shield, mark ? 26 : xuanyuanSplash ? EFF_HP : EFF_DMG, -loss);
        return { target, group: groupOf(target), effects };
      });
      artifactAction(artifact, plays, mark || xuanyuanSplash ? 0 : artifact.skill_id);
      resolveDeaths();
    };
    const burningTargets = (a: ArtifactActor) => alive(artifactEnemies(a)).filter(u => [...u.buffs.keys()].some(bid => buffInfoOf(ctx, bid)?.effType === 8));
    const mirrorStrike = (a: ArtifactActor, death = false) => {
      const kills = a.kills;
      artifactLifeDamage(a, burningTargets(a), death ? a.star >= 4 ? 20 : 10 : a.star >= 2 ? 18 : a.star === 1 ? 14 : 10);
      if (!death && a.star >= 3) artifactBuff(a, alive(artifactAllies(a)).filter(u => u.realm === 3), 931, a.star >= 5 ? 20 : a.star === 4 ? 15 : 10);
      const chance = (a.star >= 7 ? 20 : a.star >= 6 ? 10 : 5) * alive(artifactAllies(a)).filter(u => u.realm === 3).length;
      if (a.change_lev && a.star >= 5 && a.kills > kills && a.passiveRound !== round && burningTargets(a).length && mazeRoll(a.actor, a.actor, 13040055, Math.min(100, chance))) {
        a.passiveRound = round; artifactLifeDamage(a, burningTargets(a), 18);
      }
    };
    onArtifactDeath = dead => {
      if (![dead.normal_info, dead.anger_info].some(info => buffInfoOf(ctx, info.buffId)?.effType === 8)) return;
      for (const a of artifacts) if (a.group === groupOf(dead) && a.base_id === 13040050 && a.change_lev && a.star >= 3 && burningTargets(a).length) mirrorStrike(a, true);
    };
    const checkArtifactBurn = (actor: BattleUnit, action: Record<string, unknown>, pendingStart: number) => {
      if ((action.skill_play_list as any[])[0]?.skill_id !== actor.anger_skill) return;
      const group = groupOf(actor);
      const applied = lifecycleBuffs.slice(pendingStart).some((a: any) => a.buff_play_list.some((p: any) =>
        p.caster_id === actor.id && p.caster_group === group && p.target_group === 3 - group && p.action_type === 1 &&
        buffInfoOf(ctx, p.buff_id)?.effType === 8));
      if (!applied) return;
      for (const a of artifacts) if (a.group === group && a.base_id === 13040050 && a.lastRound !== round && alive(ours).length && alive(foes).length) {
        a.lastRound = round;
        mirrorStrike(a);
      }
    };
    const checkArtifactHealing = () => {
      if (!alive(ours).length || !alive(foes).length) return;
      for (const a of artifacts) if (a.base_id === 13020020 && a.uses < a.star + 1 && a.lastRound !== round &&
        alive(artifactAllies(a)).some(u => !u.unyieldActive && (hp.get(u.id) ?? 0) / u.hp_max <= .6)) {
        const target = alive(artifactAllies(a)).filter(u => !u.unyieldActive).sort((a, b) =>
          (hp.get(a.id) ?? 0) - (hp.get(b.id) ?? 0) || a.pos - b.pos)[0];
        if (target) { a.uses++; a.lastRound = round; artifactHeal(a, [target], () => a.actor.atk * 4.5); }
      }
    };
    for (const a of artifacts) if (a.base_id === 13040010 && alive(artifactAllies(a)).length) {
      const enemies = alive(artifactEnemies(a));
      const threshold = a.star >= 2 ? 2 : a.star === 1 ? 3 : 4;
      const target = enemies.filter(u => !a.exiled.has(u) && !u.buffs.has(1331)).sort((x, y) => y.atk - x.atk || x.pos - y.pos)[0];
      if (enemies.length > threshold && target && mazeRoll(a.actor, target, 13040010, a.star >= 5 ? 100 : a.star === 4 ? 80 : a.star === 3 ? 60 : 40)) {
        artifactAction(a, [{ target, group: 3 - a.group, effects: [] }]);
        if (!artifactImmune(a, target, true) && attemptStatus(ctx, target, 1331, a.actor)) {
          a.exiled.add(target); a.exileCount++;
          const autoId = ++autoIdSeq.v;
          target.exiledTalents = target.talents; target.talents = battleTalentsOf(ctx.world.deps.data, { base_id: 0 });
          target.buffs.set(1331, { left: 1, duration: 1, src: a.actor, autoId, roundEnd: round });
          lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 1,
            auto_id: autoId, buff_id: 1331, stack: 1, duration: 1, duration_left: 1, caster_id: 0, caster_group: 0,
            target_id: target.id, target_group: 3 - a.group, target_change_effs: [] }] });
        }
      }
      if (a.change_lev && a.star >= 5) {
        const extra = enemies.filter(u => !a.exiled.has(u) && !a.constrained.has(u) && !u.buffs.has(1331)).sort((x, y) => y.atk - x.atk || x.pos - y.pos)[0];
        if (extra && mazeRoll(a.actor, extra, 13040015, a.star >= 6 ? 100 : 50)) {
          artifactStatus(a, [extra], 10701, 1, false, 0, a.star >= 7);
          if (extra.buffs.has(10701)) a.constrained.add(extra);
        }
      }
    }
    for (const a of artifacts) if (a.base_id === 13040040 && alive(ours).length && alive(foes).length) {
      if (roundsThisStage === 1) {
        artifactAnger(a, alive(artifactEnemies(a)), -1);
        if (a.star >= 3) {
          const targets = alive(artifactEnemies(a)).sort((x, y) =>
            ((Math.imul(x.id, 104729) ^ Math.imul(a.id, 7919)) >>> 0) - ((Math.imul(y.id, 104729) ^ Math.imul(a.id, 7919)) >>> 0));
          artifactAnger(a, targets.slice(0, a.star >= 5 ? 6 : a.star === 4 ? 4 : 2), -1);
        }
        if (a.change_lev && a.star >= 3) {
          const targets = alive(artifactEnemies(a)).sort((x, y) => ((Math.imul(x.id, 83492791) ^ a.id) >>> 0) - ((Math.imul(y.id, 83492791) ^ a.id) >>> 0));
          const bid = a.star >= 7 ? 2105 : a.star === 6 ? 2104 : a.star === 5 ? 2103 : a.star === 4 ? 2102 : 2101;
          artifactStatus(a, targets.slice(0, a.star >= 7 ? 4 : a.star >= 5 ? 3 : 2), bid, a.star >= 7 ? 5 : a.star >= 5 ? 3 : a.star === 4 ? 2 : 1);
        }
      }
      if (mazeRoll(a.actor, a.actor, 13040040, 50)) {
        const targets = alive(artifactEnemies(a)).sort((x, y) =>
          ((Math.imul(x.id, 104729) ^ Math.imul(round, 7919)) >>> 0) - ((Math.imul(y.id, 104729) ^ Math.imul(round, 7919)) >>> 0));
        artifactAnger(a, targets.slice(0, a.star >= 2 ? 6 : a.star === 1 ? 4 : 2), -1);
      }
    }
    for (const a of artifacts) if (a.base_id === 13040020 && roundsThisStage === 1 && alive(artifactAllies(a)).length) {
      const targets = alive(artifactEnemies(a)).filter(u => !u.buffs.has(1331) && !artifactImmune(a, u)).sort((x, y) =>
        ((Math.imul(x.id, 104729) ^ Math.imul(a.id, 7919)) >>> 0) - ((Math.imul(y.id, 104729) ^ Math.imul(a.id, 7919)) >>> 0))
        .slice(0, Math.min(6, a.star + 2));
      for (const target of targets) a.marks.add(target);
      artifactAction(a, targets.map(target => ({ target, group: 3 - a.group, effects: [{ key: 25, val: 1 }] })));
    }
    checkArtifactHealing();
    onArtifactFollowup = (actor, action, buffStart) => { checkArtifactBurn(actor, action, buffStart); checkArtifactHealing(); };
    onArtifactAfterAction = (actor, action, natural) => {
      if (!isLiving(actor, hp) || !(Number((action.skill_play_list as any[])[0]?.skill_id) > 0)) return;
      for (const [bid, buff] of [...actor.buffs]) if ([2101,2102,2103,2104,2105].includes(bid)) {
        const source = artifacts.find(a => a.actor === buff.src);
        if (source) artifactAnger(source, [actor], bid >= 2104 ? -2 : -1, 0);
      }
      const restraint = natural && Number((action.skill_play_list as any[])[0]?.skill_id) === actor.anger_skill
        ? actor.buffs.get(10701) : undefined;
      if (restraint) {
        actor.buffs.delete(10701);
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 0,
          auto_id: restraint.autoId ?? 0, buff_id: 10701, stack: 1, duration: 1, duration_left: 0, caster_id: 0, caster_group: 0,
          target_id: actor.id, target_group: ours.includes(actor) ? 1 : 2, target_change_effs: [] }] });
      }
    };
    flushPending(); resolveDeaths(); drainDeathFollowups();
    for (turnIndex = 0; turnIndex < turnQueue.length; turnIndex++) {
      const turn = turnQueue[turnIndex];
      currentTurn = turn;
      const { unit: attacker, group, foeGroup } = turn;
      if (!alive(ours).length || !alive(foes).length) break;
      beforeTurn(attacker);
      flushPending();
      if (isLiving(attacker, hp) && !attacker.buffs.has(1331)) for (const [bid, buff] of attacker.buffs) if ([2001, 2002, 2003].includes(bid)) {
        const source = artifacts.find(a => a.actor === buff.src);
        if (source) artifactAnger(source, [attacker], bid === 2001 ? 1 : 2, 0);
      }
      for (const a of artifacts) if (a.base_id === 13040020 && a.marks.has(attacker) && isLiving(attacker, hp) && !attacker.buffs.has(1331) &&
        mazeRoll(a.actor, attacker, 13040020, 25)) {
        artifactLifeDamage(a, [attacker], 40, true);
        if (a.change_lev && a.star >= 3 && mazeRoll(a.actor, attacker, 13040023, 50)) {
          const neighbors = alive(artifactEnemies(a)).filter(u => u !== attacker &&
            Math.abs(Math.floor((u.pos - 1) / 3) - Math.floor((attacker.pos - 1) / 3)) + Math.abs((u.pos - 1) % 3 - (attacker.pos - 1) % 3) === 1);
          artifactLifeDamage(a, neighbors, [0, 0, 0, 6, 9, 12, 15, 18][a.star]);
        }
        if (a.star < 5 || !mazeRoll(a.actor, attacker, 13040025, 50)) {
          a.marks.delete(attacker);
          if (isLiving(attacker, hp)) actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
            skill_id: 0, self_type: 1, self_id: attacker.id, self_group: group, self_change_effs: [{ key: 25, val: 0 }],
            target_id: attacker.id, target_group: group, target_change_effs: [] }] });
        }
      }
      if (attacker.talents?.turnCleanseChance && mazeRoll(attacker, attacker, 205160, attacker.talents.turnCleanseChance)) {
        for (const [bid, buff] of [...attacker.buffs]) if ([1, 5, 6, 26, 38].includes(buffInfoOf(ctx, bid)?.effType ?? 0)) {
          clearStatus(attacker, bid);
          roundBuffs.push({ order, actionType: 0, autoId: buff.autoId ?? 0, buffId: bid, stack: buff.stack ?? 1,
            duration: buff.duration ?? buff.left, durationLeft: 0, casterId: buff.src.id,
            casterGroup: groupOf(buff.src), targetId: attacker.id, targetGroup: group });
        }
        flushPending();
      }
      if (attacker.buffs.has(40060)) for (const poison of attacker.maze?.poison ?? []) mazeDamage(poison.source, attacker, poison.attack);
      resolveDeaths(); drainDeathFollowups();
      for (const [bid, buff] of [...attacker.buffs]) if (buffInfoOf(ctx, bid)?.effType === 38) {
        const sources = (group === 1 ? alive(foes) : alive(ours));
        const source = sources.find(u => (u.talents?.sleepSkipAttackPct ?? 0) > 0);
        if (source) indirect(attacker, bid, { ...buff, src: source }, source.atk * source.talents!.sleepSkipAttackPct / 100);
        break;
      }
      if (!alive(ours).length || !alive(foes).length) break;
      // 前面的动作可能已经击杀目标；每次出手都重新取当前存活目标。
      const targets = group === 1 ? alive(foes) : alive(ours);
      const allies = group === 1 ? alive(ours) : alive(foes);
      // Cao Cao lends only the missing skill anger and retains at least four.
      // Voluntary transfers remain possible even though he is immune to enemy reductions.
      const blocked = [...attacker.buffs.keys()].some(bid => [1, 6, 23, 26, 38].includes(buffInfoOf(ctx, bid)?.effType ?? 0));
      const missing = Math.max(ANGER_SKILL_COST, attacker.silk?.skillAngerRequirement ?? 0) - attacker.anger;
      attacker.tacticsBorrowedAnger = undefined;
      if (attacker.talents?.tacticsBorrowAnger && missing > 0 && attacker.anger_skill > 0 && !blocked) {
        const donor = allies.filter(u => u !== attacker && u.realm === attacker.realm && u.anger - missing >= ANGER_SKILL_COST)
          .sort((a, b) => b.anger - a.anger || a.pos - b.pos || a.id - b.id)[0];
        if (donor) {
          donor.anger -= missing; donor.angerSpent += missing; mazeEffect(donor, donor, EFF_ANGER, -missing);
          donor.onAngerLoss?.(missing);
          grantAnger(donor, attacker, missing); attacker.tacticsBorrowedAnger = { round, amount: missing };
        }
      }
      if (attacker.realm === 1 && missing > 0 && attacker.anger_skill > 0 && !blocked) {
        const donor = allies.filter(u => u !== attacker && u.talents?.weiAngerReserve && u.anger - missing >= ANGER_SKILL_COST)
          .sort((a, b) => a.pos - b.pos || a.id - b.id)[0];
        if (donor) {
          donor.anger -= missing; donor.angerSpent += missing;
          donor.onAngerLoss?.(missing);
          mazeEffect(donor, donor, EFF_ANGER, -missing);
          grantAnger(donor, attacker, missing);
        }
      }
      attacker.turnConfuseKills = 0;
      const artifactBuffStart = lifecycleBuffs.length;
      const a = buildAction(ctx, attacker, targets, allies, group, foeGroup, order + 1, hp, roundBuffs, autoIdSeq, battleCfg, round, false, reactions);
      if (a) {
        const originalKills = attacker.lastActionKills ?? 0;
        order++;
        actions.push(a);
        flushPending();
        flushReactions();
        checkArtifactBurn(attacker, a, artifactBuffStart);
        checkArtifactHealing();
        afterAction(attacker, a);
        fatigueAfter(attacker, a);
        onArtifactAfterAction(attacker, a, true);
        dispatchAllyEvents(attacker, a, true, originalKills);
        const count = attacker.turnConfuseKills ?? 0;
        const talent = attacker.talents!;
        if (count && talent.confuseKillAnger && isLiving(attacker, hp)) {
          grantAnger(attacker, attacker, count * talent.confuseKillAnger);
          if (talent.confuseKillHealPct) mazeHeal(attacker, attacker, attacker.hp_max * count * talent.confuseKillHealPct / 100);
        }
      }
    }
    flushPending();
    for (const unit of alive([...ours, ...foes])) for (const [bid, buff] of [...unit.buffs]) {
      if (unit.buffs.has(1331)) continue;
      if (buff.roundEnd !== undefined && round >= buff.roundEnd) {
        const shieldLoss = removeShield(unit, bid);
        if (shieldLoss) mazeEffect(unit, unit, 44, -shieldLoss);
        unit.buffs.delete(bid);
        unit.invincible = [...unit.buffs.keys()].some(id => [7, 13, 15].includes(buffInfoOf(ctx, id)?.effType ?? 0));
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 0,
          auto_id: buff.autoId ?? 0, buff_id: bid, stack: 1, duration: buff.duration ?? 1, duration_left: 0,
          caster_id: buff.src.id, caster_group: groupOf(buff.src),
          target_id: unit.id, target_group: ours.includes(unit) ? 1 : 2, target_change_effs: [] }] });
        healOnShieldRemoval(unit, bid, buff.src);
        if (buffInfoOf(ctx, bid)?.effType === 1 && buff.endAngerDown) grantAnger(buff.src, unit, -buff.endAngerDown);
        if (bid === 10201 && unit.talents?.invincibleRenewalPct && isLiving(unit, hp) && !unit.unyieldActive) {
          const used = invincibleRenewals.get(unit) ?? 0;
          invincibleRenewals.set(unit, used + 1);
          const chance = unit.talents.invincibleRenewalPct / 2 ** used;
          // Keep independent, reproducible rolls at sub-percent precision for the halving chain.
          let seed = Math.imul(unit.id, 0x9e3779b1) ^ Math.imul(round, 0x85ebca6b) ^ Math.imul(used + 1, 0xc2b2ae35);
          seed ^= seed >>> 16; seed = Math.imul(seed, 0x85ebca6b); seed ^= seed >>> 13;
          if ((seed >>> 0) / 0x100000000 * 100 < chance) {
            const autoId = ++autoIdSeq.v;
            unit.buffs.set(bid, { left: 1, duration: 1, roundEnd: round + 1, src: unit, autoId });
            unit.invincible = true;
            lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 1,
              auto_id: autoId, buff_id: bid, stack: 1, duration: 1, duration_left: 1,
              caster_id: unit.id, caster_group: groupOf(unit), target_id: unit.id, target_group: groupOf(unit), target_change_effs: [] }] });
          }
        }
        continue;
      }
      if (buffInfoOf(ctx, bid)?.effType !== 42) continue;
      indirect(unit, bid, buff, buff.src.atk * (buff.stack ?? 1) * (unit.shield > 0 ? 1.3 : 1));
      buff.left--;
      if (buff.left <= 0 && unit.buffs.has(bid)) {
        unit.buffs.delete(bid);
        lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1,
          action_type: 0, auto_id: buff.autoId ?? 0, buff_id: bid, stack: buff.stack ?? 1,
          duration: buff.duration ?? 2, duration_left: 0,
          caster_id: buff.src.id, caster_group: groupOf(buff.src),
          target_id: unit.id, target_group: ours.includes(unit) ? 1 : 2, target_change_effs: [] }] });
      }
    }
    resolveDeaths(); drainDeathFollowups();
    // Encounter rules finish each surviving round on the same HP/anger ledger as skills.
    if (alive(ours).length && alive(foes).length) {
      // One aura per side, rather than six copies of the same dungeon rule.
      const sources = [alive(ours).find(u => u.talents?.runeDungeon?.roundBothHpLossPct || u.talents?.runeDungeon?.roundEnemyAngerLoss),
        alive(foes).find(u => u.talents?.runeDungeon?.roundBothHpLossPct || u.talents?.runeDungeon?.roundEnemyAngerLoss)];
      const living = alive([...ours, ...foes]);
      for (const source of sources) {
        const t = source?.talents?.runeDungeon;
        if (!source || !t) continue;
        // The explicit environmental drain affects both sides, including its immune guards.
        if (t.roundBothHpLossPct) for (const unit of living) mazeDamage(source, unit, unit.hp_max * t.roundBothHpLossPct / 100);
        if (t.roundEnemyAngerLoss) for (const unit of alive(ours.includes(source) ? foes : ours)) grantAnger(source, unit, -t.roundEnemyAngerLoss);
      }
      resolveDeaths(); drainDeathFollowups(); flushReactions();
    }
    if (alive(ours).length && alive(foes).length) {
      const source = alive(foes)[0];
      for (const unit of alive(ours)) if (unit.challenge?.roundHpLossPct)
        mazeDamage(source, unit, unit.hp_max * unit.challenge.roundHpLossPct / 100);
      resolveDeaths(); drainDeathFollowups();
      for (const unit of alive(foes)) if (unit.challenge?.roundAnger)
        grantAnger(unit, unit, unit.challenge.roundAnger);
      flushReactions();
    }
    for (const unit of alive([...ours, ...foes])) {
      if (unit.buffs.has(1331)) continue;
      const t = unit.talents!; const side = ours.includes(unit) ? ours : foes;
      const runeHeal = activeRune(unit).roundHeal;
      if (runeHeal && round >= runeHeal.from) mazeHeal(unit, unit, unit.hp_max * runeHeal.pct / 100);
      if (unit.silk?.roundHealPct) mazeHeal(unit, unit, unit.hp_max * unit.silk.roundHealPct / 100);
      if (unit.silk?.roundDamageStepPct || unit.silk?.roundCutStepPct) unit.silkRoundStacks = Math.min(5, (unit.silkRoundStacks ?? 0) + 1);
      if (t.tacticsIdleAnger && !tacticsActions.get(unit)) {
        grantAnger(unit, unit, t.tacticsIdleAnger);
        mazeBuff(unit, 10501, 2);
        unit.buffs.get(10501)!.immuneTypes = [1, 2, 5, 6, 8, 23, 26];
      }
      if (t.tacticsRoundActionHealPct) mazeHeal(unit, unit, unit.hp_max * t.tacticsRoundActionHealPct / 100 *
        side.reduce((sum, ally) => sum + (tacticsActions.get(ally) ?? 0), 0));
      if (t.tacticsRoundDamage && (unit.tacticsRoundStacks ?? 0) < t.tacticsRoundDamage.cap) {
        unit.tacticsRoundStacks = (unit.tacticsRoundStacks ?? 0) + 1;
        unit.damageStackPct = (unit.damageStackPct ?? 0) + t.tacticsRoundDamage.pct;
      }
      if (t.tacticsEqualAnger) {
        const matches = alive(side).filter(ally => ally !== unit && ally.anger === unit.anger);
        if (matches.length) for (const ally of [unit, ...matches]) grantAnger(unit, ally, t.tacticsEqualAnger);
      }
      if (t.tacticsRoundRecovery) {
        const recovery = t.tacticsRoundRecovery;
        if ((hp.get(unit.id) ?? 0) < unit.hp_max * recovery.below / 100) mazeHeal(unit, unit, unit.hp_max * recovery.heal / 100);
        else unit.tacticsTemporaryDamage = { round: round + 1, pct: recovery.damage };
      }
    }
    for (const unit of alive([...ours, ...foes])) {
      const every = unit.talents?.roundRepeatAngerEvery ?? 0;
      if (every && unit.followupsRound === round) grantAnger(unit, unit, Math.floor((unit.followupsThisRound ?? 0) / every));
    }
    for (const unit of alive([...ours, ...foes])) {
      const t = unit.talents?.roundAngerBelow;
      if (!t || unit.anger >= t.below) continue;
      increaseAnger(unit, t.add);
      const group = ours.includes(unit) ? 1 : 2;
      actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
        skill_id: 0, self_type: 1, self_id: unit.id, self_group: group, self_change_effs: [],
        target_id: unit.id, target_group: group, target_change_effs: [{ key: EFF_ANGER, val: t.add }] }] });
    }
    for (const unit of alive([...ours, ...foes])) {
      if (!unit.talents?.roundShareAnger || (unit.angerShareCount ?? 0) >= 3) continue;
      const side = ours.includes(unit) ? ours : foes;
      const target = alive(side).filter(u => u !== unit && !u.buffs.has(1331)).sort((a, b) => a.anger - b.anger || a.pos - b.pos)[0];
      if (!target) continue;
      const count = unit.angerShareCount ?? 0;
      grantAnger(unit, target, Math.floor(unit.anger * .5 ** (count + 1)));
      grantAnger(unit, unit, -1);
      unit.angerShareCount = count + 1;
    }
    /**
     * ★★ **回合结束时统一数一次控制**（眩晕/麻痹/沉默）—— 见 `countControls` 的注释：
     *   在 `buildAction` 里数会因为"行动顺序 / buff 是本回合刚挂的"而少数一个回合。
     */
    flushPending();
    countControls(ctx, [...ours, ...foes], hp);
    for (const unit of [...ours, ...foes]) if (unit.unyieldActive && round >= unit.unyieldEndRound!) {
      unit.unyieldActive = false;
      unit.deathHandled = false;
      clearDeadState(ctx, unit);
      const group = ours.includes(unit) ? 1 : 2;
      actions.push({ order: ++order, skill_play_list: [{ order: 0, sub_order: 1, action_type: 1,
        skill_id: 0, self_type: 1, self_id: unit.id, self_group: group, self_change_effs: [{ key: 23, val: 0 }],
        target_id: unit.id, target_group: group, target_change_effs: [] }] });
    }
    resolveDeaths(); drainDeathFollowups();
    if (alive(ours).length && alive(foes).length) for (const a of artifacts) {
      if (!alive(ours).length || !alive(foes).length) break;
      if (a.base_id === 13020010 && roundsThisStage % 2 === 1) {
        const target = alive(artifactEnemies(a)).filter(u => !u.buffs.has(1331)).sort((x, y) => (hp.get(x.id) ?? 0) - (hp.get(y.id) ?? 0) || x.pos - y.pos)[0];
        if (target) artifactAttack(a, [target], [350, 368, 386, 405, 426, 469][a.star], false);
      }
      if ([13030010, 13030020].includes(a.base_id) && roundsThisStage % 2 === 0) {
        const magic = a.base_id === 13030020;
        artifactAttack(a, alive(artifactEnemies(a)).filter(u => magic ? u.pos <= 3 : u.pos > 3), [172, 181, 190, 209, 229, 275][a.star], magic);
      }
      if (a.base_id === 13040030 && roundsThisStage % 2 === 1) {
        const targets = alive(artifactAllies(a)).filter(u => a.star >= 1 || u.pos <= 3);
        if (targets.length) {
          artifactAnger(a, targets, 1);
          if (a.star >= 2 && !(a.change_lev && a.star >= 3)) artifactBuff(a, alive(artifactAllies(a)), 1301 + Math.min(3, a.star - 2), a.star === 2 ? 6 : 12);
          if (a.change_lev && a.star >= 3) {
            artifactBuff(a, alive(artifactAllies(a)), a.star >= 7 ? 1309 : a.star === 6 ? 1308 : a.star === 5 ? 1307 : a.star === 4 ? 1306 : 1305, 12);
            const marked = alive(artifactAllies(a)).sort((x, y) => x.anger - y.anger || x.pos - y.pos).slice(0, a.star >= 6 ? 3 : 2);
            artifactStatus(a, marked, a.star >= 7 ? 2003 : a.star >= 5 ? 2002 : 2001, a.star >= 7 ? 2 : 1, true);
          }
        }
      }
      if (a.base_id === 13040060 && roundsThisStage % 2 === 1) {
        const targets = alive(artifactAllies(a));
        artifactAction(a, targets.map(target => ({ target, group: a.group, effects: [] })));
        artifactBuff(a, targets, 1311 + Math.min(3, a.star), [12, 16, 20, 24, 24, 24][a.star]);
        if (a.star >= 4) artifactHeal(a, targets, target => target.hp_max * (a.star === 4 ? .06 : .12));
        if (a.change_lev && a.star >= 3) artifactStatus(a, targets.filter(u => !u.unyieldActive).sort((x, y) =>
          (hp.get(x.id) ?? 0) - (hp.get(y.id) ?? 0) || x.pos - y.pos).slice(0, a.star >= 7 ? 3 : a.star >= 5 ? 2 : 1), 1506, 1, true, 18);
      }
      if (a.base_id === 13040070 && a.uses < (a.star >= 5 ? 2 : 1)) {
        const threshold = (a.star >= 4 ? 50 : a.star === 3 ? 40 : a.star === 2 ? 32 : 25) +
          (a.change_lev && a.star >= 3 ? (roundsThisStage - 1) * (a.star >= 5 ? 10 : a.star === 4 ? 8 : 5) : 0);
        const target = alive(artifactEnemies(a)).filter(u => !u.unyieldActive && !u.buffs.has(1331) && (hp.get(u.id) ?? 0) * 100 < u.hp_max * threshold)
          .sort((x, y) => (hp.get(x.id) ?? 0) - (hp.get(y.id) ?? 0) || x.pos - y.pos)[0];
        if (target && mazeRoll(a.actor, target, 13040070, a.star >= 1 ? 100 : 50)) {
          const highHp = (hp.get(target.id) ?? 0) >= target.hp_max * .7; const barrier = target.shield; const kills = a.kills;
          a.uses++; artifactLifeDamage(a, [target], 100, false, true);
          if (a.change_lev && a.star >= 6 && highHp && a.kills > kills && barrier > 0) {
            const neighbors = alive(artifactEnemies(a)).filter(u => u !== target &&
              Math.abs(Math.floor((u.pos - 1) / 3) - Math.floor((target.pos - 1) / 3)) + Math.abs((u.pos - 1) % 3 - (target.pos - 1) % 3) === 1);
            artifactLifeDamage(a, neighbors, 0, false, false, barrier * (a.star >= 7 ? 1 : .75), a.star >= 7 ? 30 : 40);
          }
        }
      }
      checkArtifactHealing();
    }
    resolveDeaths(); drainDeathFollowups();
    // Exile lasts through all end-of-round effects, then restores the original talents.
    for (const unit of [...ours, ...foes]) {
      const buff = unit.buffs.get(1331);
      if (!buff || round < (buff.roundEnd ?? round)) continue;
      unit.buffs.delete(1331);
      if (unit.exiledTalents) { unit.talents = unit.exiledTalents; unit.exiledTalents = undefined; }
      lifecycleBuffs.push({ order: ++order, buff_play_list: [{ order: 0, sub_order: 1, action_type: 0,
        auto_id: buff.autoId ?? 0, buff_id: 1331, stack: 1, duration: 1, duration_left: 0, caster_id: 0, caster_group: 0,
        target_id: unit.id, target_group: ours.includes(unit) ? 1 : 2, target_change_effs: [] }] });
      const source = artifacts.find(a => a.actor === buff.src);
      if (source?.change_lev && source.star >= 3 && mazeRoll(source.actor, unit, 13040013, source.star >= 4 ? 100 : 50))
        artifactStatus(source, [unit], 10701, 1, false, 0, source.star >= 7);
    }
    /**
     * ★★ `buff_action_list` 的铁律（逆向自 `RoundFightAiMgr.executeOneFrame` 偏移 3939833）：
     *
     *   ```js
     *   executeOneFrame = function (t, e) {          // t=技能帧组, e=buff 帧组
     *     if (t) { ...技能路径... } else if (e) { i = ERoundAiStatus.buf } else i = waitFinish;
     *   }
     *   ```
     *
     *   当同一个 `(order, sub_order)` **同时**有技能和 buff 时，`t` 非空 → 走技能分支，
     *   buff 帧组只是被赋值然后清空 → **每条 buff 都被静默丢弃**。
     *   所以：**每个 buff 动作必须独占一个新的 order**（插在技能动作之后，且保持连续）。
     *
     * ★ `buff_play_list[].action_type` 是 **`EBuffExeType`**（偏移 4726168）：
     *   **0=clear / 1=add / 2=timeEffect / 3=addFail** —— 和 `skill_play_list[].action_type`
     *   （`ERoundAtkType`）**同名但语义完全不同**！加 buff 必须用 **1**。
     *   填 2（timeEffect）的话：对中毒/燃烧会立刻扣一次血，其它类型什么都不做，
     *   而且**永远不会调用 `addBuff`** → 客户端 buff 状态建立不起来。
     */
      flushPending(); resolveDeaths();
      for(const side of [ours,foes]) {
        const guard=side.find(u=>u.heroMethod?.guard)?.heroMethod?.guard;
        const fallen=side.filter(u=>!isLiving(u,hp)).length;
        for(const unit of side)unit.methodGuard=guard&&isLiving(unit,hp)?
          {cut:guard.cut+guard.cutPerDead*fallen,damage:guard.damage+guard.damagePerDead*fallen}:undefined;
      }
      roundList.push({ round, skill_action_list: actions, buff_action_list: lifecycleBuffs });
      if (alive(foes).length === 0 || alive(ours).length === 0) break;
    }
    stageSnapshot.rounds = roundList.slice(stageStart).map((r, i) => ({ ...r, round: i + 1 }));
    stageSnapshot.won = !foes.some(u => isLiving(u, hp)) && ours.some(u => isLiving(u, hp));
    stageSnapshot.hpLeft = Object.fromEntries(ours.map(u => [String(u.id), hp.get(u.id) ?? 0]));
    stageSnapshot.gaStats = artifacts.map((a, i) => ({ id: a.id, group: a.group, base_id: a.base_id, name: a.name, lev: a.lev, star: a.star, color: a.color,
      total_dmg: a.actor.dealt - startArtifactStats[i].dmg, total_heal: a.actor.healed - startArtifactStats[i].heal,
      add_anger: a.actor.angerAdded - startArtifactStats[i].add, dec_anger: a.actor.angerSpent - startArtifactStats[i].dec,
      palsy_count: 0, stun_count: 0, silence_count: 0, exile_count: 0, light_count: 0, kill_count: a.kills - startArtifactStats[i].kills, change_lev: a.change_lev }));
    stageSnapshot.stats = [...ours, ...foes].map(u => ({
      id: u.id, group: ours.includes(u) ? 1 : 2, base_id: u.base_id, name: u.name,
      lev: u.lev, star: u.star, wake_lev: u.wake_lev,
      total_dmg: u.dealt - (startStats.get(u)?.dealt ?? 0),
      total_heal: u.healed - (startStats.get(u)?.healed ?? 0),
      add_anger: u.angerAdded - (startStats.get(u)?.added ?? 0),
      dec_anger: u.angerSpent - (startStats.get(u)?.spent ?? 0),
      palsy_count: u.palsyCount - (startStats.get(u)?.palsy ?? 0),
      stun_count: u.stunCount - (startStats.get(u)?.stun ?? 0),
      silence_count: u.silenceCount - (startStats.get(u)?.silence ?? 0),
      bleed_count: 0, burn_count: 0,
      is_live: isLiving(u, hp) ? 1 : 0, is_die: isLiving(u, hp) ? 0 : 1,
    }));
    while (stageSnapshot.stats.length < 8) stageSnapshot.stats.push({ id: 0, group: 1, base_id: 0, name: '', lev: 0, star: 0, wake_lev: 0, total_dmg: 0, total_heal: 0, add_anger: 0, dec_anger: 0, palsy_count: 0, stun_count: 0, silence_count: 0, bleed_count: 0, burn_count: 0, is_live: 0, is_die: 1 });
    stageSnapshots.push(stageSnapshot);
    // 全灭或达到回合上限仍有敌人，都不能继续下一关。
    if (!ours.some((u) => isLiving(u, hp)) || foes.some((u) => isLiving(u, hp))) break;
  }

  const foesLeft = foes.filter((u) => isLiving(u, hp)).length;
  const oursLeft = ours.filter((u) => isLiving(u, hp)).length;
  // 胜负完全由模拟结果决定（forceWin 仅用于测试）
  const timeoutWin = opts.timeoutHigherDamage && oursLeft > 0 && foesLeft > 0 &&
    ours.reduce((n,u)=>n+u.dealt,0) > foes.reduce((n,u)=>n+u.dealt,0);
  const win = opts.forceWin === true ? true : foesLeft === 0 && oursLeft > 0 || !!timeoutWin;

  // role_list 是播放开始时的快照。u.hp 已包含 ourHp 的跨场继承值，
  // 不能用本场结束的 hp 账本覆盖，否则客户端会从残血/零血再次播放全部伤害。
  // 最终血量由 our_hp_left 和 hero_stat 返回，独立于入场快照。
  /**
   * ★ `role_list[0].halo_id` = 本场触发的阵法 id —— 客户端战斗界面用它画阵法图标
   *   （`FightCtrl` 里 `e.matrixType = t.halo_id`，非 `none` 才显示）。
   *   与 `ourUnits()` 用的是同一个 `currentHalo()`，两边不会打架。
   */
  const ourHaloId = opts.ourHaloId ?? currentHalo(player, ctx.world.deps.data, opts.positions ?? getFormationFor(player, opts.formationSign ?? 1))?.id ?? 0;
  const roleList: Record<string, unknown>[] = [
    {
      id: player.rid, group: 1, zone_id: ctx.world.deps.config.zoneId,
      name: player.name, sex: toNum((player as unknown as { sex?: number }).sex) || 1,
      type: 0, halo_id: ourHaloId,
      hero_list: ours.map((u) => heroToProto(u, initialAnger.get(u.id))),
      ga_list: artifacts.filter(a => a.group === 1).map(a => ({ id: a.id, base_id: a.base_id, change_lev: a.change_lev })), looks: [],
    },
    {
      id: opts.foePlayer?.rid ?? 0, group: 2, zone_id: opts.foePlayer?.row.zone_id ?? ctx.world.deps.config.zoneId,
      name: opts.foePlayer?.name ?? (foeName || '敌军'), sex: opts.foePlayer?.row.sex ?? 1, type: opts.foePlayer ? 0 : 1,
      halo_id: opts.foePlayer ? currentHalo(opts.foePlayer, ctx.world.deps.data, getFormationFor(opts.foePlayer, opts.foeFormationSign ?? opts.formationSign ?? 1))?.id ?? 0 : 0,
      hero_list: foes.map((u) => heroToProto(u, initialAnger.get(u.id))),
      ga_list: artifacts.filter(a => a.group === 2).map(a => ({ id: a.id, base_id: a.base_id, change_lev: a.change_lev })), looks: [],
    },
  ];
  /** 结算面板/伤害统计读的是"打完时的血"，`hero_stat` 保持用 `hp.get()`（下面那段不用改） */

  const record = {
    type: opts.type,
    result: win ? 1 : 0,
    /**
     * ★★ `record_type` 必须是 **0**（实时战），不能是 1。
     *   逆向结论（见 docs/re/battle-playback-spec.md）：
     *   - `record_type > 0` → `setPassBtnT` 把跳过按钮图标换成 `zz_icon_tuichu`（**退出**），
     *     且 `getIsRecord()=true` 让 `getIsJump()` 短路返回 true
     *     → **任何等级都能跳过战斗**（官方要求 30 级或首充）
     *   - `record_type == 4` 还会触发 `RgManCtrl.remainStage2(4) → playRecord()`（录像重播）
     */
    record_type: 0,
    start_time: Math.floor(Date.now() / 1000),
    round,
    max_round: maxRounds,
    scene_id: opts.sceneId,
    role_list: roleList,
    round_list: roundList,
    /** 本局真正打了几关（连续战斗用；只打一关时恒为 1） */
    stages_fought: stagesFought,
    /** 我方打完后的剩余血量（`id -> hp`，连续战斗要写回存档） */
    our_hp_left: Object.fromEntries(ours.map((u) => [String(u.id), hp.get(u.id) ?? 0])),
    foe_hp_left: Object.fromEntries(foes.map((u) => [String(u.id), hp.get(u.id) ?? 0])),
    /**
     * 战斗结算统计。
     * ★ 客户端的「伤害统计」面板是**固定 8 格**（showEightCountUi → selectPage 会读 .length），
     *   数组短了会抛 "Cannot read properties of undefined (reading 'length')"。
     *   所以这里双方都放进去，并补足到至少 8 条。
     */
    hero_stat: (() => {
      const stat = (u: BattleUnit, group: number): Record<string, unknown> => ({
        id: u.id,
        group,
        base_id: u.base_id,
        name: u.name,
        lev: u.lev,
        star: u.star,
        total_dmg: u.dealt,
        total_heal: u.healed,
        add_anger: u.angerAdded,
        /** 技能额外减怒统计；常规怒气技消耗由 key=9 表示，不计入此项。 */
        dec_anger: u.angerSpent,
        /** ★★ 真实控制统计（原来三个都恒 0）：结算面板会显示"被控几回合" */
        palsy_count: u.palsyCount,
        stun_count: u.stunCount,
        silence_count: u.silenceCount,
        bleed_count: 0,
        burn_count: 0,
        is_live: u.hp > 0 || u.unyieldActive ? 1 : 0,
        is_die: u.hp > 0 || u.unyieldActive ? 0 : 1,
        wake_lev: u.wake_lev,
      });
      const list = [...ours.map((u, i) => stat({ ...u, hp: hp.get(u.id) ?? u.hp }, 1)),
                    ...foes.map((u, i) => stat({ ...u, hp: hp.get(u.id) ?? u.hp }, 2))];
      while (list.length < 8) {
        list.push(stat({ ...(ours[0] ?? foes[0]), id: 0, base_id: 0, name: '', hp: 0, unyieldActive: false,
          dealt: 0, healed: 0, angerAdded: 0, angerSpent: 0, palsyCount: 0, stunCount: 0, silenceCount: 0 } as BattleUnit, 1));
      }
      return list;
    })(),
    ga_stat: artifacts.map(a => ({ id: a.id, group: a.group, base_id: a.base_id, name: a.name, lev: a.lev, star: a.star, color: a.color,
      total_dmg: a.actor.dealt, total_heal: a.actor.healed, add_anger: a.actor.angerAdded, dec_anger: a.actor.angerSpent,
      palsy_count: 0, stun_count: 0, silence_count: 0, exile_count: a.exileCount, light_count: 0, kill_count: a.kills, change_lev: a.change_lev })),
    is_skip: 0,
  } as unknown as BattleRecord;
  if (groups.length > 1) {
    record.stage_records = stageSnapshots.map(s => ({
      ...record, stage_records: undefined,
      result: s.won ? 1 : 0, round: s.rounds.length, round_list: s.rounds,
      hero_stat: s.stats, ga_stat: s.gaStats, our_hp_left: s.hpLeft, stages_fought: 1,
      role_list: [
        { ...roleList[0], hero_list: s.ours },
        { ...roleList[1], name: s.name, hero_list: s.foes },
      ],
    }));
  }
  return record;
}
