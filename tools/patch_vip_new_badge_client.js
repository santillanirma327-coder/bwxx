const fs = require('node:fs');
const path = require('node:path');
const before = '.prototype.timeFunc=function(t,e){Schedule.gInst().removeTimesCall(this.timer3),t.$setVisible(!0),t.x=e.x+e.textWidth+5}';
const after = '.prototype.timeFunc=function(t,e){Schedule.gInst().removeTimesCall(this.timer3),e.validateNow(),t.x=e.x+e.textWidth+5,t.$setVisible(!0)}';
function apply(source) {
  const start = source.indexOf('var VipUi='), end = source.indexOf('__reflect(VipUi.prototype', start);
  if (start < 0 || end < start) throw Error('Missing original VipUi');
  const section = source.slice(start, end), count = text => section.split(text).length - 1;
  if (count(after) === 1 && count(before) === 0) return source;
  if (count(before) !== 1 || count(after) !== 0) throw Error('Unexpected original VIP badge layout');
  return source.slice(0, start) + section.replace(before, after) + source.slice(end);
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
