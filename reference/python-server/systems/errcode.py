# -*- coding: utf-8 -*-
"""客户端错误码统一出口 (任务 FIX-2)。

客户端把协议里的 code 字段直接查 `error_code_data` 配置表显示文案
(GlobalCtrl.getNetErrorMsg: RES.getRes('error_code_data_json')[code]),
查不到/为 0 时显示「未知错误」。

因此服务端所有失败回包必须携带**客户端认识的错误码**, 不能再回 code=0。

商店模块专用错误推送:
  R12199 {code} —— ShopCtrl.on12199 → showTips(getNetErrorMsg(code))
  R17099 {code} —— 背包通用错误 (scmd17099 同样弹文案)
"""
from gamedata import gd

# (R12199 为服务端主动推送; 客户端不发 S12199, 无需注册处理器)

# ---- error_code_data 中的通用码 ----
OK = 1                 # 操作成功 (部分协议 res 用)
LEVEL_SHORT = 229      # 等级不足
VIP_SHORT = 1004001    # VIP等级不足
COUNT_SHORT = 231      # 次数不足
LIMIT_REACHED = 103    # 超出购买数量限制
ITEM_MISSING = 1001006     # 物品不存在
ITEM_SHORT = 1002015       # 物品数量不足
BAG_FULL = 1001014         # 背包已满
BAD_PARAM = 228            # 前端参数有误

# ---- 货币 label (role 顶层字段) -> error_code_data 的「XX不足」码 ----
CURRENCY_SHORT = {
    'gold': 1002004,           # 元宝不足
    'coin': 1002017,           # 铜钱不足
    'gold_bind': 1002018,      # 绑定铜钱不足 (近似; 表无绑定元宝码)
    'hero_soul': 1002024,      # 将魂不足
    'explore': 1002035,        # 寻宝积分不足
    'artifact_soul': 1002042,  # 器魂不足
    'strategy': 1002031,       # 谋略不足
    'crushed_stone': 1002062,  # 碎石不足
    'prestige': 1002025,       # 名望不足
    'exploit': 1002026,        # 战功不足
    'contribution': 1002027,   # 军团贡献不足
    'hero_exp': 1002028,       # 武将经验不足
    'travel': 1002029,         # 历练不足
    'ware_soul': 1002030,      # 兵魂不足
    'jade': 1002053,           # 灵石不足
    'ancient_iron': 1002044,   # 上古玄铁不足
    'honour': 1002045,         # 荣誉值不足
    'military_exploit': 1002059,  # 军功不足
}

_FALLBACK = ITEM_SHORT

_CODES_CACHE = None


def _valid_codes():
    """error_code_data 全部码集合 (校验用, 防止把客户端不认识的码发出去)。"""
    global _CODES_CACHE
    if _CODES_CACHE is None:
        try:
            _CODES_CACHE = {int(k) for k in gd.table('error_code_data')}
        except Exception:
            _CODES_CACHE = set()
    return _CODES_CACHE


def currency_short_code(label):
    """货币 label -> 「XX不足」错误码; 未映射的货币回退到「物品数量不足」。"""
    code = CURRENCY_SHORT.get(label, _FALLBACK)
    if _valid_codes() and code not in _valid_codes():
        return _FALLBACK
    return code


async def push_shop_error(s, code):
    """商店模块错误提示: 推 R12199, 客户端弹 error_code_data[code] 文案。"""
    code = int(code)
    if code <= 0:
        return
    if _valid_codes() and code not in _valid_codes():
        code = _FALLBACK
    await s.send(12199, {'code': code})
