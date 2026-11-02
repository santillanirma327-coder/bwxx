'use strict';
const fs = require('node:fs'), path = require('node:path');
const marker = '/* gold-products-v1 */';
const helper = `${marker}
var ProductGoldPayment={rate:10,cost:function(yuan){return Number(yuan)*this.rate},label:function(yuan){return this.cost(yuan)+"元宝"},product:function(id){return GlobalCtrl.gInst().getCurlModel().getChargeData(id)},productLabel:function(id){var p=this.product(id);return p?this.label(p.price):"商品不存在"}};
`;
function section(source, name, change) {
  const start = source.indexOf('var ' + name + '='), end = source.indexOf('__reflect(', start);
  if (start < 0 || end < start) throw Error('Missing client class ' + name);
  const body = source.slice(start, end), patched = change(body);
  if (patched === body) throw Error('Missing expected price handler in ' + name);
  return source.slice(0, start) + patched + source.slice(end);
}
function apply(source) {
  if (source.startsWith(marker)) return source;
  source = section(source, 'RechargeCtrl', body => {
    const from = 'e.prototype.rechargeMoney=function(t){var e=PlatformMgr.gInst(),i=e.isOutside();i?e.pay(t):GmCtrl.gInst().send10110Msg("模拟后台充值 "+t)}';
    if (!body.includes(from)) throw Error('Unexpected native payment controller');
    return body.replace(from, 'e.prototype.rechargeMoney=function(t){var p=ProductGoldPayment.product(t);if(!p)return void GlobalCtrl.gInst().showErrorMsg("商品不存在");if(0!=p.type){var c=ProductGoldPayment.cost(p.price),r=RoleCtrl.gInst().getRoleInfo();return !r||Number(r.gold)<c?void GlobalCtrl.gInst().showErrorMsg("元宝不足（需"+c+"元宝）"):void this.send12302(0,t)}var e=PlatformMgr.gInst(),i=e.isOutside();i?e.pay(t):GmCtrl.gInst().send10110Msg("模拟后台充值 "+t)}');
  });
  // Adapt presentation only. Config prices and activity/paid-qualification comparisons stay in yuan.
  const labels = ['RechargeDayGiftUi','RechargeGrowUpGiftItem','RechargePrivilegeShopItem','GiftBagSnapUpItemUi','GiftItemUi','GrowUpFundUi',
    'LimitDtUi','MidAutumnActivityPage2','MidAutumnActivityPageItem5','JadeDrawLimitTimeGiftUi','SwingGiftFashionGiftUi','SwingGiftLimitTimeGiftUi','SwingGiftLimitTimeMarketItem'];
  for (const name of labels) source = section(source, name, body => body
    .replace(/StringUtil\.format\("\[0\]\s*元(?:抢购)?",([^()]+?)\)/g, 'ProductGoldPayment.label($1)')
    .replace('this.cp1.text="现价："+e.day_pkg_price', 'this.cp1.text="现价："+ProductGoldPayment.label(e.day_pkg_price)')
    .replace('this.cp0.text="原价："+e.day_pkg_old_price', 'this.cp0.text="原价："+ProductGoldPayment.label(e.day_pkg_old_price)')
    .replace('this.priceLab.text=StringUtil.format("[0]",this.info.price)', 'this.priceLab.text=ProductGoldPayment.label(this.info.price)')
    .replace('1==e.is_test?', '0==1?'));
  for (const name of ['ZLAdvUi','SiegeZlAdvUi','YsEctAdvUi','SymbolZlAdvui','MzZlAdvUi']) {
    // The maze view's historical class spelling is discovered and asserted below.
    if (!source.includes('var ' + name + '=')) {if(name === 'MzZlAdvUi') continue; throw Error('Missing client view ' + name);}
    source = section(source, name, body => body.replace(/"￥"\+([a-z]\.\w+)/g, 'ProductGoldPayment.label($1)'));
  }
  for (const [name, from, to] of [
    ['SongliGifUi','this.cpb.label=i.price+"元"','this.cpb.label=ProductGoldPayment.label(i.price)'],
    ['SdgcGifUi','this.cpbL1.text=i.sell_price+"元"','this.cpbL1.text=ProductGoldPayment.label(i.sell_price)'],
    ['RcgXFZGRd','t.price+"元"','ProductGoldPayment.label(t.price)'],
    ['DzlbItem','this.cp1.label=t.price+"元"','this.cp1.label=ProductGoldPayment.label(t.price)'],
    ['RfmGifUi','this.cp4.label=e.price+"元"','this.cp4.label=ProductGoldPayment.label(e.price)'],
    ['DsoSkinRd','this.cp3.text=t.price+"元"','this.cp3.text=ProductGoldPayment.label(t.price)'],
  ]) source = section(source, name, body => body.replace(from, to));
  for (const name of ['FundsNewUi','FundsNewUi2','FundsUi','FundsUi2']) source = section(source, name, body => {
    const target = name.startsWith('FundsNew') ? 'this.cp8' : 'this.cp10';
    return body.replace('this.info=i,', 'this.info=i,' + target + '.label=ProductGoldPayment.productLabel(this.funId),');
  });
  const mazeStart = source.indexOf('this.cp9.labelDisplay.text="￥"+i.money');
  if (mazeStart >= 0) {
    const prev = source.lastIndexOf('__reflect(', mazeStart), next = source.indexOf('var ', prev), name = /^var (\w+)=/.exec(source.slice(next))?.[1];
    if (!name) throw Error('Cannot resolve maze advanced view');
    source = section(source, name, body => body.replace('"￥"+i.money', 'ProductGoldPayment.label(i.money)'));
  }
  return helper + source.replace(/[ \t]+(\r?\n|$)/g, '$1');
}
if (require.main === module) {
  const file = process.argv[2] || path.resolve(__dirname, '../client/js/main.min_e2686cb9.js');
  fs.writeFileSync(file, apply(fs.readFileSync(file, 'utf8')));
}
module.exports = {apply};
