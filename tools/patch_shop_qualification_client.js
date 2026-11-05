// Use the server's qualified shelf state for normal shops, including rune/rank gates.
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), marker = '/* BWXX_SHOP_QUALIFICATION_V1 */';
for (const rel of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const file = path.join(root, rel); let source = fs.readFileSync(file, 'utf8');
  if (source.includes(marker)) { console.log('Already patched ' + rel); continue; }
  const item = source.indexOf('var ShopListItem=function('), end = source.indexOf('__reflect(ShopListItem.prototype', item);
  assert.ok(item >= 0 && end > item, 'Original ShopListItem required');
  let body = source.slice(item, end);
  const start = body.indexOf('if("object"==typeof this.info.conds){'), finish = body.indexOf('if(!this.price_data)', start);
  assert.ok(start >= 0 && finish > start, 'Original condition block required');
  const gate = marker + 'if(0===this.info.check_cond){CommonUtils.setComponentGray(this.priceGroup1,!1);this.priceGroup1.$setTouchEnabled(!1);this.priceGroup1.$setTouchChildren(!1);var cond=this.info.conds&&this.info.conds[0];this.butCountLab.text=cond&&"dungeon_rune_week_score"===cond.label?StringUtil.format("积分[0]可购",cond.target_value):"购买条件未满足";}';
  body = body.slice(0, start) + gate + body.slice(finish);
  const click = 'e.prototype.clickBuyBtn=function(){if(this.info.is_refresh_shop=!1,';
  assert.ok(body.includes(click), 'Original purchase handler required');
  body = body.replace(click, 'e.prototype.clickBuyBtn=function(){if(this.info&&0===this.info.check_cond)return void ViewMgr.gInst().showTips("购买条件未满足");if(this.info.is_refresh_shop=!1,');
  source = source.slice(0, item) + body + source.slice(end);
  source = source.split('\n').map(line => line.includes(marker) ? line.replace(/[\t \r]+$/, '') : line).join('\n');
  fs.writeFileSync(file, source); console.log('Patched ' + rel);
}
