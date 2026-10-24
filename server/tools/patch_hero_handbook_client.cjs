const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
for (const file of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const full = path.join(root, file);
  let source = fs.readFileSync(full, 'utf8');
  const oldQuery = 'e.prototype.gHBDtByRlm=function(t){var e=t.getDataArray();if(e){var i=e[0];return this.m20013Dt?void this.getHandBookDataByRealm2(i):(this.hbRealm=i,void this.send20013())}}';
  const newQuery = 'e.prototype.gHBDtByRlm=function(t){var e=t.getDataArray();e&&(this.hbRealm=e[0],this.send20013())}';
  if (source.includes(oldQuery)) source = source.replace(oldQuery, newQuery);
  else if (!source.includes(newQuery)) throw Error('Missing native handbook query anchor: ' + file);
  const start = source.indexOf('var HHBUi='), end = source.indexOf('__reflect(HHBUi.prototype', start);
  if (start < 0 || end < 0) throw Error('Missing native handbook view: ' + file);
  let block = source.slice(start, end);
  const oldShow = 'e.prototype.onShow=function(){}';
  const newShow = 'e.prototype.onShow=function(){this.lisct&&this.btnList&&this.btnList.length&&this.sendViewEvent(HeroConst.EVT20,this.selectRadioKey)}';
  if (block.includes(oldShow)) block = block.replace(oldShow, newShow);
  else if (!block.includes(newShow)) throw Error('Missing handbook onShow anchor: ' + file);
  source = source.slice(0, start) + block + source.slice(end);
  fs.writeFileSync(full, source);
  console.log(file + ' handbook live refresh patched');
}
