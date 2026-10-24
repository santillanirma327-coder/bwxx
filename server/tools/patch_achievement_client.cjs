const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
const before = 'e.prototype.upBsInfo=function(t){if(this.m_isInit)return void t.destroy();var e=t.getDataArray(),i=e.shift();i&&(this.itemCltn.source=i,t.destroy(),this.m_isInit=!0)}';
const after = 'e.prototype.upBsInfo=function(t){var e=t.getDataArray(),i=e.shift();i&&(this.itemCltn.source=i,t.destroy(),this.m_isInit=!0)}';
for (const file of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const full = path.join(root, file); let source = fs.readFileSync(full, 'utf8');
  const start = source.indexOf('var AcvPage='), end = source.indexOf('__reflect(AcvPage.prototype', start);
  if (start < 0 || end < 0) throw Error('Missing native achievement page: ' + file);
  let block = source.slice(start, end);
  if (block.includes(before)) block = block.replace(before, after);
  else if (!block.includes(after)) throw Error('Missing native achievement refresh anchor: ' + file);
  source = source.slice(0, start) + block + source.slice(end); fs.writeFileSync(full, source);
  console.log(file + ' achievement complete-list refresh patched');
}
