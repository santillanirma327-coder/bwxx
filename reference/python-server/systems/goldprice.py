# -*- coding: utf-8 -*-
"""复活服元宝定价表 (任务 B6)。

规则: 人民币面值 × 100 = 元宝 (1 元 = 100 元宝)。
配置表价格字段保持官方原值不动, 一律在代码中经 rmb_to_gold() 换算。
长期收益类 (月卡) 给复活服优惠价 (5 折)。
"""

# 1 元 = 100 元宝
RMB_GOLD_RATE = 100

# 官服元宝 → 新服元宝换算率: 官服 1 元 = 10 元宝, 新服 1 元 = 100 元宝,
# 故配置表 loss 里的官服元宝价 × 10 后购买力等价 (人民币价格不变)。
LEGACY_GOLD_RATE = 10


def rmb_to_gold(rmb_price):
    """人民币 → 元宝 (1:100)。"""
    return int(rmb_price or 0) * RMB_GOLD_RATE


def legacy_gold(legacy_num):
    """配置表 loss 中的官服元宝价 → 新服元宝 (× 10)。"""
    return int(legacy_num or 0) * LEGACY_GOLD_RATE


# 复活服优惠价 (长期收益类, 与指挥官确认过的定价; 未确认前按 1:100)
REVIVAL_PRICES = {
    'monthly_card': 1500,    # 30 元月卡 = 3000 元宝 → 复活服 1500 (5 折)
}


def deduct_gold(role, amount):
    """扣除元宝。

    Args:
        role: 玩家存档 (s.role)
        amount: 扣除数量

    Returns:
        bool: 是否成功扣除 (元宝不足时 False, 存档不变)
    """
    current_gold = int(role.get('gold', 0))
    if current_gold < amount:
        return False
    role['gold'] = current_gold - amount
    return True
