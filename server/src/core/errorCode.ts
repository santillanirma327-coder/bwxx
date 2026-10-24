/**
 * 客户端错误码统一出口（MIGRATE-3.1：移植 Python `server/systems/errcode.py`，FIX-2 成果）。
 *
 * ## 设计依据
 *
 * 客户端收到错误码后**直接查 `error_code_data` 配置表**显示文案
 * （`GlobalCtrl.getNetErrorMsg: RES.getRes('error_code_data_json')[code]`），
 * 查不到或为 0 时显示「未知错误」。因此服务端所有失败提示必须携带
 * **客户端表里真实存在的码**，不能发明新码。
 *
 * ⚠️ 不采用任务书里 1xxx-9xxx 的分段方案 —— 那是按"预期结构"臆造的，
 *    客户端根本不认识那些码，发出去全部显示「未知错误」。
 *    真实方案：直接用 `error_code_data` 表里的码（如 229 等级不足 / 1002004 元宝不足）。
 *
 * ## 推送通道
 *
 *   R12199 {code} —— 商店模块错误（`ShopCtrl.on12199` → 弹文案）
 *   R17099 {code} —— 背包通用错误（`scmd17099` 同样弹文案）
 *
 * （本文件只管码的定义与校验，发包见 `game/modules/error.ts`。）
 */
import type { GameData } from '../data/configLoader.ts';

/** error_code_data 中的通用码（与 Python errcode.py 逐一对应） */
export const ErrorCode = {
  OK: 1, // 操作成功（部分协议 res 用）
  LEVEL_SHORT: 229, // 等级不足
  VIP_SHORT: 1004001, // VIP等级不足
  COUNT_SHORT: 231, // 次数不足
  LIMIT_REACHED: 103, // 超出购买数量限制
  ITEM_MISSING: 1001006, // 物品不存在
  ITEM_SHORT: 1002015, // 物品数量不足
  BAG_FULL: 1001014, // 背包已满
  BAD_PARAM: 228, // 前端参数有误
} as const;

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

/** 货币 label（role 顶层字段）-> error_code_data 的「XX不足」码 */
export const CURRENCY_SHORT: Record<string, number> = {
  gold: 1002004, // 元宝不足
  coin: 1002017, // 铜钱不足
  gold_bind: 1002018, // 绑定铜钱不足（近似；表无绑定元宝码）
  hero_soul: 1002024, // 将魂不足
  explore: 1002035, // 寻宝积分不足
  artifact_soul: 1002042, // 器魂不足
  strategy: 1002031, // 谋略不足
  crushed_stone: 1002062, // 碎石不足
  prestige: 1002025, // 名望不足
  exploit: 1002026, // 战功不足
  contribution: 1002027, // 军团贡献不足
  hero_exp: 1002028, // 武将经验不足
  travel: 1002029, // 历练不足
  ware_soul: 1002030, // 兵魂不足
  jade: 1002053, // 灵石不足
  ancient_iron: 1002044, // 上古玄铁不足
  honour: 1002045, // 荣誉值不足
  military_exploit: 1002059, // 军功不足
};

/** 未映射货币 / 表外码的统一回退（「物品数量不足」） */
export const FALLBACK_ERROR_CODE = ErrorCode.ITEM_SHORT;

/** error_code_data 合法码集合缓存（每个 GameData 实例算一次） */
const codesCache = new WeakMap<GameData, Set<number>>();

/**
 * error_code_data 全部码集合（校验用，防止把客户端不认识的码发出去）。
 * 表是扁平结构 `{"228": "前端参数有误", ...}`；表缺失时返回空集合（调用方跳过校验）。
 */
export function validErrorCodes(data: GameData): Set<number> {
  const hit = codesCache.get(data);
  if (hit) return hit;
  let set: Set<number>;
  try {
    const t = data.table<Record<string, unknown>>('error_code_data');
    set = new Set(Object.keys(t).map((k) => Number(k)).filter((n) => Number.isFinite(n)));
  } catch {
    set = new Set();
  }
  codesCache.set(data, set);
  return set;
}

/**
 * 校验错误码：合法码集合非空且 code 不在其中 → 回退 FALLBACK_ERROR_CODE。
 * （对齐 Python：表没加载时不做拦截，避免误伤。）
 */
export function sanitizeErrorCode(data: GameData, code: number): number {
  const n = Math.trunc(Number(code) || 0);
  const valid = validErrorCodes(data);
  if (valid.size > 0 && !valid.has(n)) return FALLBACK_ERROR_CODE;
  return n;
}

/** 货币 label -> 「XX不足」错误码；未映射货币 / 表外码回退「物品数量不足」 */
export function currencyShortCode(label: string, data?: GameData): number {
  const code = CURRENCY_SHORT[label] ?? FALLBACK_ERROR_CODE;
  return data ? sanitizeErrorCode(data, code) : code;
}

/** 查表取错误文案（客户端同款口径），取不到返回「未知错误」 */
export function errorText(data: GameData, code: number): string {
  const t = data.table<Record<string, unknown>>('error_code_data');
  const v = t[String(Math.trunc(Number(code) || 0))];
  return typeof v === 'string' && v !== '' ? v : '未知错误';
}
