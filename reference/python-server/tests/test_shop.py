# 商店/集市模块自测: 12 类商城列表 -> 购买(成功/货币不足/限购) -> 集市列表/购买/刷新
# 运行: cd D:\AI_project\kimi\bwxx\server && PYTHONIOENCODING=utf-8 python tests\test_shop.py
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import systems
systems.load_all()

from gamedata import gd
from proto.codec import Protocol

# 客户端进场连发的 12 种商店 (ShopCtrl.reqDataBeforeEnter / ShopConst.shopType)
ENTRY_SHOP_TYPES = [101, 301, 401, 501, 801, 1001, 1101, 1201, 1301, 701, 1601, 1701]
# ShopConst.refreshShopType
MARKET_TYPES = [1, 2, 3, 4, 5]
MARKET_LABEL = {1: 'hero_soul', 2: 'explore', 3: 'gold', 4: 'artifact_soul', 5: 'strategy'}

proto = Protocol()


class FakeSession:
    account = 't'

    def __init__(self):
        self.sent = []
        self.role = {'rid': 1, 'name': 't', 'lev': 50, 'career': 1, 'sex': 1,
                     'gold': 10000, 'coin': 999999}

    async def send(self, cmd, data):
        proto.encode_packet('recv', cmd, data)  # 每条响应必须可按 recv 表编码
        self.sent.append((cmd, data))

    def save_role(self):
        pass

    def last(self, cmd):
        for c, data in reversed(self.sent):
            if c == cmd:
                return data
        return None

    def all(self, cmd):
        return [data for c, data in self.sent if c == cmd]


async def call(s, cmd, d=None):
    fn = systems.HANDLERS[cmd]
    await fn(s, d or {})


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print('  ok -', msg)


def shop_row(shop_type, goods_id):
    for r in gd.table('shop_data')['1'].values():
        if int(r.get('shop_type') or 0) == shop_type and int(r.get('id') or 0) == goods_id:
            return r
    return None


def find_affordable(shop_type, min_limit=1):
    """找一个 lv_limit<=50、今日限购>=min_limit、元宝定价且价格<=10000 的商品。"""
    cands = []
    for r in gd.table('shop_data')['1'].values():
        if int(r.get('shop_type') or 0) != shop_type:
            continue
        if int(r.get('lv_limit') or 0) > 50 or int(r.get('vip_limit') or 0) > 0:
            continue
        tiers = r.get('today_buy_loss')
        if not isinstance(tiers, dict) or not tiers:
            continue
        t0 = sorted(tiers.values(), key=lambda t: int(t.get('min_count') or 0))[0]
        loss = [v for v in (t0.get('loss') or {}).values() if isinstance(v, dict)]
        if len(loss) == 1 and loss[0].get('label') == 'gold' and int(loss[0].get('num') or 0) <= 10000:
            cands.append((r, int(loss[0]['num'])))
    cands.sort(key=lambda x: int(x[0].get('id') or 0))
    for r, price in cands:
        if int(r.get('limit') or 0) >= min_limit:
            return r, price
    return None, 0


async def test_shop_lists():
    print('[商城] 12 类商店列表')
    s = FakeSession()
    items = gd.table('item_data')['get_data']
    for stype in ENTRY_SHOP_TYPES:
        await call(s, 12100, {'type': stype})
        data = s.last(12100)
        check(data is not None and data['type'] == stype, f'R12100 type={stype} 已回')
        check(len(data['goods']) > 0, f'type={stype} 商品列表非空 ({len(data["goods"])} 件)')
        for g in data['goods']:
            row = shop_row(stype, g['id'])
            assert row is not None, f'商品 {g["id"]} 不在 shop_data'
            assert str(row['base_id']) in items, f'商品 {g["id"]} base_id 不真实'
            assert g['today_buy_count'] == 0 and g['total_buy_count'] == 0
            want = 1 if int(row.get('lv_limit') or 0) <= 50 else 0
            assert g['check_cond'] == want, f'商品 {g["id"]} check_cond 与 lv_limit 不符'
    check(True, '全部商品 id/base_id 真实存在于 shop_data/item_data')


