#!/usr/bin/env python3
"""
战斗性能基准测试 - Python 版本
测试：100 次完整战斗计算
"""
import sys
import os
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from systems import battle

def unit(hid, group, hp=10000, atk=1000, speed=100, pos=1):
    return {'id': hid, 'group': group, 'hp': hp, 'hp_max': hp,
            'atk': atk, 'def': 100, 'speed': speed, 'pos': pos,
            'normal_skill': 1010101, 'anger_skill': 1010102, 'anger': 2,
            'anger_start': 2, 'add_anger_stat': 0, 'dec_anger_stat': 0,
            'total_dmg': 0, 'total_heal': 0}

def benchmark():
    print("Python 战斗性能基准测试")
    print("=" * 50)

    # 准备战斗单位
    ours = [unit(i, 1, hp=10000, atk=1000) for i in range(1, 7)]
    foes = [unit(i, 2, hp=10000, atk=1000) for i in range(11, 17)]

    # 热身
    for _ in range(10):
        battle.simulate_battle(ours[:], foes[:], max_round=10)

    # 正式测试
    iterations = 100
    start = time.time()

    for _ in range(iterations):
        battle.simulate_battle(ours[:], foes[:], max_round=10)

    elapsed = time.time() - start
    avg = elapsed / iterations * 1000

    print(f"迭代次数: {iterations}")
    print(f"总耗时: {elapsed:.2f} 秒")
    print(f"平均每次: {avg:.2f} 毫秒")
    print(f"每秒处理: {iterations/elapsed:.2f} 次战斗")

if __name__ == '__main__':
    benchmark()
