// Pure skill description semantics. No database, player or module initialization.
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
export const FoeScope = {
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

export function maximumAttackTargets(info: { scope: number; pickCount: number }): number {
  return info.scope === FoeScope.all ? 6 : info.scope === FoeScope.twoRows || info.scope === FoeScope.splash ? 4 :
    info.scope === FoeScope.row ? 2 : info.scope === FoeScope.front ? (info.pickCount === 1 ? 1 : 3) :
    info.scope === FoeScope.back ? (info.pickCount === 1 ? 1 : 3) : info.scope === FoeScope.pick ? Math.max(1, info.pickCount) : 1;
}

/** `pick` 范围的挑选依据 */
type PickBy = 'random' | 'lowestHp' | 'lowestHpPct' | 'topAtk' | 'lowestAnger';

export interface SkillInfo {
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

export function parseSkill(desc?: string, actType?: number): SkillInfo {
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
export function defaultSkillInfo(): SkillInfo {
  return parseSkill();
}