async def test_buy_flow():
    print('[商城] 购买: 成功扣钱发货 / 货币不足 / 限购')
    row, price = find_affordable(101, min_limit=2)
    assert row, '道具商城找不到元宝商品'
    gid, base_id = int(row['id']), int(row['base_id'])
    limit = int(row.get('limit') or 0)

    s = FakeSession()
    gold0 = s.role['gold']
    await call(s, 12101, {'type': 101, 'id': gid, 'num': 1, 'use_type': 0})
    r = s.last(12101)
    check(r['today_buy_count'] == 1 and r['total_buy_count'] == 1, '购买成功计数 +1')
    check(s.role['gold'] == gold0 - price, f'扣元宝 {price} (余 {s.role["gold"]})')
    got = [it for it in s.role['bag']['items'] if it['base_id'] == base_id]
    check(got, f'道具 {base_id} 已入包')
    check(any(d['list'][0]['base_id'] == base_id for d in s.all(17021)), '推了 R17021 获得提示')
    check(s.all(17001), '推了 R17001 背包变更')
    check(s.all(12001), '推了 R12001 货币变更')

    # 货币不足: 拒绝 + R12199 弹「元宝不足」(error_code_data 1002004)
    s2 = FakeSession()
    s2.role['gold'] = 0
    n_sent = len(s2.sent)
    await call(s2, 12101, {'type': 101, 'id': gid, 'num': 1})
    r2 = s2.last(12101)
    check(r2['today_buy_count'] == 0, '货币不足: 计数不变 (拒绝)')
    check(s2.role['gold'] == 0, '货币不足: 未扣钱')
    check(not any(d['list'][0]['base_id'] == base_id for d in s2.all(17021)), '货币不足: 未发货')
    err = s2.last(12199)
    check(err is not None and err['code'] == 1002004,
          '货币不足: R12199 code=1002004, 客户端弹「元宝不足」而非未知错误')

    # 限购到达 (limit 次成功后第 limit+1 次拒绝)
    s3 = FakeSession()
    s3.role['gold'] = 10 ** 7
    for i in range(limit):
        await call(s3, 12101, {'type': 101, 'id': gid, 'num': 1})
    r3 = s3.last(12101)
    check(r3['today_buy_count'] == limit, f'买到每日上限 {limit} 次')
    await call(s3, 12101, {'type': 101, 'id': gid, 'num': 1})
    r4 = s3.last(12101)
    check(r4['today_buy_count'] == limit, '限购到达: 拒绝, 计数不再涨')
    err3 = s3.last(12199)
    check(err3 is not None and err3['code'] == 103,
          '限购到达: R12199 code=103, 客户端弹「超出购买数量限制」')

    # 等级不足: lv_limit 高于角色等级 → R12199 弹「等级不足」(229)
    lev_row = next((r for r in gd.table('shop_data')['1'].values()
                    if int(r.get('shop_type') or 0) == 101
                    and int(r.get('lv_limit') or 0) > 50), None)
    if lev_row:
        s5 = FakeSession()
        await call(s5, 12101, {'type': 101, 'id': int(lev_row['id']), 'num': 1})
        err5 = s5.last(12199)
        check(err5 is not None and err5['code'] == 229,
              f"等级不足: R12199 code=229 (商品 {lev_row['id']} 需 lv {lev_row['lv_limit']})")
    else:
        check(True, '等级限制商品: (shop_data 中无 lv_limit>50 的 101 商品, 跳过)')

    # 每日重置: 改存档日期后限购清零
    s3.role['shop']['day'] = '2000-01-01'
    await call(s3, 12100, {'type': 101})
    g = [g for g in s3.last(12100)['goods'] if g['id'] == gid][0]
    check(g['today_buy_count'] == 0 and g['total_buy_count'] == limit, '跨天后今日限购清零, 总限购保留')


