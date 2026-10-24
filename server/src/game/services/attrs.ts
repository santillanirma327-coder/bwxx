/**
 * 属性 ID 字典 —— 解开配置表里所有 attr / assets / label 的钥匙。
 *
 * 严格来源: 客户端 main.min js 里的 `AttrNameConst` 枚举（偏移 ~3468400）与 `roleConst` 映射表，
 * 不是推测值。三段:
 *   ATTR       正向 ID (>0)   战斗属性，出现在 attr 对象里，形如 {"11":"1600"}
 *   RES_ATTR   负向 ID (<0)   玩家资源/计数器，出现在协议 assets 与配置 label 里
 *   ROLE_CONST 属性 id -> 客户端内部键名（客户端 roleConst 的原样搬运，服务端下发属性时按它命名）
 *   LABEL_ATTR 配置表 award/loss 的 label -> 资源 attr id（label 与实际上的 id 命名并不一致，
 *              例如 label `ancient_iron` 对应 id -80 `attr_assets_ancient_iron`，别想当然）
 */

/** 战斗属性（正向）—— AttrNameConst.Player_* */
export const ATTR = {
  hp_max: 11,
  dmg: 13,
  critdmg: 18,
  dmg_enhance: 22,
  dmg_reduce: 23,
  phy_def_per: 27,
  spell_def_per: 28,
  phy_def: 29,
  spell_def: 30,
  hp_max_per: 51,
  dmg_per: 53,
  defence_per: 54,
  critdmg_reduce: 70,
  crit_pro_per: 77,
  again_crit_per: 78,
  evasion_pro_per: 79,
  hit_pro_per: 80,
  block_pro_per: 81,
  hitrate_pro_per: 82,
  cure_pro_per: 84,
  dosis_curativa_per: 85,
  pvp_dmg_enhance: 86,
  pvp_dmg_reduce: 87,
  fight_dmg_per: 89,
  kill_wei: 142,
  kang_wei: 143,
  kill_shu: 144,
  kang_shu: 145,
  kill_wu: 146,
  kang_wu: 147,
  kill_qun: 148,
  kang_qun: 149,
  guild_shuchu_lev: 1000001,
  guild_kongzhi_lev: 1000002,
  guild_roudun_lev: 1000003,
  guild_fuzhu_lev: 1000004,
} as const;

/** 资源 / 计数器（负向）—— AttrNameConst.Player_* 全部 */
export const RES_ATTR = {
  exp: -1,
  coin: -2,
  gold: -3,
  lev: -10,
  exp_max: -11,
  fc: -21,
  energy: -26,
  vip_lev: -32,
  guild_id: -36,
  guild_name: -37,
  guild_job: -38,
  hero_soul: -45,
  prestige: -46,
  exploit: -47,
  explore: -48,
  contribution: -49,
  hero_exp: -50,
  travel: -51,
  artifact_soul: -53,
  strategy: -54,
  jade: -55,
  active: -56,
  call_score: -57,
  call_score_max: -58,
  money: -59,
  every_day_charge: -61,
  name: -66,
  rename_cnt: -69,
  attr_role_province: -70,
  attr_role_city: -71,
  attr_assets_secret: -74,
  attr_assets_devote_score: -75,
  ware_soul: -76,
  knife_stone: -77,
  honour: -78,
  attr_assets_zl_score: -79,
  attr_assets_ancient_iron: -80,
  attr_assets_cloth: -81,
  attr_swd: -82,
  reputation: -83,
  attr_hrs: -84,
  attr_hrs_exp: -85,
  destiny: -86,
  country_pass_sum: -87,
  help_point: -88,
  military_exploit: -89,
  stargaze_score: -90,
  nether_fruit: -91,
  crushed_stone: -92,
  method_1: -93,
  method_2: -94,
  vip_exp: -109,
} as const;

