const fs = require('node:fs');
const path = require('node:path');

function apply(source) {
  const start = source.indexOf('var ChangeLookUi='), end = source.indexOf('__reflect(ChangeLookUi.prototype', start);
  if (start < 0 || end < start) throw Error('Missing original ChangeLookUi');
  const section = source.slice(start, end);
  const from = '.prototype.scmd12211Handler=function(t){for(var e=this.title_listCollection.length,i=0;e>i;i++)this.title_listCollection.replaceItemAt([],i);';
  const to = '.prototype.scmd12211Handler=function(t){this.title_listCollection.removeAll();var e=0;';
  if (section.split(to).length === 2 && !section.includes(from)) return source;
  if (section.split(from).length !== 2 || section.includes(to)) throw Error('Unexpected original title refresh handler');
  return source.slice(0, start) + section.replace(from, to) + source.slice(end);
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const patches = ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js'].map(rel => {
    const file = path.join(root, rel);
    return {file, source: apply(fs.readFileSync(file, 'utf8'))};
  });
  for (const {file, source} of patches) fs.writeFileSync(file, source);
}
module.exports = {apply};