async def test_market():
    print('[集市] 5 类刷新商店列表/购买/刷新')
    s = FakeSession()
    for label in ('hero_soul', 'explore', 'artifact_soul', 'strategy', 'crushed_stone'):
        s.role[label] = 10 ** 7

    for mtype in MARKET_TYPES:
        await call(s, 12110, {'type': mtype})
        data = s.last(12110)
        check(data is not None and data['type'] == mtype, f'R12110 type={mtype} 已回')
        check(len(data['list']) == 6, f'type={mtype} 货架 6 格')
        check(all(i['lable'] == MARKET_LABEL[mtype] for i in data['list']),
              f'type={mtype} 结算货币 {MARKET_LABEL[mtype]}')
        check(all(i['is_buy'] == 0 for i in data['list']), f'type={mtype} 初始未购买')
        check(data['refresh_count_left'] == 5 and data['total_refresh'] == 5, '刷新次数 5/5')
        check(data['free__count_left'] == 1 and data['total_free_refresh'] == 1, '免费刷新 1/1')
        items = gd.table('item_data')['get_data']
        check(all(str(i['base_id']) in items for i in data['list']), f'type={mtype} 商品 base_id 真实')

    # 购买: type=1 武将集市, 花将魂
    await call(s, 12110, {'type': 1})
    shelf = s.last(12110)['list']
    pos, price = shelf[0]['pos'], shelf[0]['price']
    soul0 = s.role['hero_soul']
    await call(s, 12111, {'type': 1, 'pos': pos})
    r = s.last(12111)
    check(r['res'] == 1 and r['pos'] == pos, '集市购买成功 res=1')
    check(s.role['hero_soul'] == soul0 - price, f'扣将魂 {price}')
    bought = [i for i in s.last(12110)['list'] if i['pos'] == pos][0]
    check(bought['is_buy'] == 1, '该格标记已购')
    # 重复购买同格拒绝
    await call(s, 12111, {'type': 1, 'pos': pos})
    check(s.last(12111)['res'] == 0 and s.last(12111)['code'] == 1001006,
          '重复购买同格拒绝 (弹「物品不存在」而非未知错误)')

    # 货币不足拒绝: 弹「将魂不足」(error_code_data 1002024) 而非 code=0 未知错误
    s.role['hero_soul'] = 0
    pos2 = [i for i in s.last(12110)['list'] if not i['is_buy']][0]['pos']
    await call(s, 12111, {'type': 1, 'pos': pos2})
    check(s.last(12111)['res'] == 0 and s.last(12111)['code'] == 1002024,
          '集市货币不足拒绝, code=1002024 (将魂不足)')
    s.role['hero_soul'] = 10 ** 7

    # 刷新: 第 1 次免费
    await call(s, 12112, {'type': 1})
    check(s.last(12112)['res'] == 1, '免费刷新成功')
    m = s.last(12110)
    check(m['free__count_left'] == 0 and m['refresh_count_left'] == 5, '免费次数已用, 付费次数未动')
    check(m['free_refresh_time'] > 0, '免费刷新进入倒计时')

    # 之后付费刷新, 耗将魂 5000 (shop_data.refresh_shop)
    soul0 = s.role['hero_soul']
    await call(s, 12112, {'type': 1})
    check(s.last(12112)['res'] == 1, '付费刷新成功')
    check(s.role['hero_soul'] == soul0 - 5000, '刷新扣将魂 5000')
    check(s.last(12110)['refresh_count_left'] == 4, '付费刷新次数 4/5')

    # 刷新次数耗尽: 弹「次数不足」(error_code_data 231)
    st = s.role['shop']['market']['1']
    st['refresh_used'] = 5
    await call(s, 12112, {'type': 1})
    check(s.last(12112)['res'] == 0 and s.last(12112)['code'] == 231,
          '刷新次数耗尽拒绝 (弹「次数不足」)')

    # 刷新货币不足: 弹「将魂不足」
    st['refresh_used'] = 0
    s.role['hero_soul'] = 0
    await call(s, 12112, {'type': 1})
    check(s.last(12112)['res'] == 0 and s.last(12112)['code'] == 1002024,
          '刷新货币不足拒绝 (弹「将魂不足」)')
    s.role['hero_soul'] = 10 ** 7

    # 武将集市全部买完自动换新货架
    s2 = FakeSession()
    s2.role['hero_soul'] = 10 ** 9
    await call(s2, 12110, {'type': 1})
    for i in s2.last(12110)['list']:
        await call(s2, 12111, {'type': 1, 'pos': i['pos']})
    final = s2.last(12110)['list']
    check(all(i['is_buy'] == 0 for i in final), '全部买完后自动换一批新货')


async def main():
    for cmd in (12100, 12101, 12110, 12111, 12112):
        assert cmd in systems.HANDLERS, f'S{cmd} 未注册'
    await test_shop_lists()
    await test_buy_flow()
    await test_market()
    print('\n全部通过')


if __name__ == '__main__':
    asyncio.run(main())