/** 客户端 roleConst: 属性 id -> 内部键名（原样搬运，服务端组装属性下发时按它命名） */
export const ROLE_CONST: Record<number, string> = {
  [-1]: 'exp',
  [-11]: 'exp_max',
  [-3]: 'gold',
  [-2]: 'coin',
  [-45]: 'hero_soul',
  [-46]: 'prestige',
  [-47]: 'exploit',
  [-48]: 'explore',
  [-49]: 'contribution',
  [-26]: 'energy',
  [-50]: 'hero_exp',
  [-51]: 'travel',
  [-53]: 'artifact_soul',
  [-54]: 'strategy',
  [-61]: 'every_day_charge',
  [-32]: 'vip_lev',
  [-109]: 'vip_exp',
  [-36]: 'guild_id',
  [-37]: 'guild_name',
  [-38]: 'guild_job',
  [-21]: 'fc',
  [-10]: 'lev',
  [-66]: 'name',
  [-55]: 'jade',
  [-56]: 'active',
  [-57]: 'call_score',
  [-58]: 'call_score_max',
  [-59]: 'money',
  [-69]: 'rename_cnt',
  [-70]: 'attr_role_province',
  [-71]: 'attr_role_city',
  [-74]: 'attr_assets_secret',
  [-75]: 'attr_assets_devote_score',
  [-79]: 'attr_assets_zl_score',
  [-76]: 'ware_soul',
  [-80]: 'attr_assets_ancient_iron',
  [-77]: 'knife_stone',
  [-78]: 'honour',
  [-81]: 'attr_assets_cloth',
  [-82]: 'attr_swd',
  [-83]: 'reputation',
  [-84]: 'attr_hrs',
  [-85]: 'attr_hrs_exp',
  [-86]: 'destiny',
  [-87]: 'country_pass_sum',
  [-88]: 'help_point',
  [-89]: 'military_exploit',
  [-90]: 'stargaze_score',
  [-91]: 'nether_fruit',
  [-92]: 'crushed_stone',
  [-93]: 'method_1',
  [-94]: 'method_2',
};

/**
 * 配置表 award/loss 的 label -> 资源 attr id。
 * 注意 label 用词与实际 attr 名/编号并不一致（服务端自检工具会校验覆盖率）:
 *   ancient_iron -> -80、cloth -> -81、horse_soul -> -76(ware_soul)、
 *   sword_door_score -> -82(attr_swd)、zl_score -> -79、military_exploit -> -89
 */
export const LABEL_ATTR: Record<string, number> = {
  item: 0, // 特殊: 走 item_data.base_id
  coin: -2,
  gold: -3,
  exp: -1,
  hero_exp: -50,
  contribution: -49,
  artifact_soul: -53,
  strategy: -54,
  jade: -55,
  prestige: -46,
  ware_soul: -76,
  secret: -74,
  devote_score: -75,
  knife_stone: -77,
  seal_destiny_exp: -86,
  stargaze_score: -90,
  method_1: -93,
  method_2: -94,
  cloth: -81,
  nether_fruit: -91,
  honour: -78,
  ancient_iron: -80,
  hero_soul: -45,
  exploit: -47,
  reputation: -83,
  military_exploit: -89,
  sword_door_score: -82,
  /**
   * ★★ **马魂 / 战马青草**（2026-10-05 修）：客户端 `AttrNameConst.PLAYER_HRS = 'attr_hrs'`（**-84**）、
   * `PLAYER_HRS_EXP = 'attr_hrs_exp'`（**-85**），R12011 里的字段名是 `horse_soul` / `horse_exp`
   * （`main.beautified.js:83949`）。老实现把 `horse_soul` 指到 `ware_soul`(-76) ⇒
   * 配置里 `label:'horse_soul'`（`shop_data` 8 处）扣的是**兵魂**、显示的马魂永远是 0。
   */
  horse_soul: -84,
  horse_exp: -85,
  zl_score: -79,
  explore: -48,
  vip_exp: -109,
  crushed_stone: -92,
  energy: -26,
  travel: -51,
  // 客户端图标表里有、但当前配置未使用的 label
  fc: -21,
  lev: -10,
  call_score: -57,
  money: -59,
};

const NAME_BY_ID = new Map<number, string>();
for (const [k, v] of Object.entries(ATTR)) NAME_BY_ID.set(v, k);
for (const [k, v] of Object.entries(RES_ATTR)) NAME_BY_ID.set(v, k);

export function attrName(id: number): string {
  return NAME_BY_ID.get(id) ?? `attr_${id}`;
}

export function labelToAttr(label: string): number | undefined {
  return LABEL_ATTR[label];
}

