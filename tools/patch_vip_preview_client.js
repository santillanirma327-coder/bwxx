const fs = require('node:fs');
const path = require('node:path');
const patches = [
  ['this.content.$setVisible(!1),void this.bestLevImg.$setVisible(!0);',
   'this.content.$setVisible(!1),this.first_request=!1,void this.bestLevImg.$setVisible(!0);'],
  ['.prototype.scmd12401Handler=function(t){var e=this;this.vipInfo=t.getDataArray()[0];var i=0;',
   '.prototype.scmd12401Handler=function(t){var e=this,nextVipInfo=t.getDataArray()[0],keepSelectedVip=!this.first_request&&this.vipInfo&&this.vipInfo.vip_lv===nextVipInfo.vip_lv;this.vipInfo=nextVipInfo,keepSelectedVip||(this.first_request=!0);var i=0;'],
  [',this.vipLevBm.text=i.toString(),this.select_vip_lev=i',
   ',keepSelectedVip&&this.select_vip_lev>0&&this.m_curCtrl.getLevelConfigByLev(this.select_vip_lev)&&(i=this.select_vip_lev),this.rightBtn.$setVisible(!!this.m_curCtrl.getLevelConfigByLev(i+1)),this.vipLevBm.text=i.toString(),this.select_vip_lev=i'],
  ['this.select_vip_lev=e,this.rightBtn.$setVisible(!0)',
   'this.select_vip_lev=e,this.vipLevBm.text=e.toString(),this.rightBtn.$setVisible(!0)'],
  ['this.select_vip_lev=e;var l=this.m_curCtrl.getLevelConfigByLev',
   'this.select_vip_lev=e,this.vipLevBm.text=e.toString();var l=this.m_curCtrl.getLevelConfigByLev'],
];
function apply(source) {
  const start = source.indexOf('var VipUi='), end = source.indexOf('__reflect(VipUi.prototype', start);
  if (start < 0 || end < start) throw Error('Missing original VipUi');
  let section = source.slice(start, end);
  const count = text => section.split(text).length - 1;
  // The heading suffix is shared with the patched expression; classify by complete replacement strings.
  if (patches.every(([from, to]) => count(to) === 1 && count(from) === (to.includes(from) ? 1 : 0))) return source;
  if (!patches.every(([from, to]) => count(from) === 1 && count(to) === 0)) throw Error('Unexpected original VIP preview handlers');
  for (const [from, to] of patches) section = section.replace(from, to);
  return source.slice(0, start) + section + source.slice(end);
}
if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const results = ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js'].map(rel => {
    const file = path.join(root, rel);
    return {file, source: apply(fs.readFileSync(file, 'utf8'))};
  });
  for (const {file, source} of results) fs.writeFileSync(file, source);
}
module.exports = {apply};
