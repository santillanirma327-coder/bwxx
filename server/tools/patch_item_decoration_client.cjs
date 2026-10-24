// 1000349 currently pairs a 907x877 atlas layout with a 414x834 chest texture.
// Reject only this decorative atlas when it is inconsistent. A restored valid
// asset plays normally, and the existing load failure path releases all waiters.
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
const validator = 't.prototype.isItemDecorationAtlasValid=function(t,e,i){if(!/(?:^|\\/)ui\\/1000349\\.json(?:[?#]|$)/.test(t))return!0;var s=i&&i.textureWidth,r=i&&i.textureHeight,n=e&&e.res;if(!Number.isFinite(s)||!Number.isFinite(r)||s<=0||r<=0||!n||!Object.keys(n).length)return!1;return Object.keys(n).every(function(t){var e=n[t];return e&&Number.isFinite(e.x)&&Number.isFinite(e.y)&&Number.isFinite(e.w)&&Number.isFinite(e.h)&&e.x>=0&&e.y>=0&&e.w>0&&e.h>0&&e.x+e.w<=s&&e.y+e.h<=r})},';
const before = 'if(i==o?r.data=e:i==n.texUrl&&(r.texture=e),r.data&&r.texture){delete this.m_loadMcInfo[t]';
const after = 'if(i==o?r.data=e:i==n.texUrl&&(r.texture=e),r.data&&r.texture){if(!this.isItemDecorationAtlasValid(o,r.data,r.texture))return void this.checkFileDown(t,null,i);delete this.m_loadMcInfo[t]';
for (const file of ['client/js/main.min_e2686cb9.js', 'server/data/acceptance-client/js/main.min_e2686cb9.js']) {
  const full = path.join(root, file); let source = fs.readFileSync(full, 'utf8');
  const start = source.indexOf('var McMgr='), end = source.indexOf('__reflect(McMgr.prototype', start);
  if (start < 0 || end < 0) throw Error('Missing native movie clip manager: ' + file);
  let block = source.slice(start, end);
  if (block.includes(before)) {
    block = block.replace(before, after).replace('t.prototype.checkFileDown=function(', validator + 't.prototype.checkFileDown=function(');
  } else if (!block.includes(after) || !block.includes(validator)) throw Error('Missing native decoration load anchor: ' + file);
  source = source.slice(0, start) + block + source.slice(end);
  // This binary-marked legacy JS retains mixed endings; normalize only our line.
  source = source.split('\n').map(line => line.includes('isItemDecorationAtlasValid') ? line.trimEnd() : line).join('\n');
  fs.writeFileSync(full, source);
  console.log(file + ' item decoration atlas guard patched');
}