/**
 * ★★★ **资源伪道具**：`item_data.get_data[base_id].group === 17` 的那些"道具"
 * —— 它们不是真道具，**应该加进钱包**（银币/铜钱/经验…），塞进背包就是"东西没掉"。
 *
 * ## 为什么需要它（2026-10-03 用户实测）
 *
 * 用户：「主线打完该掉的东西都不掉」。
 * 主线的关卡奖励 `main_guard_data.stageData[1].reward` 长这样：
 * ```json
 * {"0":{"type":"gain","label":"item","base_id":1, "num":200},
 *  "1":{"type":"gain","label":"item","base_id":13,"num":10},
 *  "2":{"type":"gain","label":"item","base_id":4, "num":2000},
 *  "3":{"type":"gain","label":"item","base_id":14,"num":100}}
 * ```
 * 全是 `label: "item"` —— 但 base_id **1/4/13/14 是资源**（= `item_data.get_data` 里
 * `group: 17` 的伪道具：1=经验、4=铜钱、13=武将经验、14=游历值），
 * `grantByDesc()` 原来一律 `addItem()` → 背包里多了一堆看不见的"经验/铜钱"，
 * 资源栏一分没涨 ⇒ 看起来就是**什么都没掉**。
 *
 * 编号以 BWXX assets_data.type.item_id 与原生 PropsConst 为准，
 * 不能把负属性编号的绝对值当作道具编号。战令经验/特权/兑换道具仍由各系统处理。
 */
export const RES_ITEM_BASE_ID: Record<number, string> = {
  1: 'exp',
  2: 'gold',
  3: 'gold_bind',
  4: 'coin',
  5: 'hero_soul',
  6: 'prestige',
  7: 'exploit',
  8: 'explore',
  9: 'contribution',
  10: 'energy',
  12: 'vip_exp',
  13: 'hero_exp',
  14: 'travel',
  16: 'artifact_soul',
  17: 'strategy',
  18: 'jade',
  20: 'ware_soul',
  21: 'zl_score',
  55: 'secret',
  56: 'devote_score',
  62: 'ancient_iron',
  63: 'knife_stone',
  65: 'honour',
  67: 'cloth',
  69: 'sword_door_score',
  72: 'reputation',
  /** ★ 战马：74 = 马魂（`attr_hrs` -84）、75 = 战马青草（`attr_hrs_exp` -85） */
  74: 'horse_soul',
  75: 'horse_exp',
  76: 'seal_destiny_exp',
  84: 'military_exploit',
  86: 'stargaze_score',
  88: 'nether_fruit',
  89: 'crushed_stone',
};

/**
 * 道具 base_id → 资源 label（是资源伪道具才返回；`undefined` = 真道具）。
 */
export function resourceLabelOfItem(baseId: number): string | undefined {
  const label = RES_ITEM_BASE_ID[baseId];
  if (!label) return undefined;
  return labelToAttr(label) === undefined ? undefined : label;
}

/** 属性 id -> 客户端内部键名（正向属性返回 attrName） */
export function roleKey(id: number): string {
  return ROLE_CONST[id] ?? attrName(id);
}

/** 解析配置表里的 attr 对象 {"11":"1600"} -> Map<number, number>（键值都是字符串，需要转数字） */
export function parseAttrObject(raw: unknown): Map<number, number> {
  const out = new Map<number, number>();
  if (raw === null || raw === undefined || raw === '' || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(k);
    const val = typeof v === 'number' ? v : Number(v);
    if (Number.isFinite(id) && Number.isFinite(val)) out.set(id, val);
  }
  return out;
}

/** 合并多份属性（同 id 相加） */
export function mergeAttrs(...maps: Map<number, number>[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const m of maps) {
    for (const [k, v] of m) out.set(k, (out.get(k) ?? 0) + v);
  }
  return out;
}

/** 客户端 GETATTRLISTBYATTR 的等价实现: attr 对象 -> 排序后的 [{key,value}] */
export function attrList(raw: unknown, order: number[] = []): { key: number; value: number; index: number }[] {
  const map = parseAttrObject(raw);
  const out: { key: number; value: number; index: number }[] = [];
  for (const [key, value] of map) out.push({ key, value, index: order.indexOf(key) });
  out.sort((a, b) => (a.index === -1 ? order.length : a.index) - (b.index === -1 ? order.length : b.index));
  return out;
}
